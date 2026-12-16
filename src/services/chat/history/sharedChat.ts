import { BackupError, fail } from './errors.js'
import { readSessionFile } from './schema.js'
import { toLocalSession } from './toLocal.js'

const invalid = () => fail('shareContentInvalid')

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : invalid()

const timestamp = (value: unknown) => {
  const date = new Date(
    typeof value === 'number' ? Math.round(value * 1000) : Date.parse(String(value))
  )
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

/** 分享接口的搜索词可能是对象，时间为 Unix 秒。归档转换器会再校验搜索结果的链接。 */
const shareFragment = (value: unknown) => {
  const item = record(value)
  switch (item.type) {
    case 'REQUEST':
    case 'RESPONSE':
    case 'TEMPLATE_RESPONSE':
    case 'THINK':
      return { type: item.type, content: item.content, elapsed_secs: item.elapsed_secs ?? null }
    case 'SEARCH':
    case 'TOOL_SEARCH':
      return {
        type: 'TOOL_SEARCH',
        queries: Array.isArray(item.queries)
          ? item.queries.map((q) => (typeof q === 'string' ? q : record(q).query))
          : [],
        results: Array.isArray(item.results)
          ? item.results.map((entry) => {
              const result = record(entry)
              return {
                url: result.url,
                title: result.title ?? '',
                snippet: result.snippet ?? '',
                site_name: result.site_name ?? null,
                published_at: timestamp(result.published_at),
              }
            })
          : [],
      }
    case 'TOOL_OPEN':
      return { ...item, published_at: timestamp(item.published_at) }
    case 'TOOL_FIND':
      return item
    default:
      // 分享链接不提供归档原件，不为附件创建无法打开的本地引用。
      return null
  }
}

export const readSharedChat = async (shareId: string, payload: unknown) => {
  const result = record(payload)
  const data = record(result.data)
  if (result.code !== 0 || data.biz_code !== 0) {
    return fail('historyUrlExpiredOrNotFound')
  }
  const chat = record(data.biz_data)
  if (!Array.isArray(chat.messages) || !chat.messages.length) {
    return invalid()
  }
  // 分享者可以仅选中部分轮次，原 parent_id 可能指向未分享的消息。按分享顺序重建单条路径。
  const now = new Date().toISOString()
  const messages = chat.messages.map((value: unknown, index) => {
    const message = record(value)
    if (!Array.isArray(message.fragments)) {
      return invalid()
    }
    return {
      id: index + 1,
      parent_id: index || null,
      role: message.role,
      status: message.status ?? 'FINISHED',
      thinking_enabled: message.thinking_enabled ?? false,
      search_enabled: message.search_enabled ?? false,
      accumulated_token_usage: message.accumulated_token_usage ?? 0,
      inserted_at: timestamp(message.inserted_at) ?? now,
      fragments: message.fragments.map(shareFragment).filter(Boolean),
    }
  })
  // 用稳定 ID 去重，避免在会话 ID 和导出文件名里暴露分享链接。
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(shareId))
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
  try {
    const file = readSessionFile({
      id: 'deepseek-share-' + hash,
      title: chat.title ?? null,
      inserted_at: messages[0].inserted_at,
      updated_at: now,
      current_message_id: messages.length,
      messages,
    })
    const { session } = toLocalSession(file)
    const first = session.messages[0]
    if (
      first.role !== 'user' ||
      session.messages.some((message) =>
        message.role === 'user' ? !message.content.trim() : !message.blocks.length
      )
    ) {
      return invalid()
    }
    session.title = session.title.trim() || first.content.trim().slice(0, 50)
    return session
  } catch (error) {
    if (error instanceof BackupError) {
      return invalid()
    }
    throw error
  }
}
