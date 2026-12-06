import { waitForAbortable } from '../../utils/abort.js'
import { encodeUploadJpeg } from '../../utils/resizeUploadImage.js'

export const MAX_VIDEO_SECONDS = 60
const FRAMES_PER_SHEET = 4
const FRAME_COUNT = 16
const SHEET_COUNT = FRAME_COUNT / FRAMES_PER_SHEET
const LONG_SIDE = 1600
const MEDIA_TIMEOUT_MS = 8000
const FRAME_SETTLE_MS = 80

export class VideoTooLongError extends Error {}

/** 让暂停的视频显示开头画面，避免 WebView 显示默认海报。 */
export const seekVideoCover = (video: HTMLVideoElement) => {
  if (Number.isFinite(video.duration) && video.duration > 0) {
    video.currentTime = Math.min(0.1, video.duration / 2)
  }
}

const waitForMedia = (
  video: HTMLVideoElement,
  signal: AbortSignal,
  event: 'loadedmetadata' | 'seeked',
  start: () => void
) =>
  new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const finish = (error?: unknown) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      video.removeEventListener(event, onReady)
      video.removeEventListener('error', onError)
      if (error) {
        reject(error)
      } else {
        resolve()
      }
    }
    const onReady = () => finish()
    const onError = () => finish(new Error('Video could not be decoded'))
    const onAbort = () => finish(signal.reason)
    const timer = setTimeout(() => finish(new Error('Video decoding timed out')), MEDIA_TIMEOUT_MS)
    signal.addEventListener('abort', onAbort, { once: true })
    video.addEventListener(event, onReady, { once: true })
    video.addEventListener('error', onError, { once: true })
    try {
      start()
    } catch (error) {
      finish(error)
    }
  })

// seeked 在某些 WebView 上早于画面更新。用实际解码帧的时间区间确认目标画面已就绪。
const hasSoughtFrame = (video: HTMLVideoElement, time: number, previousTime: number) => {
  if (typeof VideoFrame !== 'function') {
    return false
  }
  let frame: VideoFrame | undefined
  try {
    frame = new VideoFrame(video)
    const target = Math.round(time * 1_000_000)
    return (
      frame.timestamp > Math.round(previousTime * 1_000_000) &&
      frame.timestamp <= target &&
      (frame.timestamp === target || target < frame.timestamp + (frame.duration ?? 0))
    )
  } catch {
    return false
  } finally {
    frame?.close()
  }
}

const seekFrame = async (
  video: HTMLVideoElement,
  time: number,
  previousTime: number,
  signal: AbortSignal
) => {
  let callback: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  // 有的 WebView 先呈现新帧，再派发 seeked。必须在设置 currentTime 前注册回调。
  const presented = new Promise<void>((resolve) => {
    if (typeof video.requestVideoFrameCallback === 'function') {
      const onFrame: VideoFrameRequestCallback = (_now, { mediaTime }) => {
        if (mediaTime > previousTime && mediaTime <= time) {
          resolve()
        } else {
          callback = video.requestVideoFrameCallback(onFrame)
        }
      }
      callback = video.requestVideoFrameCallback(onFrame)
    }
  })
  try {
    await waitForMedia(video, signal, 'seeked', () => {
      video.currentTime = time
    })
    if (!hasSoughtFrame(video, time, previousTime)) {
      // 暂停或老内核可能没有新帧通知，此时保留原来的稳定时间。
      const settle = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, FRAME_SETTLE_MS)
      })
      await waitForAbortable(Promise.race([presented, settle]), signal)
    }
  } finally {
    clearTimeout(timer)
    if (callback !== undefined) {
      video.cancelVideoFrameCallback(callback)
    }
  }
}

export const extractVideoSheets = async (
  file: File,
  signal: AbortSignal,
  onProgress: (percent: number) => void
): Promise<File[]> => {
  const video = document.createElement('video')
  video.preload = 'metadata'
  video.muted = true
  video.playsInline = true
  const url = URL.createObjectURL(file)
  const canvas = document.createElement('canvas')
  try {
    await waitForMedia(video, signal, 'loadedmetadata', () => {
      video.src = url
    })
    const { duration, videoWidth, videoHeight } = video
    if (!Number.isFinite(duration) || duration <= 0 || !videoWidth || !videoHeight) {
      throw new Error('Invalid video metadata')
    }
    if (duration > MAX_VIDEO_SECONDS) {
      throw new VideoTooLongError()
    }

    const scale = LONG_SIDE / (2 * Math.max(videoWidth, videoHeight))
    const width = Math.max(1, Math.round(videoWidth * scale))
    const height = Math.max(1, Math.round(videoHeight * scale))
    const cellWidth = Math.max(160, width)
    const cellHeight = Math.max(80, height)
    canvas.width = cellWidth * 2
    canvas.height = cellHeight * 2
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) {
      throw new Error('Could not create frame canvas')
    }
    context.font = 'bold 26px sans-serif'
    context.textBaseline = 'middle'
    let previousTime = 0
    const drawSheet = async (sheet: number) => {
      for (let cell = 0; cell < FRAMES_PER_SHEET; cell++) {
        signal.throwIfAborted()
        const index = sheet * FRAMES_PER_SHEET + cell
        const time = ((index + 0.5) * duration) / FRAME_COUNT
        // 可变帧率视频可能只提供估算的帧时长，每个采样点都需实际定位。
        await seekFrame(video, time, previousTime, signal)
        previousTime = time
        signal.throwIfAborted()
        if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
          throw new Error('Video frame is unavailable')
        }
        const x = (cell % 2) * cellWidth
        const y = Math.floor(cell / 2) * cellHeight
        context.fillStyle = '#000'
        context.fillRect(x, y, cellWidth, cellHeight)
        context.drawImage(
          video,
          x + (cellWidth - width) / 2,
          y + (cellHeight - height) / 2,
          width,
          height
        )

        const timestamp = `${time.toFixed(2)} s`
        context.fillStyle = 'rgba(0, 0, 0, 0.8)'
        context.fillRect(x + 8, y + 8, Math.ceil(context.measureText(timestamp).width) + 20, 36)
        context.fillStyle = '#fff'
        context.fillText(timestamp, x + 18, y + 27)

        if (index + 1 < FRAME_COUNT) {
          onProgress(Math.round(((index + 1) / FRAME_COUNT) * 100))
        }
      }
    }

    const sheets: File[] = []
    await drawSheet(0)
    for (let sheet = 0; sheet < SHEET_COUNT; sheet++) {
      signal.throwIfAborted()
      // toBlob 在调用时快照画布，编码期间可以复用画布绘制下一张，同时只保留一张快照。
      const [encoded, drawn] = await waitForAbortable(
        Promise.allSettled([
          encodeUploadJpeg(canvas, `video-frames-${sheet + 1}.jpg`, 0.86),
          sheet + 1 < SHEET_COUNT ? drawSheet(sheet + 1) : undefined,
        ]),
        signal
      )
      if (drawn.status === 'rejected') {
        throw drawn.reason
      }
      if (encoded.status === 'rejected') {
        throw encoded.reason
      }
      sheets.push(encoded.value)
    }
    signal.throwIfAborted()
    onProgress(100)
    return sheets
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
    canvas.width = 0
    canvas.height = 0
  }
}
