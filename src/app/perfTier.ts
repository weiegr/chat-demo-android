export type PerfTier = 'high' | 'low'

interface AndroidPerfHost {
  getAndroidSdkInt?: () => number
  getWebViewMajorVersion?: () => number
  isLowRamDevice?: () => boolean
}

type PerfNavigator = Navigator & {
  deviceMemory?: number
}

const getAndroidPerfHost = (): AndroidPerfHost | undefined =>
  typeof window !== 'undefined'
    ? (window as Window & { AndroidHost?: AndroidPerfHost }).AndroidHost
    : undefined

const detectPerfTier = (): PerfTier => {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'high'
  }

  const host = getAndroidPerfHost()
  if (host) {
    try {
      const sdkInt = Number(host.getAndroidSdkInt?.() ?? 0)
      if (Number.isFinite(sdkInt) && sdkInt > 0 && sdkInt <= 29) {
        return 'low'
      }
      const wvMajor = Number(host.getWebViewMajorVersion?.() ?? 0)
      if (Number.isFinite(wvMajor) && wvMajor > 0 && wvMajor < 105) {
        return 'low'
      }
      if (host.isLowRamDevice?.() === true) {
        return 'low'
      }
    } catch {
      // 忽略宿主桥接读取异常，继续走通用检测
    }
  }

  const ua = navigator.userAgent || ''
  const isAndroidOrMobile = /Android|Mobile/i.test(ua)
  if (isAndroidOrMobile) {
    const chromeMatch = /Chrome\/(\d+)/i.exec(ua)
    const chromeMajor = chromeMatch ? Number(chromeMatch[1]) : 0
    if (/Android/i.test(ua) && Number.isFinite(chromeMajor) && chromeMajor > 0 && chromeMajor < 105) {
      return 'low'
    }
    const nav = navigator as PerfNavigator
    const deviceMemory = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined
    const hardwareConcurrency =
      typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : undefined
    if (
      (deviceMemory !== undefined && deviceMemory <= 4) ||
      (hardwareConcurrency !== undefined && hardwareConcurrency <= 4)
    ) {
      return 'low'
    }
  }

  return 'high'
}

let cachedTier: PerfTier | null = null

export const getPerfTier = (): PerfTier => {
  if (cachedTier === null) {
    cachedTier = detectPerfTier()
  }
  return cachedTier
}

export const isLowPerfTier = (): boolean => getPerfTier() === 'low'

/** 首屏渲染前同步写入性能分级标记到 html[data-perf-tier]，供 CSS 与运行时按需降级 */
export const setupPerfTier = (): PerfTier => {
  const tier = getPerfTier()
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.perfTier = tier
  }
  return tier
}
