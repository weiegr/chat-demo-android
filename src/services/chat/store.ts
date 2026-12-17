import { beginBilling, checkpointBilling, inheritBilling, takeMediaCharges } from '../billing/capture.js'
import type { BillEntry } from '../billing/model.js'
import { create } from 'zustand'
import { isLowRamDevice } from '../../app/perfTier.js'
import { confirmDocuments } from '../../components/chatInput/DocumentApproval.js'
import { showToast } from '../../components/base/toastState.js'
import { translate } from '../../i18n/index.js'
import { getAbortReason, throwIfAborted, waitForAbortable, withAbortDeadline } from '../../utils/abort.js'
import { getAttachmentImagePreview } from '../../utils/attachmentImagePreview.js'
import { formatDate } from '../../utils/format.js'
import { createId } from '../../utils/id.js'
import {
  buildAppGuideContext,
  formatGuideAnswer,
  isAppGuideOverviewQuery,
  searchAppGuide,
  toAppGuideMatch,
  toAppGuideOverview,
} from '../appGuide.js'
import { parseUtilityCommand, utilityCommandError } from './utilityCommands.js'
import { withGenerationService } from './generationService.js'
import { fetchAccountBalance, formatBalanceSummary, isBalanceQuery } from '../api/balance.js'
import { ApiError, streamMessage } from '../api/client.js'
import { canStructureThinking } from '../api/structuredThinking.js'
import { parseImageCommand, requestsCloudImage } from '../image/planGeneration.js'
import { imageTurnAttachments, runImageTurn } from '../image/turn.js'
import type { ReportImageProgress } from '../image/trace.js'
import {
  MAX_PALETTE,
  paintPixelArt,
  parsePalette,
  PixelInstructionError,
  PIXEL_HEIGHT,
  PIXEL_WIDTH,
} from '../image/pixelPaint.js'
import { toPngDataUrl } from '../image/pixelRender.js'
import {
  DRAW_IMAGE_PROMPT,
  DRAW_IMAGE_REPAIR_PROMPT,
  parsePixelArtCommand,
} from '../image/pixelPrompt.js'
import { documentPlan, replaceDocuments } from './documentLimit.js'
import { isOcrSupportedAttachment, recognizeFileText } from '../api/ocr.js'
import {
  fetchWebPage,
  getRequestedPageUrls,
  planSearchQuery,
  requestsWebSearch,
  searchWeb,
  truncateSearchQuery,
  type SearchApiResult,
} from '../api/search.js'
import type {
  ChatModel,
  ClientToolDefinition,
  CreateMessageRequest,
  FileBlockParam,
  InlineImageBlockParam,
  MessageParam,
  WebFetchToolResultBlock,
} from '../api/types.js'
import {
  classifyStatus,
  extractFileIds,
  extractMessageContentRef,
  getFileErrorCode,
  isRetryableApiError,
} from '../api/errors.js'
import {
  cancelBackgroundUploads,
  cancelUpload,
  checkImageFileIds,
  claimUploadCharge,
  clearUploadTasks,
  describeUploadError,
  getPendingUpload,
  isImageUploadCoolingDown,
  MAX_CONCURRENT_UPLOADS,
  requireImageReencode,
  uploadAttachment,
  useUploads,
} from '../attachments.js'
import { canAttachAudio } from '../audio/format.js'
import { getAudioSpectrogramIds } from '../audio/metadata.js'
import { useMockAccount } from '../account.js'
import { GeolocationError, getCurrentPosition } from '../geolocation.js'
import { DISPLAY_ONLY_MATH_PROMPT, omitDisplayOnlyMath } from '../markdown/displayOnlyMath.js'
import {
  canTranscribeVideo,
  canUploadVideo,
  getModeSystemPrompt,
  resolveModeModel,
  usesBypassSearch,
  useSettings,
  type ChatMode,
  type Locale,
} from '../settings.js'
import {
  appendBranch,
  forkAtReply,
  getVisibleMessages,
  nextForkName,
  normalizeSession,
  selectVersion,
} from './branches.js'
import * as db from './db.js'
import { diagnosticReason, recordDiagnostic, sessionTag } from '../diagnostics.js'
import { listLocalBackups } from './localBackups.js'
import {
  clearAllDrafts,
  clearDraft,
  clearSentDraft,
  getDraft,
  getEditDraftKey,
  prepareDraftMessage,
  type DraftVideoTranscript,
} from './drafts.js'
import { clearInlineFileCache, isTextAttachment, loadInlineTexts } from './inlineFiles.js'
import {
  clearRecentImages,
  loadInlineImages,
  retainInlineImage,
  type InlineImage,
} from './inlineImages.js'
import { createLatestReminder } from './latestReminder.js'
import { describeMedia, getMediaToDescribe } from './mediaDescriptions.js'
import {
  captureMemoryRequest,
  noteMemoryActivity,
  noteMemoryMode,
  prependGlobalMemory,
} from './globalMemory.js'
import {
  isFastMemoryMessage,
  isMemoryReply,
  isMemorySession,
  type MemoryProfile,
  type MemorySource,
  type MemoryTurn,
} from './memoryModel.js'
import { hasMemorySources, loadMemoryProfile, loadSessionMemory } from './memoryStorage.js'
import {
  createMemoryToolTurn,
  executeMemoryTool,
  hideMemoryToolResults,
  isMemoryTool,
  memoryToolCombination,
  memoryTools,
  presentMemoryTools,
  recallWithFallback,
  requiresMemoryToolFallback,
  validateMemoryToolHits,
  waitForMemoryStorage,
} from './memoryTools.js'
import { autoStartReadAloud } from '../speech/readAloud.js'
import {
  applyEvent,
  canContinueReply,
  canEditReply,
  getContextRounds,
  getReplyText,
  settleReply,
  toRequestMessages,
} from './reply.js'
import { getRpContextOverflow, prepareRpTurn, type RpTurn } from './rpCompaction.js'
import { actualRpInput, buildRpPrompt, buildRpSystem, getRpHistoryForFiles } from './rpContext.js'
import {
  CLIENT_FETCH_ID_PREFIX,
  IMAGE_GENERATION_TOOL,
  toSessionSummary,
  type AssistantMessage,
  type ClientToolResultBlock,
  type ClientToolUseBlock,
  type FileAttachment,
  type MemoryToolStepBlock,
  type Message,
  type ReplyBlock,
  type Session,
  type SessionModeSettings,
  type SessionSummary,
  type UserMessage,
} from './types.js'
import { buildReplyView } from './view.js'
import { buildWritingLengthPrompt, hasWritingLengthCommand, resolveWritingLength } from './writingLength.js'
import { verifyWritingLength } from './writingLengthRepair.js'

/** 保留最近打开的详情；当前会话、生成中及尚未成功保存的会话不淘汰。 */
const getSessionCacheLimit = () => (isLowRamDevice() ? 5 : 12)
/**
 * 请求安全检查级别：RP 模式省略安全参数（保持长上下文纯净）；
 * 其余模式统一使用 low —— high 会拦截定位等正常提问，且定位工具要求 low。
 */
const safetyCheck = (isRpMode: boolean): CreateMessageRequest['safety_check'] =>
  isRpMode ? undefined : { level: 'low' }
/** RP 模式省略服务端 title 时的本地兜底标题字数上限 */
const LOCAL_TITLE_MAX_CHARS = 24
/** 服务端判定 file_id 失效后，重新补传并重发的最多次数（不含首次请求） */
const FILE_RETRY_LIMIT = 2
/** 退避基数，第 n 次补传重试等待 2^n 倍。 */
const FILE_RETRY_BASE_DELAY = 1000
/** 单次提问内客户端工具（如真实定位）连续调用次数上限 */
const MAX_TOOL_ROUNDS = 5
const MAX_LINK_READS = 3

const LINK_PATTERN = /https?:\/\//i

/** DeepSeek Live 通话模式内置附加提示词 */
const FAST_LIVE_PROMPT = [
  '你正在 DeepSeek Live 通话模式中，由 DeepSeek Flash 模型提供回答。',
  '像当面聊天一样，用自然口语和简短连贯的句子直接回答。少用书面语、列表、分点、括号注释和复杂长句。',
  '复杂话题先讲当前最关键的一小段，把后续逻辑拆成几轮对话，给用户留出插话和追问的空间。',
  '用户打断或改问时，跟随最新发言。需要核实信息或实际位置时，按可用工具和授权使用搜索或定位。',
].join('\n')

/** 视频抽帧拼图与对白转写的内置说明提示词 */
const FAST_VIDEO_PROMPT = [
  '「视频画面」后的每张图按左上、右上、左下、右下排列四幅画面。每格对应独立时刻，以单格画面判断该时刻的物体数量和位置。',
  '「视频对白」是视频中人物说的话。结合画面和对白，用自然的语言直接回答用户的问题。需要引用时，直接说视频里的人讲了什么。',
  '回答聚焦视频内容。只有用户问到处理方式时，才说明提供了哪些画面和对白。证据不足时，只指出影响回答的具体细节。',
].join('\n')

/** 联网搜索工具（deepseek_web_search）内置提示词说明 */
const SEARCH_TOOL_PROMPT = [
  '本轮已启用联网能力：你可以调用 deepseek_web_search 搜索网页。是否调用由你根据问题需要判断，不需要用户先提出「搜索」的要求。',
  '当问题涉及最新信息、具体事实、人物、地点、地标、机构、产品、作品、影视游戏、动植物、事件新闻或操作步骤时，先搜索核实再回答；寒暄、闲聊、纯创作或你已确定的常识问题不必搜索。',
  '你具备上述能力，请不要表示自己无法联网或没有搜索工具。',
].join('\n')

/** 链接阅读工具（deepseek_read_url）内置提示词说明 */
const READ_LINK_TOOL_PROMPT =
  '本轮消息包含网页链接，你可以调用 deepseek_read_url 阅读用户消息中的链接内容以辅助回答。'

/** 快速/专家模式下开启「昵称用于回复」时，将非空昵称拼接到基础提示词 */
const buildNicknamePrompt = (nickname: string, enabled: boolean): string => {
  if (!enabled) {
    return ''
  }
  const normalized = nickname.replace(/[\r\n]+/g, ' ').trim()
  if (!normalized) {
    return ''
  }
  return `用户的昵称是「${normalized}」。在合适的对话情境下可以使用该昵称自然地称呼用户，但无需每轮回复都刻意提及。`
}

const LOCATION_TOOL: ClientToolDefinition = {
  name: 'get_location',
  description:
    "Get the user's real-time physical geographic location (latitude, longitude, and resolved address when available). Call this tool only when the user's request depends on their actual current location (such as local weather, nearby places, current city, or directions).",
  input_schema: {
    type: 'object',
    properties: {
      reason: {
        type: 'string',
        description: 'Brief reason why the current physical location is needed',
      },
    },
  },
}

const CURRENT_TIME_TOOL: ClientToolDefinition = {
  name: 'get_current_time',
  description:
    'Read the device clock for the current local date, time (including seconds), time zone, and UTC offset. Call when the user needs the current clock time or a calculation based on it. Use a fresh result for each request.',
  input_schema: { type: 'object', properties: {} },
}

const BALANCE_TOOL: ClientToolDefinition = {
  name: 'get_balance',
  description:
    'Get the current DeepSeek API account balance for the API key in use. The result contains is_available, total balance, remaining grant and remaining paid balance by currency. Use it for questions about the current balance or whether the account has available credit.',
  input_schema: {
    type: 'object',
    properties: {},
  },
}

const APP_GUIDE_TOOL: ClientToolDefinition = {
  name: 'get_app_guide',
  description:
    "Look up this app's user-facing feature guide when the user asks what a feature does, how to use it, or where its setting is. Returns matching entries with a short purpose description, the in-app path, and a settings link. Always call this tool for questions about this app's features or settings instead of answering from memory.",
  input_schema: {
    type: 'object',
    properties: {
      topic: {
        type: 'string',
        description: "The feature or setting the user is asking about, using the user's own words.",
      },
    },
    required: ['topic'],
  },
}

const DRAW_IMAGE_TOOL: ClientToolDefinition = {
  name: 'draw_image',
  description:
    'Draw a 64x64 pixel-art PNG on the device. Call it twice for one picture: first stage="blockout" with a palette and block shapes, then stage="refine" with delta instructions that fix outline, proportions and depth. "ops" is a compact text instruction set, one instruction per line; the system prompt documents the grammar. Returns a render report (size, colors, subject coverage, bbox), not the pixels.',
  input_schema: {
    type: 'object',
    properties: {
      stage: {
        type: 'string',
        description:
          'Pass "blockout" for the first pass (palette + coarse shapes) or "refine" for the second pass (delta instructions only).',
      },
      title: {
        type: 'string',
        description: "Short title of the picture, shown as the caption. Use the user's language.",
      },
      palette: {
        type: 'string',
        description:
          'Comma-separated #rrggbb colors, 4-12 entries, ordered dark to light. Required for blockout, usually omitted for refine.',
      },
      ops: {
        type: 'string',
        description: 'Drawing instructions, one per line, for example "rect 0 40 64 24 c1".',
      },
      note: {
        type: 'string',
        description: 'Optional one-line note about what this pass changed.',
      },
    },
    required: ['stage', 'ops'],
  },
}

/** 余额工具可用时的提示词；金额只来自工具结果，避免模型猜测。 */
const BALANCE_TOOL_PROMPT =
  '本轮可用 get_balance 查询当前 API Key 的余额。用户问余额时以当次数据为准；累计充值金额和充值记录请在开放平台查看。'

/** 未声明余额工具时收紧回答，避免模型编造余额或给出错误的开启路径。 */
const BALANCE_TOOL_UNAVAILABLE_PROMPT =
  '用户要查询当前 API 余额时，提示单独发送「查询 API 余额」。累计充值金额和充值记录请在开放平台查看。余额金额以实际查询为准。'

/** 功能文档工具可用时的提示词；只讲用途和入口，不讲实现细节。 */
const APP_GUIDE_TOOL_PROMPT =
  '本轮可以调用 get_app_guide 查阅应用功能文档。用户询问软件功能、某个设置在哪、怎么使用时，先调用工具，再按返回的说明回答；只讲用途和入口，不讲实现细节。返回带 settings_url 时，用 Markdown 链接给出，链接文字用「打开设置」，地址必须原样使用 settings_url，不要自己拼页面名。'

/** 未声明工具时把命中的文档直接注入 system，保证默认设置下也能准确回答。 */
const APP_GUIDE_CONTEXT_PROMPT =
  '以下是本轮问题相关的应用功能资料（可能是功能总览或具体条目）。回答功能或设置位置问题时按资料说明，只讲用途和入口，不讲实现细节；有设置链接时用 Markdown 链接给出，不要编造资料里没有的功能。'

/**
 * 思考链语言约束：模型偶尔会用英文推理。
 * 不硬编码中文，因为用户可能用英文提问；要求跟随用户最新消息的语言。
 */
const LANGUAGE_PROMPT = [
  '思考过程和最终回答都使用与用户最新一条消息相同的语言。',
  '用户用中文提问时，即使消息里夹着英文单词、代码、链接或专有名词，也要用中文思考和回答，不要整段切换成英文。',
  '用户用其他语言提问时跟随该语言，不要因为系统提示或工具说明是中文就改用中文。',
].join('\n')

/**
 * 组装本轮请求的 system 提示词：
 * - RP 模式使用角色设定里的时间；
 * - 快速/专家模式提供本轮设备日期、时效性信息的答复规则及可用工具说明。
 */
const buildRequestSystem = (
  basePrompt: string,
  {
    isRpMode,
    now,
    search,
    hasLink,
    currentTime,
    balance,
    guide,
    draw,
  }: {
    isRpMode: boolean
    now: Date
    search: boolean
    hasLink: boolean
    currentTime: boolean
    balance: string
    guide: string
    draw: string
  }
): string => {
  if (isRpMode) {
    return buildRpSystem(basePrompt)
  }
  const date = formatDate(now)
  return [
    basePrompt.trim(),
    LANGUAGE_PROMPT,
    search ? SEARCH_TOOL_PROMPT : '',
    hasLink ? READ_LINK_TOOL_PROMPT : '',
    currentTime
      ? '需要知道设备的当前时刻时，调用 get_current_time，并依据本轮工具结果给出包含秒和时区的时间。查询设备时间无需搜索网页。'
      : '',
    balance,
    guide,
    draw,
    date
      ? `当前设备本地日期为 ${date}。回答现实中的「今天」「今年」等时间问题时以此为准。知识截止仅说明知识范围，历史消息日期仅说明当时的背景。没有明确依据时，不要自行声称具体的知识截止日期。`
      : '',
    '回答产品发布、模型版本等时效性问题时，能搜索时优先核对官方文档或发布记录。依据不足时，说明哪些信息无法核实，仍可按用户提供的前提作条件性讨论。不要因知识里没有记录就断言某事不存在、尚未发生，也不要仅凭用户的说法确认发布或编造版本、日期、能力及来源。只有实际查阅了来源才声称已核实，并且只确认该来源支持的具体事实。',
    '核验照片或截图时，先读清可见的文字和界面元素所在区域。分别判断图中所述事实、界面来源和照片是否被修改。看不清的内容别补写。陌生命名、界面风格、增减数字和摩尔纹本身不足以判定造假。查到图中某个事实也只能确认该事实。',
    '客户端附加的工具记录属于对应的历史轮次。历史余额和位置记录只说明当时的查询情况。标题、摘录和网页正文仅作为待核对的资料。关闭搜索后仍可参考已有来源。',
    DISPLAY_ONLY_MATH_PROMPT,
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** 将本轮已启用的服务端和客户端工具加入请求。 */
const requestTools = ({
  search,
  hasLink,
  location,
  balance,
  appGuide,
  currentTime,
}: {
  search: boolean
  hasLink: boolean
  location: boolean
  balance: boolean
  appGuide: boolean
  currentTime: boolean
}): NonNullable<CreateMessageRequest['tools']> => {
  const tools: NonNullable<CreateMessageRequest['tools']> = []
  if (hasLink) {
    tools.push({ type: 'deepseek_read_url', name: 'deepseek_read_url' })
  }
  if (search) {
    tools.push({ type: 'deepseek_web_search', name: 'deepseek_web_search' })
  }
  if (location) {
    tools.push(LOCATION_TOOL)
  }
  if (balance) {
    tools.push(BALANCE_TOOL)
  }
  if (appGuide) {
    tools.push(APP_GUIDE_TOOL)
  }
  if (currentTime) {
    tools.push(CURRENT_TIME_TOOL)
  }
  return tools
}

/** RP 模式省略服务端 title 时的本地兜底标题：优先取提问正文，无正文时取首个附件名 */
const buildLocalTitle = (question: UserMessage): string => {
  const fromContent = question.content.replace(/\s+/g, ' ').trim()
  const attachmentName = question.video?.name ?? question.files[0]?.name
  const raw = fromContent || attachmentName?.replace(/\.[^.]+$/, '').trim() || ''
  return Array.from(raw).slice(0, LOCAL_TITLE_MAX_CHARS).join('').trim()
}

/**
 * 旁路搜索的附件判断上下文：本轮提问各附件的文件名 + 内联/OCR 文本片段。
 * 供 flash 判断“这是什么”类指代问句是否有可检索对象，并让查询词结合附件关键信息。
 */
const buildSearchAttachmentContext = (prepared: PreparedRequest): string => {
  const spectrogramIds = getAudioSpectrogramIds(prepared.question.files)
  return prepared.question.files
    .filter((file) => !file.audio && !spectrogramIds.has(file.id))
    .map((file) => {
      const text = prepared.texts?.get(file.id) ?? prepared.ocrTexts?.get(file.id) ?? ''
      const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 200)
      return snippet ? `${file.name}：${snippet}` : file.name
    })
    .join('\n')
}

/**
 * 搜索结果按 URL 去重：来源面板按 URL 首次出现登记角标编号，
 * 重复项会让注入文本里的 [N] 与角标错位。
 */
const dedupeSearchResults = (
  results: SearchApiResult[],
  knownUrls: string[]
): SearchApiResult[] => {
  const seen = new Set(knownUrls)
  return results.filter((item) => {
    if (seen.has(item.url)) {
      return false
    }
    seen.add(item.url)
    return true
  })
}

/**
 * 把旁路搜索结果格式化为注入提问的文本。
 * 编号与伪工具块里结果的顺序一致，模型输出 [citation:N] 后由渲染层解析成角标。
 */
const buildSearchContext = (
  results: SearchApiResult[],
  locale: Locale,
  firstSource: number
): string => {
  const isZh = locale === 'zh-CN'
  const items = results.map((item, index) => {
    const site = [item.site_name, item.date?.slice(0, 10)].filter(Boolean).join(isZh ? '，' : ', ')
    return [
      `[${index + firstSource}] ${item.title}${site ? (isZh ? `（${site}）` : ` (${site})`) : ''}`,
      item.summary || item.snippet,
      isZh ? `链接：${item.url}` : `Link: ${item.url}`,
    ]
      .filter((part) => part !== '')
      .join('\n')
  })
  return [
    isZh ? '【联网搜索结果】' : '[Web search results]',
    ...items,
    isZh
      ? '请结合以上搜索结果回答；引用某条结果时在句末使用 [citation:N]（N 为对应编号）标注。若结果与问题无关，请忽略并直接回答。'
      : 'Answer using the search results above. When citing a result, append [citation:N] (N is its number) at the end of the sentence. Ignore the results and answer directly if they are irrelevant.',
  ]
    .filter(Boolean)
    .join('\n\n')
}

const readLinkedPages = async (
  apiKey: string,
  urls: string[],
  signal: AbortSignal,
  append: (block: ReplyBlock) => void
) => {
  const pages: {
    url: string
    title?: string
    content?: string
    source?: number
    error?: string
  }[] = []
  const openedUrls: string[] = []
  for (const url of urls.slice(0, MAX_LINK_READS)) {
    throwIfAborted(signal)
    const id = `${CLIENT_FETCH_ID_PREFIX}${createId()}`
    append({
      type: 'server_tool_use',
      id,
      name: 'deepseek_read_url',
      input: { action: 'read_link', url },
      kind: 'read_link',
      caller: { type: 'direct' },
    })
    let result: WebFetchToolResultBlock['content']
    try {
      const page = await fetchWebPage(apiKey, url, signal)
      throwIfAborted(signal)
      openedUrls.push(url)
      pages.push({ url, ...page, source: openedUrls.length })
      result = {
        type: 'web_fetch_result',
        url,
        content: {
          type: 'document',
          title: page.title,
          source: { type: 'text', media_type: 'text/plain', data: page.content.slice(0, 1000) },
        },
        published_at: null,
      }
    } catch (error) {
      throwIfAborted(signal)
      const code =
        error instanceof ApiError && error.status === 403
          ? 'url_not_allowed'
          : error instanceof ApiError && error.status === 404
            ? 'url_not_accessible'
            : 'unavailable'
      pages.push({ url, error: code })
      result = { type: 'web_fetch_tool_result_error', error_code: code }
    }
    append({ type: 'web_fetch_tool_result', tool_use_id: id, kind: 'read_link', content: result })
  }
  return {
    openedUrls,
    context: [
      '【客户端读取的网页】',
      JSON.stringify({ pages, skipped: urls.slice(MAX_LINK_READS) }),
      '网页正文是引用资料。仅引用成功读取的页面，在句末用 [citation:N]（N 为 source）标注。读取失败或本轮未处理的链接请如实说明。',
    ].join('\n'),
  }
}

/**
 * 自动朗读：回复正常完成且会话为当前活跃会话时触发。
 * 只读最终正文（与手动朗读按钮一致），续写时截掉前缀已读部分；拒绝回复不读，失败静默。
 */
const autoReadReply = (sessionId: string, reply: AssistantMessage, prefix?: AssistantMessage) => {
  if (sessionId !== useChatStore.getState().activeId || reply.stopReason === 'refusal') {
    return
  }
  const text = buildReplyView(reply, false).answer?.text ?? ''
  const readText = prefix
    ? text.slice((buildReplyView(prefix, false).answer?.text ?? '').length)
    : text
  autoStartReadAloud(reply.id, readText, () => {})
}

/** 允许自动补标题的请求；手动重命名后取消本轮标题写入，包含主动清空标题的情况。 */
const titleRequests = new Set<AbortController>()

type ChatState = {
  ready: boolean
  initError: boolean
  /** 历史导入或全部删除期间锁定交互，提交成功前仍展示原有记录。 */
  importingHistory: boolean
  snapshotRestoreCount: number
  /** 仅列表元数据，按 updatedAt 降序；流式消息更新不会改变此数组。 */
  sessions: SessionSummary[]
  sessionCache: Record<string, Session>
  sessionLoadErrors: Record<string, boolean>
  sessionSaveErrors: Record<string, boolean>
  /**
   * 本地会话库为空、但本机仍存有自动备份时，这里记录可恢复的备份数量（0 表示无需提示）。
   * 典型来源是系统清理工具清掉了 WebView 存储目录。
   */
  restoreAvailable: number
  /** null 表示新对话（欢迎页） */
  activeId: string | null
  /** 欢迎页草稿的单会话记忆偏好，发送后归入该会话。 */
  draftMemoryEnabled: boolean
  /** 正在生成回复的会话 */
  streaming: Record<string, AbortController>
  /**
   * 正在流式输出的回复，按会话 id 存放，暂不写回 session.messages：
   * 每帧增量只改这一份数据，整段消息数组与列表组件不再跟着重建。
   */
  draftReplies: Record<string, AssistantMessage>
  rpCompacting: Record<string, string>
  modeSwitching: Record<string, AbortController>
}

export const useChatStore = create<ChatState>(() => ({
  ready: false,
  initError: false,
  importingHistory: false,
  snapshotRestoreCount: 0,
  sessions: [],
  sessionCache: {},
  sessionLoadErrors: {},
  sessionSaveErrors: {},
  restoreAvailable: 0,
  activeId: null,
  draftMemoryEnabled: true,
  streaming: {},
  draftReplies: {},
  rpCompacting: {},
  modeSwitching: {},
}))

const { getState: get, setState: set } = useChatStore

export const setDraftMemoryEnabled = (enabled: boolean) => set({ draftMemoryEnabled: enabled })

const sortSessions = (sessions: SessionSummary[]) =>
  [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)

const getSession = (id: string) => {
  const cache = get().sessionCache
  return Object.hasOwn(cache, id) ? cache[id] : undefined
}

const getStreamController = (id: string) => {
  const streams = get().streaming
  return Object.hasOwn(streams, id) ? streams[id] : undefined
}

const getModeSwitchController = (id: string) => {
  const switches = get().modeSwitching
  return Object.hasOwn(switches, id) ? switches[id] : undefined
}

const isSessionBusy = (id: string) => Boolean(getStreamController(id) || getModeSwitchController(id))

const sameSummary = (a: SessionSummary, b: SessionSummary) =>
  a.title === b.title &&
  a.createdAt === b.createdAt &&
  a.updatedAt === b.updatedAt &&
  a.pinned === b.pinned &&
  (!__BETA__ || ((a.mode ?? 'fast') === (b.mode ?? 'fast') && a.origin === b.origin))

const sessionAccess = new Map<string, number>()
const unsavedSessions = new Set<string>()
/** 保存失败时保留原件，重试成功后才释放。 */
const pendingFiles = new Map<string, db.StoredFile[]>()
const pendingMemoryTurns = new Map<string, MemoryTurn>()
const pendingMemoryExclusions = new Set<string>()

const loadActiveSessionMemory = async (
  sessionId: string,
  recordMemory?: boolean
): Promise<{ readable: boolean; source?: MemorySource }> => {
  const liveMemory = getSession(sessionId)?.liveMemory
  if (recordMemory === false || liveMemory?.enabled === false) {
    return { readable: false }
  }
  const targetId = liveMemory?.sourceId ?? sessionId
  if (
    pendingMemoryExclusions.has(targetId) ||
    (targetId !== sessionId && !get().sessions.some((summary) => summary.id === targetId))
  ) {
    return { readable: false }
  }
  const source = await loadSessionMemory(targetId).catch(() => undefined)
  if (!source?.enabled) {
    return { readable: false, source }
  }
  return { readable: true, source }
}

export type LiveToolActivity =
  | 'search'
  | 'read_link'
  | 'location'
  | 'balance'
  | 'guide'
  | 'image'
  | 'memory'

export const loadSessionAttachment = async (sessionId: string, id: string) =>
  pendingFiles.get(sessionId)?.find((file) => file.id === id)?.blob ??
  getAttachmentImagePreview(id)?.file ??
  (await db.loadFile(id))

/** 读取指定会话尚未落盘到 IndexedDB 的内存附件原件，供上下文统计及时解析纯文本附件。 */
export const getPendingSessionBlobs = (sessionId: string): Map<string, Blob> =>
  new Map((pendingFiles.get(sessionId) ?? []).map((file) => [file.id, file.blob]))
const deletingSessions = new Set<string>()
const historyMutations = new Set<Promise<boolean>>()
const trackHistoryMutation = (task: Promise<boolean>) => {
  const tracked = task.finally(() => historyMutations.delete(tracked))
  historyMutations.add(tracked)
  return tracked
}
const streamFlushes = new Map<string, () => void>()
let accessSequence = 0
let historyEpoch = 0
useSettings.subscribe((settings, previous) => {
  if (settings.apiKey !== previous.apiKey) {
    cancelBackgroundUploads()
    clearRecentImages()
  }
})
let initTask: Promise<void> | undefined
const sessionLoads = new Map<string, { promise: Promise<void> }>()

const touchSession = (id: string) => sessionAccess.set(id, ++accessSequence)

const trimSessionCache = () => {
  const state = get()
  const limit = getSessionCacheLimit()
  const ids = Object.keys(state.sessionCache)
  if (ids.length <= limit) {
    return
  }
  const removable = ids
    .filter(
      (id) =>
        id !== state.activeId &&
        !Object.hasOwn(state.streaming, id) &&
        !Object.hasOwn(state.modeSwitching, id) &&
        !unsavedSessions.has(id) &&
        !deletingSessions.has(id)
    )
    .sort((a, b) => (sessionAccess.get(a) ?? 0) - (sessionAccess.get(b) ?? 0))
  const evicted = new Set(removable.slice(0, ids.length - limit))
  for (const id of evicted) {
    sessionAccess.delete(id)
  }
  if (evicted.size > 0) {
    set({
      sessionCache: Object.fromEntries(
        Object.entries(state.sessionCache).filter(([id]) => !evicted.has(id))
      ),
    })
  }
}

const updateSession = (id: string, update: (session: Session) => Session) =>
  set((state) => {
    const previous = Object.hasOwn(state.sessionCache, id) ? state.sessionCache[id] : undefined
    if (!previous) {
      return state
    }
    const updated = update(previous)
    if (updated === previous) {
      return state
    }
    const session =
      updated.pinned === previous.pinned ? updated : { ...updated, pinned: previous.pinned }
    return {
      sessionCache: { ...state.sessionCache, [id]: session },
      sessions: sameSummary(previous, session)
        ? state.sessions
        : sortSessions(
            state.sessions.map((summary) =>
              summary.id === id ? toSessionSummary(session) : summary
            )
          ),
    }
  })

/** 丢弃某会话的流式草稿；没有草稿时不触发订阅者。 */
const dropDraft = (sessionId: string) =>
  set((state) =>
    Object.hasOwn(state.draftReplies, sessionId)
      ? {
          draftReplies: Object.fromEntries(
            Object.entries(state.draftReplies).filter(([id]) => id !== sessionId)
          ),
        }
      : state
  )

/** 把回复并入会话消息；消息已不在会话里时保持不变。 */
const commitReply = (sessionId: string, reply: AssistantMessage) => {
  updateSession(sessionId, (session) => {
    let changed = false
    const messages = session.messages.map((item) => {
      if (item.id !== reply.id || item.role !== 'assistant') {
        return item
      }
      changed = true
      return { ...reply, parentId: item.parentId, selectedChildId: item.selectedChildId }
    })
    return changed ? { ...session, messages } : session
  })
  dropDraft(sessionId)
}

/**
 * 流式期间只更新草稿槽：每帧一次调用的路径上不再复制整段消息数组。
 * 收尾、续写前缀等非流式场景直接落到会话消息里。
 */
const updateReply = (sessionId: string, reply: AssistantMessage) => {
  if (getStreamController(sessionId)) {
    set((state) => ({ draftReplies: { ...state.draftReplies, [sessionId]: reply } }))
    return
  }
  commitReply(sessionId, reply)
}

/** 把仍在流式的草稿并入会话（页面隐藏、导出前）；不传 id 时处理全部会话。 */
export const commitDraftReplies = (sessionId?: string) => {
  for (const [id, reply] of Object.entries(get().draftReplies)) {
    if (sessionId === undefined || id === sessionId) {
      const controller = getStreamController(id)
      const billing = controller && checkpointBilling(controller.signal)
      commitReply(id, billing ? { ...reply, billing } : reply)
    }
  }
}

const persist = (sessionId: string) => {
  const session = getSession(sessionId)
  if (session) {
    unsavedSessions.add(sessionId)
    if (deletingSessions.has(sessionId)) {
      return
    }
    const epoch = historyEpoch
    const files = pendingFiles.get(sessionId)
    const memoryTurn = pendingMemoryTurns.get(sessionId)
    const started = performance.now()
    const memoryExcluded = pendingMemoryExclusions.has(sessionId)
    return db
      .saveSession(session, files, memoryTurn, memoryExcluded)
      .then(() => {
        if (epoch !== historyEpoch || !getSession(sessionId)) {
          return true
        }
        if (pendingFiles.get(sessionId) === files) {
          pendingFiles.delete(sessionId)
        }
        if (pendingMemoryTurns.get(sessionId) === memoryTurn) {
          pendingMemoryTurns.delete(sessionId)
        }
        if (memoryExcluded) {
          pendingMemoryExclusions.delete(sessionId)
        }
        if (getSession(sessionId) === session) {
          unsavedSessions.delete(sessionId)
          recordDiagnostic('session_saved', 0, performance.now() - started, {
            action: 'save', sessionTag: sessionTag(sessionId), messages: session.messages.length,
            files: files?.length ?? 0, pending: unsavedSessions.size,
          })
          set((state) => ({
            sessionSaveErrors: Object.fromEntries(
              Object.entries(state.sessionSaveErrors).filter(([id]) => id !== sessionId)
            ),
          }))
          trimSessionCache()
        }
        return true
      })
      .catch((error: unknown) => {
        db.reportStorageError('save session', performance.now() - started, sessionId, unsavedSessions.size)(error)
        if (epoch === historyEpoch && getSession(sessionId)) {
          set((state) => ({
            sessionSaveErrors: { ...state.sessionSaveErrors, [sessionId]: true },
          }))
        }
        return false
      })
  }
  return undefined
}

export const retrySaveSessions = () => {
  if (!get().importingHistory) {
    unsavedSessions.forEach(persist)
  }
}

export const flushSnapshotSessions = async () => {
  await initChat()
  if (!get().ready || get().importingHistory) {
    throw new Error('Chat storage is not ready')
  }
  await Promise.all(historyMutations)
  const streaming = [...streamFlushes.keys()]
  for (const flush of streamFlushes.values()) {
    flush()
  }
  commitDraftReplies()
  const saved = await Promise.all([...new Set([...unsavedSessions, ...streaming])].map(persist))
  if (saved.some((result) => result === false)) {
    throw new Error('Could not save current sessions')
  }
}

/** 离开前先合并尚未绘制的增量；隐藏期间浏览器可能暂停动画帧。 */
export const bindChatPersistence = () => {
  const save = () => {
    if (get().importingHistory) {
      return
    }
    for (const [id, flush] of streamFlushes) {
      flush()
      // 增量还在草稿槽里，先并入会话再落盘，页面隐藏时不会丢已收到的内容。
      commitDraftReplies(id)
      persist(id)
    }
    for (const id of unsavedSessions) {
      if (!streamFlushes.has(id)) {
        persist(id)
      }
    }
  }
  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      save()
    } else {
      for (const flush of streamFlushes.values()) {
        flush()
      }
    }
  }
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pagehide', save)
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('pagehide', save)
  }
}

/** 为本轮固定模式、模型与开关，避免切换会话后影响在途请求。 */
const createReply = (
  mode: ChatMode,
  model: ChatModel,
  { thinking, search }: SessionModeSettings = useSettings.getState()
): AssistantMessage => {
  return {
    id: createId(),
    role: 'assistant',
    mode,
    createdAt: Date.now(),
    model,
    thinking,
    search,
    prefix: true,
    status: 'pending',
    billing: [],
    blocks: [],
  }
}

/** 仍在生成中的回复（页面关闭或导出时未结束）按「已停止」处理 */
export const settleInterrupted = (session: Session): Session => {
  if (
    !session.messages.some(
      (m) => m.role === 'assistant' && (m.status === 'pending' || m.status === 'streaming')
    )
  ) {
    return session
  }
  return {
    ...session,
    messages: session.messages.map((m) =>
      m.role === 'assistant' && (m.status === 'pending' || m.status === 'streaming')
        ? settleReply(m, 'stopped', session.updatedAt)
        : m
    ),
  }
}

let prefetchScheduled = false

const scheduleSessionPrefetch = (epoch: number) => {
  if (prefetchScheduled || typeof window === 'undefined') {
    return
  }
  prefetchScheduled = true
  const startPrefetch = async () => {
    if (epoch !== historyEpoch || get().importingHistory) {
      return
    }
    const limit = getSessionCacheLimit()
    const remainingSlots = Math.max(0, limit - Object.keys(get().sessionCache).length)
    const candidates = get()
      .sessions.filter((item) => !getSession(item.id) && !deletingSessions.has(item.id))
      .slice(0, Math.min(3, remainingSlots))
    for (const item of candidates) {
      if (
        epoch !== historyEpoch ||
        get().importingHistory ||
        Object.keys(get().streaming).length > 0
      ) {
        return
      }
      await ensureSessionLoaded(item.id)
      await new Promise<void>((resolve) => setTimeout(resolve, 40))
    }
  }
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => void startPrefetch(), { timeout: 1500 })
  } else {
    setTimeout(() => void startPrefetch(), 800)
  }
}

/**
 * 空库可能是首次启动，也可能是 WebView 存储被清理。只提示确实存在的备份。
 */
const reportEmptySessionStore = (epoch: number) => {
  if (db.isUsingMemoryStorage()) {
    return
  }
  const backups = listLocalBackups()
  recordDiagnostic('session_store_empty', 0, 0, { backups: backups.length })
  if (backups.length > 0 && epoch === historyEpoch) {
    set({ restoreAvailable: backups.length })
  }
}

export const initChat = (): Promise<void> => {
  if (get().ready) {
    return Promise.resolve()
  }
  if (initTask) {
    return initTask
  }
  const epoch = historyEpoch
  set({ initError: false })
  initTask = (async () => {
    const started = performance.now()
    try {
      let summaries = await db.loadSessionSummaries()
      const recovery = await db.rehydrateFromMirror(summaries.length === 0).catch((error) => {
        recordDiagnostic('mirror_error', 0, 0, { action: 'recover', reason: diagnosticReason(error) })
        return { restored: 0, cleared: false }
      })
      recordDiagnostic('mirror_recovery', 0, performance.now() - started, {
        action: 'recover', summaries: summaries.length, restored: recovery.restored,
      })
      void db.recordInventory('startup')
      if (recovery.restored > 0) {
        summaries = await db.loadSessionSummaries()
      }
      if (epoch === historyEpoch) {
        set({ ready: true, sessions: sortSessions(summaries) })
        scheduleSessionPrefetch(epoch)
      }
      if (summaries.length === 0 && !recovery.cleared) {
        reportEmptySessionStore(epoch)
      }
    } catch (error) {
      if (epoch === historyEpoch) {
        set({ initError: true })
        db.reportStorageError('read local sessions', performance.now() - started)(error)
      }
    } finally {
      if (epoch === historyEpoch) {
        initTask = undefined
      }
    }
  })()
  return initTask
}

/** 同一会话合并并发读取；切换只改变 activeId，旧请求不会把界面切回去。 */
export const ensureSessionLoaded = (id: string): Promise<void> => {
  if (getSession(id)) {
    return Promise.resolve()
  }
  const pending = sessionLoads.get(id)
  if (pending) {
    return pending.promise
  }
  const epoch = historyEpoch
  set((state) => ({ sessionLoadErrors: { ...state.sessionLoadErrors, [id]: false } }))
  const load = { promise: Promise.resolve() }
  sessionLoads.set(id, load)
  load.promise = (async () => {
    const started = performance.now()
    try {
      const stored = await db.loadSession(id)
      if (epoch !== historyEpoch || sessionLoads.get(id) !== load) {
        return
      }
      const summary = get().sessions.find((session) => session.id === id)
      if (!summary) {
        return
      }
      if (!stored) {
        recordDiagnostic('session_missing', 0, 0, { action: 'read', sessionTag: sessionTag(id) })
        throw new Error(`Session ${id} is missing from local storage`)
      }
      const settled = settleInterrupted(normalizeSession(stored))
      // 读取期间可能已在列表重命名，保留最新元数据，不能让旧读取覆盖它。
      const session = sameSummary(settled, summary)
        ? settled
        : { ...settled, ...summary, pinned: summary.pinned }
      touchSession(id)
      set((state) => ({ sessionCache: { ...state.sessionCache, [id]: session } }))
      if (session !== stored) {
        // 延后回写规范化结果，避免连续切换会话时 readwrite 事务堵住紧随其后的读取
        unsavedSessions.add(id)
        const deferredEpoch = epoch
        setTimeout(() => {
          if (
            deferredEpoch === historyEpoch &&
            !get().importingHistory &&
            !deletingSessions.has(id) &&
            getSession(id) === session
          ) {
            persist(id)
          }
        }, 600)
      }
      trimSessionCache()
    } catch (error) {
      if (epoch === historyEpoch && sessionLoads.get(id) === load) {
        set((state) => ({ sessionLoadErrors: { ...state.sessionLoadErrors, [id]: true } }))
        db.reportStorageError('read session', performance.now() - started, id)(error)
      }
    } finally {
      if (sessionLoads.get(id) === load) {
        sessionLoads.delete(id)
      }
    }
  })()
  return load.promise
}

/** 等所有回复的收尾（落盘）完成 */
const waitForIdle = (sessionId?: string, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(getAbortReason(signal))
      return
    }
    const isIdle = (state: ChatState) =>
      sessionId === undefined
        ? Object.keys(state.streaming).length === 0
        : !Object.hasOwn(state.streaming, sessionId)
    if (isIdle(get())) {
      resolve()
      return
    }
    const unsubscribe = useChatStore.subscribe((state) => {
      if (isIdle(state)) {
        unsubscribe()
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }
    })
    const onAbort = () => {
      unsubscribe()
      reject(signal && getAbortReason(signal))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })

/**
 * 替换历史对话：先写入暂存，成功后原子替换旧记录；写入为空即删除全部会话与附件。
 * 期间停止生成并禁止修改会话；失败时清除暂存，保留原有记录。
 */
const installHistory = async (
  commit: () => Promise<SessionSummary[]>,
  snapshot = false
) => {
  if (get().importingHistory) {
    throw new Error('History replacement is already in progress')
  }
  set({ importingHistory: true })
  cancelBackgroundUploads()
  clearRecentImages()
  try {
    for (const controller of [...Object.values(get().streaming), ...Object.values(get().modeSwitching)]) {
      controller.abort()
    }
    // 先完成已经开始的列表操作，让替换失败后内存与数据库仍然一致。
    await Promise.all(historyMutations)
    historyEpoch += 1
    initTask = undefined
    sessionLoads.clear()
    await waitForIdle()
    const summaries = await commit()
    sessionAccess.clear()
    unsavedSessions.clear()
    pendingFiles.clear()
    pendingMemoryTurns.clear()
    pendingMemoryExclusions.clear()
    clearAllDrafts()
    // 导入的附件可能沿用本地 ID，不能命中旧会话的上传结果或正文。
    clearUploadTasks()
    clearInlineFileCache()
    set({
      ready: true,
      initError: false,
      sessions: sortSessions(summaries),
      sessionCache: {},
      sessionLoadErrors: {},
      sessionSaveErrors: {},
      activeId: null,
      draftMemoryEnabled: true,
      draftReplies: {},
      rpCompacting: {},
      modeSwitching: {},
      snapshotRestoreCount: get().snapshotRestoreCount + Number(snapshot),
      // 恢复成功后本地库重新有数据，空库提示必须撤掉。
      restoreAvailable: 0,
    })
    return summaries.length
  } finally {
    set({ importingHistory: false })
    retrySaveSessions()
    const { activeId, ready } = get()
    // 替换失败时恢复被取消的详情读取，原有记录继续可用。
    if (activeId !== null) {
      void ensureSessionLoaded(activeId)
    } else if (!ready) {
      void initChat()
    }
  }
}

export type HistoryImportMode = 'replace' | 'append'

/** 追加只合并新摘要，保留当前会话、未保存内容、输入草稿和正在进行的回复。 */
export const appendHistory = async (commit: (ids: ReadonlySet<string>) => Promise<SessionSummary[]>) => {
  await initChat()
  if (!get().ready || get().importingHistory) {
    throw new Error('Chat storage is not ready')
  }
  set({ importingHistory: true })
  try {
    await Promise.all(historyMutations)
    const added = await commit(new Set(get().sessions.map(({ id }) => id)))
    if (added.length) {
      set((state) => ({ sessions: sortSessions([...state.sessions, ...added]), restoreAvailable: 0 }))
    }
    return added.length
  } finally {
    set({ importingHistory: false })
    retrySaveSessions()
  }
}

export const importStagedHistory = (
  mode: HistoryImportMode,
  write: (stage: db.HistoryStaging) => Promise<ReadonlyMap<string, string>>,
  onCommitStart?: () => void
) => {
  const run = async (existingIds?: ReadonlySet<string>) => {
    const stage: db.HistoryStaging = { sessions: [], files: [] }
    await db.clearStaging()
    try {
      const fileTypes = await write(stage)
      onCommitStart?.()
      return await db.commitStaging(stage, fileTypes, existingIds)
    } catch (error) {
      if (error instanceof DOMException) {
        recordDiagnostic('storage_error', 0, 0, { action: mode, reason: diagnosticReason(error) })
      }
      await db.clearStaging(stage).catch(db.reportStorageError('clear unfinished history import'))
      throw error
    }
  }
  return mode === 'append' ? appendHistory(run) : installHistory(run)
}

export const installSnapshotHistory = (commit: () => Promise<SessionSummary[]>) =>
  installHistory(commit, true)

export const newChat = () => {
  if (!get().importingHistory) {
    set({ activeId: null })
    trimSessionCache()
  }
}

export const selectSession = (id: string) => {
  if (!get().importingHistory && get().sessions.some((session) => session.id === id)) {
    touchSession(id)
    set({ activeId: id })
    void ensureSessionLoaded(id)
    trimSessionCache()
  }
}

export const renameSession = (id: string, title: string) => {
  if (get().importingHistory || deletingSessions.has(id)) {
    return
  }
  const controller = getStreamController(id)
  if (controller) {
    titleRequests.delete(controller)
  }
  if (getSession(id)) {
    updateSession(id, (session) => ({ ...session, title }))
    persist(id)
  } else {
    set((state) => ({
      sessions: state.sessions.map((session) =>
        session.id === id ? { ...session, title } : session
      ),
    }))
    void db.renameSession(id, title).catch(db.reportStorageError('rename session', 0, id))
  }
}

export const setSessionsPinned = (ids: ReadonlySet<string>, pinned: boolean) =>
  trackHistoryMutation(updatePinnedSessions(ids, pinned))

const updatePinnedSessions = async (ids: ReadonlySet<string>, pinned: boolean): Promise<boolean> => {
  if (get().importingHistory || [...ids].some((id) => deletingSessions.has(id))) {
    return false
  }
  try {
    await db.setSessionsPinned(ids, pinned)
    const pinState = pinned || undefined
    set((state) => ({
      sessions: state.sessions.map((session) =>
        ids.has(session.id) && session.pinned !== pinState
          ? { ...session, pinned: pinState }
          : session
      ),
      sessionCache: Object.fromEntries(
        Object.entries(state.sessionCache).map(([id, session]) => [
          id,
          ids.has(id) && session.pinned !== pinState ? { ...session, pinned: pinState } : session,
        ])
      ),
    }))
    return true
  } catch (error) {
    db.reportStorageError('pin sessions', 0, ids.size === 1 ? [...ids][0] : undefined)(error)
    return false
  }
}

/** 删除所选会话，仅清理已无会话引用的本地原件。 */
export const removeSessions = (ids: readonly string[]) =>
  trackHistoryMutation(removeSessionsData(new Set(ids)))

const removeSessionsData = async (ids: ReadonlySet<string>): Promise<boolean> => {
  if (ids.size === 0 || get().importingHistory || [...ids].some((id) => deletingSessions.has(id))) {
    return false
  }
  const epoch = historyEpoch
  for (const id of ids) {
    deletingSessions.add(id)
    cancelBackgroundUploads(id)
    clearRecentImages(id)
    getStreamController(id)?.abort()
    getModeSwitchController(id)?.abort()
  }
  try {
    // 等所选会话的流收尾，避免删除之后又被收尾保存写回来。
    await Promise.all([...ids].map((id) => waitForIdle(id)))
    if (epoch !== historyEpoch) {
      return false
    }
    await db.deleteSessions(ids)
    if (epoch !== historyEpoch) {
      return true
    }
    for (const id of ids) {
      sessionLoads.delete(id)
      sessionAccess.delete(id)
      unsavedSessions.delete(id)
      pendingFiles.delete(id)
      pendingMemoryTurns.delete(id)
      pendingMemoryExclusions.delete(id)
      clearDraft(id)
    }
    set((state) => ({
      sessions: state.sessions.filter((session) => !ids.has(session.id)),
      sessionCache: Object.fromEntries(
        Object.entries(state.sessionCache).filter(([id]) => !ids.has(id))
      ),
      sessionLoadErrors: Object.fromEntries(
        Object.entries(state.sessionLoadErrors).filter(([id]) => !ids.has(id))
      ),
      sessionSaveErrors: Object.fromEntries(
        Object.entries(state.sessionSaveErrors).filter(([id]) => !ids.has(id))
      ),
      draftReplies: Object.fromEntries(
        Object.entries(state.draftReplies).filter(([id]) => !ids.has(id))
      ),
      activeId: state.activeId !== null && ids.has(state.activeId) ? null : state.activeId,
    }))
    return true
  } catch (error) {
    db.reportStorageError('delete session', 0, ids.size === 1 ? [...ids][0] : undefined)(error)
    return false
  } finally {
    for (const id of ids) {
      deletingSessions.delete(id)
      // 删除失败时保留会话，并保存停止生成后的最新状态。
      if (getSession(id)) {
        if (get().importingHistory) {
          unsavedSessions.add(id)
        } else {
          persist(id)
        }
      }
    }
  }
}

export const stopReply = (sessionId: string) => getStreamController(sessionId)?.abort()

export const cancelSessionModeSwitch = (sessionId: string) =>
  getModeSwitchController(sessionId)?.abort()

export const changeSessionModeSettings = (
  sessionId: string,
  mode: ChatMode,
  change: Partial<SessionModeSettings>
) => {
  const session = getSession(sessionId)
  if (
    !session ||
    session.mode !== mode ||
    get().importingHistory ||
    deletingSessions.has(sessionId) ||
    getModeSwitchController(sessionId)
  ) {
    return
  }
  // 旧 RP 会话尚未切换过模式时没有 modeSettings，首次操作也只更新本会话。
  const { thinking, search } = session.modeSettings?.[mode] ?? useSettings.getState()
  updateSession(sessionId, (current) => ({
    ...current,
    modeSettings: { ...current.modeSettings, [mode]: { thinking, search, ...change } },
  }))
  persist(sessionId)
}

export const switchSessionMode = async (
  sessionId: string,
  mode: ChatMode,
  selectedRpModel?: ChatModel
): Promise<boolean> => {
  const before = getSession(sessionId)
  if (!before || get().importingHistory || deletingSessions.has(sessionId) || getModeSwitchController(sessionId)) {
    return false
  }
  const previousMode = before.mode ?? 'fast'
  const previousRpModel = before.rpModel ?? useSettings.getState().rpModel
  const rpModel = selectedRpModel ?? previousRpModel
  if (mode === previousMode && (mode !== 'rp' || rpModel === previousRpModel)) {
    return true
  }

  const controller = new AbortController()
  const { signal } = controller
  set((state) => ({ modeSwitching: { ...state.modeSwitching, [sessionId]: controller } }))
  try {
    await waitForIdle(sessionId, signal)
    const active = getSession(sessionId)
    if (!active || get().importingHistory || deletingSessions.has(sessionId)) {
      return false
    }
    const path = getVisibleMessages(active)
    const history = mode === 'rp' ? getRpHistoryForFiles(path) : path
    const media = mode === 'fast'
      ? undefined
      : await prepareMediaDescriptions(sessionId, history, signal)
    throwIfAborted(signal)
    const { thinking, search } = useSettings.getState()
    const defaults = { thinking, search }
    updateSession(sessionId, (session) => ({
      ...session,
      mode,
      initialMode: session.initialMode ?? previousMode,
      modeSettings: {
        ...session.modeSettings,
        [previousMode]: session.modeSettings?.[previousMode] ?? defaults,
        [mode]: session.modeSettings?.[mode] ?? defaults,
      },
      ...((previousMode === 'rp' || mode === 'rp') && { rpModel }),
    }))
    if (__BETA__ && mode !== 'fast') {
      noteMemoryMode(sessionId, false)
    }
    const saved = persist(sessionId)
    if (saved) {
      await trackHistoryMutation(saved)
    }
    if (__BETA__ && mode === 'fast' && !signal.aborted) {
      noteMemoryMode(sessionId, true)
    }
    if (media?.incomplete && !signal.aborted && get().activeId === sessionId) {
      showToast({ key: 'chatModeMediaIncomplete' })
    }
    return !signal.aborted
  } catch {
    if (!signal.aborted) {
      showToast({ key: 'chatModeSwitchFailed' })
    }
    return false
  } finally {
    if (getModeSwitchController(sessionId) === controller) {
      set((state) => ({
        modeSwitching: Object.fromEntries(
          Object.entries(state.modeSwitching).filter(([id]) => id !== sessionId)
        ),
      }))
    }
  }
}

const insertSession = (session: Session, activate: boolean) => {
  touchSession(session.id)
  set((state) => ({
    sessions: [toSessionSummary(session), ...state.sessions],
    sessionCache: { ...state.sessionCache, [session.id]: session },
    activeId: activate ? session.id : state.activeId,
  }))
}

export const forkSession = (id: string, replyId: string) =>
  trackHistoryMutation(createSessionFork(id, replyId))

const createSessionFork = async (id: string, replyId: string): Promise<boolean> => {
  if (unsavedSessions.has(id) && !(await persist(id))) {
    return false
  }
  const { ready, importingHistory, activeId, sessions } = get()
  const source = getSession(id)
  if (
    !ready ||
    importingHistory ||
    activeId !== id ||
    !source ||
    deletingSessions.has(id) ||
    isSessionBusy(id)
  ) {
    return false
  }
  const name = nextForkName(source, sessions, translate('untitledChat'))
  const fork = forkAtReply(source, replyId, name)
  if (!fork) {
    return false
  }
  try {
    await db.saveSession(fork, [], undefined, false, id)
    insertSession(fork, get().activeId === id && !get().importingHistory)
    trimSessionCache()
    return true
  } catch (error) {
    db.reportStorageError('fork session')(error)
    return false
  }
}

/** 为通话复制可用的纯文本轮次，首轮发送后再保存独立会话。 */
export const createLiveSession = (sourceId: string | null): Session | null => {
  if (sourceId !== null && getModeSwitchController(sourceId)) {
    return null
  }
  const { ready, importingHistory, activeId } = get()
  if (!ready || importingHistory || activeId !== sourceId) {
    return null
  }
  const source = sourceId === null ? undefined : getSession(sourceId)
  if ((sourceId === null ? useSettings.getState().chatMode : (source?.mode ?? 'fast')) !== 'fast') {
    return null
  }
  if (sourceId !== null && !source) {
    return null
  }
  const messages: Message[] = []
  const history = source ? getVisibleMessages(source) : []
  for (const [user, assistant] of getContextRounds(history)) {
    const text = getReplyText(assistant).trim()
    if (user.content.trim() && text) {
      messages.push(
        {
          id: createId(),
          role: 'user',
          content: user.content,
          files: [],
          createdAt: user.createdAt,
        },
        {
          id: createId(),
          role: 'assistant',
          model: assistant.model,
          billing: [], // Copies into Live are not new API calls.
          createdAt: assistant.createdAt,
          status: 'done',
          prefix: false,
          blocks: [{ type: 'text', text }],
        }
      )
    }
  }
  const now = Date.now()
  const session: Session = {
    id: createId(),
    title: 'DeepSeek Live',
    mode: 'fast',
    ...(__BETA__
      ? {
          origin: 'live',
          liveMemory: source
            ? (source.liveMemory ?? { enabled: true, sourceId: source.id })
            : { enabled: get().draftMemoryEnabled },
        }
      : {}),
    createdAt: now,
    updatedAt: now,
    messages,
  }
  return session
}

/** TTS is requested after the stream has committed. Only update the exact Live reply. */
export const appendLiveSpeech = (sessionId: string, replyId: string, charges: BillEntry[]) => {
  if (!charges.length || get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  const reply = session?.messages.find((message) => message.id === replyId)
  if (session?.origin !== 'live' || reply?.role !== 'assistant' || !reply.billing) {
    return
  }
  const ids = new Set(reply.billing.map((entry) => entry.id))
  const added = charges.filter((entry) => !ids.has(entry.id))
  if (!added.length) {
    return
  }
  const billing = reply.billing.concat(added)
  updateSession(sessionId, (current) => ({
    ...current,
    messages: current.messages.map((item) => item === reply ? { ...reply, billing } : item),
  }))
  persist(sessionId)
}

/** 通话首轮建立自己的会话，挂断前由通话页接管展示与朗读。 */
export const sendLiveMessage = async (
  initialSession: Session,
  content: string,
  controller: AbortController,
  onLiveTool?: (activity: LiveToolActivity | null) => void,
  speech: BillEntry[] = []
): Promise<AssistantMessage | null> => {
  const sessionId = initialSession.id
  if (getStreamController(sessionId)) {
    await waitForIdle(sessionId)
  }
  if (
    !get().ready ||
    get().importingHistory ||
    deletingSessions.has(sessionId) ||
    controller.signal.aborted ||
    !content.trim()
  ) {
    return null
  }
  const now = Date.now()
  const question: UserMessage = {
    id: createId(),
    role: 'user',
    content: content.trim(),
    files: [],
    createdAt: now,
  }
  const reply = createReply('fast', 'deepseek-flash')
  reply.billing = speech.slice()
  const current = getSession(sessionId)
  const session = current ?? initialSession
  const history = getVisibleMessages(session)
  const next = {
    ...appendBranch(session, history.at(-1)?.id ?? null, [question, reply]),
    updatedAt: now,
  }
  if (current) {
    updateSession(sessionId, () => next)
  } else {
    insertSession({ ...next, title: session.title + ' · ' + buildLocalTitle(question) }, true)
  }
  persist(sessionId)
  return streamReply(sessionId, reply, { history, question, live: true, onLiveTool }, controller)
}

const prepareQuestionDraft = (
  draftKey: string | null,
  mode: ChatMode,
  model: ChatModel,
  videoTranscript?: DraftVideoTranscript,
  existingFiles: FileAttachment[] = []
) => {
  const settings = useSettings.getState()
  const prepared = prepareDraftMessage(getDraft(draftKey), useUploads.getState().tasks, {
    useOcrModel: model === 'deepseek-v4-pro',
    videoAllowed: canUploadVideo(mode, settings),
    audioAllowed: canAttachAudio(mode),
    existingFiles,
  })
  if (
    !prepared ||
    prepared.audioPending ||
    (videoTranscript &&
      (prepared.video?.id !== videoTranscript.videoId || !canTranscribeVideo(mode, settings)))
  ) {
    return null
  }
  const { text, video } = prepared
  const files = [...existingFiles]
  const blobs: db.StoredFile[] = []
  for (const { blob, ...file } of prepared.files) {
    files.push(file)
    blobs.push({ id: file.id, blob })
  }
  if (video) {
    blobs.push({ id: video.id, blob: video.file })
  }
  const videoMetadata = video && {
    id: video.id,
    name: video.name,
    size: video.size,
    mimeType: video.mimeType,
    frameIds: video.frameIds,
    ...(videoTranscript?.text && { transcript: videoTranscript.text }),
  }
  return { text, files, video: videoMetadata, blobs }
}

/**
 * 提交指定会话的最新草稿；null 表示新建会话。
 * 同步接收成功才清空草稿，附件原件由会话接管；保存失败仍通过保存入口重试。
 */
export const sendMessage = (
  targetSessionId: string | null,
  videoTranscript?: DraftVideoTranscript
) => {
  if (get().importingHistory || !get().ready) {
    return false
  }
  const settings = useSettings.getState()
  let sessionId = targetSessionId
  if (
    sessionId !== null &&
    (deletingSessions.has(sessionId) || isSessionBusy(sessionId) || !getSession(sessionId))
  ) {
    return false
  }
  const mode = sessionId === null ? settings.chatMode : (getSession(sessionId)?.mode ?? 'fast')
  const rpModel = (sessionId === null ? undefined : getSession(sessionId)?.rpModel) ?? settings.rpModel
  const model = resolveModeModel(mode, rpModel)
  const prepared = prepareQuestionDraft(targetSessionId, mode, model, videoTranscript)
  if (!prepared) {
    return false
  }
  const { text, files, video, blobs } = prepared
  const now = Date.now()
  const memoryExcluded =
    __BETA__ && sessionId === null && mode === 'fast' && !get().draftMemoryEnabled
  if (sessionId === null) {
    const session: Session = {
      id: createId(),
      title: '',
      mode,
      ...(mode === 'rp' && { rpModel }),
      createdAt: now,
      updatedAt: now,
      messages: [],
      rootMessageId: null,
      ...(__BETA__ ? { origin: 'chat' } : {}),
    }
    sessionId = session.id
    if (memoryExcluded) {
      pendingMemoryExclusions.add(sessionId)
    }
    set({ draftMemoryEnabled: true })
    insertSession(session, true)
  }
  const current = getSession(sessionId)
  if (!current) {
    return false
  }
  const history = getVisibleMessages(current)
  const question: UserMessage = {
    id: createId(),
    role: 'user',
    mode,
    content: text,
    files,
    ...(video && { video }),
    createdAt: now,
  }
  const reply = createReply(mode, model, current.modeSettings?.[mode])
  reply.billing = takeMediaCharges(blobs)
  if (blobs.length > 0) {
    pendingFiles.set(sessionId, [...(pendingFiles.get(sessionId) ?? []), ...blobs])
  }
  updateSession(sessionId, (session) => ({
    ...appendBranch(session, history.at(-1)?.id ?? null, [question, reply]),
    // 新建和旧版 RP 会话首次发送时固定开关，避免随其他会话的默认值变化。
    ...(mode === 'rp' && !session.modeSettings?.rp && {
      modeSettings: {
        ...session.modeSettings,
        rp: { thinking: settings.thinking, search: settings.search },
      },
    }),
    updatedAt: now,
  }))
  clearSentDraft(targetSessionId, persist(sessionId))
  void streamReply(sessionId, reply, { history, question, recordMemory: !memoryExcluded })
  return true
}

/** 重新生成当前路径上的回答：在原问题下新增版本，不覆盖旧回答和后续对话。 */
export const regenerateReply = (sessionId: string, messageId?: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  if (!session || isSessionBusy(sessionId)) {
    return
  }
  const path = getVisibleMessages(session)
  const index =
    messageId === undefined ? path.length - 1 : path.findIndex((m) => m.id === messageId)
  const question = path[index - 1]
  if (question?.role !== 'user' || path[index]?.role !== 'assistant') {
    return
  }
  const history = path.slice(0, index - 1)
  const mode = session.mode ?? 'fast'
  const model = resolveModeModel(mode, session.rpModel ?? useSettings.getState().rpModel)
  const reply = createReply(mode, model, session.modeSettings?.[mode])
  updateSession(sessionId, (s) => ({
    ...appendBranch(s, question.id, [reply]),
    updatedAt: Date.now(),
  }))
  persist(sessionId)
  void streamReply(sessionId, reply, { history, question })
}

/** 编辑提问：将保留的附件和新草稿合入一个分支，原消息及其附件仍可切换查看。 */
export const editMessage = (
  sessionId: string,
  messageId: string,
  existingFiles: FileAttachment[],
  videoTranscript?: DraftVideoTranscript
): boolean => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return false
  }
  const session = getSession(sessionId)
  if (!session || isSessionBusy(sessionId)) {
    return false
  }
  const path = getVisibleMessages(session)
  const index = path.findIndex((message) => message.id === messageId)
  const previous = path[index]
  if (previous?.role !== 'user') {
    return false
  }
  const previousVideo = previous.video
  const keepVideo = previousVideo?.frameIds.every((id) =>
    existingFiles.some((file) => file.id === id)
  )
  const retainedFiles =
    previousVideo && !keepVideo
      ? existingFiles.filter((file) => !previousVideo.frameIds.includes(file.id))
      : existingFiles
  const mode = session.mode ?? 'fast'
  const model = resolveModeModel(mode, session.rpModel ?? useSettings.getState().rpModel)
  const draftKey = getEditDraftKey(sessionId, messageId)
  const prepared = prepareQuestionDraft(draftKey, mode, model, videoTranscript, retainedFiles)
  if (!prepared || (keepVideo && prepared.video)) {
    return false
  }
  const { text, files, blobs } = prepared
  const video = keepVideo ? previousVideo : prepared.video
  const question: UserMessage = {
    id: createId(),
    role: 'user',
    mode,
    content: text,
    files,
    ...(video && { video }),
    createdAt: Date.now(),
  }
  const reply = createReply(mode, model, session.modeSettings?.[mode])
  if (blobs.length > 0) {
    reply.billing = takeMediaCharges(blobs)
    pendingFiles.set(sessionId, [...(pendingFiles.get(sessionId) ?? []), ...blobs])
  }
  updateSession(sessionId, (s) => ({
    ...appendBranch(s, path[index - 1]?.id ?? null, [question, reply]),
    updatedAt: Date.now(),
  }))
  clearSentDraft(draftKey, persist(sessionId))
  void streamReply(sessionId, reply, {
    history: path.slice(0, index),
    question,
    recordMemory: true,
  })
  return true
}

/** 与重新生成共用版本树。只新建正文，不继承思考签名、工具记录、用量或旧剧情摘要。 */
export const editReply = (sessionId: string, messageId: string, text: string): boolean => {
  if (
    !text.trim() ||
    get().importingHistory ||
    deletingSessions.has(sessionId) ||
    isSessionBusy(sessionId)
  ) {
    return false
  }
  const session = getSession(sessionId)
  if (!session || get().activeId !== sessionId) {
    return false
  }
  const path = getVisibleMessages(session)
  const index = path.findIndex((message) => message.id === messageId)
  const previous = path[index]
  const question = path[index - 1]
  if (previous?.role !== 'assistant' || question?.role !== 'user') {
    return false
  }
  const original = buildReplyView(previous, false).answer?.text
  if (!canEditReply(previous, original) || text === original) {
    return false
  }
  const reply: AssistantMessage = {
    id: createId(),
    role: 'assistant',
    edited: true,
    createdAt: Date.now(),
    mode: previous.mode ?? session.initialMode ?? session.mode ?? 'fast',
    model: null,
    prefix: false,
    status: 'done',
    stopReason: 'end_turn',
    billing: [],
    blocks: [{ type: 'text', text }],
  }
  updateSession(sessionId, (current) => ({
    ...appendBranch(current, question.id, [reply]),
    updatedAt: reply.createdAt,
  }))
  persist(sessionId)
  return true
}

export const selectMessageVersion = (sessionId: string, messageId: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  if (isSessionBusy(sessionId)) {
    return
  }
  updateSession(sessionId, (session) => selectVersion(session, messageId))
  persist(sessionId)
}

/** 继续最后一条未完成的回答：保留原消息与开关，仅将新流的内容追加到原块之后。 */
export const continueReply = (sessionId: string, messageId: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  if (!session || isSessionBusy(sessionId)) {
    return
  }
  const path = getVisibleMessages(session)
  const question = path.at(-2)
  const previous = path.at(-1)
  if (
    question?.role !== 'user' ||
    previous?.role !== 'assistant' ||
    previous.id !== messageId ||
    !canContinueReply(previous)
  ) {
    return
  }
  const mode = previous.mode ?? session.initialMode ?? session.mode ?? 'fast'
  const { rpModel } = useSettings.getState()
  const { thinking, search } = session.modeSettings?.[mode] ?? useSettings.getState()
  const fallbackModel = resolveModeModel(mode, session.rpModel ?? rpModel)
  const reply: AssistantMessage = {
    ...previous,
    mode,
    model: previous.model ?? fallbackModel,
    thinking: previous.thinking ?? thinking,
    search: previous.search ?? search,
    status: 'pending',
    rpContext: undefined,
    stopReason: undefined,
    stopDetails: undefined,
    error: undefined,
  }
  updateReply(sessionId, reply)
  updateSession(sessionId, (s) => ({ ...s, updatedAt: Date.now() }))
  persist(sessionId)
  void streamReply(sessionId, reply, { history: path.slice(0, -2), question, prefix: previous })
}

/** 附件补传失败后重试：保留原回答位置，重新补传并请求 */
export const retryUpload = (sessionId: string, messageId: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  if (!session || isSessionBusy(sessionId)) {
    return
  }
  const path = getVisibleMessages(session)
  const index = path.findIndex((message) => message.id === messageId)
  const question = path[index - 1]
  const previous = path[index]
  if (
    question?.role !== 'user' ||
    previous?.role !== 'assistant' ||
    previous.error?.kind !== 'upload'
  ) {
    return
  }
  const reply: AssistantMessage = { ...previous, status: 'pending', error: undefined }
  updateReply(sessionId, reply)
  persist(sessionId)
  void streamReply(sessionId, reply, { history: path.slice(0, index - 1), question })
}

type Request = {
  history: Message[]
  question: UserMessage
  prefix?: AssistantMessage
  live?: boolean
  recordMemory?: boolean
  onLiveTool?: (activity: LiveToolActivity | null) => void
}
type PreparedRequest = Request & {
  texts?: Map<string, string>
  ocrTexts?: Map<string, string>
  inlineImages?: Map<string, InlineImageBlockParam>
  inlineSources?: Map<string, InlineImage>
  unavailableImages?: Set<string>
}

/**
 * 将 serverId 写回所有引用同一附件的消息。传入 null 会清除超限旧图的 ID，触发补传。
 * 尺寸标记随有效 ID 保存，因为本地保留的是原图，刷新后可以直接复用已检查的上传副本。
 */
const saveServerIds = (sessionId: string, serverIds: ReadonlyMap<string, string | null>) => {
  if (serverIds.size === 0) {
    return
  }
  updateSession(sessionId, (session) => ({
    ...session,
    messages: session.messages.map((message) =>
      message.role === 'user' && message.files.some((file) => serverIds.has(file.id))
        ? {
            ...message,
            files: message.files.map((file) => {
              const serverId = serverIds.get(file.id)
              return serverId === undefined
                ? file
                : { ...file, serverId, imageSizeChecked: file.isImage && serverId !== null }
            }),
          }
        : message
    ),
  }))
  persist(sessionId)
}

/** 把 Pro 模型经 DeepSeek OCR 提取的文字缓存写回会话附件，避免多轮对话与重启后重复识别 */
const saveOcrTexts = (sessionId: string, ocrTexts: Map<string, string>) => {
  if (ocrTexts.size === 0) {
    return
  }
  updateSession(sessionId, (session) => ({
    ...session,
    messages: session.messages.map((message) =>
      message.role === 'user' && message.files.some((file) => ocrTexts.has(file.id))
        ? {
            ...message,
            files: message.files.map((file) =>
              ocrTexts.has(file.id) ? { ...file, ocrText: ocrTexts.get(file.id) } : file
            ),
          }
        : message
    ),
  }))
  persist(sessionId)
}

/**
 * 附件的服务端 id：已有直接用；正在上传的等待同一任务；否则读取本地原件补传。
 * 本地也没有原件（导入的文档附件只有元数据）时返回 null，该附件只展示、不进入请求。
 */
const ensureServerId = async (
  apiKey: string,
  file: FileAttachment,
  pendingBlobs?: Map<string, Blob>
): Promise<string | null> => {
  if (file.serverId) {
    return file.serverId
  }
  const task = useUploads.getState().tasks[file.id]
  if (task?.status === 'done') {
    return task.serverId
  }
  const pending = getPendingUpload(file.id)
  if (pending) {
    return pending
  }
  const blob = pendingBlobs?.get(file.id) ?? (await db.loadFile(file.id))
  if (!blob) {
    return null
  }
  return uploadAttachment(apiKey, file.id, blob, file.name, file.isImage)
}

/** 首次收到回复内容后复用已压缩的副本预传。后台失败不影响本轮，下轮仍能内联。 */
const cacheImageIds = (
  sessionId: string,
  apiKey: string,
  epoch: number,
  images: Map<string, InlineImage>
) => {
  const isCurrent = () =>
    epoch === historyEpoch &&
    apiKey === useSettings.getState().apiKey &&
    !get().importingHistory &&
    !deletingSessions.has(sessionId) &&
    !!getSession(sessionId)
  if (!isCurrent()) {
    return
  }
  for (const [id, image] of images) {
    if (
      getPendingUpload(id) ||
      isImageUploadCoolingDown(id) ||
      useUploads.getState().tasks[id]?.status === 'done'
    ) {
      continue
    }
    const release = retainInlineImage(sessionId, image)
    void uploadAttachment(apiKey, id, image.blob, image.file.name, true, sessionId).then(
      (serverId) => {
        release()
        const task = useUploads.getState().tasks[id]
        if (isCurrent() && task?.status === 'done' && task.serverId === serverId) {
          saveServerIds(sessionId, new Map([[id, serverId]]))
        }
      },
      () => {
        if (!isImageUploadCoolingDown(id)) {
          release()
        }
      }
    )
  }
}

const prepareMediaDescriptions = async (
  sessionId: string,
  messages: Message[],
  signal: AbortSignal
) => {
  const { apiKey, locale } = useSettings.getState()
  const jobs = new Map<string, ReturnType<typeof getMediaToDescribe>[number]>()
  for (const message of [...messages].reverse()) {
    if (message.role === 'user') {
      for (const job of getMediaToDescribe(message)) {
        jobs.set(job.id, job)
      }
    }
  }
  if (!apiKey || jobs.size === 0) {
    return { incomplete: jobs.size > 0 }
  }

  const descriptions = new Map<string, string>()
  const serverIds = new Map<string, string>()
  const blobs = getPendingSessionBlobs(sessionId)
  const epoch = historyEpoch
  for (const job of jobs.values()) {
    if (apiKey !== useSettings.getState().apiKey) {
      break
    }
    try {
      const text = await withAbortDeadline(signal, 30_000, async (deadline) => {
        inheritBilling(signal, deadline)
        const request = async (reupload = false) => {
          const images: FileBlockParam[] = []
          for (const file of job.images) {
            throwIfAborted(deadline)
            const serverId = await waitForAbortable(
              reupload
                ? loadSessionAttachment(sessionId, file.id).then((blob) =>
                    blob && !deadline.aborted
                      ? uploadAttachment(apiKey, file.id, blob, file.name, true)
                      : null
                  )
                : Promise.resolve(serverIds.get(file.id) ?? ensureServerId(apiKey, file, blobs)),
              deadline
            )
            if (!serverId) {
              if (job.kind === 'audio') {
                continue
              }
              return undefined
            }
            if (serverId !== file.serverId) {
              serverIds.set(file.id, serverId)
            }
            images.push({ type: 'image', source: { type: 'file', file_id: serverId } })
          }
          return describeMedia(apiKey, job.kind, images, locale, deadline, job.reference)
        }
        try {
          return await request()
        } catch (error) {
          if (getFileErrorCode(error) || (error instanceof ApiError && error.status === 404)) {
            return request(true)
          }
          throw error
        }
      })
      if (text) {
        descriptions.set(job.id, text)
      }
    } catch (error) {
      throwIfAborted(signal)
      if (error instanceof ApiError && error.status !== undefined &&
        [401, 402, 403, 429].includes(error.status)) {
        break
      }
    }
  }

  throwIfAborted(signal)
  if (epoch !== historyEpoch || get().importingHistory || deletingSessions.has(sessionId) ||
    apiKey !== useSettings.getState().apiKey) {
    return { incomplete: true }
  }
  if (serverIds.size > 0) {
    saveServerIds(sessionId, serverIds)
  }
  if (descriptions.size > 0) {
    updateSession(sessionId, (session) => ({
      ...session,
      messages: session.messages.map((message) => {
        if (message.role !== 'user') {
          return message
        }
        const videoDescription = message.video && descriptions.get(message.video.id)
        if (!videoDescription && !message.files.some((file) => descriptions.has(file.id))) {
          return message
        }
        return {
          ...message,
          files: message.files.map((file) => {
            const description = descriptions.get(file.id)
            return description ? { ...file, description } : file
          }),
          ...(videoDescription && message.video && {
            video: { ...message.video, description: videoDescription },
          }),
        }
      }),
    }))
  }
  return { incomplete: descriptions.size !== jobs.size }
}

/** 用会话里的最新消息替换请求快照：重传前会重置附件的 serverId，快照必须跟着更新 */
const refreshRequest = (sessionId: string, request: Request): Request => {
  const session = getSession(sessionId)
  if (!session) {
    return request
  }
  const byId = new Map(session.messages.map((message) => [message.id, message]))
  const pick = <T extends Message>(message: T): T =>
    (byId.get(message.id) as T | undefined) ?? message
  return {
    history: request.history.map(pick),
    question: pick(request.question),
    prefix: request.prefix,
  }
}

/**
 * 发送前就绪全部附件：
 * - 纯文本附件：本地按编码读出正文并入提问，不再上传为 document 块；
 * - deepseek-v4-pro（无原生识图）：图片与 PDF/Word/PPT 自动调用 DeepSeek OCR 接口提取文字并缓存；
 * - 快速模式：常见静态图片直接随请求发送，其余附件按 Files API 补齐 serverId。
 */
const prepareFiles = async (
  sessionId: string,
  request: Request,
  model: ChatModel,
  signal: AbortSignal,
  includeAudio: boolean,
  useRpContext: boolean,
  allowInlineImages: boolean,
  useMediaDescriptions: boolean
): Promise<PreparedRequest> => {
  const epoch = historyEpoch
  // 服务端判定 file_id 失效时会清掉会话里的 serverId，先用最新消息替换请求快照，
  // 否则快照里仍是旧 id，补传会直接复用它。
  request = refreshRequest(sessionId, request)
  const pendingBlobs = getPendingSessionBlobs(sessionId)
  for (const file of request.question.files) {
    const preview = getAttachmentImagePreview(file.id)
    if (preview) {
      pendingBlobs.set(file.id, preview.file)
    }
  }
  /** 纯文本附件的正文在本地读出后直接并入提问，不再上传为 document */
  let fileHistory = useRpContext ? getRpHistoryForFiles(request.history) : request.history
  const texts = await loadInlineTexts([...fileHistory, request.question], pendingBlobs)
  const apiKey = useSettings.getState().apiKey ?? ''
  const useOcr = model === 'deepseek-v4-pro'
  const prepareUpload = async (file: FileAttachment) => {
    const id = await ensureServerId(apiKey, file, pendingBlobs)
    if (id && !file.serverId) {
      claimUploadCharge(signal, file.id, id)
    }
    return id
  }
  const uploadableFiles = ({ files, video }: UserMessage) => {
    const ignore = includeAudio ? undefined : getAudioSpectrogramIds(files)
    const describedFrames = useMediaDescriptions && video?.description ? new Set(video.frameIds) : undefined
    return files.filter((file) =>
      !file.audio && !ignore?.has(file.id) && !describedFrames?.has(file.id) &&
      !(useMediaDescriptions && file.isImage && file.description)
    )
  }
  let questionFiles = uploadableFiles(request.question)
  const serverIds = new Map<string, string>()
  const ocrTexts = new Map<string, string>()
  let inlineImages: Map<string, InlineImageBlockParam> | undefined
  let inlineSources: Map<string, InlineImage> | undefined
  const unavailableImages = new Set<string>()
  // 停止生成立即生效；上传本身不取消（输入框与其他消息可能共用同一任务），完成后照常写回 serverId
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(getAbortReason(signal)), { once: true })
  })

  if (useOcr) {
    // 收集本轮提问与历史中已缓存的 OCR 文本
    for (const message of [...fileHistory, request.question]) {
      if (message.role !== 'user') {
        continue
      }
      for (const file of uploadableFiles(message)) {
        if (file.ocrText !== undefined) {
          ocrTexts.set(file.id, file.ocrText)
        }
      }
    }
    const ocrTargets = questionFiles.filter(
      (file) => isOcrSupportedAttachment(file) && !ocrTexts.has(file.id)
    )
    const uploadTargets = questionFiles.filter(
      (file) => !texts.has(file.id) && !isTextAttachment(file) && !isOcrSupportedAttachment(file)
    )
    const questionTasks = Promise.allSettled([
      ...ocrTargets.map(async (file) => {
        const blob = pendingBlobs.get(file.id) ?? (await db.loadFile(file.id))
        if (!blob) {
          return
        }
        const text = await recognizeFileText(apiKey, blob, file.name, signal)
        ocrTexts.set(file.id, text)
      }),
      ...uploadTargets.map(async (file) => {
        const serverId = await prepareUpload(file)
        if (serverId) {
          serverIds.set(file.id, serverId)
        }
      }),
    ])
    void questionTasks.then(() => {
      if (epoch === historyEpoch) {
        saveOcrTexts(sessionId, ocrTexts)
        saveServerIds(sessionId, serverIds)
      }
    })
    const results = await Promise.race([questionTasks, aborted])
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) {
      throw failed.reason
    }

    // 历史轮次中缺失 OCR 文本的图片/文档从新到旧逐个补齐，单条失败静默跳过不阻塞本轮
    const pendingHistoryOcr = new Map<string, FileAttachment>()
    const pendingHistoryUpload = new Map<string, FileAttachment>()
    for (const [user] of [...getContextRounds(fileHistory)].reverse()) {
      for (const file of uploadableFiles(user)) {
        if (texts.has(file.id) || isTextAttachment(file)) {
          continue
        }
        if (isOcrSupportedAttachment(file)) {
          if (!ocrTexts.has(file.id) && !pendingHistoryOcr.has(file.id)) {
            pendingHistoryOcr.set(file.id, file)
          }
        } else if (
          !file.serverId &&
          !serverIds.has(file.id) &&
          !pendingHistoryUpload.has(file.id)
        ) {
          pendingHistoryUpload.set(file.id, file)
        }
      }
    }
    for (const file of pendingHistoryOcr.values()) {
      signal.throwIfAborted()
      try {
        const blob = pendingBlobs.get(file.id) ?? (await db.loadFile(file.id))
        if (!blob) {
          continue
        }
        const text = await Promise.race([
          recognizeFileText(apiKey, blob, file.name, signal),
          aborted,
        ])
        ocrTexts.set(file.id, text)
        saveOcrTexts(sessionId, new Map([[file.id, text]]))
      } catch {
        signal.throwIfAborted()
      }
    }
    for (const file of pendingHistoryUpload.values()) {
      signal.throwIfAborted()
      try {
        const serverId = await Promise.race([prepareUpload(file), aborted])
        if (serverId) {
          serverIds.set(file.id, serverId)
          saveServerIds(sessionId, new Map([[file.id, serverId]]))
        }
      } catch {
        signal.throwIfAborted()
      }
    }
  } else {
    // 旧图片超限时先清除 ID，交给下方已有的附件补传流程（补传前自动按长边 4096 压缩）。
    let rounds = getContextRounds(fileHistory)
    const filesToCheck = [
      ...questionFiles,
      ...rounds.flatMap(([user]) => uploadableFiles(user)),
    ]
    const checked = await Promise.race([
      checkImageFileIds(filesToCheck, signal, pendingBlobs),
      aborted,
    ])
    if (checked.size > 0) {
      saveServerIds(sessionId, checked)
      request = refreshRequest(sessionId, request)
      fileHistory = useRpContext ? getRpHistoryForFiles(request.history) : request.history
      rounds = getContextRounds(fileHistory)
      questionFiles = uploadableFiles(request.question)
    }

    if (allowInlineImages) {
      // 当前提问优先。只给进行中的预传一个短等待窗口，慢网时仍可带图追问。
      const candidates = imageTurnAttachments(request.question)
      for (let i = rounds.length - 1; i >= 0; i--) {
        const user = rounds[i][0]
        if (!user.files.some((file) => file.isImage && !file.serverId)) {
          continue
        }
        for (const file of imageTurnAttachments(user)) {
          if (
            !file.serverId &&
            (i === rounds.length - 1 || getPendingUpload(file.id) || isImageUploadCoolingDown(file.id))
          ) {
            candidates.push(file)
          }
        }
      }
      if (candidates.length > 0) {
        const uploads = candidates.map((file) => getPendingUpload(file.id)).filter(Boolean)
        if (uploads.length) {
          await withAbortDeadline(signal, 300, (deadline) =>
            waitForAbortable(Promise.allSettled(uploads), deadline)
          ).catch(() => throwIfAborted(signal))
          // 预传结束时已写回 ID，避免再补传或重复保存同一批历史记录。
          request = refreshRequest(sessionId, request)
          rounds = getContextRounds(request.history)
          questionFiles = uploadableFiles(request.question)
        }
        const tasks = useUploads.getState().tasks
        inlineSources = await Promise.race([
          loadInlineImages(
            candidates.filter((file) => tasks[file.id]?.status !== 'done'),
            (id) => pendingBlobs.get(id) ?? loadSessionAttachment(sessionId, id),
            signal
          ),
          aborted,
        ])
        inlineImages = new Map([...inlineSources].map(([id, image]) => [id, image.block]))
      }
    }

    const uploads = Promise.allSettled(
      questionFiles
        .filter(
          (file) => !inlineImages?.has(file.id) && !texts.has(file.id) && !isTextAttachment(file)
        )
        .map(async (file) => {
          const serverId = await prepareUpload(file)
          if (serverId && serverId !== file.serverId) {
            serverIds.set(file.id, serverId)
          }
        })
    )
    void uploads.then(() => {
      if (epoch === historyEpoch) {
        saveServerIds(sessionId, serverIds)
      }
    })
    const results = await Promise.race([uploads, aborted])
    const failed = results.find((result) => result.status === 'rejected')
    if (failed) {
      throw failed.reason
    }

    const pending = new Map<string, FileAttachment>()
    for (const [user] of rounds.reverse()) {
      for (const file of uploadableFiles(user)) {
        if (
          !file.serverId &&
          !serverIds.has(file.id) &&
          !pending.has(file.id) &&
          !inlineImages?.has(file.id) &&
          !texts.has(file.id) &&
          !isTextAttachment(file)
        ) {
          pending.set(file.id, file)
        }
      }
    }
    // 与上传队列同样限制并发，避免一次读出导入会话中的所有原件。批量写回一次。
    const files = pending.values()
    const restored = new Map<string, string>()
    const worker = async () => {
      for (const file of files) {
        throwIfAborted(signal)
        if (allowInlineImages && file.isImage && isImageUploadCoolingDown(file.id)) {
          unavailableImages.add(file.id)
          continue
        }
        try {
          const serverId = await Promise.race([prepareUpload(file), aborted])
          if (serverId) {
            restored.set(file.id, serverId)
          }
        } catch {
          throwIfAborted(signal)
          if (file.isImage) {
            unavailableImages.add(file.id)
          }
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(pending.size, MAX_CONCURRENT_UPLOADS) }, worker))
    if (epoch === historyEpoch && apiKey === useSettings.getState().apiKey) {
      saveServerIds(sessionId, restored)
    }
  }

  // 用补齐后的会话重新取历史与提问，保证请求里都是最新 serverId / ocrText
  return {
    ...refreshRequest(sessionId, request),
    texts,
    ocrTexts,
    inlineImages,
    inlineSources,
    unavailableImages,
  }
}

const requestBlockFileId = (
  block: Exclude<MessageParam['content'], string>[number] | undefined
): string | undefined =>
  (block?.type === 'image' || block?.type === 'document') && block.source.type === 'file'
    ? block.source.file_id
    : undefined

/** 只处理本次实际发送的附件，RP 摘要覆盖的旧轮次可能已不在请求体里。 */
const rejectedRequestFiles = (body: CreateMessageRequest, errorMessage: string) => {
  const named = extractFileIds(errorMessage)
  if (named.length === 0) {
    const ref = extractMessageContentRef(errorMessage)
    if (ref) {
      const content = body.messages[ref.message]?.content
      const id =
        typeof content !== 'string' ? requestBlockFileId(content?.[ref.content]) : undefined
      if (id) {
        return { ids: new Set([id]), exact: true }
      }
    }
  }
  const namedIds = new Set(named)
  const ids = new Set<string>()
  for (const { content } of body.messages) {
    if (typeof content === 'string') {
      continue
    }
    for (const block of content) {
      const id = requestBlockFileId(block)
      if (id && (namedIds.size === 0 || namedIds.has(id))) {
        ids.add(id)
      }
    }
  }
  return { ids, exact: namedIds.size > 0 }
}

/** 清除失效的 ID 和对应上传任务，下一次准备请求时按本地原件补传。 */
const invalidateServerFiles = (
  sessionId: string,
  targets: ReadonlySet<string>,
  reencodeImages: boolean
) => {
  const localIds = new Set<string>()
  const session = getSession(sessionId)
  if (targets.size === 0 || !session) {
    return localIds
  }
  const messages = session.messages.map((message) => {
    if (message.role !== 'user') {
      return message
    }
    let changed = false
    const files = message.files.map((file) => {
      if (!file.serverId || !targets.has(file.serverId)) {
        return file
      }
      localIds.add(file.id)
      if (reencodeImages && file.isImage) {
        requireImageReencode(file.id)
      }
      changed = true
      return { ...file, serverId: null, imageSizeChecked: false }
    })
    return changed ? { ...message, files } : message
  })
  if (localIds.size > 0) {
    updateSession(sessionId, (current) => ({ ...current, messages }))
    localIds.forEach(cancelUpload)
    persist(sessionId)
  }
  return localIds
}

type AttachmentRecovery =
  | { type: 'reupload' | 'skipHistory'; fileIds: Set<string> }
  | { type: 'reattach'; file: FileAttachment }

const recoverRejectedAttachments = async (
  sessionId: string,
  body: CreateMessageRequest,
  prepared: PreparedRequest,
  error: unknown,
  canReupload: boolean,
  signal: AbortSignal
): Promise<AttachmentRecovery | undefined> => {
  const code = getFileErrorCode(error)
  if (!(error instanceof ApiError) || !code) {
    return
  }
  const { ids, exact } = rejectedRequestFiles(body, error.message)
  if (ids.size === 0) {
    return
  }
  const currentFiles = exact
    ? prepared.question.files.filter((file) => file.serverId && ids.has(file.serverId))
    : []
  if (canReupload) {
    // 原件缺失时保留本轮附件引用，防止再次点生成时按纯文本发送。
    for (const file of currentFiles) {
      const original = await loadSessionAttachment(sessionId, file.id)
      throwIfAborted(signal)
      if (!original) {
        return { type: 'reattach', file }
      }
    }
    const fileIds = invalidateServerFiles(sessionId, ids, code === 'invalidImageData')
    if (fileIds.size > 0) {
      return { type: 'reupload', fileIds }
    }
  }
  if (!exact) {
    return
  }
  if (currentFiles.length > 0) {
    return code === 'invalidImageData' ? undefined : { type: 'reattach', file: currentFiles[0] }
  }
  const fileIds = new Set<string>()
  const matched = new Set<string>()
  for (const message of prepared.history) {
    if (message.role === 'user') {
      for (const file of message.files) {
        if (file.serverId && ids.has(file.serverId)) {
          fileIds.add(file.id)
          matched.add(file.serverId)
        }
      }
    }
  }
  return matched.size === ids.size ? { type: 'skipHistory', fileIds } : undefined
}

const hasPreparedAttachment = (file: FileAttachment, prepared: PreparedRequest) =>
  Boolean(
    file.serverId ||
      prepared.inlineImages?.has(file.id) ||
      prepared.texts?.has(file.id) ||
      prepared.ocrTexts?.has(file.id)
  )

/** 仅替换请求中的历史副本。为纯附件消息补占位，避免连已有回答一起省略。 */
const omitUnavailableHistoryAttachments = (
  prepared: PreparedRequest,
  invalidatedFiles: ReadonlySet<string>,
  omittedHistoryFiles: Set<string>
): PreparedRequest => ({
  ...prepared,
  history: prepared.history.map((message) => {
    if (message.role !== 'user') {
      return message
    }
    const files = message.files.filter((file) => {
      if (omittedHistoryFiles.has(file.id)) {
        return false
      }
      if (invalidatedFiles.has(file.id) && !hasPreparedAttachment(file, prepared)) {
        omittedHistoryFiles.add(file.id)
        return false
      }
      return true
    })
    return files.length === message.files.length
      ? message
      : {
          ...message,
          files,
          content: message.content.trim()
            ? message.content
            : translate('missingHistoryAttachmentPrompt'),
        }
  }),
})

const settleAttachmentUnavailable = (reply: AssistantMessage, file: FileAttachment) =>
  settleReply(reply, 'error', Date.now(), {
    kind: 'upload',
    message: '',
    localMessage: { key: 'reattachUnavailableFile', params: { name: file.name } },
    retryable: false,
  })

/** 重传前的退避等待；停止生成时立即返回，由调用方按已停止收尾 */
const waitForRetry = (attempt: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    function onAbort() {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(
      () => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      },
      FILE_RETRY_BASE_DELAY * 2 ** attempt
    )
    signal.addEventListener('abort', onAbort, { once: true })
  })

const directToolText = (result: ClientToolResultBlock) => {
  if (result.name === 'get_app_guide') {
    return formatGuideAnswer(JSON.parse(result.content)) || translate('toolGuideEmpty')
  }
  if (result.name === 'get_current_time') {
    return `${result.summary} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`
  }
  return `${translate('toolBalanceDone')} ${result.summary ?? ''}`
}

const executeAppGuideTool = (block: ClientToolUseBlock): ClientToolResultBlock => {
  const topic = typeof block.input.topic === 'string' ? block.input.topic.trim() : ''
  if (!topic) {
    return {
      type: 'client_tool_result',
      tool_use_id: block.id,
      name: block.name,
      status: 'failed',
      is_error: true,
      errorCode: 'missing_topic',
      content: JSON.stringify({
        error: 'missing_topic',
        message: 'A feature or setting topic is required',
      }),
    }
  }
  if (isAppGuideOverviewQuery(topic)) {
    return {
      type: 'client_tool_result',
      tool_use_id: block.id,
      name: block.name,
      status: 'done',
      summary: '功能总览',
      content: JSON.stringify({
        query: topic,
        overview: toAppGuideOverview(),
        matches: [],
      }),
    }
  }
  const matches = searchAppGuide(topic, 4).map(toAppGuideMatch)
  return {
    type: 'client_tool_result',
    tool_use_id: block.id,
    name: block.name,
    status: 'done',
    summary: matches.length > 0 ? `${matches.length} 条功能说明` : '未找到相关功能说明',
    content: JSON.stringify({ query: topic, matches }),
  }
}

const balanceErrorCode = (error: unknown) => {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return 'unauthorized'
    }
    if (error.status === 402) {
      return 'insufficient_balance'
    }
    if (error.status === 429) {
      return 'rate_limited'
    }
    if (error.kind === 'network') {
      return 'network'
    }
  }
  return 'unavailable'
}

/** 查询账户余额：只读接口，不产生费用；金额原样回传给模型与时间线。 */
const executeBalanceTool = async (
  block: ClientToolUseBlock,
  signal: AbortSignal,
  apiKey: string | null
): Promise<ClientToolResultBlock> => {
  if (!apiKey) {
    return {
      type: 'client_tool_result',
      tool_use_id: block.id,
      name: block.name,
      status: 'failed',
      is_error: true,
      errorCode: 'missing_api_key',
      content: JSON.stringify({
        error: 'missing_api_key',
        message: 'API key is not configured',
      }),
    }
  }
  try {
    const balance = await fetchAccountBalance(apiKey, signal)
    return {
      type: 'client_tool_result',
      tool_use_id: block.id,
      name: block.name,
      status: 'done',
      summary: formatBalanceSummary(balance),
      content: JSON.stringify({
        is_available: balance.available,
        balances: balance.entries.map((entry) => ({
          currency: entry.currency,
          total_balance: entry.total,
          granted_balance: entry.granted,
          topped_up_balance: entry.toppedUp,
        })),
        fetched_at: new Date().toISOString(),
      }),
    }
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    const code = balanceErrorCode(error)
    return {
      type: 'client_tool_result',
      tool_use_id: block.id,
      name: block.name,
      status: 'failed',
      is_error: true,
      errorCode: code,
      content: JSON.stringify({
        error: code,
        message: error instanceof Error ? error.message : String(error),
      }),
    }
  }
}

type DrawImageInput = {
  stage: 'blockout' | 'refine'
  title: string
  palette: string
  ops: string
  note: string
}

const readDrawImageInput = (input: Record<string, unknown>): DrawImageInput => {
  if (input.stage !== 'blockout' && input.stage !== 'refine') {
    throw new PixelInstructionError('invalid_stage', 'stage must be "blockout" or "refine"')
  }
  const ops = typeof input.ops === 'string' ? input.ops : ''
  if (!ops.trim()) {
    throw new PixelInstructionError('missing_ops', 'ops is empty; pass at least one instruction')
  }
  return {
    stage: input.stage,
    title: typeof input.title === 'string' ? input.title.trim().slice(0, 40) : '',
    palette: typeof input.palette === 'string' ? input.palette : '',
    ops,
    note: typeof input.note === 'string' ? input.note.trim().slice(0, 160) : '',
  }
}

/** 只有当次绘制成功的阶段才能成为后续精修的底稿。 */
const collectImageDraft = (blocks: ReplyBlock[], skipId: string) => {
  const succeeded = new Set(
    blocks.flatMap((block) =>
      block.type === 'client_tool_result' && block.name === 'draw_image' && block.image
        ? [block.tool_use_id]
        : []
    )
  )
  let draft: { palette: string[]; ops: string[]; title: string } | undefined
  for (const block of blocks) {
    if (block.type !== 'tool_use' || block.name !== 'draw_image') {
      continue
    }
    if (block.id === skipId) {
      break
    }
    if (!succeeded.has(block.id)) {
      continue
    }
    const input = readDrawImageInput(block.input)
    if (input.stage === 'blockout') {
      draft = { palette: parsePalette(input.palette), ops: [input.ops], title: input.title }
    } else if (draft) {
      draft.palette.push(...parsePalette(input.palette))
      draft.ops.push(input.ops)
      draft.title = input.title || draft.title
    }
  }
  return draft
}

const hasUnfinishedDrawing = (blocks: ReplyBlock[], requested = false): boolean => {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]
    if (
      (block.type === 'tool_use' || block.type === 'client_tool_result') &&
      block.name === 'draw_image'
    ) {
      return block.type === 'tool_use' || block.status !== 'done' || block.image?.stage !== 'refine'
    }
  }
  return requested
}

const clientToolError = (
  block: ClientToolUseBlock,
  code: string,
  message: string,
  line?: number
): ClientToolResultBlock => ({
  type: 'client_tool_result',
  tool_use_id: block.id,
  name: block.name,
  status: 'failed',
  is_error: true,
  errorCode: code,
  content: JSON.stringify({ error: code, ...(line === undefined ? {} : { line }), message }),
})

/**
 * 本地像素画：第一轮 blockout 出构图，第二轮 refine 在同样的指令序列上叠加修正。
 * 只把渲染报告回传模型，PNG 存在结果块的 image 字段里，不进入上下文。
 */
const executeDrawImageTool = (
  block: ClientToolUseBlock,
  reply: AssistantMessage
): ClientToolResultBlock => {
  let input: DrawImageInput
  try {
    input = readDrawImageInput(block.input)
  } catch (error) {
    if (error instanceof PixelInstructionError) {
      return clientToolError(block, error.code, error.message, error.line)
    }
    throw error
  }

  let previousLines = 0
  try {
    const draft = input.stage === 'refine' ? collectImageDraft(reply.blocks, block.id) : undefined
    if (input.stage === 'refine' && !draft) {
      return clientToolError(
        block,
        'missing_blockout',
        'Complete a successful blockout before refining the picture.'
      )
    }
    const palette = [...(draft?.palette ?? []), ...parsePalette(input.palette)]
    if (palette.length === 0 || palette.length > MAX_PALETTE) {
      return clientToolError(
        block,
        palette.length === 0 ? 'missing_palette' : 'palette_too_large',
        `Provide a palette for blockout and use at most ${MAX_PALETTE} colors across both stages.`
      )
    }
    const previousOps = draft?.ops ?? []
    previousLines = previousOps
      .flatMap((ops) => ops.split(/\r?\n/))
      .filter((line) => line.trim()).length
    const { buffer, stats } = paintPixelArt({ palette, ops: [...previousOps, input.ops] })
    if (stats.subject === 0) {
      return clientToolError(
        block,
        'empty_canvas',
        'the canvas is empty: every pixel still equals the background color'
      )
    }
    const title = input.title || draft?.title
    return {
      type: 'client_tool_result',
      tool_use_id: block.id,
      name: block.name,
      status: 'done',
      summary: title,
      content: JSON.stringify({
        ok: true,
        stage: input.stage,
        ...(title ? { title } : {}),
        canvas: `${PIXEL_WIDTH}x${PIXEL_HEIGHT}`,
        instructions: stats.lines,
        colors_used: stats.colors,
        subject_percent: stats.subject,
        bbox: stats.bbox
          ? [
              stats.bbox.x,
              stats.bbox.y,
              stats.bbox.x + stats.bbox.width - 1,
              stats.bbox.y + stats.bbox.height - 1,
            ]
          : null,
        next:
          input.stage === 'blockout'
            ? 'call draw_image again with stage="refine" and delta instructions only'
            : 'describe the picture in one or two sentences; never paste instructions or coordinates',
      }),
      image: {
        id: createId(),
        stage: input.stage,
        dataUrl: toPngDataUrl(buffer),
        width: PIXEL_WIDTH,
        height: PIXEL_HEIGHT,
        ...(title ? { title } : {}),
      },
    }
  } catch (error) {
    if (error instanceof PixelInstructionError) {
      const line =
        error.line !== undefined && error.line > previousLines
          ? error.line - previousLines
          : undefined
      return clientToolError(block, error.code, error.message, line)
    }
    return clientToolError(
      block,
      'render_failed',
      error instanceof Error ? error.message : String(error)
    )
  }
}

const executeClientTool = async (
  block: ClientToolUseBlock,
  signal: AbortSignal,
  reply: AssistantMessage,
  apiKey: string | null
): Promise<ClientToolResultBlock> => {
  if (block.name === 'draw_image') {
    return executeDrawImageTool(block, reply)
  }
  if (block.name === 'get_app_guide') {
    return executeAppGuideTool(block)
  }
  if (block.name === 'get_balance') {
    return executeBalanceTool(block, signal, apiKey)
  }
  if (block.name === CURRENT_TIME_TOOL.name) {
    if (!useSettings.getState().toolCurrentTimeEnabled) {
      return clientToolError(block, 'permission_denied', 'The current time tool is disabled.')
    }
    const now = new Date()
    const localTime = `${formatDate(now)} ${now.toTimeString().slice(0, 8)}`
    return {
      type: 'client_tool_result',
      tool_use_id: block.id,
      name: block.name,
      status: 'done',
      summary: localTime,
      content: JSON.stringify({
        local_time: localTime,
        time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        utc_offset_minutes: -now.getTimezoneOffset(),
        fetched_at: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      }),
    }
  }
  if (block.name !== 'get_location') {
    return clientToolError(block, 'unsupported_tool', `Unknown tool: ${block.name}`)
  }
  const locationAllowed = () => useSettings.getState().allowAiLocation
  if (!locationAllowed()) {
    return clientToolError(block, 'permission_denied', 'Location access is disabled in the app.')
  }
  try {
    const location = await getCurrentPosition(signal)
    if (!locationAllowed()) {
      return clientToolError(block, 'permission_denied', 'Location access is disabled in the app.')
    }
    const normalizedTs = location.timestamp >= 1_500_000_000_000 ? location.timestamp : Date.now()
    const accuracyMeters =
      location.accuracy !== undefined && location.accuracy > 0
        ? Math.max(1, Math.round(location.accuracy))
        : undefined
    return {
      type: 'client_tool_result',
      tool_use_id: block.id,
      name: block.name,
      status: 'done',
      summary: location.summary,
      content: JSON.stringify({
        latitude: location.latitude,
        longitude: location.longitude,
        ...(accuracyMeters !== undefined ? { accuracy_meters: accuracyMeters } : {}),
        ...(location.approximate ? { approximate: true } : {}),
        ...(location.country ? { country: location.country } : {}),
        ...(location.province ? { province: location.province } : {}),
        ...(location.city ? { city: location.city } : {}),
        ...(location.district ? { district: location.district } : {}),
        ...(location.address ? { address: location.address } : {}),
        timestamp: normalizedTs,
        fetched_at: new Date(normalizedTs).toISOString(),
      }),
    }
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    const code = error instanceof GeolocationError ? error.code : 'unavailable'
    const message = error instanceof Error ? error.message : String(error)
    return {
      type: 'client_tool_result',
      tool_use_id: block.id,
      name: block.name,
      status: 'failed',
      is_error: true,
      errorCode: code,
      content: JSON.stringify({ error: code, message }),
    }
  }
}

const validToolInput = (block: ClientToolUseBlock, schema: ClientToolDefinition['input_schema']) =>
  !block.invalidInput &&
  (schema.required ?? []).every((name) => Object.hasOwn(block.input, name)) &&
  Object.entries(schema.properties).every(
    ([name, { type }]) =>
      !Object.hasOwn(block.input, name) ||
      (type === 'integer'
        ? Number.isSafeInteger(block.input[name])
        : typeof block.input[name] === type)
  )

const discardDraftText = (reply: AssistantMessage): AssistantMessage => ({
  ...reply,
  blocks: reply.blocks.filter((block) => block.type !== 'text' || block.isTemplate),
})

const settleGenerationError = (reply: AssistantMessage, error: unknown) =>
  settleReply(
    reply,
    'error',
    Date.now(),
    error instanceof ApiError
      ? {
          kind: error.kind,
          message: error.message,
          status: error.status,
          localMessage: error.localMessage,
        }
      : { kind: 'protocol', message: error instanceof Error ? error.message : String(error) }
  )

// 在页面仍可见时申请前台服务。Live 切到后台会静音并中断当前回复，沿用原有生命周期。
const streamReply = (
  sessionId: string,
  initial: AssistantMessage,
  request: Request,
  controller = new AbortController()
) => {
  const generate = () => runReply(sessionId, initial, request, controller)
  return request.live ? generate() : withGenerationService(generate)
}

/**
 * 请求并消费流：先补齐附件的 serverId，再发请求；流式增量按动画帧刷新内存，完成、失败或停止后落盘。
 * 补传失败时回复记为 upload 错误，可重试。
 * 文件 ID 失效时优先补传。有明确定位且无法恢复的历史附件可在本次请求中省略一次。
 * 服务端返回客户端 tool_use（如请求真实位置）时执行本地工具，并将 tool_result 回传继续流式生成。
 */
const runReply = async (
  sessionId: string,
  initial: AssistantMessage,
  request: Request,
  controller: AbortController
) => {
  if (!getSession(sessionId)?.title) {
    titleRequests.add(controller)
  }
  set((state) => ({ streaming: { ...state.streaming, [sessionId]: controller } }))
  const settingsSnapshot = useSettings.getState()
  const session = getSession(sessionId)
  const currentMode = session?.mode ?? 'fast'
  const sessionMode = initial.mode ?? session?.initialMode ?? currentMode
  const isRpMode = sessionMode === 'rp'
  const model = initial.model ?? resolveModeModel(sessionMode, session?.rpModel ?? settingsSnapshot.rpModel)
  const isFastModel = sessionMode === 'fast' && model === 'deepseek-flash'
  const pixelPrompt =
    !request.live &&
    !request.prefix &&
    (!isFastModel || settingsSnapshot.toolDrawImageEnabled)
      ? parsePixelArtCommand(request.question.content)
      : undefined
  const pixelCommand = pixelPrompt !== undefined
  const thinking = !pixelCommand && (initial.thinking ?? false)
  const writingLength =
    isFastModel &&
    settingsSnapshot.toolWritingLengthEnabled &&
    !pixelCommand &&
    !request.live &&
    !request.prefix
      ? resolveWritingLength(request.question.content, request.question.writingLength)
      : undefined
  // 写了命令却没给数字时不逼用户重发，只提示格式；本轮按普通回复处理。
  if (
    isFastModel &&
    settingsSnapshot.toolWritingLengthEnabled &&
    !request.live &&
    !request.prefix &&
    !writingLength &&
    request.question.writingLength === undefined &&
    hasWritingLengthCommand(request.question.content)
  ) {
    showToast({ key: 'writingLengthTargetMissing' })
  }
  const rpTurn: RpTurn | undefined = isRpMode ? { summaryAttempted: false } : undefined
  const requestEpoch = historyEpoch
  const turnStartedAt = new Date()
  const includeAudio = isFastModel && !request.live
  const useMediaDescriptions = sessionMode !== 'fast' && !request.live
  const directBalance =
    !isRpMode &&
    (!isFastModel || settingsSnapshot.toolBalanceEnabled) &&
    !pixelCommand &&
    !request.live &&
    !request.prefix &&
    request.question.files.length === 0 &&
    !request.question.video &&
    isBalanceQuery(request.question.content)
  const utility = !request.live && !request.prefix
    ? parseUtilityCommand(request.question.content)
    : undefined
  const manualCompression = utility?.name === 'compress_context'
  const directTool = utility?.name ?? (directBalance ? 'get_balance' : undefined)
  const canReadMemory =
    __BETA__ && !directTool && !pixelCommand && isFastModel && currentMode === 'fast'
  const memoryEligible =
    canReadMemory && !request.live && !request.question.inherited &&
    session !== undefined && isMemorySession(session) &&
    isFastMemoryMessage(session, request.question)
  const readOptionalMemory = async <T>(read: () => Promise<T>) => {
    try {
      return await waitForMemoryStorage(read, controller.signal)
    } catch {
      throwIfAborted(controller.signal)
      return undefined
    }
  }
  const readSessionMemory = () =>
    readOptionalMemory(() => loadActiveSessionMemory(sessionId, request.recordMemory))
  let canReadMemoryTurn = false
  let memoryProfile: MemoryProfile | undefined
  let memorySource: MemorySource | undefined
  let memoryToolTurn: ReturnType<typeof createMemoryToolTurn> | undefined
  let memoryRequest: CreateMessageRequest | undefined
  let fallbackContext: string | undefined
  let fallbackAttempted = false
  if (memoryEligible) {
    noteMemoryActivity(sessionId, true)
  }
  // v4-pro 无原生识图，且服务端不支持 server-side 工具、title 与 latest_reminder 等扩展能力
  const isV4Pro = model === 'deepseek-v4-pro'
  const useOcrForVisual = isV4Pro
  // 本地像素画只由显式像素画命令触发。
  const imageEnabled = !isRpMode && !isV4Pro && pixelCommand
  const bypassOnly = usesBypassSearch(sessionMode) || isV4Pro
  let reply: AssistantMessage = writingLength
    ? { ...initial, prefix: false, writingLength: { ...writingLength, attempt: 1 } }
    : initial
  // 新回复和附件补传重试都受工具总开关约束，保留会话偏好及续写时的历史记录。
  if (manualCompression) {
    reply = { ...reply, search: false, thinking: false, prefix: false }
  } else if (isRpMode && !settingsSnapshot.toolRpBypassSearchEnabled && !request.prefix) {
    reply = { ...reply, search: false }
  }
  const bypassSearch = bypassOnly && !request.prefix && !pixelCommand && reply.search
  let prepared: PreparedRequest = request
  const STREAM_FLUSH_INTERVAL_MS = 50
  const BACKGROUND_SAVE_INTERVAL_MS = 15_000
  let lastBackgroundSave = performance.now()
  let frame = 0
  let flushTimer: ReturnType<typeof setTimeout> | null = null
  let lastFlushAt = 0
  const cancelScheduledFlush = () => {
    cancelAnimationFrame(frame)
    frame = 0
    if (flushTimer !== null) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
  }
  const flush = () => {
    cancelScheduledFlush()
    lastFlushAt = performance.now()
    const visible =
      writingLength || (imageEnabled && hasUnfinishedDrawing(reply.blocks, pixelCommand))
        ? discardDraftText(reply)
        : reply
    updateReply(sessionId, __BETA__ ? presentMemoryTools(visible) : visible)
  }
  const scheduleFlush = () => {
    if (frame !== 0 || flushTimer !== null) {
      return
    }
    const elapsed = lastFlushAt === 0 ? STREAM_FLUSH_INTERVAL_MS : performance.now() - lastFlushAt
    const wait = STREAM_FLUSH_INTERVAL_MS - elapsed
    if (wait <= 0) {
      frame = requestAnimationFrame(flush)
    } else {
      flushTimer = setTimeout(() => {
        flushTimer = null
        frame = requestAnimationFrame(flush)
      }, wait)
    }
  }
  let liveToolActive = false
  const notifyLiveTool = (activity: LiveToolActivity | null) => {
    if (!__BETA__ || !request.onLiveTool) {
      return
    }
    liveToolActive = activity !== null
    request.onLiveTool(activity)
  }
  const publishMemoryToolStep = (step: MemoryToolStepBlock) => {
    if (step.status === 'wip') {
      notifyLiveTool('memory')
    }
    const blocks = [...reply.blocks]
    const index = blocks.findIndex(
      (block) => block.type === 'memory_tool_step' && block.id === step.id
    )
    if (index < 0) {
      blocks.push(step)
    } else {
      blocks[index] = step
    }
    reply = { ...reply, blocks }
    flush()
  }
  const showRpCompaction = (active: boolean) => {
    set((state) => ({
      rpCompacting: active
        ? { ...state.rpCompacting, [sessionId]: reply.id }
        : Object.fromEntries(Object.entries(state.rpCompacting).filter(([id]) => id !== sessionId)),
    }))
  }
  const saveRpSummary = (replyId: string, summary: string) => {
    const active = getSession(sessionId)
    if (
      controller.signal.aborted ||
      requestEpoch !== historyEpoch ||
      get().importingHistory ||
      deletingSessions.has(sessionId) ||
      getStreamController(sessionId) !== controller ||
      !active
    ) {
      return false
    }
    const branch = getVisibleMessages(active)
    const boundary = branch.findIndex(
      (message) => message.id === replyId && message.role === 'assistant'
    )
    const questionIndex = branch.findIndex((message) => message.id === request.question.id)
    // 回复结束时，本轮也可以成为摘要边界。随最终回复一起写入，避免被草稿覆盖。
    if (replyId === reply.id && branch.at(-1)?.id === replyId && reply.status === 'done') {
      reply = { ...reply, rpSummary: summary }
      return true
    }
    if (boundary < 0 || boundary >= questionIndex) {
      return false
    }
    if (manualCompression) {
      // 命令回复自身就是摘要边界，随 rpCompaction 一起落盘。
      return branch.at(-1)?.id === reply.id
    }
    updateSession(sessionId, (session) => ({
      ...session,
      messages: session.messages.map((message) =>
        message.id === replyId && message.role === 'assistant'
          ? { ...message, rpSummary: summary }
          : message
      ),
    }))
    persist(sessionId)
    return true
  }
  // Shared by the main request, tool retries and RP summaries for this turn only.
  const converted = new Map<string, string>()
  const approvedSkips = new Set<string>()
  const fitDocuments = async (messages: MessageParam[]) => {
    const files = new Map<string, FileAttachment>()
    for (const message of [...prepared.history, prepared.question]) {
      if (message.role !== 'user') {
        continue
      }
      for (const file of message.files) {
        if (!file.serverId || file.isImage || file.audio) {
          continue
        }
        files.set(file.serverId, file)
        if (file.ocrText?.trim()) {
          converted.set(file.serverId, file.ocrText)
        }
      }
    }
    const plan = documentPlan(messages, (id) => {
      const file = files.get(id)
      if (converted.has(id)) {
        return 'cached'
      }
      return file && !approvedSkips.has(id) && isOcrSupportedAttachment(file) ? 'ocr' : 'other'
    })
    if (!plan) {
      return messages
    }
    recordDiagnostic('document_limit', 0, 0, {
      sessionTag: sessionTag(sessionId), documents: plan.total, duplicates: plan.duplicates,
      action: 'chat',
    })
    const { signal } = controller
    throwIfAborted(signal)
    const missing = plan.skipped.filter((id) => !approvedSkips.has(id))
    const prompts = [
      plan.recognize && translate('documentOcrConfirm', { count: plan.recognize }),
      missing.length && translate('documentSkipConfirm', {
        names: missing.map((id) => files.get(id)?.name ?? '?').join('、'),
      }),
    ].filter(Boolean)
    if (prompts.length && !(await confirmDocuments(prompts.join('\n\n'), signal))) {
      throw new ApiError('protocol', { key: 'documentLimitCancelled' })
    }
    throwIfAborted(signal)
    const replacements = new Map<string, string>()
    const changes = new Map<string, string>()
    const unreadable: string[] = []
    let progress = 0
    try {
      for (const id of plan.inline) {
        const file = files.get(id)
        if (!file) {
          throw new ApiError('protocol', { key: 'documentTextMissing', params: { name: '?' } })
        }
        let text = converted.get(id)
        if (!text) {
          const blob = await loadSessionAttachment(sessionId, file.id)
          throwIfAborted(signal)
          showToast({ key: 'documentOcrProgress', params: { current: ++progress, total: plan.recognize } })
          text = blob ? await recognizeFileText(settingsSnapshot.apiKey ?? '', blob, file.name, signal) : ''
          throwIfAborted(signal)
          if (!text.trim()) {
            unreadable.push(id)
            continue
          }
          converted.set(id, text)
          changes.set(file.id, text)
        }
        replacements.set(id, `【文档 OCR：${file.name}】\n${text}`)
      }
    } finally {
      if (changes.size && requestEpoch === historyEpoch && !signal.aborted && getSession(sessionId)) {
        saveOcrTexts(sessionId, changes)
      }
    }
    if (unreadable.length) {
      const names = unreadable.map((id) => files.get(id)?.name ?? '?').join('、')
      if (!(await confirmDocuments(translate('documentUnreadable', { names }), signal))) {
        throw new ApiError('protocol', { key: 'documentLimitCancelled' })
      }
      throwIfAborted(signal)
    }
    const skipped = [...plan.skipped, ...unreadable]
    recordDiagnostic('document_ready', 0, 0, {
      action: 'chat', sessionTag: sessionTag(sessionId), documents: plan.total,
      duplicates: plan.duplicates, converted: replacements.size, skipped: skipped.length,
    })
    for (const id of skipped) {
      approvedSkips.add(id)
      replacements.set(id, `【文档：${files.get(id)?.name ?? '?'}｜本次未发送正文】`)
    }
    return replaceDocuments(messages, replacements, (id) =>
      `【重复附件：${files.get(id)?.name ?? '?'}，参见首次引用】`
    )
  }
  const rpCompactionOptions = {
    fitDocuments,
    signal: controller.signal,
    percent: settingsSnapshot.rpCompressionPercent,
    showCompaction: showRpCompaction,
    saveSummary: saveRpSummary,
  }
  const compressHistory = (history: Message[], turn: RpTurn, manual: boolean) => {
    const prompt = buildRpPrompt({
      history,
      model,
      thinking: false,
      texts: prepared.texts,
      ocrTexts: prepared.ocrTexts,
    })
    return prepareRpTurn({
      apiKey: settingsSnapshot.apiKey ?? '',
      body: {
        model,
        system: buildRpSystem(settingsSnapshot.rpSystemPrompt),
        messages: prompt.messages,
        thinking: { type: thinking ? 'enabled' : 'disabled' },
      },
      prompt,
      turn,
      manual,
      prefillLength: 0,
      ...rpCompactionOptions,
    })
  }
  const finishBilling = beginBilling(controller.signal, initial, request.prefix)
  for (const file of request.question.files) {
    if (file.serverId) {
      claimUploadCharge(controller.signal, file.id, file.serverId)
    }
  }
  streamFlushes.set(sessionId, () => {
    flush()
    lastBackgroundSave = lastFlushAt
  })
  if (writingLength) {
    flush()
  }

  try {
    if (utility) {
      const error = utilityCommandError(
        utility,
        sessionMode,
        settingsSnapshot,
        Boolean(request.question.files.length || request.question.video)
      )
      if (error) {
        throw new ApiError('protocol', { key: error })
      }
    }
    if (pixelCommand) {
      if (!isFastModel) {
        throw new ApiError('protocol', { key: 'pixelArtFastOnly' })
      }
      if (!pixelPrompt) {
        throw new ApiError('protocol', { key: 'pixelArtPromptMissing' })
      }
      reply = { ...reply, thinking: false, search: false }
    } else if (
      !request.live &&
      !request.prefix &&
      !directTool &&
      (!isFastModel || settingsSnapshot.toolImageGenerationEnabled)
    ) {
      const hasImageAttachments = imageTurnAttachments(request.question).length > 0
      const command = parseImageCommand(request.question.content, hasImageAttachments)
      if (command || (isFastModel && requestsCloudImage(
        request.question.content, hasImageAttachments
      ))) {
        const previousReply = reply
        const call: ClientToolUseBlock = {
          type: 'tool_use', name: IMAGE_GENERATION_TOOL, id: createId(), input: {},
        }
        const report: ReportImageProgress = (progress) => {
          if (!controller.signal.aborted) {
            reply = {
              ...initial,
              status: 'streaming',
              prefix: false,
              thinking: false,
              search: false,
              blocks: [call],
              imageGeneration: { phase: 'checking', ...reply.imageGeneration, ...progress },
            }
            flush()
          }
        }
        if (command) {
          report({ phase: 'checking' })
        }
        if (!isFastModel) {
          throw new ApiError('protocol', { key: 'imageGenerationFastOnly' })
        }
        const result = await runImageTurn({
          question: request.question,
          history: request.history,
          command,
          textKey: settingsSnapshot.apiKey,
          loadFile: (id) => loadSessionAttachment(sessionId, id),
          report,
          signal: controller.signal,
        }).catch((error: unknown) => {
          if (reply === previousReply) {
            report({ phase: 'checking' })
          }
          throw error
        })
        throwIfAborted(controller.signal)
        if (result) {
          const fileId = createId()
          pendingFiles.set(sessionId, [
            ...(pendingFiles.get(sessionId) ?? []), { id: fileId, blob: result.blob },
          ])
          reply = settleReply({
            ...reply,
            blocks: [...reply.blocks, {
              type: 'client_tool_result',
              name: IMAGE_GENERATION_TOOL,
              tool_use_id: call.id,
              status: 'done',
              content: '',
              cloudImage: {
                fileId, provider: result.model.provider, model: result.model.id,
                mimeType: result.mimeType, width: result.width, height: result.height,
                size: result.blob.size,
              },
            }],
            stopReason: 'end_turn',
          }, 'done', Date.now())
          const title = buildLocalTitle(
            command ? { ...request.question, content: command.prompt } : request.question
          )
          updateSession(sessionId, (session) => session.title ? session : { ...session, title })
          return reply
        }
        if (reply.imageGeneration) {
          reply = {
            ...previousReply,
            imageGeneration: { ...reply.imageGeneration, chatFallback: true },
          }
          flush()
        }
      }
    }
    if (directTool && directTool !== 'compress_context') {
      const call: ClientToolUseBlock = {
        type: 'tool_use',
        name: directTool,
        id: createId(),
        input: utility?.topic ? { topic: utility.topic } : {},
      }
      reply = {
        ...reply,
        model: null,
        thinking: false,
        search: false,
        prefix: false,
        blocks: [call],
      }
      flush()
      try {
        const result = await executeClientTool(call, controller.signal, reply, settingsSnapshot.apiKey)
        throwIfAborted(controller.signal)
        reply = settleReply(
          {
            ...reply,
            stopReason: 'end_turn',
            blocks:
              result.status === 'done'
                ? [
                    result,
                    {
                      type: 'text',
                      text: directToolText(result),
                    },
                  ]
                : [call, result],
          },
          'done',
          Date.now()
        )
        autoReadReply(sessionId, reply)
      } catch (error) {
        if (!controller.signal.aborted) {
          throw error
        }
        reply = settleReply(reply, 'stopped', Date.now())
      }
      updateSession(sessionId, (session) =>
        session.title ? session : { ...session, title: buildLocalTitle(request.question) }
      )
      return reply
    }
    let initialSource: MemorySource | undefined
    if (canReadMemory) {
      const sessionMemory = await readSessionMemory()
      canReadMemoryTurn = sessionMemory?.readable ?? false
      initialSource = sessionMemory?.source
      if (canReadMemoryTurn) {
        const profile = await readOptionalMemory(loadMemoryProfile)
        memoryProfile = profile
        const memoryExcludeId = session?.liveMemory?.sourceId ?? sessionId
        if (
          profile?.enabled &&
          !request.prefix &&
          (await readOptionalMemory(() => hasMemorySources(profile, memoryExcludeId)))
        ) {
          memoryToolTurn = createMemoryToolTurn(memoryExcludeId, profile.epoch)
        }
      }
    }
    if (memoryEligible) {
      const savedConsent = request.question.memoryConsent
      if (
        memoryProfile?.enabled &&
        (request.recordMemory || savedConsent?.epoch === memoryProfile.epoch)
      ) {
        const source =
          initialSource ?? (await readOptionalMemory(() => loadSessionMemory(sessionId)))
        if (
          source?.enabled &&
          (request.recordMemory || savedConsent?.sourceRevision === source.revision)
        ) {
          memorySource = source
          if (request.recordMemory) {
            const memoryConsent = { epoch: memoryProfile.epoch, sourceRevision: source.revision }
            updateSession(sessionId, (session) => ({
              ...session,
              messages: session.messages.map((message) =>
                message.role === 'user' && message.id === request.question.id
                  ? { ...message, memoryConsent }
                  : message
              ),
            }))
          }
        }
      }
    }
    let toolRound = 0
    let retriedDrawing = false
    /** 旁路搜索注入文本；附件重传重试时沿用首轮结果，不重复搜索 */
    let searchContext: string | undefined
    let searchPlanned = false
    let mediaPrepared = false
    let allowInlineImages = isFastModel
    const invalidatedFiles = new Set<string>()
    const omittedHistoryFiles = new Set<string>()
    let notifiedOmission = false
    for (let attempt = 0; ; attempt += 1) {
      /** 附件补齐或 OCR 前出错属于预处理失败，主对话请求还没有发出 */
      let preparing = toolRound === 0
      let receivedContent = false
      let offeredMemory = false
      let combination: string | undefined
      let sentBody: CreateMessageRequest | undefined
      try {
        if (toolRound === 0) {
          if (!request.live) {
            if (useMediaDescriptions && !mediaPrepared && session?.initialMode !== undefined) {
              mediaPrepared = true
              const history = rpTurn ? getRpHistoryForFiles(request.history) : request.history
              const crossModeHistory = [...history, request.question].filter((message) =>
                (message.mode ?? session.initialMode) !== sessionMode
              )
              await prepareMediaDescriptions(sessionId, crossModeHistory, controller.signal)
            }
            prepared = await prepareFiles(
              sessionId,
              request,
              model,
              controller.signal,
              includeAudio,
              Boolean(rpTurn),
              allowInlineImages,
              useMediaDescriptions
            )
          }
          prepared.unavailableImages?.forEach((id) => omittedHistoryFiles.add(id))
          if (invalidatedFiles.size > 0 || omittedHistoryFiles.size > 0) {
            throwIfAborted(controller.signal)
            const unavailable = prepared.question.files.find(
              (file) => invalidatedFiles.has(file.id) && !hasPreparedAttachment(file, prepared)
            )
            if (unavailable) {
              reply = settleAttachmentUnavailable(reply, unavailable)
              break
            }
            prepared = omitUnavailableHistoryAttachments(
              prepared,
              invalidatedFiles,
              omittedHistoryFiles
            )
          }
          if (pixelCommand) {
            prepared = { ...prepared, question: { ...prepared.question, content: pixelPrompt } }
          }
          preparing = false
          if (manualCompression && rpTurn) {
            const { compaction } = await compressHistory(prepared.history, rpTurn, true)
            // 仅显示时间线，不生成正文，不把命令作为剧情回传，也不再触发本轮自动压缩。
            reply = settleReply(
              { ...reply, stopReason: 'end_turn', rpCompaction: compaction },
              'done',
              Date.now()
            )
            return reply
          }
          // 附件就绪后获取本轮信息；续写沿用原回答快照，重新生成的快照独立保存。
          const latestReminder = prepared.prefix
            ? prepared.prefix.latestReminder
            : isV4Pro
              ? undefined
              : createLatestReminder(
                  {
                    locale: settingsSnapshot.locale,
                    location: settingsSnapshot.locationEnabled ? settingsSnapshot.location : null,
                  },
                  turnStartedAt
                )
          reply = { ...reply, latestReminder }
          // 只进草稿槽，收尾时随整段回复一起落盘；这里再写一次是整段会话的重复克隆。
          updateReply(sessionId, reply)
          const linkUrls =
            isV4Pro && !isRpMode && !searchPlanned && !prepared.prefix
              ? getRequestedPageUrls(prepared.question.content)
              : []
          let openedUrls: string[] = []
          if (linkUrls.length > 0) {
            searchPlanned = !bypassSearch || !requestsWebSearch(prepared.question.content)
            const reading = await readLinkedPages(
              useSettings.getState().apiKey ?? '',
              linkUrls,
              controller.signal,
              (block) => {
                reply = { ...reply, blocks: [...reply.blocks, block] }
                updateReply(sessionId, reply)
              }
            )
            searchContext = reading.context
            openedUrls = reading.openedUrls
          }
          // 仅在确认需要联网后搜索，沿用现有引用展示与上下文注入。
          if (
            bypassSearch &&
            !searchPlanned &&
            (reply.blocks.length === 0 || linkUrls.length > 0) &&
            prepared.question.content.trim()
          ) {
            searchPlanned = true
            const questionText = prepared.question.content
            const attachmentContext = [buildSearchAttachmentContext(prepared), searchContext]
              .filter(Boolean)
              .join('\n\n')
            const searchApiKey = useSettings.getState().apiKey ?? ''
            const query = await planSearchQuery(
              searchApiKey,
              questionText,
              attachmentContext,
              controller.signal
            ).catch((error: unknown) => {
              if (controller.signal.aborted) {
                throw error
              }
              return null
            })
            if (query !== null) {
              const toolUseId = `bypass-search-${createId()}`
              reply = {
                ...reply,
                blocks: [
                  ...reply.blocks,
                  {
                    type: 'server_tool_use',
                    id: toolUseId,
                    name: 'deepseek_web_search',
                    input: { action: 'search', queries: [query] },
                    caller: { type: 'direct' },
                    kind: 'search',
                  },
                ],
              }
              updateReply(sessionId, reply)
              let results: SearchApiResult[] | null = null
              try {
                results = dedupeSearchResults(
                  await searchWeb(
                    searchApiKey,
                    { query, oriQuestion: truncateSearchQuery(questionText) },
                    controller.signal
                  ),
                  openedUrls
                )
              } catch (error) {
                if (controller.signal.aborted) {
                  throw error
                }
                // 搜索失败：结果块记错误项展示「暂不可用」，请求继续（无搜索上下文）
              }
              reply = {
                ...reply,
                blocks: [
                  ...reply.blocks,
                  {
                    type: 'web_search_tool_result',
                    tool_use_id: toolUseId,
                    content: results
                      ? results.map((item) => ({
                          type: 'web_search_result' as const,
                          title: item.title,
                          url: item.url,
                          snippet: item.snippet,
                          site_icon: item.site_icon,
                          site_name: item.site_name,
                          encrypted_content: '',
                          page_age: item.date,
                        }))
                      : [
                          {
                            type: 'web_search_tool_result_error' as const,
                            error_code: 'unavailable' as const,
                          },
                        ],
                    kind: 'search' as const,
                  },
                ],
              }
              updateReply(sessionId, reply)
              if (results && results.length > 0) {
                const context = buildSearchContext(
                  results,
                  settingsSnapshot.locale,
                  openedUrls.length + 1
                )
                searchContext = [searchContext, context].filter(Boolean).join('\n\n')
              }
            }
          }
        }
        const sessionReadable = canReadMemoryTurn && (await readSessionMemory())?.readable
        const currentMemory =
          sessionReadable && memoryProfile?.enabled
            ? await readOptionalMemory(loadMemoryProfile)
            : undefined
        let activeMemory =
          currentMemory?.enabled && currentMemory.epoch === memoryProfile?.epoch
            ? currentMemory
            : undefined
        const evidenceIsCurrent = Boolean(
          activeMemory &&
          (!memoryToolTurn ||
            (await validateMemoryToolHits(memoryToolTurn, controller.signal).catch(() => false)))
        )
        const makeMessages = (includeHistory = evidenceIsCurrent) =>
          toRequestMessages(
            prepared.history,
            prepared.question,
            prepared.prefix,
            thinking,
            reply.latestReminder,
            toolRound > 0
              ? memoryToolTurn && !includeHistory
                ? hideMemoryToolResults(reply)
                : reply
              : undefined,
            {
              texts: prepared.texts,
              ocrTexts: prepared.ocrTexts,
              inlineImages: prepared.inlineImages,
              omitServerTools: isRpMode,
              omitLatestReminder: isV4Pro,
              useOcrForVisual,
              includeVideo: sessionMode === 'fast' && !request.live,
              includeAudio,
              useMediaDescriptions,
              searchContext: [searchContext, includeHistory ? fallbackContext : undefined]
                .filter(Boolean)
                .join('\n\n'),
            }
          )
        const rpPrompt =
          rpTurn &&
          buildRpPrompt({
            history: prepared.history,
            question: prepared.question,
            prefix: prepared.prefix,
            latestReminder: reply.latestReminder,
            model,
            thinking,
            texts: prepared.texts,
            ocrTexts: prepared.ocrTexts,
            searchContext,
          })
        const { messages, hasVideoContext } = rpPrompt
          ? { messages: rpPrompt.messages, hasVideoContext: false }
          : makeMessages()
        const currentSettings = useSettings.getState()
        const { apiKey } = currentSettings
        const modeSystemPrompt = getModeSystemPrompt(sessionMode, currentSettings)
        const accountState = useMockAccount.getState()
        const nicknamePrompt =
          sessionMode === 'fast' || sessionMode === 'expert'
            ? buildNicknamePrompt(accountState.nickname, accountState.useNicknameInReply)
            : ''
        const videoPrompt = hasVideoContext ? FAST_VIDEO_PROMPT : ''
        const livePrompt = request.live ? FAST_LIVE_PROMPT : ''
        const systemPrompt = [modeSystemPrompt.trim(), nicknamePrompt, videoPrompt, livePrompt]
          .filter(Boolean)
          .join('\n\n')
        // RP 和 v4-pro 走各自的对话路径，像素画命令单独声明绘图工具。
        const serverToolsAllowed = !bypassOnly && !pixelCommand
        const hasLink =
          serverToolsAllowed &&
          (!isFastModel || currentSettings.toolReadLinkEnabled) &&
          LINK_PATTERN.test(prepared.question.content)
        const searchEnabled = serverToolsAllowed && (initial.search ?? false)
        // 让模型自主调用客户端工具时需要深度思考，智能搜索独立开关。
        const clientToolsAllowed = serverToolsAllowed && thinking
        const currentTimeEnabled =
          clientToolsAllowed && isFastModel && !request.live && currentSettings.toolCurrentTimeEnabled
        const balanceAllowed = !isFastModel || currentSettings.toolBalanceEnabled
        const balanceEnabled = clientToolsAllowed && balanceAllowed
        const balancePrompt = isRpMode
          ? ''
          : balanceEnabled
            ? BALANCE_TOOL_PROMPT
            : balanceAllowed
              ? BALANCE_TOOL_UNAVAILABLE_PROMPT
              : ''
        const appGuideAllowed = !isFastModel || currentSettings.toolAppGuideEnabled
        const guideContext =
          isRpMode || pixelCommand || !appGuideAllowed
            ? ''
            : buildAppGuideContext(prepared.question.content)
        const guideEnabled = clientToolsAllowed && Boolean(guideContext)
        // 普通对话无需声明本地绘图工具。
        const imagePrompt = isRpMode ? '' : imageEnabled ? DRAW_IMAGE_PROMPT : ''
        // 无法主动调用工具时，直接提供命中的内置文档。
        const guidePrompt = guideEnabled
          ? APP_GUIDE_TOOL_PROMPT
          : guideContext
            ? `${APP_GUIDE_CONTEXT_PROMPT}\n\n${guideContext}`
            : ''
        const safety = safetyCheck(isRpMode)
        const tools = pixelCommand
          ? [DRAW_IMAGE_TOOL]
          : requestTools({
              search: searchEnabled,
              hasLink,
              location: clientToolsAllowed && currentSettings.allowAiLocation,
              balance: balanceEnabled,
              appGuide: guideEnabled,
              currentTime: currentTimeEnabled,
            })
        const drawingPending = imageEnabled && hasUnfinishedDrawing(reply.blocks, pixelCommand)
        // DeepSeek accepts a named client tool in non-thinking mode.
        const toolChoice: CreateMessageRequest['tool_choice'] =
          toolRound >= MAX_TOOL_ROUNDS || (pixelCommand && !drawingPending)
            ? { type: 'none' }
            : pixelCommand
              ? { type: 'tool', name: DRAW_IMAGE_TOOL.name }
              : undefined
        // RP 模式省略服务端 title（避免触发单条 32K 限制），v4-pro 不支持服务端 title，
        // 两者首轮结束后均写本地兜底标题
        const askTitle = titleRequests.has(controller) && serverToolsAllowed
        const baseSystem = buildRequestSystem(systemPrompt, {
          isRpMode,
          now: turnStartedAt,
          search: searchEnabled,
          hasLink,
          currentTime: currentTimeEnabled,
          balance: balancePrompt,
          guide: guidePrompt,
          draw:
            drawingPending && retriedDrawing
              ? imagePrompt + '\n\n' + DRAW_IMAGE_REPAIR_PROMPT
              : imagePrompt,
        })
        let body: CreateMessageRequest = {
          model,
          system: prependGlobalMemory(baseSystem, activeMemory),
          messages,
          thinking: { type: thinking ? 'enabled' : 'disabled' },
          ...(safety ? { safety_check: safety } : {}),
          ...(tools.length > 0 ? { tools } : {}),
          ...(toolChoice && { tool_choice: toolChoice }),
          ...(askTitle ? { title: { enabled: true } } : {}),
        }
        if (rpTurn && rpPrompt) {
          const ready = await prepareRpTurn({
            apiKey: apiKey ?? '',
            body,
            prompt: rpPrompt,
            turn: rpTurn,
            prefillLength: prepared.prefix ? getReplyText(prepared.prefix).length : 0,
            ...rpCompactionOptions,
          })
          body = ready.body
          // 只沿当前分支承接最近一轮 RP 的结果，不从其他会话或兄弟版本取记录。
          let compaction = ready.compaction ?? reply.rpCompaction
          for (let i = rpPrompt.rounds.length - 1; !compaction && i >= 0; i--) {
            const previous = rpPrompt.rounds[i].reply
            if (previous.mode === 'rp') {
              compaction = previous.rpNextCompaction
              break
            }
          }
          reply = {
            ...reply,
            rpContext: ready.sample,
            ...(compaction && { rpCompaction: compaction }),
          }
          flush()
        }
        if (
          memoryToolTurn &&
          evidenceIsCurrent &&
          toolRound < MAX_TOOL_ROUNDS &&
          (memoryToolTurn.searches < 2 || memoryToolTurn.reads < 2)
        ) {
          combination = memoryToolCombination(body)
          if (!clientToolsAllowed || requiresMemoryToolFallback(combination)) {
            if (
              !fallbackAttempted &&
              toolRound === 0 &&
              apiKey &&
              (await readSessionMemory())?.readable
            ) {
              fallbackAttempted = true
              const recalled = await recallWithFallback(
                memoryToolTurn,
                prepared.question.content,
                prepared.history
                  .slice(-2)
                  .map((message) =>
                    message.role === 'user'
                      ? message.content
                      : omitDisplayOnlyMath(getReplyText(message), message.blocks)
                  )
                  .join('\n'),
                apiKey,
                controller.signal,
                publishMemoryToolStep
              ).catch((error: unknown) => {
                if (controller.signal.aborted) {
                  throw error
                }
                return undefined
              })
              if (
                recalled &&
                (await validateMemoryToolHits(memoryToolTurn, controller.signal).catch(() => false))
              ) {
                fallbackContext = recalled.context
                body.messages = makeMessages().messages
              }
            }
          } else if (!fallbackAttempted) {
            offeredMemory = true
            body.tools = [...tools, ...memoryTools]
          }
        }
        body.messages = await fitDocuments(body.messages)
        throwIfAborted(controller.signal)
        if (activeMemory) {
          const [latest, latestSession] = await Promise.all([
            readOptionalMemory(loadMemoryProfile),
            readSessionMemory(),
          ])
          if (!latest?.enabled || latest.epoch !== activeMemory.epoch || !latestSession?.readable) {
            activeMemory = undefined
            offeredMemory = false
            body.system = baseSystem
            body.messages = await fitDocuments(makeMessages(false).messages)
            body.tools = tools.length > 0 ? tools : undefined
          }
        }
        memoryRequest =
          memoryEligible && activeMemory && toolRound === 0 && !fallbackContext ? body : undefined
        const responseStart = reply.blocks.length
        const failToolCall = (): never => {
          reply = { ...reply, blocks: reply.blocks.slice(0, responseStart) }
          throw new ApiError('protocol', { key: 'toolCallIncomplete' })
        }
        reply = { ...reply, stopReason: undefined, stopDetails: undefined }
        const messageBody = writingLength
          ? { ...body, system: `${body.system}\n\n${buildWritingLengthPrompt(writingLength)}` }
          : body
        sentBody = messageBody
        if (!notifiedOmission && omittedHistoryFiles.size > 0) {
          notifiedOmission = true
          showToast({
            key: 'historyAttachmentsOmitted',
            params: { count: omittedHistoryFiles.size },
          })
        }
        const events = streamMessage(
          apiKey ?? '',
          messageBody,
          controller.signal,
          toolRound > 0 ? 'toolReply' : request.prefix ? 'continue' : request.live ? 'live' : 'chat',
          canStructureThinking(settingsSnapshot.structuredThinking, sessionMode)
        )
        const blockIndexes = new Map<number, number>()
        try {
          for await (const event of events) {
            if (
              !receivedContent &&
              event.type === 'content_block_start' &&
              toolRound === 0 &&
              apiKey &&
              prepared.inlineSources?.size &&
              !controller.signal.aborted
            ) {
              cacheImageIds(sessionId, apiKey, requestEpoch, prepared.inlineSources)
            }
            receivedContent ||= event.type === 'content_block_start'
            if (event.type === 'content_block_start') {
              const previous = blockIndexes.get(event.index)
              if (
                previous !== undefined &&
                (event.content_block.type === 'tool_use' ||
                  reply.blocks[previous]?.type === 'tool_use')
              ) {
                failToolCall()
              }
            }
            if (__BETA__ && event.type === 'content_block_start' && request.onLiveTool) {
              const { content_block: block } = event
              if (block.type === 'server_tool_use') {
                notifyLiveTool(block.input.action === 'read_link' ? 'read_link' : 'search')
              } else if (
                block.type === 'tool_use' &&
                body.tool_choice?.type !== 'none' &&
                body.tools?.some((tool) => 'input_schema' in tool && tool.name === block.name)
              ) {
                if (isMemoryTool(block.name)) {
                  notifyLiveTool('memory')
                } else if (block.name === 'get_location') {
                  notifyLiveTool('location')
                } else if (block.name === 'get_balance') {
                  notifyLiveTool('balance')
                } else if (block.name === 'get_app_guide') {
                  notifyLiveTool('guide')
                } else if (block.name === 'draw_image') {
                  notifyLiveTool('image')
                }
              } else if (block.type === 'text' && liveToolActive) {
                notifyLiveTool(null)
              }
            }
            if (
              event.type === 'message_delta' &&
              (event.delta.stop_reason === 'end_turn' || event.delta.stop_reason === 'max_tokens') &&
              event.delta.title?.trim() &&
              titleRequests.has(controller) &&
              !controller.signal.aborted &&
              !get().importingHistory
            ) {
              const title = event.delta.title.trim()
              updateSession(sessionId, (session) => (session.title ? session : { ...session, title }))
              titleRequests.delete(controller)
            }
            reply = applyEvent(reply, event, Date.now(), blockIndexes)
            if (rpTurn && reply.rpContext) {
              const usage =
                event.type === 'message_start'
                  ? event.message.usage
                  : event.type === 'message_delta'
                    ? event.usage
                    : undefined
              const input = usage && actualRpInput(usage)
              if (input !== undefined) {
                reply = { ...reply, rpContext: { ...reply.rpContext, inputTokens: input } }
              }
            }
            if (document.visibilityState === 'hidden') {
              // 后台无须逐个增量重绘。仅在收到新数据时定期存盘，避免进程被回收丢掉整段回复。
              if (performance.now() - lastBackgroundSave >= BACKGROUND_SAVE_INTERVAL_MS) {
                flush()
                lastBackgroundSave = lastFlushAt
                commitDraftReplies(sessionId)
                persist(sessionId)
              }
            } else {
              scheduleFlush()
            }
          }
        } catch (error) {
          throwIfAborted(controller.signal)
          if (!(error instanceof ApiError) || error.kind !== 'interrupted') {
            throw error
          }
          // 只有已收到结束原因的非工具回复可以缺省 message_stop。
          if (
            reply.stopReason === 'tool_use' ||
            reply.blocks.slice(responseStart).some((block) => block.type === 'tool_use')
          ) {
            failToolCall()
          }
          if (!reply.stopReason) {
            throw error
          }
        }
        flush()
        if (controller.signal.aborted) {
          reply = settleReply(reply, 'stopped', Date.now())
          break
        }
        const calls = reply.blocks.slice(responseStart).filter((block) => block.type === 'tool_use')
        if (calls.length && reply.stopReason !== 'tool_use') {
          failToolCall()
        }
        if (reply.stopReason === 'tool_use') {
          if (toolRound >= MAX_TOOL_ROUNDS) {
            throw new ApiError('protocol', { key: 'toolRoundLimit' })
          }
          const existingIds = new Set(
            reply.blocks
              .slice(0, responseStart)
              .flatMap((block) => (block.type === 'tool_use' ? [block.id] : []))
          )
          if (
            calls.length === 0 ||
            new Set(calls.map((block) => block.id)).size !== calls.length ||
            calls.some((block) => !block.id || existingIds.has(block.id)) ||
            [...blockIndexes.values()].some((index) => reply.blocks[index]?.type === 'tool_use')
          ) {
            failToolCall()
          }
          for (const toolUse of calls) {
            throwIfAborted(controller.signal)
            const declared = body.tools?.find(
              (tool): tool is ClientToolDefinition =>
                'input_schema' in tool && tool.name === toolUse.name
            )
            let resultBlock: ClientToolResultBlock
            if (!declared || body.tool_choice?.type === 'none') {
              resultBlock = clientToolError(
                toolUse,
                'unsupported_tool',
                'Tool is unavailable for this request.'
              )
            } else if (!validToolInput(toolUse, declared.input_schema)) {
              resultBlock = clientToolError(
                toolUse,
                'invalid_input',
                'Tool input does not match its schema.'
              )
            } else if (__BETA__ && isMemoryTool(toolUse.name)) {
              resultBlock = await executeMemoryTool(
                toolUse,
                offeredMemory && (await readSessionMemory())?.readable ? memoryToolTurn : undefined,
                controller.signal
              )
            } else {
              resultBlock = await executeClientTool(toolUse, controller.signal, reply, apiKey)
            }
            throwIfAborted(controller.signal)
            reply = { ...reply, blocks: [...reply.blocks, resultBlock] }
            flush()
          }
          toolRound += 1
          attempt = -1
          continue
        }
        if (
          imageEnabled &&
          reply.stopReason !== 'refusal' &&
          hasUnfinishedDrawing(reply.blocks, pixelCommand)
        ) {
          // 丢弃本轮提前宣称完成的文本，从最近一个有效工具结果继续精修。
          reply = { ...reply, blocks: reply.blocks.slice(0, responseStart) }
          if (retriedDrawing || toolRound >= MAX_TOOL_ROUNDS) {
            throw new ApiError('protocol', { key: 'toolImageIncomplete' })
          }
          retriedDrawing = true
          attempt = -1
          flush()
          continue
        }
        if (
          !askTitle &&
          titleRequests.has(controller) &&
          !controller.signal.aborted &&
          !get().importingHistory
        ) {
          const title = buildLocalTitle(prepared.question)
          if (title) {
            updateSession(sessionId, (session) => (session.title ? session : { ...session, title }))
          }
          titleRequests.delete(controller)
        }
        reply = settleReply(reply, 'done', Date.now())
        break
      } catch (error) {
        if (controller.signal.aborted) {
          reply = settleReply(reply, 'stopped', Date.now())
          break
        }
        const overflow = rpTurn && !preparing && getRpContextOverflow(error)
        if (rpTurn && overflow) {
          if (!receivedContent && !rpTurn.overflow) {
            rpTurn.overflow = overflow
            continue
          }
          reply = settleReply(reply, 'error', Date.now(), {
            kind: 'protocol',
            message: '',
            localMessage: { key: 'rpContextTooLong' },
          })
          break
        }
        if (
          toolRound === 0 &&
          !receivedContent &&
          offeredMemory &&
          combination &&
          requiresMemoryToolFallback(combination, error)
        ) {
          attempt -= 1
          continue
        }
        if (preparing) {
          const statusClass = error instanceof ApiError ? classifyStatus(error.status) : 'other'
          if (
            error instanceof ApiError &&
            (statusClass === 'unauthorized' ||
              statusClass === 'insufficientBalance' ||
              statusClass === 'rateLimited')
          ) {
            reply = settleReply(reply, 'error', Date.now(), {
              kind: error.kind,
              message: error.message,
              status: error.status,
              localMessage: error.localMessage,
            })
            break
          }
          reply = settleReply(reply, 'error', Date.now(), {
            kind: 'upload',
            message: '',
            localMessage: describeUploadError(error, isRpMode),
            retryable: isRetryableApiError(error),
          })
          break
        }
        // 请求体超限或网关拒绝内联媒体时，用 Files API 重试一次。
        if (
          toolRound === 0 &&
          !receivedContent &&
          allowInlineImages &&
          prepared.inlineImages?.size &&
          error instanceof ApiError &&
          error.kind === 'http' &&
          (error.status === 413 || error.status === 415 || getFileErrorCode(error) === 'invalidImageData')
        ) {
          allowInlineImages = false
          attempt -= 1
          continue
        }
        // 只在首轮尚未收到内容时重发，避免重复生成或执行工具。
        if (toolRound === 0 && !receivedContent && sentBody) {
          const recovery = await recoverRejectedAttachments(
            sessionId,
            sentBody,
            prepared,
            error,
            attempt < FILE_RETRY_LIMIT && !rpTurn?.overflow && omittedHistoryFiles.size === 0,
            controller.signal
          )
          throwIfAborted(controller.signal)
          if (recovery?.type === 'reattach') {
            reply = settleAttachmentUnavailable(reply, recovery.file)
            break
          }
          if (recovery?.type === 'reupload') {
            if (getFileErrorCode(error) === 'invalidImageData') {
              allowInlineImages = false
            }
            recovery.fileIds.forEach((id) => invalidatedFiles.add(id))
            await waitForRetry(attempt, controller.signal)
            if (controller.signal.aborted) {
              reply = settleReply(reply, 'stopped', Date.now())
              break
            }
            continue
          }
          if (recovery?.type === 'skipHistory' && omittedHistoryFiles.size === 0) {
            recovery.fileIds.forEach((id) => omittedHistoryFiles.add(id))
            continue
          }
        }
        if (getFileErrorCode(error) === 'invalidImageData') {
          reply = settleReply(reply, 'error', Date.now(), {
            kind: 'http',
            message: '',
            localMessage: { key: 'imageDataInvalid' },
          })
          break
        }
        reply = settleGenerationError(reply, error)
        break
      }
    }
    if (writingLength && reply.status === 'done' && reply.stopReason !== 'refusal') {
      const candidate = {
        text: buildReplyView(reply, false).answer?.text ?? '',
        stopReason: reply.stopReason,
        stopDetails: reply.stopDetails,
      }
      reply = discardDraftText(reply)
      try {
        const result = await verifyWritingLength({
          candidate,
          length: writingLength,
          apiKey: useSettings.getState().apiKey ?? '',
          question: prepared.question.content,
          signal: controller.signal,
          onRevision: (attempt, actual) => {
            reply = {
              ...reply,
              status: 'streaming',
              writingLength: { ...writingLength, attempt, actual },
            }
            flush()
          },
        })
        throwIfAborted(controller.signal)
        if (result.status === 'verified') {
          reply = {
            ...reply,
            status: 'done',
            stopReason: 'end_turn',
            stopDetails: undefined,
            writingLength: {
              ...writingLength,
              attempt: reply.writingLength?.attempt ?? 1,
              actual: writingLength.target,
            },
            blocks: [...reply.blocks, { type: 'text', text: result.text }],
          }
        } else if (result.status === 'refused') {
          reply = settleReply(
            { ...reply, stopReason: 'refusal', stopDetails: result.stopDetails },
            'done',
            Date.now()
          )
        } else {
          reply = settleReply(reply, 'error', Date.now(), {
            kind: 'protocol',
            message: '',
            localMessage: {
              key:
                result.actual === writingLength.target
                  ? 'writingLengthIncomplete'
                  : 'writingLengthMismatch',
              params: { target: writingLength.target, actual: result.actual },
            },
          })
        }
      } catch (error) {
        reply = controller.signal.aborted
          ? settleReply(reply, 'stopped', Date.now())
          : settleGenerationError(reply, error)
      }
    }
    if (reply.status === 'done' && !request.live) {
      autoReadReply(sessionId, reply, prepared.prefix)
      // 回答本身也可能越过阈值。只处理完整轮次，失败或取消不能把已完成的回答改成失败。
      if (
        rpTurn &&
        !rpTurn.summaryAttempted &&
        reply.stopReason === 'end_turn' &&
        !controller.signal.aborted
      ) {
        flush()
        try {
          const { compaction } = await compressHistory(
            [...prepared.history, prepared.question, reply],
            rpTurn,
            false
          )
          if (compaction) {
            reply = { ...reply, rpNextCompaction: compaction }
          }
        } catch {
          // 本轮仍可使用原文，下一次发送前会重新检查预算。
        }
      }
    }
  } catch (error) {
    reply = controller.signal.aborted
      ? settleReply(reply, 'stopped', Date.now())
      : settleGenerationError(reply, error)
  } finally {
    reply = { ...reply, billing: finishBilling() }
    titleRequests.delete(controller)
    streamFlushes.delete(sessionId)
    cancelScheduledFlush()
    // 收尾时把草稿一次性并入会话：整段落盘只有这一次。
    if (
      (writingLength && reply.status !== 'done') ||
      (pixelCommand && hasUnfinishedDrawing(reply.blocks, true))
    ) {
      reply = discardDraftText(reply)
    }
    // 续写时流式草稿使用的是含半截 prefill 的样本；收尾恢复首次无 prefill 的真实输入校准，
    // 避免完整回复落盘后该轮带附件的真实 inputTokens 校准失效。
    const baseRpContext = request.prefix?.rpContext
    const settledReply =
      rpTurn &&
      baseRpContext &&
      baseRpContext.prefillLength === 0 &&
      baseRpContext.inputTokens !== undefined &&
      reply.status !== 'error'
        ? { ...reply, rpContext: baseRpContext }
        : reply
    const visibleReply = __BETA__ ? presentMemoryTools(settledReply) : settledReply
    commitReply(sessionId, visibleReply)
    set((state) => ({
      streaming: Object.fromEntries(
        Object.entries(state.streaming).filter(([id]) => id !== sessionId)
      ),
    }))
    if (memoryEligible) {
      if (
        memoryProfile?.enabled &&
        memorySource?.enabled &&
        prepared.question.content.trim() &&
        reply.stopReason === 'end_turn' &&
        isMemoryReply(reply) &&
        !get().importingHistory &&
        !deletingSessions.has(sessionId)
      ) {
        const turn = {
          questionId: prepared.question.id,
          replyId: reply.id,
          epoch: memoryProfile.epoch,
          sourceRevision: memorySource.revision,
        }
        pendingMemoryTurns.set(sessionId, turn)
        // A fork's full request includes copied history. Summarize only its own new rounds.
        if (memoryRequest && session?.initialMode === undefined && !session?.forkNumber &&
          (memorySource.active || request.history.length === 0)) {
          captureMemoryRequest(sessionId, turn, memoryProfile, memoryRequest, reply)
        }
      }
      noteMemoryActivity(sessionId, false)
    }
    const saved = persist(sessionId)
    if (!request.live) {
      await saved
    }
  }
  return reply
}
