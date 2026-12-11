import { create } from 'zustand'
import { canSaveAutomaticSnapshot } from './backup.js'
import { onSessionChange } from './db.js'
import { readMirroredMeta, writeMirroredMeta } from './mirror.js'
import { exportAutomaticSnapshot } from './snapshot/service.js'
import { useChatStore } from './store.js'

const STATE_KEY = 'chat-demo:auto-snapshot'
const BACKUP_INTERVAL_MS = 24 * 60 * 60_000
const RETRY_INTERVAL_MS = 5 * 60_000
const CHECK_INTERVAL_MS = 30_000

type BackupState = {
  enabled: boolean
  last?: { at: number; change: number; path: string }
  failed?: { at: number; reason: string }
}

const readSavedState = (): BackupState | undefined => {
  try {
    const raw = localStorage.getItem(STATE_KEY) ?? readMirroredMeta(STATE_KEY)
    if (raw === undefined) {
      return { enabled: canSaveAutomaticSnapshot() }
    }
    const saved = JSON.parse(raw) as BackupState | null
    if (!saved || typeof saved.enabled !== 'boolean') {
      return
    }
    // 旧版默认关闭时不会写入记录。已持久化的 false 必须保留。
    const { enabled, last, failed } = saved
    return {
      enabled,
      ...(Number.isFinite(last?.at) &&
        Number.isSafeInteger(last?.change) &&
        typeof last?.path === 'string' && { last }),
      ...(Number.isFinite(failed?.at) && typeof failed?.reason === 'string' && { failed }),
    }
  } catch {
    return
  }
}

export const useAutoBackup = create<
  BackupState & {
    busy: boolean
    verifying: boolean
    bytesWritten: number
  }
>(() => ({
  enabled: false,
  ...readSavedState(),
  busy: false,
  verifying: false,
  bytesWritten: 0,
}))

let localWriteFailed = false
const readState = () => (!localWriteFailed && readSavedState()) || useAutoBackup.getState()

const saveState = ({ enabled, last, failed }: BackupState) => {
  useAutoBackup.setState({ enabled, last, failed })
  const raw = JSON.stringify({ enabled, last, failed })
  writeMirroredMeta(STATE_KEY, raw)
  try {
    localStorage.setItem(STATE_KEY, raw)
    localWriteFailed = false
  } catch {
    // 应用存储受限时，本次运行仍显示实际备份结果。
    localWriteFailed = true
  }
}

const isChatIdle = (state: ReturnType<typeof useChatStore.getState>) =>
  state.ready &&
  !state.importingHistory &&
  Object.keys(state.streaming).length === 0 &&
  Object.keys(state.modeSwitching).length === 0

const intervalElapsed = (now: number, since: number, duration: number) =>
  now < since || now - since >= duration

const eligibility = (force: boolean): number | null | undefined => {
  if (
    !canSaveAutomaticSnapshot() ||
    document.visibilityState !== 'visible' ||
    !isChatIdle(useChatStore.getState())
  ) {
    return
  }
  if (force) {
    return null
  }
  const state = readState()
  const now = Date.now()
  if (
    !state.enabled ||
    useChatStore.getState().sessions.length === 0 ||
    (state.last && !intervalElapsed(now, state.last.at, BACKUP_INTERVAL_MS)) ||
    (state.failed && !intervalElapsed(now, state.failed.at, RETRY_INTERVAL_MS))
  ) {
    return
  }
  return state.last?.change ?? null
}

let requestActive = false

export const runAutoBackup = async (force = false) => {
  if (requestActive || eligibility(force) === undefined) {
    return
  }
  requestActive = true
  let lastProgress = -Infinity
  try {
    await exportAutomaticSnapshot(
      () => eligibility(force),
      (progress) => {
        if (progress.stage === 'preparing') {
          useAutoBackup.setState({ busy: true, bytesWritten: 0 })
        } else if (progress.stage === 'writing') {
          const now = performance.now()
          if (now - lastProgress >= 125) {
            lastProgress = now
            useAutoBackup.setState({ bytesWritten: progress.bytesWritten })
          }
        } else if (progress.stage === 'verifying') {
          useAutoBackup.setState({ verifying: true })
        }
      },
      (record, change) =>
        saveState({
          enabled: readState().enabled,
          last: { at: record.exportedAt, change, path: record.path ?? record.fileName },
        }),
      force
    )
  } catch (error) {
    saveState({
      ...readState(),
      failed: { at: Date.now(), reason: error instanceof Error ? error.message.slice(0, 240) : '' },
    })
  } finally {
    requestActive = false
    useAutoBackup.setState({ busy: false, verifying: false, bytesWritten: 0 })
  }
}

export const setAutoBackupEnabled = (enabled: boolean) => {
  if (!canSaveAutomaticSnapshot()) {
    return
  }
  saveState({ ...readState(), enabled })
  if (enabled) {
    void runAutoBackup()
  }
}

export const bindAutoBackup = () => {
  if (!canSaveAutomaticSnapshot()) {
    return
  }
  // 将旧版开关也迁移到原生存储，WebView 数据清理后继续尊重关闭选择。
  saveState(readState())
  const check = () => void runAutoBackup()
  const timer = window.setInterval(check, CHECK_INTERVAL_MS)
  const unsubscribeSessions = onSessionChange(check)
  const unsubscribeChat = useChatStore.subscribe((state, previous) => {
    if (isChatIdle(state) && !isChatIdle(previous)) {
      check()
    }
  })
  document.addEventListener('visibilitychange', check)
  check()
  return () => {
    clearInterval(timer)
    unsubscribeChat()
    unsubscribeSessions()
    document.removeEventListener('visibilitychange', check)
  }
}
