import { create } from 'zustand'
import type { LinkedMessage, TranslationMessage } from '../i18n/index.js'
import { getAbortReason, throwIfAborted } from '../utils/abort.js'
import { isUploadImageOversized, UnreadableImageError } from '../utils/resizeUploadImage.js'
import { diagnosticReason, recordDiagnostic } from './diagnostics.js'
import { ApiError, uploadFile } from './api/client.js'
import { classifyApiError, getUploadErrorInfo, isRetryableApiError } from './api/errors.js'
import type { FilePurpose } from './api/types.js'
import { getAudioMimeType, MAX_AUDIO_MB } from './audio/format.js'
import { collectIndependent, linkCharge } from './billing/capture.js'
import type { BillEntry } from './billing/model.js'
import { loadFile } from './chat/db.js'
import type { FileAttachment } from './chat/types.js'
import { ACCEPT_FILE_EXTS } from './uploadExts.js'

/** 允许上传的扩展名，按扩展名白名单过滤，清单见 uploadExts.ts */
export const ACCEPTED_EXTS = ACCEPT_FILE_EXTS
/** 选择文件对话框的过滤条件 */
export const ACCEPT = ACCEPTED_EXTS.map((ext) => `.${ext}`).join(',')
/** 单文件大小上限与 Files API 一致 */
export const MAX_SIZE_MB = 64
/** 按 user_data 上传的文件（纯文本、代码、表格、电子书）原文件上限更小 */
export const MAX_USER_DATA_SIZE_MB = 32
export const MAX_COUNT = 50
/** 同时上传的文件数 */
export const MAX_CONCURRENT_UPLOADS = 3

/** 文件扩展名（小写，不含点）；没有扩展名时为空 */
export const getFileExt = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export const isAcceptedExt = (name: string) => ACCEPTED_EXTS.includes(getFileExt(name))

/** 需要服务端做版面解析的文档；其余非图片文件（纯文本、代码、表格、电子书）无需解析 */
const LAYOUT_RECOGNITION_EXTS = new Set(['pdf', 'doc', 'docx', 'ppt', 'pptx'])

/** 上传时的 purpose：图片不传，PDF 与 Word、PPT 做版面解析，其余按 user_data 上传 */
export const getUploadPurpose = (name: string, isImage: boolean): FilePurpose | null => {
  if (isImage) {
    return null
  }
  return LAYOUT_RECOGNITION_EXTS.has(getFileExt(name)) ? 'rich_layout_recognition' : 'user_data'
}

/** 文件允许的最大体积（MB），按上传时的 purpose 区分 */
const getMaxSizeMB = (file: File) =>
  getUploadPurpose(file.name, isImage(resolveMimeType(file))) === 'user_data'
    ? MAX_USER_DATA_SIZE_MB
    : MAX_SIZE_MB

/** 添加前校验：格式 → 大小 → 数量，任一不满足即整批不添加 */
export const validateFiles = (
  files: File[],
  currentCount: number,
  audioAllowed = false
): TranslationMessage | null => {
  const isAcceptedAudio = (file: File) => audioAllowed && getAudioMimeType(file) !== undefined
  if (files.some((file) => !isAcceptedExt(file.name) && !isAcceptedAudio(file))) {
    return { key: 'uploadUnsupportedFormat' }
  }
  const sizeLimit = (file: File) => (isAcceptedAudio(file) ? MAX_AUDIO_MB : getMaxSizeMB(file))
  const oversized = files.find((file) => file.size > sizeLimit(file) * 1024 * 1024)
  if (oversized) {
    return { key: 'uploadMaxMBSize', params: { size: sizeLimit(oversized) } }
  }
  if (currentCount + files.length > MAX_COUNT) {
    return { key: 'uploadMaxFiles', params: { count: MAX_COUNT } }
  }
  return null
}

/**
 * 上传失败在附件上显示的文案：与设计稿状态对应的用具体原因，其余统一「上传失败」。
 * 服务端原文多为英文且较长，不直接展示。
 */
export const describeUploadError = (error: unknown, detailed = false): TranslationMessage => {
  if (error instanceof UnreadableImageError) {
    return { key: 'uploadImageUnreadable' }
  }
  if (classifyApiError(error) === 'serverBusy') {
    return { key: 'uploadServerBusy' }
  }
  const info = getUploadErrorInfo(error, detailed)
  if (info?.code === 'parseFailed') {
    return { key: detailed ? info.reasonKey : 'uploadParseFailed' }
  }
  return { key: 'uploadFileStatusFailed' }
}

type NoticeListener = (notice: LinkedMessage) => void
const noticeListeners = new Set<NoticeListener>()

/** 订阅需要额外提示的上传失败（配额达到上限），由界面层转成 toast */
export const onUploadNotice = (listener: NoticeListener) => {
  noticeListeners.add(listener)
  return () => {
    noticeListeners.delete(listener)
  }
}

/** 删除已上传文件的接口文档 */
const DELETE_FILE_DOCS_URL = 'https://api-docs.deepseek.com/api/delete-file'

/** 文件数或存储空间达到上限：附件上只放得下「上传失败」，原因另用 toast 说明并引导删除旧文件 */
export const describeUploadQuota = (error: unknown): LinkedMessage | undefined => {
  const info = getUploadErrorInfo(error)
  const link = { key: 'uploadDeleteFiles', href: DELETE_FILE_DOCS_URL } as const
  if (info?.code === 'fileCountLimit') {
    return { type: 'error', key: 'uploadFileCountLimit', params: { limit: info.limit ?? '' }, link }
  }
  if (info?.code === 'storageLimit') {
    return { type: 'error', key: 'uploadStorageLimit', params: { limit: info.limit ?? '' }, link }
  }
  return undefined
}

type Job = () => Promise<void>
const queue: Job[] = []
let running = 0

/**
 * 服务端判定图片数据无法解码的附件：下次补传必须重新编码，不能原样重发同一份坏字节。
 * 只记在内存里；刷新后标记丢失，最坏情况是再触发一次同样的报错并重新标记。
 */
const reencodeIds = new Set<string>()

/** 标记附件在下一次补传时强制重新编码（格式不支持或服务端解码失败时调用）。 */
export const requireImageReencode = (id: string) => {
  reencodeIds.add(id)
}

const next = () => {
  while (running < MAX_CONCURRENT_UPLOADS) {
    const job = queue.shift()
    if (!job) {
      return
    }
    running++
    void job().finally(() => {
      running--
      next()
    })
  }
}

/** 排队期间中止的任务不会发出请求。 */
const enqueueUpload = (
  apiKey: string,
  file: Blob,
  name: string,
  isImage: boolean,
  signal: AbortSignal,
  forceReencode: boolean
) =>
  new Promise<string>((resolve, reject) => {
    queue.push(async () => {
      if (signal.aborted) {
        reject(getAbortReason(signal))
        return
      }
      try {
        const type = isImage ? resolveMimeType({ name, type: file.type }) : file.type
        const body =
          file instanceof File && file.type === type
            ? file
            : new File([file], name, {
                type,
                ...(file instanceof File && { lastModified: file.lastModified }),
              })
        const uploaded = await uploadFile(apiKey, body, getUploadPurpose(name, isImage), signal, {
          forceReencode,
        })
        resolve(uploaded.id)
      } catch (error) {
        if (!signal.aborted) {
          recordDiagnostic('upload_error', error instanceof ApiError ? error.status : 0, 0, {
            action: 'upload', sizeKiB: Math.ceil(file.size / 1024),
            reason: getUploadErrorInfo(error)?.code ??
              (error instanceof ApiError && error.kind !== 'interrupted' ? error.kind : diagnosticReason(error)),
          })
        }
        reject(error)
      }
    })
    next()
  })

/**
 * 上传任务按附件的本地 id 登记：输入框选中即开始上传，全部成功后携带 serverId 发送，
 * 不会重复上传；导入的历史附件没有任务，发送前按本地原件补传。
 * 任务只在内存里，历史附件补传未完成时，刷新后会在下次请求前重新上传。
 */
export type UploadTask =
  | { status: 'uploading' }
  | { status: 'done'; serverId: string }
  | {
      status: 'error'
      error: TranslationMessage
      parseErrorDetail?: TranslationMessage
      retryable: boolean
    }

type UploadState = { tasks: Record<string, UploadTask> }

export const useUploads = create<UploadState>(() => ({ tasks: {} }))

// A parsed upload can be reused by many questions, but only its first use owns the fee.
const uploadCharges = new WeakMap<UploadTask, BillEntry>()
export const claimUploadCharge = (signal: AbortSignal, id: string, serverId: string) => {
  const task = useUploads.getState().tasks[id]
  if (task?.status === 'done' && task.serverId === serverId) {
    const entry = uploadCharges.get(task)
    if (entry) {
      uploadCharges.delete(task)
      linkCharge(signal, entry)
    }
  }
}

const setTask = (id: string, task: UploadTask | null) =>
  useUploads.setState((state) => ({
    tasks: task
      ? { ...state.tasks, [id]: task }
      : Object.fromEntries(Object.entries(state.tasks).filter(([key]) => key !== id)),
  }))

type PendingUpload = {
  promise: Promise<string>
  controller: AbortController
  backgroundSession?: string
}
const pending = new Map<string, PendingUpload>()
const imageRetryAfter = new Map<string, number>()
export const getPendingUpload = (id: string) => pending.get(id)?.promise
export const isImageUploadCoolingDown = (id: string) => (imageRetryAfter.get(id) ?? 0) > Date.now()

/** 后台预传只服务于后续追问，不覆盖已成功发送的图片气泡状态。 */
export const cancelBackgroundUploads = (sessionId?: string) => {
  for (const [id, task] of pending) {
    if (task.backgroundSession && (!sessionId || task.backgroundSession === sessionId)) {
      cancelUpload(id)
    }
  }
  if (!sessionId) {
    imageRetryAfter.clear()
  }
}

/** 开始（或复用进行中的）上传，返回服务端 file_id；失败时任务记为 error 并抛出原错误 */
export const uploadAttachment = (
  apiKey: string,
  id: string,
  blob: Blob,
  name: string,
  isImage: boolean,
  backgroundSession?: string
): Promise<string> => {
  const current = pending.get(id)
  if (current) {
    return current.promise
  }
  const controller = new AbortController()
  if (!backgroundSession) {
    setTask(id, { status: 'uploading' })
  }
  const timer = backgroundSession ? setTimeout(() => controller.abort(), 30_000) : undefined
  const forceReencode = isImage && reencodeIds.has(id)
  const charges: BillEntry[] = []
  if (getUploadPurpose(name, isImage) === 'rich_layout_recognition') {
    collectIndependent(controller.signal, charges)
  }
  const promise = enqueueUpload(apiKey, blob, name, isImage, controller.signal, forceReencode)
    .then((serverId) => {
      if (pending.get(id)?.controller === controller) {
        imageRetryAfter.delete(id)
        const task: UploadTask = { status: 'done', serverId }
        if (charges[0]) {
          uploadCharges.set(task, charges[0])
        }
        setTask(id, task)
      }
      return serverId
    })
    .catch((error: unknown) => {
      if (pending.get(id)?.controller !== controller) {
        throw error
      }
      if (isImage) {
        const until = Date.now() + 30_000
        imageRetryAfter.set(id, until)
        setTimeout(() => {
          if (imageRetryAfter.get(id) === until) {
            imageRetryAfter.delete(id)
          }
        }, 30_000)
      }
      if (controller.signal.aborted || backgroundSession) {
        setTask(id, null)
      } else {
        const message = describeUploadError(error)
        setTask(id, {
          status: 'error',
          error: message,
          parseErrorDetail:
            message.key === 'uploadParseFailed' ? describeUploadError(error, true) : undefined,
          retryable: !(error instanceof UnreadableImageError) && isRetryableApiError(error),
        })
        const notice = describeUploadQuota(error)
        if (notice) {
          for (const listener of noticeListeners) {
            listener(notice)
          }
        }
      }
      throw error
    })
    .finally(() => {
      clearTimeout(timer)
      if (pending.get(id)?.controller === controller) {
        pending.delete(id)
      }
    })
  pending.set(id, { promise, controller, backgroundSession })
  return promise
}

export const cancelUpload = (id: string) => {
  pending.get(id)?.controller.abort()
  pending.delete(id)
  imageRetryAfter.delete(id)
  setTask(id, null)
}

export const clearUploadTasks = () => {
  for (const { controller } of pending.values()) {
    controller.abort()
  }
  pending.clear()
  imageRetryAfter.clear()
  useUploads.setState({ tasks: {} })
}

/** 检查旧图片的 file_id。超限返回 null 以触发补传，无法读取原件时保留原 ID。 */
export const checkImageFileIds = async (
  files: FileAttachment[],
  signal: AbortSignal,
  pendingBlobs?: ReadonlyMap<string, Blob>
) => {
  const checked = new Map<string, string | null>()
  for (const file of files) {
    if (!file.isImage || !file.serverId || file.imageSizeChecked || checked.has(file.id)) {
      continue
    }
    throwIfAborted(signal)
    const oversized = await Promise.resolve(pendingBlobs?.get(file.id) ?? loadFile(file.id))
      .then((blob) => (blob ? isUploadImageOversized(blob) : undefined))
      .catch(() => undefined)
    if (oversized === undefined) {
      continue
    }
    throwIfAborted(signal)
    const task = useUploads.getState().tasks[file.id]
    if (oversized && task?.status === 'done' && task.serverId === file.serverId) {
      cancelUpload(file.id)
    }
    checked.set(file.id, oversized ? null : file.serverId)
  }
  return checked
}

/** 各扩展名对应的 MIME：部分系统（如 Windows）给不出 file.type，按扩展名补齐 */
const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}

/** 取文件的 MIME：优先用浏览器给出的类型，缺失时按扩展名推断 */
export const resolveMimeType = (file: Pick<File, 'name' | 'type'>) =>
  file.type || MIME_BY_EXT[getFileExt(file.name)] || ''

export const isImage = (mimeType: string) => mimeType.startsWith('image/')

/** 文件扩展名（大写），用于卡片元信息 */
export const getExtension = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toUpperCase() : ''
}

export const formatSize = (bytes: number) => {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}
