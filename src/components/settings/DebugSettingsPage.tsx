import { RecoveryPanel } from './RecoveryPanel.js'
declare const __RECOVERY__: boolean
import clsx from 'clsx'
import { useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import {
  saveDownloadBlob,
  saveNativeDiagnosticLog,
  type ExportRecord,
} from '../../services/chat/backup.js'
import { recordInventory } from '../../services/chat/db.js'
import { readWebDiagnosticLog, recordDiagnostic } from '../../services/diagnostics.js'
import { Button } from '../base/Button.js'
import { IconDownloadOutline16 } from '../base/icons.js'
import { ExportDetails } from './ExportDetails.js'
import { MobileActionCard } from './MobileActionCard.js'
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
    try {
      await Promise.race([recordInventory('export'), new Promise((resolve) => setTimeout(resolve, 1500))])
      recordDiagnostic('log_export')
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

  const exportPath = last?.path ?? last?.fileName
  const statusText = busy
    ? t('settingsDebugExporting')
    : last && !failed
      ? t(last.path ? 'settingsDebugExportSaved' : 'settingsDebugExportStarted')
      : undefined
  const errorText = failed ? t('settingsDebugExportFailed') : undefined

  if (isMobile) {
    return (
      <div className={clsx(styles.content, styles.mobileDataContent)}>
        {__RECOVERY__ ? <RecoveryPanel /> : null}
        <div className={clsx(styles.mobileActionGroup, __RECOVERY__ && styles.mobileGroup)}>
          {__RECOVERY__ ? (
            <div className={styles.mobileGroupTitle}>{t('settingsDebugLogLabel')}</div>
          ) : null}
          <MobileActionCard
            dataSettingId="debugLog"
            label={t('settingsDebugExport')}
            right={
              <span className={styles.mobileActionIcon}>
                <IconDownloadOutline16 />
              </span>
            }
            disabled={busy}
            onAction={() => void exportLog()}
          />
          <ExportDetails kind="log" path={exportPath} status={statusText} error={errorText}>
            <div>{t('settingsDebugLogDescription')}</div>
          </ExportDetails>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.desktopSubScroll}>
      {__RECOVERY__ ? <RecoveryPanel /> : null}
      <div className={styles.desktopGroup}>
        <div data-setting-id="debugLog" className={clsx(styles.cell, styles.row)}>
          <div className={styles.text}>
            <span className={styles.label}>{t('settingsDebugLogLabel')}</span>
            <div className={styles.description}>{t('settingsDebugLogDescription')}</div>
          </div>
          <Button
            variant="outlined"
            size="m"
            className={styles.cellButton}
            disabled={busy}
            onClick={() => void exportLog()}
          >
            <IconDownloadOutline16 />
            {t('settingsDebugExport')}
          </Button>
        </div>
        <ExportDetails kind="log" path={exportPath} status={statusText} error={errorText} />
      </div>
    </div>
  )
}
