import { throwIfAborted } from '../../utils/abort.js'
import { ApiError, streamMessage } from '../api/client.js'
import type { StopDetails, StopReason } from '../api/types.js'
import {
  countWritingBody,
  matchWritingUnits,
  normalizeWritingBody,
  WRITING_LENGTH_ATTEMPTS,
  writingUnitDescription,
  type WritingLengthTarget,
} from './writingLength.js'

type Candidate = { text: string; stopReason?: StopReason; stopDetails?: StopDetails }

const MAX_EDIT_GAP = 16
const MAX_EDITS = 3

// 保留原文的 UTF-16 下标，同时避免把代理对拆进两个片段。
const tail = (text: string, limit: number) => text.slice(-limit).replace(/^[\uDC00-\uDFFF]/u, '')

const boundaryRank = (left: string, next: string) => {
  if (/(?:[。！？!?…][”」』）"')\]]*[^\S\n]*|\.[”"')\]]*\s+|\n\s*)$/u.test(left)) {
    return 4
  }
  if (/(?:[，、；：]\s*|[,;:]\s+)$/u.test(left)) {
    return 3
  }
  if (/\s$/u.test(left)) {
    return 2
  }
  return Number(/\p{Script=Han}$/u.test(left) && /^\p{Script=Han}/u.test(next))
}

/** 在接近目标的范围内优先保留整句，其次是分句、整词和连续汉字。 */
const planEnding = (draft: string, { target, unit }: WritingLengthTarget, actual: number) => {
  const common = Math.min(target, actual)
  const minRetained = Math.max(1, common - 80)
  let split = 0
  let retained = 0
  let bestRank = 0
  let seen = 0
  for (const match of matchWritingUnits(draft, unit)) {
    if (seen > common - 8) {
      break
    }
    if (seen >= minRetained && !/^\s/u.test(match[0])) {
      const left = draft.slice(Math.max(0, match.index - 24), match.index)
      const rank = boundaryRank(left, match[0])
      if (rank > 0 && rank >= bestRank) {
        split = match.index
        retained = seen
        bestRank = rank
      }
    }
    seen += 1
  }
  return { prefix: draft.slice(0, split), previous: draft.slice(split), retained }
}

/** 只采纳原稿中可唯一定位的修改。最多三处，逐种实测兼容的组合。 */
const applyEdits = (
  draft: string,
  excerpt: string,
  raw: string,
  { target, unit }: WritingLengthTarget,
  actual: number
) => {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.trim().replace(/^`{3}(?:json)?\s*\n([\s\S]*?)\n`{3}$/i, '$1'))
  } catch {
    return draft
  }
  if (!Array.isArray(parsed)) {
    return draft
  }
  const edits: { start: number; end: number; replacement: string }[] = []
  for (const pair of parsed.slice(0, MAX_EDITS)) {
    if (!Array.isArray(pair) || pair.length !== 2) {
      continue
    }
    const [source, replacement] = pair
    if (typeof source !== 'string' || !source || typeof replacement !== 'string') {
      continue
    }
    const start = excerpt.indexOf(source)
    if (start >= 0 && excerpt.indexOf(source, start + 1) < 0) {
      edits.push({ start, end: start + source.length, replacement })
    }
  }
  const options = [{ end: 0, text: '' }]
  for (const { start, end, replacement } of edits.sort((a, b) => a.start - b.start)) {
    for (const option of options.slice()) {
      if (option.end <= start) {
        options.push({ end, text: option.text + excerpt.slice(option.end, start) + replacement })
      }
    }
  }
  const prefix = draft.slice(0, draft.length - excerpt.length)
  // 留一个不可修改的上下文来处理首尾空白和跨边界的连字符单词，其余前文只计一次。
  const trimmed = prefix.trimEnd()
  const start =
    unit === 'words'
      ? (/(?:^|\s)\S+$/u.exec(trimmed)?.index ?? 0)
      : trimmed.length - tail(trimmed, 2).length
  const context = prefix.slice(start)
  const localTarget =
    countWritingBody(normalizeWritingBody(context + excerpt), unit) + target - actual
  let best = excerpt
  let distance = Math.abs(target - actual)
  for (const option of options.slice(1)) {
    const ending = option.text + excerpt.slice(option.end)
    const text = normalizeWritingBody(context + ending)
    const gap = Math.abs(localTarget - countWritingBody(text, unit))
    if (text && gap < distance) {
      best = ending
      distance = gap
      if (gap === 0) {
        break
      }
    }
  }
  return best === excerpt ? draft : normalizeWritingBody(prefix + best)
}

const requestRevision = async (
  apiKey: string,
  system: string,
  input: Record<string, string>,
  signal: AbortSignal,
  maxTokens?: number
): Promise<Candidate> => {
  let text = ''
  let stopReason: StopReason | undefined
  let stopDetails: StopDetails | undefined
  try {
    for await (const event of streamMessage(
      apiKey,
      {
        model: 'deepseek-flash',
        system,
        messages: [{ role: 'user', content: JSON.stringify(input) }],
        max_tokens: maxTokens,
        thinking: { type: 'disabled' },
        safety_check: { level: 'low' },
      },
      signal,
      'rewrite'
    )) {
      if (event.type === 'content_block_start' && event.content_block.type === 'text') {
        text += event.content_block.text
      } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        text += event.delta.text
      } else if (event.type === 'message_delta') {
        stopReason = event.delta.stop_reason
        stopDetails = event.delta.stop_details
      }
    }
  } catch (error) {
    if (
      signal.aborted ||
      !(error instanceof ApiError && error.kind === 'interrupted' && stopReason)
    ) {
      throw error
    }
  }
  throwIfAborted(signal)
  return { text, stopReason, stopDetails }
}

type WritingLengthResult =
  | { status: 'verified'; text: string }
  | { status: 'mismatch'; actual: number }
  | { status: 'refused'; stopDetails?: StopDetails }

export const verifyWritingLength = async ({
  candidate: initial,
  length,
  apiKey,
  question,
  signal,
  onRevision,
}: {
  candidate: Candidate
  length: WritingLengthTarget
  apiKey: string
  question: string
  signal: AbortSignal
  onRevision: (attempt: number, actual: number) => void
}): Promise<WritingLengthResult> => {
  let candidate = initial
  let lastEditDraft: string | undefined
  let lastRewriteDraft: string | undefined
  for (let attempt = 1; ; attempt += 1) {
    throwIfAborted(signal)
    if (candidate.stopReason === 'refusal') {
      return { status: 'refused', stopDetails: candidate.stopDetails }
    }
    const text = normalizeWritingBody(candidate.text)
    const actual = countWritingBody(text, length.unit)
    if (candidate.stopReason === 'end_turn' && actual === length.target) {
      return { status: 'verified', text }
    }
    const delta = length.target - actual
    const useEdits =
      text.length > 0 &&
      candidate.stopReason === 'end_turn' &&
      Math.abs(delta) <= MAX_EDIT_GAP &&
      text !== lastEditDraft
    if (
      attempt === WRITING_LENGTH_ATTEMPTS ||
      candidate.stopReason === 'tool_use' ||
      (!useEdits && text === lastRewriteDraft)
    ) {
      return { status: 'mismatch', actual }
    }
    onRevision(attempt + 1, actual)
    const change =
      delta === 0
        ? `Keep the same number of ${writingUnitDescription[length.unit]} and finish naturally.`
        : `${delta > 0 ? 'Add' : 'Remove'} ${Math.abs(delta)} ${writingUnitDescription[length.unit]}.`
    if (useEdits) {
      lastEditDraft = text
      const excerpt = tail(text, 320)
      const response = await requestRevision(
        apiKey,
        `${change} The app has measured the difference and will count the result. Suggest up to ${MAX_EDITS} independent edits of varied sizes to the excerpt. Each must preserve the language, meaning and grammar, alone or combined. Return only a JSON array of [unique verbatim phrase, replacement] pairs. Include any affected spaces. Keep both phrases short.`,
        { request: question, excerpt },
        signal,
        512
      )
      if (response.stopReason === 'refusal') {
        return { status: 'refused', stopDetails: response.stopDetails }
      }
      if (response.stopReason === 'tool_use') {
        return { status: 'mismatch', actual }
      }
      const edited =
        response.stopReason === 'end_turn'
          ? applyEdits(text, excerpt, response.text, length, actual)
          : text
      candidate = { text: edited, stopReason: 'end_turn' }
    } else {
      lastRewriteDraft = text
      const { prefix, previous, retained } = planEnding(text, length, actual)
      const response = await requestRevision(
        apiKey,
        `Rewrite only the supplied passage to satisfy the original request. Its measured length is ${actual - retained} and its target is ${length.target - retained}. ${change} The app handles all counting. Preserve the language, style and facts. Return only the replacement passage with a natural ending. Any preceding context is already in the draft.`,
        { request: question, ...(prefix && { precedingContext: tail(prefix, 160) }), previous },
        signal
      )
      const ending = normalizeWritingBody(response.text)
      if (ending || response.stopReason === 'refusal' || response.stopReason === 'tool_use') {
        candidate = { ...response, text: prefix + ending }
      }
    }
  }
}
