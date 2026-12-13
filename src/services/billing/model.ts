import type { AssistantMessage, Message } from '../chat/types.js'

/** Local, versioned measurements. No keys, endpoint strings, server IDs or message content. */
// The first preview did not persist its manual scenario. Keep it readable, never reconstruct a bill.
export const previousRateCard = 'ds-20261214'
export const rateCard = 'ds-20261214-auto-v2'
export const firstMeasuredAt = Date.UTC(2026, 11, 13, 16)
export const modelCalls = [
  'chat',
  'continue',
  'toolReply',
  'live',
  'planSearch',
  'compact',
  'rewrite',
  'describe',
  'recall',
  'memory',
  'planImage',
] as const
export const toolCalls = ['search', 'fetch', 'ocr', 'parse', 'tts', 'asr', 'image'] as const
export type ModelCall = (typeof modelCalls)[number]
export type ToolCall = (typeof toolCalls)[number]
export type CallKind = ModelCall | ToolCall | 'legacy'
export type Model = 'flash' | 'pro' | 'unknown'
export type Tokens = {
  read?: number
  fresh?: number
  write?: number
  output?: number
  thinking?: number
  safety?: number
  serverSearch?: number
  searchResults?: number
  serverFetch?: number
  fetchBlocks?: number
  imageSearch?: number
}
export type BillEntry = Tokens & {
  id: string
  /** Missing legacy clocks must not fall back to message creation or import time. */
  at?: number | null
  kind: CallKind
  source: 'deepseek' | 'other' | 'unknown'
  model?: Model
  status: 'done' | 'partial' | 'legacy'
  card?: typeof rateCard | typeof previousRateCard
  /** Successful requests, parsed pages, submitted weighted TTS chars or ASR seconds. */
  units?: number
}

export const asCount = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined

export const fields = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

/** Match aliases on new calls only, never infer an old rate from a display label. */
export const modelOf = (name: unknown): Model => {
  switch (typeof name === 'string' ? name.toLowerCase() : '') {
    case 'deepseek-flash':
    case 'deepseek-v4.1-flash-1017':
    case 'deepseek-v4-flash':
    case 'deepseek-v4-flash-vision-exp':
      return 'flash'
    case 'deepseek-v4-pro':
    case 'deepseek-v4-pro-0813':
      return 'pro'
    default:
      return 'unknown'
  }
}

export const breakdown = (output: number | undefined, thinking: unknown, safety: unknown) => {
  const t = asCount(thinking)
  const s = asCount(safety)
  if (output === undefined || (t ?? 0) + (s ?? 0) > output) {
    return {}
  }
  return { thinking: t, safety: s }
}

/** Messages: input_tokens is the MISS column, not total input. Output already includes details. */
export const messageTokens = (value: unknown): Tokens => {
  const usage = fields(value)
  const details = fields(usage.output_tokens_details)
  const output = asCount(usage.output_tokens)
  const tools = fields(usage.server_tool_use)
  return {
    fresh: asCount(usage.input_tokens),
    read: asCount(usage.cache_read_input_tokens),
    write: asCount(usage.cache_creation_input_tokens),
    output,
    ...breakdown(output, details.thinking_tokens, details.safety_tokens),
    serverSearch: asCount(tools.web_search_requests),
    searchResults: asCount(tools.tool_search),
    serverFetch: asCount(tools.tool_fetch),
    fetchBlocks: asCount(tools.web_fetch_requests),
    imageSearch: asCount(tools.tool_image_search),
  }
}

/** v3.6.0 stores at most the last usage. No retrospective inference from content or selected key. */
export const legacyEntry = (message: AssistantMessage): BillEntry => ({
  id: message.id,
  at: message.createdAt,
  kind: 'legacy',
  source: 'unknown',
  model:
    message.model === 'deepseek-flash'
      ? 'flash'
      : message.model === 'deepseek-v4-pro'
        ? 'pro'
        : 'unknown',
  status: 'legacy',
  ...messageTokens(message.usage),
})

export const entriesFor = (
  messages: readonly Message[],
  scope: 'local' | 'device' = 'local'
): BillEntry[] => {
  const entries: BillEntry[] = []
  for (const message of messages) {
    if (message.role !== 'assistant') {
      continue
    }
    // A surviving fork can still account for the original requests after its parent is deleted.
    if (scope === 'device' && message.inheritedBilling) {
      for (const entry of message.inheritedBilling) {
        entries.push(entry)
      }
    }
    if (message.billing !== undefined) {
      for (const entry of message.billing) {
        entries.push(entry)
      }
    } else if (
      !message.inherited &&
      message.status !== 'pending' &&
      message.status !== 'streaming'
    ) {
      entries.push(legacyEntry(message))
    }
  }
  return entries
}
