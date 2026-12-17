import { asCount, fields } from '../billing/model.js'
import type {
  ChatMetadata,
  ServerToolBlock,
  ServerToolInput,
  ServerToolUseBlock,
  WebSearchResult,
} from './types.js'

const stringOrNull = (value: unknown) => (typeof value === 'string' ? value : null)

const readAction = (value: unknown): ServerToolInput | undefined => {
  const { type, queries, url, pattern } = fields(value)
  if (type === 'search' && Array.isArray(queries) && queries.every((q) => typeof q === 'string')) {
    return { action: type, queries }
  }
  if (typeof url === 'string') {
    if (type === 'read_link' || type === 'open_page') {
      return { action: type, url }
    }
    if (type === 'find_in_page' && typeof pattern === 'string') {
      return { action: type, url, pattern }
    }
  }
  return undefined
}

const readSource = (value: unknown): WebSearchResult[] => {
  const source = fields(value)
  if (typeof source.url !== 'string') {
    return []
  }
  const image = stringOrNull(source.image_url)
  return [
    {
      type: 'web_search_result',
      title: stringOrNull(source.title) ?? source.url,
      url: source.url,
      ...(image && { image_url: image }),
      snippet: stringOrNull(source.snippet) ?? '',
      site_name: stringOrNull(source.site_name),
      site_icon: stringOrNull(source.site_icon),
      page_age: stringOrNull(source.published_at),
      encrypted_content: '',
    },
  ]
}

/** 同一步可并发多个搜索或阅读，按 id 关联分开发送的 action 和结果。 */
export const readServerToolCall = (
  value: unknown,
  pending: Map<string, ServerToolUseBlock>
): ServerToolBlock | undefined => {
  const event = fields(value)
  const call = fields(event.call)
  const { id } = call
  if (typeof id !== 'string' || !id) {
    return
  }
  if (event.type === 'call_started') {
    const { kind, type: name } = call
    const input = readAction(call.action)
    if (
      !input ||
      (name !== 'deepseek_web_search' && name !== 'deepseek_read_url') ||
      (kind !== 'search' &&
        kind !== 'deep_search' &&
        kind !== 'read_link' &&
        kind !== 'image_search' &&
        kind !== 'deep_image_search')
    ) {
      return
    }
    const block: ServerToolUseBlock = {
      type: 'server_tool_use',
      id,
      name,
      kind,
      input,
      caller: { type: 'direct' },
    }
    pending.set(id, block)
    return block
  }
  const start = pending.get(id)
  if (event.type !== 'call_completed' || !start) {
    return
  }
  pending.delete(id)
  const completed = call.status === 'completed'
  if (start.input.action === 'search' && start.kind !== 'read_link') {
    return {
      type: 'web_search_tool_result',
      tool_use_id: id,
      kind: start.kind,
      content: completed
        ? Array.isArray(call.sources)
          ? call.sources.flatMap(readSource)
          : []
        : [{ type: 'web_search_tool_result_error', error_code: 'unavailable' }],
    }
  }
  const page = fields(call.page)
  const { code } = fields(call.error)
  return {
    type: 'web_fetch_tool_result',
    tool_use_id: id,
    kind: start.kind === 'read_link' ? 'read_link' : 'deep_search',
    content:
      completed && typeof page.url === 'string'
        ? {
            type: 'web_fetch_result',
            url: page.url,
            published_at: stringOrNull(page.published_at),
            content: {
              type: 'document',
              source: { type: 'text', media_type: 'text/plain', data: '' },
              title: stringOrNull(page.title),
            },
          }
        : {
            type: 'web_fetch_tool_result_error',
            error_code:
              code === 'url_not_accessible' || code === 'url_not_allowed' ? code : 'unavailable',
          },
  }
}

/** 末帧还含前面各步的完整思考与搜索结果，不重复插入这些内容。 */
export const readChatMetadata = (delta: Record<string, unknown>): ChatMetadata | undefined => {
  const signatures = new Map<string, string>()
  const citations: ChatMetadata['citations'] = []
  if (Array.isArray(delta.server_tool_calls)) {
    for (const step of delta.server_tool_calls) {
      const { calls } = fields(step)
      if (!Array.isArray(calls)) {
        continue
      }
      for (const raw of calls) {
        const { id, signature } = fields(raw)
        if (typeof id === 'string' && typeof signature === 'string') {
          signatures.set(id, signature)
        }
      }
    }
  }
  if (Array.isArray(delta.annotations)) {
    for (const raw of delta.annotations) {
      const { end_index, title, url } = fields(fields(raw).url_citation)
      const end = asCount(end_index)
      if (end && typeof url === 'string') {
        citations.push({ end, url, title: stringOrNull(title) })
      }
    }
  }
  if (signatures.size || citations.length) {
    return { type: 'chat_metadata', signatures, citations: citations.sort((a, b) => a.end - b.end) }
  }
  return undefined
}
