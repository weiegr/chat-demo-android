import { useMemo, useState } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { DEFAULT_MODEL_LIMITS } from '../../services/api/modelLimits.js'
import { previousRateCard, type CallKind, type ToolCall } from '../../services/billing/model.js'
import {
  summarize,
  toolRate,
  replyBand,
  type ReplyBand,
  type Currency,
  type Pricing,
} from '../../services/billing/prices.js'
import type { AssistantMessage } from '../../services/chat/types.js'
import {
  names,
  toolNames,
  model,
  unit,
  reason,
  unitRates,
  serverTools,
  byNewest,
  toolOrder,
  toolCodes,
  builtInUsage,
  type Summary,
  type BillRow,
} from './report.js'
import { DisclosureSection } from './Collapsible.js'
import { BillingIcon } from './billingState.js'
import type { Scope } from './useEntries.js'
import styles from './Billing.module.css'

const titles: Record<Scope, TranslationKey> = {
  reply: 'billTurn',
  branch: 'billBranch',
  session: 'billSession',
  device: 'billDevice',
}
const bands: Record<ReplyBand, TranslationKey> = {
  peak: 'billPeakTag',
  off: 'billOffTag',
  mixed: 'billMixedTag',
  pending: 'billPendingTag',
  units: 'billUnitsTag',
}
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 9 })
const n = (value?: number) => (value === undefined ? '—' : number.format(value))
const percentage = (ratio: number) =>
  ratio > 0 && ratio < 0.001 ? '<0.1' : n(Math.round(ratio * 1000) / 10)
const price = (value: number | undefined, currency: Currency) =>
  value === undefined ? '—' : currency === 'CNY' ? n(value) + ' 元' : '$' + n(value)
const usdOrYuan = (value: number, currency: Currency) => (currency === 'CNY' ? '¥' : '$') + n(value)
const Overview = ({ data, prefs }: { data: Summary; prefs: Pricing }) => {
  const t = useTranslate()
  const { total, reported, hitRate, priced, unpriced } = data
  const { currency, period, speech } = prefs
  const simulation = period !== 'auto' || speech !== 'discount'
  const hasModelCost = data.rows.some(({ cost }) => cost?.band)
  const parts = [
    { label: t('billInput'), amount: data.hit + data.miss, color: '#5484ed' },
    { label: t('billOutput'), amount: data.out, color: '#26ad98' },
    { label: t('billToolShare'), amount: data.extra, color: '#e7a347' },
  ]
  const hasTokens = reported.has('read') || reported.has('fresh') || reported.has('output')
  const metrics = [
    [t('billRequests'), data.observed ? n(data.observed) : '—'],
    [t('billTokens'), hasTokens ? n(data.totalTokens) : '—'],
    [t('billRatio'), hitRate === undefined ? '—' : (100 * hitRate).toFixed(2) + '%'],
    [t('billSavings'), hasModelCost ? usdOrYuan(data.saved, currency) : '—'],
  ]
  return (
    <section className={styles.overview} aria-label={t('billOverview')}>
      <div className={styles.heading}>
        <strong>
          <BillingIcon />
          {t('billOverview')}
        </strong>
        {data.rows.length > 0 && (
          <small>
            {t(
              !priced
                ? 'billUnknown'
                : simulation
                  ? 'billSimulation'
                  : unpriced
                    ? 'billPartial'
                    : 'billEstimate'
            )}
          </small>
        )}
      </div>
      {data.rows.length ? (
        <div className={styles.total}>{price(priced ? total : undefined, currency)}</div>
      ) : (
        <p className={styles.empty}>{t('billNoData')}</p>
      )}
      {total > 0 && (
        <>
          <div className={styles.bar} aria-hidden="true">
            {parts.map(({ label, amount, color }) => (
              <span
                key={label}
                style={{ width: (amount / total) * 100 + '%', background: color }}
              />
            ))}
          </div>
          <div className={styles.legend}>
            {parts.map(({ label, amount, color }) => (
              <span key={label}>
                <i style={{ background: color }} />
                {label} {percentage(amount / total)}%
              </span>
            ))}
          </div>
        </>
      )}
      {data.rows.length > 0 && (
        <dl className={styles.metrics}>
          {metrics.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}

const feeKey = { read: 'hit', fresh: 'miss', output: 'out' } as const
const labels = { read: 'billHit', fresh: 'billMiss', output: 'billOutput' } as const

const CostLine = ({
  title,
  subtitle,
  rate,
  usage,
  amount,
}: {
  title: string
  subtitle?: string
  rate: string
  usage: string
  amount: string
}) => {
  const t = useTranslate()
  return (
    <div className={styles.line}>
      <div className={styles.kind}>
        <strong>{title}</strong>
        {subtitle && <span>{subtitle}</span>}
      </div>
      <div className={styles.cells}>
        <span>{t('billUnit')}</span>
        <span>{rate}</span>
        <span>{t('billCount')}</span>
        <span>{usage}</span>
        <span>{t('billAmount')}</span>
        <span>{amount}</span>
      </div>
    </div>
  )
}

const TokenCard = ({ rows, currency }: { rows: BillRow[]; currency: Currency }) => {
  const t = useTranslate()
  if (rows.length === 0) {
    return null
  }
  const fees = rows.filter((row) => row.cost)
  const displayed = fees.length ? fees : rows
  const uniqueRates = new Set(fees.map((row) => model(row.entry) + row.cost?.band))
  const prices = uniqueRates.size === 1 ? unitRates(fees[0], currency) : []
  return (
    <div className={styles.card}>
      {(['read', 'fresh', 'output'] as const).map((field, i) => {
        const quantity = displayed.reduce((acc, { entry }) => acc + (entry[field] ?? 0), 0)
        const amount = fees.reduce((acc, { cost }) => acc + (cost?.[feeKey[field]] ?? 0), 0)
        return (
          <CostLine
            key={field}
            title={t(field === 'output' ? 'billOutput' : 'billInput')}
            subtitle={field !== 'output' ? t(labels[field]) : undefined}
            rate={
              prices[i] !== undefined
                ? price(prices[i], currency) + ' / ' + t('billPerM')
                : fees.length
                  ? t('billMixedRate')
                  : '—'
            }
            usage={
              displayed.some((row) => row.entry[field] !== undefined)
                ? n(quantity) + ' tokens'
                : '—'
            }
            amount={price(fees.length ? amount : undefined, currency)}
          />
        )
      })}
    </div>
  )
}

const Context = ({ rows, message }: { rows: BillRow[]; message?: AssistantMessage }) => {
  const t = useTranslate()
  if (message?.archivedContext && !message.usage) {
    return <p className={styles.context}>{t('billArchived', { n: n(message.archivedContext) })}</p>
  }
  const last = rows
    .filter(({ entry }) => ['chat', 'continue', 'live', 'toolReply'].includes(entry.kind))
    .at(-1)
  if (!last?.cost || !message) {
    return null
  }
  const { read = 0, fresh = 0, write = 0, output = 0 } = last.entry
  const limit = message.rpContext?.window || DEFAULT_MODEL_LIMITS.context
  const tokens = read + fresh + write + output
  const used = tokens / limit
  const percent = percentage(used)
  return (
    <div className={styles.context} title={t('billLimit', { n: n(limit) })}>
      <svg
        viewBox="0 0 20 20"
        width="16"
        height="16"
        fill="none"
        strokeWidth="3"
        aria-hidden="true"
      >
        <circle cx="10" cy="10" r="8" stroke="currentColor" opacity=".33" />
        <circle
          cx="10"
          cy="10"
          r="8"
          stroke="currentColor"
          transform="rotate(-90 10 10)"
          strokeDasharray={String(Math.min(1, used) * 50.2655) + ' 51'}
        />
      </svg>
      {t('billWindow', { n: n(tokens), percent })}
    </div>
  )
}

const rateLabel = (kind: CallKind, prefs: Pricing, t: ReturnType<typeof useTranslate>) => {
  const rate = toolRate(kind, prefs)
  if (!rate) {
    return t('billExternal')
  }
  const basis = kind === 'asr' ? t('billHour') : n(rate.units) + ' ' + t(unit(kind))
  return price(rate.amount, prefs.currency) + ' / ' + basis
}

const ToolCard = ({
  data,
  prefs,
  message,
  auxiliary,
}: {
  data: Summary
  prefs: Pricing
  message?: AssistantMessage
  auxiliary?: string
}) => {
  const t = useTranslate()
  const { groups, tokens } = data
  const { currency } = prefs
  const live = groups.has('live')
  const mode = message?.mode
  const pro = message?.model === 'deepseek-v4-pro'
  const modeTitle = !message
    ? undefined
    : live
      ? 'DeepSeek Live'
      : mode === 'rp'
        ? t('chatModeRp') + (message.model ? (pro ? ' · Pro' : ' · Flash') : '')
        : mode === 'expert'
          ? t('chatModeExpert')
          : mode === 'fast'
            ? t('chatModeFast')
            : undefined

  // Use the original reply's mode, retaining any measured calls even after a mode switch.
  const catalog = new Set<ToolCall>()
  if (!message || (!live && (mode === 'expert' || mode === 'rp'))) {
    catalog.add('search')
  }
  if (!message || (!live && mode === 'expert')) {
    catalog.add('fetch')
  }
  if (!message) {
    catalog.add('parse')
    catalog.add('ocr')
  } else if (!live && mode && message.model) {
    catalog.add(pro ? 'ocr' : 'parse')
  }
  const tools = toolOrder.filter(
    (kind) => catalog.has(kind) || groups.has(kind) || kind === 'asr' || kind === 'tts'
  )

  const included = builtInUsage(tokens).filter(
    ([, count]) => !message || live || mode === 'fast' || count > 0
  )
  const pending = tools.reduce((sum, kind) => {
    const group = groups.get(kind)
    return sum + (group ? group.count - group.priced : 0)
  }, 0)
  const priced = tools.some((kind) => groups.get(kind)?.priced)
  const hasCalls = priced || pending > 0 || included.some(([, count]) => count > 0)
  if (message && (!data.observed || (!hasCalls && (!data.priced || !modeTitle)))) {
    return null
  }

  const notes = [
    auxiliary,
    included.length > 0 && t('billBuiltInHelp'),
    tools.includes('search') && t('billWebHelp'),
    tools.includes('parse') && t('billParseHelp'),
    mode === 'rp' && t('billCompactHelp'),
    tools.includes('image') && t('billImageHelp'),
    message && t(live ? 'billLiveSpeech' : 'billStandaloneSpeech'),
    pending > 0 && t('billToolPending', { n: n(pending) }),
  ].filter(Boolean)
  return (
    <DisclosureSection
      className={styles.tools}
      triggerClassName={styles.toggle}
      bodyClassName={styles.toolsBody}
      header={
        <>
          <strong className={styles.toggleTitle}>
            {t(pending && priced ? 'billKnownTools' : 'billTools')}
          </strong>
          {modeTitle && <span className={styles.toggleTag}>{modeTitle}</span>}
          <strong className={styles.toggleAmount}>
            {pending && !priced ? t('billUnknown') : price(data.extra, currency)}
          </strong>
        </>
      }
    >
      {included.map(([label, count]) => (
        <CostLine
          key={label}
          title={t(label)}
          rate={price(0, currency) + ' / ' + t('billUnitCalls')}
          usage={n(count) + ' ' + t('billUnitCalls')}
          amount={price(0, currency)}
        />
      ))}
      {tools.map((kind) => {
        const group = groups.get(kind)
        const quantity = group?.priced ? group.pricedUnits : (group?.units ?? 0)
        const unknown = group && !group.priced
        const web = kind === 'search' || kind === 'fetch'
        const usage =
          unknown && !quantity
            ? '—'
            : web && group && group.priced > quantity
              ? t('billWebCount', { n: n(quantity), total: n(group.priced) })
              : n(quantity) + ' ' + t(unit(kind))
        return (
          <CostLine
            key={kind}
            title={t(names[kind])}
            subtitle={t(names[kind]) === toolCodes[kind] ? undefined : toolCodes[kind]}
            rate={kind === 'image' ? '—' : rateLabel(kind, prefs, t)}
            usage={usage}
            amount={unknown ? t('billUnknown') : price(group?.cost ?? 0, currency)}
          />
        )
      })}
      <small className={styles.toolNotes}>{notes.join(' ')}</small>
    </DisclosureSection>
  )
}

const RequestRow = ({ row, prefs }: { row: BillRow; prefs: Pricing }) => {
  const t = useTranslate()
  const { entry, cost } = row
  const { currency } = prefs
  const issue = reason(row)
  const parts = (['read', 'fresh', 'output'] as const).map((key, i) => {
    const quantity = entry[key]
    const multiplier = unitRates(row, currency)[i]
    if (quantity === undefined) {
      return null
    }
    return (
      <div key={key} className={styles.pair}>
        <span>{t(labels[key])}</span>
        <span>
          {n(quantity)}
          {multiplier !== undefined && cost
            ? ' × ' +
              usdOrYuan(multiplier, currency) +
              ' / 1M = ' +
              usdOrYuan(cost[feeKey[key]], currency)
            : ' tokens'}
        </span>
      </div>
    )
  })
  const rate = cost && toolRate(entry.kind, prefs)
  const when = new Date(entry.at ?? NaN)
  const other =
    entry.output !== undefined && (entry.thinking !== undefined || entry.safety !== undefined)
      ? entry.output - (entry.thinking ?? 0) - (entry.safety ?? 0)
      : undefined
  const details: [TranslationKey, number | undefined][] = [
    ['billWrite', entry.write || undefined],
    ['billThinking', entry.thinking],
    ['billSafety', entry.safety],
    ['billOthers', other !== undefined && other >= 0 ? other : undefined],
    ...serverTools.map(([label, key]): [TranslationKey, number | undefined] => [label, entry[key]]),
  ]
  return (
    <DisclosureSection
      className={styles.call}
      triggerClassName={styles.callTrigger}
      bodyClassName={styles.callBody}
      chevronSize={12}
      unmountOnExit
      header={
        <>
          <span className={styles.callTitle}>
            {[
              t(names[entry.kind]),
              model(entry),
              cost?.band && t(cost.band === 'off' ? 'billOff' : 'billPeak'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <strong className={styles.callAmount}>
            {cost ? price(cost.total, currency) : t('billUnknown')}
          </strong>
        </>
      }
    >
      <small>{Number.isFinite(when.getTime()) ? when.toLocaleString() : '—'}</small>
      {issue && <p>{t(issue)}</p>}
      {parts}
      {details.map(([label, value]) =>
        value === undefined ? null : (
          <div className={styles.pair} key={label}>
            <span>{t(label)}</span>
            <span>{n(value)}</span>
          </div>
        )
      )}
      {entry.units !== undefined && (
        <div className={styles.pair}>
          <span>{t('billCount')}</span>
          <span>
            {n(entry.units)} {t(unit(entry.kind))}
            {rate ? ' · ' + rateLabel(entry.kind, prefs, t) : ''}
          </span>
        </div>
      )}
    </DisclosureSection>
  )
}

const CallsBody = ({ data, prefs }: { data: Summary; prefs: Pricing }) => {
  const t = useTranslate()
  const [limit, setLimit] = useState(15)
  const { currency } = prefs
  const groups = Array.from(data.groups)
  const rows = useMemo(() => [...data.rows].sort(byNewest), [data])
  const models = new Map<string, { count: number; total: number }>()
  for (const row of rows) {
    if (!row.cost?.band) {
      continue
    }
    const name = model(row.entry) + ' · ' + t(row.cost.band === 'off' ? 'billOff' : 'billPeak')
    const group = models.get(name) ?? { count: 0, total: 0 }
    group.count++
    group.total += row.cost.total
    models.set(name, group)
  }
  const { tokens, reported } = data
  return (
    <div className={styles.detail}>
      {tokens.write > 0 && (
        <div className={styles.pair}>
          <span>{t('billWrite')}</span>
          <span>{n(tokens.write)} tokens</span>
        </div>
      )}
      {reported.has('thinking') && (
        <div className={styles.pair}>
          <span>{t('billThinking')}</span>
          <span>{n(tokens.thinking)} tokens</span>
        </div>
      )}
      {reported.has('safety') && (
        <div className={styles.pair}>
          <span>{t('billSafety')}</span>
          <span>{n(tokens.safety)} tokens</span>
        </div>
      )}
      {serverTools.map(([label, key]) =>
        reported.has(key) ? (
          <div className={styles.pair} key={key}>
            <span>{t(label)}</span>
            <span>
              {n(tokens[key])} · {t('billNoExtra')}
            </span>
          </div>
        ) : null
      )}
      <p>{t('billIncluded')}</p>
      {models.size > 1 && (
        <>
          <strong>{t('billModels')}</strong>
          {Array.from(models).map(([name, group]) => (
            <div key={name} className={styles.pair}>
              <span>
                {name} × {n(group.count)}
              </span>
              <span>{price(group.total, currency)}</span>
            </div>
          ))}
        </>
      )}
      <strong>{t('billKinds')}</strong>
      {groups.map(([kind, group]) => (
        <div key={kind} className={styles.pair}>
          <span>
            {t(names[kind])} × {n(group.count)}
            {(group.priced ? group.pricedUnits : group.units) > 0
              ? ' · ' + n(group.priced ? group.pricedUnits : group.units) + ' ' + t(unit(kind))
              : ''}
          </span>
          <span>
            {group.priced
              ? price(group.cost, currency) + (group.count === group.priced ? '' : ' *')
              : '—'}
          </span>
        </div>
      ))}
      {data.priced > 0 && data.unpriced > 0 && <p>* {t('billPricingOnly')}</p>}
      <strong>{t('billTransactions')}</strong>
      {rows.slice(0, limit).map((row, index) => (
        <RequestRow row={row} prefs={prefs} key={row.entry.id + ':' + index} />
      ))}
      {rows.length > limit && (
        <button className={styles.more} type="button" onClick={() => setLimit(limit + 30)}>
          {t('billMore')}
        </button>
      )}
    </div>
  )
}

const Calls = ({ data, prefs }: { data: Summary; prefs: Pricing }) => {
  const t = useTranslate()
  return (
    <DisclosureSection
      className={styles.disclosure}
      triggerClassName={styles.disclosureTrigger}
      bodyClassName={styles.disclosureBody}
      unmountOnExit
      header={
        <>
          <span className={styles.disclosureTitle}>{t('billCalls')}</span>
          <span className={styles.disclosureValue}>
            {data.observed
              ? t('billCounts', { n: n(data.observed) })
              : t('billHistoryCount', { n: n(data.legacy) })}
          </span>
        </>
      }
    >
      <CallsBody data={data} prefs={prefs} />
    </DisclosureSection>
  )
}

export const Breakdown = ({
  data,
  scope,
  message,
  prefs,
}: {
  data: Summary
  scope: Scope
  message?: AssistantMessage
  prefs: Pricing
}) => {
  const t = useTranslate()
  const { currency } = prefs
  const models = data.rows.filter(
    ({ entry }) =>
      !toolNames.has(entry.kind) &&
      (entry.fresh !== undefined || entry.read !== undefined || entry.output !== undefined)
  )
  const priced = models.filter(({ cost }) => cost)
  const first = priced[0]
  const mono =
    first &&
    priced.every(
      ({ entry, cost }) => cost?.band === first.cost?.band && entry.model === first.entry.model
    )
  const reply = scope === 'reply'
  const overview = scope === 'device'
  const auxiliary = reply
    ? [...data.groups].filter(
        ([kind, group]) =>
          group.priced && !toolNames.has(kind) && !['chat', 'continue', 'live'].includes(kind)
      )
    : []
  const band = reply ? replyBand(data) : undefined
  const issue = data.rows.length === 1 && reason(data.rows[0])
  if (reply && message?.inherited && !data.rows.length) {
    return (
      <>
        <div className={styles.head}>
          <div className={styles.heading}>
            <strong>
              <BillingIcon />
              {t('billTurn')}
            </strong>
          </div>
          <span className={styles.total}>{price(0, currency)}</span>
        </div>
        <p className={styles.note}>{t('billInherited')}</p>
        <Context rows={summarize(message.inheritedBilling ?? [], prefs).rows} message={message} />
      </>
    )
  }
  return (
    <>
      {overview ? (
        <Overview data={data} prefs={prefs} />
      ) : (
        <div className={styles.head}>
          <div className={styles.heading}>
            <strong>
              <BillingIcon />
              {t(titles[scope])}
            </strong>
            <small data-billing-band={band}>
              {t(
                band
                  ? bands[band]
                  : !data.priced
                    ? 'billUnknown'
                    : data.unpriced
                      ? 'billPartial'
                      : 'billEstimate'
              )}
            </small>
          </div>
          <span className={styles.total}>
            {price(data.priced ? data.total : undefined, currency)}
          </span>
        </div>
      )}
      {reply ? (
        data.priced > 0 && (
          <p className={styles.subtitle}>
            {mono ? model(first.entry) + ' · ' : ''}
            {t('billLocalQuote')}
          </p>
        )
      ) : mono ? (
        <p className={styles.subtitle}>
          {model(first.entry)} ·{' '}
          {t('billRateDesc', { band: t(first.cost?.band === 'peak' ? 'billPeak' : 'billOff') })}
        </p>
      ) : priced.length ? (
        <p className={styles.subtitle}>{t('billMixed')}</p>
      ) : null}
      {data.legacy > 0 && <p className={styles.note}>{t('billLegacy')}</p>}
      {data.unpriced > 0 && data.priced > 0 && (
        <p className={styles.note}>{t('billKnown', { n: n(data.unpriced) })}</p>
      )}
      {!data.priced && issue && !data.legacy && <p className={styles.note}>{t(issue)}</p>}
      {reply && data.rows.length > 1 && !data.priced && !data.legacy && (
        <p className={styles.note}>
          {t(
            data.rows.every(({ entry }) => entry.card === previousRateCard)
              ? 'billPrior'
              : 'billUnverified'
          )}
        </p>
      )}
      {!overview && !data.rows.length && <p className={styles.note}>{t('billNoData')}</p>}
      {data.legacy > 0 && !models.length && <p className={styles.note}>{t('billNoUsage')}</p>}
      {overview ? (
        models.length > 0 && (
          <DisclosureSection
            className={styles.disclosure}
            triggerClassName={styles.disclosureTrigger}
            bodyClassName={styles.disclosureBody}
            header={
              <>
                <span className={styles.disclosureTitle}>{t('billModelCosts')}</span>
                <span className={styles.disclosureValue}>
                  {priced.length
                    ? price(data.hit + data.miss + data.out, currency)
                    : t('billUnknown')}
                </span>
              </>
            }
          >
            <TokenCard rows={models} currency={currency} />
          </DisclosureSection>
        )
      ) : (
        <TokenCard rows={models} currency={currency} />
      )}
      <ToolCard
        data={data}
        prefs={prefs}
        message={reply ? message : undefined}
        auxiliary={
          auxiliary.length
            ? t('billInTokens', {
                items: auxiliary
                  .map(([kind, group]) => t(names[kind]) + ' ' + price(group.cost, currency))
                  .join(' · '),
              })
            : undefined
        }
      />
      {reply && <Context rows={data.rows} message={message} />}
      {!reply && data.rows.length > 0 && <Calls data={data} prefs={prefs} />}
    </>
  )
}
