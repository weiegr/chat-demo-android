import { useSyncExternalStore } from 'react'
import {
  useSettings,
  type DarkBackgroundIntensity,
  type ThemePreference,
} from '../services/settings.js'

export type Theme = 'light' | 'dark'

export const DARK_TONE_BG_HEX: Record<DarkBackgroundIntensity, string> = {
  soft: '#212124',
  balanced: '#18181a',
  deep: '#0e0e10',
  oled: '#000000',
}

const query = window.matchMedia('(prefers-color-scheme: dark)')

type AndroidHostBridge = {
  isSystemDark?: () => boolean
  onThemeChangedWithBg?: (isDark: boolean, bgHex: string) => void
}

const getAndroidHost = (): AndroidHostBridge | undefined =>
  (window as Window & { AndroidHost?: AndroidHostBridge }).AndroidHost

const listenQuery = (listener: () => void) => {
  if (typeof query.addEventListener === 'function') {
    query.addEventListener('change', listener)
    return () => query.removeEventListener('change', listener)
  }
  query.addListener(listener)
  return () => query.removeListener(listener)
}

const subscribeOsTheme = (listener: () => void) => {
  const unlistenQuery = listenQuery(listener)
  window.addEventListener('os-theme-change', listener)
  return () => {
    unlistenQuery()
    window.removeEventListener('os-theme-change', listener)
  }
}

const getOsTheme = (): Theme => {
  const host = getAndroidHost()
  if (host && typeof host.isSystemDark === 'function') {
    try {
      return host.isSystemDark() ? 'dark' : 'light'
    } catch {
      // 回退到 matchMedia
    }
  }
  return query.matches ? 'dark' : 'light'
}

const resolveTheme = (preference: ThemePreference, osTheme: Theme): Theme =>
  preference === 'system' ? osTheme : preference

/** 当前实际生效的深浅色：手动选择优先，「跟随系统」时取系统设置 */
export const useTheme = (): Theme => {
  const preference = useSettings((state) => state.themePreference)
  const osTheme = useSyncExternalStore(subscribeOsTheme, getOsTheme)
  return resolveTheme(preference, osTheme)
}

const syncPageBackground = (theme: Theme, tone: DarkBackgroundIntensity) => {
  const backgroundColor = getComputedStyle(document.body).backgroundColor
  document.documentElement.style.backgroundColor = backgroundColor
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', backgroundColor)
  getAndroidHost()?.onThemeChangedWithBg?.(
    theme === 'dark',
    theme === 'dark' ? DARK_TONE_BG_HEX[tone] : '#ffffff'
  )
}

/** 同步页面主题、深色强度、根画布背景和支持 theme-color 的浏览器栏。 */
const applyTheme = (theme: Theme, tone: DarkBackgroundIntensity) => {
  const body = document.body
  // 主题切换帧禁用过渡，使页面颜色同步更新
  body.classList.add('change-theme')
  body.classList.toggle('dark', theme === 'dark')
  body.classList.toggle('light', theme === 'light')
  if (theme === 'dark') {
    body.setAttribute('data-ds-dark-theme', 'dark')
    body.setAttribute('data-ds-dark-tone', tone)
  } else {
    body.removeAttribute('data-ds-dark-theme')
    body.removeAttribute('data-ds-dark-tone')
  }
  document.documentElement.style.colorScheme = theme
  // 首次背景色同步在样式表加载完成后执行，适配 WebKit 的 defer 脚本执行顺序。
  if (document.readyState === 'complete') {
    syncPageBackground(theme, tone)
  }
  setTimeout(() => {
    body.classList.remove('change-theme')
  }, 0)
}

let appliedTheme: Theme | null = null
let appliedTone: DarkBackgroundIntensity | null = null

const syncTheme = () => {
  const state = useSettings.getState()
  const theme = resolveTheme(state.themePreference, getOsTheme())
  const tone = state.darkBackgroundIntensity
  if (theme !== appliedTheme || tone !== appliedTone) {
    appliedTheme = theme
    appliedTone = tone
    applyTheme(theme, tone)
  }
}

/** 首屏渲染前同步应用一次，之后随主题设置、深色强度与系统深浅色变化更新 */
export const setupTheme = () => {
  syncTheme()
  if (document.readyState !== 'complete') {
    window.addEventListener(
      'load',
      () => {
        const state = useSettings.getState()
        syncPageBackground(
          resolveTheme(state.themePreference, getOsTheme()),
          state.darkBackgroundIntensity
        )
      },
      { once: true }
    )
  }
  listenQuery(syncTheme)
  useSettings.subscribe(syncTheme)
}
