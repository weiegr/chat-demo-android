import { getAudioMimeType, MAX_AUDIO_SECONDS } from '../../audio/format.js'
import {
  BUILTIN_IMAGE_PROVIDERS,
  IMAGE_MIME_TYPES,
  IMAGE_PROVIDERS,
  MAX_IMAGE_MODEL_ID_LENGTH,
} from '../../image/models.js'
import {
  IMAGE_GENERATION_PHASES,
  IMAGE_MODEL_SELECTIONS,
  type ImageGenerationTrace,
} from '../../image/trace.js'
import { readRpSummary } from '../rpContext.js'
import { readMediaDescription } from '../mediaDescriptions.js'
import { readWritingLengthTarget } from '../writingLength.js'
import { BackupError, fail } from './errors.js'
import {
  EXPORT_FORMAT_VERSION,
  type ChatMessage,
  type FileEntry,
  type Fragment,
  type ReadLinkResult,
  type SearchResult,
  type SessionFile,
  type SessionIndexEntry,
} from './format.js'

/**
 * 按格式定义校验，返回只含已定义字段的新对象：容器与元数据严格校验，无法解析的内容片段丢弃。
 * 可空字段必须显式为 null；可选字段允许缺省，存在时严格校验。
 */

type Read<T> = (value: unknown) => T

const invalid = () => fail('backupIncomplete')

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : invalid()

const string: Read<string> = (value) => (typeof value === 'string' ? value : invalid())

const boolean: Read<boolean> = (value) => (typeof value === 'boolean' ? value : invalid())

const number: Read<number> = (value) =>
  typeof value === 'number' && Number.isFinite(value) ? value : invalid()

/** 非负安全整数（u32 等） */
const count: Read<number> = (value) =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : invalid()

const time: Read<string> = (value) => {
  if (typeof value !== 'string') {
    return invalid()
  }
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z$/.exec(value)
  if (!match) {
    return invalid()
  }
  // Date 只保留毫秒；校验时补齐/截断精度，返回时保留原文，避免丢失微秒或纳秒。
  const milliseconds = `${match[1]}.${(match[2] ?? '').padEnd(3, '0').slice(0, 3)}Z`
  const parsed = new Date(milliseconds)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === milliseconds
    ? value
    : invalid()
}

const nullable =
  <T>(read: Read<T>): Read<T | null> =>
  (value) =>
    value === null ? null : read(value)

const list =
  <T>(read: Read<T>): Read<T[]> =>
  (value) =>
    Array.isArray(value) ? value.map(read) : invalid()

const oneOf =
  <const T extends string>(...values: T[]): Read<T> =>
  (value) =>
    values.includes(value as T) ? (value as T) : invalid()

const tipStyle = oneOf('INFO', 'WARNING', 'CAUTION')
const searchStatus = oneOf('WIP', 'FINISHED', 'FAILED')
const toolMetadata = (item: Record<string, unknown>) => ({
  ...('stage_id' in item ? { stage_id: count(item.stage_id) } : {}),
  ...('group_id' in item ? { group_id: count(item.group_id) } : {}),
})

const searchResult: Read<SearchResult> = (value) => {
  const item = record(value)
  return {
    url: string(item.url),
    title: string(item.title),
    snippet: string(item.snippet),
    published_at: nullable(time)(item.published_at),
    site_name: nullable(string)(item.site_name),
    ...('site_icon' in item ? { site_icon: nullable(string)(item.site_icon) } : {}),
    ...('image_url' in item ? { image_url: nullable(string)(item.image_url) } : {}),
  }
}

const audioFile = (value: unknown, name: string): NonNullable<FileEntry['api_demo_audio']> => {
  const item = record(value)
  const mimeType = getAudioMimeType({ name, type: string(item.mimeType) })
  const spectrogramId = string(item.spectrogramId)
  const features = record(item.analysis)
  const durationMs = count(features.durationMs)
  const activeMs = count(features.activeMs)
  const rmsDbfs = number(features.rmsDbfs)
  const peakDbfs = number(features.peakDbfs)
  const clippedPercent = number(features.clippedPercent)
  if (
    !mimeType ||
    !spectrogramId ||
    durationMs === 0 ||
    durationMs > MAX_AUDIO_SECONDS * 1000 ||
    activeMs > durationMs ||
    rmsDbfs < -96 ||
    rmsDbfs > peakDbfs ||
    peakDbfs > 0 ||
    clippedPercent < 0 ||
    clippedPercent > 100 ||
    !Array.isArray(features.segments) ||
    features.segments.length > 16
  ) {
    return fail('backupInvalidFiles')
  }
  let previousEnd = 0
  const segments = features.segments.map((value: unknown) => {
    const segment = record(value)
    const startMs = count(segment.startMs)
    const endMs = count(segment.endMs)
    const text = string(segment.text)
    if (startMs < previousEnd || endMs <= startMs || endMs > durationMs || text.length > 2_000) {
      fail('backupInvalidFiles')
    }
    previousEnd = endMs
    return { startMs, endMs, text }
  })
  return {
    spectrogramId,
    mimeType,
    analysis: {
      durationMs,
      activeMs,
      rmsDbfs,
      peakDbfs,
      clippedPercent,
      segments,
      charactersPerMinute: count(features.charactersPerMinute),
      wordsPerMinute: count(features.wordsPerMinute),
    },
  }
}

const fileEntry: Read<FileEntry> = (value) => {
  const item = record(value)
  const name = string(item.file_name)
  const description = readMediaDescription(item.api_demo_description)
  return {
    id: string(item.id),
    file_name: name,
    file_size: count(item.file_size),
    token_usage: nullable(count)(item.token_usage),
    inserted_at: time(item.inserted_at),
    export_path: nullable(string)(item.export_path),
    is_image: boolean(item.is_image),
    width: nullable(count)(item.width),
    height: nullable(count)(item.height),
    ...(typeof item.ocr_text === 'string' ? { ocr_text: item.ocr_text } : {}),
    ...(description && { api_demo_description: description }),
    ...(item.api_demo_audio !== undefined && {
      api_demo_audio: audioFile(item.api_demo_audio, name),
    }),
  }
}

const readFragment: Read<Fragment> = (value) => {
  const item = record(value)
  const type = string(item.type)
  switch (type) {
    case 'REQUEST':
      return { type, content: string(item.content) }
    case 'RESPONSE':
      return {
        type,
        content: string(item.content),
        ...(typeof item.api_demo_image_file_id === 'string' && {
          api_demo_image_file_id: item.api_demo_image_file_id,
        }),
      }
    case 'TEMPLATE_RESPONSE':
      return { type, content: string(item.content) }
    case 'THINK':
      return {
        type,
        content: string(item.content),
        elapsed_secs: nullable(number)(item.elapsed_secs),
      }
    case 'TIP':
      return { type, content: string(item.content), style: tipStyle(item.style) }
    case 'CONTENT_RISK':
      return { type, content: string(item.content), style: tipStyle(item.style) }
    case 'PARTIAL_FILE_READ': {
      const ratio = number(item.ratio)
      return { type, ratio: ratio >= 0 && ratio <= 100 ? ratio : invalid() }
    }
    case 'TOOL_SEARCH':
      return {
        type,
        queries: list(string)(item.queries),
        results: list(searchResult)(item.results),
        ...('status' in item ? { status: searchStatus(item.status) } : {}),
        ...toolMetadata(item),
      }
    case 'TOOL_OPEN':
      return {
        type,
        status: searchStatus(item.status),
        url: nullable(string)(item.url),
        title: nullable(string)(item.title),
        ...('snippet' in item ? { snippet: nullable(string)(item.snippet) } : {}),
        ...('site_name' in item ? { site_name: nullable(string)(item.site_name) } : {}),
        published_at: nullable(time)(item.published_at),
        ...toolMetadata(item),
      }
    case 'TOOL_FIND':
      return {
        type,
        status: oneOf('WIP', 'FINISHED', 'NO_RESULT', 'FAILED')(item.status),
        ...('pattern' in item ? { pattern: string(item.pattern) } : {}),
        ...toolMetadata(item),
      }
    case 'READ_LINK':
      return {
        type,
        results: list<ReadLinkResult>((result) => {
          const entry = record(result)
          return {
            signature: string(entry.signature),
            ...('url' in entry ? { url: string(entry.url) } : {}),
            ...('title' in entry ? { title: nullable(string)(entry.title) } : {}),
            ...(typeof entry.api_demo_excerpt === 'string' && {
              api_demo_excerpt: entry.api_demo_excerpt.slice(0, 1000),
            }),
            ...((entry.api_demo_status === 'WIP' || entry.api_demo_status === 'FAILED') && {
              api_demo_status: entry.api_demo_status,
            }),
          }
        })(item.results),
      }
    case 'FILE':
      return { type, files: list(fileEntry)(item.files) }
    case 'TOOL_IMAGE_SEARCH':
      return {
        type,
        status: searchStatus(item.status),
        ...('image_indexes' in item ? { image_indexes: list(count)(item.image_indexes) } : {}),
        ...toolMetadata(item),
        results: list((result) => {
          const entry = record(result)
          return {
            title: string(entry.title),
            source_page_url: string(entry.source_page_url),
            snippet: string(entry.snippet),
            site_name: nullable(string)(entry.site_name),
            published_at: nullable(time)(entry.published_at),
          }
        })(item.results),
      }
    default:
      return invalid()
  }
}

/** 单个内容片段不兼容不影响其余消息；容器、元数据和后续消息树校验仍严格执行。 */
const fragment: Read<Fragment | null> = (value) => {
  try {
    return readFragment(value)
  } catch (error) {
    if (error instanceof BackupError && error.key === 'backupIncomplete') {
      return null
    }
    throw error
  }
}

const readImageGeneration: Read<ImageGenerationTrace> = (value) => {
  const trace = record(value)
  const target = trace.target === undefined ? undefined : record(trace.target)
  const references = trace.references === undefined ? undefined : record(trace.references)
  return {
    phase: oneOf(...IMAGE_GENERATION_PHASES)(trace.phase),
    ...(trace.chatFallback !== undefined && { chatFallback: boolean(trace.chatFallback) }),
    ...(target && { target: {
      provider: oneOf(...IMAGE_PROVIDERS)(target.provider),
      model: string(target.model),
      protocol: oneOf(...BUILTIN_IMAGE_PROVIDERS)(target.protocol),
      selection: oneOf(...IMAGE_MODEL_SELECTIONS)(target.selection),
    } }),
    ...(references && { references: {
      attachments: count(references.attachments),
      previous: boolean(references.previous),
    } }),
    ...(trace.prompt !== undefined && { prompt: string(trace.prompt) }),
    ...(trace.endpoint !== undefined && { endpoint: string(trace.endpoint) }),
    ...(trace.httpStatus !== undefined && { httpStatus: count(trace.httpStatus) }),
  }
}

const readMode = (value: unknown) =>
  value === 'fast' || value === 'expert' || value === 'rp' ? value : undefined
const readModel = (value: unknown) =>
  value === 'deepseek-flash' || value === 'deepseek-v4-pro' ? value : undefined

const readRpCompaction = (value: unknown) => {
  if (!value) {
    return
  }
  const item = record(value)
  const summary = readRpSummary(item.summary)
  const window = count(item.window)
  return summary && window
    ? { before: count(item.before), after: count(item.after), window, summary }
    : undefined
}

const message: Read<ChatMessage> = (value) => {
  const item = record(value)
  const role = oneOf('USER', 'ASSISTANT')(item.role)
  const rpSummary =
    role === 'ASSISTANT' ? readRpSummary(item.api_demo_rp_summary) : undefined
  const writingLength =
    role === 'USER' && item.api_demo_writing_length === null
      ? null
      : readWritingLengthTarget(item.api_demo_writing_length)
  const video = role === 'USER' && item.video !== undefined ? record(item.video) : null
  const videoDescription = readMediaDescription(video?.description)
  const mode = readMode(item.api_demo_mode)
  const model = role === 'ASSISTANT' ? readModel(item.api_demo_model) : undefined
  const images =
    role === 'ASSISTANT' && item.api_demo_generated_images !== undefined
      ? list((value) => {
          const image = record(value)
          const dataUrl = string(image.data_url)
          if (
            dataUrl.length > 32 * 1024 ||
            !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(dataUrl)
          ) {
            return invalid()
          }
          return {
            data_url: dataUrl,
            ...(typeof image.title === 'string' && { title: image.title.slice(0, 40) }),
            ...(typeof image.file_id === 'string' && { file_id: image.file_id }),
          }
        })(item.api_demo_generated_images)
      : undefined
  const cloudImages =
    role === 'ASSISTANT' && item.api_demo_cloud_images !== undefined
      ? list((value) => {
          const image = record(value)
          const fileId = string(image.file_id)
          const model = string(image.model)
          if (!fileId || !model || model.length > MAX_IMAGE_MODEL_ID_LENGTH) {return invalid()}
          return {
            file_id: fileId,
            provider: oneOf(...IMAGE_PROVIDERS)(image.provider),
            model,
            mime_type: oneOf(...IMAGE_MIME_TYPES)(image.mime_type),
          }
        })(item.api_demo_cloud_images)
      : undefined
  return {
    id: count(item.id),
    parent_id: nullable(count)(item.parent_id),
    ...(role === 'ASSISTANT' && item.api_demo_edited === true && { api_demo_edited: true }),
    ...(item.api_demo_inherited === true && { api_demo_inherited: true }),
    role,
    status: oneOf(
      'WIP',
      'FINISHED',
      'CONTENT_FILTER',
      'FAILED',
      'INCOMPLETE',
      'CONTEXT_LENGTH_EXCEEDED',
      'TIMEOUT'
    )(item.status),
    thinking_enabled: boolean(item.thinking_enabled),
    search_enabled: boolean(item.search_enabled),
    ...(mode && { api_demo_mode: mode }),
    ...(model && { api_demo_model: model }),
    accumulated_token_usage: count(item.accumulated_token_usage),
    inserted_at: time(item.inserted_at),
    fragments: list(fragment)(item.fragments).filter((item): item is Fragment => item !== null),
    ...(rpSummary && { api_demo_rp_summary: rpSummary }),
    ...(role === 'ASSISTANT' && {
      api_demo_rp_compaction: readRpCompaction(item.api_demo_rp_compaction),
      api_demo_rp_next_compaction: readRpCompaction(item.api_demo_rp_next_compaction),
    }),
    ...(writingLength !== undefined && { api_demo_writing_length: writingLength }),
    ...(images?.length && { api_demo_generated_images: images }),
    ...(cloudImages?.length && { api_demo_cloud_images: cloudImages }),
    ...(role === 'ASSISTANT' && item.api_demo_image_generation !== undefined && {
      api_demo_image_generation: readImageGeneration(item.api_demo_image_generation),
    }),
    ...(video && {
      video: {
        id: string(video.id),
        name: string(video.name),
        size: count(video.size),
        mimeType: string(video.mimeType),
        frameIds: list(string)(video.frameIds),
        ...(video.transcript !== undefined && { transcript: string(video.transcript) }),
        ...(videoDescription && { description: videoDescription }),
        export_path: nullable(string)(video.export_path),
      },
    }),
  }
}

/** 会话 ID 用于拼接条目名，不能含路径分隔符 */
const sessionId: Read<string> = (value) => {
  const id = string(value)
  return id && !/[/\\]/.test(id) && id !== '.' && id !== '..' ? id : invalid()
}

/** 版本号用于校验归档格式兼容性；字段结构由各字段的校验函数保证。 */
export const checkManifest = (value: unknown): void => {
  const version = record(value).export_format_version
  if (typeof version === 'number' && version > EXPORT_FORMAT_VERSION) {
    fail('backupNewerVersion')
  }
  if (version !== EXPORT_FORMAT_VERSION) {
    fail('backupInvalidVersion')
  }
}

export const readSessionIndex: Read<SessionIndexEntry[]> = list((value) => {
  const item = record(value)
  return {
    id: sessionId(item.id),
    title: nullable(string)(item.title),
    pinned: item.pinned === true,
    message_count: count(item.message_count),
    inserted_at: time(item.inserted_at),
    updated_at: time(item.updated_at),
  }
})

export const readSessionFile: Read<SessionFile> = (value) => {
  const item = record(value)
  const mode = readMode(item.mode)
  const initialMode = readMode(item.api_demo_initial_mode)
  const rpModel = readModel(item.api_demo_rp_model)
  const modeSettings: SessionFile['api_demo_mode_settings'] =
    item.api_demo_mode_settings === undefined ? undefined : {}
  if (modeSettings) {
    const fields = record(item.api_demo_mode_settings)
    for (const key of ['fast', 'expert', 'rp'] as const) {
      if (fields[key] !== undefined) {
        const options = record(fields[key])
        modeSettings[key] = { thinking: boolean(options.thinking), search: boolean(options.search) }
      }
    }
  }
  const memory = item.api_demo_memory === undefined ? undefined : record(item.api_demo_memory)
  const liveMemory =
    item.origin === 'live' && item.api_demo_live_memory !== undefined
      ? record(item.api_demo_live_memory)
      : undefined
  return {
    id: sessionId(item.id),
    title: nullable(string)(item.title),
    pinned: item.pinned === true,
    ...(mode && { mode }),
    ...(initialMode && { api_demo_initial_mode: initialMode }),
    ...(rpModel && { api_demo_rp_model: rpModel }),
    ...(modeSettings && { api_demo_mode_settings: modeSettings }),
    ...(item.api_demo_fork_number !== undefined && {
      api_demo_fork_number: count(item.api_demo_fork_number),
    }),
    ...(item.origin === 'chat' || item.origin === 'live' ? { origin: item.origin } : {}),
    ...(liveMemory && {
      api_demo_live_memory: {
        enabled: boolean(liveMemory.enabled),
        ...(liveMemory.source_id !== undefined && { source_id: sessionId(liveMemory.source_id) }),
      },
    }),
    ...(memory && {
      api_demo_memory: {
        enabled: boolean(memory.enabled),
        active: boolean(memory.active),
        ...(memory.processed_user_message_ids !== undefined && {
          processed_user_message_ids: list(count)(memory.processed_user_message_ids),
        }),
      },
    }),
    current_message_id: count(item.current_message_id),
    inserted_at: time(item.inserted_at),
    updated_at: time(item.updated_at),
    messages: list(message)(item.messages),
  }
}
