import { asCount, fields } from '../billing/model.js'
import { readChatMetadata, readServerToolCall } from './chatCompletionTools.js'
import type {
  CreateMessageRequest,
  MessageStreamEvent,
  MessageUsage,
  ServerToolUseBlock,
  StopReason,
} from './types.js'

// 我们只给思考预填首个数字。服务端会从其后续写，不会把这个数字回显在增量里。
const PREFIX = '1'

/** RP 模式保持角色扮演原有的思考风格，不启用结构化前缀。 */
export const canStructureThinking = (enabled: boolean, mode: 'fast' | 'expert' | 'rp') =>
  enabled && mode !== 'rp'

/** 只转换可无损表示的纯文本新轮次。附件、阅读链接的签名历史和续接均保留 Messages 协议。 */
export const buildStructuredRequest = (body: CreateMessageRequest) => {
  if (
    body.thinking.type !== 'enabled' ||
    body.tool_choice ||
    body.messages.at(-1)?.role !== 'user'
  ) {
    return
  }
  const messages: Record<string, unknown>[] = []
  if (body.system) {
    messages.push({ role: 'system', content: body.system })
  }
  for (const { role, content } of body.messages) {
    let text = ''
    if (typeof content === 'string') {
      text = content
    } else {
      for (const block of content) {
        if (block.type !== 'text') {
          return
        }
        text += block.text
      }
    }
    messages.push({ role, content: text, ...(role === 'assistant' && { reasoning_content: '' }) })
  }
  messages.push({ role: 'assistant', prefix: true, content: null, reasoning_content: PREFIX })
  const tools = body.tools?.map((tool) =>
    'input_schema' in tool
      ? {
          type: 'function',
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.input_schema,
          },
        }
      : { type: tool.type }
  )
  // Flash 只有在 Chatbot 扩展模式下才接受 prefix 和客户端工具共用。
  // 关闭搜索时用 title 启用该模式，不开启搜索，也不采用额外生成的标题。
  const needsTitle =
    body.model === 'deepseek-flash' &&
    tools?.length &&
    tools.every((tool) => tool.type === 'function') &&
    !body.title?.enabled
  return {
    ...body,
    messages,
    tools,
    ...(needsTitle && { title: { enabled: true } }),
    stream: true,
    stream_options: { include_usage: true },
  }
}

const readUsage = (value: unknown): MessageUsage | undefined => {
  const usage = fields(value)
  const total = asCount(usage.prompt_tokens)
  const output = asCount(usage.completion_tokens)
  if (total === undefined || output === undefined) {
    return
  }
  const miss = asCount(usage.prompt_cache_miss_tokens)
  const hit =
    asCount(usage.prompt_cache_hit_tokens) ??
    asCount(fields(usage.prompt_tokens_details).cached_tokens) ??
    (miss === undefined ? 0 : total - miss)
  if (hit < 0 || hit > total) {
    return
  }
  const details = fields(usage.completion_tokens_details)
  const tools = fields(usage.server_tool_use)
  return {
    input_tokens: total - hit,
    cache_read_input_tokens: hit,
    cache_creation_input_tokens: 0,
    output_tokens: output,
    output_tokens_details: {
      thinking_tokens: asCount(details.reasoning_tokens),
      safety_tokens: asCount(details.safety_tokens),
    },
    ...(usage.server_tool_use != null && {
      server_tool_use: {
        tool_search: asCount(tools.tool_search),
        tool_fetch: asCount(tools.tool_fetch),
        tool_image_search: asCount(tools.tool_image_search),
      },
    }),
  }
}

const stopReason = (reason: unknown): StopReason | undefined => {
  switch (reason) {
    case 'stop':
      return 'end_turn'
    case 'length':
      return 'max_tokens'
    case 'tool_calls':
      return 'tool_use'
    case 'content_filter':
      return 'refusal'
    default:
      return undefined
  }
}

type FunctionCall = { id: string; name: string; args: string }

/** 把 /beta/chat/completions 的单条流转换为应用已有的内容块事件。 */
export const createStructuredStream = (wantTitle: boolean) => {
  let started = false
  let signature = ''
  let prefix = PREFIX
  let index = 0
  let active: 'thinking' | 'text' | undefined
  let reason: StopReason | undefined
  let title: string | undefined
  let usage: MessageUsage | undefined
  const functions = new Map<number, FunctionCall>()
  const serverCalls = new Map<string, ServerToolUseBlock>()

  const close = (events: MessageStreamEvent[]) => {
    if (active) {
      events.push({ type: 'content_block_stop', index: index++ })
      active = undefined
    }
  }

  const push = (payload: unknown): MessageStreamEvent[] => {
    const events: MessageStreamEvent[] = []
    const chunk = fields(payload)
    // include_usage 也可能单独发一帧，choices 为空数组。
    usage = readUsage(chunk.usage) ?? usage
    if (!Array.isArray(chunk.choices) || !chunk.choices.length || reason) {
      return events
    }
    if (!started) {
      started = true
      signature = typeof chunk.id === 'string' ? chunk.id : ''
      const model = typeof chunk.model === 'string' ? chunk.model : ''
      events.push({ type: 'message_start', message: { id: signature, model } })
    }
    const choice = fields(chunk.choices[0])
    const delta = fields(choice.delta)
    const thought = delta.reasoning_content
    if (typeof thought === 'string' && thought) {
      if (active !== 'thinking') {
        close(events)
        active = 'thinking'
        events.push({
          type: 'content_block_start',
          index,
          content_block: { type: 'thinking', thinking: '', signature },
        })
      }
      events.push({
        type: 'content_block_delta',
        index,
        delta: { type: 'thinking_delta', thinking: prefix + thought },
      })
      prefix = ''
    }
    if (choice.server_tool_event) {
      close(events)
      const block = readServerToolCall(choice.server_tool_event, serverCalls)
      if (block) {
        events.push({ type: 'content_block_start', index, content_block: block })
        events.push({ type: 'content_block_stop', index: index++ })
      }
    }
    if (typeof delta.content === 'string' && delta.content) {
      if (active !== 'text') {
        close(events)
        active = 'text'
        events.push({
          type: 'content_block_start',
          index,
          content_block: { type: 'text', text: '' },
        })
      }
      events.push({
        type: 'content_block_delta',
        index,
        delta: { type: 'text_delta', text: delta.content },
      })
    }
    if (Array.isArray(delta.tool_calls)) {
      close(events)
      for (const raw of delta.tool_calls) {
        const call = fields(raw)
        const key = asCount(call.index)
        if (key === undefined) {
          continue
        }
        const tool = functions.get(key) ?? { id: '', name: '', args: '' }
        const fn = fields(call.function)
        if (typeof call.id === 'string') {
          tool.id += call.id
        }
        if (typeof fn.name === 'string') {
          tool.name += fn.name
        }
        if (typeof fn.arguments === 'string') {
          tool.args += fn.arguments
        }
        functions.set(key, tool)
      }
    }
    reason = stopReason(choice.finish_reason)
    if (reason) {
      close(events)
      if (wantTitle && typeof delta.title === 'string') {
        title = delta.title
      }
      const metadata = readChatMetadata(delta)
      if (metadata) {
        events.push(metadata)
      }
    }
    return events
  }

  const finish = (): MessageStreamEvent[] => {
    if (!reason) {
      return []
    }
    const events: MessageStreamEvent[] = []
    // 只有收到 tool_calls 和 [DONE] 后才交出工具参数，避免执行断流时的半截调用。
    if (reason === 'tool_use') {
      for (const { id, name, args } of functions.values()) {
        if (!id || !name) {
          return []
        }
        events.push({
          type: 'content_block_start',
          index,
          content_block: { type: 'tool_use', id, name, input: {} },
        })
        events.push({
          type: 'content_block_delta',
          index,
          delta: { type: 'input_json_delta', partial_json: args },
        })
        events.push({ type: 'content_block_stop', index: index++ })
      }
    }
    events.push({
      type: 'message_delta',
      delta: { stop_reason: reason, stop_sequence: null, title },
      usage,
    })
    events.push({ type: 'message_stop' })
    return events
  }

  return { push, finish }
}
