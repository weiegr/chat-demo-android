import { useEffect, useState } from 'react'
import { loadFile } from '../../services/chat/db.js'
import { loadSessionAttachment } from '../../services/chat/store.js'
import { getAttachmentImagePreview } from '../../utils/attachmentImagePreview.js'

/** 优先接手现有预览，再读取会话原件。undefined 表示加载中，null 表示原件缺失。 */
export const useFileResource = (id: string, sessionId?: string) => {
  const [resource, setResource] = useState<{
    id: string
    sessionId?: string
    value: { url: string; mimeType: string } | null
  } | null>(null)
  useEffect(() => {
    const preview = getAttachmentImagePreview(id)
    if (preview) {
      const release = preview.retain()
      setResource({ id, sessionId, value: preview })
      return release
    }
    let objectUrl: string | null = null
    let cancelled = false
    const source = sessionId === undefined ? loadFile(id) : loadSessionAttachment(sessionId, id)
    const resolve = (blob: Blob | undefined) => {
      if (!cancelled) {
        objectUrl = blob ? URL.createObjectURL(blob) : null
        setResource({
          id,
          sessionId,
          value: objectUrl && blob ? { url: objectUrl, mimeType: blob.type } : null,
        })
      }
    }
    void source.then(resolve, () => resolve(undefined))
    return () => {
      cancelled = true
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [id, sessionId])
  return resource?.id === id && resource.sessionId === sessionId
    ? resource.value
    : getAttachmentImagePreview(id)
}

export const useFileUrl = (id: string, sessionId?: string) => {
  const resource = useFileResource(id, sessionId)
  return resource === null ? null : resource?.url
}
