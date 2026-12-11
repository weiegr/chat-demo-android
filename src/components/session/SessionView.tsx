import clsx from 'clsx'
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import type { Session } from '../../services/chat/types.js'
import { cancelSessionModeSwitch, switchSessionMode, useChatStore } from '../../services/chat/store.js'
import { Modal } from '../base/Modal.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import { MessageList } from '../messages/MessageList.js'
import { useUserEdit } from '../messages/userEditState.js'
import { CHAT_MODE_OPTIONS, getChatModeMeta } from './chatModeMeta.js'
import { runComposerTransition } from './composerTransition.js'
import { MobileHeader } from './MobileHeader.js'
import { SessionMemoryButton } from './SessionMemoryButton.js'
import styles from './SessionView.module.css'

/** 会话页：标题栏（移动端为顶栏）+ 消息列表，输入框吸底 */
export const SessionView = memo(function SessionView({
  session,
  streaming,
  siderCollapsed,
  onStartCall,
}: {
  session: Session
  streaming: boolean
  siderCollapsed: boolean
  onStartCall?: (sessionId: string | null) => void
}) {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const editing = useUserEdit((state) => state.active?.sessionId === session.id)
  const switching = useChatStore((state) => Object.hasOwn(state.modeSwitching, session.id))
  const importing = useChatStore((state) => state.importingHistory)
  const [pickerSession, setPickerSession] = useState<string>()
  const openModePicker = () => setPickerSession(session.id)
  const viewRef = useRef<HTMLDivElement>(null)
  const headerSlotRef = useRef<HTMLDivElement>(null)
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
    <div ref={viewRef} className={styles.view}>
      <div ref={headerSlotRef} className={styles.headerSlot}>
        {isMobile ? (
          <MobileHeader
            title={title}
            mode={mode}
            memorySession={session}
            onTakePhoto={takePhoto}
            onTitleClick={scrollToTop}
            onModeClick={openModePicker}
            modeSwitchDisabled={switching || importing}
          />
        ) : (
          <div className={styles.header}>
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
                onClick={openModePicker}
                aria-haspopup="dialog"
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
        )}
      </div>
      <MessageList
        session={session}
        streaming={streaming}
        scrollToTopRef={scrollToTopRef}
        footer={footer}
      />
      {pickerSession === session.id && !importing ? (
        <Modal title={t('chatModeLabel')} onClose={() => setPickerSession(undefined)} closable>
          <div className={styles.modeOptions}>
            {CHAT_MODE_OPTIONS.map(({ value, labelKey, icon }) => (
              <button
                key={value}
                type="button"
                aria-pressed={value === mode}
                onClick={() => {
                  setPickerSession(undefined)
                  void switchSessionMode(session.id, value)
                }}
              >
                <span aria-hidden="true">{icon}</span>
                {t(labelKey)}
              </button>
            ))}
          </div>
        </Modal>
      ) : null}
    </div>
  )
})
