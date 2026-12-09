export type AttachMotionEvent =
  | { phase: 'prewarm' }
  | { phase: 'before-open' }
  | { phase: 'open-start'; height: number; durationMs: number; easing: string }
  | { phase: 'close-start'; height: number; durationMs: number; easing: string }
  | { phase: 'from-ime-prepare'; height: number }
  | { phase: 'from-ime-hold'; height: number }
  | { phase: 'from-ime-progress'; progress: number; shift: number; startShift: number }
  | { phase: 'from-ime-settle'; durationMs: number; easing: string }
  | { phase: 'to-ime-prepare'; height: number }
  | { phase: 'to-ime-hold'; height: number }
  | { phase: 'to-ime-progress'; progress: number; shift: number; targetShift: number }
  | { phase: 'to-ime-settle'; durationMs: number; easing: string }
  | { phase: 'end' }

export type AttachMotionListener = (event: AttachMotionEvent) => void

const listeners = new Set<AttachMotionListener>()
let animating = false

/** 订阅移动端附件面板展开/收起及与软键盘互切同步动效，供欢迎区与消息区以纯 GPU 位移跟进 */
export const subscribeAttachMotion = (listener: AttachMotionListener): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 广播附件面板动效生命周期事件 */
export const notifyAttachMotion = (event: AttachMotionEvent): void => {
  if (
    event.phase === 'open-start' ||
    event.phase === 'close-start' ||
    event.phase === 'from-ime-prepare' ||
    event.phase === 'from-ime-hold' ||
    event.phase === 'from-ime-progress' ||
    event.phase === 'from-ime-settle' ||
    event.phase === 'to-ime-prepare' ||
    event.phase === 'to-ime-hold' ||
    event.phase === 'to-ime-progress' ||
    event.phase === 'to-ime-settle'
  ) {
    animating = true
  } else if (event.phase === 'end') {
    animating = false
  }
  for (const listener of listeners) {
    listener(event)
  }
}

export const isAttachMotionAnimating = (): boolean => animating
