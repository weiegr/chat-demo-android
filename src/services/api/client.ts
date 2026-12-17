import { observeMessage, withToolBilling } from '../billing/capture.js'
import type { ModelCall } from '../billing/model.js'
import { translate, type TranslationMessage } from '../../i18n/index.js'
import { throwIfAborted } from '../../utils/abort.js'
import { resizeUploadImage } from '../../utils/resizeUploadImage.js'
import { recordDiagnostic } from '../diagnostics.js'
import { readMessageEvent } from './parseEvent.js'
import { readServerSentEvents } from './sse.js'
import { buildStructuredRequest, createStructuredStream } from './structuredThinking.js'
import type {
  ApiErrorBody,
  CreateMessageRequest,
  FileObject,
  FilePurpose,
  MessageStreamEvent,
} from './types.js'

/** 构建期 API 地址，默认 https://api.deepseek.com；本地开发支持开发服务器代理 */
export const API_ORIGIN = __API_ORIGIN__
/** Anthropic 兼容接口的前缀 */
const ANTHROPIC_BASE_URL = `${API_ORIGIN}/anthropic/v1`
/** 引用 Files API 上传的图片、调用 Anthropic 兼容 Files API 时必须携带 */
const FILES_BETA = 'files-api-2025-04-14'

export type ApiErrorKind =
  /** 非 2xx 响应 */
  | 'http'
  /** 流中返回的错误帧（如等待生成超时），随后连接关闭 */
  | 'stream'
  /** 请求没有到达服务端（断网、跨域被拦截等） */
  | 'network'
  /** 流在 message_stop 之前结束 */
  | 'interrupted'
  /** OCR 已开始，错误通过 HTTP 200 的 JSON 响应体返回 */
  | 'ocr'
  /** 响应不符合协议（如非 SSE 响应） */
  | 'protocol'

export class ApiError extends Error {
  readonly localMessage?: TranslationMessage

  constructor(
    readonly kind: ApiErrorKind,
    message: string | TranslationMessage,
    readonly status?: number,
    readonly code?: string
  ) {
    super(typeof message === 'string' ? message : translate(message.key, message.params))
    this.name = 'ApiError'
    this.localMessage = typeof message === 'string' ? undefined : message
  }
}

export const isErrorBody = (value: unknown): value is ApiErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  'error' in value &&
  typeof (value as ApiErrorBody).error?.message === 'string'

const errorCode = ({ error }: ApiErrorBody) =>
  typeof error.code === 'string'
    ? error.code
    : typeof error.type === 'string'
      ? error.type
      : undefined

const readErrorResponse = async (
  response: Response,
  kind: 'http' | 'protocol' = 'http',
  fallback = response.statusText
): Promise<ApiError> => {
  const text = await response.text().catch(() => '')
  let message = text || fallback
  let code: string | undefined
  try {
    const body: unknown = JSON.parse(text)
    if (isErrorBody(body)) {
      message = body.error.message
      code = errorCode(body)
    }
  } catch {
    // 非 JSON 响应体直接展示原文
  }
  return new ApiError(kind, message, response.status, code)
}

export const request = async (url: string, init: RequestInit): Promise<Response> => {
  const started = performance.now()
  const action = url.endsWith('/files')
    ? 'upload'
    : url.endsWith('/messages') || url.endsWith('/beta/chat/completions')
      ? 'chat'
      : url.endsWith('/ocr')
        ? 'ocr'
        : 'other'
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) {
      throw error
    }
    recordDiagnostic('api_network_error', 0, performance.now() - started, { action })
    throw new ApiError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    recordDiagnostic('api_http_error', response.status, performance.now() - started, { action })
    throw await readErrorResponse(response)
  }
  return response
}

const anthropicHeaders = (apiKey: string, beta: boolean): Record<string, string> => ({
  // DeepSeek 兼容接口的鉴权方式，也可使用 Authorization: Bearer。
  'x-api-key': apiKey,
  // Files API 和通过 file_id 引用附件时必传。
  ...(beta ? { 'anthropic-beta': FILES_BETA } : {}),
})

/** 用 GET /models 校验 API Key（不产生费用） */
export const verifyApiKey = async (apiKey: string, signal?: AbortSignal): Promise<void> => {
  await request(`${API_ORIGIN}/models`, {
    method: 'GET',
    cache: 'no-store',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
  })
}

/**
 * POST /anthropic/v1/files 上传附件（不设过期时间，会话里的历史附件一直可用）。
 * purpose 为 null 时不传该字段（图片）；purpose 必须排在 file 之前。
 */
export const uploadFile = async (
  apiKey: string,
  file: File,
  purpose: FilePurpose | null,
  signal?: AbortSignal,
  { forceReencode = false }: { forceReencode?: boolean } = {}
): Promise<FileObject> => {
  const form = new FormData()
  if (purpose) {
    form.append('purpose', purpose)
  }
  form.append(
    'file',
    purpose === null ? await resizeUploadImage(file, signal, { forceReencode }) : file
  )
  const upload = async (report?: (response: Response, units?: number) => void) => {
    const response = await request(`${ANTHROPIC_BASE_URL}/files`, {
      method: 'POST',
      headers: anthropicHeaders(apiKey, true),
      body: form,
      signal,
    })
    const result = (await response.json()) as FileObject & { page_count?: number }
    if (result?.id) {
      report?.(response, result.page_count)
    }
    return result
  }
  return purpose === 'rich_layout_recognition' ? withToolBilling('parse', signal, upload) : upload()
}

/** DELETE /anthropic/v1/files/{file_id} */
export const deleteFile = async (apiKey: string, fileId: string): Promise<void> => {
  await request(`${ANTHROPIC_BASE_URL}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: anthropicHeaders(apiKey, true),
  })
}

const hasFile = (body: CreateMessageRequest) =>
  body.messages.some(
    (message) =>
      typeof message.content !== 'string' &&
      message.content.some(
        (block) =>
          (block.type === 'image' || block.type === 'document') && block.source.type === 'file'
      )
  )

/** 默认走 Messages。仅在明确开启结构化思考且本轮可转换时使用 Chat Prefix Completion。 */
export async function* streamMessage(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal,
  purpose: ModelCall = 'chat',
  structuredThinking = false
): AsyncGenerator<MessageStreamEvent> {
  const meter = observeMessage(purpose, signal, body.model)
  let response: Response | undefined
  let adapter: ReturnType<typeof createStructuredStream> | undefined
  try {
    throwIfAborted(signal)
    const structured = structuredThinking && purpose === 'chat' && buildStructuredRequest(body)
    const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream' }
    if (structured) {
      try {
        response = await request(`${API_ORIGIN}/beta/chat/completions`, {
          method: 'POST',
          headers: { ...headers, Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(structured),
          signal,
        })
        adapter = createStructuredStream(Boolean(body.title?.enabled))
      } catch (error) {
        // 只在服务端明确拒绝该端点或参数时回退，不重发已开始生成、网络失败或取消的请求。
        if (
          signal.aborted ||
          !(error instanceof ApiError) ||
          (error.status !== 400 && error.status !== 404 && error.status !== 422)
        ) {
          throw error
        }
      }
    }
    response ??= await request(`${ANTHROPIC_BASE_URL}/messages`, {
      method: 'POST',
      headers: { ...headers, ...anthropicHeaders(apiKey, hasFile(body)) },
      body: JSON.stringify({ ...body, stream: true }),
      signal,
    })
    meter.response(response)
    const contentType = response.headers.get('Content-Type') ?? ''
    if (!response.body || !contentType.includes('text/event-stream')) {
      throw await readErrorResponse(response, 'protocol', '')
    }
    for await (const { event: eventName, data } of readServerSentEvents(response.body, signal)) {
      throwIfAborted(signal)
      const done = adapter && data.trim() === '[DONE]'
      let payload: unknown
      try {
        if (!done) {
          payload = JSON.parse(data)
        }
      } catch {
        if (eventName !== 'error') {
          continue
        }
      }
      if (isErrorBody(payload)) {
        throw new ApiError('stream', payload.error.message, undefined, errorCode(payload))
      }
      if (eventName === 'error') {
        throw new ApiError('stream', data)
      }
      const events = adapter
        ? done
          ? adapter.finish()
          : adapter.push(payload)
        : [readMessageEvent(payload)]
      for (const event of events) {
        if (!event) {
          continue
        }
        if (
          event.type === 'message_start' ||
          event.type === 'message_delta' ||
          event.type === 'content_block_start'
        ) {
          meter.event(adapter ? event : payload)
        }
        yield event
        if (event.type === 'message_stop') {
          return
        }
      }
      if (done) {
        break
      }
    }
    throwIfAborted(signal)
    // 服务端没有提供错误内容时保持为空，不推测断流原因。
    throw new ApiError('interrupted', '')
  } catch (error) {
    if (response && !signal.aborted) {
      recordDiagnostic('api_stream_error', response.status)
    }
    throw error
  } finally {
    meter.finish()
  }
}
