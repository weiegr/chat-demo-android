import { useMemo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { independentLimit } from '../../services/billing/independent.js'
import { summarize, type Pricing } from '../../services/billing/prices.js'
import { useSettings } from '../../services/settings.js'
import { Breakdown } from './Breakdown.js'
import { BillingExport } from './BillingExport.js'
import { DisclosureSection } from './Collapsible.js'
import { currencyKey, readPricing } from './billingState.js'
import { useEntries, type Range } from './useEntries.js'
import styles from './Billing.module.css'

const Switcher = <T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: [T, string][]
  onChange: (next: T) => void
}) => (
  <div role="group" aria-label={label} className={styles.options}>
    {options.map(([key, title]) => (
      <button type="button" key={key} aria-pressed={key === value} onClick={() => onChange(key)}>
        {title}
      </button>
    ))}
  </div>
)

const PricingOptions = ({
  prefs,
  onChange,
}: {
  prefs: Pricing
  onChange: (prefs: Pricing) => void
}) => {
  const t = useTranslate()
  const zh = useSettings((state) => state.locale === 'zh-CN')
  const { currency, period, speech } = prefs
  const label = period === 'auto' ? t('billAuto') : period === 'peak' ? t('billPeak') : t('billOff')
  return (
    <DisclosureSection
      className={styles.disclosure}
      triggerClassName={styles.disclosureTrigger}
      bodyClassName={styles.disclosureBody}
      header={
        <>
          <span className={styles.disclosureTitle}>{t('billSource')}</span>
          <span className={styles.disclosureValue}>
            {currency} · {label}
          </span>
        </>
      }
    >
      <div className={styles.detail}>
        <p>
          {t('billDeviceNote', { n: independentLimit })} {t('billNotBilled')}
        </p>
        <strong>{t('billCurrency')}</strong>
        <Switcher
          label={t('billCurrency')}
          value={currency}
          options={[
            ['CNY', 'CNY ¥'],
            ['USD', 'USD $'],
          ]}
          onChange={(currency) => onChange({ ...prefs, currency })}
        />
        <strong>{t('billBasis')}</strong>
        <Switcher
          label={t('billBasis')}
          value={period}
          options={[
            ['auto', t('billAuto')],
            ['peak', t('billPeak')],
            ['off', t('billOff')],
          ]}
          onChange={(period) => onChange({ ...prefs, period })}
        />
        <p>{t('billCatalogHelp')}</p>
        <strong>{t('billSpeech')}</strong>
        <Switcher
          label={t('billSpeech')}
          value={speech}
          options={[
            ['list', t('billListRate')],
            ['discount', t('billPromo')],
          ]}
          onChange={(speech) => onChange({ ...prefs, speech })}
        />
        <p>{t('billSpeechHelp')}</p>
        <a
          target="_blank"
          rel="noopener noreferrer"
          href={
            zh
              ? 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/'
              : 'https://api-docs.deepseek.com/quick_start/pricing/'
          }
        >
          {t('billCatalog')} ↗
        </a>
      </div>
    </DisclosureSection>
  )
}

export const BillingPage = () => {
  const t = useTranslate()
  const [range, setRange] = useState<Range>('all')
  const [prefs, setPrefs] = useState(readPricing)
  const { entries, loading, failed, degraded } = useEntries('device', range)
  const data = useMemo(() => summarize(entries, prefs), [entries, prefs])
  const ranges: [Range, string][] = [
    ['all', t('billAll')],
    ['today', t('billToday')],
    ['week', t('billWeek')],
    ['month', t('billMonth')],
  ]
  const updatePrefs = (next: Pricing) => {
    setPrefs(next)
    if (next.currency !== prefs.currency) {
      try {
        localStorage.setItem(currencyKey, next.currency)
      } catch {
        // Opaque content:// origins can still change the current scenario.
      }
    }
  }

  return (
    <div className={`${styles.body} ${styles.page}`} data-billing-overview="">
      <Switcher<Range> label={t('billDays')} value={range} options={ranges} onChange={setRange} />
      {loading || failed ? (
        <p className={styles.note} role="status">
          {t(loading ? 'billLoading' : 'billLoadFail')}
        </p>
      ) : (
        <Breakdown key={range} scope="device" data={data} prefs={prefs} />
      )}
      {degraded && (
        <p className={styles.note} role="alert">
          {t('billLocalFail')}
        </p>
      )}
      <PricingOptions prefs={prefs} onChange={updatePrefs} />
      <BillingExport
        data={data}
        prefs={prefs}
        range={ranges.find(([key]) => key === range)?.[1] ?? range}
        degraded={Boolean(degraded)}
      />
    </div>
  )
}
