import { getAbortReason, throwIfAborted, waitForAbortable } from '../../utils/abort.js'
import {
  hasCompleteImageTail,
  isUploadImageOversized,
  shrinkPhotoForChat,
  sniffImageMime,
} from '../../utils/resizeUploadImage.js'
import type { InlineImageBlockParam } from '../api/types.js'
import type { FileAttachment } from './types.js'

const MAX_IMAGE_BYTES = 2 * 1024 * 1024
const MAX_TOTAL_BYTES = 4 * 1024 * 1024
const COMPRESS_JPEG_BYTES = 1024 * 1024
// 同时处理小批附件，给 JSON 中的 Base64 以及正常聊天上下文保留空间。
const MAX_IMAGES = 3

export type InlineImage = { file: FileAttachment; blob: Blob; block: InlineImageBlockParam }

// 仅保留最近一小批已编码的图片，供预传中或失败后的快速追问复用。
const recent = new Map<string, { sessionId: string; image: InlineImage; timer: number }>()

const releaseImage = (id: string) => {
  clearTimeout(recent.get(id)?.timer)
  recent.delete(id)
}

export const clearRecentImages = (sessionId?: string) => {
  for (const [id, entry] of recent) {
    if (!sessionId || entry.sessionId === sessionId) {
      releaseImage(id)
    }
  }
}

export const retainInlineImage = (sessionId: string, image: InlineImage) => {
  const id = image.file.id
  releaseImage(id)
  const oldest = recent.keys().next().value
  if (recent.size >= MAX_IMAGES && oldest !== undefined) {
    releaseImage(oldest)
  }
  const timer = window.setTimeout(() => releaseImage(id), 60_000)
  recent.set(id, { sessionId, image, timer })
  return () => {
    if (recent.get(id)?.timer === timer) {
      releaseImage(id)
    }
  }
}

const readBase64 = async (blob: Blob, signal: AbortSignal) => {
  throwIfAborted(signal)
  const reader = new FileReader()
  const task = new Promise<string>((resolve, reject) => {
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : ''
      const separator = url.indexOf(',')
      if (separator >= 0 && separator < url.length - 1) {
        resolve(url.slice(separator + 1))
      } else {
        reject(new Error('Could not encode image'))
      }
    }
    reader.onerror = () => reject(reader.error)
    reader.onabort = () => reject(getAbortReason(signal))
    reader.readAsDataURL(blob)
  })
  const abort = () => reader.abort()
  signal.addEventListener('abort', abort, { once: true })
  try {
    return await waitForAbortable(task, signal)
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

/** 当前图片优先。生成失败或超预算的图片留给原有 Files API 流程。 */
export const loadInlineImages = async (
  files: readonly FileAttachment[],
  load: (id: string) => Blob | Promise<Blob | undefined>,
  signal: AbortSignal
): Promise<Map<string, InlineImage>> => {
  const candidates = new Map<string, FileAttachment>()
  for (const file of files) {
    if (!file.serverId && file.size > 0 && !candidates.has(file.id)) {
      candidates.set(file.id, file)
    }
    if (candidates.size === MAX_IMAGES) {
      break
    }
  }
  const images = await Promise.all(
    [...candidates.values()].map(async (file) => {
      try {
        throwIfAborted(signal)
        const cached = recent.get(file.id)?.image
        if (cached) {
          return { file, blob: cached.blob, block: cached.block }
        }
        const original = await load(file.id)
        if (!original?.size) {
          return
        }
        const mime = await sniffImageMime(original)
        if (!mime || !(await hasCompleteImageTail(original, mime))) {
          return
        }
        let blob = original
        if (mime === 'image/jpeg' && original.size > COMPRESS_JPEG_BYTES) {
          blob = await shrinkPhotoForChat(original, signal)
          if (blob !== original && blob.type !== mime) {
            return
          }
        } else if (
          original.size > MAX_IMAGE_BYTES ||
          (await isUploadImageOversized(original, signal))
        ) {
          return
        }
        if (blob.size > 0 && blob.size <= MAX_IMAGE_BYTES) {
          return { file, blob, mime }
        }
      } catch {
        throwIfAborted(signal)
      }
      return undefined
    })
  )
  const encoded = new Map<string, InlineImage>()
  let remaining = MAX_TOTAL_BYTES
  for (const image of images) {
    if (!image || image.blob.size > remaining) {
      continue
    }
    try {
      const { file, blob } = image
      const block: InlineImageBlockParam = image.block ?? {
        type: 'image',
        source: { type: 'base64', media_type: image.mime, data: await readBase64(blob, signal) },
      }
      encoded.set(file.id, { file, blob, block })
      remaining -= image.blob.size
    } catch {
      throwIfAborted(signal)
    }
  }
  return encoded
}
