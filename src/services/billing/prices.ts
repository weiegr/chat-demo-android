import { asCount, firstMeasuredAt, rateCard, type BillEntry, type Model } from './model.js'
import { timeBand, type Period } from './calendar.js'

export { timeBand, type Period }
export type Currency = 'CNY' | 'USD'
export type Pricing = { currency: Currency; period: 'auto' | Period; speech: 'list' | 'discount' }
export const defaultPricing: Pricing = { currency: 'CNY', period: 'auto', speech: 'discount' }

// Frozen catalog, not a live balance. The two catalogs are independent, never an FX conversion.
// https://api-docs.deepseek.com/{zh-cn/,}quick_start/pricing/
// Per million tokens (cache hit / miss / output), per 1k requests/pages, per 10k chars, per hour.
export const rates = {
  CNY: {
    flash: [0.04, 2, 8],
    pro: [0.3, 9, 27],
    web: 5,
    pages: 1.5,
    tts: 3,
    asr: 0.78,
  },
  USD: {
    flash: [0.006, 0.3, 1.2],
    pro: [0.044, 1.32, 3.96],
    web: 0.75,
    pages: 0.225,
    tts: 0.45,
    asr: 0.116,
  },
} as const

export const tokenRates = (currency: Currency, model: Exclude<Model, 'unknown'>, band: Period) =>
  rates[currency][model].map((rate) => (band === 'peak' ? rate : rate / 2))

/** Use the same billing increments in the ledger, per-turn breakdown and price guide. */
export const toolRate = (kind: BillEntry['kind'], { currency, speech }: Pricing) => {
  const card = rates[currency]
  switch (kind) {
    case 'search':
    case 'fetch':
      return { amount: card.web, units: 1000 }
    case 'parse':
    case 'ocr':
      return { amount: card.pages, units: 1000 }
    case 'tts':
    case 'asr':
      return {
        amount: card[kind] * (speech === 'discount' ? 0.5 : 1),
        units: kind === 'tts' ? 10000 : 3600,
      }
    default:
      return undefined
  }
}

export type Quote = {
  total: number
  hit: number
  miss: number
  out: number
  extra: number
  saved: number
  band?: Period
}
const empty = (): Quote => ({ total: 0, hit: 0, miss: 0, out: 0, extra: 0, saved: 0 })

/** Price a complete call or return unknown. Never multiply the entire history by today's rates. */
export const quote = (entry: BillEntry, prefs: Pricing): Quote | undefined => {
  const { currency, period } = prefs
  if (
    entry.kind === 'legacy' ||
    entry.status !== 'done' ||
    entry.source !== 'deepseek' ||
    entry.card !== rateCard ||
    entry.at == null ||
    entry.at < firstMeasuredAt
  ) {
    return
  }
  // Device settings may simulate a price, but cannot turn an unverified date into a confirmed one.
  const recordedBand = timeBand(entry.at)
  if (!recordedBand) {
    return
  }
  const rate = toolRate(entry.kind, prefs)
  if (rate) {
    const units = asCount(entry.units)
    const web = entry.kind === 'search' || entry.kind === 'fetch'
    if (units === undefined || (web ? units > 1 : units === 0)) {
      return
    }
    const extra = (units * rate.amount) / rate.units
    return { ...empty(), extra, total: extra }
  }
  if (entry.kind === 'image') {
    return
  }
  const read = asCount(entry.read)
  const fresh = asCount(entry.fresh)
  const output = asCount(entry.output)
  // DeepSeek Messages fixes cache_creation_input_tokens at 0; other values lack a price.
  if (
    !entry.model ||
    entry.model === 'unknown' ||
    read === undefined ||
    fresh === undefined ||
    output === undefined ||
    entry.write !== 0
  ) {
    return
  }
  const band = period === 'peak' || period === 'off' ? period : recordedBand
  const [readRate, freshRate, outputRate] = tokenRates(currency, entry.model, band)
  const hit = (read * readRate) / 1e6
  const miss = (fresh * freshRate) / 1e6
  const out = (output * outputRate) / 1e6
  return {
    total: hit + miss + out,
    hit,
    miss,
    out,
    band,
    extra: 0,
    saved: (read * (freshRate - readRate)) / 1e6,
  }
}

const counters = [
  'read',
  'fresh',
  'write',
  'output',
  'thinking',
  'safety',
  'serverSearch',
  'serverFetch',
  'searchResults',
  'fetchBlocks',
  'imageSearch',
] as const

export const summarize = (entries: readonly BillEntry[], prefs: Pricing) => {
  const totals = empty()
  const tokens = {
    read: 0,
    fresh: 0,
    write: 0,
    output: 0,
    thinking: 0,
    safety: 0,
    serverSearch: 0,
    serverFetch: 0,
    searchResults: 0,
    fetchBlocks: 0,
    imageSearch: 0,
  }
  const reported = new Set<(typeof counters)[number]>()
  const seen = new Set<string>()
  const groups = new Map<
    BillEntry['kind'],
    { count: number; units: number; pricedUnits: number; priced: number; cost: number }
  >()
  const rows: { entry: BillEntry; cost?: Quote }[] = []
  let legacy = 0
  let priced = 0
  let hit = 0
  let denominator = 0
  for (const entry of entries) {
    // A legacy id is local to its session. A new request UUID is shared across copies of the same reply.
    if (entry.kind !== 'legacy') {
      if (seen.has(entry.id)) {
        continue
      }
      seen.add(entry.id)
    } else {
      legacy++
    }
    const cost = quote(entry, prefs)
    const group = groups.get(entry.kind) ?? {
      count: 0,
      units: 0,
      pricedUnits: 0,
      priced: 0,
      cost: 0,
    }
    group.count++
    group.units += asCount(entry.units) ?? 0
    if (cost) {
      priced++
      group.priced++
      group.pricedUnits += asCount(entry.units) ?? 0
      group.cost += cost.total
      for (const part of ['total', 'hit', 'miss', 'out', 'extra', 'saved'] as const) {
        totals[part] += cost[part]
      }
    }
    groups.set(entry.kind, group)
    for (const key of counters) {
      const n = asCount(entry[key])
      if (n !== undefined) {
        tokens[key] += n
        reported.add(key)
      }
    }
    if (entry.read !== undefined && entry.fresh !== undefined && entry.write !== undefined) {
      hit += entry.read
      denominator += entry.read + entry.fresh + entry.write
    }
    rows.push({ entry, cost })
  }
  return {
    ...totals,
    tokens,
    reported,
    groups,
    rows,
    legacy,
    priced,
    unpriced: rows.length - priced,
    observed: rows.length - legacy,
    totalTokens: tokens.read + tokens.write + tokens.fresh + tokens.output,
    hitRate: denominator > 0 ? hit / denominator : undefined,
  }
}

export type ReplyBand = Period | 'mixed' | 'pending' | 'units'

/** Never apply Device's momentary what-if controls to the remembered cost of a reply. */
export const replyPricing = (currency: Currency): Pricing => ({
  ...defaultPricing,
  currency,
})

/** Only complete model quotes have a time band. Flat-rate tools alone are not a peak/off-peak rate. */
export const replyBand = (summary: ReturnType<typeof summarize>): ReplyBand => {
  if (!summary.priced || summary.unpriced) {
    return 'pending'
  }
  let found: Period | undefined
  for (const { cost } of summary.rows) {
    if (cost?.band) {
      if (found && cost.band !== found) {
        return 'mixed'
      }
      found = cost.band
    }
  }
  return found ?? 'units'
}
