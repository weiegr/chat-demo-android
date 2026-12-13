import { createId } from '../../utils/id.js'
import type { AssistantMessage } from '../chat/types.js'
import { saveIndependent } from './independent.js'
import {
  asCount,
  breakdown,
  fields,
  legacyEntry,
  messageTokens,
  modelOf,
  rateCard,
  type BillEntry,
  type ModelCall,
  type ToolCall,
} from './model.js'

/** One scope per streamReply, including continuations and auxiliary calls, never a global active chat. */
type Scope = { entries: BillEntry[]; closed: boolean }
const scopes = new WeakMap<AbortSignal, Scope>()
const independentLogs = new WeakMap<AbortSignal, BillEntry[]>()

// Uploads and Live speech may precede or outlast the stream. Keep the original IDs
// so the device total deduplicates them when they are linked to a reply.
export const collectIndependent = (signal: AbortSignal, entries: BillEntry[]) => {
  independentLogs.set(signal, entries)
}

// Audio/video transcription happens while preparing a draft, before a reply exists.
// Keep the association in memory only, and consume it once on a successful submission.
const mediaCharges = new WeakMap<Blob, BillEntry[]>()
export const collectMediaCharges = (file: Blob, signal: AbortSignal) => {
  const charges = mediaCharges.get(file) ?? []
  mediaCharges.set(file, charges)
  collectIndependent(signal, charges)
}

export const takeMediaCharges = (files: { blob: Blob }[]) =>
  files.flatMap(({ blob }) => {
    const charges = mediaCharges.get(blob)
    mediaCharges.delete(blob)
    return charges ?? []
  })

export const linkCharge = (signal: AbortSignal, entry: BillEntry) => {
  const scope = scopes.get(signal)
  if (scope && !scope.closed && !scope.entries.some((item) => item.id === entry.id)) {
    scope.entries.push(entry)
  }
}

export const beginBilling = (
  signal: AbortSignal,
  initial: AssistantMessage,
  prefix?: AssistantMessage
) => {
  const entries = initial.billing?.slice() ?? (prefix ? [legacyEntry(prefix)] : [])
  const scope: Scope = { entries, closed: false }
  scopes.set(signal, scope)
  return () => {
    scope.closed = true
    scopes.delete(signal)
    return entries.map((entry) => ({ ...entry }))
  }
}

// App background / export may commit a draft before the enclosing request returns.
export const checkpointBilling = (signal: AbortSignal) =>
  scopes.get(signal)?.entries.map((entry) => ({ ...entry }))

/** Nested deadlines get their own signals, but share the parent reply's accounting scope. */
export const inheritBilling = (parent: AbortSignal, child: AbortSignal) => {
  const entries = independentLogs.get(parent)
  if (entries) {
    collectIndependent(child, entries)
  }
  const scope = scopes.get(parent)
  if (scope && !scope.closed) {
    scopes.set(child, scope)
  }
}

/** Trust both the compiled target and the actual response. No URL is retained. */
export const sourceFor = (origin: string, response?: Pick<Response, 'url' | 'redirected'>) => {
  if (origin !== 'https://api.deepseek.com') {
    return 'other'
  }
  if (!response?.url || response.redirected) {
    return 'unknown'
  }
  try {
    return new URL(response.url).origin === origin ? 'deepseek' : 'other'
  } catch {
    return 'unknown'
  }
}

const start = (kind: ModelCall | ToolCall, signal?: AbortSignal) => {
  const scope = signal && scopes.get(signal)
  const included = scope && !scope.closed
  const entry: BillEntry = {
    id: createId(),
    at: Date.now(),
    kind,
    card: rateCard,
    source: kind === 'image' ? 'other' : 'unknown',
    status: 'partial',
  }
  if (included) {
    scope.entries.push(entry)
  }
  return {
    entry,
    finish: () => {
      if (!included) {
        saveIndependent(entry)
        if (signal) {
          independentLogs.get(signal)?.push(entry)
        }
      }
    },
  }
}

/** Consume *raw* usage before the existing compatibility parser fills absent counters with 0. */
export const observeMessage = (kind: ModelCall, signal: AbortSignal, requested: string) => {
  const { entry, finish } = start(kind, signal)
  let inputs: Record<string, unknown> = {}
  let matched = false
  const searches = new Set<string>()
  const fetches = new Set<string>()
  const images = new Set<string>()
  return {
    response: (response: Response) => {
      entry.source = sourceFor(__API_ORIGIN__, response)
    },
    event: (raw: unknown) => {
      const frame = fields(raw)
      if (frame.type === 'message_start') {
        const message = fields(frame.message)
        const model = modelOf(message.model)
        matched = model !== 'unknown' && model === modelOf(requested)
        entry.model = matched ? model : 'unknown'
        const start = fields(message.usage)
        // An initial output_tokens: 0 is not a final measurement.
        inputs = {
          input_tokens: start.input_tokens,
          cache_read_input_tokens: start.cache_read_input_tokens,
          cache_creation_input_tokens: start.cache_creation_input_tokens,
          server_tool_use: start.server_tool_use,
        }
        Object.assign(entry, messageTokens(inputs))
      } else if (frame.type === 'content_block_start') {
        const block = fields(frame.content_block)
        if (block.type === 'server_tool_use' && typeof block.id === 'string') {
          const action = fields(block.input).action
          if (block.kind === 'image_search' || block.kind === 'deep_image_search') {
            images.add(block.id)
          } else if (action === 'search') {
            searches.add(block.id)
          } else if (
            action === 'open_page' ||
            action === 'find_in_page' ||
            action === 'read_link'
          ) {
            fetches.add(block.id)
          }
        }
      } else if (frame.type === 'message_delta' && frame.usage) {
        // Delta counters are cumulative for this HTTP request. Never add start and delta.
        const delta = fields(frame.usage)
        inputs.server_tool_use = {
          ...fields(inputs.server_tool_use),
          ...fields(delta.server_tool_use),
        }
        const amounts = messageTokens({
          ...inputs,
          ...delta,
          server_tool_use: inputs.server_tool_use,
        })
        Object.assign(entry, amounts)
        entry.status =
          amounts.output !== undefined && typeof fields(frame.delta).stop_reason === 'string'
            ? 'done'
            : 'partial'
      }
    },
    finish: () => {
      if (!matched) {
        entry.model = 'unknown'
      }
      // Prefer cumulative usage. Count unique visible blocks only if that field was absent.
      if (images.size && entry.imageSearch === undefined) {
        entry.imageSearch = images.size
      }
      if (searches.size && entry.serverSearch === undefined) {
        entry.serverSearch = searches.size
      }
      if (fetches.size && entry.serverFetch === undefined && entry.fetchBlocks === undefined) {
        entry.serverFetch = fetches.size
      }
      finish()
    },
  }
}

/** The image planner uses Chat Completions, NOT Messages. prompt_tokens already includes hits. */
export const observePlanner = (signal: AbortSignal) => {
  const call = start('planImage', signal)
  return {
    finish: call.finish,
    accept: (response: Response, data: unknown) => {
      const payload = fields(data)
      const usage = fields(payload.usage)
      const details = fields(usage.completion_tokens_details)
      const read = asCount(usage.prompt_cache_hit_tokens)
      const fresh = asCount(usage.prompt_cache_miss_tokens)
      const output = asCount(usage.completion_tokens)
      const total = asCount(usage.prompt_tokens)
      const valid =
        read !== undefined &&
        fresh !== undefined &&
        total === read + fresh &&
        output !== undefined &&
        (usage.total_tokens === undefined || usage.total_tokens === total + output)
      Object.assign(call.entry, {
        source: sourceFor(__API_ORIGIN__, response),
        model: modelOf(payload.model) === 'flash' ? 'flash' : 'unknown',
        status: valid ? 'done' : 'partial',
        read,
        fresh,
        write: 0,
        output,
        ...breakdown(output, details.reasoning_tokens, details.safety_tokens),
      })
    },
  }
}

type Report = (response: Response | undefined, units?: number) => void

export const withToolBilling = async <T>(
  kind: ToolCall,
  signal: AbortSignal | undefined,
  run: (report: Report) => Promise<T>
): Promise<T> => {
  const { entry, finish } = start(kind, signal)
  try {
    return await run((response, units) => {
      entry.source = kind === 'image' ? 'other' : sourceFor(__API_ORIGIN__, response)
      entry.units = asCount(units)
      entry.status = kind === 'image' || response?.status === 200 ? 'done' : 'partial'
    })
  } finally {
    finish()
  }
}

export const asrSeconds = (ms: unknown) => {
  const duration = asCount(ms)
  return duration ? Math.ceil(duration / 1000) : undefined
}

export const speechCharacters = (text: string) => {
  let count = 0
  for (const char of text) {
    count += /\p{Script=Han}/u.test(char) ? 2 : 1
  }
  return count
}

export const ocrPages = (data: Record<string, unknown>) => {
  const pages = data.pages
  if (
    !Array.isArray(pages) ||
    !pages.length ||
    (data.page_count !== undefined && data.page_count !== pages.length) ||
    !pages.every((page) => typeof fields(page).text === 'string')
  ) {
    return undefined
  }
  return pages.length
}
