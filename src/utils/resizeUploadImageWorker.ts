export type UploadImageResize = {
  file: Blob
  width: number
  height: number
  type: string
  quality: number
}

const resize = async ({ file, width, height, type, quality }: UploadImageResize) => {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: 'from-image',
    ...(width >= height ? { resizeWidth: width } : { resizeHeight: height }),
  })
  const canvas = new OffscreenCanvas(width, height)
  try {
    // 旧 WebView 可能忽略 EXIF 或缩放参数。允许短边舍入相差一像素。
    if (Math.abs(bitmap.width - width) > 1 || Math.abs(bitmap.height - height) > 1) {
      return null
    }
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) {
      return null
    }
    context.drawImage(bitmap, 0, 0, width, height)
  } finally {
    bitmap.close()
  }
  return canvas.convertToBlob({ type, quality })
}

const output = self as unknown as Pick<MessagePort, 'postMessage'>
self.onmessage = async ({ data }: MessageEvent<UploadImageResize>) => {
  const blob = await resize(data).catch(() => null)
  output.postMessage(blob)
}
