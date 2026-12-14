import type { BillEntry } from '../billing/model.js'
import type { TranslationParams } from '../../i18n/index.js'
import type { ApiErrorKind } from '../api/client.js'
import type {
  ChatModel,
  MessageUsage,
  ServerToolBlock,
  StopDetails,
  StopReason,
  TextCitation,
} from '../api/types.js'
import type { ChatMode } from '../settings.js'
import type { AudioAttachmentData } from '../audio/metadata.js'
import type { ImageMime, ImageProvider } from '../image/models.js'
import type { ImageGenerationTrace } from '../image/trace.js'
import type { WritingLengthProgress, WritingLengthTarget } from './writingLength.js'

/**
 * 消息附件。id 是本地标识（IndexedDB files 表的主键，原件按它存储，所有引用同一 id 的消息共用一份），
 * 导入的附件沿用导出产物里的文件 ID；本地没有原件的附件只展示文件名，不进入请求。
 * serverId 是 Files API 返回的 file_id，导入的数据或尚未上传成功的文件为 null，发送前补传。
 * ocrText 用于缓存 deepseek-v4-pro 下通过 DeepSeek OCR 接口提取的文字，避免多轮对话重复识别。
 */
export type FileAttachment = {
  id: string
  serverId: string | null
  /** 当前 serverId 对应的上传图片已确认符合长边限制。旧记录缺少此字段。 */
  imageSizeChecked?: boolean
  name: string
  size: number
  /** 附件类别；导入时沿用归档的 is_image，不由 MIME 识别结果决定。 */
  isImage: boolean
  /** 具体 MIME；导入时没有原件或无法识别的为空字符串，不影响图片身份。 */
  mimeType: string
  /** 经 DeepSeek OCR 提取的纯文本缓存（空串表示已识别但无文字） */
  ocrText?: string
  /** Flash 的媒体描述，用于纯文本上下文。 */
  description?: string
  /** 音频原件只在本地播放，模型使用分析结果与配套频谱图片。 */
  audio?: AudioAttachmentData
}

/** 视频原件用于本地预览。模型使用 frameIds 对应的图片，并在可用时结合对白。 */
export type VideoAttachment = {
  id: string
  name: string
  size: number
  mimeType: string
  frameIds: string[]
  transcript?: string
  description?: string
}

/** 视频帧与音频频谱必须指向同一条消息中的独立图片附件。 */
export const hasValidMediaReferences = (
  files: readonly FileAttachment[],
  video: Pick<VideoAttachment, 'id' | 'frameIds'> | undefined
): boolean => {
  if (
    video &&
    (!video.id ||
      video.frameIds.length === 0 ||
      new Set(video.frameIds).size !== video.frameIds.length ||
      files.some((file) => file.id === video.id) ||
      video.frameIds.some((id) => !files.some((file) => file.id === id && file.isImage)))
  ) {
    return false
  }
  const mediaImageIds = new Set(video?.frameIds)
  for (const file of files) {
    if (!file.audio) {
      continue
    }
    const { spectrogramId } = file.audio
    if (
      !file.id ||
      file.isImage ||
      mediaImageIds.has(spectrogramId) ||
      !files.some((image) => image.id === spectrogramId && image.isImage && !image.audio)
    ) {
      return false
    }
    mediaImageIds.add(spectrogramId)
  }
  return true
}

/** 本地消息的分支关系；字段缺省时按线性消息列表处理。 */
type MessageBranch = {
  /** 从其他会话复制的上下文，不重复加入记忆。 */
  inherited?: boolean
  mode?: ChatMode
  parentId?: string | null
  /** 当前选中的下一条消息；切换版本时保留每条分支原有的选择。 */
  selectedChildId?: string
}

export type UserMessage = MessageBranch & {
  id: string
  role: 'user'
  content: string
  files: FileAttachment[]
  video?: VideoAttachment
  /** 兼容此前保存的手动长度；null 表示该轮关闭了自动识别。 */
  writingLength?: WritingLengthTarget | null
  createdAt: number
  /** 允许重新生成或续写当前的新提问时，沿用当轮的记忆授权。本地字段。 */
  memoryConsent?: { epoch: number; sourceRevision: number }
}

/** 思考块：thinking_delta 累积，签名随 signature_delta 到达；历史轮次的思考服务端会丢弃，不回传 */
export type ThinkingPart = {
  type: 'thinking'
  thinking: string
  signature?: string
  /** content_block_start 的时间；没有事件时间的历史块缺省 */
  startedAt?: number
  /** content_block_stop（或回复结束）的时间 */
  endedAt?: number
  /** 仅有耗时、没有事件时间时保存秒数。 */
  elapsedSeconds?: number
}

/** 文本块：text_delta 累积，citations_delta 追加引用 */
export type TextPart = {
  type: 'text'
  text: string
  citations?: TextCitation[]
  /** 服务端提示文案，仅用于展示，不作为模型回答参与上下文或续写。 */
  isTemplate?: boolean
}

/** 客户端工具调用块（如实时定位），含流式拼装 input 用的临时 JSON 缓存 */
export type ClientToolUseBlock = {
  type: 'tool_use'
  id: string
  name: string
  input: Record<string, unknown>
  partialJson?: string
  invalidInput?: boolean
}

/** 客户端工具本地执行结果：用于回传 API 的 tool_result 与展示时间线状态 */
/** 本地生成的像素画：只用于展示与保存，不随 tool_result 回传模型 */
export type GeneratedImage = {
  id: string
  stage: 'blockout' | 'refine'
  /** 64×64 PNG 的 data URL，体积在 1KB 内 */
  dataUrl: string
  width: number
  height: number
  title?: string
}

export const IMAGE_GENERATION_TOOL = 'generate_image'

export type CloudGeneratedImage = {
  fileId: string
  provider: ImageProvider
  model: string
  mimeType: ImageMime
  width: number
  height: number
  size: number
}

export type ClientToolResultBlock = {
  type: 'client_tool_result'
  tool_use_id: string
  name: string
  status: 'done' | 'failed'
  content: string
  is_error?: boolean
  summary?: string
  errorCode?: string
  matchCount?: number
  image?: GeneratedImage
  cloudImage?: CloudGeneratedImage
}

/** 本地时间线只保存历史工具的动作和状态。 */
export type MemoryToolStepBlock = {
  type: 'memory_tool_step'
  id: string
  action: 'search' | 'read'
  status: 'wip' | 'done' | 'failed' | 'stopped'
  matchCount?: number
}

/** 独立 Fetch API 的本地调用 ID 前缀。 */
export const CLIENT_FETCH_ID_PREFIX = 'bypass-read-'

/** 服务端与客户端工具调用及结果块：read_link 与配对客户端工具会进入多轮上下文 */
export type ReplyBlock =
  | ThinkingPart
  | TextPart
  | ServerToolBlock
  | ClientToolUseBlock
  | ClientToolResultBlock
  | MemoryToolStepBlock

/**
 * pending：已发出请求，还没收到事件；streaming：正在接收；
 * done：收到 message_stop；stopped：用户停止或页面关闭；error：请求或流出错
 */
export type ReplyStatus = 'pending' | 'streaming' | 'done' | 'stopped' | 'error'

/** 用实际请求的消息前缀匹配服务端用量，编辑或切换分支后重新估算变动部分。 */
export type RpContextSample = {
  fingerprint: number
  messageCount: number
  estimate: number
  projected: number
  prefillLength: number
  inputTokens?: number
  window: number
}

export type RpCompactionResult = {
  before: number
  after: number
  window: number
  summary: string
}

export type AssistantMessage = MessageBranch & {
  id: string
  role: 'assistant'
  /** 用户手动保存的正文版本，原回复和实际账单留在原分支。 */
  edited?: boolean
  createdAt: number
  /** 未记录模型时为 null，续写使用当前默认模型。 */
  model: ChatModel | null
  /** 请求时是否开启深度思考 */
  thinking?: boolean
  /** 本轮搜索开关快照。快速模式声明搜索工具，专家和 RP 模式使用旁路搜索。 */
  search?: boolean
  /** 本轮请求的系统信息快照；各回答版本独立保存，续写沿用。历史消息中缺省的快照保持为空。 */
  latestReminder?: string
  /** 是否允许作为续写前缀；仍需满足回复状态与内容限制。 */
  prefix: boolean
  status: ReplyStatus
  /** 可识别的内容块按接收顺序排列；续写产生的块追加在已有块之后 */
  blocks: ReplyBlock[]
  stopReason?: StopReason
  stopDetails?: StopDetails
  /** 最近一次请求的用量，续写后更新 */
  usage?: MessageUsage
  /** One measurement per actual request. An absent ledger means a pre-meter reply. */
  billing?: BillEntry[]
  /** 已在原会话发生的请求，仅供本机总览按请求 ID 去重。 */
  inheritedBilling?: BillEntry[]
  /** Imported cumulative context is informational, never an invoice or per-call counter. */
  archivedContext?: number
  writingLength?: WritingLengthProgress
  /** 生图流程的可见记录，随回复保存。 */
  imageGeneration?: ImageGenerationTrace
  /** 剧情摘要覆盖当前回答及其相同分支上的所有较早轮次。 */
  rpSummary?: string
  rpContext?: RpContextSample
  /** 本轮时间线的压缩记录，以及本轮结束后留给下一轮的记录。 */
  rpCompaction?: RpCompactionResult
  rpNextCompaction?: RpCompactionResult
  error?: {
    /** upload：发送前补传附件失败，请求没有发出 */
    kind: ApiErrorKind | 'upload'
    message: string
    status?: number
    /** 快照可能来自使用其他文案键的版本，显示时检查是否能翻译。 */
    localMessage?: { key: string; params?: TranslationParams }
    /** 仅 upload：重新上传是否可能成功（网络、限流、服务端繁忙）；过大、格式不支持为 false */
    retryable?: boolean
  }
}

export type Message = UserMessage | AssistantMessage

export type SessionMemoryState = {
  enabled: boolean
  active: boolean
  processed?: string[]
}

export type SessionModeSettings = { thinking: boolean; search: boolean }

export type Session = {
  id: string
  title: string
  /** 仅移除系统为分支添加的同名编号，保留用户原有的数字标题。 */
  forkNumber?: number
  createdAt: number
  updatedAt: number
  /** 对话模式：快速 / 专家 / RP；旧会话与导入会话缺省按快速模式处理。 */
  mode?: ChatMode
  /** 首次切换前的模式，供未记录模式的旧消息使用。 */
  initialMode?: ChatMode
  rpModel?: ChatModel
  modeSettings?: Partial<Record<ChatMode, SessionModeSettings>>
  /** 会话来源。旧归档可能缺失。 */
  origin?: 'chat' | 'live'
  pinned?: boolean
  /** 通话发起时的记忆选择，以及需要核对授权和去重的来源会话。 */
  liveMemory?: { enabled: boolean; sourceId?: string }
  /** 导入暂存附带的状态，提交时转入独立的记忆存储。 */
  memoryRestore?: SessionMemoryState
  /** 包含所有分支的消息，按创建顺序存储。 */
  messages: Message[]
  /** undefined 表示线性消息列表；null 表示空会话。 */
  rootMessageId?: string | null
}

/** 会话列表元数据；消息只在打开会话时加载。 */
export type SessionSummary = Pick<
  Session,
  'id' | 'title' | 'createdAt' | 'updatedAt' | 'mode' | 'origin' | 'pinned'
>

/** 显式提取字段，避免将完整会话的消息带进列表。 */
export const toSessionSummary = (session: SessionSummary): SessionSummary => {
  const { id, title, createdAt, updatedAt, mode, origin, pinned } = session
  const summary: SessionSummary = { id, title, createdAt, updatedAt }
  if (pinned !== undefined) {
    summary.pinned = pinned
  }
  if (__BETA__ && mode !== undefined) {
    summary.mode = mode
  }
  if (__BETA__ && origin !== undefined) {
    summary.origin = origin
  }
  return summary
}
