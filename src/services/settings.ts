import { create } from 'zustand'
import type { TtsVoice } from './api/speech.js'
import type { ChatModel } from './api/types.js'
import { loadStoredApiKey, saveStoredApiKey } from './apiKeyStorage.js'
import { normalizeLocation, type UserLocation } from './location.js'
import {
  PORTABLE_SETTING_KEYS as KEYS,
  readPortablePreference as read,
  writePortablePreference,
} from './portableData.js'

export type Locale = 'zh-CN' | 'en-US'

/** 主题偏好；默认跟随系统 */
export type ThemePreference = 'light' | 'dark' | 'system'

/** 深色模式背景强度档位；默认均衡 */
export type DarkBackgroundIntensity = 'soft' | 'balanced' | 'deep' | 'oled'

/** 对话模式：快速（Flash 全功能）/ 专家（Pro 复杂问题 + OCR）/ RP（长上下文纯净模式） */
export type ChatMode = 'fast' | 'expert' | 'rp'
export type QuickCameraShortcut = 'on' | 'when-occupied' | 'off'

export const MIN_RP_COMPRESSION = 10
export const MAX_RP_COMPRESSION = 95
const normalizeRpCompression = (value: number) =>
  Number.isFinite(value) && value >= MIN_RP_COMPRESSION && value <= MAX_RP_COMPRESSION
    ? Math.round(value)
    : 80

export const MIN_FONT_SCALE = 0.7
export const MAX_FONT_SCALE = 1.3
export const FONT_SCALE_STEP = 0.15
export const DEFAULT_FONT_SCALE = 1

/** 将字体缩放倍率夹紧至 [0.7, 1.3] 并按 0.15 步进规范化 */
export const normalizeFontScale = (value: number): number => {
  if (!Number.isFinite(value) || value <= 0) {
    return DEFAULT_FONT_SCALE
  }
  const clamped = Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, value))
  const stepIndex = Math.round((clamped - MIN_FONT_SCALE) / FONT_SCALE_STEP)
  return Math.round((MIN_FONT_SCALE + stepIndex * FONT_SCALE_STEP) * 100) / 100
}

/** 快速模式系统提示词默认值；可在设置中修改或清空（清空后请求不带基础 system 内容） */
export const DEFAULT_FAST_SYSTEM_PROMPT = '该助手为DeepSeek Flash，由深度求索公司创造。'

/** 专家模式系统提示词默认值；对模型只提档位（Pro），不暴露具体型号 */
export const DEFAULT_EXPERT_SYSTEM_PROMPT = '该助手为DeepSeek Pro，由深度求索公司创造。'

/** RP 模式系统提示词默认值：明确角色扮演边界，可在设置中修改或清空 */
export const DEFAULT_RP_SYSTEM_PROMPT =
  '你是 AI RP 助手，专注于沉浸式虚构角色扮演。请始终遵循用户设定的角色、语气与世界观，保持人设和剧情连贯，不擅自跳出角色或代替用户行动；用户未指定设定时，主动配合并推动剧情发展。'

/** RP 两个模型均保持长文本通道，和专家模式一样在发送前独立搜索。 */
export const usesBypassSearch = (mode: ChatMode) => mode === 'expert' || mode === 'rp'

/** 根据对话模式与 RP 模式所选模型解析实际请求的模型 ID */
export const resolveModeModel = (mode: ChatMode, rpModel: ChatModel): ChatModel => {
  if (mode === 'expert') {
    return 'deepseek-v4-pro'
  }
  if (mode === 'rp') {
    return rpModel
  }
  return 'deepseek-flash'
}

/** API Key 从加密存储载入，可迁移偏好独立保存。 */
type Settings = {
  apiKey: string | null
  apiKeyStorageMode: 'loading' | 'ready' | 'temporary' | 'error'
  locale: Locale
  themePreference: ThemePreference
  darkBackgroundIntensity: DarkBackgroundIntensity
  location: UserLocation | null
  locationEnabled: boolean
  allowAiLocation: boolean
  allowVideoUpload: boolean
  videoAudioEnabled: boolean
  quickCameraShortcut: QuickCameraShortcut
  ttsVoice: TtsVoice
  /** 回答完成后是否自动朗读回复内容 */
  autoReadAloud: boolean
  fastSystemPrompt: string
  expertSystemPrompt: string
  rpSystemPrompt: string
  chatMode: ChatMode
  rpModel: ChatModel
  rpCompressionPercent: number
  thinking: boolean
  search: boolean
  siderCollapsed: boolean
  /** 新对话界面是否启用陀螺仪动态视差效果 */
  chatParallaxEnabled: boolean
  /** 字体缩放是否跟随系统字体大小 */
  fontScaleFollowSystem: boolean
  /** 手动设置的字体与布局缩放倍率 */
  fontScale: number
  /** 是否开启个人中心（设置页顶部背景图、头像、昵称及侧边栏账号入口） */
  personalCenterEnabled: boolean
  /** 开启个人中心时，静置后是否自动隐藏顶部背景图和头像旁的编辑按钮 */
  autoHideProfileEditButtons: boolean
  /** 所有液态玻璃控件共用此偏好。 */
  liquidGlassEnabled: boolean
  /** 是否在新对话页面显示各模式下方的提示语 */
  modeHintsEnabled: boolean
  /** 是否在快速、专家和 RP 模式下自动收起思考链 */
  autoCollapseThinking: boolean
  /** 深度思考时引导模型按编号和小标题组织思考过程 */
  structuredThinking: boolean
  /** 快速模式内置工具：阅读链接 */
  toolReadLinkEnabled: boolean
  /** 快速模式内置工具：读取设备当前时间 */
  toolCurrentTimeEnabled: boolean
  /** 快速模式内置工具：账户余额查询 */
  toolBalanceEnabled: boolean
  /** 快速模式内置工具：应用功能文档 */
  toolAppGuideEnabled: boolean
  /** 快速模式内置工具：本地像素画 */
  toolDrawImageEnabled: boolean
  /** 快速模式内置工具：云端生图 */
  toolImageGenerationEnabled: boolean
  /** 快速模式内置工具：写作精准长度 */
  toolWritingLengthEnabled: boolean
  /** RP 模式：允许两个模型使用旁路搜索，独立于各会话的搜索选择 */
  toolRpBypassSearchEnabled: boolean
  /** 仅控制 RP 手动压缩命令，自动压缩仍按阈值触发。 */
  toolRpCompressionEnabled: boolean
  /** 全局模式：在对话中直接渲染未被 Markdown 代码块包裹的 HTML */
  toolRenderHtmlEnabled: boolean
}

/** 按会话模式取出对应的基础系统提示词配置 */
export const getModeSystemPrompt = (
  mode: ChatMode,
  settings: Pick<Settings, 'fastSystemPrompt' | 'expertSystemPrompt' | 'rpSystemPrompt'>
): string => {
  if (mode === 'rp') {
    return settings.rpSystemPrompt
  }
  if (mode === 'expert') {
    return settings.expertSystemPrompt
  }
  return settings.fastSystemPrompt
}

const write = (key: (typeof KEYS)[keyof typeof KEYS], value: string | null) => {
  void writePortablePreference(key, value)
}

/** 位置选择模式跟随浏览器语言，与应用内选择的界面语言无关。 */
export const isChineseBrowser = (): boolean =>
  (typeof navigator === 'undefined' ? 'zh' : navigator.language).toLowerCase().startsWith('zh')

const initialLocale = (): Locale => {
  const saved = read(KEYS.locale)
  if (saved === 'zh-CN' || saved === 'en-US') {
    return saved
  }
  return isChineseBrowser() ? 'zh-CN' : 'en-US'
}

const initialLocation = (): UserLocation | null => {
  try {
    const location = normalizeLocation(JSON.parse(read(KEYS.location) ?? 'null'))
    if (!location) {
      return null
    }
    return isChineseBrowser()
      ? location.region === 'CN' && location.province
        ? location
        : null
      : { region: location.region }
  } catch {
    return null
  }
}

/** 未保存过时跟随系统 */
const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

/** 未保存过时默认均衡档 */
const initialDarkBackgroundIntensity = (): DarkBackgroundIntensity => {
  const saved = read(KEYS.darkBackgroundIntensity)
  return saved === 'soft' || saved === 'deep' || saved === 'oled' ? saved : 'balanced'
}

/** 未保存过时使用服务端默认音色 stella（海星） */
const initialTtsVoice = (): TtsVoice => (read(KEYS.ttsVoice) === 'tide' ? 'tide' : 'stella')

const initialChatMode = (): ChatMode => {
  const saved = read(KEYS.chatMode)
  return saved === 'expert' || saved === 'rp' ? saved : 'fast'
}

const initialRpModel = (): ChatModel =>
  read(KEYS.rpModel) === 'deepseek-v4-pro' ? 'deepseek-v4-pro' : 'deepseek-flash'

const initialQuickCameraShortcut = (): QuickCameraShortcut => {
  const saved = read(KEYS.quickCameraShortcut)
  return saved === 'when-occupied' || saved === 'off' ? saved : 'on'
}

const initialFontScale = (): number => {
  const saved = read(KEYS.fontScale)
  return saved === null ? DEFAULT_FONT_SCALE : normalizeFontScale(Number(saved))
}

/** 已设置过手动位置的老版本升级时默认保持开启，未配置过或显式关闭时为 false */
const initialLocationEnabled = (location: UserLocation | null): boolean => {
  const saved = read(KEYS.locationEnabled)
  if (saved === 'true' || saved === 'false') {
    return saved === 'true'
  }
  return location !== null
}

const readPortableSettings = (): Omit<Settings, 'apiKey' | 'apiKeyStorageMode'> => {
  const location = initialLocation()
  // 旧全局提示词只在对应的新字段从未设置过时生效。
  const legacySystemPrompt = read(KEYS.legacySystemPrompt)
  return {
    locale: initialLocale(),
    location,
    locationEnabled: initialLocationEnabled(location),
    allowAiLocation: read(KEYS.allowAiLocation) === 'true',
    allowVideoUpload: read(KEYS.allowVideoUpload) === 'true',
    videoAudioEnabled: read(KEYS.videoAudioEnabled) === 'true',
    quickCameraShortcut: initialQuickCameraShortcut(),
    themePreference: initialThemePreference(),
    darkBackgroundIntensity: initialDarkBackgroundIntensity(),
    ttsVoice: initialTtsVoice(),
    autoReadAloud: read(KEYS.autoReadAloud) === 'true',
    fastSystemPrompt:
      read(KEYS.fastSystemPrompt) ?? legacySystemPrompt ?? DEFAULT_FAST_SYSTEM_PROMPT,
    expertSystemPrompt:
      read(KEYS.expertSystemPrompt) ?? legacySystemPrompt ?? DEFAULT_EXPERT_SYSTEM_PROMPT,
    rpSystemPrompt: read(KEYS.rpSystemPrompt) ?? DEFAULT_RP_SYSTEM_PROMPT,
    chatMode: initialChatMode(),
    rpModel: initialRpModel(),
    rpCompressionPercent: normalizeRpCompression(Number(read(KEYS.rpCompressionPercent))),
    thinking: read(KEYS.thinking) === 'true',
    search: read(KEYS.search) !== 'false',
    siderCollapsed: read(KEYS.siderCollapsed) === 'true',
    chatParallaxEnabled: read(KEYS.chatParallaxEnabled) === 'true',
    fontScaleFollowSystem: read(KEYS.fontScaleFollowSystem) === 'true',
    fontScale: initialFontScale(),
    personalCenterEnabled: read(KEYS.personalCenterEnabled) === 'true',
    autoHideProfileEditButtons: read(KEYS.autoHideProfileEditButtons) !== 'false',
    liquidGlassEnabled: read(KEYS.liquidGlassEnabled) !== 'false',
    modeHintsEnabled: read(KEYS.modeHintsEnabled) !== 'false',
    autoCollapseThinking: read(KEYS.autoCollapseThinking) === 'true',
    structuredThinking: read(KEYS.structuredThinking) === 'true',
    toolReadLinkEnabled: read(KEYS.toolReadLinkEnabled) !== 'false',
    toolCurrentTimeEnabled: read(KEYS.toolCurrentTimeEnabled) !== 'false',
    toolBalanceEnabled: read(KEYS.toolBalanceEnabled) !== 'false',
    toolAppGuideEnabled: read(KEYS.toolAppGuideEnabled) !== 'false',
    toolDrawImageEnabled: read(KEYS.toolDrawImageEnabled) !== 'false',
    toolImageGenerationEnabled: read(KEYS.toolImageGenerationEnabled) !== 'false',
    toolWritingLengthEnabled: read(KEYS.toolWritingLengthEnabled) !== 'false',
    toolRpCompressionEnabled: read(KEYS.toolRpCompressionEnabled) !== 'false',
    toolRpBypassSearchEnabled: read(KEYS.toolRpBypassSearchEnabled) !== 'false',
    toolRenderHtmlEnabled: read(KEYS.toolRenderHtmlEnabled) === 'true',
  }
}

export const useSettings = create<Settings>(() => ({
  apiKey: null,
  apiKeyStorageMode: 'loading',
  ...readPortableSettings(),
}))

export const refreshPortableSettings = () => useSettings.setState(readPortableSettings())

export const setLocale = (locale: Locale) => {
  write(KEYS.locale, locale)
  useSettings.setState({ locale })
}

export const setLocation = (value: UserLocation | null) => {
  const location = normalizeLocation(value)
  write(KEYS.location, location ? JSON.stringify(location) : null)
  useSettings.setState({ location })
}

export const setLocationEnabled = (locationEnabled: boolean) => {
  write(KEYS.locationEnabled, String(locationEnabled))
  useSettings.setState({ locationEnabled })
}

export const setAllowAiLocation = (allowAiLocation: boolean) => {
  write(KEYS.allowAiLocation, String(allowAiLocation))
  useSettings.setState({ allowAiLocation })
}

export const setAllowVideoUpload = (allowVideoUpload: boolean) => {
  write(KEYS.allowVideoUpload, String(allowVideoUpload))
  useSettings.setState({ allowVideoUpload })
}

export const setQuickCameraShortcut = (quickCameraShortcut: QuickCameraShortcut) => {
  write(KEYS.quickCameraShortcut, quickCameraShortcut)
  useSettings.setState({ quickCameraShortcut })
}

export const canUploadVideo = (
  mode: ChatMode,
  { allowVideoUpload }: Pick<Settings, 'allowVideoUpload'> = useSettings.getState()
) => mode === 'fast' && allowVideoUpload

export const setVideoAudioEnabled = (videoAudioEnabled: boolean) => {
  write(KEYS.videoAudioEnabled, String(videoAudioEnabled))
  useSettings.setState({ videoAudioEnabled })
}

export const canTranscribeVideo = (
  mode: ChatMode,
  settings: Pick<Settings, 'allowVideoUpload' | 'videoAudioEnabled'> = useSettings.getState()
) => canUploadVideo(mode, settings) && settings.videoAudioEnabled

export const setThemePreference = (themePreference: ThemePreference) => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setDarkBackgroundIntensity = (darkBackgroundIntensity: DarkBackgroundIntensity) => {
  write(KEYS.darkBackgroundIntensity, darkBackgroundIntensity)
  useSettings.setState({ darkBackgroundIntensity })
}

export const setTtsVoice = (ttsVoice: TtsVoice) => {
  write(KEYS.ttsVoice, ttsVoice)
  useSettings.setState({ ttsVoice })
}

export const setAutoReadAloud = (autoReadAloud: boolean) => {
  write(KEYS.autoReadAloud, String(autoReadAloud))
  useSettings.setState({ autoReadAloud })
}

export const setFastSystemPrompt = (fastSystemPrompt: string) => {
  write(KEYS.fastSystemPrompt, fastSystemPrompt)
  useSettings.setState({ fastSystemPrompt })
}

export const setExpertSystemPrompt = (expertSystemPrompt: string) => {
  write(KEYS.expertSystemPrompt, expertSystemPrompt)
  useSettings.setState({ expertSystemPrompt })
}

export const setRpSystemPrompt = (rpSystemPrompt: string) => {
  write(KEYS.rpSystemPrompt, rpSystemPrompt)
  useSettings.setState({ rpSystemPrompt })
}

export const setChatMode = (chatMode: ChatMode) => {
  write(KEYS.chatMode, chatMode)
  useSettings.setState({ chatMode })
}

export const setRpCompressionPercent = (value: number) => {
  const rpCompressionPercent = normalizeRpCompression(value)
  write(KEYS.rpCompressionPercent, String(rpCompressionPercent))
  useSettings.setState({ rpCompressionPercent })
}

export const setRpModel = (rpModel: ChatModel) => {
  write(KEYS.rpModel, rpModel)
  useSettings.setState({ rpModel })
}

let apiKeyInitialization: Promise<void> | undefined
let apiKeyWrite = Promise.resolve()

export const initApiKey = () =>
  (apiKeyInitialization ??= loadStoredApiKey().then(
    (stored) => useSettings.setState(stored),
    () => useSettings.setState({ apiKeyStorageMode: 'error' })
  ))

export const setApiKey = (apiKey: string | null) => {
  const write = apiKeyWrite.then(async () => {
    await initApiKey()
    const apiKeyStorageMode = await saveStoredApiKey(apiKey)
    useSettings.setState({ apiKey, apiKeyStorageMode })
  })
  apiKeyWrite = write.catch(() => {})
  return write
}

export const setThinking = (thinking: boolean) => {
  write(KEYS.thinking, String(thinking))
  useSettings.setState({ thinking })
}

export const setSearch = (search: boolean) => {
  write(KEYS.search, String(search))
  useSettings.setState({ search })
}

export const setSiderCollapsed = (siderCollapsed: boolean) => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}

export const setChatParallaxEnabled = (chatParallaxEnabled: boolean) => {
  write(KEYS.chatParallaxEnabled, String(chatParallaxEnabled))
  useSettings.setState({ chatParallaxEnabled })
}

export const setFontScaleFollowSystem = (fontScaleFollowSystem: boolean) => {
  write(KEYS.fontScaleFollowSystem, String(fontScaleFollowSystem))
  useSettings.setState({ fontScaleFollowSystem })
}

export const setFontScale = (value: number) => {
  const fontScale = normalizeFontScale(value)
  write(KEYS.fontScale, String(fontScale))
  useSettings.setState({ fontScale })
}

export const setPersonalCenterEnabled = (personalCenterEnabled: boolean) => {
  write(KEYS.personalCenterEnabled, String(personalCenterEnabled))
  useSettings.setState({ personalCenterEnabled })
}

export const setAutoHideProfileEditButtons = (autoHideProfileEditButtons: boolean) => {
  write(KEYS.autoHideProfileEditButtons, String(autoHideProfileEditButtons))
  useSettings.setState({ autoHideProfileEditButtons })
}

export const setLiquidGlassEnabled = (liquidGlassEnabled: boolean) => {
  write(KEYS.liquidGlassEnabled, String(liquidGlassEnabled))
  useSettings.setState({ liquidGlassEnabled })
}

export const setModeHintsEnabled = (modeHintsEnabled: boolean) => {
  write(KEYS.modeHintsEnabled, String(modeHintsEnabled))
  useSettings.setState({ modeHintsEnabled })
}

export const setAutoCollapseThinking = (autoCollapseThinking: boolean) => {
  write(KEYS.autoCollapseThinking, String(autoCollapseThinking))
  useSettings.setState({ autoCollapseThinking })
}

export const setStructuredThinking = (structuredThinking: boolean) => {
  write(KEYS.structuredThinking, String(structuredThinking))
  useSettings.setState({ structuredThinking })
}

export const setToolReadLinkEnabled = (toolReadLinkEnabled: boolean) => {
  write(KEYS.toolReadLinkEnabled, String(toolReadLinkEnabled))
  useSettings.setState({ toolReadLinkEnabled })
}

export const setToolCurrentTimeEnabled = (toolCurrentTimeEnabled: boolean) => {
  write(KEYS.toolCurrentTimeEnabled, String(toolCurrentTimeEnabled))
  useSettings.setState({ toolCurrentTimeEnabled })
}

export const setToolBalanceEnabled = (toolBalanceEnabled: boolean) => {
  write(KEYS.toolBalanceEnabled, String(toolBalanceEnabled))
  useSettings.setState({ toolBalanceEnabled })
}

export const setToolAppGuideEnabled = (toolAppGuideEnabled: boolean) => {
  write(KEYS.toolAppGuideEnabled, String(toolAppGuideEnabled))
  useSettings.setState({ toolAppGuideEnabled })
}

export const setToolDrawImageEnabled = (toolDrawImageEnabled: boolean) => {
  write(KEYS.toolDrawImageEnabled, String(toolDrawImageEnabled))
  useSettings.setState({ toolDrawImageEnabled })
}

export const setToolImageGenerationEnabled = (toolImageGenerationEnabled: boolean) => {
  write(KEYS.toolImageGenerationEnabled, String(toolImageGenerationEnabled))
  useSettings.setState({ toolImageGenerationEnabled })
}

export const setToolWritingLengthEnabled = (toolWritingLengthEnabled: boolean) => {
  write(KEYS.toolWritingLengthEnabled, String(toolWritingLengthEnabled))
  useSettings.setState({ toolWritingLengthEnabled })
}

export const setToolRpCompressionEnabled = (toolRpCompressionEnabled: boolean) => {
  write(KEYS.toolRpCompressionEnabled, String(toolRpCompressionEnabled))
  useSettings.setState({ toolRpCompressionEnabled })
}

export const setToolRpBypassSearchEnabled = (toolRpBypassSearchEnabled: boolean) => {
  write(KEYS.toolRpBypassSearchEnabled, String(toolRpBypassSearchEnabled))
  useSettings.setState({ toolRpBypassSearchEnabled })
}

export const setToolRenderHtmlEnabled = (toolRenderHtmlEnabled: boolean) => {
  write(KEYS.toolRenderHtmlEnabled, String(toolRenderHtmlEnabled))
  useSettings.setState({ toolRenderHtmlEnabled })
}
