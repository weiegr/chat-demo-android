import clsx from 'clsx'
import { useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { restoreAttachments } from '../../services/chat/attachmentMirror.js'
import {
  getDB,
  hasPersistentStorage,
  loadSessionSummaries,
  notifySessionChange,
  recordInventory,
  storedSummary,
} from '../../services/chat/db.js'
import { listMirroredSessions, readMirroredSession } from '../../services/chat/mirror.js'
import { appendHistory, useChatStore } from '../../services/chat/store.js'
import { toSessionSummary, type SessionSummary } from '../../services/chat/types.js'
import { diagnosticReason, recordDiagnostic, sessionTag } from '../../services/diagnostics.js'
import { useSettings, type Locale } from '../../services/settings.js'
import { Button } from '../base/Button.js'
import { IconRefreshOutline16 } from '../base/icons.js'
import { LiquidGlassToggleSurface } from '../base/LiquidGlassToggleSurface.js'
import { MobileActionCard } from './MobileActionCard.js'
import styles from './RecoveryPanel.module.css'
import settingsStyles from './Settings.module.css'

type Candidate = { id: string; title: string; time: number; count: number }
type PendingAction = 'scan' | 'recover' | null
type StatusMessage = { text: string; error?: boolean }

const copyByLocale = {
  'zh-CN': {
    sectionTitle: '找回会话',
    description: '从本机镜像扫描缺失的历史会话并按需补回，不会覆盖现有记录。',
    scanAction: '扫描可找回的会话',
    scanningAction: '正在扫描本机镜像…',
    scanningStatus: '正在读取本机镜像…',
    recoveringStatus: '正在找回，请保持应用打开…',
    checkingAttachments: '已更新侧边栏，正在检查附件…',
    selectAll: '全选',
    deselectAll: '取消全选',
    listTotal: (total: number) => `共 ${total} 个可找回会话`,
    listSelected: (selected: number, total: number) => `已选 ${selected} / ${total}`,
    messageCount: (count: number) => `${count} 条消息`,
    recoverAction: (selected: number) => `找回所选（${selected}）`,
    recoveringAction: '正在找回…',
    footerHint: '仅勾选需要找回的会话，不会覆盖现有记录。',
    scanSummary: (synced: number, found: number, failed: number) => {
      const prefix = synced ? `已补回侧边栏 ${synced} 个。` : ''
      const failedPart = failed ? `，读取失败 ${failed} 个` : ''
      if (found === 0) {
        return `${prefix}可找回 0 个${failedPart}。`
      }
      return `${prefix}可找回 ${found} 个${failedPart}。仅勾选需要找回的会话，不会覆盖现有记录，可能包含以前主动删除的记录。`
    },
    recoverSummary: (restored: number, total: number, skipped: number, attachmentWarn: boolean) => {
      const skippedPart = skipped ? `冲突或失败 ${skipped} 个。` : ''
      const warnPart = attachmentWarn ? '附件恢复异常。' : ''
      return `已找回 ${restored} 个，侧边栏共 ${total} 个。${skippedPart}${warnPart}请按原会话日期或标题查找，附件可能不完整。`
    },
    unavailable: '本机数据库或镜像不可用，请保留应用数据并导出日志。',
  },
  'en-US': {
    sectionTitle: 'Recover chats',
    description:
      'Scan the local mirror for missing chats and restore selected items without overwriting existing ones.',
    scanAction: 'Scan recoverable chats',
    scanningAction: 'Scanning local mirror…',
    scanningStatus: 'Reading local mirror…',
    recoveringStatus: 'Recovering chats. Keep the app open…',
    checkingAttachments: 'Sidebar updated. Checking attachments…',
    selectAll: 'Select all',
    deselectAll: 'Clear',
    listTotal: (total: number) => `${total} recoverable ${total === 1 ? 'chat' : 'chats'}`,
    listSelected: (selected: number, total: number) => `${selected} / ${total} selected`,
    messageCount: (count: number) => `${count} ${count === 1 ? 'message' : 'messages'}`,
    recoverAction: (selected: number) => `Recover selected (${selected})`,
    recoveringAction: 'Recovering…',
    footerHint: 'Select only the chats you need. Existing chats are never overwritten.',
    scanSummary: (synced: number, found: number, failed: number) => {
      const prefix = synced ? `Synced ${synced} to sidebar. ` : ''
      const failedPart = failed ? `, ${failed} unreadable` : ''
      if (found === 0) {
        return `${prefix}0 recoverable${failedPart}.`
      }
      return `${prefix}${found} recoverable${failedPart}. Select only what you want to restore; existing chats are never overwritten and previously deleted chats may appear.`
    },
    recoverSummary: (restored: number, total: number, skipped: number, attachmentWarn: boolean) => {
      const skippedPart = skipped ? ` ${skipped} conflicted or failed.` : ''
      const warnPart = attachmentWarn ? ' Some attachments could not be restored.' : ''
      return `Recovered ${restored} (${total} total in sidebar).${skippedPart}${warnPart} Search by original date or title; attachments may be incomplete.`
    },
    unavailable: 'Local database or mirror is unavailable. Keep app data and export logs.',
  },
} as const

const formatRecoveryTime = (timestamp: number, locale: Locale) => {
  try {
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(timestamp)
  } catch {
    return new Date(timestamp).toLocaleString()
  }
}

const CheckIcon = () => (
  <svg width={12} height={12} viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <path
      d="M2.3 6.2L4.85 8.75L9.7 3.45"
      pathLength={1}
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

async function recover(row: Candidate) {
  const session = readMirroredSession(row.id)
  if (!session || session.updatedAt !== row.time || session.messages.length !== row.count) {
    throw Error()
  }
  const summary = storedSummary(session)
  const db = await getDB()
  if (!(await hasPersistentStorage())) {
    throw Error()
  }
  const tx = db.transaction(['sessions', 'sessionSummaries'], 'readwrite')
  await Promise.all([
    tx.objectStore('sessions').add(session),
    tx.objectStore('sessionSummaries').add(summary),
    tx.done,
  ])
  const check = db.transaction(['sessions', 'sessionSummaries'])
  const [body, index] = await Promise.all([
    check.objectStore('sessions').get(row.id),
    check.objectStore('sessionSummaries').get(row.id),
    check.done,
  ])
  if (!index || body?.messages.length !== row.count) {
    throw Error('Recovery check failed')
  }
  return toSessionSummary(index)
}

// 旧找回包可能已写入数据库，但当前侧栏尚未同步。只补齐，不替换内存中的会话。
async function syncRecovered() {
  return appendHistory(async (ids) => {
    const db = await getDB()
    const missing: SessionSummary[] = []
    for (const item of await loadSessionSummaries()) {
      if (!ids.has(item.id) && (await db.getKey('sessions', item.id)) !== undefined) {
        missing.push(item)
      }
    }
    return missing
  })
}

export function RecoveryPanel() {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const locale = useSettings((state) => state.locale)
  const copy = copyByLocale[locale]
  const [rows, setRows] = useState<Candidate[]>([])
  const [selected, select] = useState<string[]>([])
  const [status, report] = useState<StatusMessage | null>(null)
  const [pending, setPending] = useState<PendingAction>(null)
  const busy = pending !== null
  const scanning = pending === 'scan'
  const recovering = pending === 'recover'
  const selectedSet = new Set(selected)
  const allSelected = rows.length > 0 && rows.every((row) => selectedSet.has(row.id))

  const toggleRow = (id: string, checked: boolean) => {
    select((prev) =>
      checked ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((item) => item !== id)
    )
  }

  const toggleAll = () => {
    if (busy || !rows.length) {
      return
    }
    select(allSelected ? [] : rows.map((row) => row.id))
  }

  async function run(write: boolean) {
    if (busy) {
      return
    }
    setPending(write ? 'recover' : 'scan')
    report({ text: write ? copy.recoveringStatus : copy.scanningStatus })
    try {
      if (!(await hasPersistentStorage())) {
        throw Error()
      }
      const db = await getDB()
      if (!write) {
        setRows([])
        select([])
        const synced = await syncRecovered()
        if (synced) {
          notifySessionChange(null)
        }
        const mirror = listMirroredSessions()
        if (!mirror) {
          throw Error()
        }
        const found: Candidate[] = []
        let failed = 0
        for (const [id] of mirror) {
          if (await db.getKey('sessions', id)) {
            continue
          }
          const s = readMirroredSession(id)
          if (!s) {
            failed++
            continue
          }
          found.push({ id, title: s.title, time: s.updatedAt, count: s.messages.length })
        }
        found.sort((a, b) => b.time - a.time)
        setRows(found)
        report({
          text: copy.scanSummary(synced, found.length, failed),
          error: found.length === 0 && failed > 0,
        })
      } else {
        const started = performance.now()
        const done = new Set<string>()
        await appendHistory(async (ids) => {
          const added: SessionSummary[] = []
          for (const row of rows) {
            if (!selected.includes(row.id) || ids.has(row.id)) {
              continue
            }
            try {
              added.push(await recover(row))
              done.add(row.id)
            } catch (error) {
              recordDiagnostic('storage_error', 0, 0, {
                action: 'recover',
                reason: diagnosticReason(error),
                sessionTag: sessionTag(row.id),
              })
            }
          }
          return added
        })
        const sidebar = useChatStore.getState().sessions
        const skipped = selected.length - done.size
        recordDiagnostic('mirror_recovery', 0, performance.now() - started, {
          action: 'recover',
          restored: done.size,
          skipped,
          summaries: sidebar.length,
        })
        setRows(rows.filter((row) => !done.has(row.id)))
        select([])
        let attachmentWarn = false
        if (done.size) {
          notifySessionChange(null)
          report({ text: copy.checkingAttachments })
          try {
            await restoreAttachments(db)
          } catch {
            attachmentWarn = true
          }
          await recordInventory('export')
        }
        report({
          text: copy.recoverSummary(done.size, sidebar.length, skipped, attachmentWarn),
          error: done.size === 0 && skipped > 0,
        })
      }
    } catch {
      report({ text: copy.unavailable, error: true })
    } finally {
      setPending(null)
    }
  }

  const listHeaderNode = (
    <div className={styles.listHeader}>
      <span className={styles.listCount}>
        {selected.length > 0 ? copy.listSelected(selected.length, rows.length) : copy.listTotal(rows.length)}
      </span>
      <button type="button" className={styles.selectAllButton} disabled={busy} onClick={toggleAll}>
        {allSelected ? copy.deselectAll : copy.selectAll}
      </button>
    </div>
  )

  const listItemsNode = (
    <div className={styles.listItems}>
      {rows.map((row) => {
        const checked = selectedSet.has(row.id)
        return (
          <label key={row.id} className={styles.rowItem} data-disabled={busy || undefined}>
            <input
              type="checkbox"
              className={styles.rowInput}
              disabled={busy}
              checked={checked}
              onChange={(event) => toggleRow(row.id, event.target.checked)}
            />
            <span className={styles.checkboxMark} aria-hidden="true">
              <LiquidGlassToggleSurface checked={checked} checkbox />
              <CheckIcon />
            </span>
            <span className={styles.rowBody}>
              <span className={styles.rowTitle}>{row.title.trim() || t('untitledChat')}</span>
              <span className={styles.rowMeta}>
                <span>{copy.messageCount(row.count)}</span>
                <span>{formatRecoveryTime(row.time, locale)}</span>
              </span>
            </span>
          </label>
        )
      })}
    </div>
  )

  if (isMobile) {
    return (
      <div className={styles.mobileSection}>
        <div className={clsx(settingsStyles.mobileActionGroup, settingsStyles.mobileGroup)}>
          <div className={settingsStyles.mobileGroupTitle}>{copy.sectionTitle}</div>
          <MobileActionCard
            dataSettingId="debugRecovery"
            label={scanning ? copy.scanningAction : copy.scanAction}
            right={
              <span
                className={clsx(
                  settingsStyles.mobileActionIcon,
                  styles.spinIcon,
                  scanning && styles.spinning
                )}
              >
                <IconRefreshOutline16 />
              </span>
            }
            disabled={busy}
            onAction={() => void run(false)}
          />
          <div
            role={status?.error ? 'alert' : 'status'}
            className={clsx(
              settingsStyles.mobileCardHint,
              status?.error && settingsStyles.mobileCardHintError
            )}
          >
            {status ? status.text : copy.description}
          </div>
        </div>

        {rows.length > 0 ? (
          <>
            <div className={styles.mobileListCard}>
              {listHeaderNode}
              {listItemsNode}
            </div>
            <div className={styles.mobileSubmitWrap}>
              <Button
                variant="primary"
                size="l"
                block
                className={styles.mobileSubmitButton}
                disabled={busy || !selected.length}
                onClick={() => void run(true)}
              >
                {recovering ? copy.recoveringAction : copy.recoverAction(selected.length)}
              </Button>
            </div>
          </>
        ) : null}
      </div>
    )
  }

  return (
    <div className={settingsStyles.desktopGroup}>
      <div data-setting-id="debugRecovery" className={clsx(settingsStyles.cell, settingsStyles.row)}>
        <div className={settingsStyles.text}>
          <span className={settingsStyles.label}>{copy.sectionTitle}</span>
          <div className={settingsStyles.description}>{copy.description}</div>
        </div>
        <Button
          variant="outlined"
          size="m"
          className={settingsStyles.cellButton}
          disabled={busy}
          onClick={() => void run(false)}
        >
          <span className={clsx(styles.spinIcon, scanning && styles.spinning)}>
            <IconRefreshOutline16 />
          </span>
          {scanning ? copy.scanningAction : copy.scanAction}
        </Button>
      </div>

      {status ? (
        <div
          role={status.error ? 'alert' : 'status'}
          className={clsx(styles.desktopStatus, status.error && styles.desktopStatusError)}
        >
          {status.text}
        </div>
      ) : null}

      {rows.length > 0 ? (
        <div className={styles.desktopListCard}>
          {listHeaderNode}
          {listItemsNode}
          <div className={styles.desktopFooter}>
            <span className={styles.desktopFooterHint}>{copy.footerHint}</span>
            <Button
              variant="primary"
              size="m"
              className={styles.desktopActionButton}
              disabled={busy || !selected.length}
              onClick={() => void run(true)}
            >
              {recovering ? copy.recoveringAction : copy.recoverAction(selected.length)}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
