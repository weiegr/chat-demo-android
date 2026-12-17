export type PerfTier = 'high' | 'low'

interface AndroidPerfHost {
  isGlassRecoveryMode?: () => boolean
  getAndroidSdkInt?: () => number
  getWebViewMajorVersion?: () => number
  getWebViewPackageName?: () => string
  isLowRamDevice?: () => boolean
  getSocModel?: () => string
}

type PerfNavigator = Navigator & {
  deviceMemory?: number
}

const getAndroidPerfHost = (): AndroidPerfHost | undefined =>
  typeof window !== 'undefined'
    ? (window as Window & { AndroidHost?: AndroidPerfHost }).AndroidHost
    : undefined

export const isLowRamDevice = (): boolean => {
  if (typeof navigator === 'undefined') {
    return false
  }
  const host = getAndroidPerfHost()
  try {
    if (host?.isLowRamDevice?.() === true) {
      return true
    }
  } catch {
    // 忽略宿主桥接读取异常
  }
  const deviceMemory = (navigator as PerfNavigator).deviceMemory
  return typeof deviceMemory === 'number' && deviceMemory <= 4
}

const ENTRY_SOC_PATTERNS = [
  /\bmt67\d\d(?![0-9])/i,
  /\bmt68(?:13|33|35|53)(?![0-9])/i,
  /\bdimensity\s*(?:700|720|6020|6080|6100|6300)(?![0-9])/i,
  /\bsm4\d{3}(?![0-9])/i,
  /\bsm6[12]\d\d(?![0-9])/i,
  /\bsm6375(?![0-9])/i,
  /\bsm7(?:1\d\d|2\d\d|325)(?![0-9])/i,
  /\byupik(?![a-z0-9])/i,
  /\bsdm4\d\d(?![0-9])/i,
  /\bsdm6[236]\d(?![0-9])/i,
  /\bqm215(?![0-9])/i,
  /\bmsm89\d\d(?![0-9])/i,
  /\b(?:t310|t606|t610|t612|t616|t618|t620|t700|sc9863[a-z]?|ums\d+)(?![0-9])/i,
  /\bkirin\s*(?:65\d|710|810|820)(?![0-9])/i,
  /\bhi6250(?![0-9])/i,
]

const CONSTRAINED_WEBVIEW_PACKAGE_PATTERN = /^com\.huawei\.webview$/i

export const isConstrainedWebViewPackage = (packageName: string): boolean =>
  CONSTRAINED_WEBVIEW_PACKAGE_PATTERN.test(packageName.trim())

export const isEntryLevelSoc = (socText: string): boolean => {
  const normalized = socText.trim()
  return normalized !== '' && ENTRY_SOC_PATTERNS.some((pattern) => pattern.test(normalized))
}

const WEAK_MALI_PATTERNS = [
  /\bmali-(?:g31|g51|g52|t\d+|4\d\d)(?![0-9])/i,
  /\bmali-g7[12]\s*mp[12](?![0-9])/i,
  /\bmali-g72\s*mp3(?![0-9])/i,
]
const MALI_G57_PATTERN = /\bmali-g57(?![0-9])/i
const STRONG_MALI_G57_PATTERN = /\bmali-g57\s*(?:mc|mp)(?:[3-9]|\d{2,})(?![0-9])/i
const WEAK_ADRENO_PATTERN =
  /\badreno(?:\s*\(tm\))?\s*(?:[34]\d\d|50\d|51\d|61[023689]|620|642l?)(?![0-9])/i
const OTHER_WEAK_GPU_PATTERN = /\b(?:powervr|img\s+bxm|swiftshader|llvmpipe)\b/i

export const isWeakMobileGpu = (renderer: string): boolean => {
  const normalized = renderer.trim()
  if (!normalized) {
    return false
  }
  if (WEAK_MALI_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return true
  }
  if (MALI_G57_PATTERN.test(normalized) && !STRONG_MALI_G57_PATTERN.test(normalized)) {
    return true
  }
  return WEAK_ADRENO_PATTERN.test(normalized) || OTHER_WEAK_GPU_PATTERN.test(normalized)
}

export const isGlassRecoveryMode = (): boolean => {
  try {
    return getAndroidPerfHost()?.isGlassRecoveryMode?.() === true
  } catch {
    return true
  }
}

// 只有用户允许且设备通过基础分级后才创建 WebGL 上下文。
export const probeGlassGpu = (): { supported: boolean; model?: string } => {
  if (!getAndroidPerfHost() && !/Android|Mobile/i.test(navigator.userAgent)) {
    return { supported: true }
  }
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const gl = canvas.getContext('webgl')
    if (!gl) {
      return { supported: false }
    }
    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      const name: unknown = gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
      if (typeof name !== 'string') {
        return { supported: false }
      }
      // 不记录完整驱动字符串。仅接受能识别型号的移动 GPU，通用 WebKit WebGL 也按未知处理。
      const match =
        /\b(Adreno|Mali|Xclipse|Immortalis|PowerVR)(?:\s*\(TM\))?[ -]+([a-z]{0,3}\d{2,4}[a-z]?)(?!\d)/i.exec(
          name
        )
      const model = match ? match[1].toLowerCase() + '-' + match[2].toLowerCase() : undefined
      if (isWeakMobileGpu(name)) {
        cachedTier = 'low'
        document.documentElement.dataset.perfTier = 'low'
        return { supported: false, model }
      }
      return { supported: !!model, model }
    } finally {
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  } catch {
    return { supported: false }
  }
}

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
      if (isConstrainedWebViewPackage(host.getWebViewPackageName?.() ?? '')) {
        return 'low'
      }
      if (host.isLowRamDevice?.() === true) {
        return 'low'
      }
      if (isEntryLevelSoc(host.getSocModel?.() ?? '')) {
        return 'low'
      }
    } catch {
      return 'low'
    }
  }

  const ua = navigator.userAgent || ''
  const isAndroidOrMobile = /Android|Mobile/i.test(ua)
  if (isAndroidOrMobile) {
    const chromeMatch = /Chrome\/(\d+)/i.exec(ua)
    const chromeMajor = chromeMatch ? Number(chromeMatch[1]) : 0
    if (
      /Android/i.test(ua) &&
      Number.isFinite(chromeMajor) &&
      chromeMajor > 0 &&
      chromeMajor < 105
    ) {
      return 'low'
    }
    if (
      /Android/i.test(ua) &&
      /HarmonyOS|HuaweiBrowser/i.test(ua) &&
      Number.isFinite(chromeMajor) &&
      chromeMajor > 0 &&
      chromeMajor < 120
    ) {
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
