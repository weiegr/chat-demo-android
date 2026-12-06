import { useSyncExternalStore } from 'react'
import { normalizeFontScale, useSettings } from '../services/settings.js'

export const BASE_ROOT_FONT_SIZE = 16
export const MIN_SYSTEM_FONT_SCALE = 0.7
export const MAX_SYSTEM_FONT_SCALE = 1.3

type AndroidFontScaleBridge = {
  getSystemFontScale?: () => number
}

const getAndroidHost = (): AndroidFontScaleBridge | undefined =>
  (window as Window & { AndroidHost?: AndroidFontScaleBridge }).AndroidHost

/** 将系统字体缩放倍率夹紧至 [0.7, 1.3] 并保留两位小数 */
export const clampSystemFontScale = (value: number): number => {
  if (!Number.isFinite(value) || value <= 0) {
    return 1
  }
  const clamped = Math.min(MAX_SYSTEM_FONT_SCALE, Math.max(MIN_SYSTEM_FONT_SCALE, value))
  return Math.round(clamped * 100) / 100
}

/** 在改写根字号前采集一次浏览器初始根字号倍率，供 Web 环境作为系统字体参考 */
const initialBrowserScale = (() => {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return 1
  }
  try {
    const parsed = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
    return Number.isFinite(parsed) && parsed > 0
      ? clampSystemFontScale(parsed / BASE_ROOT_FONT_SIZE)
      : 1
  } catch {
    return 1
  }
})()

/** 读取当前系统字体大小倍率：Android 原生优先，Web 回退初始根字号 */
export const getSystemFontScale = (): number => {
  if (typeof window === 'undefined') {
    return 1
  }
  const host = getAndroidHost()
  if (host && typeof host.getSystemFontScale === 'function') {
    try {
      const raw = Number(host.getSystemFontScale())
      if (Number.isFinite(raw) && raw > 0) {
        return clampSystemFontScale(raw)
      }
    } catch {
      // 回退到浏览器初始根字号
    }
  }
  return initialBrowserScale
}

const subscribeOsFontScale = (listener: () => void) => {
  if (typeof window === 'undefined') {
    return () => {}
  }
  window.addEventListener('os-font-scale-change', listener)
  return () => {
    window.removeEventListener('os-font-scale-change', listener)
  }
}

export const resolveFontScale = (
  followSystem: boolean,
  manualScale: number,
  systemScale: number
): number => (followSystem ? clampSystemFontScale(systemScale) : normalizeFontScale(manualScale))

/** 订阅当前系统字体缩放倍率 */
export const useSystemFontScale = (): number =>
  useSyncExternalStore(subscribeOsFontScale, getSystemFontScale, () => 1)

/** 返回当前全局生效的字体缩放倍率 */
export const useFontScale = (): number => {
  const followSystem = useSettings((state) => state.fontScaleFollowSystem)
  const manualScale = useSettings((state) => state.fontScale)
  const systemScale = useSystemFontScale()
  return resolveFontScale(followSystem, manualScale, systemScale)
}

const applyFontScale = (scale: number) => {
  if (typeof document === 'undefined') {
    return
  }
  const root = document.documentElement
  root.style.fontSize = `${(BASE_ROOT_FONT_SIZE * scale).toFixed(3)}px`
  root.style.setProperty('--font-scale', String(scale))
}

let appliedScale: number | null = null

const syncFontScale = () => {
  const state = useSettings.getState()
  const scale = resolveFontScale(state.fontScaleFollowSystem, state.fontScale, getSystemFontScale())
  if (scale !== appliedScale) {
    appliedScale = scale
    applyFontScale(scale)
  }
}

/** 首屏渲染前同步应用根字号，之后随设置与系统字体大小变化动态更新 */
export const setupFontScale = () => {
  syncFontScale()
  subscribeOsFontScale(syncFontScale)
  useSettings.subscribe(syncFontScale)
}
