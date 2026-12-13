import type { TranslationKey } from '../../i18n/index.js'
import {
  previousRateCard,
  toolCalls,
  type BillEntry,
  type CallKind,
  type ToolCall,
} from '../../services/billing/model.js'
import {
  timeBand,
  tokenRates,
  type Currency,
  type summarize,
} from '../../services/billing/prices.js'

export const names: Record<CallKind, TranslationKey> = {
  chat: 'billChat',
  continue: 'billContinue',
  live: 'billLive',
  toolReply: 'billToolReply',
  compact: 'billCompact',
  rewrite: 'billRewrite',
  planSearch: 'billPlanSearch',
  memory: 'billMemory',
  recall: 'billRecall',
  describe: 'billDescribe',
  planImage: 'billPlanImage',
  search: 'billSearch',
  fetch: 'billFetch',
  image: 'billImage',
  parse: 'billParse',
  ocr: 'billOcr',
  tts: 'billTts',
  asr: 'billAsr',
  legacy: 'billHistory',
}
export const toolNames = new Set<CallKind>(toolCalls)
export const model = (item: BillEntry) =>
  item.model === 'flash' ? 'Flash' : item.model === 'pro' ? 'Pro' : ''
export const unit = (kind: CallKind): TranslationKey =>
  kind === 'parse' || kind === 'ocr'
    ? 'billUnitPages'
    : kind === 'tts'
      ? 'billUnitChars'
      : kind === 'asr'
        ? 'billUnitSeconds'
        : kind === 'image'
          ? 'billUnitImage'
          : 'billUnitCalls'
export type Summary = ReturnType<typeof summarize>
export type BillRow = Summary['rows'][number]

export const reason = ({ entry, cost }: BillRow): TranslationKey | undefined => {
  if (entry.kind === 'legacy') {
    return 'billHistory'
  }
  if (entry.card === previousRateCard) {
    return 'billPrior'
  }
  if (entry.status === 'partial') {
    return 'billInterrupted'
  }
  if (entry.source === 'other') {
    return 'billExternal'
  }
  if (cost) {
    return entry.units === 0 ? 'billNone' : undefined
  }
  if (!timeBand(entry.at)) {
    return 'billNoTime'
  }
  return toolNames.has(entry.kind) && entry.units === undefined ? 'billNoUnit' : 'billUnverified'
}

export const unitRates = ({ entry, cost }: BillRow, currency: Currency) =>
  cost?.band && entry.model && entry.model !== 'unknown'
    ? tokenRates(currency, entry.model, cost.band)
    : []

export const serverTools = [
  ['billServerSearch', 'serverSearch'],
  ['billSearchResults', 'searchResults'],
  ['billServerFetch', 'serverFetch'],
  ['billFetchBlocks', 'fetchBlocks'],
  ['billImageSearch', 'imageSearch'],
] as const

export const byNewest = (a: BillRow, b: BillRow) =>
  (b.entry.at ?? -Infinity) - (a.entry.at ?? -Infinity)

export const toolOrder = ['search', 'fetch', 'parse', 'ocr', 'image', 'asr', 'tts'] as const
export const toolCodes: Partial<Record<ToolCall, string>> = { asr: 'ASR', tts: 'TTS', ocr: 'OCR' }

// Attempts and results refer to the same operation. Use the result count only as a fallback.
export const builtInUsage = (tokens: Summary['tokens']): [TranslationKey, number][] => [
  tokens.serverSearch || !tokens.searchResults
    ? ['billBuiltInSearch', tokens.serverSearch]
    : ['billSearchResults', tokens.searchResults],
  ['billImageSearch', tokens.imageSearch],
  tokens.serverFetch || !tokens.fetchBlocks
    ? ['billServerFetch', tokens.serverFetch]
    : ['billFetchBlocks', tokens.fetchBlocks],
]
