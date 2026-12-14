import { formatDate } from '../../../utils/format.js'
import { createId } from '../../../utils/id.js'
import {
  PORTABLE_AVATAR_KEY,
  PORTABLE_BACKGROUND_KEY,
  PORTABLE_MIGRATION_VERSION,
  refreshPortableData,
  waitForPortableWrites,
} from '../../portableData.js'
import { restoreAttachments } from '../attachmentMirror.js'
import { enqueueBackup, saveArchiveExport, saveAutomaticSnapshot, type ExportRecord } from '../backup.js'
import { recordDiagnostic } from '../../diagnostics.js'
import * as db from '../db.js'
import { suspendMemoryForSnapshot } from '../globalMemory.js'
import { fail } from '../history/errors.js'
import { ArchiveLimitError, writeArchive, writeArchiveToSink } from '../history/zipWriter.js'
import { emptyMemoryProfile, type MemoryProfile } from '../memoryModel.js'
import {
  flushSnapshotSessions,
  importStagedHistory,
  installSnapshotHistory,
  settleInterrupted,
  type HistoryImportMode,
} from '../store.js'
import { toSessionSummary, type Session, type SessionSummary } from '../types.js'
import {
  readSnapshot,
  snapshotFooter,
  snapshotManifest,
  snapshotRecordEntries,
  type SnapshotExportMode,
  type SnapshotRecord,
} from './archive.js'

export type { SnapshotExportMode } from './archive.js'

export type SnapshotProgress =
  | { stage: 'preparing' }
  | { stage: 'reading'; bytesRead: number; percent: number; sessionCount: number }
  | { stage: 'saving'; sessionCount: number }
  | { stage: 'writing'; bytesWritten: number }
  | { stage: 'verifying' }

type ReportProgress = (progress: SnapshotProgress) => void

const portableStores = [
  'portablePreferences',
  'sessions',
  'files',
  'globalMemory',
  'memorySources',
  'customBackgrounds',
  'customAvatarSets',
] as const
const lockName = 'chat-demo:full-snapshot'
const channelName = 'chat-demo:snapshot-restore'
let changes: BroadcastChannel | undefined

const getChannel = () => {
  if (typeof BroadcastChannel === 'function') {
    try {
      return (changes ??= new BroadcastChannel(channelName))
    } catch {
      return undefined
    }
  }
  return undefined
}

const announceRestore = (revision: number) => {
  try {
    const channel = getChannel()
    if (channel) {
      channel.postMessage(revision)
    } else {
      localStorage.setItem(channelName, String(revision))
    }
  } catch {
    // 重新聚焦时会直接读取数据库版本。
  }
}

const withSnapshotLock = <T>(run: () => Promise<T>) =>
  navigator.locks ? navigator.locks.request(lockName, run) : run()

export const isSnapshotAvailable = async () => {
  try {
    return (
      (await db.hasPersistentStorage()) &&
      (await (await db.getDB()).get('snapshotMeta', 'portableMigration'))?.value ===
        PORTABLE_MIGRATION_VERSION
    )
  } catch {
    return false
  }
}

const checkStorage = async () => {
  if (!(await isSnapshotAvailable())) {
    fail('snapshotStorageUnavailable')
  }
}

const checkRevision = (actual: number, expected: number) => {
  if (actual !== expected) {
    fail('snapshotOutdatedTab')
  }
}

/** 在原只读事务中按主键翻页，所有存储仍属于同一个快照。 */
const collectStore = async <T extends { id: string }>(
  store: { getAll(range?: IDBKeyRange, count?: number): Promise<T[]> },
  add: (record: T) => void
) => {
  const batchSize = 32
  let range: IDBKeyRange | undefined
  while (true) {
    const batch = await store.getAll(range, batchSize)
    batch.forEach(add)
    if (batch.length < batchSize) {
      return
    }
    range = IDBKeyRange.lowerBound(batch[batch.length - 1].id, true)
  }
}

const collectEntries = async (
  date: Date, mode: SnapshotExportMode, stillEligible?: () => boolean
) => {
  if (stillEligible && !stillEligible()) {
    return null
  }
  await Promise.all([flushSnapshotSessions(), waitForPortableWrites()])
  const database = await db.getDB()
  await restoreAttachments(database).catch(() => fail('snapshotAttachmentRecoveryFailed'))
  if (stillEligible && !stillEligible()) {
    return null
  }
  const tx = database.transaction(
    [...portableStores, 'snapshotMeta'] as const,
    'readonly'
  )
  const entries = [snapshotManifest(date)]
  let index = 0
  const add = (record: SnapshotRecord) => {
    for (const entry of snapshotRecordEntries(record, index++, mode)) {
      entries.push(entry)
    }
  }
  const [change] = await Promise.all([
    (async () => {
      checkRevision(await db.readPortableRevision(tx), db.getPortableRevision())
      add({
        kind: 'preferences',
        values: (await tx.objectStore('portablePreferences').get('preferences'))?.values ?? {},
      })
      const profile = await tx.objectStore('globalMemory').get('profile')
      if (profile) {
        add({ kind: 'profile', profile })
      }
      await collectStore(tx.objectStore('sessions'), (session) => add({ kind: 'session', session }))
      await collectStore(tx.objectStore('memorySources'), (source) =>
        add({ kind: 'source', source })
      )
      await collectStore(tx.objectStore('files'), (file) => add({ kind: 'file', file }))
      await collectStore(tx.objectStore('customBackgrounds'), (background) =>
        add({ kind: 'background', background })
      )
      await collectStore(tx.objectStore('customAvatarSets'), (avatar) =>
        add({ kind: 'avatar', avatar })
      )
      return db.readBackupChange(tx)
    })(),
    tx.done,
  ])
  entries.push(snapshotFooter(index))
  return { entries, change }
}

const saveSnapshot = async (
  report: ReportProgress | undefined, mode: SnapshotExportMode, stillEligible?: () => boolean
) => {
  report?.({ stage: 'preparing' })
  await checkStorage()
  const date = new Date()
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((value) => String(value).padStart(2, '0'))
    .join('')
  const suffix = mode === 'compatible32' ? '-compat-3.2' : ''
  const name = `abyss-snapshot-${stillEligible ? 'auto-' : ''}${formatDate(date)}-${time}${suffix}.zip`
  const collected = await collectEntries(date, mode, stillEligible)
  if (!collected) {
    return null
  }
  const { entries, change } = collected
  let bytesWritten = 0
  const onWrite = (bytes: number) => {
    bytesWritten += bytes
    report?.({ stage: 'writing', bytesWritten })
  }
  const write: Parameters<typeof saveArchiveExport>[1] = (sink) =>
    writeArchiveToSink(entries, async (chunk) => {
      await sink(chunk)
      onWrite(chunk.byteLength)
    })
  try {
    const record = stillEligible
      ? await saveAutomaticSnapshot(name, async (sink) => {
          await write(sink)
          report?.({ stage: 'verifying' })
        })
      : await saveArchiveExport(name, write, () => writeArchive(entries, onWrite))
    return { record, change }
  } catch (error) {
    if (error instanceof ArchiveLimitError) {
      fail('snapshotTooLarge')
    }
    throw error
  }
}

export const exportAndSaveSnapshot = (report?: ReportProgress, mode: SnapshotExportMode = 'full') =>
  enqueueBackup(() => withSnapshotLock(async () => {
    const result = await saveSnapshot(report, mode)
    if (!result) {
      throw new Error('Could not collect snapshot')
    }
    return result.record
  }))

/** eligibility 返回 undefined 表示暂缓，null 表示立即保存一份。 */
export const exportAutomaticSnapshot = (
  eligibility: () => number | null | undefined,
  report: ReportProgress,
  saved: (record: ExportRecord, change: number) => void,
  force = false
) => enqueueBackup(() =>
  withSnapshotLock(async () => {
    const previous = eligibility()
    if (previous === undefined) {
      return
    }
    // 恢复不完整时保留已有 ZIP，避免用缺少会话的副本参与自动轮换。
    if (!force && (await (await db.getDB()).get('snapshotMeta', 'mirrorRecovery'))?.value === 1) {
      return
    }
    if (previous !== null) {
      const change = await (await db.getDB()).get('snapshotMeta', 'backupChange')
      if ((change?.value ?? 0) === previous || eligibility() !== previous) {
        return
      }
    }
    const result = await saveSnapshot(report, 'full', () => eligibility() === previous)
    if (result) {
      saved(result.record, result.change)
    }
  })
)

type StageInfo = {
  id: string
  sessionCount: number
  profile?: MemoryProfile
}

const clearStaging = async (id?: string) => {
  const tx = (await db.getDB()).transaction('snapshotStaging', 'readwrite')
  const store = tx.store
  await Promise.all([
    id === undefined
      ? store.clear()
      : (async () => {
          const keys = await store.index('importId').getAllKeys(id)
          for (const key of keys) {
            await store.delete(key)
          }
        })(),
    tx.done,
  ])
}

const stageSnapshot = async (
  file: File,
  id: string,
  report?: ReportProgress,
  append?: db.HistoryStaging
): Promise<StageInfo> => {
  const database = await db.getDB()
  const stage: StageInfo = { id, sessionCount: 0 }
  const sessions = new Set<string>()
  const sources = new Set<string>()
  const backgrounds = new Set<string>()
  const avatars = new Set<string>()
  let preferences: Record<string, string> | undefined
  let index = 0
  let bytesRead = 0
  let lastRead = -1
  let batch: db.SnapshotStagingRecord[] = []
  let batchStart = 0
  const flush = async () => {
    if (!batch.length) {
      return
    }
    // 追加仍完整校验快照，只把会话与原件送入历史导入的同一事务。
    if (append) {
      const chats: Session[] = []
      const files: db.StoredFile[] = []
      for (const item of batch) {
        const record = item.data as SnapshotRecord
        if (record.kind === 'session') {
          chats.push(settleInterrupted(record.session))
        } else if (record.kind === 'file') {
          files.push(record.file)
        }
      }
      if (chats.length) {
        await db.addStagingSessions(append, chats)
      }
      if (files.length) {
        await db.saveStagingFiles(append, files)
      }
      batch = []
      batchStart = bytesRead
      return
    }
    const tx = database.transaction('snapshotStaging', 'readwrite')
    const writes: Promise<unknown>[] = [tx.done]
    try {
      for (const record of batch) {
        writes.push(tx.store.add(record))
      }
      await Promise.all(writes)
    } catch (error) {
      db.abortTransaction(tx)
      await Promise.allSettled(writes)
      throw error
    }
    batch = []
    batchStart = bytesRead
  }
  const onRead = (bytes: number) => {
    bytesRead = Math.max(bytesRead, bytes)
    const percent = Math.min(99, Math.floor((bytesRead / Math.max(1, file.size)) * 100))
    if (percent > lastRead) {
      lastRead = percent
      report?.({ stage: 'reading', bytesRead, percent, sessionCount: stage.sessionCount })
    }
  }
  for await (const record of readSnapshot(file, onRead)) {
    switch (record.kind) {
      case 'preferences':
        preferences = record.values
        break
      case 'session':
        sessions.add(record.session.id)
        stage.sessionCount++
        break
      case 'source':
        sources.add(record.source.id)
        if (append && !record.source.enabled) {
          append.memoryOptOuts ??= new Set()
          append.memoryOptOuts.add(record.source.id)
        }
        break
      case 'profile':
        stage.profile = record.profile
        continue
      case 'background':
        backgrounds.add(record.background.id)
        break
      case 'avatar':
        avatars.add(record.avatar.id)
        break
    }
    batch.push({ importId: id, kind: record.kind, index: index++, data: record })
    if (batch.length >= 32 || bytesRead - batchStart >= 1024 * 1024) {
      await flush()
    }
  }
  if (
    !preferences ||
    [...sources].some((source) => !sessions.has(source)) ||
    (preferences[PORTABLE_BACKGROUND_KEY] &&
      !backgrounds.has(preferences[PORTABLE_BACKGROUND_KEY])) ||
    (preferences[PORTABLE_AVATAR_KEY] && !avatars.has(preferences[PORTABLE_AVATAR_KEY]))
  ) {
    fail('snapshotInvalid')
  }
  await flush()
  return stage
}

const restoreSession = (session: Session, sourceEpoch: number | undefined, epoch: number) =>
  settleInterrupted({
    ...session,
    messages: session.messages.map((message) => {
      if (message.role !== 'user' || !message.memoryConsent) {
        return message
      }
      const { memoryConsent, ...rest } = message
      return memoryConsent.epoch === sourceEpoch
        ? { ...rest, memoryConsent: { ...memoryConsent, epoch } }
        : rest
    }),
  })

const commitSnapshot = async (stage: StageInfo, expectedRevision: number) => {
  const database = await db.getDB()
  const tx = database.transaction(
    [...portableStores, 'sessionSummaries', 'snapshotMeta', 'snapshotStaging'] as const,
    'readwrite'
  )
  const summaries: SessionSummary[] = []
  const revision = expectedRevision + 1
  const sourceEpoch = stage.profile?.epoch
  await Promise.all([
    (async () => {
      try {
        checkRevision(await db.readPortableRevision(tx), expectedRevision)
        const memory = tx.objectStore('globalMemory')
        const destination = await memory.get('profile')
        const epoch = (destination?.epoch ?? 0) + 1
        for (const name of [...portableStores, 'sessionSummaries'] as const) {
          await tx.objectStore(name).clear()
        }
        await memory.put({ ...(stage.profile ?? emptyMemoryProfile), epoch, lease: undefined })
        const staged = tx.objectStore('snapshotStaging')
        for await (const cursor of staged.index('importId').iterate(stage.id)) {
          const record = cursor.value.data as SnapshotRecord
          switch (record.kind) {
            case 'preferences':
              await tx
                .objectStore('portablePreferences')
                .put({ id: 'preferences', values: record.values })
              break
            case 'session': {
              const session = restoreSession(record.session, sourceEpoch, epoch)
              const summary = db.storedSummary(session)
              await tx.objectStore('sessions').put(session)
              await tx.objectStore('sessionSummaries').put(summary)
              summaries.push(toSessionSummary(summary))
              break
            }
            case 'file':
              await tx.objectStore('files').put(record.file)
              break
            case 'source': {
              const pending = record.source.pending
                ?.filter(
                  (turn) =>
                    turn.epoch === sourceEpoch && turn.sourceRevision === record.source.revision
                )
                .map((turn) => ({ ...turn, epoch }))
              await tx.objectStore('memorySources').put({
                ...record.source,
                pending,
                dueAt: pending?.length ? record.source.dueAt : undefined,
              })
              break
            }
            case 'background':
              await tx.objectStore('customBackgrounds').put(record.background)
              break
            case 'avatar':
              await tx.objectStore('customAvatarSets').put(record.avatar)
              break
          }
          await cursor.delete()
        }
        await tx.objectStore('snapshotMeta').put({ id: 'revision', value: revision })
        await tx.objectStore('snapshotMeta').put({ id: 'mirrorRecovery', value: 0 })
        await db.markBackupChanged(tx)
      } catch (error) {
        db.abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  return { summaries, revision }
}

const refreshAfterRestore = async () => {
  try {
    await refreshPortableData()
  } finally {
    db.notifySessionChange(null)
    db.notifyMemoryChange('profile')
  }
}

export const importSnapshot = (
  file: File,
  report?: ReportProgress,
  mode: HistoryImportMode = 'replace'
) =>
  enqueueBackup(() =>
    withSnapshotLock(async () => {
      report?.({ stage: 'preparing' })
      await checkStorage()
      const expectedRevision = db.getPortableRevision()
      const id = createId()
      if (mode === 'append') {
        return importStagedHistory(mode, async (history) => {
          const stage = await stageSnapshot(file, id, report, history)
          report?.({ stage: 'saving', sessionCount: stage.sessionCount })
          return new Map()
        })
      }
      try {
        if (navigator.locks) {
          await clearStaging()
        }
        const stage = await stageSnapshot(file, id, report)
        report?.({ stage: 'saving', sessionCount: stage.sessionCount })
        const resumeMemory = suspendMemoryForSnapshot()
        try {
          return await installSnapshotHistory(async () => {
            const { summaries, revision } = await commitSnapshot(stage, expectedRevision)
            recordDiagnostic('history_replaced', 0, 0, { action: 'replace', sessions: summaries.length })
            announceRestore(revision)
            const mirror = db.replaceSessionMirror()
            await refreshAfterRestore().catch(db.reportStorageError('refresh restored settings'))
            await mirror
            return summaries
          })
        } finally {
          resumeMemory()
        }
      } finally {
        await clearStaging(id).catch(db.reportStorageError('clear snapshot staging'))
      }
    })
  )

/** 标签页重新聚焦时再检查一次，覆盖在后台休眠期间漏收通知的情况。 */
export const bindSnapshotRefresh = () => {
  const channel = getChannel()
  let refreshing = false
  let pending = false
  let disposed = false
  const refresh = () => {
    if (refreshing) {
      pending = true
      return
    }
    refreshing = true
    void (async () => {
      if (!(await isSnapshotAvailable()) || disposed) {
        return
      }
      const database = await db.getDB()
      if (
        ((await database.get('snapshotMeta', 'revision'))?.value ?? 0) === db.getPortableRevision()
      ) {
        return
      }
      await enqueueBackup(() =>
        withSnapshotLock(async () => {
          if (
            disposed ||
            ((await database.get('snapshotMeta', 'revision'))?.value ?? 0) ===
              db.getPortableRevision()
          ) {
            return
          }
          const resumeMemory = suspendMemoryForSnapshot()
          try {
            await installSnapshotHistory(async () => {
              const summaries = await db.loadSessionSummaries()
              await refreshAfterRestore()
              return summaries
            })
          } finally {
            resumeMemory()
          }
        })
      )
    })()
      .catch(db.reportStorageError('reload snapshot in this tab'))
      .finally(() => {
        refreshing = false
        if (pending && !disposed) {
          pending = false
          refresh()
        }
      })
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === channelName) {
      refresh()
    }
  }
  const onVisibilityChange = () => {
    if (!document.hidden) {
      refresh()
    }
  }
  channel?.addEventListener('message', refresh)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('storage', onStorage)
  window.addEventListener('focus', refresh)
  refresh()
  return () => {
    disposed = true
    channel?.removeEventListener('message', refresh)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('focus', refresh)
  }
}
