import type { ReactNode } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  canOpenSavedExportFolder,
  openSavedExportFolder,
  type ExportFolderKind,
} from '../../services/chat/backup.js'
import { IconRightUpOutline14 } from '../base/icons.js'
import { showToast } from '../base/toastState.js'
import styles from './Settings.module.css'

export const ExportDetails = ({
  kind,
  path,
  status,
  error,
  children,
}: {
  kind: ExportFolderKind
  path?: string
  status?: string
  error?: string
  children?: ReactNode
}) => {
  const t = useTranslate()
  return (
    <div className={styles.exportDetails}>
      {status || error ? (
        <div className={styles.exportStatus} role="status">
          {status ? <span>{status}</span> : null}
          {error ? <span className={styles.exportError}>{error}</span> : null}
        </div>
      ) : null}
      {path ? (
        <div className={styles.exportPathRow}>
          <span className={styles.exportPath}>{path}</span>
          {canOpenSavedExportFolder() ? (
            <button
              type="button"
              className={styles.inlineActionLink}
              onClick={() => {
                if (!openSavedExportFolder(kind, path)) {
                  showToast({ key: 'settingsExportFolderFailed' })
                }
              }}
            >
              <span>{t('settingsExportOpenFolder')}</span>
              <span className={styles.inlineActionIcon} aria-hidden="true">
                <IconRightUpOutline14 />
              </span>
            </button>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  )
}
