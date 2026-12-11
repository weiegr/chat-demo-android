import type { MutableRefObject } from 'react'
import { IconCameraOutline20, IconMenuOutline20, IconNewChatOutline20 } from '../base/icons.js'
import { useTranslate } from '../../i18n/index.js'
import { newChat, useChatStore } from '../../services/chat/store.js'
import type { Session } from '../../services/chat/types.js'
import { canUploadVideo, useSettings, type ChatMode } from '../../services/settings.js'
import { IconButton } from '../base/IconButton.js'
import { openMobileSider, closeMobileSider, useMobileSider } from '../sider/mobileSiderState.js'
import { getChatModeMeta } from './chatModeMeta.js'
import { SessionMemoryButton } from './SessionMemoryButton.js'
import { RpContextRing } from './RpContextRing.js'
import { RpModelCapsule } from './RpModelCapsule.js'
import styles from './MobileHeader.module.css'

/** 移动端顶栏：侧边栏、会话标题与模式、拍照快捷入口和新对话 */
export const MobileHeader = ({
  title,
  mode,
  onTakePhoto,
  onTitleClick,
  onModeClick,
  modePickerOpen = false,
  modeSwitchDisabled = false,
  memorySession,
  parallaxRef,
}: {
  title?: string
  mode?: ChatMode
  onTakePhoto?: () => void
  onTitleClick?: () => void
  onModeClick?: () => void
  modePickerOpen?: boolean
  modeSwitchDisabled?: boolean
  memorySession?: Session | null
  parallaxRef?: MutableRefObject<HTMLDivElement | null>
}) => {
  const t = useTranslate()
  const siderOpen = useMobileSider((state) => state.open)
  const importingHistory = useChatStore((state) => state.importingHistory)
  const showCameraShortcut = useSettings((settings) => {
    const activeMode = mode ?? settings.chatMode
    return (
      activeMode === 'fast' &&
      (settings.quickCameraShortcut === 'on' ||
        (settings.quickCameraShortcut === 'when-occupied' && canUploadVideo(activeMode, settings)))
    )
  })
  const modeMeta = mode ? getChatModeMeta(mode) : null
  return (
    <div className={styles.header}>
      <div ref={parallaxRef} className={styles.headerInner}>
        <IconButton
          size="xl"
          tone="primary"
          icon={<IconMenuOutline20 />}
          aria-label={siderOpen ? t('collapseSiderbarButton') : t('expandSiderbarButton')}
          onClick={() => (siderOpen ? closeMobileSider() : openMobileSider())}
        />
        <div className={styles.titleGroup}>
          {onTitleClick ? (
            <button
              type="button"
              className={styles.title}
              onClick={onTitleClick}
              title={t('scrollChatToTop')}
            >
              {title}
            </button>
          ) : (
            <div className={styles.title}>{title ?? ''}</div>
          )}
          {modeMeta ? (
            <button
              type="button"
              className={styles.modeBadge}
              onClick={onModeClick}
              disabled={!onModeClick || modeSwitchDisabled}
              aria-haspopup="dialog"
              aria-expanded={modePickerOpen}
            >
              <span className={styles.modeIcon} aria-hidden="true">
                {modeMeta.icon}
              </span>
              <span className={styles.modeLabel}>{t(modeMeta.labelKey)}</span>
            </button>
          ) : null}
        </div>
        {memorySession !== undefined ? <SessionMemoryButton session={memorySession} /> : null}
        {onTakePhoto && showCameraShortcut ? (
          <IconButton
            size="xl"
            tone="primary"
            icon={<IconCameraOutline20 />}
            aria-label={t('attachCamera')}
            disabled={importingHistory}
            onClick={onTakePhoto}
          />
        ) : null}
        <RpContextRing mobile />
        <RpModelCapsule mobile />
        <IconButton
          size="xl"
          tone="primary"
          icon={<IconNewChatOutline20 />}
          aria-label={t('newChat')}
          onClick={newChat}
        />
      </div>
    </div>
  )
}
