import type { useTranslate } from '../../i18n/index.js'
import { toolRate, type Pricing } from '../../services/billing/prices.js'
import { workbook, type Sheet, type Cell } from '../../services/billing/workbook.js'
import {
  builtInUsage,
  byNewest,
  model,
  names,
  reason,
  serverTools,
  toolNames,
  toolOrder,
  toolCodes,
  unit,
  type Summary,
} from './report.js'

const money = (value?: number): Cell =>
  value === undefined ? undefined : { value, format: 'amount' }

const tokenFields = [
  ['read', 'billHit'],
  ['fresh', 'billMiss'],
  ['write', 'billWrite'],
  ['output', 'billOutput'],
  ['thinking', 'billThinking'],
  ['safety', 'billSafety'],
] as const

// Excel serial dates have no timezone. Use the same UTC+8 clock as the date filter.
const beijing = (at: number) => at + 8 * 3600000
const date = (at?: number | null): Cell => {
  if (at == null || !Number.isFinite(new Date(at).getTime())) {
    return undefined
  }
  return { value: Math.floor(beijing(at) / 1000) / 86400 + 25569, format: 'date' }
}

export const billingWorkbook = async (
  {
    data,
    prefs,
    range,
    degraded,
  }: { data: Summary; prefs: Pricing; range: string; degraded: boolean },
  t: ReturnType<typeof useTranslate>,
  now = Date.now()
) => {
  const { currency, period, speech } = prefs
  const { tokens, reported, rows, groups } = data
  const hasModel = rows.some(({ cost }) => cost?.band)
  const hasTokens = reported.has('read') || reported.has('fresh') || reported.has('output')
  const simulation = period !== 'auto' || speech !== 'discount'
  const toolRows: Cell[][] = builtInUsage(tokens).map(([label, count]) => [
    t(label),
    count,
    t('billUnitCalls'),
    money(0),
    1,
    money(0),
    0,
    t('billNoExtra'),
  ])
  let pricedTools = 0
  let pendingTools = 0
  for (const kind of toolOrder) {
    const group = groups.get(kind)
    if (kind === 'image' && !group) {
      continue
    }
    const rate = toolRate(kind, prefs)
    const pending = group ? group.count - group.priced : 0
    const unknown = group && !group.priced
    pricedTools += group?.priced ?? 0
    pendingTools += pending
    const label = t(names[kind])
    const code = toolCodes[kind]
    toolRows.push([
      code && label !== code ? label + ' (' + code + ')' : label,
      unknown ? group.units || undefined : (group?.pricedUnits ?? 0),
      t(unit(kind)),
      money(rate?.amount),
      rate?.units,
      unknown ? undefined : money(group?.cost ?? 0),
      pending,
      unknown ? t('billUnknown') : group ? t('billCounts', { n: group.count }) : undefined,
    ])
  }
  const summary: Cell[][] = [
    [t('billTotalCost'), money(data.priced ? data.total : undefined), t('billNotBilled')],
    [t('billInputCost'), money(hasModel ? data.hit + data.miss : undefined), undefined],
    [t('billOutputCost'), money(hasModel ? data.out : undefined), undefined],
    [
      t('billTools'),
      money(pendingTools && !pricedTools ? undefined : data.extra),
      t('billBuiltInHelp'),
    ],
    [t('billRequests'), data.observed || undefined, undefined],
    [t('billTokens'), hasTokens ? data.totalTokens : undefined, undefined],
    ...tokenFields.map(([key, label]) => [
      t(label),
      reported.has(key) ? tokens[key] : undefined,
      'tokens',
    ]),
    [
      t('billRatio'),
      data.hitRate === undefined ? undefined : { value: data.hitRate, format: 'ratio' },
      undefined,
    ],
    [t('billSavings'), money(hasModel ? data.saved : undefined), undefined],
    [
      t('billUnpricedCount'),
      data.unpriced,
      data.unpriced ? t('billKnown', { n: data.unpriced }) : undefined,
    ],
    [t('billHistory'), data.legacy, data.legacy ? t('billLegacy') : undefined],
    [t('billDays'), range, degraded ? t('billLocalFail') : undefined],
    [t('billCurrency'), currency, t('billCatalog')],
    [
      t('billBasis'),
      t(period === 'auto' ? 'billAuto' : period === 'peak' ? 'billPeak' : 'billOff'),
      undefined,
    ],
    [t('billSpeech'), t(speech === 'discount' ? 'billPromo' : 'billListRate'), undefined],
    [t('billExportTime'), date(now), undefined],
  ]
  const amount = t('billAmount') + ' (' + currency + ')'
  const overview: Sheet = {
    name: t('billOverview'),
    widths: [29, 26, 94],
    header: [
      t('billTitle'),
      t(simulation ? 'billSimulation' : 'billEstimate') + ' (' + currency + ')',
      t('billExportNote'),
    ],
    rows: summary,
  }
  const tools: Sheet = {
    name: t('billTools'),
    widths: [38, 15, 16, 20, 20, 22, 23, 30],
    filter: true,
    header: [
      t('billToolShare'),
      t('billCount'),
      t('billQuantityUnit'),
      t('billUnit') + ' (' + currency + ')',
      t('billRateBasis'),
      amount,
      t('billUnpricedCount'),
      t('billExportNote'),
    ],
    rows: toolRows,
  }
  function* details(): Generator<Cell[]> {
    for (const row of [...rows].sort(byNewest)) {
      const { entry, cost } = row
      const note = reason(row)
      const tool = toolNames.has(entry.kind)
      yield [
        date(entry.at),
        t(names[entry.kind]),
        model(entry),
        cost?.band ? t(cost.band === 'peak' ? 'billPeak' : 'billOff') : undefined,
        money(cost?.total),
        cost ? t(simulation ? 'billSimulation' : 'billEstimate') : t('billUnknown'),
        ...tokenFields.map(([key]) => entry[key]),
        entry.units,
        tool ? t(unit(entry.kind)) : undefined,
        money(cost?.band ? cost.hit + cost.miss : undefined),
        money(cost?.band ? cost.out : undefined),
        money(tool ? cost?.extra : undefined),
        money(cost?.band ? cost.saved : undefined),
        ...serverTools.map(([, key]) => entry[key]),
        note ? t(note) : undefined,
      ]
    }
  }
  const calls: Sheet = {
    name: t('billCalls'),
    filter: true,
    widths: [
      27,
      25,
      14,
      17,
      22,
      16,
      18,
      18,
      18,
      15,
      15,
      18,
      16,
      16,
      20,
      20,
      20,
      23,
      ...serverTools.map(() => 36),
      75,
    ],
    header: [
      t('billRequestTime'),
      t('billPurpose'),
      t('billModel'),
      t('billBasis'),
      amount,
      t('billPricingStatus'),
      ...tokenFields.map(([, label]) => t(label)),
      t('billCount'),
      t('billQuantityUnit'),
      t('billInputCost'),
      t('billOutputCost'),
      t('billTools'),
      t('billSavings'),
      ...serverTools.map(([label]) => t(label)),
      t('billExportNote'),
    ],
    rows: details(),
  }
  const stamp = new Date(beijing(now)).toISOString().slice(0, 19).replaceAll(':', '-')
  const name = `Abyss-${t('billTitle')}-${range}-${currency}-${stamp}.xlsx`
  return { name, blob: await workbook([overview, tools, calls]) }
}
