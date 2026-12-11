import clsx from 'clsx'
import { useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import {
  saveDownloadBlob,
  saveNativeDiagnosticLog,
  type ExportRecord,
} from '../../services/chat/backup.js'
import { readWebDiagnosticLog, recordDiagnostic } from '../../services/diagnostics.js'
import { Button } from '../base/Button.js'
import { ExportDetails } from './ExportDetails.js'
import styles from './Settings.module.css'

let latestLogExport: ExportRecord | undefined

export const DebugSettingsPage = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState(latestLogExport)
  const [failed, setFailed] = useState(false)

  const exportLog = async () => {
    setBusy(true)
    setFailed(false)
    recordDiagnostic('log_export')
    try {
      const time = new Date().toISOString().slice(0, 19).replace(/:/g, '-')
      const name = `abyss-log-${time}.jsonl`
      const result = await (saveNativeDiagnosticLog(name) ??
        saveDownloadBlob(
          name,
          new Blob([readWebDiagnosticLog()], { type: 'application/x-ndjson' })
        ))
      latestLogExport = result
      setLast(result)
    } catch {
      recordDiagnostic('log_export_error')
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={clsx(styles.content, isMobile && styles.mobileDataContent)}>
      <div className={isMobile ? styles.mobileCard : undefined}>
        <div className={clsx(styles.cell, styles.row)}>
          <div className={styles.text}>
            <span className={styles.label}>{t('settingsDebugLogLabel')}</span>
          </div>
          <Button
            variant="outlined"
            size="m"
            className={styles.cellButton}
            disabled={busy}
            onClick={() => void exportLog()}
          >
            {t('settingsDebugExport')}
          </Button>
        </div>
      </div>
      <ExportDetails
        kind="log"
        path={last?.path ?? last?.fileName}
        status={
          busy
            ? t('settingsDebugExporting')
            : last && !failed
              ? t(last.path ? 'settingsDebugExportSaved' : 'settingsDebugExportStarted')
              : undefined
        }
        error={failed ? t('settingsDebugExportFailed') : undefined}
      />
    </div>
  )
}
