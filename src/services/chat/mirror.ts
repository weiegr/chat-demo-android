import { recordDiagnostic, sessionTag } from '../diagnostics.js'
import type { Session } from './types.js'

type MirrorBridge = {
  mirrorPutSession: (id: string, updatedAt: number, payload: string) => boolean
  mirrorDelete: (payload: string) => boolean
  mirrorListIds: () => string | null
  mirrorGetSession: (id: string) => string | null
  mirrorGetMeta: (key: string) => string | null
  mirrorPutMeta: (key: string, value: string) => boolean
  mirrorClearSessions: () => boolean
}

export const MIRROR_META_PREFERENCES = 'preferences'
export const MIRROR_META_REVISION = 'revision'

const getBridge = () => {
  const host =
    typeof window !== 'undefined' &&
    (window as Window & { AndroidHost?: Partial<MirrorBridge> }).AndroidHost
  return host && host.mirrorPutSession && host.mirrorListIds && host.mirrorGetSession
    ? (host as MirrorBridge)
    : undefined
}

export const hasSessionMirror = () => Boolean(getBridge())

// 原生失败不能让已提交的 IndexedDB 操作报错。诊断中不带会话 ID 或内容。
const write = (
  operation: (bridge: MirrorBridge) => boolean,
  action: 'save' | 'delete' | 'other' = 'other',
  id?: string
) => {
  const bridge = getBridge()
  if (!bridge) {
    return
  }
  try {
    if (operation(bridge)) {
      return
    }
  } catch {
    // 过桥异常与原生写入失败统一记录。
  }
  recordDiagnostic('mirror_error', 0, 0, { action, sessionTag: id ? sessionTag(id) : undefined })
}

export const mirrorSession = (session: Session) =>
  write((bridge) => bridge.mirrorPutSession(session.id, session.updatedAt, JSON.stringify(session)), 'save', session.id)

export const mirrorDeleteSessions = (ids: readonly string[]) =>
  write((bridge) => bridge.mirrorDelete(JSON.stringify(ids)), 'delete', ids.length === 1 ? ids[0] : undefined)

export const clearMirroredSessions = () => write((bridge) => bridge.mirrorClearSessions())

export const writeMirroredMeta = (key: string, value: string) =>
  write((bridge) => bridge.mirrorPutMeta(key, value))

export const readMirroredMeta = (key: string) => {
  try {
    const raw = getBridge()?.mirrorGetMeta(key)
    if (raw === '') {
      recordDiagnostic('mirror_error')
    }
    return raw ?? undefined
  } catch {
    recordDiagnostic('mirror_error')
    return ''
  }
}

export const listMirroredSessions = (): Map<string, number> | undefined => {
  try {
    const raw = getBridge()?.mirrorListIds()
    const entries: unknown = raw && JSON.parse(raw)
    if (Array.isArray(entries)) {
      const result = new Map<string, number>()
      for (const item of entries) {
        if (typeof item?.id !== 'string' || !item.id || !Number.isFinite(item.updatedAt)) {
          throw new Error('Invalid mirror index')
        }
        result.set(item.id, item.updatedAt)
      }
      return result
    }
  } catch {
    // 读取失败不能当作空镜像。
  }
  recordDiagnostic('mirror_error', 0, 0, { action: 'list' })
  return undefined
}

export const readMirroredSession = (id: string): Session | undefined => {
  try {
    const raw = getBridge()?.mirrorGetSession(id)
    const item = raw && (JSON.parse(raw) as Session)
    if (
      item &&
      item.id === id &&
      typeof item.title === 'string' &&
      Number.isFinite(item.createdAt) &&
      Number.isFinite(item.updatedAt) &&
      Array.isArray(item.messages)
    ) {
      return item
    }
  } catch {
    // 单条损坏不妨碍其他会话恢复。
  }
  recordDiagnostic('mirror_error', 0, 0, { action: 'read', sessionTag: sessionTag(id) })
  return undefined
}
