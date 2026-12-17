import { create } from 'zustand'
import { recordDiagnostic } from '../services/diagnostics.js'
import { useSettings } from '../services/settings.js'
import { isGlassRecoveryMode, isLowPerfTier, probeGlassGpu } from './perfTier.js'

type GlassBlock = 'device' | 'recovery' | 'gpu' | 'init' | 'context' | 'draw'
type GlassState = { active: boolean; blocked: GlassBlock | null }

// 保护状态只属于当前页面，不写入用户偏好或备份。
export const useGlassGuard = create<GlassState>(() => ({ active: false, blocked: null }))
export const useLiquidGlass = () => useGlassGuard((state) => state.active)
let gpu: ReturnType<typeof probeGlassGpu> | undefined

export function blockGlass(reason: GlassBlock) {
  if (useGlassGuard.getState().blocked) {
    return
  }
  useGlassGuard.setState({ active: false, blocked: reason })
  recordDiagnostic('glass_fallback', 0, 0, { glass: reason, gpu: gpu?.model })
}

export function setupGlassGuard() {
  const sync = () => {
    if (useGlassGuard.getState().blocked) {
      return
    }
    const enabled = useSettings.getState().liquidGlassEnabled
    if (!enabled || document.hidden) {
      useGlassGuard.setState({ active: false })
      return
    }
    if (!gpu && isGlassRecoveryMode()) {
      return blockGlass('recovery')
    }
    if (isLowPerfTier()) {
      return blockGlass('device')
    }
    gpu ??= probeGlassGpu()
    if (!gpu.supported) {
      return blockGlass('gpu')
    }
    useGlassGuard.setState({ active: true })
  }
  useSettings.subscribe((next, previous) => {
    if (next.liquidGlassEnabled !== previous.liquidGlassEnabled) {
      recordDiagnostic('glass_preference', 0, 0, { enabled: Number(next.liquidGlassEnabled) })
      sync()
    }
  })
  document.addEventListener('visibilitychange', sync)
  sync()
  recordDiagnostic('glass_start', 0, 0, {
    enabled: Number(useSettings.getState().liquidGlassEnabled),
    active: Number(useGlassGuard.getState().active),
    gpu: gpu?.model,
  })
}
