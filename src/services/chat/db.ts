import { openDB, type DBSchema, type IDBPDatabase, type IDBPObjectStore } from 'idb'
import { waitForAbortable, withAbortDeadline } from '../../utils/abort.js'
import { createId } from '../../utils/id.js'
import type { StoredChatBackground } from '../chatBackground.js'
import { diagnosticReason, recordDiagnostic, sessionTag } from '../diagnostics.js'
import type { StoredLiveAvatarSet } from '../liveAvatar.js'
import {
  deleteMirroredFiles,
  queueAttachmentMirror,
  restoreAttachment,
  restoreAttachments,
  syncAttachments,
} from './attachmentMirror.js'
import { createMemoryDB } from './memoryDB.js'
import {
  defaultMemorySource,
  emptyMemoryProfile,
  isMemorySourceSession,
  MEMORY_IDLE_MS,
  type MemoryProfile,
  type MemorySource,
  type MemoryTurn,
} from './memoryModel.js'
import { toSessionSummary, type Session, type SessionSummary } from './types.js'
import {
  MIRROR_META_REVISION,
  clearMirroredSessions,
  hasSessionMirror,
  listMirroredSessions,
  mirrorDeleteSessions,
  mirrorSession,
  readMirroredSession,
  writeMirroredMeta,
} from './mirror.js'

/** IndexedDB 存储结构版本；新增或调整存储、索引时递增。 */
const DB_VERSION = 14
const DB_OPEN_TIMEOUT_MS = 10_000
const SESSION_READ_TIMEOUT_MS = 10_000

/** 内存库与真实库保持同一组存储名 */
const STORE_NAMES = [
  'sessions',
  'sessionSummaries',
  'files',
  'sessionsStaging',
  'filesStaging',
  'globalMemory',
  'memorySources',
  'portablePreferences',
  'customBackgrounds',
  'customAvatarSets',
  'snapshotMeta',
  'snapshotStaging',
] as const

/**
 * 当前来源是否禁止本地存储。`content://`（Android 文件管理器打开本地 HTML）等不透明来源
 * 访问 localStorage 会抛 SecurityError，IndexedDB 同样不可用，只能退化成内存存储。
 */
export const isEphemeralStorage = (() => {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.getItem('chat-demo:storage-probe')
    }
    return typeof indexedDB === 'undefined'
  } catch {
    return true
  }
})()

/** 文件原件按附件的本地 id 存储，所有引用同一 id 的消息共用一份；用于缩略图、打开查看，以及没有 serverId 时补传。 */
export type StoredFile = {
  id: string
  blob: Blob
}

/** 文件引用留在摘要中，删除会话时通过索引判断原件是否仍被引用。 */
type StoredSessionSummary = SessionSummary & { fileIds: string[] }

export type SnapshotMeta = {
  id: 'revision' | 'portableMigration' | 'backupChange' | 'mirrorRecovery'
  value: number
}

export type SnapshotStagingRecord = {
  importId: string
  kind: string
  index: number
  data: unknown
}

export interface ChatDB extends DBSchema {
  /** 当前使用的会话，界面读写都在这里 */
  sessions: { key: string; value: Session }
  sessionSummaries: {
    key: string
    value: StoredSessionSummary
    indexes: { fileIds: string }
  }
  /** 当前使用的文件原件 */
  files: { key: string; value: StoredFile }
  /**
   * 历史导入的暂存：导入过程中会话与原件只写入这两个存储，`sessions` / `files` 保持不变；
   * 全部校验通过后在一个事务中追加或替换正式数据并清空暂存，失败时只清空暂存。
   */
  sessionsStaging: { key: string; value: { id: string; sessions: readonly Session[] } }
  filesStaging: { key: string; value: { id: string; files: readonly StoredFile[] } }
  globalMemory: { key: 'profile'; value: MemoryProfile }
  memorySources: {
    key: string
    value: MemorySource
    indexes: { dueAt: number; publicId: string }
  }
  portablePreferences: {
    key: 'preferences'
    value: { id: 'preferences'; values: Record<string, string> }
  }
  customBackgrounds: { key: string; value: StoredChatBackground }
  customAvatarSets: { key: string; value: StoredLiveAvatarSet }
  snapshotMeta: { key: SnapshotMeta['id']; value: SnapshotMeta }
  snapshotStaging: {
    key: [string, string, number]
    value: SnapshotStagingRecord
    indexes: { importId: string }
  }
}

let dbPromise: Promise<IDBPDatabase<ChatDB>> | null = null
let usingMemoryStorage = isEphemeralStorage
let portableRevision = 0

type SnapshotMetaReader = {
  objectStore(name: 'snapshotMeta'): {
    get(key: 'revision'): Promise<SnapshotMeta | undefined>
  }
}

/** Revision of the persistent data last loaded by this page. */
export const getPortableRevision = () => portableRevision

export const setPortableRevision = (revision: number) => {
  portableRevision = revision
  if (!usingMemoryStorage) {
    writeMirroredMeta(MIRROR_META_REVISION, String(revision))
  }
}

export const readPortableRevision = async (tx: SnapshotMetaReader) =>
  (await tx.objectStore('snapshotMeta').get('revision'))?.value ?? 0

type BackupChangeReader = {
  objectStore(name: 'snapshotMeta'): {
    get(key: 'backupChange'): Promise<SnapshotMeta | undefined>
  }
}

type BackupChangeWriter = {
  objectStore(name: 'snapshotMeta'): {
    get(key: 'backupChange'): Promise<SnapshotMeta | undefined>
    put(record: SnapshotMeta): Promise<SnapshotMeta['id']>
  }
}

export const readBackupChange = async (tx: BackupChangeReader) =>
  (await tx.objectStore('snapshotMeta').get('backupChange'))?.value ?? 0

/** 与被备份数据在同一事务提交，快照记录实际捕获的变更序号。 */
export const markBackupChanged = async (tx: BackupChangeWriter) => {
  const value = (await readBackupChange(tx)) + 1
  await tx.objectStore('snapshotMeta').put({ id: 'backupChange', value })
}

/** Stale tabs and tasks started before a replacement cannot overwrite restored data. */
export const assertPortableRevision = async (
  tx: SnapshotMetaReader,
  expected = getPortableRevision()
) => {
  if ((await readPortableRevision(tx)) !== expected) {
    throw new Error('Local data was replaced in another view')
  }
}

type SessionChangeListener = (id: string | null) => void
const sessionChangeListeners = new Set<SessionChangeListener>()

const notifySessionListeners: SessionChangeListener = (id) => {
  for (const listener of sessionChangeListeners) {
    listener(id)
  }
}

const sessionChanges = (() => {
  if (
    isEphemeralStorage ||
    typeof window === 'undefined' ||
    typeof BroadcastChannel === 'undefined'
  ) {
    return null
  }
  try {
    const channel = new BroadcastChannel('chat-demo:session-changes')
    channel.onmessage = ({ data }) => {
      if (!usingMemoryStorage && (data === null || typeof data === 'string')) {
        notifySessionListeners(data)
      }
    }
    return channel
  } catch {
    return null
  }
})()

/** 事务成功后通知搜索索引，null 表示历史已整体替换。 */
export const notifySessionChange: SessionChangeListener = (id) => {
  notifySessionListeners(id)
  if (!usingMemoryStorage) {
    sessionChanges?.postMessage(id)
  }
}

export const onSessionChange = (listener: SessionChangeListener) => {
  sessionChangeListeners.add(listener)
  return () => sessionChangeListeners.delete(listener)
}

type MemoryChange = 'profile' | 'sources'
type MemoryListener = (change: MemoryChange, sessionId?: string) => void
const memoryListeners = new Set<MemoryListener>()
const memoryChanges = (() => {
  if (
    !__BETA__ ||
    isEphemeralStorage ||
    typeof window === 'undefined' ||
    typeof BroadcastChannel === 'undefined'
  ) {
    return null
  }
  try {
    const channel = new BroadcastChannel('chat-demo:memory-changes')
    channel.onmessage = ({ data }) => {
      if (usingMemoryStorage) {
        return
      }
      if (data === 'profile' || data === 'sources') {
        memoryListeners.forEach((listener) => listener(data))
      } else if (data && typeof data === 'object' && typeof data.sessionId === 'string') {
        memoryListeners.forEach((listener) => listener('sources', data.sessionId))
      }
    }
    return channel
  } catch {
    return null
  }
})()

export const onMemoryChange = (listener: MemoryListener) => {
  memoryListeners.add(listener)
  return () => memoryListeners.delete(listener)
}

export const notifyMemoryChange = (change: MemoryChange, sessionId?: string) => {
  memoryListeners.forEach((listener) => listener(change, sessionId))
  if (!usingMemoryStorage) {
    memoryChanges?.postMessage(sessionId === undefined ? change : { sessionId })
  }
}

export const storedSummary = (session: Session): StoredSessionSummary => ({
  ...toSessionSummary(session),
  fileIds: [
    ...new Set(
      session.messages.flatMap((message) =>
        message.role === 'user'
          ? [...message.files.map((file) => file.id), ...(message.video ? [message.video.id] : [])]
          : message.blocks.flatMap((block) =>
              block.type === 'client_tool_result' && block.cloudImage ? [block.cloudImage.fileId] : []
            )
      )
    ),
  ],
})

export const abortTransaction = (tx: { abort(): void }) => {
  try {
    tx.abort()
  } catch {
    // 事务已因请求失败中止。
  }
}

/** 权限类失败说明当前来源不允许本地存储，退回内存库；其他错误交给界面重试。 */
const isStorageDenied = (error: unknown) =>
  typeof DOMException !== 'undefined' &&
  error instanceof DOMException &&
  (error.name === 'SecurityError' || error.name === 'InvalidStateError')

const openDatabase = async (
  resetConnection: () => void,
  signal: AbortSignal
): Promise<IDBPDatabase<ChatDB>> => {
  if (isEphemeralStorage) {
    recordDiagnostic('storage_memory_mode')
    return createMemoryDB(STORE_NAMES) as unknown as IDBPDatabase<ChatDB>
  }
  const database = await openDB<ChatDB>('chat-demo', DB_VERSION, {
    upgrade(db, oldVersion, _newVersion, tx) {
      recordDiagnostic('db_upgrade', 0, 0, { previousVersion: oldVersion, dbVersion: DB_VERSION })
      // 初始化当前格式需要的存储与索引，不迁移旧消息。
      for (const name of [
        'sessions',
        'files',
        'sessionsStaging',
        'filesStaging',
        'globalMemory',
        'portablePreferences',
        'customBackgrounds',
        'customAvatarSets',
        'snapshotMeta',
      ] as const) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' })
        }
      }
      const summaries = db.objectStoreNames.contains('sessionSummaries')
        ? tx.objectStore('sessionSummaries')
        : db.createObjectStore('sessionSummaries', { keyPath: 'id' })
      if (!summaries.indexNames.contains('fileIds')) {
        summaries.createIndex('fileIds', 'fileIds', { multiEntry: true })
      }
      const sources = db.objectStoreNames.contains('memorySources')
        ? tx.objectStore('memorySources')
        : db.createObjectStore('memorySources', { keyPath: 'id' })
      if (!sources.indexNames.contains('dueAt')) {
        sources.createIndex('dueAt', 'dueAt')
      }
      if (!sources.indexNames.contains('publicId')) {
        sources.createIndex('publicId', 'publicId')
      }
      if (!db.objectStoreNames.contains('snapshotStaging')) {
        const staging = db.createObjectStore('snapshotStaging', {
          keyPath: ['importId', 'kind', 'index'],
        })
        staging.createIndex('importId', 'importId')
      }
      if (oldVersion === 12) {
        // 扫描只授予过检索资格。已归纳或排队的新会话才算实际参与过记忆。
        void (async () => {
          const settings = tx.objectStore('globalMemory')
          const profile = await settings.get('profile')
          if (profile) {
            const { enabled, epoch, markdown, updatedAt, lastUsage } = profile
            await settings.put({
              id: 'profile',
              enabled,
              epoch: epoch + 1,
              markdown,
              updatedAt,
              lastUsage,
            })
          }
          for (let cursor = await sources.openCursor(); cursor; cursor = await cursor.continue()) {
            const source = cursor.value as MemorySource & { scope?: 'new' | 'history' }
            const { id, publicId, processed, pending, dueAt, attempts } = source
            if (source.scope === 'new' && (pending?.length || processed?.length)) {
              await cursor.update({
                id,
                publicId: publicId ?? createId(),
                enabled: true,
                active: true,
                revision: 0,
                processed,
                pending: pending?.map((turn) => ({ ...turn, sourceRevision: 0 })),
                dueAt,
                attempts,
              })
            } else {
              await cursor.delete()
            }
          }
        })().catch(() => abortTransaction(tx))
      }
    },
    blocking(_currentVersion, _blockedVersion, event) {
      const connection = event.target as IDBDatabase
      connection.close()
      resetConnection()
    },
    terminated: resetConnection,
  })
  // IndexedDB 无法取消打开请求。超时后若仍打开成功，关闭这条已被放弃的连接。
  if (signal.aborted) {
    database.close()
  }
  return database
}

// 每个操作拿到连接后立即创建事务；IndexedDB 按创建顺序执行范围重叠的事务，读取总能看到之前发起的写入。
export const getDB = () => {
  if (!dbPromise) {
    const resetConnection = () => {
      if (dbPromise === opening) {
        dbPromise = null
      }
    }
    const opening = withAbortDeadline(undefined, DB_OPEN_TIMEOUT_MS, (signal) =>
      waitForAbortable(openDatabase(resetConnection, signal), signal)
    ).catch((error: unknown) => {
      if (isStorageDenied(error)) {
        // 探测通过但实际打开被拒（如无痕模式）：同样退回内存库，避免整页不可用。
        usingMemoryStorage = true
        recordDiagnostic('storage_memory_mode')
        return createMemoryDB(STORE_NAMES) as unknown as IDBPDatabase<ChatDB>
      }
      resetConnection()
      throw error
    })
    dbPromise = opening
    void opening.then(() => recordStorageUsage(), () => {})
  }
  return dbPromise
}

/** 当前是否退化为内存库：此时关闭应用即丢失全部会话，界面需要据此提示。 */
export const isUsingMemoryStorage = () => usingMemoryStorage

/**
 * 记录一次本地存储用量。
 * 用量和配额都使用 MiB，耗时字段仅记录时间。
 */
const recordStorageUsage = () => {
  if (usingMemoryStorage) {
    return
  }
  void navigator.storage
    ?.estimate?.()
    .then(({ usage, quota }) => {
      if (typeof usage === 'number' && usage > 0) {
        recordDiagnostic('storage_usage', 0, 0, {
          usageMiB: Math.round(usage / 1048576),
          quotaMiB: quota === undefined ? undefined : Math.round(quota / 1048576),
        })
      }
    })
    .catch(() => {
      // 配额查询失败不影响业务。
    })
}

const readSessionStore = async <Store extends 'sessions' | 'sessionSummaries', Value>(
  name: Store,
  read: (store: IDBPObjectStore<ChatDB, [Store], Store>) => Promise<Value>
) => {
  const database = await getDB()
  return withAbortDeadline(undefined, SESSION_READ_TIMEOUT_MS, async (signal) => {
    const tx = database.transaction(name)
    void tx.done.catch(() => {})
    try {
      return await waitForAbortable(read(tx.store), signal)
    } finally {
      if (signal.aborted) {
        abortTransaction(tx)
      }
    }
  })
}

// Compare keys in one read-only transaction. Never repair or delete based on a diagnostic scan.
export const recordInventory = async (action: 'startup' | 'export') => {
  const started = performance.now()
  try {
    const db = await getDB()
    if (usingMemoryStorage) {
      return
    }
    const tx = db.transaction(['sessions', 'sessionSummaries'])
    const [rows, index] = await Promise.all([
      tx.objectStore('sessions').getAllKeys(),
      tx.objectStore('sessionSummaries').getAllKeys(),
      tx.done,
    ])
    const bodies = new Set(rows)
    const summaries = new Set(index)
    const mirror = hasSessionMirror() ? listMirroredSessions() : undefined
    let samples = 0
    const difference = (
      keys: Iterable<string>, other: Set<string> | Map<string, number>,
      reason: 'missingIndex' | 'missingBody' | 'missingMirror' | 'mirrorOnly'
    ) => {
      let count = 0
      for (const id of keys) {
        if (other.has(id)) {
          continue
        }
        count++
        if (samples++ < 16) {
          recordDiagnostic('session_mismatch', 0, 0, { action, reason, sessionTag: sessionTag(id) })
        }
      }
      return count
    }
    recordDiagnostic('session_inventory', 0, performance.now() - started, {
      action, dbVersion: DB_VERSION, sessions: bodies.size, summaries: summaries.size,
      mirrors: mirror?.size,
      missingIndex: difference(bodies, summaries, 'missingIndex'),
      missingBody: difference(summaries, bodies, 'missingBody'),
      mirrorOnly: mirror && difference(mirror.keys(), bodies, 'mirrorOnly'),
      missingMirror: mirror && difference(bodies, mirror, 'missingMirror'),
    })
  } catch (error) {
    recordDiagnostic('storage_error', 0, performance.now() - started, {
      action: 'inventory', reason: diagnosticReason(error),
    })
  }
}

export const loadSessionSummaries = async (): Promise<SessionSummary[]> =>
  (await readSessionStore('sessionSummaries', (store) => store.getAll())).map(toSessionSummary)

export const loadSession = async (id: string): Promise<Session | undefined> => {
  try {
    return await readSessionStore('sessions', (store) => store.get(id))
  } catch (error) {
    if (
      !(error instanceof DOMException) ||
      !['TimeoutError', 'AbortError', 'InvalidStateError'].includes(error.name)
    ) {
      throw error
    }
    // 首次读取中断或超时后，用新事务按同一个主键重试一次。
    return readSessionStore('sessions', async (store) =>
      usingMemoryStorage ? store.get(id) : (await store.openCursor(id))?.value
    )
  }
}

/** 保留请求顺序，使用同一个只读事务预取一批未缓存的会话。 */
export const loadSessionsById = async (ids: readonly string[]) => {
  if (!ids.length) {
    return []
  }
  const tx = (await getDB()).transaction('sessions')
  const [sessions] = await Promise.all([Promise.all(ids.map((id) => tx.store.get(id))), tx.done])
  return sessions
}

export const hasPersistentStorage = async (): Promise<boolean> => {
  await getDB()
  return !usingMemoryStorage
}

/** 按主键分批读正文，避免将整个历史一次反序列化，也让写入能在批次之间提交。 */
export async function* readSessionBatches(): AsyncGenerator<Session[]> {
  const database = await getDB()
  const batchSize = 24
  if (usingMemoryStorage) {
    const sessions = await database.getAll('sessions')
    for (let offset = 0; offset < sessions.length; offset += batchSize) {
      yield sessions.slice(offset, offset + batchSize)
    }
    return
  }
  let range: IDBKeyRange | undefined
  while (true) {
    const batch = await database.getAll('sessions', range, batchSize)
    if (batch.length > 0) {
      yield batch
    }
    if (batch.length < batchSize) {
      return
    }
    range = IDBKeyRange.lowerBound(batch[batch.length - 1].id, true)
  }
}

export const saveSession = async (
  session: Session,
  files: StoredFile[] = [],
  memoryTurn?: MemoryTurn,
  initiallyExcluded = false,
  forkedFrom?: string
): Promise<void> => {
  const revision = getPortableRevision()
  const summary = storedSummary(session)
  let saved = session
  const managesMemory =
    __BETA__ && (memoryTurn !== undefined || initiallyExcluded || forkedFrom !== undefined) &&
    isMemorySourceSession(session)
  const stores = ['sessions', 'sessionSummaries', 'files', 'snapshotMeta'] as const
  const database = await getDB()
  const tx = database.transaction(
    managesMemory ? ([...stores, 'globalMemory', 'memorySources'] as const) : stores,
    'readwrite'
  )
  await Promise.all([
    (async () => {
      try {
        await assertPortableRevision(tx, revision)
        for (const file of files) {
          await tx.objectStore('files').put(file)
        }
        const summaries = tx.objectStore('sessionSummaries')
        if (forkedFrom && !(await summaries.get(forkedFrom))) {
          throw new Error('Source session no longer exists')
        }
        // 发送和流式收尾可能持有置顶操作前的会话，使用事务内最新的置顶状态。
        const pinned = (await summaries.get(session.id))?.pinned
        saved = pinned === session.pinned ? session : { ...session, pinned }
        await tx.objectStore('sessions').put(saved)
        await summaries.put({ ...summary, pinned })
        await markBackupChanged(tx)
        if (!managesMemory) {
          return
        }
        const sources = tx.objectStore('memorySources')
        if (forkedFrom) {
          // Inherit only consent, never the source's pending work, processed IDs or public ID.
          if ((await sources.get(forkedFrom))?.enabled === false) {
            await sources.put({ ...defaultMemorySource(session.id), enabled: false })
          }
          return
        }
        const existing = await sources.get(session.id)
        const source = existing ?? defaultMemorySource(session.id)
        if (initiallyExcluded && !existing) {
          await sources.put({ ...source, enabled: false })
          return
        }
        const profile = (await tx.objectStore('globalMemory').get('profile')) ?? emptyMemoryProfile
        if (
          memoryTurn &&
          profile.enabled &&
          memoryTurn.epoch === profile.epoch &&
          source.enabled &&
          source.revision === memoryTurn.sourceRevision &&
          !source.processed?.includes(memoryTurn.questionId) &&
          !source.pending?.some(({ replyId }) => replyId === memoryTurn.replyId)
        ) {
          await sources.put({
            ...source,
            active: true,
            publicId: source.publicId ?? createId(),
            pending: [
              ...(source.pending ?? []).filter(
                ({ questionId }) => questionId !== memoryTurn.questionId
              ),
              memoryTurn,
            ],
            dueAt: Date.now() + MEMORY_IDLE_MS,
            attempts: 0,
          })
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  if (!usingMemoryStorage) {
    mirrorSession(saved)
    if (files.length) {
      void queueAttachmentMirror(database, files.map((file) => file.id))
    }
  }
  notifySessionChange(session.id)
}

/** 未打开的会话也可重命名，只读取该会话，原子更新详情和列表。 */
export const renameSession = async (id: string, title: string): Promise<void> => {
  const revision = getPortableRevision()
  const tx = (await getDB()).transaction(
    ['sessions', 'sessionSummaries', 'snapshotMeta'],
    'readwrite'
  )
  let updated: Session | undefined
  await Promise.all([
    (async () => {
      try {
        await assertPortableRevision(tx, revision)
        const sessions = tx.objectStore('sessions')
        const session = await sessions.get(id)
        if (session) {
          session.title = title
          await sessions.put(session)
          await tx.objectStore('sessionSummaries').put(storedSummary(session))
          await markBackupChanged(tx)
          updated = session
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  if (updated && !usingMemoryStorage) {
    mirrorSession(updated)
  }
  notifySessionChange(id)
}

export const setSessionsPinned = async (ids: ReadonlySet<string>, pinned: boolean): Promise<void> => {
  const revision = getPortableRevision()
  const changed: Session[] = []
  const tx = (await getDB()).transaction(
    ['sessions', 'sessionSummaries', 'snapshotMeta'],
    'readwrite'
  )
  await Promise.all([
    (async () => {
      try {
        await assertPortableRevision(tx, revision)
        const sessions = tx.objectStore('sessions')
        const summaries = tx.objectStore('sessionSummaries')
        for (const id of ids) {
          const summary = await summaries.get(id)
          if (!summary) {
            throw new Error(`Session ${id} is missing from local storage`)
          }
          if (Boolean(summary.pinned) === pinned) {
            continue
          }
          const session = await sessions.get(id)
          if (!session) {
            throw new Error(`Session ${id} is missing from local storage`)
          }
          const pinState = pinned || undefined
          const saved = { ...session, pinned: pinState }
          await sessions.put(saved)
          await summaries.put({ ...summary, pinned: pinState })
          changed.push(saved)
        }
        if (changed.length) {
          await markBackupChanged(tx)
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  if (!usingMemoryStorage) {
    changed.forEach(mirrorSession)
  }
}

/** 删除会话，仅清理已无会话引用的本地原件；远端文件不删。 */
export const deleteSessions = async (sessionIds: ReadonlySet<string>): Promise<void> => {
  const revision = getPortableRevision()
  const removed: string[] = []
  const tx = (await getDB()).transaction(
    ['sessions', 'sessionSummaries', 'files', 'memorySources', 'snapshotMeta'],
    'readwrite'
  )
  await Promise.all([
    (async () => {
      try {
        await assertPortableRevision(tx, revision)
        const summaries = tx.objectStore('sessionSummaries')
        const sessions = tx.objectStore('sessions')
        const memorySources = tx.objectStore('memorySources')
        const fileIds = new Set<string>()
        for (const sessionId of sessionIds) {
          const summary = await summaries.get(sessionId)
          for (const id of summary?.fileIds ?? []) {
            fileIds.add(id)
          }
          await sessions.delete(sessionId)
          await summaries.delete(sessionId)
          await memorySources.delete(sessionId)
        }
        for (const id of fileIds) {
          if ((await summaries.index('fileIds').count(id)) === 0) {
            await tx.objectStore('files').delete(id)
            removed.push(id)
          }
        }
        if (sessionIds.size > 0) {
          if ((await sessions.count()) === 0) {
            await tx.objectStore('snapshotMeta').put({ id: 'mirrorRecovery', value: 0 })
          }
          await markBackupChanged(tx)
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  recordDiagnostic('session_deleted', 0, 0, { action: 'delete', sessions: sessionIds.size })
  for (const id of [...sessionIds].slice(0, 16)) {
    recordDiagnostic('session_deleted', 0, 0, { action: 'delete', sessionTag: sessionTag(id) })
  }
  if (!usingMemoryStorage && sessionIds.size) {
    mirrorDeleteSessions([...sessionIds])
    deleteMirroredFiles(removed)
  }
  for (const sessionId of sessionIds) {
    notifySessionChange(sessionId)
  }
}

export const saveFiles = async (files: StoredFile[]): Promise<void> => {
  const revision = getPortableRevision()
  const database = await getDB()
  const tx = database.transaction(['files', 'snapshotMeta'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        await assertPortableRevision(tx, revision)
        const target = tx.objectStore('files')
        await Promise.all(files.map((file) => target.put(file)))
        if (files.length > 0) {
          await markBackupChanged(tx)
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  if (!usingMemoryStorage) {
    void queueAttachmentMirror(database, files.map((file) => file.id))
  }
}

export const loadFile = async (id: string): Promise<Blob | undefined> => {
  const database = await getDB()
  const local = await database.get('files', id)
  if (local || usingMemoryStorage) {
    return local?.blob
  }
  try {
    return await restoreAttachment(database, id)
  } catch {
    recordDiagnostic('mirror_error')
    return undefined
  }
}

/** 删除原件：编辑提问时新加又撤掉的附件，避免留下无人引用的 Blob。 */
export const deleteFiles = async (ids: readonly string[]): Promise<void> => {
  if (ids.length === 0) {
    return
  }
  const revision = getPortableRevision()
  const tx = (await getDB()).transaction(['files', 'snapshotMeta'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        await assertPortableRevision(tx, revision)
        await Promise.all(ids.map((id) => tx.objectStore('files').delete(id)))
        await markBackupChanged(tx)
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  if (!usingMemoryStorage) {
    deleteMirroredFiles(ids)
  }
}

/** 当前导入写入的批次。提交只接受这些批次，其他页面清理暂存时可检测到缺失。 */
export type HistoryStaging = {
  sessions: string[]
  files: string[]
  memoryOptOuts?: Set<string>
}

/** 开始时清除中断遗留的数据；失败时只清理本次写入。 */
export const clearStaging = async (stage?: HistoryStaging): Promise<void> => {
  const tx = (await getDB()).transaction(['sessionsStaging', 'filesStaging'], 'readwrite')
  const sessions = tx.objectStore('sessionsStaging')
  const files = tx.objectStore('filesStaging')
  await Promise.all([
    stage ? Promise.all(stage.sessions.map((id) => sessions.delete(id))) : sessions.clear(),
    stage ? Promise.all(stage.files.map((id) => files.delete(id))) : files.clear(),
    tx.done,
  ])
}

export const addStagingSessions = async (
  stage: HistoryStaging,
  sessions: readonly Session[]
): Promise<void> => {
  const id = createId()
  stage.sessions.push(id)
  await (await getDB()).add('sessionsStaging', { id, sessions })
}

export const saveStagingFiles = async (
  stage: HistoryStaging,
  files: readonly StoredFile[]
): Promise<void> => {
  const id = createId()
  stage.files.push(id)
  const revision = getPortableRevision()
  const tx = (await getDB()).transaction(['filesStaging', 'snapshotMeta'], 'readwrite')
  await Promise.all([
    (async () => {
      await assertPortableRevision(tx, revision)
      await tx.objectStore('filesStaging').add({ id, files })
    })(),
    tx.done,
  ])
}

/** 整批共享新 ID，防止原件、缺失原件的引用与本机同 ID 文件串用。 */
const remapAttachments = (session: Session, ids: Map<string, string>) => {
  const localId = (id: string) => {
    let local = ids.get(id)
    if (!local) {
      local = createId()
      ids.set(id, local)
    }
    return local
  }
  for (const message of session.messages) {
    if (message.role === 'user') {
      delete message.memoryConsent
      for (const file of message.files) {
        file.id = localId(file.id)
        if (file.audio) {
          file.audio.spectrogramId = localId(file.audio.spectrogramId)
        }
      }
      if (message.video) {
        message.video.id = localId(message.video.id)
        message.video.frameIds = message.video.frameIds.map(localId)
      }
    } else {
      for (const block of message.blocks) {
        if (block.type === 'client_tool_result' && block.cloudImage) {
          block.cloudImage.fileId = localId(block.cloudImage.fileId)
        }
      }
    }
  }
}

/** 同一事务提交正文、索引和原件。追加时也保护尚未落盘的本地会话。 */
export const commitStaging = async (
  stage: HistoryStaging,
  fileTypes: ReadonlyMap<string, string>,
  existingIds?: ReadonlySet<string>
): Promise<SessionSummary[]> => {
  const revision = getPortableRevision()
  const fileIds = new Map<string, string>()
  const addedFiles: string[] = []
  let skipped = 0
  const summaries: SessionSummary[] = []
  const database = await getDB()
  const tx = database.transaction(
    [
      'sessions',
      'sessionSummaries',
      'files',
      'sessionsStaging',
      'filesStaging',
      'globalMemory',
      'memorySources',
      'snapshotMeta',
    ],
    'readwrite'
  )
  const sessions = tx.objectStore('sessions')
  const summaryStore = tx.objectStore('sessionSummaries')
  const sources = tx.objectStore('memorySources')
  const files = tx.objectStore('files')
  const saveSession = async ({ memoryRestore, ...session }: Session) => {
    if (
      existingIds &&
      (existingIds.has(session.id) ||
        (await sessions.getKey(session.id)) !== undefined ||
        (await summaryStore.getKey(session.id)) !== undefined)
    ) {
      skipped++
      return
    }
    for (const message of session.messages) {
      if (message.role === 'user') {
        for (const file of message.files) {
          file.mimeType = fileTypes.get(file.id) ?? file.mimeType
        }
      }
    }
    if (existingIds) {
      remapAttachments(session, fileIds)
    }
    const summary = storedSummary(session)
    summaries.push(toSessionSummary(summary))
    await sessions.add(session)
    await summaryStore.add(summary)
    if (!__BETA__ || !isMemorySourceSession(session)) {
      return
    }
    if (existingIds) {
      // 只继承明确的禁用选择。不要把其他设备的记忆授权、待处理任务带到本机。
      if (
        (memoryRestore?.enabled === false || stage.memoryOptOuts?.has(session.id)) &&
        (await sources.getKey(session.id)) === undefined
      ) {
        await sources.add({ ...defaultMemorySource(session.id), enabled: false })
      }
    } else if (memoryRestore) {
      await sources.add({
        ...defaultMemorySource(session.id),
        ...memoryRestore,
        publicId: memoryRestore.active && memoryRestore.enabled ? createId() : undefined,
      })
    }
  }
  await Promise.all([
    (async () => {
      try {
        await assertPortableRevision(tx, revision)
        if (!existingIds) {
          await Promise.all([sessions.clear(), summaryStore.clear(), files.clear(), sources.clear()])
          const settings = tx.objectStore('globalMemory')
          const profile = await settings.get('profile')
          if (profile) {
            await settings.put({ ...profile, epoch: profile.epoch + 1, lease: undefined })
          }
        }
        const stagedSessions = tx.objectStore('sessionsStaging')
        for (const id of stage.sessions) {
          const batch = await stagedSessions.get(id)
          if (!batch) {
            throw new Error('Missing staged history sessions')
          }
          await Promise.all(batch.sessions.map(saveSession))
          await stagedSessions.delete(id)
        }
        const stagedFiles = tx.objectStore('filesStaging')
        for (const id of stage.files) {
          const batch = await stagedFiles.get(id)
          if (!batch) {
            throw new Error('Missing staged history files')
          }
          await Promise.all(
            batch.files.map((file) => {
              const local = existingIds ? fileIds.get(file.id) : file.id
              if (local === undefined) {
                return undefined
              }
              if (existingIds) {
                addedFiles.push(local)
              }
              return files.add({ ...file, id: local })
            })
          )
          await stagedFiles.delete(id)
        }
        if (!existingIds) {
          await tx.objectStore('snapshotMeta').put({ id: 'mirrorRecovery', value: 0 })
        }
        if (!existingIds || summaries.length) {
          await markBackupChanged(tx)
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  if (existingIds) {
    recordDiagnostic('history_appended', 0, 0, {
      action: 'append',
      sessions: summaries.length,
      skipped,
      files: addedFiles.length,
    })
    if (summaries.length && !usingMemoryStorage && hasSessionMirror()) {
      void queueAttachmentMirror(database, addedFiles)
      await mirrorSummaries(database, summaries).catch(() => recordDiagnostic('mirror_error'))
    }
  } else {
    recordDiagnostic('history_replaced', 0, 0, { action: 'replace', sessions: summaries.length })
    await replaceSessionMirror()
    notifyMemoryChange('profile')
  }
  if (!existingIds || summaries.length) {
    notifySessionChange(null)
  }
  // 与 getAll 一样按主键返回，更新时间相同的会话在重新启动后仍保持原顺序。
  return summaries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/**
 * 无标记的空库可恢复，mirrorRecovery 为 0 表示用户主动清空或替换，
 * 1 表示上次只恢复了部分记录，下次启动仍需重试缺失的行。
 */
export const rehydrateFromMirror = async (empty: boolean) => {
  const database = await getDB()
  if (usingMemoryStorage || !hasSessionMirror()) {
    return { restored: 0, cleared: false }
  }
  const state = await database.get('snapshotMeta', 'mirrorRecovery')
  if (state?.value === 0 || (!empty && !state)) {
    return { restored: 0, cleared: empty && state?.value === 0 }
  }
  const mirrored = listMirroredSessions()
  if (mirrored?.size === 0) {
    return { restored: 0, cleared: false }
  }
  // 单独提交重试标记。原生索引暂不可用或回灌事务失败时，即使用户新建了对话也能重试。
  if (!state) {
    const start = database.transaction('snapshotMeta', 'readwrite')
    await Promise.all([
      start.store.get('mirrorRecovery').then((current) => {
        if (!current) {
          return start.store.add({ id: 'mirrorRecovery', value: 1 })
        }
        return undefined
      }),
      start.done,
    ])
  }
  if (!mirrored) {
    return { restored: 0, cleared: false }
  }
  const tx = database.transaction(['sessions', 'sessionSummaries', 'snapshotMeta'], 'readwrite')
  let restored = 0
  let incomplete = false
  await Promise.all([
    (async () => {
      try {
        const meta = tx.objectStore('snapshotMeta')
        const sessions = tx.objectStore('sessions')
        const summaries = tx.objectStore('sessionSummaries')
        // 读索引期间可能已完成导入或清空。检查正文主键，绝不以缺少摘要为由覆盖正文。
        if ((await meta.get('mirrorRecovery'))?.value === 0) {
          return
        }
        for (const id of mirrored.keys()) {
          if ((await summaries.getKey(id)) && (await sessions.getKey(id))) {
            continue
          }
          const local = await sessions.get(id)
          const session = local ?? readMirroredSession(id)
          let summary: StoredSessionSummary
          try {
            if (!session) {
              incomplete = true
              continue
            }
            summary = storedSummary(session)
          } catch {
            recordDiagnostic('mirror_error')
            incomplete = true
            continue
          }
          if (!local) {
            await sessions.add(session)
          }
          await summaries.put(summary)
          restored++
        }
        if (!incomplete) {
          await meta.delete('mirrorRecovery')
        }
        if (restored) {
          await markBackupChanged(tx)
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  if (restored) {
    notifySessionChange(null)
  }
  return { restored, cleared: false }
}

/** 后台只补写，绝不根据一次空读或不完整的恢复结果推断删除。 */
const syncSessions = async (): Promise<void> => {
  const mirrored = listMirroredSessions()
  if (!mirrored) {
    return
  }
  const summaries = await loadSessionSummaries()
  await mirrorSummaries(
    await getDB(),
    summaries.filter((item) => mirrored.get(item.id) !== item.updatedAt)
  )
}

const mirrorSummaries = async (database: IDBPDatabase<ChatDB>, summaries: SessionSummary[]) => {
  for (const item of summaries) {
    // 每次只保留一条正文。在只读事务释放前过桥，后续删除或修改会在它之后生效。
    const tx = database.transaction('sessions')
    await Promise.all([
      tx.store.get(item.id).then((session) => {
        if (session) {
          mirrorSession(session)
        }
      }),
      tx.done,
    ])
  }
}

export const syncMirror = async (): Promise<void> => {
  if (!hasSessionMirror() || !(await hasPersistentStorage())) {
    return
  }
  const database = await getDB()
  const report = () => recordDiagnostic('mirror_error')
  await Promise.all([
    syncSessions().catch(report),
    restoreAttachments(database).catch(report),
    syncAttachments(database).catch(report),
  ])
}

/** 替换后即使 ID 相同也不能复用旧正文和附件，视频分片复制不阻塞导入完成。 */
export const replaceSessionMirror = async () => {
  if (!hasSessionMirror() || usingMemoryStorage) {
    return
  }
  clearMirroredSessions()
  deleteMirroredFiles()
  void getDB().then(syncAttachments).catch(() => recordDiagnostic('mirror_error'))
  await syncSessions().catch(() => recordDiagnostic('mirror_error'))
}

/** 本地存储失败不打断对话，只在控制台留痕。elapsedMs 记录失败前耗时，用于区分超时与立即失败。 */
export const reportStorageError =
  (action: string, elapsedMs = 0, id?: string, pending?: number) =>
  (error: unknown) => {
    recordDiagnostic(
      action === 'read session' || action === 'read local sessions'
        ? 'session_read_error'
        : action === 'save session' || action === 'rename session' ||
            action === 'pin sessions' || action === 'delete session'
          ? 'session_write_error'
          : 'storage_error',
      0,
      elapsedMs,
      {
        action: action === 'read local sessions' ? 'list'
          : action === 'read session' ? 'read'
          : action === 'save session' ? 'save'
          : action === 'rename session' ? 'rename'
          : action === 'pin sessions' ? 'pin'
          : action === 'delete session' ? 'delete'
          : action === 'fork session' ? 'fork' : 'other',
        reason: diagnosticReason(error),
        sessionTag: id ? sessionTag(id) : undefined,
        pending,
      }
    )
    // eslint-disable-next-line no-console
    console.error(`[storage] ${action} failed`, error)
  }
