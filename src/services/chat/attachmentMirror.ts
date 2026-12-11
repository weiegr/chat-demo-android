import type { IDBPDatabase } from 'idb'
import { withAbortDeadline } from '../../utils/abort.js'
import { recordDiagnostic } from '../diagnostics.js'
import type { ChatDB } from './db.js'

type Database = IDBPDatabase<ChatDB>
type FileBridge = {
  mirrorBeginFile(id: string, type: string, size: number): string | null
  mirrorAppendFile(token: string, data: string): boolean
  mirrorFinishFile(token: string, commit: boolean): boolean
  mirrorMissingFiles(ids: string): string | null
  mirrorDeleteFiles(ids: string | null): boolean
}

const getBridge = () => {
  const host =
    typeof window !== 'undefined'
      ? (window as Window & { AndroidHost?: Partial<FileBridge> }).AndroidHost
      : undefined
  return host?.mirrorBeginFile && host.mirrorMissingFiles ? (host as FileBridge) : undefined
}

// 单次过桥最多 256 KiB Base64。FileReader 在分片之间让出事件循环，不把整段视频转成字符串。
const CHUNK_SIZE = 192 * 1024
const INDEX_BATCH = 128
const encode = (chunk: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result)
      resolve(url.slice(url.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(chunk)
  })

const pending = new Set<string>()
const restoring = new Map<string, Promise<Blob | undefined>>()
let writing: Promise<void> | undefined
let active: string | undefined

const writeFile = async (database: Database, bridge: FileBridge, id: string) => {
  const file = await database.get('files', id)
  if (!file || active !== id) {
    return
  }
  const { blob } = file
  const token = bridge.mirrorBeginFile(id, blob.type, blob.size)
  if (!token) {
    throw new Error('Cannot start attachment mirror')
  }
  let committed = false
  try {
    for (let offset = 0; offset < blob.size; offset += CHUNK_SIZE) {
      const data = await encode(blob.slice(offset, offset + CHUNK_SIZE))
      if (active !== id) {
        return
      }
      if (!bridge.mirrorAppendFile(token, data)) {
        throw new Error('Cannot copy attachment')
      }
    }
    committed = bridge.mirrorFinishFile(token, true)
    if (!committed) {
      throw new Error('Cannot publish attachment')
    }
  } finally {
    if (!committed) {
      bridge.mirrorFinishFile(token, false)
    }
  }
}

// 只排队主键，每次从已提交的库里读一份 Blob。原生写入失败不影响发送或导入。
export const queueAttachmentMirror = (database: Database, ids: string[]) => {
  const bridge = getBridge()
  if (!bridge || !ids.length) {
    return
  }
  for (const id of ids) {
    restoring.delete(id)
    pending.add(id)
  }
  if (!writing) {
    writing = (async () => {
      for (const id of pending) {
        pending.delete(id)
        active = id
        try {
          await writeFile(database, bridge, id)
        } catch {
          recordDiagnostic('mirror_error')
        }
        active = undefined
      }
      writing = undefined
    })()
  }
  return writing
}

/** 只有显式删除和整库替换才移除镜像，同时使尚未结束的读写失效。 */
export const deleteMirroredFiles = (ids?: readonly string[]) => {
  const bridge = getBridge()
  if (!bridge || ids?.length === 0) {
    return
  }
  if (ids) {
    for (const id of ids) {
      pending.delete(id)
      restoring.delete(id)
      if (active === id) {
        active = undefined
      }
    }
  } else {
    pending.clear()
    restoring.clear()
    active = undefined
  }
  try {
    if (bridge.mirrorDeleteFiles(ids ? JSON.stringify(ids) : null)) {
      return
    }
  } catch {
    // 不能回滚已提交的主库操作。
  }
  recordDiagnostic('mirror_error')
}

const missing = (bridge: FileBridge, ids: string[]): string[] => {
  const raw = bridge.mirrorMissingFiles(JSON.stringify(ids))
  if (!raw) {
    throw new Error('Cannot list attachment mirror')
  }
  return JSON.parse(raw)
}

async function* batches(ids: string[]) {
  for (let i = 0; i < ids.length; i += INDEX_BATCH) {
    if (i) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    yield ids.slice(i, i + INDEX_BATCH)
  }
}

/** 同一原件的预览、补传与后台恢复复用请求。读取期间不得持有 IDB 事务。 */
export const restoreAttachment = (database: Database, id: string, indexed = false) => {
  const bridge = getBridge()
  if (!bridge) {
    return
  }
  const existing = restoring.get(id)
  if (existing) {
    return existing
  }
  const restore = async () => {
    // 历史归档允许只有元数据而没有原件的附件。
    if (!indexed && missing(bridge, [id]).length) {
      return
    }
    const blob = await withAbortDeadline(undefined, 120_000, async (signal) => {
      const response = await fetch('/__attachment_mirror__', {
        headers: { 'X-Abyss-Attachment': encodeURIComponent(id) },
        cache: 'no-store',
        signal,
      })
      const size = response.headers.get('X-Abyss-Size')
      const type = response.headers.get('X-Abyss-Type')
      if (!response.ok || size === null || type === null) {
        throw new Error('Cannot read attachment mirror')
      }
      const data = await response.blob()
      if (data.size !== Number(size)) {
        throw new Error('Truncated attachment')
      }
      return data.slice(0, data.size, decodeURIComponent(type))
    })
    if (restoring.get(id) !== task) {
      return
    }
    const tx = database.transaction(['files', 'sessionSummaries'], 'readwrite')
    const files = tx.objectStore('files')
    const [result] = await Promise.all([
      (async () => {
        const current = await files.get(id)
        if (current) {
          return current.blob
        }
        if (await tx.objectStore('sessionSummaries').index('fileIds').count(id)) {
          await files.add({ id, blob })
          return blob
        }
        return undefined
      })(),
      tx.done,
    ])
    return result
  }
  const task: Promise<Blob | undefined> = restore().finally(() => {
    if (restoring.get(id) === task) {
      restoring.delete(id)
    }
  })
  restoring.set(id, task)
  return task
}

/** 快照导出前也要补齐原件，不能让缺少视频的 ZIP 轮换掉完整备份。 */
export const restoreAttachments = async (database: Database) => {
  const bridge = getBridge()
  if (!bridge) {
    return
  }
  const tx = database.transaction(['files', 'sessionSummaries'])
  const [keys, summaries] = await Promise.all([
    tx.objectStore('files').getAllKeys(),
    tx.objectStore('sessionSummaries').getAll(),
    tx.done,
  ])
  const local = new Set(keys)
  const ids = new Set(summaries.flatMap((summary) => summary.fileIds ?? []))
  let failed = false
  for await (const batch of batches([...ids].filter((id) => !local.has(id)))) {
    const absent = new Set(missing(bridge, batch))
    for (const id of batch) {
      if (absent.has(id)) {
        continue
      }
      try {
        await restoreAttachment(database, id, true)
      } catch {
        failed = true
      }
    }
  }
  if (failed) {
    throw new Error('Incomplete attachment recovery')
  }
}

/** 升级或上次写入中断后，分批检查本地原件，跳过已保存的文件。 */
export const syncAttachments = async (database: Database) => {
  const bridge = getBridge()
  if (!bridge) {
    return
  }
  const ids = await database.getAllKeys('files')
  for await (const batch of batches(ids)) {
    // 逐个补存，让刚发送的原件排在下一份历史视频之前。
    for (const id of missing(bridge, batch)) {
      if (active !== id) {
        await queueAttachmentMirror(database, [id])
      }
    }
  }
  await writing
}
