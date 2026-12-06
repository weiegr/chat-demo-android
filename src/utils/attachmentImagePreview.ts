/** 草稿、消息缩略图和上传处理共用同一原图地址。最后一个使用者负责释放。 */
export type AttachmentImagePreview = {
  file: File
  url: string
  mimeType: string
  retain: () => () => void
  release: () => void
}

const byId = new Map<string, AttachmentImagePreview>()
const byFile = new WeakMap<Blob, AttachmentImagePreview>()

export const getAttachmentImagePreview = (id: string) => byId.get(id)
export const getUploadImagePreview = (file: Blob) => byFile.get(file)

export const createAttachmentImagePreview = (id: string, file: File): AttachmentImagePreview => {
  const url = URL.createObjectURL(file)
  let owners = 1
  const release = () => {
    if (--owners === 0) {
      if (byId.get(id) === preview) {
        byId.delete(id)
      }
      if (byFile.get(file) === preview) {
        byFile.delete(file)
      }
      URL.revokeObjectURL(url)
    }
  }
  const preview = {
    file,
    url,
    mimeType: file.type,
    retain: () => {
      owners++
      return release
    },
    release,
  }
  byId.set(id, preview)
  byFile.set(file, preview)
  return preview
}

/** 替换历史后，同一附件 ID 可能指向另一份文件。已挂载的视图仍各自释放旧地址。 */
export const clearAttachmentImagePreviews = () => byId.clear()
