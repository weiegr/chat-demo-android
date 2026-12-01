import { throwIfAborted } from './abort.js'

// 上传图片的长边上限，单位为像素。
const MAX_IMAGE_EDGE = 4096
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

const decodeImage = (image: HTMLImageElement): Promise<void> => {
  if (typeof image.decode === 'function') {
    return image.decode()
  }
  return new Promise<void>((resolve, reject) => {
    image.onload = () => resolve()
    image.onerror = () => reject(new Error('Cannot decode image'))
  })
}

/** 按文件头识别真实格式；SVG 等没有魔数的格式返回 undefined。 */
const sniffImageMime = async (blob: Blob): Promise<string | undefined> => {
  const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer())
  const starts = (...values: number[]) => values.every((value, index) => bytes[index] === value)
  if (starts(0xff, 0xd8, 0xff)) {
    return 'image/jpeg'
  }
  if (starts(0x89, 0x50, 0x4e, 0x47)) {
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

/** 通过临时 URL 解码本地文件，从 naturalWidth 和 naturalHeight 读取图片本身的尺寸。 */
const readUploadImage = async (blob: Blob) => {
  const image = new Image()
  const url = URL.createObjectURL(blob)
  try {
    image.src = url
    await decodeImage(image)
    const { naturalWidth: width, naturalHeight: height } = image
    if (!width || !height) {
      throw new UnreadableImageError()
    }
    return { image, width, height, longestEdge: Math.max(width, height) }
  } catch (error) {
    throw error instanceof UnreadableImageError ? error : new UnreadableImageError()
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** 复用旧 file_id 前，用本地原件检查当时上传的图片是否超限。 */
export const isUploadImageOversized = async (blob: Blob): Promise<boolean> =>
  (await readUploadImage(blob)).longestEdge > MAX_IMAGE_EDGE

const extensionFor = (mime: string) =>
  mime === 'image/jpeg' ? 'jpg' : mime.slice('image/'.length)

const replaceExtension = (name: string, mime: string) =>
  name.replace(/\.[^.]*$/, '') + '.' + extensionFor(mime)

/** 重新编码为 JPEG 时先铺白底，否则透明区域会变成黑块。 */
const encodeImage = async (
  image: HTMLImageElement,
  width: number,
  height: number,
  type: string,
  quality: number | undefined
) => {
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

/** 判断完整性时只回看末尾这么多字节：结束标记之后允许存在缩略图、元数据等附加内容。 */
const TAIL_CHECK_BYTES = 4096

/**
 * 判断图片是否以完整结束标记收尾。canvas 在内存紧张时可能只写出一半数据，
 * 头部仍然合法；再叠加系统相册、下载中断留下的半张图，原样上传就会被服务端判为
 * 「corrupted or truncated」。只读末尾几 KB，不额外解码。
 */
const hasCompleteImageTail = async (blob: Blob, mime: string): Promise<boolean> => {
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

/**
 * 把待上传图片归一化成服务端能解码的形式：
 * - 实际内容是 JPEG/PNG/GIF/WebP、长边不超限且字节完整时原样上传，只按真实格式修正文件名与 MIME；
 * - 其余（SVG、BMP、TIFF、AVIF、HEIC 改名、截断图）或超限时用 canvas 重新编码，顺带缩到 4096 以内；
 * - forceReencode 用于服务端已判定数据损坏后的补传，跳过原样复用，强制重新编码。
 */
export const resizeUploadImage = async (
  file: File,
  signal?: AbortSignal,
  { forceReencode = false }: { forceReencode?: boolean } = {}
): Promise<File> => {
  throwIfAborted(signal)
  const actualMime = await sniffImageMime(file)
  const [{ image, width, height, longestEdge }, intact] = await Promise.all([
    readUploadImage(file),
    actualMime ? hasCompleteImageTail(file, actualMime) : Promise.resolve(false),
  ])
  throwIfAborted(signal)

  if (
    !forceReencode &&
    actualMime &&
    SUPPORTED_IMAGE_MIME.has(actualMime) &&
    intact &&
    longestEdge <= MAX_IMAGE_EDGE
  ) {
    return actualMime === file.type
      ? file
      : new File([file], replaceExtension(file.name, actualMime), {
          type: actualMime,
          lastModified: file.lastModified,
        })
  }

  const sourceMime = actualMime ?? file.type
  const targetMime = ALPHA_IMAGE_MIME.has(sourceMime) ? 'image/png' : 'image/jpeg'
  // 宽和高都按「长边上限 ÷ 原图长边」缩放，横图竖图落到同一上限；极细长图的短边至少保留 1 像素。
  const scale = longestEdge > MAX_IMAGE_EDGE ? MAX_IMAGE_EDGE / longestEdge : 1
  const blob = await encodeImage(
    image,
    Math.max(1, Math.round(width * scale)),
    Math.max(1, Math.round(height * scale)),
    targetMime,
    targetMime === 'image/jpeg' ? 0.92 : undefined
  )
  throwIfAborted(signal)
  // 编码结果必须完整，避免把截断的图片交给服务端。
  if (!(await hasCompleteImageTail(blob, blob.type))) {
    throw new UnreadableImageError()
  }
  throwIfAborted(signal)
  return new File([blob], replaceExtension(file.name, blob.type), {
    type: blob.type,
    lastModified: file.lastModified,
  })
}
