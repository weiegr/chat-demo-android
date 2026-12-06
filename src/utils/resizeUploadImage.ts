import { throwIfAborted, waitForAbortable } from './abort.js'
import { getUploadImagePreview } from './attachmentImagePreview.js'
import type { UploadImageResize } from './resizeUploadImageWorker.js'

// 上传图片的长边上限，单位为像素。
const MAX_IMAGE_EDGE = 4096
// 仅用于超限的 JPEG / WebP 上传副本。最高质量会显著放大照片，即使已缩小尺寸。
const UPLOAD_IMAGE_QUALITY = 0.92
/** Files API 只接受这四种图片，且格式由文件实际内容判断，扩展名与 Content-Type 都不作数。 */
const SUPPORTED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
/** 转码时优先保留透明通道的源格式，其余按照片处理，转 JPEG 体积更小。 */
const ALPHA_IMAGE_MIME = new Set(['image/png', 'image/webp', 'image/gif', 'image/svg+xml'])

/** 本地解不开、或解码后没有可绘制尺寸的图片：在上传前就失败，比服务端 400 更早给出结论。 */
export class UnreadableImageError extends Error {
  constructor() {
    super('Unreadable image')
    this.name = 'UnreadableImageError'
  }
}

const CHAT_PHOTO_PIXELS = 3_200_000
const CHAT_PHOTO_QUALITY = 0.9
const imageSizes = new WeakMap<Blob, { width: number; height: number }>()

/** 草稿缩略图加载时已经知道原图尺寸，发送时可直接沿用。 */
export const rememberUploadImageSize = (file: Blob, width: number, height: number) => {
  if (width > 0 && height > 0) {
    imageSizes.set(file, { width, height })
  }
}

const knownLongestEdge = (file: Blob) => {
  const size = imageSizes.get(file)
  return size && Math.max(size.width, size.height)
}

/** 画布尺寸就是输出 JPEG 的尺寸。记录文件对象，上传和重试时可免去一次完整解码。 */
export const encodeUploadJpeg = (canvas: HTMLCanvasElement, name: string, quality: number) => {
  const { width, height } = canvas
  return new Promise<File>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob?.type !== 'image/jpeg') {
          reject(new Error('Could not encode JPEG'))
          return
        }
        const file = new File([blob], name, { type: blob.type })
        rememberUploadImageSize(file, width, height)
        resolve(file)
      },
      'image/jpeg',
      quality
    )
  })
}

/** 按文件头识别真实格式；SVG 等没有魔数的格式返回 undefined。 */
type UploadImageMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'
export const sniffImageMime = async (blob: Blob): Promise<UploadImageMime | undefined> => {
  const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer())
  const starts = (...values: number[]) => values.every((value, index) => bytes[index] === value)
  if (starts(0xff, 0xd8, 0xff)) {
    return 'image/jpeg'
  }
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
    return 'image/png'
  }
  if (starts(0x47, 0x49, 0x46, 0x38)) {
    return 'image/gif'
  }
  // WebP 需要同时校验第 0~3 字节的 RIFF 与第 8~11 字节的 WEBP。
  const isRiff = starts(0x52, 0x49, 0x46, 0x46)
  const isWebp =
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  return isRiff && isWebp ? 'image/webp' : undefined
}

const readUploadImage = async (blob: Blob, signal?: AbortSignal) => {
  throwIfAborted(signal)
  const image = new Image()
  const preview = getUploadImagePreview(blob)
  const url = preview?.url ?? URL.createObjectURL(blob)
  const release = preview?.retain() ?? (() => URL.revokeObjectURL(url))
  try {
    const loaded = new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new UnreadableImageError())
      image.src = url
    })
    await (signal ? waitForAbortable(loaded, signal) : loaded)
    const { naturalWidth: width, naturalHeight: height } = image
    if (!width || !height) {
      throw new UnreadableImageError()
    }
    rememberUploadImageSize(blob, width, height)
    return { image, width, height }
  } finally {
    image.onload = image.onerror = null
    release()
  }
}

/** 复用旧 file_id 前，用本地原件检查当时上传的图片是否超限。 */
export const isUploadImageOversized = async (
  blob: Blob,
  signal?: AbortSignal
): Promise<boolean> => {
  throwIfAborted(signal)
  const edge = knownLongestEdge(blob)
  if (edge !== undefined) {
    return edge > MAX_IMAGE_EDGE
  }
  const { width, height } = await readUploadImage(blob, signal)
  return Math.max(width, height) > MAX_IMAGE_EDGE
}

const resizeInWorker = async (job: UploadImageResize, signal?: AbortSignal) => {
  if (
    __SINGLE_FILE__ ||
    typeof Worker === 'undefined' ||
    typeof OffscreenCanvas === 'undefined' ||
    typeof createImageBitmap !== 'function' ||
    !['image/jpeg', 'image/png', 'image/webp'].includes(job.file.type)
  ) {
    return null
  }
  let worker: Worker
  try {
    worker = new Worker(new URL('./resizeUploadImageWorker.ts', import.meta.url), {
      name: 'upload-image-resize',
    })
  } catch {
    return null
  }
  try {
    const result = new Promise<Blob | null>((resolve) => {
      worker.onmessage = ({ data }: MessageEvent<Blob | null>) => resolve(data)
      worker.onmessageerror = () => resolve(null)
      worker.onerror = (event) => {
        event.preventDefault()
        resolve(null)
      }
      worker.postMessage(job)
    })
    return signal ? await waitForAbortable(result, signal) : await result
  } catch {
    throwIfAborted(signal)
    return null
  } finally {
    worker.terminate()
  }
}

const resizeOnCanvas = async (
  image: HTMLImageElement,
  { width, height, type, quality }: UploadImageResize,
  signal?: AbortSignal
) => {
  throwIfAborted(signal)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    const context = canvas.getContext('2d')
    if (!context) {
      throw new UnreadableImageError()
    }
    if (type === 'image/jpeg') {
      context.fillStyle = '#fff'
      context.fillRect(0, 0, width, height)
    }
    context.drawImage(image, 0, 0, width, height)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new UnreadableImageError())),
        type,
        quality
      )
    })
  } finally {
    canvas.width = canvas.height = 0
  }
}

const extensionFor = (mime: string) =>
  mime === 'image/jpeg' ? 'jpg' : mime.slice('image/'.length)

const replaceExtension = (name: string, mime: string) =>
  name.replace(/\.[^.]*$/, '') + '.' + extensionFor(mime)

/** 判断完整性时只回看末尾这么多字节：结束标记之后允许存在缩略图、元数据等附加内容。 */
const TAIL_CHECK_BYTES = 4096

/**
 * 判断图片是否以完整结束标记收尾。canvas 在内存紧张时可能只写出一半数据，
 * 头部仍然合法；再叠加系统相册、下载中断留下的半张图，原样上传就会被服务端判为
 * 「corrupted or truncated」。只读末尾几 KB，不额外解码。
 */
export const hasCompleteImageTail = async (blob: Blob, mime: string): Promise<boolean> => {
  // WebP 的 RIFF 长度字段并不总是填写正确，跳过校验，避免把正常图片误判成截断。
  if (mime === 'image/webp') {
    return true
  }
  const tail = new Uint8Array(await blob.slice(Math.max(0, blob.size - TAIL_CHECK_BYTES)).arrayBuffer())
  const contains = (...values: number[]) => {
    for (let start = 0; start <= tail.length - values.length; start += 1) {
      if (values.every((value, offset) => tail[start + offset] === value)) {
        return true
      }
    }
    return false
  }
  if (mime === 'image/jpeg') {
    return contains(0xff, 0xd9)
  }
  // PNG 固定以 IEND 块 + CRC 0xAE426082 收尾。
  if (mime === 'image/png') {
    return contains(0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82)
  }
  if (mime === 'image/gif') {
    return contains(0x3b)
  }
  return true
}

/** 核对真实格式、尺寸和文件完整性，只有必要时才重新编码上传副本。 */
export const resizeUploadImage = async (
  file: File,
  signal?: AbortSignal,
  { forceReencode = false }: { forceReencode?: boolean } = {}
): Promise<File> => {
  throwIfAborted(signal)
  const [actualMime, size] = await Promise.all([
    sniffImageMime(file),
    imageSizes.get(file) ?? readUploadImage(file, signal),
  ])
  throwIfAborted(signal)
  const { width, height } = size
  const longestEdge = Math.max(width, height)
  if (
    !forceReencode &&
    actualMime &&
    SUPPORTED_IMAGE_MIME.has(actualMime) &&
    longestEdge <= MAX_IMAGE_EDGE &&
    (await hasCompleteImageTail(file, actualMime))
  ) {
    throwIfAborted(signal)
    return actualMime === file.type
      ? file
      : new File([file], replaceExtension(file.name, actualMime), {
          type: actualMime,
          lastModified: file.lastModified,
        })
  }

  const type = ALPHA_IMAGE_MIME.has(actualMime ?? file.type) ? 'image/png' : 'image/jpeg'
  const scale = Math.min(1, MAX_IMAGE_EDGE / longestEdge)
  const job: UploadImageResize = {
    file: actualMime && file.type !== actualMime ? file.slice(0, file.size, actualMime) : file,
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    type,
    quality: UPLOAD_IMAGE_QUALITY,
  }
  const workerBlob = await resizeInWorker(job, signal)
  const blob =
    workerBlob && (await hasCompleteImageTail(workerBlob, workerBlob.type))
      ? workerBlob
      : await resizeOnCanvas(
          'image' in size ? size.image : (await readUploadImage(file, signal)).image,
          job,
          signal
        )
  if (!(await hasCompleteImageTail(blob, blob.type))) {
    throw new UnreadableImageError()
  }
  throwIfAborted(signal)
  return new File([blob], replaceExtension(file.name, blob.type), {
    type: blob.type,
    lastModified: file.lastModified,
  })
}

/** 对话里的 JPEG 副本保留宽高比，并给模型缩放前留出像素余量。 */
export const shrinkPhotoForChat = async (blob: Blob, signal: AbortSignal): Promise<Blob> => {
  throwIfAborted(signal)
  const size = imageSizes.get(blob)
  const { width, height, image } = size
    ? { ...size, image: undefined }
    : await readUploadImage(blob, signal)
  const edge = Math.max(width, height)
  const scale = Math.min(1, MAX_IMAGE_EDGE / edge, Math.sqrt(CHAT_PHOTO_PIXELS / (width * height)))
  const job: UploadImageResize = {
    file: blob.type === 'image/jpeg' ? blob : blob.slice(0, blob.size, 'image/jpeg'),
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    type: 'image/jpeg',
    quality: CHAT_PHOTO_QUALITY,
  }
  const resized = await resizeInWorker(job, signal)
  const output =
    resized ??
    (await resizeOnCanvas(image ?? (await readUploadImage(blob, signal)).image, job, signal))
  throwIfAborted(signal)
  return edge <= MAX_IMAGE_EDGE && output.size >= blob.size ? blob : output
}
