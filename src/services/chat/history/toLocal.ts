import type {
  ServerToolUseBlock,
  WebFetchResult,
  WebFetchToolResultBlock,
} from '../../api/types.js'
import { PIXEL_HEIGHT, PIXEL_WIDTH } from '../../image/pixelPaint.js'
import {
  CLIENT_FETCH_ID_PREFIX,
  IMAGE_GENERATION_TOOL,
  hasValidMediaReferences,
  type AssistantMessage,
  type FileAttachment,
  type Message,
  type ReplyBlock,
  type ReplyStatus,
  type Session,
  type UserMessage,
} from '../types.js'
import { countWritingBody } from '../writingLength.js'
import { fail } from './errors.js'
import type { ChatMessage, FileEntry, Fragment, SessionFile } from './format.js'
import { sessionFilesDir } from './paths.js'

export type LocalSession = {
  session: Session
  /** 原件的 ZIP 条目名。图片 MIME 由读取端探测，音视频沿用归档类型。 */
  originals: Map<string, { id: string; mediaType?: string }>
}

const time = (value: string) => Date.parse(value)

/** 链接会渲染成 href，只接受 HTTP / HTTPS。 */
const isWebUrl = (value: string) => {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol)
  } catch {
    return false
  }
}

const toFile = (file: FileEntry): FileAttachment => ({
  id: file.id,
  serverId: null,
  name: file.file_name,
  size: file.file_size,
  isImage: file.is_image,
  // 图片身份来自归档；原件随后从 ZIP 读取后补充具体 MIME。
  mimeType: file.api_demo_audio?.mimeType ?? '',
  ...(file.ocr_text !== undefined ? { ocrText: file.ocr_text } : {}),
  ...(file.api_demo_description && { description: file.api_demo_description }),
  ...(file.api_demo_audio && {
    audio: {
      spectrogramId: file.api_demo_audio.spectrogramId,
      analysis: file.api_demo_audio.analysis,
    },
  }),
})

const toUser = (message: ChatMessage): UserMessage => {
  const files = message.fragments.flatMap((item) =>
    item.type === 'FILE' ? item.files.map(toFile) : []
  )
  const video = message.video
  if (!hasValidMediaReferences(files, video)) {
    fail('backupInvalidFiles')
  }
  return {
    id: String(message.id),
    role: 'user',
    ...(message.api_demo_mode && { mode: message.api_demo_mode }),
    createdAt: time(message.inserted_at),
    content: message.fragments
      .map((item) => (item.type === 'REQUEST' ? item.content : ''))
      .join(''),
    files,
    ...(message.api_demo_writing_length !== undefined && {
      writingLength: message.api_demo_writing_length,
    }),
    ...(video && {
      video: {
        id: video.id,
        name: video.name,
        size: video.size,
        mimeType: video.mimeType,
        frameIds: video.frameIds,
        ...(video.transcript !== undefined && { transcript: video.transcript }),
        ...(video.description && { description: video.description }),
      },
    }),
  }
}

/** 归档不带原调用 ID，以消息和片段位置生成稳定 ID，调用与结果共用。 */
const toolBlocks = (
  id: string,
  input: ServerToolUseBlock['input'],
  kind: ServerToolUseBlock['kind'],
  result?: ReplyBlock
): ReplyBlock[] => [
  {
    type: 'server_tool_use',
    id,
    name: kind === 'read_link' ? 'deepseek_read_url' : 'deepseek_web_search',
    input,
    kind,
    caller: { type: 'direct' },
  },
  ...(result ? [result] : []),
]

const fetchResult = (
  toolUseId: string,
  content: WebFetchToolResultBlock['content']
): WebFetchToolResultBlock => ({
  type: 'web_fetch_tool_result',
  tool_use_id: toolUseId,
  kind: 'deep_search',
  content,
})

const fetched = (
  url: string,
  title: string | null,
  publishedAt: string | null,
  excerpt = ''
): WebFetchResult => ({
  type: 'web_fetch_result',
  url,
  content: {
    type: 'document',
    source: { type: 'text', media_type: 'text/plain', data: excerpt },
    title,
  },
  published_at: publishedAt,
})

const unavailable: WebFetchToolResultBlock['content'] = {
  type: 'web_fetch_tool_result_error',
  error_code: 'unavailable',
}

/**
 * 片段一次性转换为正式内容块，展示、请求和导出共用：
 * - 普通搜索与边想边搜共用 TOOL_SEARCH，以同一回复是否有打开 / 查找网页来区分；
 * - READ_LINK 将 URL、标题和签名存入工具结果；仅含签名的结果也保留；
 * - 没有链接的 TOOL_OPEN 不展示；
 * - 没有对应展示的片段直接丢弃。
 */
const toBlocks = (fragments: Fragment[], messageId: string): ReplyBlock[] => {
  const searchKind = fragments.some(
    (item) => item.type === 'TOOL_OPEN' || item.type === 'TOOL_FIND'
  )
    ? 'deep_search'
    : 'search'
  return fragments.flatMap((item, index): ReplyBlock[] => {
    const id = `history-${messageId}-${index}`
    switch (item.type) {
      case 'RESPONSE':
        return [{ type: 'text', text: item.content }]
      case 'TEMPLATE_RESPONSE':
        return [{ type: 'text', text: item.content, isTemplate: true }]
      case 'THINK':
        return [
          {
            type: 'thinking',
            thinking: item.content,
            ...(item.elapsed_secs === null ? {} : { elapsedSeconds: item.elapsed_secs }),
          },
        ]
      case 'TOOL_SEARCH':
        return toolBlocks(
          id,
          { action: 'search', query: item.queries[0] ?? '', queries: item.queries },
          searchKind,
          item.status === 'WIP'
            ? undefined
            : {
                type: 'web_search_tool_result',
                tool_use_id: id,
                kind: searchKind,
                content:
                  item.status === 'FAILED'
                    ? [{ type: 'web_search_tool_result_error', error_code: 'unavailable' }]
                    : item.results
                        .filter((result) => isWebUrl(result.url))
                        .map((result) => ({
                          type: 'web_search_result',
                          url: result.url,
                          title: result.title,
                          snippet: result.snippet,
                          site_icon:
                            result.site_icon && isWebUrl(result.site_icon)
                              ? result.site_icon
                              : null,
                          site_name: result.site_name,
                          ...(result.image_url && isWebUrl(result.image_url)
                            ? { image_url: result.image_url }
                            : {}),
                          page_age: result.published_at,
                          encrypted_content: '',
                        })),
              }
        )
      case 'TOOL_OPEN':
        if (!item.url || !isWebUrl(item.url)) {
          return []
        }
        return toolBlocks(
          id,
          { action: 'open_page', url: item.url },
          'deep_search',
          item.status === 'WIP'
            ? undefined
            : fetchResult(
                id,
                item.status === 'FINISHED'
                  ? fetched(item.url, item.title, item.published_at)
                  : unavailable
              )
        )
      case 'TOOL_FIND':
        return toolBlocks(
          id,
          { action: 'find_in_page', url: '', pattern: item.pattern ?? '' },
          'deep_search',
          item.status === 'WIP'
            ? undefined
            : fetchResult(id, item.status === 'FINISHED' ? fetched('', null, null) : unavailable)
        )
      case 'READ_LINK':
        return item.results.flatMap((result, resultIndex) => {
          const url = result.url && isWebUrl(result.url) ? result.url : ''
          if (!url && !result.signature.trim()) {
            return []
          }
          const status = result.api_demo_status
          const toolId = `${status ? CLIENT_FETCH_ID_PREFIX : ''}${id}-${resultIndex}`
          return toolBlocks(
            toolId,
            { action: 'read_link', url },
            'read_link',
            status === 'WIP'
              ? undefined
              : {
                  type: 'web_fetch_tool_result',
                  tool_use_id: toolId,
                  kind: 'read_link',
                  content:
                    status === 'FAILED'
                      ? unavailable
                      : fetched(url, result.title ?? null, null, result.api_demo_excerpt),
                  ...(result.signature && { signature: result.signature }),
                }
          )
        })
      default:
        return []
    }
  })
}

/** 统一为正式回复状态：失败不进入上下文，未完成的按已停止处理。 */
const replyStatus: Record<ChatMessage['status'], ReplyStatus> = {
  FINISHED: 'done',
  CONTENT_FILTER: 'done',
  FAILED: 'error',
  CONTEXT_LENGTH_EXCEEDED: 'error',
  INCOMPLETE: 'stopped',
  TIMEOUT: 'error',
  WIP: 'stopped',
}

const pixelImageFileIds = (message: ChatMessage) =>
  new Set(message.api_demo_generated_images?.flatMap(({ file_id }) => (file_id ? [file_id] : [])))

const toAssistant = (message: ChatMessage): AssistantMessage => {
  const id = String(message.id)
  const blocks: ReplyBlock[] = []
  message.api_demo_generated_images?.forEach(({ data_url, title }, index) => {
    const toolId = `archive-image-${id}-${index}`
    blocks.push(
      { type: 'tool_use', id: toolId, name: 'draw_image', input: { stage: 'refine' } },
      {
        type: 'client_tool_result',
        tool_use_id: toolId,
        name: 'draw_image',
        status: 'done',
        content: '',
        image: {
          id: toolId,
          stage: 'refine',
          dataUrl: data_url,
          width: PIXEL_WIDTH,
          height: PIXEL_HEIGHT,
          ...(title && { title }),
        },
      }
    )
  })
  const imageFiles = pixelImageFileIds(message)
  const archivedFiles = message.fragments.flatMap((fragment) =>
    fragment.type === 'FILE' ? fragment.files : []
  )
  message.api_demo_cloud_images?.forEach((image, index) => {
    if (imageFiles.has(image.file_id)) {fail('backupInvalidFiles')}
    imageFiles.add(image.file_id)
    const file = archivedFiles.find((item) => item.id === image.file_id)
    if (!file?.is_image || !file.width || !file.height || !file.file_size || file.api_demo_audio) {
      return fail('backupInvalidFiles')
    }
    const toolId = `archive-cloud-image-${id}-${index}`
    blocks.push(
      { type: 'tool_use', id: toolId, name: IMAGE_GENERATION_TOOL, input: {} },
      {
        type: 'client_tool_result',
        tool_use_id: toolId,
        name: IMAGE_GENERATION_TOOL,
        status: 'done',
        content: '',
        cloudImage: {
          fileId: image.file_id,
          model: image.model,
          provider: image.provider,
          mimeType: image.mime_type,
          size: file.file_size,
          width: file.width,
          height: file.height,
        },
      }
    )
  })
  const fragments = message.fragments.filter(
    (item) =>
      item.type !== 'RESPONSE' ||
      !item.api_demo_image_file_id ||
      !imageFiles.has(item.api_demo_image_file_id)
  )
  blocks.push(...toBlocks(fragments, id))
  const refused = message.status === 'CONTENT_FILTER'
  const length = message.api_demo_writing_length
  const body = blocks.at(-1)
  const verifiedLength =
    message.status === 'FINISHED' &&
    length &&
    body?.type === 'text' &&
    !body.isTemplate &&
    countWritingBody(body.text, length.unit) === length.target
  return {
    id,
    role: 'assistant',
    createdAt: time(message.inserted_at),
    model: message.api_demo_model ?? null,
    ...(message.api_demo_edited && { edited: true, billing: [] }),
    ...(message.accumulated_token_usage > 0 && { archivedContext: message.accumulated_token_usage }),
    ...(message.api_demo_mode && { mode: message.api_demo_mode }),
    thinking: message.thinking_enabled,
    search: message.search_enabled,
    prefix: false,
    status: replyStatus[message.status],
    ...(message.api_demo_rp_summary && { rpSummary: message.api_demo_rp_summary }),
    ...(message.api_demo_rp_compaction && { rpCompaction: message.api_demo_rp_compaction }),
    ...(message.api_demo_rp_next_compaction && { rpNextCompaction: message.api_demo_rp_next_compaction }),
    ...(verifiedLength && { writingLength: { ...length, attempt: 1, actual: length.target } }),
    ...(!refused && message.api_demo_image_generation && {
      imageGeneration: message.api_demo_image_generation,
    }),
    // 拒绝回复丢弃模型正文和思考，保留模板提示与工具步骤。
    ...(refused ? { stopReason: 'refusal' as const } : {}),
    blocks: refused
      ? blocks.filter(
          (block) => block.type !== 'thinking' && (block.type !== 'text' || block.isTemplate)
        )
      : blocks,
  }
}

/**
 * 按 id 排序还原消息树：父消息的 id 必须更小、角色交替、根为提问。
 * current_message_id 到根的路径为当前分支；其余节点默认选中 id 最大的子消息。
 */
const buildTree = (file: SessionFile): Pick<Session, 'messages' | 'rootMessageId'> => {
  const sorted = [...file.messages].sort((a, b) => a.id - b.id)
  const byId = new Map<number, Message>()
  const messages = sorted.map((message) => {
    const { id, parent_id } = message
    const parent = parent_id === null ? undefined : byId.get(parent_id)
    if (
      byId.has(id) ||
      (parent_id === null ? message.role !== 'USER' : !parent) ||
      (parent && parent.role === (message.role === 'USER' ? 'user' : 'assistant'))
    ) {
      fail('backupInvalidBranches')
    }
    const local = message.role === 'USER' ? toUser(message) : toAssistant(message)
    if (message.api_demo_inherited) {
      local.inherited = true
      if (local.role === 'assistant') {
        local.billing = []
      }
    }
    local.parentId = parent ? parent.id : null
    if (parent) {
      parent.selectedChildId = local.id
    }
    byId.set(id, local)
    return local
  })
  if (messages.length === 0) {
    return { messages, rootMessageId: null }
  }
  let current = byId.get(file.current_message_id) ?? fail('backupInvalidBranches')
  // 当前消息就是用户停留的位置，后面即使还有消息也不继续展开。
  current.selectedChildId = undefined
  while (current.parentId) {
    const parent = byId.get(Number(current.parentId)) ?? fail('backupInvalidBranches')
    parent.selectedChildId = current.id
    current = parent
  }
  return { messages, rootMessageId: current.id }
}

/** 转换单个会话，并列出本会话目录下需要从 ZIP 读取的原件。 */
export const toLocalSession = (file: SessionFile): LocalSession => {
  const tree = buildTree(file)
  const memory = __BETA__ ? file.api_demo_memory : undefined
  const processed =
    memory?.processed_user_message_ids && new Set(memory.processed_user_message_ids.map(String))
  const session: Session = {
    id: file.id,
    // 空标题按「新对话」显示，导出时还原为 null。
    title: file.title ?? '',
    ...(file.api_demo_fork_number && { forkNumber: file.api_demo_fork_number }),
    createdAt: time(file.inserted_at),
    updatedAt: time(file.updated_at),
    ...(file.pinned ? { pinned: true } : {}),
    ...(file.mode ? { mode: file.mode } : {}),
    ...(file.api_demo_initial_mode && { initialMode: file.api_demo_initial_mode }),
    ...(file.api_demo_rp_model && { rpModel: file.api_demo_rp_model }),
    ...(file.api_demo_mode_settings && { modeSettings: file.api_demo_mode_settings }),
    ...(file.origin ? { origin: file.origin } : {}),
    ...(file.api_demo_live_memory && {
      liveMemory: {
        enabled: file.api_demo_live_memory.enabled,
        ...(file.api_demo_live_memory.source_id && {
          sourceId: file.api_demo_live_memory.source_id,
        }),
      },
    }),
    ...tree,
    ...(memory && {
      memoryRestore: {
        enabled: memory.enabled,
        active: memory.active,
        processed:
          processed &&
          tree.messages.flatMap((message) =>
            message.role === 'user' && processed.has(message.id) ? [message.id] : []
          ),
      },
    }),
  }
  const originals: LocalSession['originals'] = new Map()
  const addOriginal = (exportPath: string | null, id: string, mediaType?: string) => {
    if (exportPath === null) {
      return
    }
    const path = exportPath.normalize('NFC')
    const existing = originals.get(path)
    if (
      !path.startsWith(sessionFilesDir(file.id)) ||
      (existing && (existing.id !== id || existing.mediaType !== mediaType))
    ) {
      fail('backupInvalidFiles')
    }
    originals.set(path, { id, mediaType })
  }
  for (const message of file.messages) {
    const imageFiles = pixelImageFileIds(message)
    const video = message.video
    if (video) {
      addOriginal(
        video.export_path,
        video.id,
        video.mimeType.startsWith('video/') ? video.mimeType : ''
      )
    }
    for (const item of message.fragments) {
      if (item.type !== 'FILE') {
        continue
      }
      for (const entry of item.files) {
        if ((entry.is_image || entry.api_demo_audio) && !imageFiles.has(entry.id)) {
          addOriginal(entry.export_path, entry.id, entry.api_demo_audio?.mimeType)
        }
      }
    }
  }
  return { session, originals }
}
