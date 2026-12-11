import clsx from 'clsx'
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import type { Session } from '../../services/chat/types.js'
import { cancelSessionModeSwitch, switchSessionMode, useChatStore } from '../../services/chat/store.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import { usePresence } from '../base/usePresence.js'
import { MessageList } from '../messages/MessageList.js'
import { useUserEdit } from '../messages/userEditState.js'
import { useMobileSider } from '../sider/mobileSiderState.js'
import { getChatModeMeta } from './chatModeMeta.js'
import { runComposerTransition } from './composerTransition.js'
import { MobileHeader } from './MobileHeader.js'
import { SessionMemoryButton } from './SessionMemoryButton.js'
import { SessionModeSheet } from './SessionModeSheet.js'
import styles from './SessionView.module.css'

const MODE_STAGE_EXIT_MS = 280

/** 会话页：标题栏（移动端为顶栏）+ 消息列表，输入框吸底 */
export const SessionView = memo(function SessionView({
  session,
  streaming,
  siderCollapsed,
  bgParallaxRef,
  onStartCall,
}: {
  session: Session
  streaming: boolean
  siderCollapsed: boolean
  bgParallaxRef?: MutableRefObject<HTMLDivElement | null>
  onStartCall?: (sessionId: string | null) => void
}) {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const editing = useUserEdit((state) => state.active?.sessionId === session.id)
  const mobileSiderOpen = useMobileSider((state) => state.open)
  const switching = useChatStore((state) => Object.hasOwn(state.modeSwitching, session.id))
  const importing = useChatStore((state) => state.importingHistory)
  const [pickerSession, setPickerSession] = useState<string>()
  const modePickerOpen =
    pickerSession === session.id && !importing && !switching && !editing && !mobileSiderOpen
  const { mounted: modeStageMounted, visible: modeStageVisible } = usePresence(
    modePickerOpen,
    MODE_STAGE_EXIT_MS
  )
  useEffect(() => {
    if (pickerSession && !modePickerOpen) {
      setPickerSession(undefined)
    }
  }, [pickerSession, modePickerOpen])
  const toggleModePicker = () => {
    if (modePickerOpen) {
      setPickerSession(undefined)
      return
    }
    if (
      document.activeElement instanceof HTMLElement &&
      document.activeElement.closest('textarea, input')
    ) {
      document.activeElement.blur()
    }
    setPickerSession(session.id)
  }
  const viewRef = useRef<HTMLDivElement>(null)
  const headerSlotRef = useRef<HTMLDivElement>(null)
  const headerParallaxRef = useRef<HTMLDivElement | null>(null)
  const cameraShortcutRef = useRef<(() => void) | null>(null)
  const scrollToTopRef = useRef<(() => void) | null>(null)
  const scrollToTop = useCallback(() => scrollToTopRef.current?.(), [])
  const takePhoto = useCallback(() => cameraShortcutRef.current?.(), [])
  const title = session.title || t('untitledChat')
  const mode = session.mode ?? 'fast'
  const modeMeta = getChatModeMeta(mode)

  useLayoutEffect(() => runComposerTransition(viewRef.current, 'session').cleanup, [])

  // 同步实测顶栏高度，供自定义背景模式下悬浮顶栏、列表顶部留白与思考标题精确吸顶使用
  useLayoutEffect(() => {
    const view = viewRef.current
    const slot = headerSlotRef.current
    if (!view || !slot) {
      return
    }
    const target = slot.firstElementChild instanceof HTMLElement ? slot.firstElementChild : slot
    const syncHeight = () => {
      const height = Math.round(target.getBoundingClientRect().height)
      if (height > 0) {
        view.style.setProperty('--session-header-height', `${height}px`)
      }
    }
    syncHeight()
    const observer = new ResizeObserver(syncHeight)
    observer.observe(target)
    return () => {
      observer.disconnect()
      view.style.removeProperty('--session-header-height')
    }
  }, [isMobile])

  const footer = useMemo(
    () => (
      <div className={clsx(styles.inputContainer, editing && styles.inputContainerEditing)}>
        {switching ? (
          <div className={styles.switchStatus}>
            <span role="status">{t('chatModeSwitching')}</span>
            <button type="button" onClick={() => cancelSessionModeSwitch(session.id)}>
              {t('cancel')}
            </button>
          </div>
        ) : null}
        <ChatInput
          sessionId={session.id}
          onStartCall={onStartCall}
          cameraShortcutRef={cameraShortcutRef}
        />
      </div>
    ),
    [session.id, editing, onStartCall, switching, t]
  )

  return (
    <div ref={viewRef} className={clsx(styles.view, modeStageMounted && styles.viewStageActive)}>
      <div
        ref={headerSlotRef}
        className={clsx(styles.headerSlot, modeStageMounted && styles.headerSlotElevated)}
      >
        {isMobile ? (
          <MobileHeader
            title={title}
            mode={mode}
            memorySession={session}
            parallaxRef={headerParallaxRef}
            onTakePhoto={takePhoto}
            onTitleClick={scrollToTop}
            onModeClick={toggleModePicker}
            modePickerOpen={modePickerOpen}
            modeSwitchDisabled={switching || importing}
          />
        ) : (
          <div className={styles.header}>
            <div ref={headerParallaxRef} className={styles.headerInner}>
              <div
                className={clsx(styles.titleGroup, siderCollapsed && styles.withCollapsedSider)}
                data-rp-context={__BETA__ && mode === 'rp' ? 'true' : undefined}
              >
                <button
                  type="button"
                  className={styles.title}
                  onClick={scrollToTop}
                  title={t('scrollChatToTop')}
                >
                  {title}
                </button>
                <button
                  type="button"
                  className={styles.modeBadge}
                  onClick={toggleModePicker}
                  aria-haspopup="dialog"
                  aria-expanded={modePickerOpen}
                  disabled={switching || importing}
                >
                  <span className={styles.modeIcon} aria-hidden="true">
                    {modeMeta.icon}
                  </span>
                  <span className={styles.modeLabel}>{t(modeMeta.labelKey)}</span>
                </button>
              </div>
              <div className={styles.headerActions}>
                <SessionMemoryButton session={session} desktop />
              </div>
            </div>
          </div>
        )}
      </div>
      <div
        className={clsx(
          styles.sessionBody,
          modeStageMounted && styles.sessionBodyTransitioning,
          modeStageVisible && styles.sessionBodyHidden
        )}
        aria-hidden={modeStageVisible || undefined}
      >
        <MessageList
          session={session}
          streaming={streaming}
          scrollToTopRef={scrollToTopRef}
          footer={footer}
        />
      </div>
      <SessionModeSheet
        open={modePickerOpen}
        mounted={modeStageMounted}
        visible={modeStageVisible}
        mode={mode}
        disabled={switching || importing}
        bgParallaxRef={bgParallaxRef}
        headerParallaxRef={headerParallaxRef}
        onClose={() => setPickerSession(undefined)}
        onSelectMode={(next) => {
          void switchSessionMode(session.id, next)
        }}
      />
    </div>
  )
})
