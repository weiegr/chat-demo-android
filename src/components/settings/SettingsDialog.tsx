import { BillingPage } from '../billing/BillingPage.js'
import clsx from 'clsx'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { create } from 'zustand'
import { DebugSettingsPage } from './DebugSettingsPage.js'
import { ExportDetails } from './ExportDetails.js'
import {
  IconChevronRightOutline14,
  IconCloseOutline16,
  IconDarkOutline16,
  IconDataOutline16,
  IconDownloadOutline16,
  IconEditOutline16,
  IconFollowsystemOutline16,
  IconLightOutline16,
  IconRightUpOutline14,
  IconSearchOutline16,
  IconSettingsOutline16,
  IconUploadOutline14,
} from '../base/icons.js'
import {
  BackupError,
  canOpenExportFolder,
  canSaveAutomaticSnapshot,
  clearHistory,
  exportAndSaveHistory,
  getLastExportRecord,
  importHistory,
  importHistoryFromUrl,
  importSharedChat,
  openExportFolder,
  type ExportRecord,
  type HistoryImportMode,
  type HistoryImportProgress,
  type HistoryUrlImportProgress,
} from '../../services/chat/backup.js'
import { runAutoBackup, setAutoBackupEnabled, useAutoBackup } from '../../services/chat/autoBackup.js'
import type { SnapshotExportMode, SnapshotProgress } from '../../services/chat/snapshot/service.js'
import { formatSize } from '../../services/attachments.js'
import { useFontScale } from '../../app/fontScale.js'
import { useGlassGuard } from '../../app/glassGuard.js'
import { isLowPerfTier } from '../../app/perfTier.js'
import { useIsMobile } from '../../app/viewport.js'
import { getImeMotionState, hasNativeImeMotion, subscribeImeMotion } from '../../app/imeMotion.js'
import {
  MAX_ACCOUNT_NICKNAME_LENGTH,
  getAccountDisplayLabel,
  setMockAccountNickname,
  setMockAccountUseNicknameInReply,
  useMockAccount,
} from '../../services/account.js'
import { subscribeDeviceTilt } from '../../services/deviceTilt.js'
import { useChatStore } from '../../services/chat/store.js'
import { useGlobalMemory } from '../../services/chat/globalMemory.js'
import {
  setAutoCollapseThinking,
  setStructuredThinking,
  setAutoHideProfileEditButtons,
  setAutoReadAloud,
  setAllowVideoUpload,
  setLocale,
  setLiquidGlassEnabled,
  setModeHintsEnabled,
  setPersonalCenterEnabled,
  setThemePreference,
  setTtsVoice,
  setVideoAudioEnabled,
  useSettings,
  type Locale,
  type ThemePreference,
} from '../../services/settings.js'
import { hasVideoAudioSupport } from '../../services/video/audio.js'
import type { TtsVoice } from '../../services/api/speech.js'
import { useTranslate, type TranslationKey, type TranslationMessage } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { LiquidGlassButton } from '../base/LiquidGlassButton.js'
import { IconButton } from '../base/IconButton.js'
import { LiquidGlassSearchBar } from '../base/LiquidGlassSearchBar.js'
import { Modal } from '../base/Modal.js'
import { Select } from '../base/Select.js'
import { Switch } from '../base/Switch.js'
import { showToast } from '../base/toastState.js'
import { usePresence } from '../base/usePresence.js'
import {
  AccountAvatar,
  AccountImagePickerControls,
  useAvatarPicker,
  useCoverPicker,
} from './AccountAvatar.js'
import { ApiKeySetting } from './ApiKeyField.js'
import { ContextCompressionPage } from './ContextCompressionSettings.js'
import { ChatToolsPage } from './ChatToolsSettings.js'
import { ImageModelsPage } from './ImageModelsPage.js'
import { AppBackgroundPage, ChatBackgroundPage } from './ChatBackgroundSettings.js'
import { FontScalePage } from './FontScaleSettings.js'
import { LiveAvatarPage } from './LiveAvatarSettings.js'
import { GlobalMemoryPage, MemoryFilePage } from './GlobalMemorySettings.js'
import { InfoModalButton } from './InfoModalButton.js'
import {
  AiLocationSetting,
  LocationSetting,
  MobileLocationNavRow,
  MobileLocationPage,
} from './LocationSettings.js'
import { MobileActionCard } from './MobileActionCard.js'
import { QuickCameraShortcutSetting } from './QuickCameraShortcutSetting.js'
import {
  MobileSystemPromptNavRow,
  MobileSystemPromptPage,
  SystemPromptSetting,
} from './SystemPromptSettings.js'
import { closeSettings, useSettingsDialog, type SettingsSection } from './settingsDialogState.js'
import { useHeroMagneticSnap } from './useHeroMagneticSnap.js'
import {
  buildSettingsSearchItems,
  searchSettingsItems,
  type SearchTextSegment,
  type SettingsSearchItemId,
} from './settingsSearch.js'
import { dismissKeyboard } from '../sider/mobileSiderState.js'
import {
  desktopSettingsPage,
  mobileSettingsPath,
  settingsPageSection,
} from '../../services/settingsPages.js'
import styles from './Settings.module.css'

type MobileRootSubPage =
  | 'billing'
  | 'data'
  | 'autoBackup'
  | 'debug'
  | 'apiKey'
  | 'personalCenter'
  | 'nickname'
  | 'appBackground'
  | 'fontScale'
  | 'liveAvatar'
  | 'liquidGlass'
  | 'modeHints'
  | 'thinkingChain'
  | 'importSessions'
  | 'exportInfo'
  | 'voiceBroadcast'
  | 'videoUpload'
  | 'contextCompression'
  | 'tools'
  | 'location'
  | 'systemPrompt'
  | 'globalMemory'
type MemoryPage = 'globalMemory' | 'memoryFile'
type MobileL2SubPage = MemoryPage | 'chatBackground' | 'imageModels' | 'autoBackup'
type DesktopSubPage =
  | MemoryPage
  | 'billing'
  | 'debug'
  | 'autoBackup'
  | 'apiKey'
  | 'imageModels'
  | 'personalCenter'
  | 'appBackground'
  | 'chatBackground'
  | 'fontScale'
  | 'liveAvatar'
  | 'liquidGlass'
  | 'modeHints'
  | 'thinkingChain'
  | 'contextCompression'
  | 'tools'
type MobileSubPage = MobileRootSubPage | MobileL2SubPage

/** Beta 移动端头图完全折叠为顶栏所需的滑动距离（px）：头图高度 340 - 顶栏高度 56 */
const HERO_COLLAPSE_DISTANCE = 284
const HERO_AVATAR_START_SIZE = 88
const HERO_AVATAR_LARGE_START_SIZE = 108
const HERO_AVATAR_END_SIZE = 34

const clamp01 = (value: number) => (value <= 0 ? 0 : value >= 1 ? 1 : value)

const APP_VERSION =
  typeof document !== 'undefined'
    ? document.querySelector('meta[name="application-version"]')?.getAttribute('content')?.trim() ||
      ''
    : ''

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

interface HeroParallaxTargets {
  bg: HTMLElement | null
  avatar3d: HTMLElement | null
  avatarShadow: HTMLElement | null
  avatarSheen: HTMLElement | null
  avatarEdit: HTMLElement | null
  coverEdit: HTMLElement | null
  identity: HTMLElement | null
}

/**
 * 统一的多层 3D 视差映射：
 * 背景向反方向退后，账号名居中景，头像向前微浮并做 3D 透视倾转（配球面流动光泽与反向投影），
 * 头像编辑按钮位于最前景，形成清晰的四层空间纵深。
 */
const applyHeroParallax = (
  targets: HeroParallaxTargets,
  x: number,
  y: number,
  weight: number,
  scale = 1
) => {
  const tx = x * weight
  const ty = y * weight
  const tiltMag = Math.min(1, Math.hypot(tx, ty))

  if (targets.bg) {
    targets.bg.style.transform = `translate3d(${(-tx * 13 * scale).toFixed(2)}px, ${(-ty * 10 * scale).toFixed(2)}px, 0) scale(1.02)`
  }
  if (targets.avatar3d) {
    targets.avatar3d.style.transform = `perspective(520px) translate3d(${(tx * 10 * scale).toFixed(2)}px, ${(ty * 8 * scale).toFixed(2)}px, 0) rotateY(${(tx * 13 * scale).toFixed(2)}deg) rotateX(${(-ty * 11 * scale).toFixed(2)}deg)`
  }
  if (targets.avatarShadow) {
    targets.avatarShadow.style.transform = `translate3d(${(-tx * 9 * scale).toFixed(2)}px, ${(7 * scale - ty * 6 * scale).toFixed(2)}px, 0) scale(${(0.94 + 0.04 * weight).toFixed(3)})`
    targets.avatarShadow.style.opacity = (0.9 * weight).toFixed(3)
  }
  if (targets.avatarSheen) {
    targets.avatarSheen.style.transform = `translate3d(${(tx * 24 * scale).toFixed(2)}px, ${(ty * 22 * scale).toFixed(2)}px, 0)`
    targets.avatarSheen.style.opacity = ((0.22 + 0.46 * tiltMag) * weight).toFixed(3)
  }
  if (targets.avatarEdit) {
    targets.avatarEdit.style.transform = `perspective(520px) translate3d(${(tx * 14 * scale).toFixed(2)}px, ${(ty * 11 * scale).toFixed(2)}px, 0) rotateY(${(tx * 9 * scale).toFixed(2)}deg) rotateX(${(-ty * 8 * scale).toFixed(2)}deg)`
  }
  if (targets.coverEdit) {
    targets.coverEdit.style.transform = `translate3d(${(tx * 5 * scale).toFixed(2)}px, ${(ty * 4 * scale).toFixed(2)}px, 0)`
  }
  if (targets.identity) {
    targets.identity.style.transform = `translate3d(${(tx * 5.5 * scale).toFixed(2)}px, ${(ty * 4.5 * scale).toFixed(2)}px, 0)`
  }
}

const HERO_EDIT_AUTO_HIDE_DELAY_MS = 3000

const useHeroEditButtonsAutoHide = (active: boolean) => {
  const [hidden, setHidden] = useState(false)
  const timerRef = useRef<number | null>(null)
  const activeRef = useRef(active)
  const lastScheduleAtRef = useRef(0)
  activeRef.current = active

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const scheduleHide = useCallback(() => {
    clearTimer()
    if (!activeRef.current) {
      return
    }
    lastScheduleAtRef.current = performance.now()
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      if (activeRef.current) {
        setHidden(true)
      }
    }, HERO_EDIT_AUTO_HIDE_DELAY_MS)
  }, [clearTimer])

  useEffect(() => {
    clearTimer()
    setHidden(false)
    if (active) {
      scheduleHide()
    }
    return clearTimer
  }, [active, clearTimer, scheduleHide])

  const wake = useCallback(
    (throttle = false) => {
      if (!activeRef.current) {
        return
      }
      setHidden(false)
      if (
        throttle &&
        timerRef.current !== null &&
        performance.now() - lastScheduleAtRef.current < 200
      ) {
        return
      }
      scheduleHide()
    },
    [scheduleHide]
  )

  return { hidden: active && hidden, wake }
}

const DesktopAccountHero = ({
  avatarDataUrl,
  coverDataUrl,
  accountLabel,
  avatarAriaLabel,
  coverAriaLabel,
  autoHideEditButtons,
  pickerActive,
  onEditAvatar,
  onEditCover,
}: {
  avatarDataUrl: string | null
  coverDataUrl: string | null
  accountLabel: string
  avatarAriaLabel: string
  coverAriaLabel: string
  autoHideEditButtons: boolean
  pickerActive: boolean
  onEditAvatar: () => void
  onEditCover: () => void
}) => {
  const bgParallaxRef = useRef<HTMLDivElement>(null)
  const avatar3dRef = useRef<HTMLDivElement>(null)
  const avatarShadowRef = useRef<HTMLDivElement>(null)
  const avatarSheenRef = useRef<HTMLSpanElement>(null)
  const avatarEditParallaxRef = useRef<HTMLSpanElement>(null)
  const coverEditParallaxRef = useRef<HTMLSpanElement>(null)
  const identityParallaxRef = useRef<HTMLSpanElement>(null)
  const targetRef = useRef({ x: 0, y: 0 })
  const currentRef = useRef({ x: 0, y: 0 })
  const rafRef = useRef(0)
  const lastFrameRef = useRef(0)
  const [focusWithin, setFocusWithin] = useState(false)
  const { hidden: editButtonsHidden, wake: wakeEditButtons } = useHeroEditButtonsAutoHide(
    autoHideEditButtons && !pickerActive && !focusWithin
  )

  const getTargets = useCallback(
    (): HeroParallaxTargets => ({
      bg: bgParallaxRef.current,
      avatar3d: avatar3dRef.current,
      avatarShadow: avatarShadowRef.current,
      avatarSheen: avatarSheenRef.current,
      avatarEdit: avatarEditParallaxRef.current,
      coverEdit: coverEditParallaxRef.current,
      identity: identityParallaxRef.current,
    }),
    []
  )

  const wakeLoop = useCallback(() => {
    if (rafRef.current || prefersReducedMotion()) {
      return
    }
    lastFrameRef.current = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(Math.max((now - lastFrameRef.current) / 1000, 0), 0.05)
      lastFrameRef.current = now
      const alpha = 1 - Math.exp(-dt * 11)
      const curr = currentRef.current
      const tgt = targetRef.current
      curr.x += (tgt.x - curr.x) * alpha
      curr.y += (tgt.y - curr.y) * alpha
      const settled = Math.abs(tgt.x - curr.x) < 0.001 && Math.abs(tgt.y - curr.y) < 0.001
      if (settled) {
        curr.x = tgt.x
        curr.y = tgt.y
      }
      applyHeroParallax(getTargets(), curr.x, curr.y, 1, 0.78)
      if (settled) {
        rafRef.current = 0
        return
      }
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [getTargets])

  useEffect(() => {
    applyHeroParallax(getTargets(), 0, 0, 1, 0.78)
    return () => {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
  }, [getTargets])

  return (
    <div
      className={styles.desktopAccountHero}
      onFocusCapture={() => setFocusWithin(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocusWithin(false)
        }
      }}
      onPointerDown={() => wakeEditButtons(false)}
      onPointerMove={(event) => {
        wakeEditButtons(true)
        if (prefersReducedMotion()) {
          return
        }
        const rect = event.currentTarget.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) {
          return
        }
        const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.5) * 2))
        const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height - 0.5) * 2))
        targetRef.current.x = nx
        targetRef.current.y = ny
        wakeLoop()
      }}
      onPointerLeave={() => {
        targetRef.current.x = 0
        targetRef.current.y = 0
        wakeLoop()
      }}
    >
      <div className={styles.desktopAccountHeroBg} aria-hidden="true">
        <div ref={bgParallaxRef} className={styles.desktopAccountHeroBgParallax}>
          {coverDataUrl ? (
            <>
              <img
                src={coverDataUrl}
                alt=""
                draggable={false}
                className={styles.mobileHeroCoverImage}
              />
              <div className={styles.mobileHeroCoverScrim} />
            </>
          ) : null}
        </div>
      </div>
      <div
        className={clsx(
          styles.desktopAccountHeroCenter,
          !accountLabel && styles.desktopAccountHeroCenterAvatarOnly
        )}
      >
        <div
          className={clsx(
            styles.desktopHeroAvatarWrap,
            !accountLabel && styles.desktopHeroAvatarLarge
          )}
        >
          <div ref={avatarShadowRef} className={styles.heroAvatarShadow} aria-hidden="true" />
          <div ref={avatar3dRef} className={styles.heroAvatar3d}>
            <button
              type="button"
              className={styles.floatingAvatarHit}
              aria-label={avatarAriaLabel}
              onClick={onEditAvatar}
            >
              <AccountAvatar
                src={avatarDataUrl}
                className={styles.desktopHeroAvatarCircle}
                iconClassName={styles.desktopHeroAvatarIcon}
              />
              <span ref={avatarSheenRef} className={styles.heroAvatarSheen} aria-hidden="true" />
            </button>
          </div>
          <button
            type="button"
            tabIndex={editButtonsHidden ? -1 : undefined}
            aria-hidden={editButtonsHidden || undefined}
            className={clsx(
              styles.heroAvatarEditButton,
              styles.desktopHeroAvatarEditButton,
              coverDataUrl && styles.heroEditOnCover,
              editButtonsHidden && styles.heroEditButtonAutoHidden
            )}
            aria-label={avatarAriaLabel}
            onClick={onEditAvatar}
          >
            <span className={styles.heroEditAutoHideLayer}>
              <span ref={avatarEditParallaxRef} className={styles.heroParallaxLayer}>
                <IconEditOutline16 />
              </span>
            </span>
          </button>
        </div>
        {accountLabel ? (
          <span
            ref={identityParallaxRef}
            className={clsx(
              styles.desktopHeroAccountLabel,
              coverDataUrl && styles.heroLabelOnCover
            )}
          >
            {accountLabel}
          </span>
        ) : null}
      </div>
      <button
        type="button"
        tabIndex={editButtonsHidden ? -1 : undefined}
        aria-hidden={editButtonsHidden || undefined}
        className={clsx(
          styles.heroCoverEditButton,
          styles.desktopHeroCoverEditButton,
          coverDataUrl && styles.heroEditOnCover,
          editButtonsHidden && styles.heroEditButtonAutoHidden
        )}
        aria-label={coverAriaLabel}
        onClick={onEditCover}
      >
        <span className={styles.heroEditAutoHideLayer}>
          <span ref={coverEditParallaxRef} className={styles.heroParallaxLayer}>
            <IconEditOutline16 />
          </span>
        </span>
      </button>
    </div>
  )
}

const readSafeTop = () => {
  const parsed = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue('--safe-top')
  )
  return Number.isFinite(parsed) ? parsed : 0
}

const MOBILE_SUB_TITLE_KEY: Record<MobileSubPage, TranslationKey> = {
  billing: 'billTitle',
  data: 'settingDialogAsideDataOptionLabel',
  debug: 'settingsDebug',
  autoBackup: 'autoBackupTitle',
  apiKey: 'apiKeyLabel',
  imageModels: 'imageGenerationSettings',
  personalCenter: 'settingsPersonalCenter',
  nickname: 'settingsNickname',
  appBackground: 'settingsAppBackground',
  chatBackground: 'settingsChatBackground',
  fontScale: 'settingsFontScale',
  liveAvatar: 'settingsLiveAvatar',
  liquidGlass: 'settingsLiquidGlass',
  modeHints: 'settingsModeHints',
  thinkingChain: 'settingsThinkingChain',
  importSessions: 'importSessionsTitle',
  exportInfo: 'exportInfoTitle',
  voiceBroadcast: 'settingsVoiceBroadcast',
  videoUpload: 'settingsVideoUpload',
  contextCompression: 'settingsContextCompression',
  tools: 'settingsTools',
  location: 'settingsLocation',
  systemPrompt: 'settingsSystemPrompt',
  globalMemory: 'globalMemory',
  memoryFile: 'memoryFile',
}

/** 移动端二级/三级推入页面层：自带独立羽化悬浮顶栏，确保推入/退场与标题栏完全同步零割裂 */
const MobileSubLayer = ({
  title,
  visible,
  pushed,
  level,
  onBack,
  children,
}: {
  title: string
  visible: boolean
  pushed: boolean
  level: 1 | 2 | 3
  onBack: () => void
  children: ReactNode
}) => {
  const t = useTranslate()
  const ref = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [backdropKey, setBackdropKey] = useState(0)

  useEffect(() => {
    if (ref.current) {
      ref.current.inert = pushed
    }
  }, [pushed])

  useEffect(() => {
    if (!visible) {
      return
    }
    const timer = window.setTimeout(() => {
      setBackdropKey((k) => k + 1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [visible])

  return (
    <div
      ref={ref}
      aria-hidden={pushed || undefined}
      style={{ zIndex: level + 1 }}
      className={clsx(
        styles.mobileSubPage,
        visible && styles.mobileSubPageVisible,
        pushed && styles.mobileSubPagePushed
      )}
    >
      <div className={styles.mobileSubPageHeader}>
        <div className={styles.mobileSubHeader}>
          <LiquidGlassButton
            surface="glass"
            glassVariant="frosted"
            active={visible && !pushed}
            className={styles.mobileBackButton}
            fallbackClassName={styles.mobileBackFallback}
            aria-label={t('back')}
            backdropSourceRef={bodyRef}
            backdropScrollRef={bodyRef}
            backdropRefreshKey={backdropKey}
            icon={<IconChevronRightOutline14 />}
            onClick={() => {
              if (!visible || pushed) {
                return
              }
              onBack()
            }}
          />
          <span className={styles.mobileHeaderTitle}>{title}</span>
        </div>
      </div>
      <div ref={bodyRef} className={styles.mobileSubPageBody}>
        {children}
      </div>
    </div>
  )
}

const SearchHighlightText = ({ segments }: { segments: readonly SearchTextSegment[] }) => (
  <>
    {segments.map((segment, index) =>
      segment.hit ? (
        <mark key={`${index}-hit`} className={styles.searchMark}>
          {segment.text}
        </mark>
      ) : (
        <span key={`${index}-plain`}>{segment.text}</span>
      )
    )}
  </>
)

/**
 * 设置弹窗：分「通用设置」（主题、语言、朗读音色、位置）与「数据管理」（API Key、导入、导出、删除）。
 * 桌面端为居中弹窗、左侧导航；移动端为右侧滑入全屏页、二级子页带原生 Push/Pop 视差过渡
 */
export const SettingsDialog = () => {
  const open = useSettingsDialog((state) => state.open)
  const presence = usePresence(open, 280)
  useEffect(() => {
    if (!presence.mounted && !useHistoryImportState.getState().busy) {
      useHistoryImportState.setState({ status: null })
    }
  }, [presence.mounted])
  return presence.mounted ? <SettingsContent open={open} visible={presence.visible} /> : null
}

const sections: { value: SettingsSection; label: TranslationKey; icon: ReactNode }[] = [
  {
    value: 'general',
    label: 'settingDialogAsideGeneralOptionLabel',
    icon: <IconSettingsOutline16 />,
  },
  { value: 'data', label: 'settingDialogAsideDataOptionLabel', icon: <IconDataOutline16 /> },
]

const SettingsContent = ({ open, visible }: { open: boolean; visible: boolean }) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const personalCenterEnabled = useSettings((state) => state.personalCenterEnabled)
  const autoHideProfileEditButtons = useSettings((state) => state.autoHideProfileEditButtons)
  const locale = useSettings((state) => state.locale)
  const themePreference = useSettings((state) => state.themePreference)
  const darkBackgroundIntensity = useSettings((state) => state.darkBackgroundIntensity)
  const ttsVoice = useSettings((state) => state.ttsVoice)
  const autoReadAloud = useSettings((state) => state.autoReadAloud)
  const allowVideoUpload = useSettings((state) => state.allowVideoUpload)
  const videoAudioEnabled = useSettings((state) => state.videoAudioEnabled)
  const quickCameraShortcut = useSettings((state) => state.quickCameraShortcut)
  const locationEnabled = useSettings((state) => state.locationEnabled)
  const allowAiLocation = useSettings((state) => state.allowAiLocation)
  const chatParallaxEnabled = useSettings((state) => state.chatParallaxEnabled)
  const fontScaleFollowSystem = useSettings((state) => state.fontScaleFollowSystem)
  const fontScale = useSettings((state) => state.fontScale)
  const effectiveFontScale = useFontScale()
  const fontScaleSummary = fontScaleFollowSystem
    ? t('settingsFontScaleFollowSystemShort')
    : `${Math.round(fontScale * 100)}%`
  const liquidGlassEnabled = useSettings((state) => state.liquidGlassEnabled)
  const modeHintsEnabled = useSettings((state) => state.modeHintsEnabled)
  const autoCollapseThinking = useSettings((state) => state.autoCollapseThinking)
  const structuredThinking = useSettings((state) => state.structuredThinking)
  const toolReadLinkEnabled = useSettings((state) => state.toolReadLinkEnabled)
  const toolCurrentTimeEnabled = useSettings((state) => state.toolCurrentTimeEnabled)
  const toolBalanceEnabled = useSettings((state) => state.toolBalanceEnabled)
  const toolAppGuideEnabled = useSettings((state) => state.toolAppGuideEnabled)
  const toolDrawImageEnabled = useSettings((state) => state.toolDrawImageEnabled)
  const toolImageGenerationEnabled = useSettings((state) => state.toolImageGenerationEnabled)
  const toolWritingLengthEnabled = useSettings((state) => state.toolWritingLengthEnabled)
  const toolRpBypassSearchEnabled = useSettings((state) => state.toolRpBypassSearchEnabled)
  const toolRpCompressionEnabled = useSettings((state) => state.toolRpCompressionEnabled)
  const toolRenderHtmlEnabled = useSettings((state) => state.toolRenderHtmlEnabled)
  const apiKey = useSettings((state) => state.apiKey)
  const apiKeyStorageMode = useSettings((state) => state.apiKeyStorageMode)
  const betaMobile = __BETA__ && isMobile
  const immersiveMobile = betaMobile && personalCenterEnabled
  const account = useMockAccount()
  const accountLabel = getAccountDisplayLabel(account)
  const hasAccountLabel = accountLabel.length > 0
  const avatarPicker = useAvatarPicker()
  const coverPicker = useCoverPicker()
  const storeSection = useSettingsDialog((state) => state.section)
  const storePage = useSettingsDialog((state) => state.page)
  // 打开时按调用方指定的分组选中，之后在弹窗内切换；退场未结束时快速重开同步复位
  const [section, setSection] = useState<SettingsSection>(storeSection)
  const mobileBillingEntry = (
    <button
      type="button"
      data-setting-id="billing"
      className={styles.mobileNavRow}
      onClick={() => openMobileSubPage('billing')}
    >
      <span className={styles.label}>{t('billTitle')}</span>
      <span className={styles.mobileNavRight}>
        <IconChevronRightOutline14 />
      </span>
    </button>
  )
  const [mobileStack, setMobileStack] = useState<MobileSubPage[]>([])
  const [renderedL1, setRenderedL1] = useState<MobileRootSubPage | null>(null)
  const [renderedL2, setRenderedL2] = useState<MobileL2SubPage | null>(null)
  const [renderedL3, setRenderedL3] = useState<'memoryFile' | null>(null)
  const [desktopSubPage, setDesktopSubPage] = useState<DesktopSubPage | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [mobileSearchFocused, setMobileSearchFocused] = useState(false)
  const [desktopSearchActiveIndex, setDesktopSearchActiveIndex] = useState(0)
  const [pendingFocusSettingId, setPendingFocusSettingId] = useState<string | null>(null)
  const [localeTrigger, setLocaleTrigger] = useState(0)
  const [themeTrigger, setThemeTrigger] = useState(0)
  const memoryEnabled = useGlobalMemory((state) => state.profile.enabled)
  const prevOpenRef = useRef(false)
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const mobileSearchBarRef = useRef<HTMLDivElement>(null)
  const mobileSearchOverlayRef = useRef<HTMLDivElement>(null)
  const mobileSearchScrollRef = useRef<HTMLDivElement>(null)
  const [searchBackdropKey, setSearchBackdropKey] = useState(0)
  const [searchDockVisible, setSearchDockVisible] = useState(!immersiveMobile)
  const mobileSearchDockInnerRef = useRef<HTMLDivElement>(null)
  const searchPrewarmTimerRef = useRef<number | null>(null)
  const desktopSearchListRef = useRef<HTMLDivElement>(null)
  const mobileSearchTouchStartYRef = useRef<number | null>(null)
  const mainTouchStartYRef = useRef<number | null>(null)
  const inMobileSettingsViewRef = useRef(false)
  const mobileSearchKeepVisibleRef = useRef(false)
  const syncMobileSearchBarVisibility = useCallback(() => {
    const visible = mobileSearchKeepVisibleRef.current || inMobileSettingsViewRef.current
    setSearchDockVisible(visible)
    const inner = mobileSearchDockInnerRef.current
    if (inner) {
      inner.classList.toggle(styles.mobileSearchDockInnerVisible, visible)
      if (visible) {
        inner.removeAttribute('aria-hidden')
      } else {
        inner.setAttribute('aria-hidden', 'true')
      }
    }
    if (searchInputRef.current) {
      searchInputRef.current.tabIndex = visible ? 0 : -1
    }
  }, [])
  const trimmedSearch = searchQuery.trim()
  const hasSearchInput = searchQuery.length > 0
  const hasSearchQuery = trimmedSearch.length > 0
  const mobileHeroEditAutoHideActive =
    immersiveMobile &&
    autoHideProfileEditButtons &&
    open &&
    mobileStack.length === 0 &&
    !hasSearchQuery &&
    !avatarPicker.menuOpen &&
    !coverPicker.menuOpen &&
    !avatarPicker.busy &&
    !coverPicker.busy
  const { hidden: mobileHeroEditButtonsHidden, wake: wakeMobileHeroEditButtons } =
    useHeroEditButtonsAutoHide(mobileHeroEditAutoHideActive)
  const searchQueryRef = useRef('')
  searchQueryRef.current = searchQuery
  const mobileMainRef = useRef<HTMLDivElement>(null)
  const mobileScrollRef = useRef<HTMLDivElement>(null)
  const mobilePlainScrollRef = useRef<HTMLDivElement>(null)
  const heroBgRef = useRef<HTMLDivElement>(null)
  const heroBgParallaxRef = useRef<HTMLDivElement>(null)
  const heroIdentityRef = useRef<HTMLDivElement>(null)
  const identityParallaxRef = useRef<HTMLSpanElement>(null)
  const coverEditRef = useRef<HTMLButtonElement>(null)
  const coverEditParallaxRef = useRef<HTMLSpanElement>(null)
  const sheetGlassRef = useRef<HTMLDivElement>(null)
  const sheetSolidRef = useRef<HTMLDivElement>(null)
  const dataCardRef = useRef<HTMLDivElement>(null)
  const backButtonRef = useRef<HTMLButtonElement>(null)
  const headerBgRef = useRef<HTMLDivElement>(null)
  const rootTitleRef = useRef<HTMLSpanElement>(null)
  const heroMetricsRef = useRef({ containerWidth: 0, safeTop: 0 })
  const heroScrollRafRef = useRef(0)
  const pendingHeroScrollTopRef = useRef(0)
  const lastHeroScrollTopRef = useRef(-1)
  const floatingAvatarRef = useRef<HTMLDivElement>(null)
  const avatar3dRef = useRef<HTMLDivElement>(null)
  const avatarShadowRef = useRef<HTMLDivElement>(null)
  const avatarSheenRef = useRef<HTMLSpanElement>(null)
  const editBadgeRef = useRef<HTMLButtonElement>(null)
  const avatarEditParallaxRef = useRef<HTMLSpanElement>(null)
  const collapseProgressRef = useRef(0)
  const tiltTargetRef = useRef({ x: 0, y: 0 })
  const tiltCurrentRef = useRef({ x: 0, y: 0 })
  const tiltWeightRef = useRef(1)
  const tiltRafRef = useRef(0)
  const tiltLastFrameRef = useRef(0)
  const parallaxDirtyRef = useRef(false)

  const getMobileParallaxTargets = useCallback(
    (): HeroParallaxTargets => ({
      bg: heroBgParallaxRef.current,
      avatar3d: avatar3dRef.current,
      avatarShadow: avatarShadowRef.current,
      avatarSheen: avatarSheenRef.current,
      avatarEdit: avatarEditParallaxRef.current,
      coverEdit: coverEditParallaxRef.current,
      identity: identityParallaxRef.current,
    }),
    []
  )

  const wakeTiltLoop = useCallback(() => {
    if (tiltRafRef.current) {
      return
    }
    tiltLastFrameRef.current = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(Math.max((now - tiltLastFrameRef.current) / 1000, 0), 0.05)
      tiltLastFrameRef.current = now
      const alpha = 1 - Math.exp(-dt * 10)
      const weight = clamp01(1 - collapseProgressRef.current / 0.55)
      const reduced = prefersReducedMotion()
      const targetX = reduced ? 0 : tiltTargetRef.current.x
      const targetY = reduced ? 0 : tiltTargetRef.current.y
      const curr = tiltCurrentRef.current
      curr.x += (targetX - curr.x) * alpha
      curr.y += (targetY - curr.y) * alpha
      tiltWeightRef.current += (weight - tiltWeightRef.current) * alpha
      const settled =
        Math.abs(targetX - curr.x) < 0.001 &&
        Math.abs(targetY - curr.y) < 0.001 &&
        Math.abs(weight - tiltWeightRef.current) < 0.002
      if (settled) {
        curr.x = targetX
        curr.y = targetY
        tiltWeightRef.current = weight
      }
      parallaxDirtyRef.current = true
      applyHeroParallax(getMobileParallaxTargets(), curr.x, curr.y, tiltWeightRef.current)
      if (settled) {
        tiltRafRef.current = 0
        return
      }
      tiltRafRef.current = requestAnimationFrame(tick)
    }
    tiltRafRef.current = requestAnimationFrame(tick)
  }, [getMobileParallaxTargets])

  const refreshHeroMetrics = useCallback(() => {
    const containerWidth =
      mobileMainRef.current?.clientWidth ||
      mobileScrollRef.current?.clientWidth ||
      window.innerWidth
    const safeTop = readSafeTop()
    const prev = heroMetricsRef.current
    const changed = prev.containerWidth !== containerWidth || prev.safeTop !== safeTop
    heroMetricsRef.current = { containerWidth, safeTop }
    return changed
  }, [])

  const heroCollapseDistance = HERO_COLLAPSE_DISTANCE * effectiveFontScale

  const applyHeroScroll = useCallback(
    (scrollTop: number, force = false) => {
      if (!force && lastHeroScrollTopRef.current === scrollTop) {
        return
      }
      lastHeroScrollTopRef.current = scrollTop
      const progress = clamp01(scrollTop / heroCollapseDistance)
      collapseProgressRef.current = progress

      if (heroMetricsRef.current.containerWidth <= 0) {
        refreshHeroMetrics()
      }
      const { containerWidth, safeTop } = heroMetricsRef.current

      if (heroBgRef.current) {
        const bgOpacity = clamp01(1 - progress / 0.92)
        const bgShift = -Math.min(Math.max(0, scrollTop), heroCollapseDistance) * 0.24
        heroBgRef.current.style.opacity = bgOpacity.toFixed(3)
        heroBgRef.current.style.transform = `translate3d(0, ${bgShift.toFixed(2)}px, 0)`
      }

      if (sheetSolidRef.current) {
        const solidOpacity = clamp01((progress - 0.2) / 0.72)
        sheetSolidRef.current.style.opacity = solidOpacity.toFixed(3)
      }

      if (sheetGlassRef.current) {
        sheetGlassRef.current.classList.toggle(styles.mobileSettingsSheetGlassOff, progress >= 0.72)
      }

      if (dataCardRef.current) {
        dataCardRef.current.classList.toggle(styles.mobileGlassCardSolid, progress >= 0.82)
      }

      if (backButtonRef.current) {
        backButtonRef.current.classList.toggle(styles.mobileBackButtonSolid, progress >= 0.82)
      }

      if (heroIdentityRef.current) {
        const idOpacity = clamp01(1 - progress / 0.42)
        heroIdentityRef.current.style.opacity = idOpacity.toFixed(3)
        heroIdentityRef.current.style.transform = `translate3d(0, ${(-progress * 18).toFixed(2)}px, 0)`
      }

      if (coverEditRef.current) {
        const coverBtnProgress = clamp01(1 - progress / 0.38)
        coverEditRef.current.style.opacity = coverBtnProgress.toFixed(3)
        coverEditRef.current.style.transform = `scale(${(0.7 + 0.3 * coverBtnProgress).toFixed(3)})`
        coverEditRef.current.style.pointerEvents = progress > 0.3 ? 'none' : 'auto'
      }

      if (headerBgRef.current) {
        const barOpacity = clamp01((progress - 0.68) / 0.32)
        headerBgRef.current.style.opacity = barOpacity.toFixed(3)
      }

      const nextInSettings = inMobileSettingsViewRef.current ? progress > 0.62 : progress >= 0.78
      if (inMobileSettingsViewRef.current !== nextInSettings) {
        inMobileSettingsViewRef.current = nextInSettings
        syncMobileSearchBarVisibility()
      }

      if (rootTitleRef.current) {
        const titleProgress = clamp01((progress - 0.62) / 0.38)
        rootTitleRef.current.style.opacity = titleProgress.toFixed(3)
        rootTitleRef.current.style.transform = `translate3d(0, ${((1 - titleProgress) * 8).toFixed(2)}px, 0)`
      }

      if (floatingAvatarRef.current) {
        const startSize =
          (hasAccountLabel ? HERO_AVATAR_START_SIZE : HERO_AVATAR_LARGE_START_SIZE) *
          effectiveFontScale
        const endSize = HERO_AVATAR_END_SIZE * effectiveFontScale
        const startX = containerWidth / 2
        const startY = safeTop + (hasAccountLabel ? 180 : 194) * effectiveFontScale
        const endX = containerWidth - 16 * effectiveFontScale - endSize / 2
        const endY = safeTop + 28 * effectiveFontScale
        // 混合轻微 smoothstep 磁滞曲线：贴近展开态与顶栏槽位时带磁极粘滞，中段轻快穿梭落槽
        const smooth = progress * progress * (3 - 2 * progress)
        const avatarXProgress = progress * 0.52 + smooth * 0.48
        const avatarYProgress = progress * 0.66 + smooth * 0.34
        const avatarScaleProgress = progress * 0.6 + smooth * 0.4
        const cx = startX + (endX - startX) * avatarXProgress
        const cy = startY + (endY - startY) * avatarYProgress
        const endScale = endSize / startSize
        const scale = 1 + (endScale - 1) * avatarScaleProgress
        floatingAvatarRef.current.style.transform = `translate3d(${(cx - startSize / 2).toFixed(2)}px, ${(cy - startSize / 2).toFixed(2)}px, 0) scale(${scale.toFixed(4)})`
      }

      if (editBadgeRef.current) {
        const badgeProgress = clamp01(1 - progress / 0.32)
        editBadgeRef.current.style.opacity = badgeProgress.toFixed(3)
        editBadgeRef.current.style.transform = `scale(${(0.55 + 0.45 * badgeProgress).toFixed(3)})`
        editBadgeRef.current.style.pointerEvents = progress > 0.25 ? 'none' : 'auto'
      }

      const weight = clamp01(1 - progress / 0.55)
      tiltWeightRef.current = weight
      if (isLowPerfTier() || prefersReducedMotion()) {
        if (parallaxDirtyRef.current) {
          parallaxDirtyRef.current = false
          applyHeroParallax(getMobileParallaxTargets(), 0, 0, weight)
        }
      } else {
        parallaxDirtyRef.current = true
        applyHeroParallax(
          getMobileParallaxTargets(),
          tiltCurrentRef.current.x,
          tiltCurrentRef.current.y,
          weight
        )
      }
    },
    [
      effectiveFontScale,
      getMobileParallaxTargets,
      hasAccountLabel,
      heroCollapseDistance,
      refreshHeroMetrics,
      syncMobileSearchBarVisibility,
    ]
  )

  const {
    isSnapAnimatingRef: isHeroSnapAnimatingRef,
    notifyScroll: notifyHeroScroll,
    snapTo: snapHeroTo,
    cancelSnap: cancelHeroSnap,
  } = useHeroMagneticSnap({
    scrollRef: mobileScrollRef,
    enabled: immersiveMobile && open && mobileStack.length === 0 && !hasSearchQuery,
    collapseDistance: heroCollapseDistance,
    onFrame: applyHeroScroll,
    prefersReducedMotion,
  })

  const handleImmersiveScroll = useCallback(
    (scrollTop: number) => {
      wakeMobileHeroEditButtons(true)
      notifyHeroScroll(scrollTop)
      if (isHeroSnapAnimatingRef.current) {
        return
      }
      pendingHeroScrollTopRef.current = scrollTop
      if (heroScrollRafRef.current) {
        return
      }
      heroScrollRafRef.current = requestAnimationFrame(() => {
        heroScrollRafRef.current = 0
        applyHeroScroll(pendingHeroScrollTopRef.current)
      })
    },
    [applyHeroScroll, isHeroSnapAnimatingRef, notifyHeroScroll, wakeMobileHeroEditButtons]
  )

  useEffect(
    () => () => {
      cancelAnimationFrame(heroScrollRafRef.current)
      heroScrollRafRef.current = 0
    },
    []
  )

  useLayoutEffect(() => {
    if (open && (!prevOpenRef.current || storePage !== null)) {
      const page = storePage
      setSection(page ? settingsPageSection(page, isMobile) : storeSection)
      setSearchQuery('')
      setMobileSearchFocused(false)
      setDesktopSearchActiveIndex(0)
      setPendingFocusSettingId(null)
      inMobileSettingsViewRef.current = false
      syncMobileSearchBarVisibility()
      if (page) {
        const path = isMobile ? mobileSettingsPath(page) : []
        setMobileStack(path as MobileSubPage[])
        setRenderedL1((path[0] as MobileRootSubPage | undefined) ?? null)
        setRenderedL2((path[1] as MobileL2SubPage | undefined) ?? null)
        setRenderedL3(path[2] === 'memoryFile' ? 'memoryFile' : null)
        setDesktopSubPage(
          isMobile ? null : ((desktopSettingsPage(page) as DesktopSubPage | null) ?? null)
        )
        useSettingsDialog.setState({ page: null })
      } else {
        setMobileStack([])
        setDesktopSubPage(null)
      }
      cancelHeroSnap()
      if (mobileScrollRef.current) {
        mobileScrollRef.current.scrollTop = 0
      }
      if (mobilePlainScrollRef.current) {
        mobilePlainScrollRef.current.scrollTop = 0
      }
      if (immersiveMobile) {
        refreshHeroMetrics()
        applyHeroScroll(0, true)
      }
    }
    prevOpenRef.current = open
  }, [
    open,
    storeSection,
    storePage,
    isMobile,
    immersiveMobile,
    refreshHeroMetrics,
    applyHeroScroll,
    cancelHeroSnap,
    syncMobileSearchBarVisibility,
  ])

  useLayoutEffect(() => {
    if (!immersiveMobile) {
      lastHeroScrollTopRef.current = -1
      collapseProgressRef.current = 0
      inMobileSettingsViewRef.current = false
      syncMobileSearchBarVisibility()
      headerBgRef.current?.style.removeProperty('opacity')
      backButtonRef.current?.classList.remove(styles.mobileBackButtonSolid)
      if (mobilePlainScrollRef.current) {
        mobilePlainScrollRef.current.scrollTop = 0
      }
      return
    }
    refreshHeroMetrics()
    applyHeroScroll(mobileScrollRef.current?.scrollTop ?? 0, true)
    const onResize = () => {
      if (refreshHeroMetrics()) {
        applyHeroScroll(mobileScrollRef.current?.scrollTop ?? 0, true)
      }
    }
    if (typeof ResizeObserver === 'function' && mobileMainRef.current) {
      const observer = new ResizeObserver(onResize)
      observer.observe(mobileMainRef.current)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [immersiveMobile, refreshHeroMetrics, applyHeroScroll, syncMobileSearchBarVisibility])

  // 设置页滑入/滑出及子页进退栈期间（320ms）同步挂载 data-animating，暂停巨幅实时模糊以保障高刷满帧
  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!isMobile || !dialog) {
      return
    }
    dialog.dataset.animating = 'true'
    if (!open || !visible) {
      return
    }
    const timer = window.setTimeout(() => {
      if (dialogRef.current) {
        delete dialogRef.current.dataset.animating
      }
    }, 320)
    return () => window.clearTimeout(timer)
  }, [isMobile, open, visible, mobileStack.length])

  // 切换分组不丢失导入状态
  const historyImport = useHistoryImport()
  const historyUrlImport = useHistoryUrlImport()
  const historyDelete = useHistoryDelete()
  const snapshot = useSnapshotActions()
  const replacingHistory = useChatStore((state) => state.importingHistory)
  const automaticBackupBusy = useAutoBackup((state) => state.busy)
  const manualHistoryBusy =
    historyImport.busy ||
    historyUrlImport.busy ||
    historyDelete.busy ||
    snapshot.busy ||
    replacingHistory
  const historyBusy = manualHistoryBusy || automaticBackupBusy
  const hasL1 = isMobile && mobileStack.length >= 1
  const hasL2 = isMobile && mobileStack.length >= 2
  const hasL3 = isMobile && mobileStack.length >= 3
  const l1Presence = usePresence(hasL1, 280)
  const l2Presence = usePresence(hasL2, 280)
  const l3Presence = usePresence(hasL3, 280)
  const mobileSearchPresence = usePresence(isMobile && hasSearchQuery && !hasL1, 220)
  mobileSearchKeepVisibleRef.current = !immersiveMobile || mobileSearchFocused || hasSearchInput
  const showMobileSearchBar =
    mobileSearchKeepVisibleRef.current || inMobileSettingsViewRef.current
  useLayoutEffect(() => {
    syncMobileSearchBarVisibility()
  }, [
    immersiveMobile,
    mobileSearchFocused,
    hasSearchInput,
    open,
    isMobile,
    syncMobileSearchBarVisibility,
  ])
  const showMobileCancel = mobileSearchFocused || hasSearchInput
  const glassBackdrop = {
    backdropSourceRef: hasSearchQuery && !hasL1 ? mobileSearchOverlayRef : mobileMainRef,
    backdropScrollRef: hasSearchQuery && !hasL1
      ? mobileSearchScrollRef
      : immersiveMobile ? mobileScrollRef : mobilePlainScrollRef,
    backdropRefreshKey: searchBackdropKey,
  }

  // 页面和搜索结果滑入后，按最终位置重新采样浮动控件下的内容。
  useEffect(() => {
    if (!isMobile || !open || hasL1) {
      return
    }
    const timer = window.setTimeout(() => setSearchBackdropKey((key) => key + 1), 300)
    return () => window.clearTimeout(timer)
  }, [isMobile, open, hasL1, hasSearchQuery, searchDockVisible])

  const apiKeyStatus =
    apiKeyStorageMode === 'loading'
      ? t('apiKeyStorageLoading')
      : apiKeyStorageMode === 'error'
        ? t('apiKeyStorageReadFailed')
        : apiKey
          ? t(apiKeyStorageMode === 'temporary' ? 'apiKeyStatusTemporary' : 'apiKeyStatusSet')
          : t('apiKeyStatusUnset')

  const hasVideoAudio = hasVideoAudioSupport()
  const searchItems = useMemo(
    () =>
      buildSettingsSearchItems({
        t,
        isMobile,
        beta: __BETA__,
        hasVideoAudio,
        apiKeyStatus,
        locale,
        themePreference,
        darkBackgroundIntensity,
        ttsVoice,
        autoReadAloud,
        allowVideoUpload,
        videoAudioEnabled,
        quickCameraShortcut,
        locationEnabled,
        allowAiLocation,
        personalCenterEnabled,
        autoHideProfileEditButtons,
        nickname: account.nickname,
        useNicknameInReply: account.useNicknameInReply,
        chatParallaxEnabled,
        fontScaleFollowSystem,
        fontScale,
        effectiveFontScale,
        liquidGlassEnabled,
        modeHintsEnabled,
        autoCollapseThinking,
        structuredThinking,
        memoryEnabled,
        toolReadLinkEnabled,
        toolCurrentTimeEnabled,
        toolBalanceEnabled,
        toolAppGuideEnabled,
        toolDrawImageEnabled,
        toolImageGenerationEnabled,
        toolWritingLengthEnabled,
        toolRpBypassSearchEnabled,
        toolRpCompressionEnabled,
        toolRenderHtmlEnabled,
      }),
    [
      t,
      isMobile,
      hasVideoAudio,
      apiKeyStatus,
      locale,
      themePreference,
      darkBackgroundIntensity,
      ttsVoice,
      autoReadAloud,
      allowVideoUpload,
      videoAudioEnabled,
      quickCameraShortcut,
      locationEnabled,
      allowAiLocation,
      personalCenterEnabled,
      autoHideProfileEditButtons,
      account.nickname,
      account.useNicknameInReply,
      chatParallaxEnabled,
      fontScaleFollowSystem,
      fontScale,
      effectiveFontScale,
      liquidGlassEnabled,
      modeHintsEnabled,
      autoCollapseThinking,
      structuredThinking,
      memoryEnabled,
      toolReadLinkEnabled,
      toolCurrentTimeEnabled,
      toolBalanceEnabled,
      toolAppGuideEnabled,
      toolDrawImageEnabled,
      toolImageGenerationEnabled,
      toolWritingLengthEnabled,
      toolRpBypassSearchEnabled,
      toolRpCompressionEnabled,
      toolRenderHtmlEnabled,
    ]
  )
  const searchHits = useMemo(
    () => searchSettingsItems(searchItems, searchQuery),
    [searchItems, searchQuery]
  )
  const showDesktopSearchResults = !isMobile && hasSearchQuery

  useEffect(() => {
    setDesktopSearchActiveIndex(0)
  }, [trimmedSearch])

  const resetSearchAncestorScroll = useCallback(() => {
    if (window.scrollY !== 0 || window.scrollX !== 0) {
      window.scrollTo(0, 0)
    }
    const main = mobileMainRef.current
    if (main && main.scrollTop !== 0) {
      main.scrollTop = 0
    }
    const viewport = main?.parentElement
    if (viewport && viewport.scrollTop !== 0) {
      viewport.scrollTop = 0
    }
    const overlay = dialogRef.current?.parentElement
    if (overlay && overlay.scrollTop !== 0) {
      overlay.scrollTop = 0
    }
  }, [])

  // 手指刚触碰搜索框时提前预热合成层（早于系统 IME onPrepare ~50ms），消除冷启动首帧滞后回追
  const prewarmSearchImeLayer = useCallback(() => {
    if (!isMobile || !hasNativeImeMotion()) {
      return
    }
    const bar = mobileSearchBarRef.current
    if (!bar) {
      return
    }
    bar.style.willChange = 'transform'
    if (searchPrewarmTimerRef.current !== null) {
      window.clearTimeout(searchPrewarmTimerRef.current)
    }
    searchPrewarmTimerRef.current = window.setTimeout(() => {
      searchPrewarmTimerRef.current = null
      const ime = getImeMotionState()
      if (!ime.animating && ime.shift <= 0.05) {
        mobileSearchBarRef.current?.style.removeProperty('will-change')
      }
    }, 500)
  }, [isMobile])

  // Android 原生键盘动效：运动期纯 GPU translate3d 120Hz 跟手，落定后无感移交至 bottom 真实布局，彻底杜绝焦点弹跳
  useLayoutEffect(() => {
    const bar = mobileSearchBarRef.current
    if (!isMobile || !open || !hasNativeImeMotion() || !bar) {
      return
    }
    let smoothTimer: number | null = null
    let settledBottom = 0
    let visualShift = 0
    let hadImeOpen = false

    const clearSmooth = () => {
      if (smoothTimer !== null) {
        window.clearTimeout(smoothTimer)
        smoothTimer = null
      }
      bar.style.removeProperty('transition')
    }

    const enterTransformMode = () => {
      if (settledBottom > 0.05) {
        const current = settledBottom
        settledBottom = 0
        bar.style.removeProperty('bottom')
        bar.style.willChange = 'transform'
        bar.style.transform = `translate3d(0, ${(-current).toFixed(2)}px, 0)`
        visualShift = current
      }
    }

    const applyLiveTransform = (shift: number) => {
      clearSmooth()
      enterTransformMode()
      bar.style.willChange = 'transform'
      if (shift > 0.05) {
        bar.style.transform = `translate3d(0, ${(-shift).toFixed(2)}px, 0)`
        visualShift = shift
      } else {
        bar.style.removeProperty('transform')
        visualShift = 0
      }
    }

    const commitSettledBottom = (shift: number) => {
      clearSmooth()
      bar.style.removeProperty('will-change')
      bar.style.removeProperty('transform')
      if (shift > 0.05) {
        bar.style.bottom = `${shift.toFixed(2)}px`
        settledBottom = shift
        visualShift = shift
      } else {
        bar.style.removeProperty('bottom')
        settledBottom = 0
        visualShift = 0
      }
      resetSearchAncestorScroll()
      setSearchBackdropKey((k) => k + 1)
    }

    const settle = (shift: number, smoothSettle: boolean) => {
      const target = shift > 0.05 ? shift : 0
      const delta = Math.abs(target - visualShift)
      if ((smoothSettle || delta > 2) && !prefersReducedMotion()) {
        clearSmooth()
        enterTransformMode()
        bar.style.willChange = 'transform'
        void bar.offsetHeight
        void window.getComputedStyle(bar).transform
        const duration = smoothSettle ? 180 : 120
        bar.style.transition = `transform ${duration}ms cubic-bezier(0.22, 1, 0.36, 1)`
        bar.style.transform =
          target > 0.05 ? `translate3d(0, ${(-target).toFixed(2)}px, 0)` : 'translate3d(0, 0, 0)'
        visualShift = target
        smoothTimer = window.setTimeout(() => {
          smoothTimer = null
          commitSettledBottom(target)
        }, duration + 20)
        return
      }
      commitSettledBottom(target)
    }

    const initial = getImeMotionState()
    if (initial.animating) {
      applyLiveTransform(initial.shift)
    } else {
      commitSettledBottom(initial.shift)
    }
    if (initial.shift > 20 || initial.settled > 20) {
      hadImeOpen = true
    }

    const unsubscribe = subscribeImeMotion((phase, ime) => {
      if (searchPrewarmTimerRef.current !== null) {
        window.clearTimeout(searchPrewarmTimerRef.current)
        searchPrewarmTimerRef.current = null
      }
      if (ime.opening || ime.shift > 20 || ime.settled > 20) {
        hadImeOpen = true
      }
      if (phase === 'prepare') {
        clearSmooth()
        enterTransformMode()
        bar.style.willChange = 'transform'
        resetSearchAncestorScroll()
        return
      }
      if (phase === 'start') {
        if (ime.animating) {
          enterTransformMode()
          bar.style.willChange = 'transform'
        }
        resetSearchAncestorScroll()
        return
      }
      if (phase === 'progress') {
        applyLiveTransform(ime.shift)
        return
      }
      settle(ime.shift, ime.smoothSettle)
      if (
        hadImeOpen &&
        !ime.opening &&
        ime.settled <= 0.5 &&
        !searchQueryRef.current &&
        document.activeElement === searchInputRef.current
      ) {
        hadImeOpen = false
        searchInputRef.current?.blur()
      }
    })

    return () => {
      unsubscribe()
      clearSmooth()
      if (searchPrewarmTimerRef.current !== null) {
        window.clearTimeout(searchPrewarmTimerRef.current)
        searchPrewarmTimerRef.current = null
      }
      bar.style.removeProperty('bottom')
      bar.style.removeProperty('transform')
      bar.style.removeProperty('will-change')
    }
  }, [isMobile, open, resetSearchAncestorScroll])

  // 桌面端设置页内支持 Ctrl+F 或 / 快速聚焦底部设置搜索框；有搜索词时按 Escape 优先退出搜索
  useEffect(() => {
    if (isMobile || !open) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) {
        return
      }
      if (event.key === 'Escape' && searchQueryRef.current.length > 0) {
        const activeModals = document.querySelectorAll('[aria-modal="true"]')
        if (activeModals.length === 1 && activeModals[0] === dialogRef.current) {
          event.preventDefault()
          event.stopPropagation()
          setSearchQuery('')
        }
        return
      }
      const dialog = dialogRef.current
      if (!dialog) {
        return
      }
      const target = event.target instanceof Element ? event.target : null
      if (target && !dialog.contains(target)) {
        return
      }
      const isCtrlF = (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f'
      const isSlash =
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.key === '/' &&
        (!target || !target.closest('input, textarea, select, [contenteditable="true"]'))
      if (!isCtrlF && !isSlash) {
        return
      }
      event.preventDefault()
      searchInputRef.current?.focus({ preventScroll: true })
      searchInputRef.current?.select()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [isMobile, open])

  // 跳转目标设置项后滚动入视口并播放一次柔和高亮闪烁
  useEffect(() => {
    if (!pendingFocusSettingId || !open) {
      return
    }
    const targetId = pendingFocusSettingId
    let highlightTimer = 0
    const frame = requestAnimationFrame(() => {
      const dialog = dialogRef.current
      if (!dialog) {
        setPendingFocusSettingId(null)
        return
      }
      const candidates = Array.from(
        dialog.querySelectorAll<HTMLElement>(`[data-setting-id="${CSS.escape(targetId)}"]`)
      )
      const targetEl = candidates.find((el) => !el.closest('[aria-hidden="true"]')) ?? candidates[0]
      setPendingFocusSettingId(null)
      if (!targetEl) {
        return
      }
      targetEl.scrollIntoView({
        block: 'center',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      })
      if (!prefersReducedMotion()) {
        targetEl.removeAttribute('data-search-highlight')
        void targetEl.offsetWidth
        targetEl.setAttribute('data-search-highlight', 'true')
        highlightTimer = window.setTimeout(() => {
          targetEl.removeAttribute('data-search-highlight')
        }, 1500)
      }
    })
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(highlightTimer)
    }
  }, [pendingFocusSettingId, open, section, desktopSubPage, mobileStack])

  const exitMobileSearch = useCallback(() => {
    searchInputRef.current?.blur()
    dismissKeyboard()
    setSearchQuery('')
    setMobileSearchFocused(false)
  }, [])

  const openMobileSubPage = (page: MobileRootSubPage) => {
    setRenderedL1(page)
    setMobileStack([page])
  }

  const openMobileChatBackground = () => {
    setRenderedL2('chatBackground')
    setMobileStack((prev) =>
      prev[0] === 'appBackground' ? ['appBackground', 'chatBackground'] : prev
    )
  }

  const openMobileMemory = () => {
    if (__BETA__) {
      openMobileSubPage('globalMemory')
      return
    }
    setRenderedL2('globalMemory')
    setMobileStack((prev) => (prev[0] === 'data' ? ['data', 'globalMemory'] : prev))
  }

  const openMobileMemoryFile = () => {
    if (__BETA__) {
      setRenderedL2('memoryFile')
      setMobileStack((prev) => (prev[0] === 'globalMemory' ? ['globalMemory', 'memoryFile'] : prev))
      return
    }
    setRenderedL3('memoryFile')
    setMobileStack((prev) =>
      prev[1] === 'globalMemory' ? ['data', 'globalMemory', 'memoryFile'] : prev
    )
  }

  const backFromMobilePage = () => {
    setMobileStack((prev) => prev.slice(0, -1))
  }

  useEffect(() => {
    if (!memoryEnabled) {
      setMobileStack((prev) => (prev.at(-1) === 'memoryFile' ? prev.slice(0, -1) : prev))
      if (desktopSubPage === 'memoryFile') {
        setDesktopSubPage('globalMemory')
      }
    }
  }, [memoryEnabled, desktopSubPage])

  useEffect(() => {
    if (mobileMainRef.current) {
      mobileMainRef.current.inert = hasL1
    }
  }, [hasL1])

  // 仅在设置主页静止可见且页面过渡结束后订阅陀螺仪，避免开关设置或切换子页期间争抢主线程与 GPU
  useEffect(() => {
    if (
      !immersiveMobile ||
      !open ||
      !visible ||
      hasL1 ||
      l1Presence.mounted ||
      hasSearchQuery ||
      isLowPerfTier() ||
      prefersReducedMotion()
    ) {
      tiltTargetRef.current.x = 0
      tiltTargetRef.current.y = 0
      tiltCurrentRef.current.x = 0
      tiltCurrentRef.current.y = 0
      cancelAnimationFrame(tiltRafRef.current)
      tiltRafRef.current = 0
      if (immersiveMobile && !isLowPerfTier()) {
        const weight = clamp01(1 - collapseProgressRef.current / 0.55)
        tiltWeightRef.current = weight
        applyHeroParallax(getMobileParallaxTargets(), 0, 0, weight)
      }
      return
    }

    let unsubscribe: (() => void) | null = null
    const timer = window.setTimeout(() => {
      unsubscribe = subscribeDeviceTilt((tilt) => {
        tiltTargetRef.current.x = tilt.x
        tiltTargetRef.current.y = tilt.y
        wakeTiltLoop()
      })
    }, 340)

    return () => {
      window.clearTimeout(timer)
      unsubscribe?.()
      cancelAnimationFrame(tiltRafRef.current)
      tiltRafRef.current = 0
    }
  }, [
    immersiveMobile,
    open,
    visible,
    hasL1,
    l1Presence.mounted,
    hasSearchQuery,
    wakeTiltLoop,
    getMobileParallaxTargets,
  ])

  const openMobileSettingStack = (stack: MobileSubPage[], focusId?: string) => {
    setRenderedL1((stack[0] as MobileRootSubPage | undefined) ?? null)
    setRenderedL2((stack[1] as MobileL2SubPage | undefined) ?? null)
    setRenderedL3(stack[2] === 'memoryFile' ? 'memoryFile' : null)
    setMobileStack(stack)
    if (focusId) {
      setPendingFocusSettingId(focusId)
    }
  }

  const handleSelectSearchHit = (id: SettingsSearchItemId) => {
    searchInputRef.current?.blur()
    dismissKeyboard()

    if (isMobile) {
      switch (id) {
        case 'billing':
          openMobileSubPage('billing')
          return
        case 'apiKey':
          openMobileSettingStack(['apiKey'], 'apiKey')
          return
        case 'imageModels':
          openMobileSettingStack(['apiKey', 'imageModels'])
          return
        case 'theme':
          setThemeTrigger((n) => n + 1)
          return
        case 'locale':
          setLocaleTrigger((n) => n + 1)
          return
        case 'accountAvatar':
          avatarPicker.openPickerOrMenu()
          return
        case 'accountCover':
          coverPicker.openPickerOrMenu()
          return
        case 'globalMemory':
          openMobileMemory()
          return
        case 'memoryFile':
          if (!memoryEnabled) {
            openMobileMemory()
          } else {
            openMobileSettingStack(
              __BETA__ ? ['globalMemory', 'memoryFile'] : ['data', 'globalMemory', 'memoryFile']
            )
          }
          return
        case 'historyImport':
        case 'historyImportFromUrl':
        case 'shareImport':
        case 'snapshotImport':
          openMobileSettingStack([__BETA__ ? 'importSessions' : 'data'], id)
          return
        case 'exportAll':
        case 'snapshotExport':
        case 'deleteAllSessions':
          openMobileSettingStack([__BETA__ ? 'exportInfo' : 'data'], id)
          return
        case 'personalCenter':
          openMobileSubPage('personalCenter')
          return
        case 'autoHideProfileEditButtons':
          openMobileSettingStack(['personalCenter'], id)
          return
        case 'nickname':
        case 'nicknameForReply':
          openMobileSettingStack(['nickname'], id)
          return
        case 'appBackground':
          openMobileSubPage('appBackground')
          return
        case 'darkBackgroundIntensity':
          openMobileSettingStack(['appBackground'], id)
          return
        case 'chatBackground':
        case 'chatParallax':
          openMobileSettingStack(['appBackground', 'chatBackground'], id)
          return
        case 'fontScale':
          openMobileSubPage('fontScale')
          return
        case 'fontScaleFollowSystem':
          openMobileSettingStack(['fontScale'], id)
          return
        case 'liveAvatar':
          openMobileSubPage('liveAvatar')
          return
        case 'liquidGlass':
          openMobileSubPage('liquidGlass')
          return
        case 'modeHints':
          openMobileSubPage('modeHints')
          return
        case 'thinkingChain':
          openMobileSubPage('thinkingChain')
          return
        case 'autoCollapseThinking':
        case 'structuredThinking':
          openMobileSettingStack(['thinkingChain'], id)
          return
        case 'systemPrompt':
        case 'fastSystemPrompt':
        case 'expertSystemPrompt':
        case 'rpSystemPrompt':
          openMobileSettingStack(['systemPrompt'], id === 'systemPrompt' ? undefined : id)
          return
        case 'voiceBroadcast':
        case 'autoReadAloud':
        case 'ttsVoice':
          openMobileSettingStack(['voiceBroadcast'], id === 'voiceBroadcast' ? undefined : id)
          return
        case 'videoUpload':
        case 'videoAudio':
        case 'quickCameraShortcut':
          openMobileSettingStack(['videoUpload'], id)
          return
        case 'contextCompression':
          openMobileSubPage('contextCompression')
          return
        case 'chatTools':
          openMobileSubPage('tools')
          return
        case 'toolReadLink':
        case 'toolCurrentTime':
        case 'toolLocation':
        case 'toolBalance':
        case 'toolAppGuide':
        case 'toolDrawImage':
        case 'toolImageGeneration':
        case 'toolWritingLength':
        case 'toolRpBypassSearch':
        case 'toolRpCompression':
        case 'toolRenderHtml':
          openMobileSettingStack(['tools'], id)
          return
        case 'debug':
          openMobileSettingStack(['debug'])
          return
        case 'autoBackup':
          openMobileSettingStack(__BETA__ ? ['autoBackup'] : ['data', 'autoBackup'])
          return
        case 'location':
        case 'locationManual':
        case 'aiLocation':
          openMobileSettingStack(['location'], id === 'location' ? undefined : id)
          return
      }
    }

    setSearchQuery('')
    switch (id) {
      case 'billing':
        setSection('general')
        setDesktopSubPage('billing')
        return
      case 'debug':
        setSection('general')
        setDesktopSubPage('debug')
        return
      case 'autoBackup':
        setSection('data')
        setDesktopSubPage('autoBackup')
        return
      case 'theme':
      case 'locale':
      case 'ttsVoice':
      case 'autoReadAloud':
      case 'locationManual':
      case 'aiLocation':
      case 'fastSystemPrompt':
      case 'expertSystemPrompt':
      case 'rpSystemPrompt':
      case 'videoUpload':
      case 'videoAudio':
        setSection('general')
        setDesktopSubPage(null)
        setPendingFocusSettingId(id)
        return
      case 'voiceBroadcast':
        setSection('general')
        setDesktopSubPage(null)
        setPendingFocusSettingId('ttsVoice')
        return
      case 'location':
        setSection('general')
        setDesktopSubPage(null)
        setPendingFocusSettingId('locationManual')
        return
      case 'systemPrompt':
        setSection('general')
        setDesktopSubPage(null)
        setPendingFocusSettingId('fastSystemPrompt')
        return
      case 'contextCompression':
        setSection('general')
        setDesktopSubPage('contextCompression')
        return
      case 'chatTools':
        setSection('general')
        setDesktopSubPage('tools')
        return
      case 'toolReadLink':
      case 'toolCurrentTime':
      case 'toolLocation':
      case 'toolBalance':
      case 'toolAppGuide':
      case 'toolDrawImage':
      case 'toolImageGeneration':
      case 'toolWritingLength':
      case 'toolRpBypassSearch':
      case 'toolRpCompression':
      case 'toolRenderHtml':
        setSection('general')
        setDesktopSubPage('tools')
        setPendingFocusSettingId(id)
        return
      case 'nickname':
      case 'nicknameForReply':
      case 'historyImport':
      case 'historyImportFromUrl':
      case 'shareImport':
      case 'snapshotImport':
      case 'exportAll':
      case 'snapshotExport':
      case 'deleteAllSessions':
        setSection('data')
        setDesktopSubPage(null)
        setPendingFocusSettingId(id)
        return
      case 'apiKey':
        setSection('data')
        setDesktopSubPage('apiKey')
        setPendingFocusSettingId('apiKey')
        return
      case 'imageModels':
        setSection('data')
        setDesktopSubPage('imageModels')
        return
      case 'accountAvatar':
        setSection('data')
        setDesktopSubPage(null)
        avatarPicker.openPickerOrMenu()
        return
      case 'accountCover':
        setSection('data')
        setDesktopSubPage(null)
        coverPicker.openPickerOrMenu()
        return
      case 'personalCenter':
        setSection('data')
        setDesktopSubPage('personalCenter')
        return
      case 'autoHideProfileEditButtons':
        setSection('data')
        setDesktopSubPage('personalCenter')
        setPendingFocusSettingId(id)
        return
      case 'appBackground':
        setSection('data')
        setDesktopSubPage('appBackground')
        return
      case 'darkBackgroundIntensity':
        setSection('data')
        setDesktopSubPage('appBackground')
        setPendingFocusSettingId(id)
        return
      case 'chatBackground':
      case 'chatParallax':
        setSection('data')
        setDesktopSubPage('chatBackground')
        setPendingFocusSettingId(id)
        return
      case 'fontScale':
        setSection('data')
        setDesktopSubPage('fontScale')
        return
      case 'fontScaleFollowSystem':
        setSection('data')
        setDesktopSubPage('fontScale')
        setPendingFocusSettingId(id)
        return
      case 'liveAvatar':
        setSection('data')
        setDesktopSubPage('liveAvatar')
        return
      case 'liquidGlass':
        setSection('data')
        setDesktopSubPage('liquidGlass')
        return
      case 'modeHints':
        setSection('data')
        setDesktopSubPage('modeHints')
        return
      case 'thinkingChain':
        setSection('data')
        setDesktopSubPage('thinkingChain')
        return
      case 'autoCollapseThinking':
      case 'structuredThinking':
        setSection('data')
        setDesktopSubPage('thinkingChain')
        setPendingFocusSettingId(id)
        return
      case 'globalMemory':
        setSection('data')
        setDesktopSubPage('globalMemory')
        return
      case 'memoryFile':
        setSection('data')
        setDesktopSubPage(memoryEnabled ? 'memoryFile' : 'globalMemory')
        return
      case 'quickCameraShortcut':
        return
    }
  }

  const safeDesktopSearchIndex =
    searchHits.length > 0 ? Math.min(desktopSearchActiveIndex, searchHits.length - 1) : 0

  const handleMainTouchStart = (clientY: number | undefined) => {
    mainTouchStartYRef.current =
      document.activeElement === searchInputRef.current && clientY !== undefined ? clientY : null
  }

  const handleMainTouchMove = (clientY: number | undefined) => {
    const startY = mainTouchStartYRef.current
    if (startY !== null && clientY !== undefined && Math.abs(clientY - startY) > 10) {
      mainTouchStartYRef.current = null
      searchInputRef.current?.blur()
      dismissKeyboard()
    }
  }

  const handleMainTouchEnd = () => {
    mainTouchStartYRef.current = null
  }

  const handleDesktopSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (searchHits.length === 0) {
        return
      }
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setDesktopSearchActiveIndex(
        (prev) => (Math.min(prev, searchHits.length - 1) + delta + searchHits.length) % searchHits.length
      )
      requestAnimationFrame(() => {
        desktopSearchListRef.current
          ?.querySelector<HTMLElement>('[data-search-active="true"]')
          ?.scrollIntoView({ block: 'nearest' })
      })
      return
    }
    if (event.key === 'Enter') {
      if (showDesktopSearchResults && searchHits.length > 0) {
        event.preventDefault()
        const hit = searchHits[safeDesktopSearchIndex]
        if (hit) {
          handleSelectSearchHit(hit.item.id)
        }
      }
      return
    }
    if (event.key === 'Escape' && searchQuery) {
      event.preventDefault()
      event.nativeEvent.stopImmediatePropagation()
      setSearchQuery('')
    }
  }

  const handleFloatingAvatarClick = () => {
    if (collapseProgressRef.current > 0.55) {
      snapHeroTo('expanded')
      return
    }
    avatarPicker.openPickerOrMenu()
  }

  const mobileApiKeyEntry = (
    <MobileActionCard
      embedded
      label={t('apiKeyLabel')}
      right={<span className={styles.mobileNavRight}><IconChevronRightOutline14 /></span>}
      onAction={() => openMobileSubPage('apiKey')}
    />
  )

  const renderApiKeyPage = () =>
    isMobile ? (
      <div className={clsx(styles.content, styles.mobileLocationContent)}>
        <div className={styles.mobileCard}>
          <ApiKeySetting />
          <MobileActionCard
            embedded
            dataSettingId="imageModels"
            label={t('imageGenerationSettings')}
            right={
              <span className={styles.mobileNavRight}>
                <IconChevronRightOutline14 />
              </span>
            }
            onAction={() => openMobileSettingStack(['apiKey', 'imageModels'])}
          />
        </div>
      </div>
    ) : (
      <div className={styles.desktopSubScroll}>
        <ApiKeySetting />
        <SettingCell
          dataSettingId="imageModels"
          label={t('imageGenerationSettings')}
          status={null}
          action={
            <Button
              variant="outlined"
              size="m"
              className={styles.cellButton}
              onClick={() => setDesktopSubPage('imageModels')}
            >
              {t('memoryManage')}
            </Button>
          }
        />
      </div>
    )

  const mobileDebugEntry = (
    <button
      type="button"
      data-setting-id="debug"
      className={styles.mobileNavRow}
      onClick={() => openMobileSubPage('debug')}
    >
      <span className={styles.label}>{t('settingsDebug')}</span>
      <span className={styles.mobileNavRight}>
        <IconChevronRightOutline14 />
      </span>
    </button>
  )

  const renderBetaMobileGroups = (glassDataCard: boolean) => (
    <>
      <div className={styles.mobileGroupTitle}>{t('settingDialogAsideDataOptionLabel')}</div>
      <div
        ref={glassDataCard ? dataCardRef : undefined}
        className={clsx(styles.mobileCard, glassDataCard && styles.mobileGlassCard)}
      >
        {mobileApiKeyEntry}
        <MobileActionCard
          embedded
          label={t('globalMemory')}
          right={
            <span className={styles.mobileNavRight}>
              <IconChevronRightOutline14 />
            </span>
          }
          onAction={openMobileMemory}
        />
        <MobileActionCard
          embedded
          label={t('importChatsEntry')}
          right={
            <span className={styles.mobileNavRight}>
              <IconChevronRightOutline14 />
            </span>
          }
          onAction={() => openMobileSubPage('importSessions')}
        />
        <MobileActionCard
          embedded
          label={t('exportInfoTitle')}
          right={
            <span className={styles.mobileNavRight}>
              <IconChevronRightOutline14 />
            </span>
          }
          onAction={() => openMobileSubPage('exportInfo')}
        />
        <MobileActionCard
          embedded
          dataSettingId="autoBackup"
          label={t('autoBackupTitle')}
          right={<IconChevronRightOutline14 />}
          onAction={() => openMobileSubPage('autoBackup')}
        />
      </div>
      <div className={styles.mobileGroupTitle}>{t('settingsPersonalization')}</div>
      <div className={styles.mobileCard}>
        <button
          type="button"
          className={styles.mobileNavRow}
          onClick={() => openMobileSubPage('personalCenter')}
        >
          <span className={styles.label}>{t('settingsPersonalCenter')}</span>
          <span className={styles.mobileNavRight}>
            <IconChevronRightOutline14 />
          </span>
        </button>
        <button
          type="button"
          className={styles.mobileNavRow}
          onClick={() => openMobileSubPage('nickname')}
        >
          <span className={styles.label}>{t('settingsNickname')}</span>
          <span className={styles.mobileNavRight}>
            <IconChevronRightOutline14 />
          </span>
        </button>
        <button
          type="button"
          className={styles.mobileNavRow}
          onClick={() => openMobileSubPage('appBackground')}
        >
          <span className={styles.label}>{t('settingsAppBackground')}</span>
          <span className={styles.mobileNavRight}>
            <IconChevronRightOutline14 />
          </span>
        </button>
        <button
          type="button"
          className={styles.mobileNavRow}
          onClick={() => openMobileSubPage('fontScale')}
        >
          <span className={styles.label}>{t('settingsFontScale')}</span>
          <span className={styles.mobileNavRight}>
            <span className={styles.mobileNavValue}>{fontScaleSummary}</span>
            <IconChevronRightOutline14 />
          </span>
        </button>
        <button
          type="button"
          className={styles.mobileNavRow}
          onClick={() => openMobileSubPage('liveAvatar')}
        >
          <span className={styles.label}>{t('settingsLiveAvatar')}</span>
          <span className={styles.mobileNavRight}>
            <IconChevronRightOutline14 />
          </span>
        </button>
        <button
          type="button"
          className={styles.mobileNavRow}
          onClick={() => openMobileSubPage('liquidGlass')}
        >
          <span className={styles.label}>{t('settingsLiquidGlass')}</span>
          <span className={styles.mobileNavRight}>
            <IconChevronRightOutline14 />
          </span>
        </button>
        <button
          type="button"
          className={styles.mobileNavRow}
          onClick={() => openMobileSubPage('modeHints')}
        >
          <span className={styles.label}>{t('settingsModeHints')}</span>
          <span className={styles.mobileNavRight}>
            <IconChevronRightOutline14 />
          </span>
        </button>
        <button
          type="button"
          className={styles.mobileNavRow}
          onClick={() => openMobileSubPage('thinkingChain')}
        >
          <span className={styles.label}>{t('settingsThinkingChain')}</span>
          <span className={styles.mobileNavRight}>
            <IconChevronRightOutline14 />
          </span>
        </button>
      </div>
      <div className={styles.mobileGroupTitle}>{t('settingGroupChat')}</div>
      <div className={styles.mobileCard}>
        <MobileSystemPromptNavRow onOpen={() => openMobileSubPage('systemPrompt')} />
        <button
          type="button"
          className={styles.mobileNavRow}
          onClick={() => openMobileSubPage('voiceBroadcast')}
        >
          <span className={styles.label}>{t('settingsVoiceBroadcast')}</span>
          <span className={styles.mobileNavRight}>
            <IconChevronRightOutline14 />
          </span>
        </button>
        <button
          type="button"
          className={styles.mobileNavRow}
          onClick={() => openMobileSubPage('videoUpload')}
        >
          <span className={styles.label}>{t('settingsVideoUpload')}</span>
          <span className={styles.mobileNavRight}>
            <IconChevronRightOutline14 />
          </span>
        </button>
        <button
          type="button"
          className={styles.mobileNavRow}
          onClick={() => openMobileSubPage('contextCompression')}
        >
          <span className={styles.label}>{t('settingsContextCompression')}</span>
          <span className={styles.mobileNavRight}>
            <IconChevronRightOutline14 />
          </span>
        </button>
        <button
          type="button"
          className={styles.mobileNavRow}
          onClick={() => openMobileSubPage('tools')}
        >
          <span className={styles.label}>{t('settingsTools')}</span>
          <span className={styles.mobileNavRight}>
            <IconChevronRightOutline14 />
          </span>
        </button>
      </div>
      <div className={styles.mobileGroupTitle}>{t('settingGroupApp')}</div>
      <div className={styles.mobileCard}>
        <MobileLocaleSetting openTrigger={localeTrigger} />
        <MobileThemeSetting openTrigger={themeTrigger} />
        <MobileLocationNavRow onOpen={() => openMobileSubPage('location')} />
        {mobileBillingEntry}
        {mobileDebugEntry}
      </div>
      {APP_VERSION ? <div className={styles.version}>{`v${APP_VERSION}`}</div> : null}
    </>
  )

  return (
    <>
      <Modal
        dialogRef={dialogRef}
        title={t('settings')}
        headerClassName={isMobile ? styles.mobileModalHeaderHidden : undefined}
        footer={
          !isMobile ? (
            <div className={styles.desktopSearchRow}>
              <LiquidGlassSearchBar
                className={styles.desktopSearchField}
                inputClassName={styles.desktopSearchInput}
                inputRef={searchInputRef}
                height={36}
                active={visible && open}
                value={searchQuery}
                placeholder={t('settingsSearchPlaceholder')}
                ariaLabel={t('settingsSearchPlaceholder')}
                leadingIcon={<IconSearchOutline16 />}
                dropletOpen={hasSearchInput}
                actionLabel={t('cancel')}
                actionIcon={<IconCloseOutline16 />}
                actionPreventFocusLoss
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={handleDesktopSearchKeyDown}
                onActionClick={() => {
                  setSearchQuery('')
                  searchInputRef.current?.focus({ preventScroll: true })
                }}
              />
            </div>
          ) : undefined
        }
        footerClassName={!isMobile ? styles.desktopSearchFooter : undefined}
        closable={!isMobile}
        visible={visible}
        fullscreen={isMobile}
        overlayClassName={clsx(styles.settingsOverlay, visible && styles.settingsOverlayVisible)}
        className={clsx(styles.dialog, visible && styles.dialogVisible)}
        mainClassName={styles.dialogMain}
        onClose={() => {
          if (historyDelete.busy) {
            return
          }
          if (hasL1) {
            backFromMobilePage()
            return
          }
          if (isMobile && hasSearchQuery) {
            exitMobileSearch()
            return
          }
          closeSettings()
        }}
      >
        {isMobile ? (
          <div className={styles.mobilePageViewport}>
            <div
              ref={mobileMainRef}
              onPointerDownCapture={() => wakeMobileHeroEditButtons(false)}
              className={clsx(
                styles.mobileMainPage,
                l1Presence.visible && styles.mobileMainPagePushed
              )}
              aria-hidden={hasL1}
            >
              <div className={styles.mobileMainHeader}>
                <div
                  ref={headerBgRef}
                  aria-hidden="true"
                  className={clsx(
                    styles.mobileHeaderBackdrop,
                    (!immersiveMobile || hasSearchQuery) && styles.mobileHeaderBackdropSolid
                  )}
                />
                <div className={styles.mobileSubHeader}>
                  <LiquidGlassButton
                    ref={backButtonRef}
                    surface="glass"
                    glassVariant={immersiveMobile && !hasSearchQuery ? 'clear' : 'frosted'}
                    active={visible && open && !hasL1}
                    className={clsx(
                      styles.mobileBackButton,
                      immersiveMobile && !hasSearchQuery && styles.mobileBackButtonOverlay,
                      hasSearchQuery && styles.mobileBackButtonForceSolid
                    )}
                    fallbackClassName={styles.mobileBackFallback}
                    aria-label={t(hasSearchQuery ? 'back' : 'close')}
                    {...glassBackdrop}
                    icon={<IconChevronRightOutline14 />}
                    onClick={() => {
                      if (hasSearchQuery) {
                        exitMobileSearch()
                      } else if (!historyDelete.busy) {
                        closeSettings()
                      }
                    }}
                  />
                  <span className={styles.mobileHeaderTitle}>
                    {immersiveMobile ? (
                      <span
                        ref={rootTitleRef}
                        className={clsx(
                          styles.mobileRootTitleInner,
                          hasSearchQuery && styles.mobileRootTitleForceVisible
                        )}
                      >
                        {t('settings')}
                      </span>
                    ) : (
                      t('settings')
                    )}
                  </span>
                </div>
              </div>
              {immersiveMobile ? (
                <div
                  className={clsx(
                    styles.floatingAvatarLayer,
                    hasSearchQuery && styles.floatingAvatarLayerHidden
                  )}
                  aria-hidden={hasSearchQuery || undefined}
                >
                  <div
                    ref={floatingAvatarRef}
                    className={clsx(
                      styles.floatingAvatarAnchor,
                      !hasAccountLabel && styles.floatingAvatarAnchorLarge
                    )}
                  >
                    <div
                      ref={avatarShadowRef}
                      className={styles.heroAvatarShadow}
                      aria-hidden="true"
                    />
                    <div ref={avatar3dRef} className={styles.heroAvatar3d}>
                      <button
                        type="button"
                        className={styles.floatingAvatarHit}
                        aria-label={t('accountChangeAvatar')}
                        onClick={handleFloatingAvatarClick}
                      >
                        <AccountAvatar
                          src={account.avatarDataUrl}
                          className={styles.heroAvatarCircle}
                          iconClassName={styles.heroAvatarDefaultIcon}
                        />
                        <span
                          ref={avatarSheenRef}
                          className={styles.heroAvatarSheen}
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                    <button
                      ref={editBadgeRef}
                      type="button"
                      tabIndex={mobileHeroEditButtonsHidden ? -1 : undefined}
                      aria-hidden={mobileHeroEditButtonsHidden || undefined}
                      className={clsx(
                        styles.heroAvatarEditButton,
                        account.coverDataUrl && styles.heroEditOnCover,
                        mobileHeroEditButtonsHidden && styles.heroEditButtonAutoHidden
                      )}
                      aria-label={t('accountChangeAvatar')}
                      onClick={(event) => {
                        event.stopPropagation()
                        avatarPicker.openPickerOrMenu()
                      }}
                    >
                      <span className={styles.heroEditAutoHideLayer}>
                        <span ref={avatarEditParallaxRef} className={styles.heroParallaxLayer}>
                          <IconEditOutline16 />
                        </span>
                      </span>
                    </button>
                  </div>
                </div>
              ) : null}
              {immersiveMobile ? (
                <>
                  <div ref={heroBgRef} className={styles.mobileHeroBackdrop} aria-hidden="true">
                    <div ref={heroBgParallaxRef} className={styles.mobileHeroBackdropParallax}>
                      {account.coverDataUrl ? (
                        <>
                          <img
                            src={account.coverDataUrl}
                            alt=""
                            draggable={false}
                            className={styles.mobileHeroCoverImage}
                          />
                          <div className={styles.mobileHeroCoverScrim} />
                        </>
                      ) : null}
                    </div>
                    <div className={styles.mobileHeroBackdropFade} />
                  </div>
                  <div
                    ref={mobileScrollRef}
                    aria-hidden={(hasSearchQuery && !hasL1) || undefined}
                    className={styles.mobileImmersiveScroll}
                    onScroll={(event) => handleImmersiveScroll(event.currentTarget.scrollTop)}
                    onTouchStart={(event) => handleMainTouchStart(event.touches[0]?.clientY)}
                    onTouchMove={(event) => handleMainTouchMove(event.touches[0]?.clientY)}
                    onTouchEnd={handleMainTouchEnd}
                  >
                    <div className={styles.mobileHeroSpacer}>
                      {hasAccountLabel ? (
                        <div ref={heroIdentityRef} className={styles.mobileHeroIdentity}>
                          <span
                            ref={identityParallaxRef}
                            className={clsx(
                              styles.mobileHeroAccountLabel,
                              account.coverDataUrl && styles.heroLabelOnCover
                            )}
                          >
                            {accountLabel}
                          </span>
                        </div>
                      ) : null}
                      <button
                        ref={coverEditRef}
                        type="button"
                        tabIndex={mobileHeroEditButtonsHidden ? -1 : undefined}
                        aria-hidden={mobileHeroEditButtonsHidden || undefined}
                        className={clsx(
                          styles.heroCoverEditButton,
                          account.coverDataUrl && styles.heroEditOnCover,
                          mobileHeroEditButtonsHidden && styles.heroEditButtonAutoHidden
                        )}
                        aria-label={t('accountChangeCover')}
                        onClick={coverPicker.openPickerOrMenu}
                      >
                        <span className={styles.heroEditAutoHideLayer}>
                          <span ref={coverEditParallaxRef} className={styles.heroParallaxLayer}>
                            <IconEditOutline16 />
                          </span>
                        </span>
                      </button>
                    </div>
                    <div className={styles.mobileSettingsSheet}>
                      <div
                        ref={sheetGlassRef}
                        className={styles.mobileSettingsSheetGlass}
                        aria-hidden="true"
                      />
                      <div className={styles.mobileSettingsSheetLower} aria-hidden="true" />
                      <div
                        ref={sheetSolidRef}
                        className={styles.mobileSettingsSheetSolid}
                        aria-hidden="true"
                      />
                      <div className={styles.mobileSettingsSheetContent}>
                        {renderBetaMobileGroups(true)}
                      </div>
                    </div>
                  </div>
                </>
              ) : betaMobile ? (
                <div
                  ref={mobilePlainScrollRef}
                  aria-hidden={(hasSearchQuery && !hasL1) || undefined}
                  className={clsx(styles.content, styles.mobilePlainScroll)}
                  onTouchStart={(event) => handleMainTouchStart(event.touches[0]?.clientY)}
                  onTouchMove={(event) => handleMainTouchMove(event.touches[0]?.clientY)}
                  onTouchEnd={handleMainTouchEnd}
                >
                  {renderBetaMobileGroups(false)}
                </div>
              ) : (
                <div
                  ref={mobilePlainScrollRef}
                  aria-hidden={(hasSearchQuery && !hasL1) || undefined}
                  className={clsx(styles.content, styles.mobilePlainScroll)}
                  onTouchStart={(event) => handleMainTouchStart(event.touches[0]?.clientY)}
                  onTouchMove={(event) => handleMainTouchMove(event.touches[0]?.clientY)}
                  onTouchEnd={handleMainTouchEnd}
                >
                  <div className={styles.mobileGroupTitle}>
                    {t('settingDialogAsideDataOptionLabel')}
                  </div>
                  <div className={styles.mobileCard}>
                    {mobileApiKeyEntry}
                    <button
                      type="button"
                      className={styles.mobileNavRow}
                      onClick={() => openMobileSubPage('data')}
                    >
                      <span className={styles.label}>{t('settingDialogAsideDataOptionLabel')}</span>
                      <span className={styles.mobileNavRight}>
                        <IconChevronRightOutline14 />
                      </span>
                    </button>
                  </div>
                  <div className={styles.mobileGroupTitle}>{t('settingGroupApp')}</div>
                  <div className={styles.mobileCard}>
                    <MobileLocaleSetting openTrigger={localeTrigger} />
                    <MobileThemeSetting openTrigger={themeTrigger} />
                    <MobileLocationNavRow onOpen={() => openMobileSubPage('location')} />
                    {mobileBillingEntry}
                    {mobileDebugEntry}
                  </div>
                  <div className={styles.mobileGroupTitle}>{t('settingGroupChat')}</div>
                  <div className={styles.mobileCard}>
                    <MobileSystemPromptNavRow onOpen={() => openMobileSubPage('systemPrompt')} />
                    <button
                      type="button"
                      className={styles.mobileNavRow}
                      onClick={() => openMobileSubPage('voiceBroadcast')}
                    >
                      <span className={styles.label}>{t('settingsVoiceBroadcast')}</span>
                      <span className={styles.mobileNavRight}>
                        <IconChevronRightOutline14 />
                      </span>
                    </button>
                    <button
                      type="button"
                      className={styles.mobileNavRow}
                      onClick={() => openMobileSubPage('videoUpload')}
                    >
                      <span className={styles.label}>{t('settingsVideoUpload')}</span>
                      <span className={styles.mobileNavRight}>
                        <IconChevronRightOutline14 />
                      </span>
                    </button>
                    <button
                      type="button"
                      className={styles.mobileNavRow}
                      onClick={() => openMobileSubPage('contextCompression')}
                    >
                      <span className={styles.label}>{t('settingsContextCompression')}</span>
                      <span className={styles.mobileNavRight}>
                        <IconChevronRightOutline14 />
                      </span>
                    </button>
                    <button
                      type="button"
                      className={styles.mobileNavRow}
                      onClick={() => openMobileSubPage('tools')}
                    >
                      <span className={styles.label}>{t('settingsTools')}</span>
                      <span className={styles.mobileNavRight}>
                        <IconChevronRightOutline14 />
                      </span>
                    </button>
                  </div>
                  {APP_VERSION ? <div className={styles.version}>{`v${APP_VERSION}`}</div> : null}
                </div>
              )}
              {mobileSearchPresence.mounted ? (
                <div
                  ref={mobileSearchOverlayRef}
                  className={clsx(
                    styles.mobileSearchOverlay,
                    mobileSearchPresence.visible && styles.mobileSearchOverlayVisible
                  )}
                >
                  <div
                    ref={mobileSearchScrollRef}
                    className={styles.mobileSearchScroll}
                    onTouchStart={(event) => {
                      mobileSearchTouchStartYRef.current = event.touches[0]?.clientY ?? null
                    }}
                    onTouchMove={(event) => {
                      const startY = mobileSearchTouchStartYRef.current
                      const currentY = event.touches[0]?.clientY
                      if (
                        startY !== null &&
                        currentY !== undefined &&
                        Math.abs(currentY - startY) > 10
                      ) {
                        mobileSearchTouchStartYRef.current = null
                        searchInputRef.current?.blur()
                        dismissKeyboard()
                      }
                    }}
                    onTouchEnd={() => {
                      mobileSearchTouchStartYRef.current = null
                    }}
                  >
                    {searchHits.length === 0 ? (
                      <div className={styles.mobileSearchPrompt}>
                        <div>{t('settingsSearchNoResult')}</div>
                        <div className={styles.desktopSearchEmptyHint}>
                          {t('settingsSearchNoResultHint')}
                        </div>
                      </div>
                    ) : (
                      <div className={styles.mobileSearchCard}>
                        {searchHits.map((hit) => (
                          <button
                            key={hit.item.id}
                            type="button"
                            className={clsx(
                              styles.mobileSearchRow,
                              hit.item.danger && styles.mobileSearchRowDanger
                            )}
                            onClick={() => handleSelectSearchHit(hit.item.id)}
                          >
                            <span className={styles.mobileSearchRowBody}>
                              <span className={styles.mobileSearchRowTitle}>
                                <SearchHighlightText segments={hit.titleSegments} />
                              </span>
                              {hit.item.path ? (
                                <span className={styles.mobileSearchRowPath}>
                                  <SearchHighlightText segments={hit.pathSegments} />
                                </span>
                              ) : null}
                            </span>
                            <span className={styles.mobileNavRight}>
                              {hit.item.valueText ? (
                                <span className={styles.mobileNavValue}>
                                  {hit.item.valueText}
                                </span>
                              ) : null}
                              <IconChevronRightOutline14 />
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
              <div ref={mobileSearchBarRef} className={styles.mobileSearchDock}>
                <div
                  ref={mobileSearchDockInnerRef}
                  aria-hidden={!showMobileSearchBar || undefined}
                  className={clsx(
                    styles.mobileSearchDockInner,
                    showMobileSearchBar && styles.mobileSearchDockInnerVisible
                  )}
                >
                  <LiquidGlassSearchBar
                    className={styles.mobileSearchField}
                    inputClassName={styles.mobileSearchInput}
                    inputRef={searchInputRef}
                    height={48}
                    active={visible && open && !hasL1 && searchDockVisible}
                    value={searchQuery}
                    placeholder={t('settingsSearchPlaceholder')}
                    ariaLabel={t('settingsSearchPlaceholder')}
                    enterKeyHint="search"
                    tabIndex={showMobileSearchBar ? 0 : -1}
                    leadingIcon={<IconSearchOutline16 />}
                    dropletOpen={showMobileCancel}
                    actionLabel={t('cancel')}
                    actionIcon={<IconCloseOutline16 />}
                    actionPreventFocusLoss
                    {...glassBackdrop}
                    onTouchStart={prewarmSearchImeLayer}
                    onPointerDown={prewarmSearchImeLayer}
                    onFocus={() => {
                      prewarmSearchImeLayer()
                      setMobileSearchFocused(true)
                      requestAnimationFrame(resetSearchAncestorScroll)
                    }}
                    onBlur={() => setMobileSearchFocused(false)}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) {
                        return
                      }
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        searchInputRef.current?.blur()
                        dismissKeyboard()
                      } else if (event.key === 'Escape' && showMobileCancel) {
                        event.preventDefault()
                        event.nativeEvent.stopImmediatePropagation()
                        exitMobileSearch()
                      }
                    }}
                    onActionClick={exitMobileSearch}
                  />
                </div>
              </div>
            </div>
            {l1Presence.mounted && renderedL1 ? (
              <MobileSubLayer
                title={t(MOBILE_SUB_TITLE_KEY[renderedL1])}
                visible={l1Presence.visible}
                pushed={l2Presence.visible}
                level={1}
                onBack={backFromMobilePage}
              >
                {renderedL1 === 'data' ? (
                  <div className={clsx(styles.content, styles.mobileDataContent)}>
                    <ImportHistory historyImport={historyImport} disabled={historyBusy} />
                    <ImportHistoryFromUrl urlImport={historyUrlImport} disabled={historyBusy} />
                    <ImportHistoryFromUrl urlImport={historyUrlImport} disabled={historyBusy} share />
                    <SnapshotAction kind="import" snapshot={snapshot} disabled={historyBusy} />
                    <ExportHistory disabled={historyBusy} />
                    <SnapshotAction kind="export" snapshot={snapshot} disabled={historyBusy} />
                    <SnapshotAction kind="export32" snapshot={snapshot} disabled={historyBusy} />
                    <MobileActionCard
                      dataSettingId="autoBackup"
                      label={t('autoBackupTitle')}
                      right={<IconChevronRightOutline14 />}
                      onAction={() => {
                        setRenderedL2('autoBackup')
                        setMobileStack(['data', 'autoBackup'])
                      }}
                    />
                    {__BETA__ ? (
                      <MobileActionCard
                        label={t('globalMemory')}
                        right={
                          <span className={styles.mobileNavRight}>
                            <IconChevronRightOutline14 />
                          </span>
                        }
                        onAction={openMobileMemory}
                      />
                    ) : null}
                    <MobileActionCard
                      danger
                      dataSettingId="deleteAllSessions"
                      label={t('deleteAllSessions')}
                      disabled={historyBusy}
                      onAction={historyDelete.open}
                    />
                  </div>
                ) : renderedL1 === 'apiKey' ? (
                  renderApiKeyPage()
                ) : renderedL1 === 'debug' ? (
                  <DebugSettingsPage />
                ) : renderedL1 === 'billing' ? (
                  <div className={styles.content}>
                    <BillingPage />
                  </div>
                ) : renderedL1 === 'autoBackup' ? (
                  <AutoBackupSettingsPage disabled={manualHistoryBusy} />
                ) : renderedL1 === 'personalCenter' ? (
                  <PersonalCenterPage />
                ) : renderedL1 === 'nickname' ? (
                  <MobileNicknamePage />
                ) : renderedL1 === 'appBackground' ? (
                  <AppBackgroundPage onOpenChatBackground={openMobileChatBackground} />
                ) : renderedL1 === 'fontScale' ? (
                  <FontScalePage />
                ) : renderedL1 === 'liveAvatar' ? (
                  <LiveAvatarPage />
                ) : renderedL1 === 'liquidGlass' ? (
                  <AppearanceSwitchPage page="liquidGlass" />
                ) : renderedL1 === 'modeHints' ? (
                  <AppearanceSwitchPage page="modeHints" />
                ) : renderedL1 === 'thinkingChain' ? (
                  <ThinkingChainPage />
                ) : renderedL1 === 'importSessions' ? (
                  <div className={clsx(styles.content, styles.mobileDataContent)}>
                    <ImportHistory historyImport={historyImport} disabled={historyBusy} />
                    <ImportHistoryFromUrl urlImport={historyUrlImport} disabled={historyBusy} />
                    <ImportHistoryFromUrl urlImport={historyUrlImport} disabled={historyBusy} share />
                    <SnapshotAction kind="import" snapshot={snapshot} disabled={historyBusy} />
                  </div>
                ) : renderedL1 === 'exportInfo' ? (
                  <div className={clsx(styles.content, styles.mobileDataContent)}>
                    <ExportHistory disabled={historyBusy} />
                    <SnapshotAction kind="export" snapshot={snapshot} disabled={historyBusy} />
                    <SnapshotAction kind="export32" snapshot={snapshot} disabled={historyBusy} />
                    <MobileActionCard
                      danger
                      dataSettingId="deleteAllSessions"
                      label={t('deleteAllSessions')}
                      disabled={historyBusy}
                      onAction={historyDelete.open}
                    />
                  </div>
                ) : renderedL1 === 'voiceBroadcast' ? (
                  <div className={clsx(styles.content, styles.mobileLocationContent)}>
                    <div className={styles.mobileCard}>
                      <MobileAutoReadAloudSetting />
                      <MobileTtsVoiceSetting />
                    </div>
                  </div>
                ) : renderedL1 === 'videoUpload' ? (
                  <div className={clsx(styles.content, styles.mobileLocationContent)}>
                    <div className={styles.mobileCard}>
                      <VideoSettings />
                      <QuickCameraShortcutSetting />
                    </div>
                  </div>
                ) : renderedL1 === 'contextCompression' ? (
                  <ContextCompressionPage />
                ) : renderedL1 === 'tools' ? (
                  <ChatToolsPage />
                ) : renderedL1 === 'globalMemory' ? (
                  <GlobalMemoryPage disabled={historyBusy} onOpenFile={openMobileMemoryFile} />
                ) : renderedL1 === 'location' ? (
                  <MobileLocationPage />
                ) : (
                  <MobileSystemPromptPage />
                )}
              </MobileSubLayer>
            ) : null}
            {l2Presence.mounted && renderedL2 ? (
              <MobileSubLayer
                title={t(MOBILE_SUB_TITLE_KEY[renderedL2])}
                visible={l2Presence.visible}
                pushed={l3Presence.visible}
                level={2}
                onBack={backFromMobilePage}
              >
                {renderedL2 === 'memoryFile' ? (
                  <MemoryFilePage disabled={historyBusy} />
                ) : renderedL2 === 'chatBackground' ? (
                  <ChatBackgroundPage />
                ) : renderedL2 === 'imageModels' ? (
                  <ImageModelsPage />
                ) : renderedL2 === 'autoBackup' ? (
                  <AutoBackupSettingsPage disabled={manualHistoryBusy} />
                ) : (
                  <GlobalMemoryPage disabled={historyBusy} onOpenFile={openMobileMemoryFile} />
                )}
              </MobileSubLayer>
            ) : null}
            {l3Presence.mounted && renderedL3 ? (
              <MobileSubLayer
                title={t(MOBILE_SUB_TITLE_KEY[renderedL3])}
                visible={l3Presence.visible}
                pushed={false}
                level={3}
                onBack={backFromMobilePage}
              >
                <MemoryFilePage disabled={historyBusy} />
              </MobileSubLayer>
            ) : null}
          </div>
        ) : (
          <>
            <div role="tablist" className={styles.navigation}>
              {sections.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={!showDesktopSearchResults && section === item.value}
                  className={clsx(
                    styles.navItem,
                    !showDesktopSearchResults &&
                      section === item.value &&
                      styles.navItemActive
                  )}
                  onClick={() => {
                    setSearchQuery('')
                    setSection(item.value)
                    setDesktopSubPage(null)
                  }}
                >
                  {item.icon}
                  {t(item.label)}
                </button>
              ))}
              {APP_VERSION ? <div className={styles.version}>{`v${APP_VERSION}`}</div> : null}
            </div>
            {showDesktopSearchResults ? (
              <div role="tabpanel" className={styles.desktopSearchResults}>
                {searchHits.length === 0 ? (
                  <div className={styles.desktopSearchEmpty}>
                    <div>{t('settingsSearchNoResult')}</div>
                    <div className={styles.desktopSearchEmptyHint}>
                      {t('settingsSearchNoResultHint')}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className={styles.desktopSearchHeader}>
                      <span>{t('settingsSearchPlaceholder')}</span>
                      <span>{searchHits.length}</span>
                    </div>
                    <div ref={desktopSearchListRef} className={styles.desktopSearchList}>
                      {searchHits.map((hit, index) => {
                        const active = index === safeDesktopSearchIndex
                        return (
                          <button
                            key={hit.item.id}
                            type="button"
                            data-search-active={active ? 'true' : undefined}
                            className={clsx(
                              styles.desktopSearchItem,
                              active && styles.desktopSearchItemActive,
                              hit.item.danger && styles.desktopSearchItemDanger
                            )}
                            onMouseEnter={() => setDesktopSearchActiveIndex(index)}
                            onClick={() => handleSelectSearchHit(hit.item.id)}
                          >
                            <span className={styles.desktopSearchItemMain}>
                              <span className={styles.desktopSearchItemTitle}>
                                <SearchHighlightText segments={hit.titleSegments} />
                              </span>
                              {hit.item.path ? (
                                <span className={styles.desktopSearchItemPath}>
                                  <SearchHighlightText segments={hit.pathSegments} />
                                </span>
                              ) : null}
                            </span>
                            <span className={styles.desktopSearchItemRight}>
                              {hit.item.valueText ? (
                                <span className={styles.desktopSearchValue}>
                                  {hit.item.valueText}
                                </span>
                              ) : null}
                              <IconChevronRightOutline14 />
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </>
                )}
              </div>
            ) : desktopSubPage ? (
              <div role="tabpanel" className={styles.desktopSubPanel}>
                <div className={styles.desktopSubHeader}>
                  <IconButton
                    size="xs"
                    tone="primary"
                    className={styles.desktopBackButton}
                    aria-label={t('back')}
                    icon={<IconChevronRightOutline14 />}
                    onClick={() =>
                      setDesktopSubPage(
                        desktopSubPage === 'memoryFile'
                          ? 'globalMemory'
                          : desktopSubPage === 'chatBackground'
                            ? 'appBackground'
                            : desktopSubPage === 'imageModels'
                              ? 'apiKey'
                              : null
                      )
                    }
                  />
                  <span className={styles.desktopSubTitle}>
                    {t(MOBILE_SUB_TITLE_KEY[desktopSubPage])}
                  </span>
                </div>
                {desktopSubPage === 'globalMemory' ? (
                  <GlobalMemoryPage
                    disabled={historyBusy}
                    onOpenFile={() => setDesktopSubPage('memoryFile')}
                  />
                ) : desktopSubPage === 'memoryFile' ? (
                  <MemoryFilePage disabled={historyBusy} />
                ) : desktopSubPage === 'personalCenter' ? (
                  <PersonalCenterPage />
                ) : desktopSubPage === 'appBackground' ? (
                  <AppBackgroundPage
                    onOpenChatBackground={() => setDesktopSubPage('chatBackground')}
                  />
                ) : desktopSubPage === 'fontScale' ? (
                  <FontScalePage />
                ) : desktopSubPage === 'liveAvatar' ? (
                  <LiveAvatarPage />
                ) : desktopSubPage === 'liquidGlass' ? (
                  <AppearanceSwitchPage page="liquidGlass" />
                ) : desktopSubPage === 'modeHints' ? (
                  <AppearanceSwitchPage page="modeHints" />
                ) : desktopSubPage === 'thinkingChain' ? (
                  <ThinkingChainPage />
                ) : desktopSubPage === 'contextCompression' ? (
                  <ContextCompressionPage />
                ) : desktopSubPage === 'tools' ? (
                  <ChatToolsPage />
                ) : desktopSubPage === 'apiKey' ? (
                  renderApiKeyPage()
                ) : desktopSubPage === 'debug' ? (
                  <DebugSettingsPage />
                ) : desktopSubPage === 'billing' ? (
                  <div className={styles.desktopSubScroll}>
                    <BillingPage />
                  </div>
                ) : desktopSubPage === 'autoBackup' ? (
                  <AutoBackupSettingsPage disabled={manualHistoryBusy} />
                ) : desktopSubPage === 'imageModels' ? (
                  <ImageModelsPage />
                ) : (
                  <ChatBackgroundPage />
                )}
              </div>
            ) : (
              <div role="tabpanel" className={styles.content}>
                {section === 'general' ? (
                  <>
                    <ThemeSetting />
                    <LocaleSetting />
                    <TtsVoiceSetting />
                    <AutoReadAloudSetting />
                    <LocationSetting />
                    <AiLocationSetting />
                    <SystemPromptSetting />
                    <VideoSettings />
                    <SettingCell
                      dataSettingId="billing"
                      label={t('billTitle')}
                      status={null}
                      action={
                        <Button
                          variant="outlined"
                          size="m"
                          className={styles.cellButton}
                          onClick={() => setDesktopSubPage('billing')}
                        >
                          {t('billShow')}
                        </Button>
                      }
                    />
                    <SettingCell
                      dataSettingId="debug"
                      label={t('settingsDebug')}
                      status={null}
                      action={
                        <Button
                          variant="outlined"
                          size="m"
                          className={styles.cellButton}
                          onClick={() => setDesktopSubPage('debug')}
                        >
                          {t('memoryManage')}
                        </Button>
                      }
                    />
                    <SettingCell
                      dataSettingId="contextCompression"
                      label={t('settingsContextCompression')}
                      description={t('settingsContextCompressionDesc')}
                      infoAsModal
                      status={null}
                      action={
                        <Button
                          variant="outlined"
                          size="m"
                          className={styles.cellButton}
                          onClick={() => setDesktopSubPage('contextCompression')}
                        >
                          {t('memoryManage')}
                        </Button>
                      }
                    />
                    <SettingCell
                      dataSettingId="chatTools"
                      label={t('settingsTools')}
                      description={t('settingsToolsDesc')}
                      infoAsModal
                      status={null}
                      action={
                        <Button
                          variant="outlined"
                          size="m"
                          className={styles.cellButton}
                          onClick={() => setDesktopSubPage('tools')}
                        >
                          {t('memoryManage')}
                        </Button>
                      }
                    />
                  </>
                ) : (
                  <>
                    {__BETA__ ? (
                      <>
                        {personalCenterEnabled ? (
                          <DesktopAccountHero
                            avatarDataUrl={account.avatarDataUrl}
                            coverDataUrl={account.coverDataUrl}
                            accountLabel={accountLabel}
                            avatarAriaLabel={t('accountChangeAvatar')}
                            coverAriaLabel={t('accountChangeCover')}
                            autoHideEditButtons={autoHideProfileEditButtons}
                            pickerActive={
                              avatarPicker.menuOpen ||
                              coverPicker.menuOpen ||
                              avatarPicker.busy ||
                              coverPicker.busy
                            }
                            onEditAvatar={avatarPicker.openPickerOrMenu}
                            onEditCover={coverPicker.openPickerOrMenu}
                          />
                        ) : null}
                        <SettingCell
                          dataSettingId="personalCenter"
                          label={t('settingsPersonalCenter')}
                          status={null}
                          action={
                            <Button
                              variant="outlined"
                              size="m"
                              className={styles.cellButton}
                              onClick={() => setDesktopSubPage('personalCenter')}
                            >
                              {t('memoryManage')}
                            </Button>
                          }
                        />
                        <NicknameSetting />
                        <NicknameForReplySetting />
                        <SettingCell
                          dataSettingId="appBackground"
                          label={t('settingsAppBackground')}
                          status={null}
                          action={
                            <Button
                              variant="outlined"
                              size="m"
                              className={styles.cellButton}
                              onClick={() => setDesktopSubPage('appBackground')}
                            >
                              {t('memoryManage')}
                            </Button>
                          }
                        />
                        <SettingCell
                          dataSettingId="fontScale"
                          label={t('settingsFontScale')}
                          description={fontScaleSummary}
                          status={null}
                          action={
                            <Button
                              variant="outlined"
                              size="m"
                              className={styles.cellButton}
                              onClick={() => setDesktopSubPage('fontScale')}
                            >
                              {t('memoryManage')}
                            </Button>
                          }
                        />
                        <SettingCell
                          dataSettingId="liveAvatar"
                          label={t('settingsLiveAvatar')}
                          status={null}
                          action={
                            <Button
                              variant="outlined"
                              size="m"
                              className={styles.cellButton}
                              onClick={() => setDesktopSubPage('liveAvatar')}
                            >
                              {t('memoryManage')}
                            </Button>
                          }
                        />
                        <SettingCell
                          dataSettingId="liquidGlass"
                          label={t('settingsLiquidGlass')}
                          status={null}
                          action={
                            <Button
                              variant="outlined"
                              size="m"
                              className={styles.cellButton}
                              onClick={() => setDesktopSubPage('liquidGlass')}
                            >
                              {t('memoryManage')}
                            </Button>
                          }
                        />
                        <SettingCell
                          dataSettingId="modeHints"
                          label={t('settingsModeHints')}
                          status={null}
                          action={
                            <Button
                              variant="outlined"
                              size="m"
                              className={styles.cellButton}
                              onClick={() => setDesktopSubPage('modeHints')}
                            >
                              {t('memoryManage')}
                            </Button>
                          }
                        />
                        <SettingCell
                          dataSettingId="thinkingChain"
                          label={t('settingsThinkingChain')}
                          status={null}
                          action={
                            <Button
                              variant="outlined"
                              size="m"
                              className={styles.cellButton}
                              onClick={() => setDesktopSubPage('thinkingChain')}
                            >
                              {t('memoryManage')}
                            </Button>
                          }
                        />
                      </>
                    ) : null}
                    <SettingCell
                      label={t('apiKeyLabel')}
                      status={null}
                      action={
                        <Button
                          variant="outlined"
                          size="m"
                          className={styles.cellButton}
                          onClick={() => setDesktopSubPage('apiKey')}
                        >
                          {t('memoryManage')}
                        </Button>
                      }
                    />
                    <ImportHistory historyImport={historyImport} disabled={historyBusy} />
                    <ImportHistoryFromUrl urlImport={historyUrlImport} disabled={historyBusy} />
                    <ImportHistoryFromUrl urlImport={historyUrlImport} disabled={historyBusy} share />
                    <SnapshotAction kind="import" snapshot={snapshot} disabled={historyBusy} />
                    <ExportHistory disabled={historyBusy} />
                    <SnapshotAction kind="export" snapshot={snapshot} disabled={historyBusy} />
                    <SnapshotAction kind="export32" snapshot={snapshot} disabled={historyBusy} />
                    <SettingCell
                      dataSettingId="autoBackup"
                      label={t('autoBackupTitle')}
                      status={null}
                      action={
                        <Button
                          variant="outlined"
                          size="m"
                          className={styles.cellButton}
                          onClick={() => setDesktopSubPage('autoBackup')}
                        >
                          {t('memoryManage')}
                        </Button>
                      }
                    />
                    {__BETA__ ? (
                      <SettingCell
                        dataSettingId="globalMemory"
                        label={t('globalMemory')}
                        status={null}
                        action={
                          <Button
                            variant="outlined"
                            size="m"
                            className={styles.cellButton}
                            onClick={() => setDesktopSubPage('globalMemory')}
                          >
                            {t('memoryManage')}
                          </Button>
                        }
                      />
                    ) : null}
                    <SettingCell
                      dataSettingId="deleteAllSessions"
                      label={t('deleteAllSessions')}
                      status={null}
                      action={
                        <Button
                          variant="dangerOutlined"
                          size="m"
                          className={styles.cellButton}
                          disabled={historyBusy}
                          onClick={historyDelete.open}
                        >
                          {t('delete')}
                        </Button>
                      }
                    />
                  </>
                )}
              </div>
            )}
          </>
        )}
      </Modal>
      <AccountImagePickerControls picker={avatarPicker} />
      <AccountImagePickerControls picker={coverPicker} />
      <ImportConfirm historyImport={historyImport} disabled={historyBusy} />
      <ImportConfirm historyImport={snapshot} snapshot disabled={historyBusy} />
      <UrlImportDialog urlImport={historyUrlImport} />
      <DeleteAllConfirm historyDelete={historyDelete} />
    </>
  )
}

/** 删除确认保留在设置之上；失败可重试，成功只关闭确认弹窗。 */
const DeleteAllConfirm = ({
  historyDelete,
}: {
  historyDelete: ReturnType<typeof useHistoryDelete>
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const presence = usePresence(historyDelete.opened, 220)
  if (!presence.mounted) {
    return null
  }
  return (
    <Modal
      title={t('deleteAllSessionsModalTitle')}
      visible={presence.visible}
      className={styles.deleteConfirm}
      onClose={historyDelete.cancel}
      footer={
        <div className={styles.deleteActions} aria-busy={historyDelete.busy}>
          <Button
            variant="outlined"
            autoFocus={!isMobile}
            disabled={historyDelete.busy}
            onClick={historyDelete.cancel}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={historyDelete.busy || !historyDelete.opened}
            onClick={() => void historyDelete.confirm()}
          >
            {t(historyDelete.busy ? 'historyDeleting' : 'deleteAllSessions')}
          </Button>
        </div>
      }
    >
      {t('deleteAllSessionsModalDescription')}
    </Modal>
  )
}

const useHistoryDelete = () => {
  const [opened, setOpened] = useState(false)
  const [busy, setBusy] = useState(false)
  const deleting = useRef(false)

  const confirm = async () => {
    if (deleting.current) {
      return
    }
    deleting.current = true
    setBusy(true)
    try {
      await clearHistory()
      setOpened(false)
      showToast({ key: 'historyDeleted' })
    } catch {
      showToast({ key: 'historyDeleteFailed', type: 'error' })
    } finally {
      deleting.current = false
      setBusy(false)
    }
  }

  return {
    opened,
    busy,
    open: () => setOpened(true),
    cancel: () => {
      if (!deleting.current) {
        setOpened(false)
      }
    },
    confirm,
  }
}

/** 设置昵称：顶替默认手机号显示，留空保存则恢复默认手机号占位 */
const NicknameSetting = ({
  mobileLabelKey = 'settingsNickname',
}: {
  mobileLabelKey?: TranslationKey
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const nickname = useMockAccount((state) => state.nickname)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(nickname)
  const sheetPresence = usePresence(open && isMobile, 280)
  const modalPresence = usePresence(open && !isMobile, 220)

  const openModal = () => {
    setDraft(nickname)
    setOpen(true)
  }

  const closeModal = () => {
    setOpen(false)
  }

  const handleConfirm = () => {
    const next = draft
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, MAX_ACCOUNT_NICKNAME_LENGTH)
    if (next === nickname) {
      setOpen(false)
      return
    }
    setMockAccountNickname(next)
    setOpen(false)
    showToast(
      { key: next ? 'settingsNicknameUpdated' : 'settingsNicknameCleared' },
      { placement: 'center' }
    )
  }

  const content = (
    <div className={styles.apiKeyModalBody}>
      <div className={styles.apiKeyInput}>
        <input
          type="text"
          aria-label={t('settingsNickname')}
          placeholder={t('settingsNicknamePlaceholder')}
          maxLength={MAX_ACCOUNT_NICKNAME_LENGTH}
          autoComplete="nickname"
          // 移动端不自动聚焦：抽屉滑入与软键盘同时进行会整段掉帧，交给用户点
          autoFocus={!isMobile}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              handleConfirm()
            }
          }}
        />
      </div>
      {draft ? (
        <div className={styles.promptEditorFooterMeta}>
          <button type="button" className={styles.promptResetButton} onClick={() => setDraft('')}>
            {t('searchClear')}
          </button>
        </div>
      ) : null}
    </div>
  )

  return (
    <>
      {isMobile ? (
        <button
          type="button"
          data-setting-id="nickname"
          className={styles.mobileNavRow}
          onClick={openModal}
        >
          <span className={styles.label}>{t(mobileLabelKey)}</span>
          <span className={styles.mobileNavRight}>
            <span className={styles.mobileNavValue}>{nickname || t('settingsNicknameNotSet')}</span>
            <IconChevronRightOutline14 />
          </span>
        </button>
      ) : (
        <SettingCell
          dataSettingId="nickname"
          label={t('settingsNickname')}
          description={nickname || t('settingsNicknameNotSet')}
          status={null}
          action={
            <Button variant="outlined" size="m" className={styles.cellButton} onClick={openModal}>
              {t('settingsEditAction')}
            </Button>
          }
        />
      )}

      {isMobile ? (
        sheetPresence.mounted ? (
          <Modal
            title={t('settingsNickname')}
            closable
            visible={sheetPresence.visible}
            className={clsx(styles.urlSheet, sheetPresence.visible && styles.sheetVisible)}
            mainClassName={styles.urlSheetMain}
            onClose={closeModal}
          >
            <div className={styles.promptStage}>{content}</div>
            <button
              type="button"
              className={styles.ttsSheetConfirm}
              onMouseDown={(event) => event.preventDefault()}
              onClick={handleConfirm}
            >
              {t('confirm')}
            </button>
          </Modal>
        ) : null
      ) : modalPresence.mounted ? (
        <Modal
          title={t('settingsNickname')}
          visible={modalPresence.visible}
          className={styles.urlModal}
          onClose={closeModal}
          footer={
            <>
              <Button variant="outlined" size="m" onClick={closeModal}>
                {t('cancel')}
              </Button>
              <Button
                variant="primary"
                size="m"
                disabled={!open}
                onMouseDown={(event) => event.preventDefault()}
                onClick={handleConfirm}
              >
                {t('confirm')}
              </Button>
            </>
          }
        >
          {content}
        </Modal>
      ) : null}
    </>
  )
}

/** 昵称用于回复开关：开启后在快速模式、专家模式随提示词一并发送 */
const NicknameForReplySetting = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const useNicknameInReply = useMockAccount((state) => state.useNicknameInReply)
  const label = t('settingsNicknameForReply')
  const description = t('settingsNicknameForReplyDesc')

  if (isMobile) {
    return (
      <div data-setting-id="nicknameForReply" className={clsx(styles.cell, styles.switchHeader)}>
        <div className={styles.labelRow}>
          <span className={styles.label}>{label}</span>
          <InfoModalButton ariaLabel={label} description={description} />
        </div>
        <Switch
          checked={useNicknameInReply}
          ariaLabel={label}
          onChange={setMockAccountUseNicknameInReply}
        />
      </div>
    )
  }

  return (
    <SettingCell
      dataSettingId="nicknameForReply"
      label={label}
      description={description}
      infoAsModal
      status={null}
      action={
        <Switch
          checked={useNicknameInReply}
          ariaLabel={label}
          onChange={setMockAccountUseNicknameInReply}
        />
      }
    />
  )
}

/** 独立的「个人中心」页面：开启或关闭顶部背景图、头像、昵称展示与侧边栏账号入口 */
const PersonalCenterPage = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const personalCenterEnabled = useSettings((state) => state.personalCenterEnabled)
  const autoHideProfileEditButtons = useSettings((state) => state.autoHideProfileEditButtons)
  const label = t('settingsPersonalCenter')
  const description = t('settingsPersonalCenterDesc')
  const autoHideLabel = t('settingsAutoHideProfileEditButtons')
  const autoHideDescription = t('settingsAutoHideProfileEditButtonsDesc')

  if (isMobile) {
    return (
      <div className={clsx(styles.content, styles.mobileLocationContent)}>
        <div className={styles.mobileCard}>
          <div data-setting-id="personalCenter" className={clsx(styles.cell, styles.switchHeader)}>
            <div className={styles.labelRow}>
              <span className={styles.label}>{label}</span>
              <InfoModalButton ariaLabel={label} description={description} />
            </div>
            <Switch
              checked={personalCenterEnabled}
              ariaLabel={label}
              onChange={setPersonalCenterEnabled}
            />
          </div>
          <div
            data-setting-id="autoHideProfileEditButtons"
            className={clsx(styles.cell, styles.switchHeader)}
          >
            <div className={styles.labelRow}>
              <span className={styles.label}>{autoHideLabel}</span>
              <InfoModalButton ariaLabel={autoHideLabel} description={autoHideDescription} />
            </div>
            <Switch
              checked={autoHideProfileEditButtons}
              disabled={!personalCenterEnabled}
              ariaLabel={autoHideLabel}
              onChange={setAutoHideProfileEditButtons}
            />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.desktopSubScroll}>
      <SettingCell
        dataSettingId="personalCenter"
        label={label}
        description={description}
        infoAsModal
        status={null}
        action={
          <Switch
            checked={personalCenterEnabled}
            ariaLabel={label}
            onChange={setPersonalCenterEnabled}
          />
        }
      />
      <SettingCell
        dataSettingId="autoHideProfileEditButtons"
        label={autoHideLabel}
        description={autoHideDescription}
        infoAsModal
        status={null}
        action={
          <Switch
            checked={autoHideProfileEditButtons}
            disabled={!personalCenterEnabled}
            ariaLabel={autoHideLabel}
            onChange={setAutoHideProfileEditButtons}
          />
        }
      />
    </div>
  )
}

const AppearanceSwitchPage = ({ page }: { page: 'liquidGlass' | 'modeHints' }) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const glass = page === 'liquidGlass'
  const checked = useSettings((state) => glass ? state.liquidGlassEnabled : state.modeHintsEnabled)
  const label = t(glass ? 'settingsLiquidGlass' : 'settingsModeHints')
  const blocked = useGlassGuard((state) => state.blocked)
  const description = glass && checked && blocked
    ? t(blocked === 'device' || blocked === 'gpu' ? 'settingsGlassUnsupported' : 'settingsGlassPaused')
    : t(glass ? 'settingsLiquidGlassDesc' : 'settingsModeHintsDesc')
  const action = (
    <Switch
      checked={checked}
      ariaLabel={label}
      onChange={glass ? setLiquidGlassEnabled : setModeHintsEnabled}
    />
  )

  if (isMobile) {
    return (
      <div className={clsx(styles.content, styles.mobileLocationContent)}>
        <div className={styles.mobileCard}>
          <div className={clsx(styles.cell, styles.switchHeader)}>
            <span className={styles.label}>{label}</span>
            {action}
          </div>
        </div>
        <p className={styles.mobileCardHint}>{description}</p>
      </div>
    )
  }
  return (
    <div className={styles.desktopSubScroll}>
      <SettingCell dataSettingId={page} label={label} description={description} status={null} action={action} />
    </div>
  )
}

const ThinkingChainPage = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const autoCollapseThinking = useSettings((state) => state.autoCollapseThinking)
  const structuredThinking = useSettings((state) => state.structuredThinking)
  const rows = [
    {
      id: 'autoCollapseThinking',
      label: t('settingsAutoCollapseThinking'),
      description: t('settingsAutoCollapseThinkingDesc'),
      checked: autoCollapseThinking,
      onChange: setAutoCollapseThinking,
    },
    {
      id: 'structuredThinking',
      label: t('settingsStructuredThinking'),
      description: t('settingsStructuredThinkingDesc'),
      checked: structuredThinking,
      onChange: setStructuredThinking,
    },
  ] as const

  return (
    <div className={isMobile ? clsx(styles.content, styles.mobileLocationContent) : styles.desktopSubScroll}>
      {rows.map(({ id, label, description, checked, onChange }) => {
        const action = <Switch checked={checked} ariaLabel={label} onChange={onChange} />
        return isMobile ? (
          <div key={id}>
            <div className={styles.mobileCard}>
              <div data-setting-id={id} className={clsx(styles.cell, styles.switchHeader)}>
                <span className={styles.label}>{label}</span>
                {action}
              </div>
            </div>
            <p className={styles.mobileCardHint}>{description}</p>
          </div>
        ) : (
          <SettingCell
            key={id}
            dataSettingId={id}
            label={label}
            description={description}
            status={null}
            action={action}
          />
        )
      })}
    </div>
  )
}

/** 移动端独立的「设置昵称」二级页面：含昵称编辑项与「昵称用于回复」开关 */
const MobileNicknamePage = () => (
  <div className={clsx(styles.content, styles.mobileLocationContent)}>
    <div className={styles.mobileCard}>
      <NicknameSetting mobileLabelKey="settingsNicknameField" />
      <NicknameForReplySetting />
    </div>
  </div>
)

const LocaleSetting = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  return (
    <SettingCell
      dataSettingId="locale"
      label={t('settingsLocalePreference')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsLocalePreference')}
          value={locale}
          options={[
            { value: 'zh-CN', label: t('settingsLocaleZhCN'), lang: 'zh-CN' },
            { value: 'en-US', label: t('settingsLocaleEnUS'), lang: 'en' },
          ]}
          onChange={setLocale}
        />
      }
    />
  )
}

const mobileTtsVoices: {
  value: TtsVoice
  nameKey: TranslationKey
  descKey: TranslationKey
}[] = [
  {
    value: 'stella',
    nameKey: 'settingsTtsVoiceStellaName',
    descKey: 'settingsTtsVoiceStellaDesc',
  },
  {
    value: 'tide',
    nameKey: 'settingsTtsVoiceTideName',
    descKey: 'settingsTtsVoiceTideDesc',
  },
]

/** 移动端朗读音色：点击弹出底部圆角抽屉，支持左右滑动与点击圆点切换，切换时标题与说明随方向平滑移动 */
const MobileTtsVoiceSetting = () => {
  const t = useTranslate()
  const ttsVoice = useSettings((state) => state.ttsVoice)
  const [sheetOpen, setSheetOpen] = useState(false)
  const sheetPresence = usePresence(sheetOpen, 280)
  const [draftVoice, setDraftVoice] = useState<TtsVoice>(ttsVoice)
  const [voiceTransition, setVoiceTransition] = useState<{
    prev: TtsVoice | null
    dir: 'next' | 'prev'
    tick: number
  }>({ prev: null, dir: 'next', tick: 0 })
  const touchStartX = useRef<number | null>(null)
  const currentVoice = mobileTtsVoices.find((item) => item.value === ttsVoice) ?? mobileTtsVoices[0]
  const draftIndex = Math.max(
    0,
    mobileTtsVoices.findIndex((item) => item.value === draftVoice)
  )
  const activeDraft = mobileTtsVoices[draftIndex] ?? mobileTtsVoices[0]
  const exitingDraft = voiceTransition.prev
    ? mobileTtsVoices.find((item) => item.value === voiceTransition.prev)
    : undefined

  const switchDraftVoice = (nextVoice: TtsVoice, dir: 'next' | 'prev') => {
    if (nextVoice === draftVoice) {
      return
    }
    setVoiceTransition((cur) => ({ prev: draftVoice, dir, tick: cur.tick + 1 }))
    setDraftVoice(nextVoice)
  }

  return (
    <>
      <button
        type="button"
        data-setting-id="ttsVoice"
        className={styles.mobileNavRow}
        onClick={() => {
          setDraftVoice(ttsVoice)
          setVoiceTransition({ prev: null, dir: 'next', tick: 0 })
          setSheetOpen(true)
        }}
      >
        <span className={styles.label}>{t('settingsTtsVoice')}</span>
        <span className={styles.mobileNavRight}>
          <span className={styles.mobileNavValue}>{t(currentVoice.nameKey)}</span>
          <IconChevronRightOutline14 />
        </span>
      </button>
      {sheetPresence.mounted ? (
        <Modal
          title={t('settingsTtsVoice')}
          closable
          visible={sheetPresence.visible}
          className={clsx(styles.ttsSheet, sheetPresence.visible && styles.sheetVisible)}
          mainClassName={styles.ttsSheetMain}
          onClose={() => setSheetOpen(false)}
        >
          <div
            className={styles.ttsStage}
            onTouchStart={(event) => {
              touchStartX.current = event.touches[0]?.clientX ?? null
            }}
            onTouchEnd={(event) => {
              const startX = touchStartX.current
              touchStartX.current = null
              const endX = event.changedTouches[0]?.clientX
              if (startX === null || endX === undefined) {
                return
              }
              const dx = endX - startX
              if (Math.abs(dx) > 36) {
                const dir = dx < 0 ? 'next' : 'prev'
                const nextIndex =
                  dx < 0
                    ? (draftIndex + 1) % mobileTtsVoices.length
                    : (draftIndex - 1 + mobileTtsVoices.length) % mobileTtsVoices.length
                const next = mobileTtsVoices[nextIndex]
                if (next) {
                  switchDraftVoice(next.value, dir)
                }
              }
            }}
          >
            <div className={styles.ttsVoiceViewport}>
              {exitingDraft ? (
                <div
                  key={`out-${exitingDraft.value}-${voiceTransition.tick}`}
                  aria-hidden="true"
                  className={clsx(
                    styles.ttsVoiceSlide,
                    voiceTransition.dir === 'next' ? styles.ttsExitNext : styles.ttsExitPrev
                  )}
                  onAnimationEnd={() =>
                    setVoiceTransition((cur) =>
                      cur.tick === voiceTransition.tick ? { ...cur, prev: null } : cur
                    )
                  }
                >
                  <div className={styles.ttsVoiceName}>{t(exitingDraft.nameKey)}</div>
                  <div className={styles.ttsVoiceDesc}>{t(exitingDraft.descKey)}</div>
                </div>
              ) : null}
              <div
                key={`in-${activeDraft.value}-${voiceTransition.tick}`}
                className={clsx(
                  styles.ttsVoiceSlide,
                  voiceTransition.tick > 0 &&
                    (voiceTransition.dir === 'next' ? styles.ttsEnterNext : styles.ttsEnterPrev)
                )}
              >
                <div className={styles.ttsVoiceName}>{t(activeDraft.nameKey)}</div>
                <div className={styles.ttsVoiceDesc}>{t(activeDraft.descKey)}</div>
              </div>
            </div>
            <div role="tablist" aria-label={t('settingsTtsVoice')} className={styles.ttsDots}>
              {mobileTtsVoices.map((item, idx) => {
                const selected = item.value === draftVoice
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-label={t(item.nameKey)}
                    className={clsx(styles.ttsDot, selected && styles.ttsDotActive)}
                    onClick={() =>
                      switchDraftVoice(item.value, idx >= draftIndex ? 'next' : 'prev')
                    }
                  />
                )
              })}
            </div>
          </div>
          <button
            type="button"
            className={styles.ttsSheetConfirm}
            onClick={() => {
              setTtsVoice(draftVoice)
              setSheetOpen(false)
            }}
          >
            {t('confirm')}
          </button>
        </Modal>
      ) : null}
    </>
  )
}

/** 移动端自动朗读：开关行，置于语音播报子页面内 */
const MobileAutoReadAloudSetting = () => {
  const t = useTranslate()
  const autoReadAloud = useSettings((state) => state.autoReadAloud)
  return (
    <div data-setting-id="autoReadAloud" className={clsx(styles.cell, styles.switchHeader)}>
      <div className={styles.labelRow}>
        <span className={styles.label}>{t('settingsAutoReadAloud')}</span>
        <InfoModalButton
          ariaLabel={t('settingsAutoReadAloud')}
          description={t('settingsAutoReadAloudDesc')}
        />
      </div>
      <Switch
        checked={autoReadAloud}
        ariaLabel={t('settingsAutoReadAloud')}
        onChange={setAutoReadAloud}
      />
    </div>
  )
}

/** 朗读音色：stella（海星，女声）/ tide（暗潮，男声） */
const TtsVoiceSetting = () => {
  const t = useTranslate()
  const ttsVoice = useSettings((state) => state.ttsVoice)
  return (
    <SettingCell
      dataSettingId="ttsVoice"
      label={t('settingsTtsVoice')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsTtsVoice')}
          value={ttsVoice}
          options={[
            { value: 'stella', label: t('settingsTtsVoiceStella') },
            { value: 'tide', label: t('settingsTtsVoiceTide') },
          ]}
          onChange={setTtsVoice}
        />
      }
    />
  )
}

/** 自动朗读：回答完成后自动朗读回复内容 */
const AutoReadAloudSetting = () => {
  const t = useTranslate()
  const autoReadAloud = useSettings((state) => state.autoReadAloud)
  return (
    <SettingCell
      dataSettingId="autoReadAloud"
      label={t('settingsAutoReadAloud')}
      description={t('settingsAutoReadAloudDesc')}
      status={null}
      action={
        <Switch
          checked={autoReadAloud}
          ariaLabel={t('settingsAutoReadAloud')}
          onChange={setAutoReadAloud}
        />
      }
    />
  )
}

const VideoSettings = () => {
  const t = useTranslate()
  const allowVideoUpload = useSettings((state) => state.allowVideoUpload)
  const videoAudioEnabled = useSettings((state) => state.videoAudioEnabled)
  const label = t('settingsAllowVideoUpload')
  const audioLabel = t('settingsVideoAudio')
  return (
    <>
      <div data-setting-id="videoUpload" className={clsx(styles.cell, styles.switchHeader)}>
        <div className={styles.labelRow}>
          <span className={styles.label}>{label}</span>
          <InfoModalButton
            ariaLabel={t('videoQuickModeOnly')}
            description={t('videoQuickModeOnly')}
          />
        </div>
        <Switch checked={allowVideoUpload} ariaLabel={label} onChange={setAllowVideoUpload} />
      </div>
      {hasVideoAudioSupport() ? (
        <SettingCell
          dataSettingId="videoAudio"
          label={audioLabel}
          description={t('settingsVideoAudioDesc')}
          infoAsModal
          status={null}
          action={
            <Switch
              checked={videoAudioEnabled}
              disabled={!allowVideoUpload}
              ariaLabel={audioLabel}
              onChange={setVideoAudioEnabled}
            />
          }
        />
      ) : null}
    </>
  )
}

/** 文件和链接共用同一组明确标注写入方式的按钮。 */
const ImportActions = ({
  disabled,
  onImport,
}: {
  disabled: boolean
  onImport: (mode: HistoryImportMode) => Promise<void>
}) => {
  const t = useTranslate()
  return (
    <>
      <Button
        variant="dangerOutlined"
        size="m"
        disabled={disabled}
        onClick={() => void onImport('replace')}
      >
        {t('historyImportConfirm')}
      </Button>
      <Button size="m" disabled={disabled} onClick={() => void onImport('append')}>
        {t('historyImportAppend')}
      </Button>
    </>
  )
}

const importStorageError = (error: unknown) =>
  error instanceof DOMException && error.name === 'QuotaExceededError'
    ? ('historyStorageFull' as const)
    : undefined

const importSuccess = (mode: HistoryImportMode, count: number): TranslationMessage => {
  if (mode === 'append') {
    if (!count) {
      return { key: 'historyNothingAdded' }
    }
    return { key: count === 1 ? 'historyAddedOne' : 'historyAdded', params: { count } }
  }
  return { key: count === 1 ? 'historyImportedOne' : 'historyImported', params: { count } }
}

const ImportConfirm = ({
  historyImport,
  snapshot = false,
  disabled = false,
}: {
  historyImport: Pick<ReturnType<typeof useHistoryImport>, 'file' | 'cancel' | 'confirm'>
  snapshot?: boolean
  disabled?: boolean
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const presence = usePresence(historyImport.file !== null, 220)
  if (!presence.mounted) {
    return null
  }
  return (
    <Modal
      title={t(snapshot ? 'snapshotImportConfirmTitle' : 'historyImportConfirmTitle')}
      visible={presence.visible}
      className={styles.importConfirm}
      onClose={historyImport.cancel}
      footer={
        <>
          <Button variant="outlined" size="m" autoFocus={!isMobile} onClick={historyImport.cancel}>
            {t('cancel')}
          </Button>
          <ImportActions disabled={!historyImport.file || disabled} onImport={historyImport.confirm} />
        </>
      }
    >
      <div className={styles.importConfirmText}>
        {snapshot
          ? t('snapshotImportConfirmDescription', { fileName: historyImport.file?.name ?? '' })
          : t('historyImportConfirmDescription')}
        <div className={styles.appendHint}>{t('historyAppendDescription')}</div>
      </div>
    </Modal>
  )
}

const themeOptions: { value: ThemePreference; label: TranslationKey; icon: ReactNode }[] = [
  {
    value: 'light',
    label: 'avatarMenuSettingsDialogThemeSelectLightOption',
    icon: <IconLightOutline16 />,
  },
  {
    value: 'dark',
    label: 'avatarMenuSettingsDialogThemeSelectDarkOption',
    icon: <IconDarkOutline16 />,
  },
  {
    value: 'system',
    label: 'avatarMenuSettingsDialogThemeSelectSystemOption',
    icon: <IconFollowsystemOutline16 />,
  },
]

const mobileLocaleOptions: { value: Locale; label: TranslationKey; lang: string }[] = [
  { value: 'zh-CN', label: 'settingsLocaleZhCN', lang: 'zh-CN' },
  { value: 'en-US', label: 'settingsLocaleEnUS', lang: 'en' },
]

const mobileThemeOptions: { value: ThemePreference; label: TranslationKey }[] = [
  { value: 'system', label: 'avatarMenuSettingsDialogThemeSelectSystemOption' },
  { value: 'light', label: 'avatarMenuSettingsDialogThemeSelectLightOption' },
  { value: 'dark', label: 'avatarMenuSettingsDialogThemeSelectDarkOption' },
]

/** 移动端单选设置项：点击行弹出居中单选确认框，供语言与主题共用 */
function MobileRadioSetting<T extends string>({
  title,
  value,
  options,
  openTrigger = 0,
  onConfirm,
}: {
  title: string
  value: T
  options: { value: T; label: TranslationKey; lang?: string }[]
  openTrigger?: number
  onConfirm: (next: T) => void
}) {
  const t = useTranslate()
  const [modalOpen, setModalOpen] = useState(false)
  const modalPresence = usePresence(modalOpen, 220)
  const [draft, setDraft] = useState<T>(value)
  const valueRef = useRef(value)
  valueRef.current = value
  const lastTriggerRef = useRef(openTrigger)
  useEffect(() => {
    if (openTrigger > 0 && openTrigger !== lastTriggerRef.current) {
      lastTriggerRef.current = openTrigger
      setDraft(valueRef.current)
      setModalOpen(true)
    }
  }, [openTrigger])
  const currentOption = options.find((item) => item.value === value) ?? options[0]

  return (
    <>
      <button
        type="button"
        className={styles.mobileNavRow}
        onClick={() => {
          setDraft(value)
          setModalOpen(true)
        }}
      >
        <span className={styles.label}>{title}</span>
        <span className={styles.mobileNavRight}>
          <span className={styles.mobileNavValue} lang={currentOption?.lang}>
            {currentOption ? t(currentOption.label) : ''}
          </span>
          <IconChevronRightOutline14 />
        </span>
      </button>
      {modalPresence.mounted ? (
        <Modal
          title={title}
          visible={modalPresence.visible}
          className={clsx(styles.themeModal, modalPresence.visible && styles.themeModalVisible)}
          onClose={() => setModalOpen(false)}
        >
          <div role="radiogroup" aria-label={title} className={styles.themeRadioList}>
            {options.map((option) => {
              const checked = draft === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  lang={option.lang}
                  className={styles.themeRadioRow}
                  onClick={() => setDraft(option.value)}
                >
                  <span
                    className={clsx(styles.radioCircle, checked && styles.radioCircleChecked)}
                  />
                  <span className={styles.themeRadioLabel}>{t(option.label)}</span>
                </button>
              )
            })}
          </div>
          <button
            type="button"
            className={styles.themeModalConfirm}
            onClick={() => {
              onConfirm(draft)
              setModalOpen(false)
            }}
          >
            {t('confirm')}
          </button>
        </Modal>
      ) : null}
    </>
  )
}

/** 移动端语言设置：左侧标题，右侧当前语言 + 箭头，点击弹出单选确认框 */
const MobileLocaleSetting = ({ openTrigger = 0 }: { openTrigger?: number }) => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  return (
    <MobileRadioSetting
      title={t('settingsLocalePreference')}
      value={locale}
      options={mobileLocaleOptions}
      openTrigger={openTrigger}
      onConfirm={setLocale}
    />
  )
}

/** 移动端外观设置：左侧标题，右侧当前值 + 箭头，点击弹出单选确认框 */
const MobileThemeSetting = ({ openTrigger = 0 }: { openTrigger?: number }) => {
  const t = useTranslate()
  const themePreference = useSettings((state) => state.themePreference)
  return (
    <MobileRadioSetting
      title={t('avatarMenuSettingsDialogThemeItemLabel')}
      value={themePreference}
      options={mobileThemeOptions}
      openTrigger={openTrigger}
      onConfirm={setThemePreference}
    />
  )
}

/**
 * 主题项：标题下方浅色 / 深色 / 跟随系统三个选块。
 * 与下方语言选项连续排列。
 */
const ThemeSetting = () => {
  const t = useTranslate()
  const themePreference = useSettings((state) => state.themePreference)
  const label = t('avatarMenuSettingsDialogThemeItemLabel')
  return (
    <div data-setting-id="theme" className={styles.theme}>
      {label}
      <div role="radiogroup" aria-label={label} className={styles.themeOptions}>
        {themeOptions.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={themePreference === option.value}
            className={clsx(
              styles.themeOption,
              themePreference === option.value && styles.themeOptionSelected
            )}
            onClick={() => setThemePreference(option.value)}
          >
            {option.icon}
            {t(option.label)}
          </button>
        ))}
      </div>
    </div>
  )
}

/** `reason` 为失败原因的文案 key，展示时按当前语言翻译后填入 `message` 参数。 */
type Status = (TranslationMessage & { error?: boolean; reason?: TranslationKey }) | null

/** 导出失败附带原因：预期的错误用对应文案作原因，其他错误用错误信息。 */
const errorStatus = (key: TranslationKey, error: unknown): Status => ({
  key,
  ...(error instanceof BackupError
    ? { reason: error.key }
    : { params: { message: error instanceof Error ? error.message : String(error) } }),
  error: true,
})

const SettingCell = ({
  label,
  description,
  infoAsModal = false,
  status,
  statusAction,
  liveStatus = false,
  action,
  dataSettingId,
  className,
}: {
  label: string
  description?: ReactNode
  infoAsModal?: boolean
  status: Status
  statusAction?: ReactNode
  liveStatus?: boolean
  action: ReactNode
  dataSettingId?: string
  className?: string
}) => {
  const t = useTranslate()
  const inlineDescription = infoAsModal ? undefined : description
  return (
    <div data-setting-id={dataSettingId} className={clsx(styles.cell, styles.row, className)}>
      <div className={styles.text}>
        <div className={styles.labelRow}>
          <span className={styles.label}>{label}</span>
          {infoAsModal && description ? (
            <InfoModalButton ariaLabel={label} description={description} />
          ) : null}
        </div>
        {status || inlineDescription ? (
          <div className={clsx(styles.description, status?.error && styles.error)}>
            {status ? (
              <>
                <span aria-live={liveStatus ? 'polite' : undefined}>
                  {t(status.key, status.reason ? { message: t(status.reason) } : status.params)}
                </span>
                {statusAction}
              </>
            ) : (
              inlineDescription
            )}
          </div>
        ) : null}
      </div>
      {action}
    </div>
  )
}

const AutoBackupSettingsPage = ({ disabled }: { disabled: boolean }) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const locale = useSettings((state) => state.locale)
  const backup = useAutoBackup()
  const supported = canSaveAutomaticSnapshot()
  const chatBusy = useChatStore(
    (state) =>
      !state.ready ||
      state.importingHistory ||
      Object.keys(state.streaming).length > 0 ||
      Object.keys(state.modeSwitching).length > 0
  )
  const progress = backup.verifying
    ? t('autoBackupVerifying')
    : backup.bytesWritten > 0
      ? t('autoBackupWriting', { size: formatSize(backup.bytesWritten) })
      : t('autoBackupPreparing')
  const last = backup.last
  const lastTime = last && new Date(last.at).toLocaleString(locale)
  const nowDisabled = !supported || disabled || backup.busy || chatBusy
  const statusText = !supported
    ? undefined
    : backup.busy
      ? progress
      : lastTime
        ? t('autoBackupLast', { time: lastTime })
        : t('autoBackupNever')
  const errorText =
    !backup.busy && backup.failed && supported
      ? backup.failed.reason
        ? t('autoBackupFailed', { message: backup.failed.reason })
        : t('autoBackupFailedGeneric')
      : undefined
  const detailsNode = supported ? (
    <ExportDetails kind="backup" path={last?.path} status={statusText} error={errorText}>
      {!backup.busy && chatBusy ? <div>{t('autoBackupWaitingForIdle')}</div> : null}
      <div>{t('autoBackupRestoreHint')}</div>
    </ExportDetails>
  ) : null

  if (isMobile) {
    return (
      <div className={clsx(styles.content, styles.mobileDataContent)}>
        <div className={styles.mobileActionGroup}>
          <div className={styles.mobileCard}>
            <div className={clsx(styles.cell, styles.switchHeader)}>
              <span className={styles.label}>{t('autoBackupTitle')}</span>
              <Switch
                ariaLabel={t('autoBackupTitle')}
                checked={backup.enabled}
                disabled={!supported || backup.busy}
                onChange={setAutoBackupEnabled}
              />
            </div>
          </div>
          <p className={styles.mobileCardHint}>
            {t(supported ? 'autoBackupDescription' : 'autoBackupUnavailable')}
          </p>
        </div>
        <div className={styles.mobileActionGroup}>
          <MobileActionCard
            dataSettingId="autoBackupNow"
            label={t('autoBackupNow')}
            right={
              <span className={styles.mobileActionIcon}>
                <IconDownloadOutline16 />
              </span>
            }
            disabled={nowDisabled}
            onAction={() => void runAutoBackup(true)}
          />
          {detailsNode}
        </div>
      </div>
    )
  }

  return (
    <div className={styles.desktopSubScroll}>
      <SettingCell
        label={t('autoBackupTitle')}
        description={t(supported ? 'autoBackupDescription' : 'autoBackupUnavailable')}
        status={null}
        action={
          <Switch
            ariaLabel={t('autoBackupTitle')}
            checked={backup.enabled}
            disabled={!supported || backup.busy}
            onChange={setAutoBackupEnabled}
          />
        }
      />
      <SettingCell
        dataSettingId="autoBackupNow"
        label={t('autoBackupManual')}
        status={null}
        action={
          <Button
            variant="outlined"
            size="m"
            className={styles.cellButton}
            disabled={nowDisabled}
            onClick={() => void runAutoBackup(true)}
          >
            <IconDownloadOutline16 />
            {t('autoBackupNow')}
          </Button>
        }
      />
      {detailsNode}
    </div>
  )
}

const formatFileImportStatus = (progress: HistoryImportProgress): Status => {
  if (progress.stage === 'preparing') {
    return { key: 'historyImportingPreparing' }
  }
  const { sessionCount } = progress
  if (progress.stage === 'saving') {
    if (sessionCount === 1) {
      return { key: 'historyImportingSavingWithCountOne' }
    }
    if (sessionCount > 1) {
      return { key: 'historyImportingSavingWithCount', params: { count: sessionCount } }
    }
    return { key: 'historyImportingSaving' }
  }
  const { percent } = progress
  if (sessionCount === 1) {
    return { key: 'historyImportingProgressWithCountOne', params: { percent } }
  }
  if (sessionCount > 1) {
    return {
      key: 'historyImportingProgressWithCount',
      params: { percent, count: sessionCount },
    }
  }
  return { key: 'historyImportingProgress', params: { percent } }
}

const renderStatusText = (t: ReturnType<typeof useTranslate>, status: Status): string | null =>
  status ? t(status.key, status.reason ? { message: t(status.reason) } : status.params) : null

/** 跨弹窗挂载保留正在进行中的 ZIP 导入进度，防止关掉设置页后重开丢失进度展示 */
const useHistoryImportState = create(() => ({
  busy: false,
  status: null as Status,
}))

/** 选文件后先选择导入方式；确认后才检查文件并执行导入，实时汇报读取与保存进度。 */
const useHistoryImport = () => {
  const [file, setFile] = useState<File | null>(null)
  const busy = useHistoryImportState((state) => state.busy)
  const status = useHistoryImportState((state) => state.status)

  const confirm = async (mode: HistoryImportMode) => {
    if (!file || useHistoryImportState.getState().busy) {
      return
    }
    const targetFile = file
    setFile(null)
    useHistoryImportState.setState({
      busy: true,
      status: { key: 'historyImportingPreparing' },
    })

    let lastStage: HistoryImportProgress['stage'] | null = null
    let lastPercent = -1
    let lastSessionCount = -1
    let lastEmitAt = 0

    try {
      const count = await importHistory(targetFile, (progress) => {
        if (progress.stage === 'reading') {
          const now = performance.now()
          const stageChanged = lastStage !== 'reading'
          const percentChanged = progress.percent !== lastPercent
          const countChangedDue =
            progress.sessionCount !== lastSessionCount && now - lastEmitAt >= 100
          if (!stageChanged && !percentChanged && !countChangedDue) {
            return
          }
          lastStage = 'reading'
          lastPercent = progress.percent
          lastSessionCount = progress.sessionCount
          lastEmitAt = now
        } else {
          lastStage = progress.stage
          lastEmitAt = performance.now()
        }
        useHistoryImportState.setState({ status: formatFileImportStatus(progress) })
      }, mode)
      useHistoryImportState.setState({ status: importSuccess(mode, count) })
    } catch (error) {
      useHistoryImportState.setState({
        status: {
          key: importStorageError(error) ??
            (error instanceof BackupError && error.key === 'snapshotOfficialRequired'
              ? error.key
              : 'historyImportFailed'),
          error: true,
        },
      })
    } finally {
      useHistoryImportState.setState({ busy: false })
    }
  }

  return { file, busy, status, select: setFile, cancel: () => setFile(null), confirm }
}

/** 导入进度与结果展示在卡片/标题下方。 */
const ImportHistory = ({
  historyImport,
  disabled,
  embedded = false,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
  disabled: boolean
  embedded?: boolean
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const inputRef = useRef<HTMLInputElement>(null)
  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept=".zip,application/zip,application/x-zip-compressed"
      hidden
      onChange={(event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (file) {
          historyImport.select(file)
        }
      }}
    />
  )

  if (isMobile) {
    const hintText = renderStatusText(t, historyImport.status)

    if (embedded) {
      return (
        <>
          <MobileActionCard
            embedded
            dataSettingId="historyImport"
            label={t('historyImport')}
            description={t('historyImportDescription')}
            disabled={disabled}
            onAction={() => inputRef.current?.click()}
          >
            {fileInput}
          </MobileActionCard>
          {hintText ? (
            <div
              role="status"
              aria-live="polite"
              className={clsx(
                styles.mobileEmbeddedHint,
                historyImport.status?.error && styles.mobileCardHintError
              )}
            >
              {hintText}
            </div>
          ) : null}
        </>
      )
    }

    return (
      <div className={styles.mobileActionGroup}>
        <MobileActionCard
          dataSettingId="historyImport"
          label={t('historyImport')}
          description={t('historyImportDescription')}
          disabled={disabled}
          onAction={() => inputRef.current?.click()}
        >
          {fileInput}
        </MobileActionCard>
        {hintText ? (
          <div
            role="status"
            aria-live="polite"
            className={clsx(
              styles.mobileCardHint,
              historyImport.status?.error && styles.mobileCardHintError
            )}
          >
            {hintText}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <SettingCell
      dataSettingId="historyImport"
      label={t('historyImport')}
      description={t('historyImportDescription')}
      infoAsModal
      status={historyImport.status}
      action={
        <>
          <Button
            variant="outlined"
            size="m"
            className={clsx(styles.cellButton, styles.uploadButton)}
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            <IconUploadOutline14 />
            {t('upload')}
          </Button>
          {fileInput}
        </>
      }
    />
  )
}

/** 历史下载和单会话分享共用链接输入框，分享链接始终只追加。 */
const useHistoryUrlImport = () => {
  const [open, setOpen] = useState(false)
  const [share, setShare] = useState(false)
  const [url, setUrl] = useState('')
  const [progress, setProgress] = useState<HistoryUrlImportProgress | null>(null)
  const importing = useRef(false)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => () => abortRef.current?.abort(), [])

  const openModal = (isShare: boolean) => {
    setShare(isShare)
    setUrl('')
    setOpen(true)
  }

  const closeModal = () => {
    abortRef.current?.abort()
    abortRef.current = null
    setOpen(false)
  }

  const submit = async (mode: HistoryImportMode) => {
    if (importing.current) {
      return
    }
    const controller = new AbortController()
    abortRef.current = controller
    importing.current = true
    setProgress({ percent: 0 })
    try {
      const count = share
        ? await importSharedChat(url, controller.signal)
        : await importHistoryFromUrl(url, controller.signal, (nextProgress) => {
            if (!controller.signal.aborted) {
              setProgress(nextProgress)
            }
          }, mode)
      setOpen(false)
      setUrl('')
      showToast(share && !count ? { key: 'shareAlreadyImported' } : importSuccess(mode, count), {
        placement: 'center',
      })
    } catch (error) {
      if (controller.signal.aborted) {
        return
      }
      if (error instanceof BackupError) {
        showToast({ key: error.key, params: error.params }, { placement: 'center' })
      } else {
        showToast({ key: importStorageError(error) ?? 'historyUrlDownloadFailed' }, { placement: 'center' })
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
      }
      importing.current = false
      setProgress(null)
    }
  }

  return { open, share, url, setUrl, busy: progress !== null, progress, openModal, closeModal, submit }
}

/** 从 DeepSeek 链接导入历史会话入口（数据管理卡片 / 桌面设置行） */
const ImportHistoryFromUrl = ({
  urlImport,
  disabled,
  share = false,
}: {
  urlImport: ReturnType<typeof useHistoryUrlImport>
  disabled: boolean
  share?: boolean
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const props = {
    dataSettingId: share ? 'shareImport' : 'historyImportFromUrl',
    label: t(share ? 'shareImport' : 'historyImportFromUrl'),
    description: t(share ? 'shareImportDescription' : 'historyImportFromUrlDescription'),
  } as const
  const openModal = () => urlImport.openModal(share)

  if (isMobile) {
    return <MobileActionCard {...props} disabled={disabled} onAction={openModal} />
  }

  return (
    <SettingCell
      {...props}
      infoAsModal
      status={null}
      action={
        <Button
          variant="outlined"
          size="m"
          className={styles.cellButton}
          disabled={disabled}
          onClick={openModal}
        >
          {t('historyImportFromUrlAction')}
        </Button>
      }
    />
  )
}

/** 填入 URL 菜单：移动端复用朗读音色底部圆角抽屉风格，桌面端使用居中弹窗 */
const UrlImportDialog = ({ urlImport }: { urlImport: ReturnType<typeof useHistoryUrlImport> }) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const sheetPresence = usePresence(urlImport.open && isMobile, 280)
  const modalPresence = usePresence(urlImport.open && !isMobile, 220)
  const { progress, share } = urlImport
  const title = t(share ? 'shareImport' : 'historyUrlModalTitle')
  const progressLabel =
    progress === null
      ? null
      : share
        ? t('shareImporting')
        : 'percent' in progress
          ? t('historyUrlImporting', { percent: progress.percent })
          : t('historyUrlDownloaded', { size: formatSize(progress.downloadedBytes) })

  const inputNode = (
    <textarea
      aria-label={title}
      className={styles.urlInput}
      placeholder={t(share ? 'shareUrlPlaceholder' : 'historyUrlPlaceholder')}
      rows={4}
      spellCheck={false}
      // 移动端不自动聚焦：抽屉滑入与软键盘同时进行会整段掉帧，交给用户点
      autoFocus={!isMobile}
      disabled={urlImport.busy}
      value={urlImport.url}
      onChange={(event) => urlImport.setUrl(event.target.value)}
    />
  )
  const actions = progressLabel ? (
    <div role="status">{progressLabel}</div>
  ) : share ? (
    <Button size="m" disabled={!urlImport.open || !urlImport.url.trim()} onClick={() => void urlImport.submit('append')}>
      {t('historyImportFromUrlAction')}
    </Button>
  ) : (
    <ImportActions disabled={!urlImport.open} onImport={urlImport.submit} />
  )
  const hint = (
    <div className={styles.appendHint}>
      {share ? t('shareImportHint') : t('historyImportConfirmDescription') + ' ' + t('historyAppendDescription')}
    </div>
  )

  if (isMobile) {
    if (!sheetPresence.mounted) {
      return null
    }
    return (
      <Modal
        title={title}
        closable
        visible={sheetPresence.visible}
        className={clsx(styles.urlSheet, sheetPresence.visible && styles.sheetVisible)}
        mainClassName={styles.urlSheetMain}
        onClose={urlImport.closeModal}
      >
        <div className={styles.urlStage}>{inputNode}</div>
        {hint}
        <div className={styles.urlActions}>{actions}</div>
      </Modal>
    )
  }

  if (!modalPresence.mounted) {
    return null
  }

  return (
    <Modal
      title={title}
      visible={modalPresence.visible}
      className={styles.urlModal}
      onClose={urlImport.closeModal}
      footer={
        <>
          <Button variant="outlined" size="m" onClick={urlImport.closeModal}>
            {t('cancel')}
          </Button>
          {actions}
        </>
      }
    >
      {inputNode}
      {hint}
    </Modal>
  )
}

const formatExportTime = (timestamp: number): string => {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const exportRecordStatus = (record: ExportRecord | null): Status => {
  if (!record) {
    return null
  }
  const time = formatExportTime(record.exportedAt)
  if (record.isAndroid && record.path) {
    return {
      key: 'historyExportSuccessWithPath',
      params: { time, path: record.path },
    }
  }
  return {
    key: 'historyExportSuccessBrowser',
    params: { time, fileName: record.fileName },
  }
}

const OpenExportFolderLink = () => {
  const t = useTranslate()
  if (!canOpenExportFolder()) {
    return null
  }

  const onClick = () => {
    if (!openExportFolder()) {
      showToast({ key: 'historyExportOpenFolderFailed' }, { placement: 'center' })
    }
  }

  return (
    <>
      {' '}
      <button type="button" className={styles.inlineActionLink} onClick={onClick}>
        <span>{t('historyExportOpenFolder')}</span>
        <span className={styles.inlineActionIcon} aria-hidden="true">
          <IconRightUpOutline14 />
        </span>
      </button>
    </>
  )
}

const useSnapshotState = create(() => ({
  busy: false,
  importStatus: null as Status,
  exportStatus: null as Status,
  export32Status: null as Status,
}))

const snapshotErrorStatus = (error: unknown, fallback: TranslationKey): Status =>
  error instanceof BackupError
    ? { key: error.key, params: error.params, error: true }
    : { key: fallback, error: true }

type SnapshotStatusKey = 'importStatus' | 'exportStatus' | 'export32Status'

const reportSnapshotProgress = (key: SnapshotStatusKey) => {
  let lastPercent = -1
  let lastWriteTime = -Infinity
  return (progress: SnapshotProgress) => {
    let status: Status
    switch (progress.stage) {
      case 'preparing':
      case 'verifying':
        return
      case 'reading':
        if (lastPercent === progress.percent) {
          return
        }
        lastPercent = progress.percent
        status = { key: 'snapshotImportingProgress', params: { percent: progress.percent } }
        break
      case 'saving':
        status = { key: 'snapshotImportingSaving' }
        break
      case 'writing': {
        const now = performance.now()
        if (now - lastWriteTime < 125) {
          return
        }
        lastWriteTime = now
        status = {
          key: 'snapshotExportingProgress',
          params: { size: formatSize(progress.bytesWritten) },
        }
        break
      }
    }
    useSnapshotState.setState({ [key]: status })
  }
}

const useSnapshotActions = () => {
  const [file, setFile] = useState<File | null>(null)
  const [available, setAvailable] = useState<boolean | null>(null)
  const busy = useSnapshotState((state) => state.busy)
  const importStatus = useSnapshotState((state) => state.importStatus)
  const exportStatus = useSnapshotState((state) => state.exportStatus)
  const export32Status = useSnapshotState((state) => state.export32Status)

  useEffect(() => {
    let mounted = true
    void import('../../services/chat/snapshot/service.js')
      .then(({ isSnapshotAvailable }) => isSnapshotAvailable())
      .then(
        (supported) => {
          if (mounted) {
            setAvailable(supported)
          }
        },
        () => {
          if (mounted) {
            setAvailable(false)
          }
        }
      )
    return () => {
      mounted = false
    }
  }, [])

  const confirm = async (mode: HistoryImportMode) => {
    if (!file || !available || useSnapshotState.getState().busy) {
      return
    }
    const target = file
    setFile(null)
    useSnapshotState.setState({ busy: true, importStatus: { key: 'snapshotImporting' } })
    try {
      const { importSnapshot } = await import('../../services/chat/snapshot/service.js')
      const count = await importSnapshot(target, reportSnapshotProgress('importStatus'), mode)
      useSnapshotState.setState({
        importStatus: mode === 'append'
          ? importSuccess(mode, count)
          : { key: 'snapshotImported', params: { count } },
      })
    } catch (error) {
      useSnapshotState.setState({
        importStatus: snapshotErrorStatus(error, importStorageError(error) ?? 'snapshotImportFailed'),
      })
    } finally {
      useSnapshotState.setState({ busy: false })
    }
  }

  const save = async (mode: SnapshotExportMode) => {
    if (!available || useSnapshotState.getState().busy) {
      return
    }
    const key = mode === 'compatible32' ? 'export32Status' : 'exportStatus'
    useSnapshotState.setState({ busy: true, [key]: { key: 'snapshotExporting' } })
    try {
      const { exportAndSaveSnapshot } = await import('../../services/chat/snapshot/service.js')
      const record = await exportAndSaveSnapshot(reportSnapshotProgress(key), mode)
      useSnapshotState.setState({
        [key]:
          record.isAndroid && record.path
            ? { key: 'snapshotExportedWithPath', params: { path: record.path } }
            : { key: 'snapshotExportedBrowser', params: { fileName: record.fileName } },
      })
    } catch (error) {
      useSnapshotState.setState({
        [key]: snapshotErrorStatus(error, 'snapshotExportFailed'),
      })
    } finally {
      useSnapshotState.setState({ busy: false })
    }
  }

  return {
    file,
    busy,
    available,
    importStatus,
    exportStatus,
    export32Status,
    select: setFile,
    cancel: () => setFile(null),
    confirm,
    save,
  }
}

const snapshotActionText = {
  import: ['snapshotImport', 'snapshotImportDescription', 'importStatus'],
  export: ['snapshotExport', 'snapshotExportDescription', 'exportStatus'],
  export32: ['snapshotExport32', 'snapshotExport32Description', 'export32Status'],
} as const

const SnapshotAction = ({
  kind,
  snapshot,
  disabled,
}: {
  kind: keyof typeof snapshotActionText
  snapshot: ReturnType<typeof useSnapshotActions>
  disabled: boolean
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const inputRef = useRef<HTMLInputElement>(null)
  const importing = kind === 'import'
  const compatible = kind === 'export32'
  const [id, descriptionKey, statusKey] = snapshotActionText[kind]
  const label = t(id)
  const description = t(descriptionKey)
  const icon = importing ? <IconUploadOutline14 /> : <IconDownloadOutline16 />
  const actionDisabled = disabled || snapshot.available !== true
  const status: Status =
    snapshot.available === false
      ? { key: 'snapshotStorageUnavailable', error: true }
      : snapshot[statusKey]
  const openFolderLink =
    status?.key === 'snapshotExportedWithPath' ? <OpenExportFolderLink /> : null
  const onClick = () => {
    if (importing) {
      inputRef.current?.click()
    } else {
      void snapshot.save(compatible ? 'compatible32' : 'full')
    }
  }
  const fileInput = importing ? (
    <input
      ref={inputRef}
      type="file"
      accept=".zip,application/zip,application/x-zip-compressed"
      hidden
      onChange={(event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!actionDisabled && file) {
          snapshot.select(file)
        }
      }}
    />
  ) : null

  if (isMobile) {
    return (
      <div className={styles.mobileActionGroup}>
        <MobileActionCard
          dataSettingId={id}
          label={label}
          description={compatible ? undefined : description}
          right={icon}
          disabled={actionDisabled}
          onAction={onClick}
        >
          {fileInput}
        </MobileActionCard>
        {status ? (
          <div className={clsx(styles.mobileCardHint, status.error && styles.mobileCardHintError)}>
            <span role="status">{renderStatusText(t, status)}</span>
            {openFolderLink}
          </div>
        ) : compatible ? (
          <p className={styles.mobileCardHint}>{description}</p>
        ) : null}
      </div>
    )
  }

  return (
    <SettingCell
      dataSettingId={id}
      label={label}
      description={description}
      infoAsModal={!compatible}
      liveStatus
      status={status}
      statusAction={openFolderLink}
      action={
        <>
          <Button
            variant="outlined"
            size="m"
            className={styles.cellButton}
            disabled={actionDisabled}
            onClick={onClick}
          >
            {icon}
            {t(importing ? 'upload' : 'exportAllDownload')}
          </Button>
          {fileInput}
        </>
      }
    />
  )
}

/** 将全部会话及图片导出为 ZIP 文件并下载；导出结果与路径展示在卡片/标题下方 */
const ExportHistory = ({
  disabled,
  embedded = false,
}: {
  disabled: boolean
  embedded?: boolean
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const empty = useChatStore((state) => state.sessions.length === 0)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status>(() => exportRecordStatus(getLastExportRecord()))
  const actionDisabled = disabled || busy || empty

  const onExport = async () => {
    setBusy(true)
    setStatus({ key: 'historyExporting' })
    try {
      const record = await exportAndSaveHistory()
      setStatus(exportRecordStatus(record))
    } catch (error) {
      setStatus(errorStatus('historyExportFailed', error))
    } finally {
      setBusy(false)
    }
  }

  const openFolderLink =
    status?.key === 'historyExportSuccessWithPath' ? <OpenExportFolderLink /> : null

  if (isMobile) {
    const hintText = status
      ? t(status.key, status.reason ? { message: t(status.reason) } : status.params)
      : null

    if (embedded) {
      return (
        <>
          <MobileActionCard
            embedded
            dataSettingId="exportAll"
            label={t('exportAllLabel')}
            description={t('historyExportDescription')}
            disabled={actionDisabled}
            onAction={() => void onExport()}
          />
          {hintText ? (
            <div
              className={clsx(
                styles.mobileEmbeddedHint,
                status?.error && styles.mobileCardHintError
              )}
            >
              <span>{hintText}</span>
              {openFolderLink}
            </div>
          ) : null}
        </>
      )
    }

    return (
      <div className={styles.mobileActionGroup}>
        <MobileActionCard
          dataSettingId="exportAll"
          label={t('exportAllLabel')}
          description={t('historyExportDescription')}
          disabled={actionDisabled}
          onAction={() => void onExport()}
        />
        {hintText ? (
          <div className={clsx(styles.mobileCardHint, status?.error && styles.mobileCardHintError)}>
            <span>{hintText}</span>
            {openFolderLink}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <SettingCell
      dataSettingId="exportAll"
      label={t('exportAllLabel')}
      description={t('historyExportDescription')}
      infoAsModal
      status={status}
      statusAction={openFolderLink}
      action={
        <Button
          variant="outlined"
          size="m"
          className={styles.cellButton}
          disabled={actionDisabled}
          onClick={() => void onExport()}
        >
          <IconDownloadOutline16 />
          {t('exportAllDownload')}
        </Button>
      }
    />
  )
}
