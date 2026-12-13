import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import type { Pricing } from '../../services/billing/prices.js'
import { saveDownloadBlob, type ExportRecord } from '../../services/chat/backup.js'
import { Button } from '../base/Button.js'
import { IconDownloadOutline16 } from '../base/icons.js'
import { ExportDetails } from '../settings/ExportDetails.js'
import type { Summary } from './report.js'
import styles from './Billing.module.css'

type ExportProps = { data: Summary; prefs: Pricing; range: string; degraded: boolean }

let latestBillingExport: ExportRecord | undefined

export const BillingExport = (props: ExportProps) => {
  const t = useTranslate()
  const [result, setResult] = useState<ExportRecord | 'busy' | 'error' | undefined>(
    latestBillingExport
  )
  const busy = result === 'busy'
  const download = async () => {
    if (busy || !props.data.rows.length) {
      return
    }
    setResult('busy')
    try {
      const { billingWorkbook } = await import('./billingWorkbook.js')
      const { name, blob } = await billingWorkbook(props, t)
      latestBillingExport = await saveDownloadBlob(name, blob)
      setResult(latestBillingExport)
    } catch {
      setResult('error')
    }
  }
  return (
    <div className={styles.export}>
      <Button
        variant="outlined"
        block
        disabled={busy || !props.data.rows.length}
        onClick={() => void download()}
      >
        <IconDownloadOutline16 />
        {t(busy ? 'billExporting' : 'billExport')}
      </Button>
      {result === 'error' ? (
        <p role="alert">{t('billExportFailed')}</p>
      ) : result && result !== 'busy' ? (
        <ExportDetails
          kind="billing"
          status={t(result.isAndroid ? 'billExportSaved' : 'billExportStarted')}
          path={result.path || result.fileName}
        />
      ) : (
        <p>{t('billExportHelp')}</p>
      )}
    </div>
  )
}
