import clsx from 'clsx'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconCloseOutline16,
  IconPanelLeftOutline16,
  IconPinOutline16,
  IconSearchOutline16,
  IconSettingsOutline16,
  IconTrashOutline16,
  NewChatIcon,
} from '../base/icons.js'
import { getAccountDisplayLabel, useMockAccount } from '../../services/account.js'
import { setSiderCollapsed, useSettings } from '../../services/settings.js'
import { loadSession } from '../../services/chat/db.js'
import { isMemorySession } from '../../services/chat/memoryModel.js'
import {
  newChat,
  removeSessions,
  setSessionsPinned,
  useChatStore,
} from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { LiquidGlassSearchEntry } from '../base/LiquidGlassSearchBar.js'
import { hasOpenMenu } from '../base/Menu.js'
import { hasOpenModal, Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { usePresence } from '../base/usePresence.js'
import { useImagePreview } from '../messages/imagePreviewState.js'
import { openChatSearch, useChatSearch } from '../search/chatSearchState.js'
import { useSearchPanel } from '../search/searchPanelState.js'
import { AccountAvatar } from '../settings/AccountAvatar.js'
import { openSettings } from '../settings/settingsDialogState.js'
import {
  applySiderDrawerProgress,
  bindSiderDrawerMotion,
  cancelClearSiderMainInline,
  clearSiderMainInline,
  closeMobileSider,
  getSiderMain,
  getSiderShadow,
  openMobileSider,
  scheduleClearSiderMainInline,
  useMobileSider,
} from './mobileSiderState.js'
import { SessionList } from './SessionList.js'
import { RpContextRing } from '../session/RpContextRing.js'
import { RpModelCapsule } from '../session/RpModelCapsule.js'
import styles from './Sider.module.css'

const SELECTION_ENTER_MS = 210
const SELECTION_EXIT_MS = 205
const SELECTION_RESTORE_MS = 160

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

type SelectionPhase = 'idle' | 'entering' | 'open' | 'exiting'

/** 展开的侧边栏：名称与收起按钮、开启新对话、按时间分组的会话列表、底部设置；移动端放在抽屉里，收起按钮关闭抽屉 */
export const Sider = memo(function Sider({
  mobile = false,
  showRpContext = false,
}: {
  mobile?: boolean
  showRpContext?: boolean
}) {
  const t = useTranslate()
  const personalCenterEnabled = useSettings((state) => state.personalCenterEnabled)
  const showPersonalCenter = __BETA__ && personalCenterEnabled
  const account = useMockAccount()
  const accountLabel = getAccountDisplayLabel(account)
  const desktopCollapsed = useSettings((state) => (mobile ? false : state.siderCollapsed))
  const mobileOpen = useMobileSider((state) => mobile && state.open)
  const searching = useChatSearch((state) => state.open)
  const chatSearchPresenting = useChatSearch((state) => mobile && state.presenting)
  const chatSearchClosingToSession = useChatSearch((state) => mobile && state.closingToSession)
  const importingHistory = useChatStore((state) => state.importingHistory)
  const [selectedIds, setSelectedIds] = useState<Set<string> | null>(null)
  const [selectionPhase, setSelectionPhase] = useState<SelectionPhase>('idle')
  const [selectionRestoring, setSelectionRestoring] = useState(false)
  const selecting = selectedIds !== null
  const selectionExiting = selectionPhase === 'exiting'
  const sessions = useChatStore((state) => (selecting ? state.sessions : null))
  const selected = sessions?.filter((session) => selectedIds?.has(session.id)) ?? []
  const unpin = selected.length > 0 && selected.every((session) => session.pinned)
  const floatingAvatarOnly = showPersonalCenter && !accountLabel && !selecting
  const [pinPending, setPinPending] = useState(false)
  const pinPendingRef = useRef(false)
  const [deleting, setDeleting] = useState<SessionSummary[] | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  const selectionPending = pinPending || deletePending || importingHistory
  const selectionPendingRef = useRef(selectionPending)
  selectionPendingRef.current = selectionPending
  const selectedIdsRef = useRef(selectedIds)
  selectedIdsRef.current = selectedIds
  const selectionPhaseRef = useRef(selectionPhase)
  selectionPhaseRef.current = selectionPhase
  const selectionTimerRef = useRef(0)
  const selectionRestoreTimerRef = useRef(0)
  const lastDeletingRef = useRef<SessionSummary[] | null>(null)
  if (deleting) {
    lastDeletingRef.current = deleting
  }
  const deleteTargets = deleting ?? lastDeletingRef.current
  const showDeleteMemoryHint = useChatStore((state) =>
    Boolean(
      __BETA__ &&
      deleteTargets?.some((session) =>
        isMemorySession(
          Object.hasOwn(state.sessionCache, session.id) ? state.sessionCache[session.id] : session
        )
      )
    )
  )
  const deletePresence = usePresence(deleting !== null, 220)
  const clearSelectionTimers = useCallback(() => {
    window.clearTimeout(selectionTimerRef.current)
    selectionTimerRef.current = 0
    window.clearTimeout(selectionRestoreTimerRef.current)
    selectionRestoreTimerRef.current = 0
  }, [])
  const resetSelectionImmediately = useCallback(() => {
    clearSelectionTimers()
    setSelectedIds(null)
    setSelectionPhase('idle')
    setSelectionRestoring(false)
  }, [clearSelectionTimers])
  const beginSelection = useCallback(
    (initialId?: string) => {
      if (selectionPendingRef.current) {
        return
      }
      clearSelectionTimers()
      setSelectionRestoring(false)
      setSelectedIds(initialId ? new Set([initialId]) : new Set())
      if (prefersReducedMotion()) {
        setSelectionPhase('open')
        return
      }
      setSelectionPhase('entering')
      selectionTimerRef.current = window.setTimeout(() => {
        selectionTimerRef.current = 0
        setSelectionPhase('open')
      }, SELECTION_ENTER_MS)
    },
    [clearSelectionTimers]
  )
  const closeSelection = useCallback(() => {
    if (selectedIdsRef.current === null || selectionPhaseRef.current === 'exiting') {
      return
    }
    if (prefersReducedMotion()) {
      resetSelectionImmediately()
      return
    }
    clearSelectionTimers()
    setSelectionPhase('exiting')
    selectionTimerRef.current = window.setTimeout(() => {
      selectionTimerRef.current = 0
      setSelectedIds(null)
      setSelectionPhase('idle')
      setSelectionRestoring(true)
      selectionRestoreTimerRef.current = window.setTimeout(() => {
        selectionRestoreTimerRef.current = 0
        setSelectionRestoring(false)
      }, SELECTION_RESTORE_MS)
    }, SELECTION_EXIT_MS)
  }, [clearSelectionTimers, resetSelectionImmediately])
  const toggleSessionPin = useCallback(async (session: SessionSummary) => {
    if (pinPendingRef.current || selectionPendingRef.current) {
      return
    }
    pinPendingRef.current = true
    setPinPending(true)
    try {
      if (!(await setSessionsPinned(new Set([session.id]), !session.pinned))) {
        showToast({ key: 'sessionPinFailed', type: 'error' })
      }
    } finally {
      pinPendingRef.current = false
      setPinPending(false)
    }
  }, [])
  const toggleSelected = useCallback((id: string) => {
    if (selectionPhaseRef.current === 'exiting') {
      return
    }
    setSelectedIds((previous) => {
      if (previous === null) {
        return null
      }
      const next = new Set(previous)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }, [])

  useEffect(() => clearSelectionTimers, [clearSelectionTimers])

  useEffect(() => {
    if (searching || importingHistory || (mobile ? !mobileOpen : !showRpContext)) {
      resetSelectionImmediately()
    }
  }, [searching, importingHistory, mobile, mobileOpen, showRpContext, resetSelectionImmediately])

  // 选择对话期间优先拦截 Escape / Android 系统边缘返回手势，退出多选而不连带关闭抽屉或退出应用
  useEffect(() => {
    if (!selecting) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        document.querySelector('[role="dialog"][aria-modal="true"]')
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (!selectionPendingRef.current) {
        closeSelection()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [selecting, closeSelection])

  const requestDelete = useCallback((session: SessionSummary) => {
    if (
      !__BETA__ ||
      session.mode !== undefined ||
      Object.hasOwn(useChatStore.getState().sessionCache, session.id)
    ) {
      setDeleting([session])
      return
    }
    void loadSession(session.id)
      .then((loaded) =>
        setDeleting([
          loaded
            ? { ...session, mode: loaded.mode, origin: loaded.origin ?? session.origin }
            : session,
        ])
      )
      .catch(() => setDeleting([session]))
  }, [])

  return (
    <div
      data-session-selecting={selecting ? 'true' : undefined}
      data-selection-phase={selecting ? selectionPhase : undefined}
      data-selection-restoring={selectionRestoring ? 'true' : undefined}
      className={clsx(
        styles.sider,
        mobile && styles.mobile,
        floatingAvatarOnly && styles.siderAvatarOnly,
        mobile && (searching || chatSearchClosingToSession) && styles.searchOpen,
        mobile && chatSearchPresenting && styles.searchPresenting
      )}
    >
      <div className={styles.top}>
        {selecting ? (
          <>
            <div className={styles.selectionTitle} aria-live="polite">
              {selected.length > 0
                ? t('selectedChatsCount', { count: selected.length })
                : t('selectChats')}
            </div>
            <IconButton
              className={styles.selectionClose}
              icon={<IconCloseOutline16 />}
              aria-label={t('close')}
              disabled={selectionPending || selectionExiting}
              onClick={closeSelection}
            />
          </>
        ) : (
          <>
            <LiquidGlassSearchEntry
              height={mobile ? 44 : 36}
              active={mobile ? !chatSearchPresenting : !desktopCollapsed}
              dataMobileSearchEntry={mobile}
              ariaLabel={t('searchChats')}
              className={styles.searchEntry}
              onClick={openChatSearch}
            >
              <span className={styles.searchEntryIcon} aria-hidden="true">
                <IconSearchOutline16 />
              </span>
              <span className={styles.searchEntryLabel}>
                {mobile ? t('searchChatsPlaceholder') : t('searchChats')}
              </span>
              {mobile ? null : (
                <span className={styles.searchEntryHint} aria-hidden="true">
                  Ctrl+K
                </span>
              )}
            </LiquidGlassSearchEntry>
            {/* 移动端由对话界面顶栏的菜单按钮负责收起，抽屉里不再重复放一个 */}
            {mobile ? null : (
              <IconButton
                size="m"
                icon={<IconPanelLeftOutline16 />}
                tooltip={t('collapseSiderbarButton')}
                tooltipPlacement="bottom"
                onClick={() => setSiderCollapsed(true)}
              />
            )}
          </>
        )}
      </div>
      {mobile ? null : (
        <div className={styles.newChatRow}>
          <button
            type="button"
            className={styles.newChat}
            onClick={() => {
              newChat()
              closeMobileSider()
            }}
          >
            <span className={styles.newChatIcon}>
              <NewChatIcon />
            </span>
            {t('newChat')}
            <span className={styles.newChatHint} aria-hidden="true">
              Ctrl+J
            </span>
          </button>
          {showRpContext ? (
            <>
              <RpContextRing />
              <RpModelCapsule />
            </>
          ) : null}
        </div>
      )}
      <SessionList
        mobile={mobile}
        floatingBottom={floatingAvatarOnly}
        onDelete={requestDelete}
        onManage={beginSelection}
        onTogglePin={toggleSessionPin}
        onToggleSelected={toggleSelected}
        selectedIds={selectedIds}
        selectionPhase={selectionPhase}
        selectionPending={selectionPending}
      />
      <div
        className={clsx(
          styles.bottom,
          floatingAvatarOnly && styles.bottomFloating,
          selecting && styles.bottomSelecting
        )}
      >
        {selecting ? (
          <div className={styles.selectionActions}>
            <button
              type="button"
              className={styles.selectionAction}
              disabled={selectionPending || selectionExiting || selected.length === 0}
              onClick={async () => {
                if (pinPendingRef.current || selectionPendingRef.current) {
                  return
                }
                pinPendingRef.current = true
                setPinPending(true)
                try {
                  if (await setSessionsPinned(new Set(selected.map(({ id }) => id)), !unpin)) {
                    closeSelection()
                  } else {
                    showToast({ key: 'sessionPinFailed', type: 'error' })
                  }
                } finally {
                  pinPendingRef.current = false
                  setPinPending(false)
                }
              }}
            >
              <IconPinOutline16 off={unpin} />
              {t(unpin ? 'unpinChats' : 'pinChats')}
            </button>
            <button
              type="button"
              className={clsx(styles.selectionAction, styles.selectionDelete)}
              disabled={selectionPending || selectionExiting || selected.length === 0}
              onClick={() => {
                if (selected.length === 1) {
                  requestDelete(selected[0])
                } else {
                  setDeleting(selected)
                }
              }}
            >
              <IconTrashOutline16 />
              {t('delete')}
            </button>
          </div>
        ) : showPersonalCenter ? (
          <button
            type="button"
            className={clsx(
              styles.settings,
              styles.accountEntry,
              floatingAvatarOnly && styles.accountEntryAvatarOnly
            )}
            aria-label={t('settings')}
            onClick={() => openSettings(mobile ? 'general' : 'data')}
          >
            <AccountAvatar
              src={account.avatarDataUrl}
              className={styles.accountAvatar}
              iconClassName={styles.accountAvatarIcon}
            />
            {accountLabel ? <span className={styles.accountLabel}>{accountLabel}</span> : null}
          </button>
        ) : (
          <button type="button" className={styles.settings} onClick={() => openSettings('general')}>
            <span className={styles.settingsIcon}>
              <IconSettingsOutline16 />
            </span>
            <span className={styles.settingsLabel}>{t('settings')}</span>
          </button>
        )}
      </div>
      {deletePresence.mounted && deleteTargets ? (
        <Modal
          title={
            deleteTargets.length === 1
              ? t('deleteSessionModalContentTitle')
              : t('deleteSelectedChatsTitle', { count: deleteTargets.length })
          }
          visible={deletePresence.visible}
          onClose={() => {
            if (!deletePending) {
              setDeleting(null)
            }
          }}
          footer={
            <>
              <Button
                variant="outlined"
                autoFocus={!mobile}
                disabled={deletePending}
                onClick={() => setDeleting(null)}
              >
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={deletePending || !deleting}
                onClick={async () => {
                  if (!deleting || deletePending) {
                    return
                  }
                  setDeletePending(true)
                  try {
                    if (await removeSessions(deleting.map(({ id }) => id))) {
                      setDeleting(null)
                      closeSelection()
                    } else {
                      showToast({ key: 'sessionDeleteFailed', type: 'error' })
                    }
                  } finally {
                    setDeletePending(false)
                  }
                }}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          {deleteTargets.length === 1
            ? t(
                showDeleteMemoryHint
                  ? 'deleteSessionWithMemoryDescription'
                  : 'deleteSessionWithFilesDescription'
              )
            : [
                t('deleteSelectedChatsDescription'),
                showDeleteMemoryHint ? t('deleteSelectedChatsMemoryNotice') : '',
              ]
                .join(' ')
                .trim()}
        </Modal>
      ) : null}
    </div>
  )
})

const canScrollHorizontally = (target: EventTarget | null, dx: number) => {
  for (
    let el = target instanceof Element ? target : null;
    el && el !== document.body;
    el = el.parentElement
  ) {
    const style = getComputedStyle(el)
    if (/auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1) {
      if (dx > 0 && el.scrollLeft > 0) {
        return true
      }
      if (dx < 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) {
        return true
      }
    }
  }
  return false
}

/**
 * 移动端推开式抽屉：从屏幕左侧滑入，紧贴着把对话界面整体往右推，
 * 两者 1:1 同步位移，支持按键与左右滑动手势跟手开合。
 */
export const MobileSider = () => {
  const open = useMobileSider((state) => state.open)
  const chatSearchOpen = useChatSearch((state) => state.open)
  const [settling, setSettling] = useState(false)
  const prevOpenRef = useRef(open)
  const drawerRef = useRef<HTMLDivElement>(null)
  const drawerMotionRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const wasOpen = prevOpenRef.current
    prevOpenRef.current = open
    if (open) {
      setSettling(false)
      return
    }
    if (!wasOpen) {
      return
    }
    setSettling(true)
    const timer = window.setTimeout(() => setSettling(false), 320)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    bindSiderDrawerMotion(drawerMotionRef.current)
    return () => {
      clearSiderMainInline()
      bindSiderDrawerMotion(null)
    }
  }, [])

  // 抽屉常驻在对话界面下方，关闭或进入全屏搜索态时用 inert 移出焦点与读屏范围
  useEffect(() => {
    if (drawerRef.current) {
      drawerRef.current.inert = !open || chatSearchOpen
    }
  }, [open, chatSearchOpen])

  useEffect(() => {
    if (!open) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
        closeMobileSider()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  useEffect(() => {
    let startX = 0
    let startY = 0
    let startTime = 0
    let drawerWidth = 0
    let wasOpen = false
    let mode: 'idle' | 'pending' | 'dragging' | 'ignored' = 'idle'
    let lastDx = 0
    let dragRaf = 0
    let pendingOffset = 0
    let pendingWidth = 1

    const flushDragProgress = () => {
      dragRaf = 0
      const main = getSiderMain()
      const shadow = getSiderShadow()
      const drawerMotion = drawerMotionRef.current
      // 侧边栏从左侧滑入，右边缘紧贴对话界面左边缘，同步将其往右推
      if (main) {
        main.style.transform = `translate3d(${pendingOffset.toFixed(2)}px, 0, 0)`
      }
      if (shadow) {
        shadow.style.opacity = (pendingOffset / pendingWidth).toFixed(3)
      }
      if (drawerMotion) {
        applySiderDrawerProgress(drawerMotion, pendingOffset, pendingWidth)
      }
    }

    const cancelDragRaf = () => {
      if (dragRaf) {
        window.cancelAnimationFrame(dragRaf)
        dragRaf = 0
      }
    }

    const cancelDrag = () => {
      if (mode === 'dragging') {
        cancelDragRaf()
        clearDragFlag()
        clearSiderMainInline()
      }
      mode = 'idle'
    }

    const onTouchStart = (event: TouchEvent) => {
      cancelDrag()
      if (
        event.touches.length !== 1 ||
        (event.target instanceof Element && event.target.closest('[data-sider-swipe-ignore]')) ||
        hasOpenModal() ||
        hasOpenMenu() ||
        useSearchPanel.getState().entry !== null ||
        useChatSearch.getState().open ||
        useImagePreview.getState().preview !== null
      ) {
        mode = 'ignored'
        return
      }
      const touch = event.touches[0]
      if (!touch) {
        mode = 'ignored'
        return
      }
      startX = touch.clientX
      startY = touch.clientY
      startTime = Date.now()
      wasOpen = useMobileSider.getState().open
      drawerWidth = 0
      lastDx = 0
      mode = 'pending'
    }

    const clearDragFlag = () => {
      delete document.documentElement.dataset.siderDragging
    }

    const onTouchMove = (event: TouchEvent) => {
      if (mode === 'idle' || mode === 'ignored' || event.touches.length !== 1) {
        return
      }
      const touch = event.touches[0]
      if (!touch) {
        return
      }
      const dx = touch.clientX - startX
      const dy = touch.clientY - startY

      if (mode === 'pending') {
        if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) {
          mode = 'ignored'
          return
        }
        if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(dy) * 1.2) {
          return
        }
        if ((!wasOpen && dx <= 0) || (wasOpen && dx >= 0)) {
          mode = 'ignored'
          return
        }
        if (canScrollHorizontally(event.target, dx)) {
          mode = 'ignored'
          return
        }
        drawerWidth = drawerRef.current?.offsetWidth || Math.min(window.innerWidth * 0.8, 320)
        // 从这里开始到抬手为止禁用文本选择，否则输入框会把横向滑动当成选字，把抽屉手势吃掉。
        // 不在这里收键盘：软键盘收起会改变视口高度并重排，正在进行的拖动会被打断。
        cancelClearSiderMainInline()
        document.documentElement.dataset.siderDragging = 'true'
        const main = getSiderMain()
        const shadow = getSiderShadow()
        const drawer = drawerMotionRef.current
        if (main) {
          main.dataset.siderDragging = 'true'
          main.style.transition = 'none'
        }
        if (drawer) {
          drawer.dataset.siderDragging = 'true'
          drawer.style.transition = 'none'
        }
        if (shadow) {
          shadow.style.transition = 'none'
        }
        mode = 'dragging'
      }

      if (mode === 'dragging') {
        lastDx = dx
        const width = Math.max(1, drawerWidth)
        const offset = wasOpen
          ? Math.max(0, Math.min(width, width + dx))
          : Math.max(0, Math.min(width, dx))
        pendingOffset = offset
        pendingWidth = width
        if (!dragRaf) {
          dragRaf = window.requestAnimationFrame(flushDragProgress)
        }
      }
    }

    const onTouchEnd = () => {
      if (mode !== 'dragging') {
        mode = 'idle'
        return
      }
      clearDragFlag()
      mode = 'idle'
      cancelDragRaf()
      const elapsed = Math.max(1, Date.now() - startTime)
      const vx = lastDx / elapsed
      const shouldOpen = !wasOpen
        ? lastDx > drawerWidth * 0.25 || (vx > 0.35 && lastDx > 24)
        : !(lastDx < -drawerWidth * 0.2 || (vx < -0.35 && lastDx < -24))
      const main = getSiderMain()
      const shadow = getSiderShadow()
      const drawerMotion = drawerMotionRef.current
      if (main) {
        delete main.dataset.siderDragging
        main.style.removeProperty('transition')
        main.style.transform = `translate3d(${shouldOpen ? drawerWidth : 0}px, 0, 0)`
      }
      if (shadow) {
        shadow.style.removeProperty('transition')
        shadow.style.opacity = shouldOpen ? '1' : '0'
      }
      if (drawerMotion) {
        delete drawerMotion.dataset.siderDragging
        drawerMotion.style.removeProperty('transition')
        applySiderDrawerProgress(drawerMotion, shouldOpen ? drawerWidth : 0, drawerWidth)
      }
      scheduleClearSiderMainInline(350)
      if (shouldOpen) {
        openMobileSider()
      } else {
        closeMobileSider()
      }
    }

    window.addEventListener('blur', cancelDrag)
    window.addEventListener('touchstart', onTouchStart, { passive: true })
    window.addEventListener('touchmove', onTouchMove, { passive: true })
    window.addEventListener('touchend', onTouchEnd, { passive: true })
    window.addEventListener('touchcancel', cancelDrag, { passive: true })
    return () => {
      cancelDragRaf()
      clearDragFlag()
      window.removeEventListener('blur', cancelDrag)
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('touchend', onTouchEnd)
      window.removeEventListener('touchcancel', cancelDrag)
    }
  }, [])

  return (
    <div
      ref={drawerRef}
      data-mobile-sider-drawer="true"
      data-open={open ? 'true' : undefined}
      data-sider-active={open || settling ? 'true' : undefined}
      className={styles.drawer}
    >
      <div ref={drawerMotionRef} className={styles.drawerMotion}>
        <Sider mobile />
      </div>
    </div>
  )
}
