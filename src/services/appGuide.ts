import { settingsPageUrl, type SettingsPage } from './settingsPages.js'

/**
 * 应用功能文档：只写「有什么用、在哪找」，不写实现细节。
 * 供 get_app_guide 工具与本地文档注入共用。
 */
export type AppGuideEntry = {
  id: string
  title: string
  summary: string
  steps?: string
  page?: SettingsPage
  keywords: string[]
}

export type AppGuideMatch = {
  id: string
  title: string
  summary: string
  steps?: string
  page?: SettingsPage
  settingsUrl?: string
}

export type AppGuideOverviewItem = {
  title: string
  summary: string
  entryId?: string
}

export type AppGuideOverviewCategory = {
  id: string
  title: string
  items: AppGuideOverviewItem[]
}

/** 面向“这个软件有什么功能”的功能树；比逐条文档更短，先给分类再让用户追问 */
const APP_GUIDE_OVERVIEW: AppGuideOverviewCategory[] = [
  {
    id: 'chat',
    title: '对话与模型',
    items: [
      {
        title: '三种对话模式',
        summary: '快速模式适合日常，专家模式适合复杂分析，RP 模式用于角色扮演',
        entryId: 'modes',
      },
      {
        title: '会话内切换模式',
        summary: '点会话页顶部的模式徽标即可换模式，消息与上下文保留',
        entryId: 'modes',
      },
      {
        title: '深度思考',
        summary: '先推理再回答，适合数学、代码和复杂问题',
        entryId: 'thinking',
      },
      { title: '上下文压缩', summary: '自动或手动整理 RP 模式的剧情', entryId: 'context-compression' },
      { title: '智能搜索与旁路搜索', summary: '回答前上网查最新信息', entryId: 'search' },
      { title: '阅读链接', summary: '读取消息里的网页内容', entryId: 'read-link' },
      { title: '精准长度', summary: '按指定长度生成并核验写作正文', entryId: 'writing-length' },
      {
        title: '编辑回复、重新生成与分支',
        summary: '同一问题保留多个回答并切换',
        entryId: 'branch',
      },
      { title: '继续生成', summary: '回答被截断时接着写' },
      {
        title: '像素画',
        summary: '在对话里画 64×64 像素画，可直接保存',
        entryId: 'draw-image',
      },
      {
        title: '工具开关',
        summary: '集中控制快速模式下的内置工具与自动能力',
        entryId: 'chat-tools',
      },
      { title: '搜索聊天', summary: '按关键词找回历史会话', entryId: 'chat-search' },
    ],
  },
  {
    id: 'input',
    title: '输入与附件',
    items: [
      { title: '语音输入', summary: '说话转文字，最长 120 秒', entryId: 'voice-input' },
      {
        title: '图片与文件',
        summary: '图片、PDF、Word、PPT 读取',
        entryId: 'attachments',
      },
      { title: '视频输入', summary: '结合画面和人物对白回答', entryId: 'video' },
      { title: '音频附件', summary: '转写音频并结合声音特征', entryId: 'audio' },
      { title: '快捷拍照', summary: '附件菜单直接拍照', entryId: 'quick-camera' },
      {
        title: '斜杠命令',
        summary: '输入 / 调出命令，工具未启用时置灰',
        entryId: 'slash-commands',
      },
    ],
  },
  {
    id: 'voice',
    title: '语音与通话',
    items: [
      { title: '实时通话', summary: '像打电话一样连续对话', entryId: 'live-call' },
      { title: '自动朗读', summary: '回答完成后自动读出来', entryId: 'auto-read' },
      { title: '朗读音色', summary: '女声/男声可选', entryId: 'auto-read' },
    ],
  },
  {
    id: 'memory',
    title: '记忆与个性化',
    items: [
      {
        title: '全局记忆',
        summary: '仅适用于快速模式，跨会话记住长期偏好和重要信息',
        entryId: 'global-memory',
      },
      {
        title: '会话记忆',
        summary: '关闭后不写入记忆，也读不到其他会话',
        entryId: 'session-memory',
      },
      {
        title: '系统提示词',
        summary: '分模式设定语气、身份或格式',
        entryId: 'system-prompt',
      },
      { title: '昵称', summary: '让 AI 在回复里称呼你', entryId: 'nickname' },
      {
        title: '聊天背景',
        summary: '自定义背景图和动态视差',
        entryId: 'chat-background',
      },
      { title: '液态玻璃', summary: '开关按钮、设置开关、搜索框和模式切换的玻璃效果', entryId: 'liquid-glass' },
      {
        title: 'Live形象',
        summary: '为实时通话自定义四态形象图',
        entryId: 'live-avatar',
      },
      {
        title: '个人中心',
        summary: '控制头像、昵称、背景图展示',
        entryId: 'personal-center',
      },
      {
        title: '主题与语言',
        summary: '深色/浅色、中文/英文',
        entryId: 'theme-language',
      },
    ],
  },
  {
    id: 'account',
    title: '位置与账户',
    items: [
      {
        title: '位置',
        summary: '手动地区或允许 AI 获取真实位置',
        entryId: 'location',
      },
      { title: 'API Key', summary: '配置、更换或清除 Key', entryId: 'api-key' },
      {
        title: '余额查询',
        summary: '问 AI 查询当前 Key 的余额',
        entryId: 'balance',
      },
    ],
  },
  {
    id: 'data',
    title: '数据管理',
    items: [
      {
        title: '导入聊天记录',
        summary: '从文件或 URL 导入旧会话',
        entryId: 'import-export',
      },
      {
        title: '导出备份',
        summary: '把全部会话导出成文件',
        entryId: 'import-export',
      },
      {
        title: '自动备份',
        summary: '每 24 小时自动备份会话与附件，保留 3 份',
        entryId: 'auto-backup',
      },
      {
        title: '数据被清理后自动恢复',
        summary: '系统清理应用数据后，重新打开会自动补回',
        entryId: 'storage-restore',
      },
      { title: '诊断日志', summary: '导出运行日志给开发者排查', entryId: 'diagnostics' },
      { title: '删除会话', summary: '清理不需要的历史记录' },
    ],
  },
]

const ENTRIES: AppGuideEntry[] = [
  {
    id: 'overview',
    title: '功能总览',
    summary:
      '这个应用可以聊天、联网搜索、深度思考、语音输入与朗读、视频理解、实时通话，还能记住长期偏好、自动备份与恢复聊天记录、导出诊断日志。想了解某一项时，直接问具体功能名即可。',
    keywords: [
      '功能',
      '有什么功能',
      '能做什么',
      '介绍',
      '帮助',
      '怎么用',
      '使用说明',
      'feature',
      'help',
      'guide',
    ],
  },
  {
    id: 'settings-entry',
    title: '设置入口',
    summary:
      '设置里可以配置 API Key、全局记忆、导入导出、自动备份与诊断日志、语音播报、系统提示词、位置、主题与语言等。手机端在侧边栏底部，桌面端在左下角。',
    steps: '侧边栏底部「设置」',
    page: 'general',
    keywords: ['设置', '设置在哪', '设置入口', '打开设置', 'setting', 'settings'],
  },
  {
    id: 'modes',
    title: '三种对话模式',
    summary:
      '快速模式适合日常聊天和轻量任务；专家模式适合复杂分析；RP 模式用于角色扮演和长对话。会话内可以随时切换：点会话页顶部的模式徽标（桌面端在标题旁），选中即切换，消息与上下文保留，之后按新模式的思考、搜索设置继续。',
    steps: '新建对话页选择模式；已有会话点顶部的模式徽标切换',
    keywords: [
      '模式',
      '快速模式',
      '专家模式',
      'rp',
      '角色扮演',
      '切换模式',
      '换模式',
      '会话内切换',
      'mode',
    ],
  },
  {
    id: 'thinking',
    title: '深度思考',
    summary: '让 AI 先推理再回答，适合数学、代码和复杂分析；简单聊天可以关掉，回复更快。',
    steps: '输入框下方的「深度思考」开关',
    keywords: ['深度思考', '思考', '推理', '复杂问题', 'thinking', 'reasoning'],
  },
  {
    id: 'writing-length',
    title: '写作长度精准工具',
    summary:
      '快速模式用命令指定正文长度，支持字数、字符数和英文单词数。应用会核对实际长度，不达标自动重写，通过后展示正文。',
    steps:
      '快速模式先发「/写作工具 800」，再接写作要求，例如「/写作工具 800 写一篇关于秋天的短文」；英文用「/writing 800 words」。旧的「/字数 800」「/精准字数 800」仍然可用',
    keywords: [
      '精准长度',
      '写作长度',
      '精确字数',
      '字数校验',
      '写作工具',
      '字数',
      'exact length',
      'exact writing length',
      'writing length',
    ],
  },
  {
    id: 'current-time',
    title: '当前时间工具',
    summary: '快速模式可按需读取设备的当前时间和时区，精确到秒。',
    steps: '在「工具」页开启「当前时间」，然后在快速模式发送 /时间，或开启「深度思考」并询问当前时间。',
    page: 'tools',
    keywords: ['时间工具', '当前时间设置', 'current time tool', 'device time'],
  },
  {
    id: 'context-compression',
    title: '上下文压缩',
    summary:
      '仅 RP 模式自动压缩。发送前和完整回复结束时检查上下文占用，达到设定比例后调用 Flash 整理早期剧情，额外消耗 Token。聊天记录保留，下一轮可在思考链时间线上展开压缩摘要。',
    steps: '设置 → 对话设置 → 上下文压缩，拖动「自动触发压缩上下文」滑块。默认 80%，范围 10% 到 95%。也可在 RP 模式发送 /压缩上下文，直接在本轮思考链查看结果。「工具 → RP模式」和「上下文压缩」中的「压缩上下文工具」开关同步，仅控制手动命令。',
    page: 'contextCompression',
    keywords: ['压缩上下文', '上下文压缩', '自动压缩', '剧情摘要', '上下文占用', 'context compression'],
  },
  {
    id: 'search',
    title: '智能搜索与旁路搜索',
    summary:
      '快速模式使用智能搜索。专家模式和 RP 模式使用旁路搜索，按需先查网页，再把结果随提问发送。RP 的 Flash 和 Pro 都支持长文本，切换模型会保留搜索开关。',
    steps: '点击输入框下方的「智能搜索」或「旁路搜索」。若 RP 模式下没有搜索按钮，请在「设置 → 工具 → RP模式」开启「旁路搜索」。',
    page: 'tools',
    keywords: ['智能搜索', '旁路搜索', 'bypass search', '联网', '搜索', '最新', '新闻', '查资料', 'search', 'web'],
  },
  {
    id: 'read-link',
    title: '阅读链接',
    summary: '快速模式和专家模式都可以读取网页链接，阅读链接独立于智能搜索开关。',
    steps: '发送网页链接，并说明要阅读、总结或提取的内容',
    keywords: ['链接', '阅读链接', '网页', 'url', 'link'],
  },
  {
    id: 'draw-image',
    title: '像素画',
    summary:
      '快速模式下在设备上绘制 64×64 像素画。成品显示在对话里，支持放大和保存到下载目录。',
    steps: '发送「/像素画 一只橘猫」。英文示例「/pixel-art an orange cat」',
    keywords: ['像素画', '本地画图', '本地绘图', 'pixel art', 'pixel-art', 'pixelart'],
  },
  {
    id: 'chat-tools',
    title: '工具设置',
    summary:
      '快速模式可在「对话设置 → 工具」中独立开关阅读链接、当前时间、真实位置、账户余额查询、应用功能文档、像素画、云端生图和写作精准长度。RP模式栏的「旁路搜索」同时控制 Flash 和 Pro，关闭后保留各会话的搜索选择。全局模式栏可开关「渲染界面美化（HTML）」（所有模式生效，用于直接渲染未被 Markdown 代码块包裹的原始 HTML）。',
    steps: '设置 → 对话设置 → 工具（桌面端为通用设置 → 工具）',
    page: 'tools',
    keywords: [
      '工具',
      '工具设置',
      '工具开关',
      '快速模式工具',
      '全局模式',
      '渲染界面美化',
      'HTML',
      '关闭工具',
      '开启工具',
      '阅读链接',
      '余额查询',
      '功能文档',
      '位置工具',
      '真实位置',
      '像素画',
      '云端生图',
      '精准长度',
      'tools',
    ],
  },
  {
    id: 'slash-commands',
    title: '斜杠命令',
    summary:
      '输入「/」查看命令列表。带删除线和模式提示的命令需要切换模式后使用。未启用的工具会置灰，可在「对话设置 → 工具」中开启。',
    steps: '在 RP 模式点 /压缩上下文 立即整理剧情。在快速模式点 /时间 或 /余额 直接发送。选择 /应用功能文档 后输入问题，例如「/应用功能文档 如何设置聊天背景」。也可选择 /像素画、/生成图片 或 /写作工具 后补充要求。',
    keywords: ['斜杠命令', '斜杠', '命令', '命令列表', '快捷命令', '快捷指令', 'slash', 'command'],
  },
  {
    id: 'voice-input',
    title: '语音输入',
    summary: '按住麦克风说话，转成文字后发送，最长 120 秒。',
    steps: '输入框右侧麦克风按钮',
    keywords: ['语音输入', '语音', '麦克风', '说话', '转文字', 'voice', 'mic'],
  },
  {
    id: 'live-call',
    title: '实时通话',
    summary:
      '像打电话一样和 AI 连续对话，适合边走边聊、练习口语或不想打字时使用；需要快速模式和麦克风权限。',
    steps: '输入框右侧「+」菜单 → 通话（快速模式）',
    keywords: ['通话', '打电话', '实时通话', '语音通话', 'live', 'call'],
  },
  {
    id: 'auto-read',
    title: '自动朗读',
    summary:
      '回答完成后自动把回复读出来，也可以手动点朗读；需要先在设置里选择女声或男声。',
    steps: '设置 → 对话设置 → 语音播报',
    page: 'voiceBroadcast',
    keywords: [
      '朗读',
      '自动朗读',
      '语音播报',
      '语音',
      '听回答',
      '女声',
      '男声',
      'tts',
      'read aloud',
    ],
  },
  {
    id: 'video',
    title: '视频输入',
    summary:
      '发送视频让 AI 结合画面回答；开启对白转写后，还能结合视频里人物说的话。仅快速模式可用。',
    steps: '设置 → 对话设置 → 上传视频（开启后仅快速模式可用）',
    page: 'videoUpload',
    keywords: ['视频', '上传视频', '视频理解', '对白', '转写', 'video'],
  },
  {
    id: 'quick-camera',
    title: '快捷拍照',
    summary: '在附件菜单里直接打开相机拍照发送。',
    steps: '设置 → 对话设置 → 上传视频 → 快捷拍照',
    page: 'videoUpload',
    keywords: ['拍照', '相机', '快捷拍照', 'camera'],
  },
  {
    id: 'location',
    title: '位置',
    summary: '可以手动设置所在地区。在快速模式开启深度思考后，AI 可在需要时请求设备的真实位置。',
    steps: '设置 → 应用设置 → 位置 → 允许 AI 主动请求真实位置，并授予系统定位权限。',
    page: 'location',
    keywords: ['位置', '定位', '地区', '天气', '附近', '设置位置', 'location'],
  },
  {
    id: 'global-memory',
    title: '全局记忆',
    summary:
      '在快速模式使用 DeepSeek Flash 时，可以跨会话参考长期偏好和重要信息。导入的会话不会自动归纳，可在设置里查看、重新生成或删除记忆。',
    steps: '设置 → 全局记忆（移动端）或数据管理 → 全局记忆（桌面端）',
    page: 'globalMemory',
    keywords: [
      '全局记忆',
      '记忆',
      '记住',
      '偏好',
      '快速模式',
      '历史会话',
      '关闭记忆',
      '不参与记忆',
      'memory',
    ],
  },
  {
    id: 'session-memory',
    title: '会话记忆',
    summary:
      '开启全局记忆后，可在快速模式的会话页用记忆图标控制参与状态。关闭后该会话暂停读写全局记忆，已生成的记忆会保留。',
    steps: '快速模式对话页顶部的记忆图标',
    keywords: [
      '会话记忆',
      '此会话记忆',
      '记忆图标',
      '这次对话',
      '关闭记忆',
      '暂停记忆',
      '不参与记忆',
      '记住这个会话',
    ],
  },
  {
    id: 'system-prompt',
    title: '系统提示词',
    summary: '给快速、专家、RP 模式分别设定长期生效的回复要求，比如固定语气、身份或输出格式。',
    steps: '设置 → 对话设置 → 系统提示词',
    page: 'systemPrompt',
    keywords: ['提示词', '系统提示词', '人设', '语气', '自定义', 'prompt'],
  },
  {
    id: 'liquid-glass',
    title: '液态玻璃',
    summary: '控制返回按钮、搜索框、模式切换、深度思考、搜索按钮、会话多选框和设置开关的玻璃效果。默认开启。',
    steps: '设置 → 个性化 → 液态玻璃',
    page: 'liquidGlass',
    keywords: ['液态玻璃', '玻璃效果', '液态', 'liquid glass'],
  },
  {
    id: 'chat-background',
    title: '聊天背景',
    summary: '给聊天页面换一张背景图，可以从相册选择，也可以开启轻微的动态视差。',
    steps: '设置 → 个性化 → 应用背景 → 聊天背景',
    page: 'chatBackground',
    keywords: ['聊天背景', '背景', '壁纸', '换背景', '视差', 'background'],
  },
  {
    id: 'font-scale',
    title: '字体缩放',
    summary: '在预览区实时查看效果，并通过滑块调节或开启跟随系统字体大小，界面布局也会按比例联动缩放。',
    steps: '设置 → 个性化 → 字体缩放',
    page: 'fontScale',
    keywords: ['字体缩放', '字体大小', '字号', '缩放', '跟随系统', '界面缩放', 'font size', 'font scale'],
  },
  {
    id: 'live-avatar',
    title: 'Live形象',
    summary:
      '为实时通话自定义形象，每组可从相册选择待机、聆听、说话、思考 4 张状态图片，通话时平滑渐变切换。',
    steps: '设置 → 个性化 → Live形象',
    page: 'liveAvatar',
    keywords: ['live形象', '通话形象', '形象', '立绘', '头像', '实时通话', 'live avatar', 'avatar'],
  },
  {
    id: 'thinking-chain',
    title: '思考链',
    summary:
      '「自动收起思考链」可在生成时显示小区域实时预览，开始输出正文、生成结束或打开历史会话时自动折叠。「结构化思考」默认关闭，仅在快速和专家模式的纯文本对话中配合深度思考使用（不影响 RP 模式），引导模型用编号和小标题分点思考，可能增加 Token 用量和等待时间。',
    steps: '设置 → 个性化 → 思考链',
    page: 'thinkingChain',
    keywords: ['思考链', '自动收起思考链', '自动收起', '折叠思考', '结构化思考', '分点', 'thinking chain', 'auto collapse', 'structured thinking'],
  },
  {
    id: 'personal-center',
    title: '个人中心',
    summary:
      '控制设置页顶部是否显示背景图、头像和昵称，以及侧边栏的账号入口；默认关闭，需要手动开启。开启时默认支持「背景头像编辑按钮自动隐藏」，可在同页开关。',
    steps: '设置 → 个性化 → 个人中心',
    page: 'personalCenter',
    keywords: [
      '个人中心',
      '头像',
      '昵称',
      '背景图',
      '账号',
      '背景头像编辑按钮自动隐藏',
      '自动隐藏',
      'profile',
    ],
  },
  {
    id: 'nickname',
    title: '昵称',
    summary: '设置昵称后，AI 可以在合适的时候这样称呼你；也可以选择不使用昵称。',
    steps: '设置 → 个性化 → 设置昵称',
    page: 'nickname',
    keywords: ['昵称', '称呼', '名字', 'nickname'],
  },
  {
    id: 'import-export',
    title: '导入与导出',
    summary:
      '把旧聊天记录导入进来，或把全部会话导出成文件备份；换机、重装或数据丢失后，在数据管理选择「导入全量快照」即可恢复。',
    steps: '设置 → 数据管理 → 导入会话 / 导出信息',
    page: 'data',
    keywords: [
      '导入',
      '导出',
      '备份',
      '换机',
      '聊天记录',
      '全量快照',
      '恢复',
      'import',
      'export',
      'backup',
    ],
  },
  {
    id: 'auto-backup',
    title: '自动备份',
    summary:
      '数据有变更时，每 24 小时在应用空闲时把会话和附件打包备份到手机的 Download/Abyss/Backups，保留最近 3 份；不想等自动备份，也可以在设置里点「立即备份」。',
    steps: '设置 → 数据管理 → 自动备份（开关与「立即备份」）',
    page: 'autoBackup',
    keywords: [
      '自动备份',
      '备份',
      '立即备份',
      '手动备份',
      '快照',
      '本地备份',
      '导出备份',
      'backup',
    ],
  },
  {
    id: 'storage-restore',
    title: '数据被清理后自动恢复',
    summary:
      '会话、设置和本地图片视频在设备上另存了一份副本：如果系统清理了应用数据或浏览器存储，重新打开应用会自动补回来。检测到会话和设置丢失时，还会提示从最近的本地备份恢复。',
    steps: '一般无需操作，重新打开应用即可；出现提示时点「从备份恢复」',
    page: 'data',
    keywords: [
      '数据丢了',
      '会话不见了',
      '清缓存',
      '清理数据',
      '自动恢复',
      '恢复数据',
      '数据恢复',
      '聊天记录没了',
      'restore',
      'recover',
    ],
  },
  {
    id: 'diagnostics',
    title: '诊断日志',
    summary:
      '应用只在本机记录启动、渲染错误、网络错误等运行事件，不含对话内容、请求数据或账号信息；遇到问题时可以把日志导出来交给开发者排查。',
    steps: '设置 → 数据管理 → 调试 → 导出日志',
    page: 'data',
    keywords: ['诊断日志', '日志', '导出日志', '调试', '排查', '报错', 'log', 'diagnostics'],
  },
  {
    id: 'api-key',
    title: 'API Key',
    summary: '填好 DeepSeek API Key 才能开始对话；Key 只保存在本机，可以随时更换或清除。',
    steps: '设置 → API Key → 文本模型API Key',
    page: 'apiKey',
    keywords: ['api key', 'key', '密钥', '配置', '充值', '余额不足', 'apikey'],
  },
  {
    id: 'image-generation',
    title: '图片生成模型',
    summary: '快速模式配置生图服务后，可直接描述想画的图，或附图说明要改哪里。SVG 源码由文本模型生成，普通对话无需配置生图服务。',
    steps: '设置 → API Key → 图片生成模型。用「/生成图片 型号 描述」指定本轮型号',
    page: 'imageModels',
    keywords: ['图片生成', '生成图片', '图生图', '文生图', '出图', '火山方舟', '千问', 'OpenAI', 'Agnes', 'image generation'],
  },
  {
    id: 'balance',
    title: '余额查询',
    summary: '快速模式和专家模式都能直查当前 API Key 的账户余额，需先配置 API Key。',
    steps: '快速模式发送 /余额，或在对话框单独发送「查询 API 余额」',
    keywords: ['余额', '额度', '欠费', '还能用多久', '充值', 'balance', 'credit'],
  },
  {
    id: 'branch',
    title: '编辑回复、重新生成与分支',
    summary:
      '同一问题可以重新生成多个回答，也可以编辑提问后重发。点回答下方的铅笔可直接编辑 AI 回复，保存为新版本，不调用模型。之后对话只使用改后的正文，不带原回复的思考和工具记录。切回原版本可查看原回复及后续对话。',
    steps: '回答下方的编辑回复、重新生成按钮和版本箭头',
    keywords: ['重新生成', '分支', '版本', '切换回答', '编辑消息', '编辑回复', '修改回答', 'regenerate', 'branch'],
  },
  {
    id: 'chat-search',
    title: '搜索聊天',
    summary: '按关键词搜索所有会话的标题和内容，快速找回以前聊过的东西。',
    steps: '侧边栏搜索框',
    keywords: ['搜索聊天', '搜索会话', '找聊天', '关键词', 'search chats'],
  },
  {
    id: 'theme-language',
    title: '主题与语言',
    summary: '切换浅色、深色或跟随系统，以及中文或英文界面。',
    steps: '设置 → 应用设置 → 主题 / 语言',
    page: 'general',
    keywords: ['主题', '深色', '浅色', '夜间', '语言', '英文', '中文', 'theme', 'language'],
  },
  {
    id: 'attachments',
    title: '文件与图片',
    summary:
      '可以发送图片、PDF、Word、PPT 等附件，让 AI 读取内容并回答；文件较大时会先压缩或提取文字。',
    steps: '输入框右侧「+」按钮',
    keywords: ['文件', '图片', '附件', 'pdf', 'word', 'ppt', 'ocr', '识别'],
  },
  {
    id: 'audio',
    title: '音频附件',
    summary: '发送音频文件后，AI 可以结合转写文字和声音特征来回答；仅快速模式可用，单个文件不超过 32 MB、120 秒。',
    steps: '输入框右侧「+」按钮 → 选择音频',
    keywords: ['音频', '录音文件', '频谱', 'audio'],
  },
]

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[\s,，。.!！?？、;；:："'“”‘’()（）【】<>《》|·~`@#$%^&*+=_\\/-]+/g, '')

const bigrams = (text: string) => {
  const chars = Array.from(text)
  const result = new Set<string>()
  for (let index = 0; index < chars.length - 1; index += 1) {
    result.add(`${chars[index]}${chars[index + 1]}`)
  }
  return result
}

const scoreEntry = (entry: AppGuideEntry, query: string, queryBigrams: Set<string>) => {
  const title = normalize(entry.title)
  const summary = normalize(entry.summary)
  const keywords = entry.keywords.map(normalize).filter(Boolean)
  let score = 0
  if (title && (query.includes(title) || title.includes(query))) {
    score += 120
  }
  for (const keyword of keywords) {
    if (query === keyword) {
      score += 100
    } else if (query.includes(keyword)) {
      score += 40 + Math.min(keyword.length * 5, 40)
    } else if (keyword.includes(query) && query.length >= 2) {
      score += 30
    }
  }
  const haystack = `${title}${keywords.join('')}${summary}`
  let hits = 0
  for (const bigram of queryBigrams) {
    if (haystack.includes(bigram)) {
      hits += 1
    }
  }
  score += Math.min(hits * 4, 40)
  return score
}

/** 返回与问题最相关的功能文档；阈值过滤掉“天气”这类只擦到关键词的普通提问。 */
export const searchAppGuide = (rawQuery: string, limit = 4): AppGuideEntry[] => {
  const query = normalize(rawQuery)
  if (!query) {
    return []
  }
  const queryBigrams = bigrams(query)
  return ENTRIES.map((entry) => ({ entry, score: scoreEntry(entry, query, queryBigrams) }))
    .filter(
      ({ entry, score }) =>
        score >= 50 && (entry.id !== 'overview' || isAppGuideOverviewQuery(rawQuery))
    )
    .sort((a, b) => b.score - a.score || a.entry.title.length - b.entry.title.length)
    .slice(0, limit)
    .map(({ entry }) => entry)
}

export const toAppGuideMatch = (entry: AppGuideEntry): AppGuideMatch => ({
  id: entry.id,
  title: entry.title,
  summary: entry.summary,
  ...(entry.steps ? { steps: entry.steps } : {}),
  ...(entry.page ? { page: entry.page, settingsUrl: settingsPageUrl(entry.page) } : {}),
})

const OVERVIEW_PATTERN =
  /有什么功能|功能总览|功能列表|功能树|全部功能|所有功能|能做什么|会做什么|支持哪些|支持什么|功能介绍|介绍一下|有什么用处|whatcan|features|overview|capabilities/
const APP_REFERENCE_PATTERN =
  /(?:本|这个|这款|你们的)(?:应用|软件|客户端|app)|\b(?:api\s*demo|this\s+(?:app|application))\b/i
const DIRECT_OVERVIEW_PATTERN =
  /^(?:请问|请)?(?:你(?:们)?|你的)?(?:有(?:哪些|什么)功能|支持(?:哪些|什么)(?:功能)?|能做什么|会做什么|功能(?:总览|列表|树|介绍)?|全部功能|所有功能|帮助|介绍|使用说明)(?:呢|吗|呀|啊)?$|^(?:features|overview|capabilities|help|whatareyour(?:features|capabilities)|whatcanyoudo)$/

/** 泛问“有什么功能”时返回功能树，而不是命中某一条具体文档 */
export const isAppGuideOverviewQuery = (query: string) => {
  const normalized = normalize(query)
  if (!normalized) {
    return false
  }
  if (
    !(
      DIRECT_OVERVIEW_PATTERN.test(normalized) ||
      (APP_REFERENCE_PATTERN.test(query) && OVERVIEW_PATTERN.test(normalized))
    )
  ) {
    return false
  }
  // 提问里已经点名了具体功能时按具体文档处理，例如“全局记忆有什么功能”
  return !ENTRIES.some(
    (entry) => entry.id !== 'overview' && normalized.includes(normalize(entry.title))
  )
}

export type AppGuideOverview = {
  title: string
  categories: { title: string; items: AppGuideOverviewItem[] }[]
}

export const toAppGuideOverview = (): AppGuideOverview => ({
  title: '功能总览',
  categories: APP_GUIDE_OVERVIEW.map(({ title, items }) => ({ title, items })),
})

export const formatGuideAnswer = ({
  overview,
  matches,
}: { overview?: AppGuideOverview; matches: AppGuideMatch[] }) => {
  if (overview) {
    return overview.categories.map(({ title, items }) =>
      [`**${title}**`, ...items.map((item) => `- ${item.title}　${item.summary}`)].join('\n')
    ).join('\n\n')
  }
  return matches.map(({ title, summary, steps, settingsUrl }) =>
    [`**${title}**`, summary, steps, settingsUrl && `[打开设置](${settingsUrl})`]
      .filter(Boolean).join('\n\n')
  ).join('\n\n')
}

export const buildAppGuideOverviewContext = () =>
  [
    '### 功能总览',
    '这个应用的功能分为以下几类：',
    ...APP_GUIDE_OVERVIEW.flatMap((category, index) => [
      `${index + 1}. ${category.title}`,
      ...category.items.map((item) => `   - ${item.title}：${item.summary}`),
    ]),
    '回答时先按分类概括，不要把所有子项逐条念完；用户追问某一项时再展开用途和设置入口。',
  ].join('\n')

/** 只有明确的“怎么用/在哪设置”类提问才自动注入，避免天气、闲聊等误触 */
const FEATURE_QUESTION_PATTERN =
  /怎么(?!样)|如何|怎样|在哪|哪里|设置|功能|开关|有什么用|支持|能不能|可不可以|介绍|帮助|打开|开启|关闭|暂停|切换|howto|where|setting|feature|support|turnon|turnoff|enable|disable/
const APP_FEATURE_PATTERN =
  /全局记忆|会话记忆|(?:开启|关闭|暂停).{0,8}记忆|智能搜索|旁路搜索|压缩上下文|上下文压缩|深度思考|语音播报|实时通话|聊天背景|液态玻璃|系统提示词|(?:快速|专家|rp)模式|导[入出](?:会话|聊天记录)|阅读链接|像素画|余额查询|自动备份|诊断日志|导出日志|斜杠命令|切换模式|写作工具|数据恢复|数据丢了|会话不见了|聊天记录没了|globalmemory|chatmemory|memorysettings|smartsearch|bypasssearch|deepthinking|chatbackground|systemprompt|expertmode|rpmode/

/** 本地注入用：把命中的文档拼成可直接放进 system 提示词的摘录。 */
export const buildAppGuideContext = (query: string, limit = 3): string => {
  if (isAppGuideOverviewQuery(query)) {
    return buildAppGuideOverviewContext()
  }
  const normalizedQuery = normalize(query)
  if (!normalizedQuery) {
    return ''
  }
  const appFeature =
    APP_REFERENCE_PATTERN.test(query) ||
    APP_FEATURE_PATTERN.test(normalizedQuery) ||
    ENTRIES.some((entry) => {
      const title = normalize(entry.title)
      return title.length >= 4 && entry.id !== 'overview' && normalizedQuery.includes(title)
    })
  const setting = /^(?:(?:怎么|如何|在哪)(?:打开|进入|找)?)?设置(?:入口|在哪(?:里)?)?$/.test(
    normalizedQuery
  )
  const exactTitle = ENTRIES.some((entry) => normalize(entry.title) === normalizedQuery)
  if (!setting && !exactTitle && !(appFeature && FEATURE_QUESTION_PATTERN.test(normalizedQuery))) {
    return ''
  }
  return searchAppGuide(query, limit)
    .map((entry) =>
      [
        `### ${entry.title}`,
        `用途：${entry.summary}`,
        entry.steps ? `入口：${entry.steps}` : '',
        entry.page ? `设置链接：[打开设置](${settingsPageUrl(entry.page)})` : '',
      ]
        .filter(Boolean)
        .join('\n')
    )
    .join('\n\n')
}
