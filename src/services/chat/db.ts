import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { createId } from '../../utils/id.js'
import type { StoredChatBackground } from '../chatBackground.js'
import type { StoredLiveAvatarSet } from '../liveAvatar.js'
import { createMemoryDB } from './memoryDB.js'
import {
  defaultMemorySource,
  emptyMemoryProfile,
  isMemorySession,
  MEMORY_IDLE_MS,
  type MemoryProfile,
  type MemorySource,
  type MemoryTurn,
} from './memoryModel.js'
import { toSessionSummary, type Session, type SessionSummary } from './types.js'

/** IndexedDB 存储结构版本；新增或调整存储、索引时递增。 */
const DB_VERSION = 14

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

export type SnapshotMeta = { id: 'revision' | 'portableMigration'; value: number }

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
   * 全部校验通过后在一个事务中替换正式数据并清空暂存，失败时只清空暂存。
   */
  sessionsStaging: { key: string; value: Session }
  filesStaging: { key: string; value: StoredFile }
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
}

export const readPortableRevision = async (tx: SnapshotMetaReader) =>
  (await tx.objectStore('snapshotMeta').get('revision'))?.value ?? 0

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

const openDatabase = (): Promise<IDBPDatabase<ChatDB>> => {
  if (isEphemeralStorage) {
    return Promise.resolve(createMemoryDB(STORE_NAMES) as unknown as IDBPDatabase<ChatDB>)
  }
  return openDB<ChatDB>('chat-demo', DB_VERSION, {
    upgrade(db, oldVersion, _newVersion, tx) {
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
    blocking() {
      void dbPromise?.then((database) => database.close())
      dbPromise = null
    },
    terminated() {
      dbPromise = null
    },
  })
}

// 每个操作拿到连接后立即创建事务；IndexedDB 按创建顺序执行范围重叠的事务，读取总能看到之前发起的写入。
export const getDB = () =>
  (dbPromise ??= openDatabase().catch((error: unknown) => {
    if (isStorageDenied(error)) {
      // 探测通过但实际打开被拒（如无痕模式）：同样退回内存库，避免整页不可用。
      usingMemoryStorage = true
      return createMemoryDB(STORE_NAMES) as unknown as IDBPDatabase<ChatDB>
    }
    // 打开失败后允许界面重试，避免一直复用已拒绝的 Promise。
    dbPromise = null
    throw error
  }))

export const loadSessionSummaries = async (): Promise<SessionSummary[]> =>
  (await (await getDB()).getAll('sessionSummaries')).map(toSessionSummary)

export const loadSession = async (id: string): Promise<Session | undefined> =>
  (await getDB()).get('sessions', id)

export const hasPersistentStorage = async (): Promise<boolean> => {
  await getDB()
  return !usingMemoryStorage
}

/** 按主键分批读正文，避免将整个历史一次反序列化，也让写入能在批次之间提交。 */
export async function* readSessionBatches(): AsyncGenerator<Session[]> {
  const database = await getDB()
  const batchSize = 128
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
  initiallyExcluded = false
): Promise<void> => {
  const revision = getPortableRevision()
  const summary = storedSummary(session)
  const managesMemory =
    __BETA__ && (memoryTurn !== undefined || initiallyExcluded) && isMemorySession(session)
  const stores = ['sessions', 'sessionSummaries', 'files', 'snapshotMeta'] as const
  const tx = (await getDB()).transaction(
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
        await tx.objectStore('sessions').put(session)
        await tx.objectStore('sessionSummaries').put(summary)
        if (!managesMemory) {
          return
        }
        const sources = tx.objectStore('memorySources')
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
  notifySessionChange(session.id)
}

/** 未打开的会话也可重命名，只读取该会话，原子更新详情和列表。 */
export const renameSession = async (id: string, title: string): Promise<void> => {
  const revision = getPortableRevision()
  const tx = (await getDB()).transaction(
    ['sessions', 'sessionSummaries', 'snapshotMeta'],
    'readwrite'
  )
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
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  notifySessionChange(id)
}

/** 删除会话，仅清理已无会话引用的本地原件；远端文件不删。 */
export const deleteSession = async (sessionId: string): Promise<void> => {
  const revision = getPortableRevision()
  const tx = (await getDB()).transaction(
    ['sessions', 'sessionSummaries', 'files', 'memorySources', 'snapshotMeta'],
    'readwrite'
  )
  await Promise.all([
    (async () => {
      try {
        await assertPortableRevision(tx, revision)
        const summaries = tx.objectStore('sessionSummaries')
        const summary = await summaries.get(sessionId)
        await tx.objectStore('sessions').delete(sessionId)
        await summaries.delete(sessionId)
        await tx.objectStore('memorySources').delete(sessionId)
        for (const id of summary?.fileIds ?? []) {
          if ((await summaries.index('fileIds').count(id)) === 0) {
            await tx.objectStore('files').delete(id)
          }
        }
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  notifySessionChange(sessionId)
}

const putFiles = async (store: 'files' | 'filesStaging', files: StoredFile[]) => {
  const revision = getPortableRevision()
  const tx = (await getDB()).transaction([store, 'snapshotMeta'], 'readwrite')
  await Promise.all([
    (async () => {
      try {
        await assertPortableRevision(tx, revision)
        const target = tx.objectStore(store)
        await Promise.all(files.map((file) => target.put(file)))
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

export const saveFiles = (files: StoredFile[]): Promise<void> => putFiles('files', files)

export const loadFile = async (id: string): Promise<Blob | undefined> =>
  (await (await getDB()).get('files', id))?.blob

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
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
}

/** 清空导入暂存：开始导入前清除上次中断（如关闭页面）遗留的数据，导入失败后清除本次写入。 */
export const clearStaging = async (): Promise<void> => {
  const tx = (await getDB()).transaction(['sessionsStaging', 'filesStaging'], 'readwrite')
  await Promise.all([
    tx.objectStore('sessionsStaging').clear(),
    tx.objectStore('filesStaging').clear(),
    tx.done,
  ])
}

export const addStagingSessions = async (sessions: readonly Session[]): Promise<void> => {
  const tx = (await getDB()).transaction('sessionsStaging', 'readwrite')
  const writes: Promise<unknown>[] = [tx.done]
  try {
    for (const session of sessions) {
      writes.push(tx.store.add(session))
    }
    await Promise.all(writes)
  } catch (error) {
    abortTransaction(tx)
    await Promise.allSettled(writes)
    throw error
  }
}

export const saveStagingFiles = (files: StoredFile[]): Promise<void> =>
  putFiles('filesStaging', files)

/** 附件原件位于会话 JSON 之后；全部读完后回填 MIME，保留归档给出的 isImage 标识。 */
export const updateStagingFileTypes = async (types: ReadonlyMap<string, string>): Promise<void> => {
  const tx = (await getDB()).transaction('sessionsStaging', 'readwrite')
  await Promise.all([
    (async () => {
      for (let cursor = await tx.store.openCursor(); cursor; cursor = await cursor.continue()) {
        const session = cursor.value
        let changed = false
        for (const message of session.messages) {
          if (message.role !== 'user') {
            continue
          }
          for (const file of message.files) {
            const type = types.get(file.id) ?? (file.audio ? file.mimeType : '')
            if (file.mimeType !== type) {
              file.mimeType = type
              changed = true
            }
          }
        }
        if (changed) {
          await cursor.update(session)
        }
      }
    })(),
    tx.done,
  ])
}

/**
 * 导入完成后用暂存替换正式数据：同一事务中替换会话、摘要和原件，并清空暂存。
 * 逐条游标复制，同一时间只读取一条记录；事务失败时整体回滚，正式数据不变。
 */
export const commitStaging = async (): Promise<SessionSummary[]> => {
  const revision = getPortableRevision()
  const summaries: SessionSummary[] = []
  const tx = (await getDB()).transaction(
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
  const move = async (from: 'sessionsStaging' | 'filesStaging', to: 'sessions' | 'files') => {
    try {
      const target = tx.objectStore(to)
      await target.clear()
      if (to === 'sessions') {
        await tx.objectStore('sessionSummaries').clear()
        await resetMemorySources()
      }
      for (
        let cursor = await tx.objectStore(from).openCursor();
        cursor;
        cursor = await cursor.continue()
      ) {
        if (to === 'sessions') {
          const { memoryRestore, ...session } = cursor.value as Session
          await tx.objectStore('sessions').put(session)
          const summary = storedSummary(session)
          await tx.objectStore('sessionSummaries').put(summary)
          summaries.push(toSessionSummary(summary))
          if (__BETA__ && memoryRestore && isMemorySession(session)) {
            await tx.objectStore('memorySources').put({
              ...defaultMemorySource(session.id),
              ...memoryRestore,
              publicId: memoryRestore.active && memoryRestore.enabled ? createId() : undefined,
            })
          }
        } else {
          await tx.objectStore('files').put(cursor.value as StoredFile)
        }
      }
      await tx.objectStore(from).clear()
    } catch (error) {
      // 同步抛出的错误不会让事务自动回滚，需显式中止，避免只提交清空和部分移入。
      abortTransaction(tx)
      throw error
    }
  }
  const resetMemorySources = async () => {
    try {
      const settings = tx.objectStore('globalMemory')
      const profile = await settings.get('profile')
      if (profile) {
        await settings.put({
          ...profile,
          epoch: profile.epoch + 1,
          lease: undefined,
        })
      }
      await tx.objectStore('memorySources').clear()
    } catch (error) {
      abortTransaction(tx)
      throw error
    }
  }
  await Promise.all([
    (async () => {
      try {
        await assertPortableRevision(tx, revision)
        await Promise.all([move('sessionsStaging', 'sessions'), move('filesStaging', 'files')])
      } catch (error) {
        abortTransaction(tx)
        throw error
      }
    })(),
    tx.done,
  ])
  notifySessionChange(null)
  notifyMemoryChange('profile')
  // 直接返回本次提交的列表，调用方无需在替换成功后再发起可能失败的读取。
  return summaries
}

/** 本地存储失败不打断对话，只在控制台留痕 */
export const reportStorageError = (action: string) => (error: unknown) => {
  // eslint-disable-next-line no-console
  console.error(`[storage] ${action} failed`, error)
}
