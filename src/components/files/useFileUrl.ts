import { useEffect, useState } from 'react'
import { loadFile } from '../../services/chat/db.js'
import { loadSessionAttachment } from '../../services/chat/store.js'

/** 原件从 IndexedDB 读出并生成本地地址；undefined 表示加载中，null 表示原件缺失。 */
export const useFileResource = (id: string, sessionId?: string) => {
  const [resource, setResource] = useState<{
    id: string
    value: { url: string; mimeType: string } | null
  } | null>(null)
  useEffect(() => {
    let objectUrl: string | null = null
    let cancelled = false
    const source = sessionId === undefined ? loadFile(id) : loadSessionAttachment(sessionId, id)
    const resolve = (blob: Blob | undefined) => {
      if (!cancelled) {
        objectUrl = blob ? URL.createObjectURL(blob) : null
        setResource({
          id,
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
  return resource?.id === id ? resource.value : undefined
}

export const useFileUrl = (id: string, sessionId?: string) => {
  const resource = useFileResource(id, sessionId)
  return resource === null ? null : resource?.url
}
