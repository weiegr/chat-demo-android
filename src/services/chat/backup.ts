import { clearIndependent } from '../billing/independent.js'
import { formatDate } from '../../utils/format.js'
import * as db from './db.js'
import { BackupError } from './history/errors.js'
import { listSessionMemoryStates } from './memoryStorage.js'
import { commitDraftReplies, importStagedHistory, useChatStore, type HistoryImportMode } from './store.js'
import type { Session } from './types.js'

export type { HistoryImportMode } from './store.js'
export { BackupError } from './history/errors.js'

// 导入、导出与全部删除串行处理，避免读取归档时数据被清空或两个替换事务交错。
let backupQueue: Promise<unknown> = Promise.resolve()

export const enqueueBackup = <T>(run: () => Promise<T>): Promise<T> => {
  const task = backupQueue.then(run)
  backupQueue = task.catch(() => {})
  return task
}

const backupFileName = (date: Date) => `deepseek_data-${formatDate(date)}.zip`

const EXPORT_SESSION_BATCH = 32

const createSessionSnapshotReader = () => {
  // 正在生成的回复还只在草稿槽里，先并入会话，导出的才是当前看到的内容。
  commitDraftReplies()
  // 固定导出开始时的列表和详情缓存，未打开的会话只在当前批次中保留。
  const { sessions, sessionCache } = useChatStore.getState()
  return async function* readSessions(): AsyncGenerator<Session> {
    for (let start = 0; start < sessions.length; start += EXPORT_SESSION_BATCH) {
      const batch = sessions.slice(start, start + EXPORT_SESSION_BATCH)
      const missingIds = batch.map(({ id }) => id).filter((id) => !Object.hasOwn(sessionCache, id))
      const stored = await db.loadSessionsById(missingIds)
      let next = 0
      for (const summary of batch) {
        const session = Object.hasOwn(sessionCache, summary.id)
          ? sessionCache[summary.id]
          : stored[next++]
        if (!session) {
          throw new Error(`History session disappeared during export: ${summary.id}`)
        }
        yield { ...session, ...summary }
      }
    }
  }
}

const buildHistoryExport = async (date: Date) => {
  const readSessions = createSessionSnapshotReader()
  const { exportArchive } = await import('./history/exportArchive.js')
  const memoryStates = __BETA__ ? await listSessionMemoryStates() : undefined
  return { name: backupFileName(date), blob: await exportArchive(readSessions(), memoryStates) }
}

/** 导出为历史会话导出格式的 ZIP，可再次导入。 */
export const exportHistory = () => enqueueBackup(() => buildHistoryExport(new Date()))

export type ExportRecord = {
  exportedAt: number
  fileName: string
  path?: string
  isAndroid: boolean
}

const LAST_EXPORT_KEY = 'chat-demo:last-export'
let nextExportRequestId = 1

export const getLastExportRecord = (): ExportRecord | null => {
  try {
    const raw = localStorage.getItem(LAST_EXPORT_KEY)
    if (!raw) {
      return null
    }
    const parsed: unknown = JSON.parse(raw)
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as ExportRecord).exportedAt === 'number' &&
      typeof (parsed as ExportRecord).fileName === 'string' &&
      typeof (parsed as ExportRecord).isAndroid === 'boolean'
    ) {
      const rec = parsed as ExportRecord
      return {
        exportedAt: rec.exportedAt,
        fileName: rec.fileName,
        isAndroid: rec.isAndroid,
        ...(typeof rec.path === 'string' ? { path: rec.path } : {}),
      }
    }
    return null
  } catch {
    return null
  }
}

const saveLastExportRecord = (record: ExportRecord) => {
  try {
    localStorage.setItem(LAST_EXPORT_KEY, JSON.stringify(record))
  } catch {
    // 隐私模式或存储受限时忽略持久化
  }
}

interface AndroidExportBridge {
  supportsChunkedExport?: () => boolean
  beginExportFile?: (requestId: number, fileName: string, mimeType: string) => void
  beginAutoSnapshotExport?: (requestId: number, fileName: string) => void
  writeExportChunk?: (requestId: number, seq: number, base64Chunk: string) => void
  finishExportFile?: (requestId: number) => void
  abortExportFile?: (requestId: number) => void
  saveExportFile?: (requestId: number, base64: string, fileName: string, mimeType: string) => void
  exportDiagnosticLog?: (requestId: number, fileName: string) => void
  openDownloadsFolder?: () => boolean
  openSavedExportFolder?: (kind: ExportFolderKind, path: string) => boolean
}

type AndroidChunkedExportBridge = Required<
  Pick<
    AndroidExportBridge,
    'beginExportFile' | 'writeExportChunk' | 'finishExportFile' | 'abortExportFile'
  >
>

interface AndroidExportEventDetail {
  requestId?: number
  ok?: boolean
  fileName?: string
  path?: string
  message?: string
}

interface AndroidExportStepDetail {
  requestId?: number
  seq?: number
  ok?: boolean
  message?: string
}

const getAndroidExportBridge = (): AndroidExportBridge | undefined =>
  (window as Window & { AndroidHost?: AndroidExportBridge }).AndroidHost

const hasChunkedAndroidExport = (
  bridge: AndroidExportBridge | undefined
): bridge is AndroidChunkedExportBridge =>
  Boolean(
    bridge?.supportsChunkedExport?.() &&
    bridge.beginExportFile &&
    bridge.writeExportChunk &&
    bridge.finishExportFile &&
    bridge.abortExportFile
  )

const bytesToBase64 = (bytes: Uint8Array): string => {
  if (typeof bytes.toBase64 === 'function') {
    return bytes.toBase64()
  }
  // 旧 WebView 的函数参数数量有限，分段构造二进制字符串后统一添加 Base64 填充。
  const step = 8192
  let binary = ''
  for (let offset = 0; offset < bytes.byteLength; offset += step) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + step))
  }
  return btoa(binary)
}

const waitExportStep = (requestId: number, seq: number, trigger: () => void): Promise<void> =>
  new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      window.removeEventListener('android-export-step', onStep)
    }
    const onStep = (event: Event) => {
      const detail = (event as CustomEvent<AndroidExportStepDetail | undefined>).detail
      if (!detail || detail.requestId !== requestId || detail.seq !== seq) {
        return
      }
      cleanup()
      if (detail.ok) {
        resolve()
      } else {
        reject(new Error(detail.message || 'Failed to write export chunk'))
      }
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('Export timed out'))
    }, 60_000)

    window.addEventListener('android-export-step', onStep)
    try {
      trigger()
    } catch (error) {
      cleanup()
      reject(error instanceof Error ? error : new Error('Failed to write export chunk'))
    }
  })

const waitExportFinish = (
  requestId: number,
  name: string,
  trigger: () => void,
  timeoutMs = 60_000
): Promise<{ fileName: string; path: string }> =>
  new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      window.removeEventListener('android-export-result', onResult)
    }
    const onResult = (event: Event) => {
      const detail = (event as CustomEvent<AndroidExportEventDetail | undefined>).detail
      if (!detail || detail.requestId !== requestId) {
        return
      }
      cleanup()
      if (detail.ok && detail.path) {
        resolve({ fileName: detail.fileName || name, path: detail.path })
      } else {
        reject(new Error(detail.message || 'Failed to save archive'))
      }
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('Export timed out'))
    }, timeoutMs)

    window.addEventListener('android-export-result', onResult)
    try {
      trigger()
    } catch (error) {
      cleanup()
      reject(error instanceof Error ? error : new Error('Failed to save archive'))
    }
  })

export const saveNativeDiagnosticLog = (name: string): Promise<ExportRecord> | undefined => {
  const bridge = getAndroidExportBridge()
  if (!bridge?.exportDiagnosticLog) {
    return undefined
  }
  const requestId = nextExportRequestId++
  return waitExportFinish(requestId, name, () => bridge.exportDiagnosticLog?.(requestId, name)).then(
    (saved) => ({ ...saved, exportedAt: Date.now(), isAndroid: true })
  )
}

type ArchiveSink = (chunk: Uint8Array) => Promise<void> | void
type StreamExport = (sink: ArchiveSink) => Promise<void>

const exportStreamToAndroid = async (
  bridge: AndroidChunkedExportBridge,
  name: string,
  write: StreamExport,
  mimeType: string,
  automaticSnapshot = false
): Promise<{ fileName: string; path: string }> => {
  const requestId = nextExportRequestId++
  let seq = 1
  try {
    await waitExportStep(requestId, 0, () => {
      if (automaticSnapshot) {
        const host = getAndroidExportBridge()
        if (!host?.beginAutoSnapshotExport) {
          throw new Error('Local auto backup is unavailable')
        }
        host.beginAutoSnapshotExport(requestId, name)
      } else {
        bridge.beginExportFile(requestId, name, mimeType)
      }
    })
    await write(async (chunk) => {
      if (chunk.byteLength === 0) {
        return
      }
      const currentSeq = seq++
      const base64Chunk = bytesToBase64(chunk)
      await waitExportStep(requestId, currentSeq, () => {
        bridge.writeExportChunk(requestId, currentSeq, base64Chunk)
      })
    })
    return await waitExportFinish(
      requestId, name, () => bridge.finishExportFile(requestId), automaticSnapshot ? 300_000 : 60_000
    )
  } catch (error) {
    try {
      bridge.abortExportFile(requestId)
    } catch {
      // 忽略清理异常，保留原始导出错误
    }
    throw error
  }
}

export const canSaveAutomaticSnapshot = () => {
  const bridge = getAndroidExportBridge()
  return Boolean(bridge?.beginAutoSnapshotExport && hasChunkedAndroidExport(bridge))
}

export const saveAutomaticSnapshot = async (
  name: string,
  write: StreamExport
): Promise<ExportRecord> => {
  const bridge = getAndroidExportBridge()
  if (!bridge?.beginAutoSnapshotExport || !hasChunkedAndroidExport(bridge)) {
    throw new Error('Local auto backup is unavailable')
  }
  const saved = await exportStreamToAndroid(bridge, name, write, 'application/zip', true)
  return { ...saved, exportedAt: Date.now(), isAndroid: true }
}

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const commaIndex = result.indexOf(',')
      if (commaIndex === -1) {
        reject(new Error('Failed to encode archive'))
        return
      }
      resolve(result.slice(commaIndex + 1))
    }
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read archive'))
    reader.readAsDataURL(blob)
  })

const saveBlobInAndroid = async (
  bridge: Required<Pick<AndroidExportBridge, 'saveExportFile'>>,
  name: string,
  blob: Blob
): Promise<{ fileName: string; path: string }> => {
  const base64 = await blobToBase64(blob)
  const requestId = nextExportRequestId++
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      window.removeEventListener('android-export-result', onResult)
    }
    const onResult = (event: Event) => {
      const detail = (event as CustomEvent<AndroidExportEventDetail | undefined>).detail
      if (!detail || detail.requestId !== requestId) {
        return
      }
      cleanup()
      if (detail.ok && detail.path) {
        resolve({ fileName: detail.fileName || name, path: detail.path })
      } else {
        reject(new Error(detail.message || 'Failed to save archive'))
      }
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('Export timed out'))
    }, 60_000)

    window.addEventListener('android-export-result', onResult)
    bridge.saveExportFile(requestId, base64, name, blob.type || 'application/zip')
  })
}

const triggerBrowserDownload = (name: string, blob: Blob) => {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export const saveArchiveExport = async (
  name: string,
  write: StreamExport,
  buildBlob: () => Promise<Blob>,
  mimeType = 'application/zip'
): Promise<ExportRecord> => {
  const bridge = getAndroidExportBridge()
  if (hasChunkedAndroidExport(bridge)) {
    const saved = await exportStreamToAndroid(bridge, name, write, mimeType)
    return {
      exportedAt: Date.now(),
      fileName: saved.fileName,
      path: saved.path,
      isAndroid: true,
    }
  }
  const blob = await buildBlob()
  if (bridge?.saveExportFile) {
    const saved = await saveBlobInAndroid(
      bridge as Required<Pick<AndroidExportBridge, 'saveExportFile'>>,
      name,
      blob
    )
    return {
      exportedAt: Date.now(),
      fileName: saved.fileName,
      path: saved.path,
      isAndroid: true,
    }
  }
  triggerBrowserDownload(name, blob)
  return {
    exportedAt: Date.now(),
    fileName: name,
    isAndroid: false,
  }
}

export const saveDownloadBlob = (name: string, blob: Blob) =>
  saveArchiveExport(name, async (write) => {
    const reader = blob.stream().getReader()
    try {
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        await write(chunk.value)
      }
    } finally {
      reader.releaseLock()
    }
  }, async () => blob, blob.type)

/** 导出全部历史会话并保存到设备。 */
export const exportAndSaveHistory = (): Promise<ExportRecord> =>
  enqueueBackup(async () => {
    const date = new Date()
    const record = await saveArchiveExport(
      backupFileName(date),
      async (sink) => {
        const readSessions = createSessionSnapshotReader()
        const { exportArchiveStream } = await import('./history/exportArchive.js')
        const memoryStates = __BETA__ ? await listSessionMemoryStates() : undefined
        await exportArchiveStream(readSessions(), sink, memoryStates)
      },
      async () => (await buildHistoryExport(date)).blob
    )
    saveLastExportRecord(record)
    return record
  })

/** 是否支持在当前宿主打开系统下载目录（Android 原生桥接可用时返回 true） */
export const canOpenExportFolder = (): boolean =>
  Boolean(getAndroidExportBridge()?.openDownloadsFolder)

/** 打开系统下载目录以查看导出的备份文件 */
export const openExportFolder = (): boolean => {
  try {
    return Boolean(getAndroidExportBridge()?.openDownloadsFolder?.())
  } catch {
    return false
  }
}

export type ExportFolderKind = 'backup' | 'log' | 'billing'

export const canOpenSavedExportFolder = (): boolean =>
  Boolean(getAndroidExportBridge()?.openSavedExportFolder) || canOpenExportFolder()

export const openSavedExportFolder = (kind: ExportFolderKind, path: string): boolean => {
  try {
    const bridge = getAndroidExportBridge()
    return bridge?.openSavedExportFolder
      ? bridge.openSavedExportFolder(kind, path)
      : openExportFolder()
  } catch {
    return false
  }
}

export type HistoryImportProgress =
  | { stage: 'preparing' }
  | { stage: 'reading'; bytesRead: number; percent: number; sessionCount: number }
  | { stage: 'saving'; sessionCount: number }

/**
 * 确认导入后调用：先检查 ZIP 格式与版本，校验失败时保留正在生成的回答；
 * 通过后从 ZIP 流式写入暂存，成功才追加或替换会话与原件。返回导入的会话数。
 */
export const importHistory = (
  file: File,
  onProgress?: (progress: HistoryImportProgress) => void,
  mode: HistoryImportMode = 'replace'
): Promise<number> =>
  enqueueBackup(async () => {
    onProgress?.({ stage: 'preparing' })
    const { prepareArchiveImport } = await import('./history/importArchive.js')
    let latestSessionCount = 0
    const totalSize = Math.max(1, file.size)
    const importToStaging = await prepareArchiveImport(file, ({ bytesRead, sessionCount }) => {
      latestSessionCount = sessionCount
      onProgress?.({
        stage: 'reading',
        bytesRead,
        percent: Math.min(99, Math.floor((bytesRead / totalSize) * 100)),
        sessionCount,
      })
    })
    return importStagedHistory(mode, importToStaging, () =>
      onProgress?.({ stage: 'saving', sessionCount: latestSessionCount })
    )
  })

interface AndroidDownloadBridge {
  hasUrlDownloadProxy?: () => boolean
}

const getAndroidDownloadBridge = (): AndroidDownloadBridge | undefined =>
  (window as Window & { AndroidHost?: AndroidDownloadBridge }).AndroidHost

/** 从输入文本中提取并校验 HTTP/HTTPS 下载链接 */
export const parseArchiveDownloadUrl = (raw: string): string => {
  const trimmed = raw.trim()
  if (!trimmed) {
    throw new BackupError('historyUrlInvalid')
  }
  const match = /https?:\/\/\S+/i.exec(trimmed)
  const candidate = match ? match[0].replace(/[),.;'"`>\]}]+$/, '') : trimmed
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new BackupError('historyUrlInvalid')
    }
    return parsed.toString()
  } catch (error) {
    if (error instanceof BackupError) {
      throw error
    }
    throw new BackupError('historyUrlInvalid')
  }
}

export type HistoryUrlImportProgress = { percent: number } | { downloadedBytes: number }

/** WebView 通过同源原生代理下载，分享内容与历史 ZIP 共用网络错误处理。 */
const downloadHistory = async (targetUrl: string, signal?: AbortSignal) => {
  const useAndroidProxy = Boolean(getAndroidDownloadBridge()?.hasUrlDownloadProxy?.())
  const fetchUrl = useAndroidProxy
    ? `${window.location.origin}/__android_proxy__?url=${encodeURIComponent(targetUrl)}`
    : targetUrl

  let response: Response
  try {
    response = await fetch(fetchUrl, { signal })
  } catch (error) {
    if (signal?.aborted) {
      throw error
    }
    throw new BackupError('historyUrlNetworkError')
  }

  if (!response.ok) {
    if (response.status === 403 || response.status === 404 || response.status === 410) {
      throw new BackupError('historyUrlExpiredOrNotFound')
    }
    throw new BackupError('historyUrlHttpFailed', { status: response.status })
  }
  return { response, useAndroidProxy }
}

export const importSharedChat = async (rawUrl: string, signal: AbortSignal): Promise<number> => {
  // 允许直接粘贴 Markdown 链接或分享文案。只取分享 ID，绝不转发原始 URL 或查询参数。
  const match = /(?:^|[\s([<「【：])https:\/\/chat\.deepseek\.com\/share\/([a-z0-9_-]+)\/?(?=$|[\s?#)\]>」】。，！])/i.exec(rawUrl)
  if (!match) {
    throw new BackupError('shareUrlInvalid')
  }
  const shareId = match[1]
  const { response } = await downloadHistory(
    `https://chat.deepseek.com/api/v0/share/content?share_id=${shareId}`,
    signal
  )
  const { readSharedChat } = await import('./history/sharedChat.js')
  const payload: unknown = await response.json().catch(() => null)
  signal.throwIfAborted()
  const session = await readSharedChat(shareId, payload)
  return enqueueBackup(() =>
    importStagedHistory('append', async (stage) => {
      signal.throwIfAborted()
      await db.addStagingSessions(stage, [session])
      signal.throwIfAborted()
      return new Map()
    })
  )
}

/** 通过 DeepSeek 历史对话导出 URL 直接下载 ZIP 并导入。 */
export const importHistoryFromUrl = async (
  rawUrl: string,
  signal?: AbortSignal,
  onProgress?: (progress: HistoryUrlImportProgress) => void,
  mode: HistoryImportMode = 'replace'
): Promise<number> => {
  const { response, useAndroidProxy } = await downloadHistory(parseArchiveDownloadUrl(rawUrl), signal)

  // 下载与归档读取共用一条进度，成功导入后才报 100%。
  const downloadWeight = 70
  let lastPercent = -1
  const reportPercent = (percent: number) => {
    if (percent !== lastPercent) {
      lastPercent = percent
      onProgress?.({ percent })
    }
  }

  let download = response
  if (onProgress && response.body) {
    const proxyLength = useAndroidProxy ? response.headers.get('X-Archive-Content-Length') : null
    const length = Number(proxyLength ?? response.headers.get('Content-Length'))
    const encoding = response.headers.get('Content-Encoding')
    const hasTotal =
      Number.isSafeInteger(length) && length > 0 && (!encoding || encoding === 'identity')
    let downloadedBytes = 0
    let lastBytesUpdate = -Infinity
    const stream = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          downloadedBytes += chunk.byteLength
          if (hasTotal) {
            reportPercent(
              Math.min(downloadWeight - 1, Math.floor((downloadedBytes / length) * downloadWeight))
            )
          } else {
            const now = performance.now()
            if (now - lastBytesUpdate >= 100) {
              lastBytesUpdate = now
              onProgress({ downloadedBytes })
            }
          }
          controller.enqueue(chunk)
        },
      })
    )
    download = new Response(stream, { headers: response.headers })
  }

  const blob = await download.blob()
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException('Aborted', 'AbortError')
  }
  if (blob.size === 0) {
    throw new BackupError('backupUnrecognized')
  }

  const file = new File([blob], 'deepseek-history.zip', {
    type: blob.type || 'application/zip',
  })
  reportPercent(downloadWeight)
  const count = await importHistory(
    file,
    onProgress &&
      ((progress) => {
        if (progress.stage === 'reading') {
          reportPercent(
            Math.min(
              99,
              downloadWeight +
                Math.floor((progress.bytesRead / Math.max(1, file.size)) * (100 - downloadWeight))
            )
          )
        } else if (progress.stage === 'saving') {
          reportPercent(99)
        }
      }),
    mode
  )
  reportPercent(100)
  return count
}

/** 确认删除后调用：以空历史原子替换全部本地会话与附件，保留 API Key 和其他设置。 */
export const clearHistory = (): Promise<void> =>
  enqueueBackup(async () => {
    await importStagedHistory('replace', async () => new Map())
    await clearIndependent()
  })
