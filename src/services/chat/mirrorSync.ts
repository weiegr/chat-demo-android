import { onSessionChange, syncMirror } from './db.js'
import { hasSessionMirror } from './mirror.js'

/**
 * 合并短时间内的连续变更，补齐首次升级或上次未写完的会话。
 */
const DEBOUNCE_MS = 2_000

let timer = 0
let running = false
let pending = false

const drain = async () => {
  if (running) {
    pending = true
    return
  }
  running = true
  try {
    await syncMirror()
  } catch {
    // 镜像对账失败不影响使用，下次变更会再试。
  } finally {
    running = false
    if (pending) {
      pending = false
      schedule()
    }
  }
}

const schedule = () => {
  clearTimeout(timer)
  timer = window.setTimeout(() => void drain(), DEBOUNCE_MS)
}

export const bindMirrorSync = () => {
  if (!hasSessionMirror()) {
    return
  }
  schedule()
  const unsubscribe = onSessionChange((id) => {
    if (id === null) {
      schedule()
    }
  })
  return () => {
    clearTimeout(timer)
    pending = false
    unsubscribe()
  }
}
