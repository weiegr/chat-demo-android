import type { TranslationKey, TranslationParams } from '../../i18n/index.js'
import type { TtsVoice } from '../../services/api/speech.js'
import type {
  DarkBackgroundIntensity,
  Locale,
  QuickCameraShortcut,
  ThemePreference,
} from '../../services/settings.js'

type Translate = (key: TranslationKey, params?: TranslationParams) => string

export type SettingsSearchItemId =
  | 'apiKey'
  | 'imageModels'
  | 'globalMemory'
  | 'memoryFile'
  | 'historyImport'
  | 'historyImportFromUrl'
  | 'shareImport'
  | 'snapshotImport'
  | 'exportAll'
  | 'snapshotExport'
  | 'autoBackup'
  | 'deleteAllSessions'
  | 'personalCenter'
  | 'autoHideProfileEditButtons'
  | 'accountAvatar'
  | 'accountCover'
  | 'nickname'
  | 'nicknameForReply'
  | 'appBackground'
  | 'darkBackgroundIntensity'
  | 'chatBackground'
  | 'chatParallax'
  | 'fontScale'
  | 'fontScaleFollowSystem'
  | 'liveAvatar'
  | 'liquidGlass'
  | 'modeHints'
  | 'thinkingChain'
  | 'autoCollapseThinking'
  | 'structuredThinking'
  | 'systemPrompt'
  | 'fastSystemPrompt'
  | 'expertSystemPrompt'
  | 'rpSystemPrompt'
  | 'voiceBroadcast'
  | 'autoReadAloud'
  | 'ttsVoice'
  | 'videoUpload'
  | 'videoAudio'
  | 'quickCameraShortcut'
  | 'contextCompression'
  | 'chatTools'
  | 'toolReadLink'
  | 'toolCurrentTime'
  | 'toolLocation'
  | 'toolBalance'
  | 'toolAppGuide'
  | 'toolDrawImage'
  | 'toolImageGeneration'
  | 'toolWritingLength'
  | 'toolRpBypassSearch'
  | 'toolRpCompression'
  | 'toolRenderHtml'
  | 'locale'
  | 'billing'
  | 'debug'
  | 'theme'
  | 'location'
  | 'locationManual'
  | 'aiLocation'

export interface SettingsSearchContext {
  t: Translate
  isMobile: boolean
  beta: boolean
  hasVideoAudio: boolean
  apiKeyStatus: string
  locale: Locale
  themePreference: ThemePreference
  darkBackgroundIntensity: DarkBackgroundIntensity
  ttsVoice: TtsVoice
  autoReadAloud: boolean
  allowVideoUpload: boolean
  videoAudioEnabled: boolean
  quickCameraShortcut: QuickCameraShortcut
  locationEnabled: boolean
  allowAiLocation: boolean
  personalCenterEnabled: boolean
  autoHideProfileEditButtons: boolean
  nickname: string
  useNicknameInReply: boolean
  chatParallaxEnabled: boolean
  fontScaleFollowSystem: boolean
  fontScale: number
  effectiveFontScale: number
  liquidGlassEnabled: boolean
  modeHintsEnabled: boolean
  autoCollapseThinking: boolean
  structuredThinking: boolean
  memoryEnabled: boolean
  toolReadLinkEnabled: boolean
  toolCurrentTimeEnabled: boolean
  toolBalanceEnabled: boolean
  toolAppGuideEnabled: boolean
  toolDrawImageEnabled: boolean
  toolImageGenerationEnabled: boolean
  toolWritingLengthEnabled: boolean
  toolRpBypassSearchEnabled: boolean
  toolRpCompressionEnabled: boolean
  toolRenderHtmlEnabled: boolean
}

export interface SettingsSearchItem {
  id: SettingsSearchItemId
  title: string
  path: string
  valueText?: string
  danger?: boolean
  keywords: readonly string[]
}

export interface SearchTextSegment {
  text: string
  hit: boolean
}

export interface SettingsSearchHit {
  item: SettingsSearchItem
  titleSegments: SearchTextSegment[]
  pathSegments: SearchTextSegment[]
}

const THEME_LABEL_KEY: Record<ThemePreference, Parameters<Translate>[0]> = {
  light: 'avatarMenuSettingsDialogThemeSelectLightOption',
  dark: 'avatarMenuSettingsDialogThemeSelectDarkOption',
  system: 'avatarMenuSettingsDialogThemeSelectSystemOption',
}

const DARK_BG_INTENSITY_LABEL_KEY: Record<DarkBackgroundIntensity, Parameters<Translate>[0]> = {
  soft: 'settingsDarkBackgroundSoft',
  balanced: 'settingsDarkBackgroundBalanced',
  deep: 'settingsDarkBackgroundDeep',
  oled: 'settingsDarkBackgroundOled',
}

const QUICK_CAMERA_LABEL_KEY: Record<QuickCameraShortcut, Parameters<Translate>[0]> = {
  on: 'settingsQuickCameraOn',
  'when-occupied': 'settingsQuickCameraWhenOccupied',
  off: 'settingsQuickCameraOff',
}

const SETTINGS_PATH_SEPARATOR = ' - '

/** 用连字符拼接设置项的层级路径 */
const joinSettingsPath = (...parts: string[]) => parts.join(SETTINGS_PATH_SEPARATOR)

/** 构建当前环境下可见的所有设置搜索条目（同步响应桌面/移动端、Beta 与各开关状态） */
export const buildSettingsSearchItems = (ctx: SettingsSearchContext): SettingsSearchItem[] => {
  const { t, isMobile, beta } = ctx
  const onOff = (enabled: boolean) =>
    t(enabled ? 'settingsLocationStatusOn' : 'settingsLocationStatusOff')

  const dataLabel = t('settingDialogAsideDataOptionLabel')
  const generalLabel = t('settingDialogAsideGeneralOptionLabel')
  const appGroupLabel = isMobile ? t('settingGroupApp') : generalLabel
  const chatGroupLabel = isMobile ? t('settingGroupChat') : generalLabel
  const personalizationLabel = isMobile ? t('settingsPersonalization') : dataLabel
  const importPath =
    isMobile && beta ? joinSettingsPath(dataLabel, t('importChatsEntry')) : dataLabel
  const exportPath =
    isMobile && beta ? joinSettingsPath(dataLabel, t('exportInfoTitle')) : dataLabel
  const fastToolsPath = joinSettingsPath(
    chatGroupLabel,
    t('settingsTools'),
    t('settingsToolGroupFast')
  )
  const globalToolsPath = joinSettingsPath(
    chatGroupLabel,
    t('settingsTools'),
    t('settingsToolGroupGlobal')
  )

  const items: SettingsSearchItem[] = [
    {
      id: 'apiKey',
      title: t('textModelApiKey'),
      path: t('apiKeyLabel'),
      valueText: ctx.apiKeyStatus,
      keywords: [
        'api key',
        'apikey',
        'key',
        'api',
        'api 密钥',
        '密钥',
        '秘钥',
        '令牌',
        'token',
        'deepseek',
      ],
    },
    {
      id: 'imageModels',
      title: t('imageGenerationSettings'),
      path: t('apiKeyLabel'),
      keywords: [
        '生成图片',
        '文生图',
        '图生图',
        '火山方舟',
        '千问',
        'OpenAI',
        'Agnes',
        'image generation',
        'image api key',
        '生图网关',
        'Base URL',
      ],
    },
  ]

  if (beta) {
    items.push(
      {
        id: 'globalMemory',
        title: t('globalMemory'),
        path: dataLabel,
        valueText: onOff(ctx.memoryEnabled),
        keywords: [
          '全局记忆',
          '记忆',
          '长期记忆',
          '聊天记忆',
          '跨会话记忆',
          '自动归纳',
          '偏好',
          'global memory',
          'chat memory',
          'memory',
        ],
      },
      {
        id: 'memoryFile',
        title: t('memoryFile'),
        path: joinSettingsPath(dataLabel, t('globalMemory')),
        keywords: [
          '记忆文件',
          '查看记忆',
          '重新生成记忆',
          '删除记忆',
          'memory file',
          'regenerate memory',
          'delete memory',
        ],
      }
    )
  }

  items.push(
    {
      id: 'historyImport',
      title: t('historyImport'),
      path: importPath,
      keywords: [
        '导入信息',
        '导入会话',
        '导入历史',
        'zip',
        '压缩包',
        '恢复',
        '恢复备份',
        '本地导入',
        'import',
        'import zip',
        'import chats',
        'import info',
        'import history',
        'restore backup',
      ],
    },
    {
      id: 'historyImportFromUrl',
      title: t('historyImportFromUrl'),
      path: importPath,
      keywords: [
        '从 deepseek 导入',
        '链接导入',
        'url',
        'url 导入',
        '导入链接',
        '历史链接',
        '导入信息',
        'import from deepseek',
        'import url',
        'import from url',
        'link',
      ],
    },
    {
      id: 'shareImport',
      title: t('shareImport'),
      path: importPath,
      keywords: [
        '分享链接',
        '分享会话',
        '单个对话',
        '导入信息',
        '链接导入',
        'DeepSeek',
        'chat.deepseek.com/share',
        'share link',
        'import chat',
      ],
    },
    {
      id: 'snapshotImport',
      title: t('snapshotImport'),
      path: importPath,
      keywords: [
        '快照导入',
        '恢复快照',
        '同软件互传',
        '迁移数据',
        '导入设置',
        'import snapshot',
        'restore snapshot',
        'restore app data',
      ],
    },
    {
      id: 'exportAll',
      title: t('exportAllLabel'),
      path: exportPath,
      keywords: [
        '导出信息',
        '导出所有历史对话',
        '导出对话',
        '导出历史',
        '备份',
        '备份聊天',
        '下载',
        'export',
        'export all',
        'export info',
        'backup',
        'download',
      ],
    },
    {
      id: 'autoBackup',
      title: t('autoBackupTitle'),
      path: dataLabel,
      keywords: [
        '自动备份',
        '立即备份',
        '手动备份',
        '本地备份',
        '快照',
        'automatic backup',
        'back up now',
        'manual backup',
        'local backup',
      ],
    },
    {
      id: 'snapshotExport',
      title: t('snapshotExport'),
      path: exportPath,
      keywords: [
        '快照导出',
        '全量备份',
        '同软件互传',
        '迁移数据',
        '备份设置',
        'export snapshot',
        'full backup',
        'transfer app data',
      ],
    },
    {
      id: 'deleteAllSessions',
      title: t('deleteAllSessions'),
      path: exportPath,
      danger: true,
      keywords: [
        '删除所有对话',
        '清空对话',
        '删除对话',
        '清空历史',
        '清空聊天记录',
        'delete all',
        'delete chats',
        'clear history',
      ],
    }
  )

  if (beta) {
    items.push(
      {
        id: 'personalCenter',
        title: t('settingsPersonalCenter'),
        path: personalizationLabel,
        valueText: onOff(ctx.personalCenterEnabled),
        keywords: [
          '个人中心',
          '个人资料',
          '账号',
          '侧边栏账号',
          'personal center',
          'profile',
          'account',
        ],
      },
      {
        id: 'autoHideProfileEditButtons',
        title: t('settingsAutoHideProfileEditButtons'),
        path: joinSettingsPath(personalizationLabel, t('settingsPersonalCenter')),
        valueText: ctx.personalCenterEnabled ? onOff(ctx.autoHideProfileEditButtons) : undefined,
        keywords: [
          '背景头像编辑按钮自动隐藏',
          '编辑按钮',
          '自动隐藏',
          '隐藏编辑按钮',
          '背景图',
          '头像',
          '个人中心',
          'auto hide',
          'edit buttons',
          'hide edit buttons',
        ],
      }
    )
    if (ctx.personalCenterEnabled) {
      items.push(
        {
          id: 'accountAvatar',
          title: t('accountChangeAvatar'),
          path: isMobile
            ? joinSettingsPath(personalizationLabel, t('settingsPersonalCenter'))
            : dataLabel,
          keywords: ['修改头像', '头像', '更换头像', '默认头像', 'avatar', 'change avatar'],
        },
        {
          id: 'accountCover',
          title: t('accountChangeCover'),
          path: isMobile
            ? joinSettingsPath(personalizationLabel, t('settingsPersonalCenter'))
            : dataLabel,
          keywords: [
            '修改背景图',
            '背景图',
            '封面',
            '头图',
            'cover',
            'change background',
            'banner',
          ],
        }
      )
    }
    items.push(
      {
        id: 'nickname',
        title: t('settingsNickname'),
        path: personalizationLabel,
        valueText: ctx.nickname || t('settingsNicknameNotSet'),
        keywords: ['设置昵称', '昵称', '名字', '称呼', '名称', 'nickname', 'name'],
      },
      {
        id: 'nicknameForReply',
        title: t('settingsNicknameForReply'),
        path: isMobile
          ? joinSettingsPath(personalizationLabel, t('settingsNickname'))
          : personalizationLabel,
        valueText: onOff(ctx.useNicknameInReply),
        keywords: ['昵称用于回复', '称呼', '回复称呼', 'use nickname in replies', 'nickname'],
      },
      {
        id: 'appBackground',
        title: t('settingsAppBackground'),
        path: personalizationLabel,
        keywords: ['应用背景', '背景', 'app background', 'background'],
      },
      {
        id: 'darkBackgroundIntensity',
        title: t('settingsDarkBackgroundIntensity'),
        path: joinSettingsPath(personalizationLabel, t('settingsAppBackground')),
        valueText: t(DARK_BG_INTENSITY_LABEL_KEY[ctx.darkBackgroundIntensity]),
        keywords: [
          '深色背景',
          '深色强度',
          '背景强度',
          '深浅',
          '纯黑',
          '柔和',
          '均衡',
          '深邃',
          '暗色',
          '护眼',
          'oled',
          'dark background',
          'dark intensity',
          'pure black',
        ],
      },
      {
        id: 'chatBackground',
        title: t('settingsChatBackground'),
        path: joinSettingsPath(personalizationLabel, t('settingsAppBackground')),
        keywords: [
          '聊天背景',
          '聊天壁纸',
          '对话背景',
          '壁纸',
          '背景图',
          '相册背景',
          '自定义背景',
          '默认背景',
          'chat background',
          'wallpaper',
          'background',
        ],
      },
      {
        id: 'chatParallax',
        title: t('settingsChatBackgroundParallax'),
        path: joinSettingsPath(personalizationLabel, t('settingsChatBackground')),
        valueText: onOff(ctx.chatParallaxEnabled),
        keywords: [
          '动态视差',
          '视差',
          '陀螺仪',
          '倾斜',
          'dynamic parallax',
          'parallax',
          'gyroscope',
          'tilt',
        ],
      },
      {
        id: 'fontScale',
        title: t('settingsFontScale'),
        path: personalizationLabel,
        valueText: ctx.fontScaleFollowSystem
          ? t('settingsFontScaleSystemBadge', {
              percent: Math.round(ctx.effectiveFontScale * 100),
            })
          : `${Math.round(ctx.fontScale * 100)}%`,
        keywords: [
          '字体缩放',
          '字体大小',
          '字号',
          '缩放',
          '放大',
          '缩小',
          '界面缩放',
          '布局缩放',
          'font scale',
          'font size',
          'text size',
          'ui scale',
          'zoom',
        ],
      },
      {
        id: 'fontScaleFollowSystem',
        title: t('settingsFontScaleFollowSystem'),
        path: joinSettingsPath(personalizationLabel, t('settingsFontScale')),
        valueText: onOff(ctx.fontScaleFollowSystem),
        keywords: [
          '跟随系统字体大小',
          '跟随系统字体',
          '系统字体',
          '自动字号',
          'follow system font size',
          'system font',
          'dynamic type',
        ],
      },
      {
        id: 'liveAvatar',
        title: t('settingsLiveAvatar'),
        path: personalizationLabel,
        keywords: [
          'live形象',
          'live 形象',
          '通话形象',
          '实时通话',
          '立绘',
          '虚拟形象',
          'live avatar',
          'avatar',
        ],
      },
      {
        id: 'liquidGlass',
        title: t('settingsLiquidGlass'),
        path: personalizationLabel,
        valueText: onOff(ctx.liquidGlassEnabled),
        keywords: ['液态玻璃', '玻璃效果', '折射', '透明', 'liquid glass', 'refraction'],
      },
      {
        id: 'modeHints',
        title: t('settingsModeHints'),
        path: personalizationLabel,
        valueText: onOff(ctx.modeHintsEnabled),
        keywords: [
          '模式提示语',
          '提示语',
          '模式说明',
          '快速模式',
          '专家模式',
          'rp模式',
          'mode hints',
          'hints',
        ],
      },
      {
        id: 'thinkingChain',
        title: t('settingsThinkingChain'),
        path: personalizationLabel,
        keywords: [
          '思考链',
          '思考过程',
          '深度思考',
          '自动收起',
          '折叠思考',
          'thinking chain',
          'reasoning',
          'auto collapse',
        ],
      },
      {
        id: 'autoCollapseThinking',
        title: t('settingsAutoCollapseThinking'),
        path: joinSettingsPath(personalizationLabel, t('settingsThinkingChain')),
        valueText: onOff(ctx.autoCollapseThinking),
        keywords: [
          '自动收起思考链',
          '自动收起',
          '自动折叠',
          '思考链',
          '思考过程',
          '收起思考',
          'auto collapse',
          'collapse thinking',
          'thinking chain',
        ],
      },
      {
        id: 'structuredThinking',
        title: t('settingsStructuredThinking'),
        path: joinSettingsPath(personalizationLabel, t('settingsThinkingChain')),
        valueText: onOff(ctx.structuredThinking),
        keywords: ['结构化思考', '分点', '思考链', '思维链', '深度思考', 'structured thinking', 'reasoning'],
      }
    )
  }

  items.push(
    {
      id: 'systemPrompt',
      title: t('settingsSystemPrompt'),
      path: chatGroupLabel,
      keywords: ['系统提示词', '系统指令', '提示词', '人设', '预设', 'system prompt', 'prompt'],
    },
    {
      id: 'fastSystemPrompt',
      title: t('settingsFastSystemPrompt'),
      path: isMobile ? joinSettingsPath(chatGroupLabel, t('settingsSystemPrompt')) : chatGroupLabel,
      keywords: [
        '快速模式提示词',
        '快速模式',
        'flash',
        '系统提示词',
        'fast mode prompt',
        'fast prompt',
        'system prompt',
      ],
    },
    {
      id: 'expertSystemPrompt',
      title: t('settingsExpertSystemPrompt'),
      path: isMobile ? joinSettingsPath(chatGroupLabel, t('settingsSystemPrompt')) : chatGroupLabel,
      keywords: [
        '专家模式提示词',
        '专家模式',
        'pro',
        '系统提示词',
        'expert mode prompt',
        'system prompt',
      ],
    },
    {
      id: 'rpSystemPrompt',
      title: t('settingsRpSystemPrompt'),
      path: isMobile ? joinSettingsPath(chatGroupLabel, t('settingsSystemPrompt')) : chatGroupLabel,
      keywords: [
        'rp模式提示词',
        'rp 模式提示词',
        'rp',
        '角色扮演',
        '角色设定',
        '系统提示词',
        'rp mode prompt',
        'roleplay',
        'system prompt',
      ],
    },
    {
      id: 'voiceBroadcast',
      title: t('settingsVoiceBroadcast'),
      path: chatGroupLabel,
      keywords: ['语音播报', '语音', '朗读', 'tts', 'voice playback', 'read aloud'],
    },
    {
      id: 'autoReadAloud',
      title: t('settingsAutoReadAloud'),
      path: isMobile
        ? joinSettingsPath(chatGroupLabel, t('settingsVoiceBroadcast'))
        : chatGroupLabel,
      valueText: onOff(ctx.autoReadAloud),
      keywords: [
        '自动朗读',
        '自动播报',
        '语音播报',
        '朗读',
        'auto read aloud',
        'read aloud',
        'tts',
      ],
    },
    {
      id: 'ttsVoice',
      title: t('settingsTtsVoice'),
      path: isMobile
        ? joinSettingsPath(chatGroupLabel, t('settingsVoiceBroadcast'))
        : chatGroupLabel,
      valueText: t(
        ctx.ttsVoice === 'tide' ? 'settingsTtsVoiceTideName' : 'settingsTtsVoiceStellaName'
      ),
      keywords: [
        '朗读音色',
        '音色',
        '切换音色',
        '换声音',
        '海星',
        '暗潮',
        '女声',
        '男声',
        '语音播报',
        'read-aloud voice',
        'voice',
        'stella',
        'tide',
        'tts',
      ],
    },
    {
      id: 'videoUpload',
      title: t('settingsAllowVideoUpload'),
      path: isMobile ? joinSettingsPath(chatGroupLabel, t('settingsVideoUpload')) : chatGroupLabel,
      valueText: onOff(ctx.allowVideoUpload),
      keywords: [
        '允许上传视频',
        '上传视频',
        '视频',
        '视频理解',
        'allow video uploads',
        'video upload',
        'video',
      ],
    }
  )

  if (ctx.hasVideoAudio) {
    items.push({
      id: 'videoAudio',
      title: t('settingsVideoAudio'),
      path: isMobile ? joinSettingsPath(chatGroupLabel, t('settingsVideoUpload')) : chatGroupLabel,
      valueText: onOff(ctx.videoAudioEnabled),
      keywords: [
        '转写视频音频',
        '视频音频',
        '对白转写',
        '音频转写',
        '音轨',
        '人声',
        'transcribe video audio',
        'video transcription',
        'video audio',
      ],
    })
  }

  if (isMobile) {
    items.push({
      id: 'quickCameraShortcut',
      title: t('settingsQuickCameraShortcut'),
      path: joinSettingsPath(chatGroupLabel, t('settingsVideoUpload')),
      valueText: t(QUICK_CAMERA_LABEL_KEY[ctx.quickCameraShortcut]),
      keywords: [
        '快捷拍照',
        '快速拍照',
        '拍照快捷入口',
        '拍照',
        '相机',
        'quick camera',
        'camera shortcut',
        'camera',
        'photo',
      ],
    })
  }

  items.push(
    {
      id: 'contextCompression',
      title: t('settingsContextCompression'),
      path: chatGroupLabel,
      keywords: [
        t('settingsAutoCompress'), 'RP模式', '压缩上下文', '剧情摘要', '上下文占用', 'context compression', 'compaction',
      ],
    },
    {
      id: 'chatTools',
      title: t('settingsTools'),
      path: chatGroupLabel,
      keywords: [
        '工具',
        '快速模式工具',
        '内置工具',
        '阅读链接',
        '余额查询',
        '功能文档',
        '像素画',
        '云端生图',
        '精准长度',
        '全局模式',
        '渲染界面美化',
        'HTML',
        'tools',
        'fast tools',
      ],
    },
    {
      id: 'toolReadLink',
      title: t('settingsToolReadLink'),
      path: fastToolsPath,
      valueText: onOff(ctx.toolReadLinkEnabled),
      keywords: ['阅读链接', '网页链接', '读取网页', 'read link', 'read url', 'url', 'link'],
    },
    {
      id: 'toolCurrentTime',
      title: t('settingsToolCurrentTime'),
      path: fastToolsPath,
      valueText: onOff(ctx.toolCurrentTimeEnabled),
      keywords: ['时间工具', '当前时间', '设备时间', '时区', 'current time', 'local time', 'time zone'],
    },
    {
      id: 'toolLocation',
      title: t('settingsToolLocation'),
      path: fastToolsPath,
      valueText: onOff(ctx.allowAiLocation),
      keywords: [
        '位置工具',
        '真实位置',
        '定位',
        '获取位置',
        '位置权限',
        'location tool',
        'device location',
        'gps',
      ],
    },
    {
      id: 'toolBalance',
      title: t('settingsToolBalance'),
      path: fastToolsPath,
      valueText: onOff(ctx.toolBalanceEnabled),
      keywords: ['账户余额查询', '余额查询', 'api 余额', '余额', 'balance', 'credit'],
    },
    {
      id: 'toolAppGuide',
      title: t('settingsToolAppGuide'),
      path: fastToolsPath,
      valueText: onOff(ctx.toolAppGuideEnabled),
      keywords: ['应用功能文档', '功能文档', '使用说明', 'app guide', 'feature guide', 'help'],
    },
    {
      id: 'toolDrawImage',
      title: t('settingsToolDrawImage'),
      path: fastToolsPath,
      valueText: onOff(ctx.toolDrawImageEnabled),
      keywords: ['像素画', '本地绘图', '本地画图', 'pixel art', 'draw image', 'pixel-art'],
    },
    {
      id: 'toolImageGeneration',
      title: t('settingsToolImageGeneration'),
      path: fastToolsPath,
      valueText: onOff(ctx.toolImageGenerationEnabled),
      keywords: ['云端生图', '生成图片', '文生图', '图生图', '画图', 'cloud image', 'image generation'],
    },
    {
      id: 'toolWritingLength',
      title: t('settingsToolWritingLength'),
      path: fastToolsPath,
      valueText: onOff(ctx.toolWritingLengthEnabled),
      keywords: ['写作精准长度', '精准长度', '精确字数', '字数校验', 'writing length', 'exact length'],
    },
    {
      id: 'toolRpBypassSearch',
      title: t('bypassSearch'),
      path: joinSettingsPath(chatGroupLabel, t('settingsTools'), t('settingsToolGroupRp')),
      valueText: onOff(ctx.toolRpBypassSearchEnabled),
      keywords: ['RP模式', '旁路搜索', '联网搜索', 'RP search', 'bypass search', 'web search'],
    },
    {
      id: 'toolRpCompression',
      title: t('settingsToolRpCompression'),
      path: joinSettingsPath(chatGroupLabel, t('settingsTools'), t('settingsToolGroupRp')),
      valueText: onOff(ctx.toolRpCompressionEnabled),
      keywords: ['RP模式', '压缩上下文', '手动压缩', '剧情摘要', '/compress', 'context compression'],
    },
    {
      id: 'toolRenderHtml',
      title: t('settingsToolRenderHtml'),
      path: globalToolsPath,
      valueText: onOff(ctx.toolRenderHtmlEnabled),
      keywords: [
        '渲染界面美化',
        '渲染html',
        'html美化',
        '界面美化',
        '状态栏',
        '全局模式',
        'html',
        'render html',
        'ui styling',
      ],
    },
    {
      id: 'billing',
      title: t('billTitle'),
      path: appGroupLabel,
      keywords: ['用量', '费用', '总览', '计费统计', '账单', '缓存', 'billing', 'usage', 'cost', 'tokens', 'overview'],
    },
    {
      id: 'debug',
      title: t('settingsDebug'),
      path: appGroupLabel,
      keywords: ['调试', '日志', '导出日志', '诊断', 'debug', 'diagnostic', 'export logs'],
    },
    {
      id: 'locale',
      title: t('settingsLocalePreference'),
      path: appGroupLabel,
      valueText: t(ctx.locale === 'zh-CN' ? 'settingsLocaleZhCN' : 'settingsLocaleEnUS'),
      keywords: [
        '语言',
        '切换语言',
        '简体中文',
        '简中',
        '英文',
        '英语',
        '中文',
        '界面语言',
        'language',
        'locale',
        'english',
        'chinese',
      ],
    },
    {
      id: 'theme',
      title: t('avatarMenuSettingsDialogThemeItemLabel'),
      path: appGroupLabel,
      valueText: t(THEME_LABEL_KEY[ctx.themePreference]),
      keywords: [
        '主题',
        '切换主题',
        '外观',
        '深色',
        '暗色',
        '暗色模式',
        '浅色',
        '跟随系统',
        '夜间模式',
        '暗黑模式',
        'theme',
        'dark',
        'dark mode',
        'light',
        'light mode',
        'system',
      ],
    },
    {
      id: 'location',
      title: t('settingsLocation'),
      path: appGroupLabel,
      keywords: ['位置', '定位', '地区', 'location', 'gps', 'area'],
    },
    {
      id: 'locationManual',
      title: t('settingsLocationManual'),
      path: joinSettingsPath(appGroupLabel, t('settingsLocation')),
      valueText: onOff(ctx.locationEnabled),
      keywords: [
        '手动设置',
        '手动定位',
        '手动位置',
        '位置',
        '所在地区',
        '省份',
        '城市',
        '国家',
        '地区',
        'manual setting',
        'location',
        'area',
        'province',
        'city',
      ],
    },
    {
      id: 'aiLocation',
      title: t('settingsAiLocation'),
      path: joinSettingsPath(appGroupLabel, t('settingsLocation')),
      valueText: onOff(ctx.allowAiLocation),
      keywords: [
        '允许 ai 主动请求真实位置',
        '真实位置',
        '主动定位',
        '定位权限',
        '位置权限',
        'ai 定位',
        '位置',
        'allow ai to request real location',
        'location permission',
        'location',
        'gps',
      ],
    }
  )

  return items
}

const SEARCH_WORDS = /[a-z0-9]+|\p{Script=Han}+|[\p{L}\p{N}]+/gu
const HAN = /\p{Script=Han}/u
const ENGLISH_WORD = /^[a-z]{4,}$/

const searchWords = (text: string) => text.normalize('NFKC').toLowerCase().match(SEARCH_WORDS) ?? []

interface SearchPhrase {
  text: string
  compact: string
}

const searchText = (text: string) => {
  const words = searchWords(text)
  return { words, text: words.join(' '), compact: words.join('') }
}

const singleWord = (text: string): SearchPhrase => ({ text, compact: text })

/** 将归一化后的命中范围映射回显示文本，保留原有标点、空格和字形。 */
export const splitSearchSegments = (
  text: string,
  terms: readonly string[]
): SearchTextSegment[] => {
  if (!text || terms.length === 0) {
    return [{ text, hit: false }]
  }
  let compact = ''
  const offsets: [number, number][] = []
  for (const { 0: part, index } of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const folded = searchWords(part).join('')
    for (let unit = 0; unit < folded.length; unit++) {
      offsets.push([index, index + part.length])
    }
    compact += folded
  }
  const wordStarts = new Set<number>()
  let nextWord = 0
  for (const word of searchWords(text)) {
    wordStarts.add(nextWord)
    nextWord += word.length
  }
  const ranges: [number, number][] = []
  for (const keyword of new Set(terms)) {
    const term = searchWords(keyword).join('')
    if (!term) {
      continue
    }
    let from = 0
    while (from < compact.length) {
      const idx = compact.indexOf(term, from)
      if (idx === -1) {
        break
      }
      if (HAN.test(term) || wordStarts.has(idx)) {
        ranges.push([offsets[idx][0], offsets[idx + term.length - 1][1]])
      }
      from = idx + 1
    }
  }
  if (ranges.length === 0) {
    return [{ text, hit: false }]
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged: [number, number][] = []
  for (const [start, end] of ranges) {
    const prev = merged.at(-1)
    if (prev && start <= prev[1]) {
      if (end > prev[1]) {
        prev[1] = end
      }
    } else {
      merged.push([start, end])
    }
  }
  const segments: SearchTextSegment[] = []
  let cursor = 0
  for (const [start, end] of merged) {
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), hit: false })
    }
    segments.push({ text: text.slice(start, end), hit: true })
    cursor = end
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), hit: false })
  }
  return segments
}

const indexSettingsItem = (item: SettingsSearchItem, order: number) => ({
  item,
  order,
  title: searchText(item.title),
  aliases: item.keywords.map(searchText),
  path: item.path.split(SETTINGS_PATH_SEPARATOR).map(searchText),
})

type IndexedSettingsItem = ReturnType<typeof indexSettingsItem>
const indexes = new WeakMap<readonly SettingsSearchItem[], IndexedSettingsItem[]>()

const scorePhrase = (field: SearchPhrase, query: SearchPhrase) => {
  if (field.compact === query.compact) {
    return 4
  }
  if (field.text.startsWith(query.text) || field.compact.startsWith(query.compact)) {
    return 3
  }
  if (field.text.includes(` ${query.text}`)) {
    return 2
  }
  // 中文没有空格词界，英文则按词首匹配，避免 on 命中 location。
  return HAN.test(query.compact) && field.compact.includes(query.compact) ? 1 : 0
}

const nameScore = (entry: IndexedSettingsItem, query: SearchPhrase) => {
  const title = scorePhrase(entry.title, query)
  let score = title > 0 ? title * 2 + 1 : 0
  for (const alias of entry.aliases) {
    score = Math.max(score, scorePhrase(alias, query) * 2)
  }
  return score
}

const queryWord = (word: string) => {
  const splits: [SearchPhrase, SearchPhrase][] = []
  if (/^\p{Script=Han}{4,12}$/u.test(word)) {
    const characters = Array.from(word)
    for (let index = 2; index <= characters.length - 2; index++) {
      splits.push([
        singleWord(characters.slice(0, index).join('')),
        singleWord(characters.slice(index).join('')),
      ])
    }
  }
  return { word: singleWord(word), splits }
}

interface SearchMatch {
  score: number
  terms: readonly string[]
}

const matchCompound = (
  entry: IndexedSettingsItem,
  splits: ReturnType<typeof queryWord>['splits']
) => {
  let best: SearchMatch | undefined
  for (const [left, right] of splits) {
    const score = Math.min(nameScore(entry, left), nameScore(entry, right))
    if (score > (best?.score ?? 0)) {
      best = { score, terms: [left.text, right.text] }
    }
  }
  return best
}

/** 一次增删、替换或相邻字母换位。 */
const hasOneTypo = (query: string, word: string) => {
  const [shorter, longer] = query.length <= word.length ? [query, word] : [word, query]
  if (longer.length > shorter.length + 1) {
    return false
  }
  let index = 0
  while (index < shorter.length && shorter[index] === longer[index]) {
    index++
  }
  if (shorter.length !== longer.length) {
    return shorter.slice(index) === longer.slice(index + 1)
  }
  return (
    index < shorter.length &&
    (shorter.slice(index + 1) === longer.slice(index + 1) ||
      (shorter[index] === longer[index + 1] &&
        shorter[index + 1] === longer[index] &&
        shorter.slice(index + 2) === longer.slice(index + 2)))
  )
}

const matchTypo = (entry: IndexedSettingsItem, word: string): SearchMatch | undefined => {
  if (!ENGLISH_WORD.test(word)) {
    return undefined
  }
  const similar = (candidate: string) => ENGLISH_WORD.test(candidate) && hasOneTypo(word, candidate)
  const titleWord = entry.title.words.find(similar)
  if (titleWord) {
    return { score: 2, terms: [titleWord] }
  }
  for (const alias of entry.aliases) {
    const aliasWord = alias.words.find(similar)
    if (aliasWord) {
      return { score: 1, terms: [aliasWord] }
    }
  }
  return undefined
}

const matchWords = (
  entry: IndexedSettingsItem,
  query: readonly ReturnType<typeof queryWord>[],
  allowTypo: boolean
): SearchMatch | undefined => {
  let score = 0
  let hasNameMatch = false
  let corrected = false
  const terms: string[] = []
  for (const { word, splits } of query) {
    const direct = nameScore(entry, word)
    const match = direct ? { score: direct, terms: [word.text] } : matchCompound(entry, splits)
    if (match) {
      score += match.score
      terms.push(...match.terms)
      hasNameMatch = true
      continue
    }
    if (query.length > 1 && word.text.length >= 2 && scorePhrase(entry.path[0], word) >= 2) {
      terms.push(word.text)
      continue
    }
    const typo = allowTypo && !corrected ? matchTypo(entry, word.text) : undefined
    if (!typo) {
      return undefined
    }
    score += typo.score
    terms.push(...typo.terms)
    hasNameMatch = true
    corrected = true
  }
  return hasNameMatch ? { score: score / query.length, terms } : undefined
}

/** 标题与别名优先。分类可限定组合搜索，单独搜索分类时匹配完整路径名称。 */
export const searchSettingsItems = (
  items: readonly SettingsSearchItem[],
  rawQuery: string
): SettingsSearchHit[] => {
  const phrase = searchText(rawQuery)
  if (!phrase.compact) {
    return []
  }
  const words = Array.from(new Set(phrase.words), queryWord)
  const index = indexes.get(items) ?? items.map(indexSettingsItem)
  indexes.set(items, index)
  const findMatches = (matchItem: (entry: IndexedSettingsItem) => SearchMatch | undefined) =>
    index.flatMap((entry) => {
      const match = matchItem(entry)
      return match ? [{ entry, ...match }] : []
    })

  let matches = findMatches((entry) => {
    const score = nameScore(entry, phrase)
    return score > 0 ? { score: score + 10, terms: phrase.words } : matchWords(entry, words, false)
  })
  if (matches.length === 0) {
    matches = findMatches((entry) =>
      entry.path.some((group) => group.compact === phrase.compact)
        ? { score: 1, terms: phrase.words }
        : undefined
    )
  }
  // 只有确切匹配列不出结果时，才尝试对一个英文单词纠错。
  if (matches.length === 0) {
    matches = findMatches((entry) => matchWords(entry, words, true))
  }

  return matches
    .sort((a, b) => b.score - a.score || a.entry.order - b.entry.order)
    .map(({ entry: { item }, terms }) => ({
      item,
      titleSegments: splitSearchSegments(item.title, terms),
      pathSegments: splitSearchSegments(item.path, terms),
    }))
}
