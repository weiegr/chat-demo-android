import clsx from 'clsx'
import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type ClipboardEventHandler,
  type FocusEventHandler,
  type MutableRefObject,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import { flushSync } from 'react-dom'
import {
  IconCameraOutline20,
  IconCheckOutline16,
  IconCloseOutline16,
  IconFolderOutline20,
  IconImageOutline20,
  IconPaperclipOutline16,
  IconPhoneOutline20,
  IconPlusCircleOutline24,
  IconSendOutline16,
  IconStopFill16,
  IconVideoOutline20,
} from '../base/icons.js'
import {
  canTranscribeVideo,
  canUploadVideo,
  resolveModeModel,
  useSettings,
} from '../../services/settings.js'
import { bindImeSettledVar, computeImeShift, getImeMotionState, subscribeImeMotion } from '../../app/imeMotion.js'
import { isLowPerfTier } from '../../app/perfTier.js'
import { useIsMobile } from '../../app/viewport.js'
import { parseUtilityCommand, utilityCommandError } from '../../services/chat/utilityCommands.js'
import { editMessage, editReply, sendMessage, stopReply, useChatStore } from '../../services/chat/store.js'
import {
  addDraftFiles,
  addDraftFilesWithIds,
  EMPTY_DRAFT,
  ensureDraftUploads,
  getDraft,
  getEditDraftKey,
  prepareDraftMessage,
  removeDraftAttachment,
  retryDraftAttachment,
  setDraftText,
  useDrafts,
  type DraftVideoTranscript,
} from '../../services/chat/drafts.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { IconButton } from '../base/IconButton.js'
import { Menu } from '../base/Menu.js'
import { ensureApiKey } from '../settings/settingsDialogState.js'
import { dismissKeyboard, isKeyboardOpen } from '../sider/mobileSiderState.js'
import { DragMask, useFileDrop } from './DragMask.js'
import { showToast } from '../base/toastState.js'
import { ACCEPT, useUploads } from '../../services/attachments.js'
import { AUDIO_ACCEPT, canAttachAudio, MAX_AUDIO_SECONDS } from '../../services/audio/format.js'
import {
  cancelUserEdit,
  removeUserEditExistingFile,
  useUserEdit,
  type ActiveUserEdit,
} from '../messages/userEditState.js'
import { ChatModeToggles } from './ChatModeToggles.js'
import { notifyAttachMotion, readElementTranslateY } from './attachMotion.js'
import { ChatTextarea } from './ChatTextarea.js'
import { DraftAttachments } from './DraftAttachments.js'
import { SlashCommands } from './SlashCommands.js'
import { useAudioInput } from './useAudioInput.js'
import { useVoiceInput } from './useVoiceInput.js'
import { useVideoInput } from './useVideoInput.js'
import { VoiceButton, VoiceInputSurface } from './VoiceButton.js'
import { useTranslate } from '../../i18n/index.js'
import styles from './ChatInput.module.css'

interface RecentPhotoItem {
  id: string
  name: string
  mimeType: string
  url: string
  thumb: string
}

type PickerMode = 'camera' | 'gallery' | 'file' | 'video'

interface AndroidMediaBridge {
  setNextPickerMode?: (mode: PickerMode) => void
  hasGalleryPermission?: () => boolean
  requestGalleryPermission?: () => void
  requestRecentPhotos?: (limit: number) => void
  getKeyboardHeightCss?: () => number
}

const getAndroidHost = (): AndroidMediaBridge | undefined =>
  (window as Window & { AndroidHost?: AndroidMediaBridge }).AndroidHost

const RECENT_PHOTOS_LIMIT = 10
const ATTACH_OPEN_DURATION_MS = 310
const ATTACH_OPEN_DURATION_LOW_MS = 220
const ATTACH_CLOSE_DURATION_MS = 235
const ATTACH_CLOSE_DURATION_LOW_MS = 180
const ATTACH_OPEN_EASING = 'cubic-bezier(0.24, 0.96, 0.36, 1)'
const ATTACH_CLOSE_EASING = 'cubic-bezier(0.32, 0.76, 0.16, 1)'

type AttachPhase = 'closed' | 'opening' | 'open' | 'closing' | 'from-ime'

interface DeferredHandle {
  promise: Promise<void>
  resolve: () => void
}

const createDeferred = (): DeferredHandle => {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

const clearAttachRootStyles = (root: HTMLDivElement | null) => {
  if (!root) {
    return
  }
  delete root.dataset.attachAnimating
  root.style.removeProperty('transform')
  root.style.removeProperty('transition')
  root.style.removeProperty('will-change')
  root.style.removeProperty('--attach-open-duration')
  root.style.removeProperty('--attach-close-duration')
}

/** 输入框：自适应高度的文本框 + 文件 + 深度思考与智能搜索开关 + 语音输入 + 发送 / 停止 */
type ChatInputProps = {
  sessionId: string | null
  onStartCall?: (sessionId: string | null) => void
  cameraShortcutRef?: Ref<() => void>
  controlsParallaxRef?: MutableRefObject<HTMLDivElement | null>
  onParallaxPauseChange?: (paused: boolean) => void
}

export const ChatInput = memo(function ChatInput({
  sessionId,
  onStartCall,
  cameraShortcutRef,
  controlsParallaxRef,
  onParallaxPauseChange,
}: ChatInputProps) {
  const activeEdit = useUserEdit((state) =>
    sessionId !== null && state.active?.sessionId === sessionId ? state.active : null
  )
  // 切换目标时释放录音、转写和 DOM 状态；文字与附件由草稿服务保留。
  const key = activeEdit
    ? getEditDraftKey(activeEdit.sessionId, activeEdit.messageId)
    : sessionId === null
      ? 'new'
      : `session:${sessionId}`
  return (
    <Input
      key={key}
      sessionId={sessionId}
      activeEdit={activeEdit}
      onStartCall={onStartCall}
      cameraShortcutRef={cameraShortcutRef}
      controlsParallaxRef={controlsParallaxRef}
      onParallaxPauseChange={onParallaxPauseChange}
    />
  )
})

/**
 * 独立订阅当前草稿文本：连续打字只重渲染文本框自身，
 * 避免外层 1000+ 行 Input 及其附件/模式栏/隐藏面板随每次按键整棵重渲染。
 */
const DraftTextarea = memo(function DraftTextarea({
  draftKey,
  inputRef,
  ariaLabel,
  autoFocus,
  disabled,
  onSend,
  onFocus,
  onBlur,
  onPaste,
  children,
}: {
  draftKey: string | null
  inputRef: RefObject<HTMLTextAreaElement>
  ariaLabel?: string
  autoFocus?: boolean
  disabled?: boolean
  onSend: () => void
  onFocus: FocusEventHandler<HTMLTextAreaElement>
  onBlur: FocusEventHandler<HTMLTextAreaElement>
  onPaste: ClipboardEventHandler<HTMLTextAreaElement>
  children?: ReactNode
}) {
  const value = useDrafts((state) => state.drafts.get(draftKey)?.text ?? '')
  const handleTextChange = useCallback(
    (next: string) => setDraftText(draftKey, next),
    [draftKey]
  )
  return (
    <ChatTextarea
      inputRef={inputRef}
      value={value}
      ariaLabel={ariaLabel}
      autoFocus={autoFocus}
      disabled={disabled}
      onTextChange={handleTextChange}
      onSend={onSend}
      onFocus={onFocus}
      onBlur={onBlur}
      onPaste={onPaste}
    >
      {children}
    </ChatTextarea>
  )
})

const Input = ({
  sessionId,
  onStartCall,
  cameraShortcutRef,
  controlsParallaxRef,
  onParallaxPauseChange,
  activeEdit,
}: ChatInputProps & { activeEdit: ActiveUserEdit | null }) => {
  const t = useTranslate()
  const userEdit = activeEdit?.kind === 'user' ? activeEdit : null
  const replyEdit = activeEdit?.kind === 'assistant' ? activeEdit : null
  const draftKey = activeEdit
    ? getEditDraftKey(activeEdit.sessionId, activeEdit.messageId)
    : sessionId
  const hasText = useDrafts((state) => Boolean(state.drafts.get(draftKey)?.text.trim()))
  const replyCanSave = useDrafts((state) => {
    if (!replyEdit) {
      return false
    }
    const text = state.drafts.get(draftKey)?.text ?? ''
    return Boolean(text.trim()) && text !== replyEdit.originalText
  })
  const attachments = useDrafts(
    (state) => state.drafts.get(draftKey)?.attachments ?? EMPTY_DRAFT.attachments
  )
  const draftVideo = useDrafts((state) => state.drafts.get(draftKey)?.video)
  const globalMode = useSettings((state) => state.chatMode)
  const rpModel = useSettings((state) => state.rpModel)
  const sessionMode = useChatStore((state) =>
    sessionId !== null ? (state.sessionCache[sessionId]?.mode ?? 'fast') : null
  )
  const sessionRpModel = useChatStore((state) =>
    sessionId === null ? undefined : state.sessionCache[sessionId]?.rpModel
  )
  const activeMode = sessionMode ?? globalMode
  const activeModel = resolveModeModel(activeMode, sessionRpModel ?? rpModel)
  const useOcrModel = activeModel === 'deepseek-v4-pro'
  const videoAllowed = useSettings((settings) => canUploadVideo(activeMode, settings))
  const videoAudioEnabled = useSettings((settings) => canTranscribeVideo(activeMode, settings))
  const video = useVideoInput(draftKey, sessionId)
  const audioAllowed = canAttachAudio(activeMode)
  const audio = useAudioInput(draftKey, sessionId)
  const audioBlocked =
    !audioAllowed &&
    (attachments.some((file) => file.audio) || userEdit?.files.some((file) => file.audio))
  const audioInputFailure =
    audio.failure && attachments.some((item) => item.id === audio.failure?.id)
      ? audio.failure
      : null
  const videoBlocked = !videoAllowed && Boolean(draftVideo)
  const videoAudioFailed =
    videoAudioEnabled && draftVideo && video.audioFailureId === draftVideo.id
  const draftOptions = { useOcrModel, videoAllowed, audioAllowed, existingFiles: userEdit?.files }

  useEffect(() => {
    if (!useOcrModel && attachments.length > 0) {
      ensureDraftUploads(draftKey, useSettings.getState().apiKey ?? '', false)
    }
  }, [useOcrModel, attachments.length, draftKey])

  const draftReady = useUploads(
    (state) =>
      prepareDraftMessage(
        { text: hasText ? 'x' : '', attachments, video: draftVideo },
        state.tasks,
        draftOptions
      ) !== null
  )
  const streaming = useChatStore(
    (state) => sessionId !== null && Object.hasOwn(state.streaming, sessionId)
  )
  const switching = useChatStore(
    (state) => sessionId !== null && Object.hasOwn(state.modeSwitching, sessionId)
  )
  const importingHistory = useChatStore((state) => state.importingHistory)
  const isMobile = useIsMobile()
  const rootRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const cameraInputRef = useRef<HTMLInputElement>(null)
  const videoInputRef = useRef<HTMLInputElement>(null)
  const albumInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    if (!isMobile) {
      return
    }
    return bindImeSettledVar(rootRef.current)
  }, [isMobile])
  const mountedRef = useRef(false)
  const attachPanelRef = useRef<HTMLDivElement>(null)
  const attachPanelInnerRef = useRef<HTMLDivElement>(null)
  const trailingSlotRef = useRef<HTMLDivElement>(null)
  const attachDismissCleanupRef = useRef<(() => void) | null>(null)
  const attachMotionCleanupRef = useRef<(() => void) | null>(null)
  const attachPrewarmTimerRef = useRef<number | null>(null)
  const attachOpenHeightRef = useRef(0)
  const attachInterruptStartLiftRef = useRef<number | null>(null)
  const attachOpenDoneRef = useRef<DeferredHandle | null>(null)
  const attachFromImeActiveRef = useRef(false)
  const [attachMenuOpen, setAttachMenuOpen] = useState(false)
  const [attachPhase, setAttachPhase] = useState<AttachPhase>('closed')
  const attachPhaseRef = useRef<AttachPhase>('closed')
  attachPhaseRef.current = attachPhase
  const [attachDismissMode, setAttachDismissMode] = useState<'idle' | 'to-ime' | 'to-ime-overlay'>(
    'idle'
  )
  const attachDismissModeRef = useRef<'idle' | 'to-ime' | 'to-ime-overlay'>('idle')
  attachDismissModeRef.current = attachDismissMode
  const [inputFocused, setInputFocused] = useState(false)
  const [desktopAttachMenuOpen, setDesktopAttachMenuOpen] = useState(false)
  const [galleryGranted, setGalleryGranted] = useState(
    () => isMobile && (getAndroidHost()?.hasGalleryPermission?.() ?? false)
  )
  const [recentPhotos, setRecentPhotos] = useState<RecentPhotoItem[] | null>(null)
  const [pendingPhotoId, setPendingPhotoId] = useState<string | null>(null)
  const [mediaAttachmentMap, setMediaAttachmentMap] = useState<Record<string, string>>({})

  useLayoutEffect(() => {
    const panel = attachPanelRef.current
    const inner = attachPanelInnerRef.current
    if (!panel || !inner) {
      return
    }
    // 内容以自然高度排版；仅在非动画态同步固有高度，避免 FLIP 动画期多余样式写入。
    const observer = new ResizeObserver(() => {
      if (
        attachPhaseRef.current === 'opening' ||
        attachPhaseRef.current === 'closing' ||
        attachPhaseRef.current === 'from-ime' ||
        attachFromImeActiveRef.current
      ) {
        return
      }
      const height = inner.offsetHeight
      panel.style.setProperty('--attach-content-height', `${height}px`)
      if (attachPhaseRef.current === 'open' && height > 0) {
        attachOpenHeightRef.current = height
      }
    })
    observer.observe(inner, { box: 'border-box' })
    return () => observer.disconnect()
  }, [isMobile])

  const resolveAttachOpenDone = useCallback(() => {
    const done = attachOpenDoneRef.current
    if (done) {
      attachOpenDoneRef.current = null
      done.resolve()
    }
  }, [])

  const clearPrewarmTimer = useCallback(() => {
    if (attachPrewarmTimerRef.current !== null) {
      window.clearTimeout(attachPrewarmTimerRef.current)
      attachPrewarmTimerRef.current = null
    }
  }, [])

  const stopAttachMotion = useCallback(
    (notifyEnd = true, settledOpen = false) => {
      clearPrewarmTimer()
      attachFromImeActiveRef.current = false
      attachMotionCleanupRef.current?.()
      attachMotionCleanupRef.current = null
      attachInterruptStartLiftRef.current = null
      clearAttachRootStyles(rootRef.current)
      resolveAttachOpenDone()
      if (notifyEnd) {
        notifyAttachMotion({ phase: 'end', settledOpen })
      }
    },
    [clearPrewarmTimer, resolveAttachOpenDone]
  )

  const prewarmAttachMotion = useCallback(() => {
    if (!isMobile || attachMenuOpen || prefersReducedMotion()) {
      return
    }
    const root = rootRef.current
    if (!root) {
      return
    }
    root.style.willChange = 'transform'
    notifyAttachMotion({ phase: 'prewarm' })
    clearPrewarmTimer()
    attachPrewarmTimerRef.current = window.setTimeout(() => {
      attachPrewarmTimerRef.current = null
      if (attachPhaseRef.current === 'closed') {
        rootRef.current?.style.removeProperty('will-change')
      }
    }, 450)
  }, [isMobile, attachMenuOpen, clearPrewarmTimer])

  const clearAttachToImeStyles = (panel: HTMLDivElement | null) => {
    if (!panel) {
      return
    }
    panel.style.removeProperty('--attach-start-h')
    panel.style.removeProperty('--attach-start-vh')
    panel.style.removeProperty('--attach-ime-ratio')
    panel.style.removeProperty('height')
    panel.style.removeProperty('transition')
  }

  const cancelAttachToIme = useCallback(() => {
    attachDismissCleanupRef.current?.()
    attachDismissCleanupRef.current = null
    clearAttachToImeStyles(attachPanelRef.current)
    setAttachDismissMode('idle')
  }, [])

  const openAttachMenu = useCallback(() => {
    cancelAttachToIme()
    if (!isMobile || prefersReducedMotion()) {
      stopAttachMotion(true, true)
      setAttachMenuOpen(true)
      setAttachPhase('open')
      return
    }
    if (attachPhaseRef.current === 'opening' || attachPhaseRef.current === 'open') {
      return
    }
    const wasClosing = attachPhaseRef.current === 'closing'
    const startLift = wasClosing ? Math.max(0, -readElementTranslateY(rootRef.current)) : 0
    attachMotionCleanupRef.current?.()
    attachMotionCleanupRef.current = null
    attachInterruptStartLiftRef.current = startLift
    resolveAttachOpenDone()
    attachOpenDoneRef.current = createDeferred()
    notifyAttachMotion({ phase: 'before-open', interrupted: wasClosing })
    setAttachMenuOpen(true)
    setAttachPhase('opening')
  }, [cancelAttachToIme, isMobile, resolveAttachOpenDone, stopAttachMotion])

  const closeAttachMenu = useCallback(
    (immediate = false) => {
      cancelAttachToIme()
      if (immediate || !isMobile || prefersReducedMotion()) {
        stopAttachMotion(true, false)
        setAttachMenuOpen(false)
        setAttachPhase('closed')
        return
      }
      if (attachPhaseRef.current === 'closed' || attachPhaseRef.current === 'closing') {
        return
      }
      const wasSettledOpen = attachPhaseRef.current === 'open'
      const height = attachPanelRef.current?.offsetHeight || attachOpenHeightRef.current
      if (height <= 0) {
        stopAttachMotion(true, false)
        setAttachMenuOpen(false)
        setAttachPhase('closed')
        return
      }
      attachOpenHeightRef.current = height
      const startLift = wasSettledOpen
        ? height
        : Math.max(0, -readElementTranslateY(rootRef.current))
      attachFromImeActiveRef.current = false
      attachMotionCleanupRef.current?.()
      attachMotionCleanupRef.current = null
      attachInterruptStartLiftRef.current = startLift
      resolveAttachOpenDone()
      notifyAttachMotion({
        phase: 'before-close',
        height,
        interrupted: !wasSettledOpen,
      })
      setAttachMenuOpen(false)
      setAttachPhase('closing')
    },
    [cancelAttachToIme, isMobile, resolveAttachOpenDone, stopAttachMotion]
  )

  const openAttachFromKeyboard = useCallback(
    (startShift: number) => {
      cancelAttachToIme()
      clearPrewarmTimer()
      attachMotionCleanupRef.current?.()
      attachMotionCleanupRef.current = null
      attachInterruptStartLiftRef.current = null
      resolveAttachOpenDone()
      attachOpenDoneRef.current = createDeferred()

      notifyAttachMotion({ phase: 'from-ime-prepare', height: 0 })
      flushSync(() => {
        setAttachMenuOpen(true)
        setAttachPhase('from-ime')
      })

      const root = rootRef.current
      const panel = attachPanelRef.current
      const inner = attachPanelInnerRef.current
      const height = inner?.offsetHeight ?? 0
      if (panel) {
        panel.style.setProperty('--attach-content-height', `${height}px`)
      }
      attachOpenHeightRef.current = height
      if (!root || !panel || height <= 0 || prefersReducedMotion()) {
        setAttachPhase('open')
        stopAttachMotion(true, true)
        return
      }

      attachFromImeActiveRef.current = true
      root.dataset.attachAnimating = 'from-ime'
      root.style.transition = 'none'
      root.style.willChange = 'transform'
      root.style.transform = 'translate3d(0, 0, 0)'
      notifyAttachMotion({ phase: 'from-ime-hold', height })

      let effectiveStartShift = startShift
      let seenProgress = false
      let lastProgress = 0
      let settling = false
      let finished = false
      let noImeTimer = 0
      let settleTimer = 0
      let collapseTimer = 0
      let unsubscribeIme: (() => void) | null = null

      const cleanupListeners = () => {
        window.clearTimeout(noImeTimer)
        window.clearTimeout(settleTimer)
        unsubscribeIme?.()
        unsubscribeIme = null
      }

      const cleanupAll = () => {
        cleanupListeners()
        window.clearTimeout(collapseTimer)
        root.removeEventListener('transitionend', onSettleTransitionEnd)
      }

      const finish = () => {
        if (finished) {
          return
        }
        finished = true
        attachFromImeActiveRef.current = false
        cleanupAll()
        flushSync(() => {
          setAttachPhase('open')
        })
        clearAttachRootStyles(rootRef.current)
        resolveAttachOpenDone()
        notifyAttachMotion({ phase: 'end', settledOpen: true })
        attachMotionCleanupRef.current = null
      }

      const onSettleTransitionEnd = (event: TransitionEvent) => {
        if (event.target === root && event.propertyName === 'transform') {
          finish()
        }
      }

      const smoothSettleToOpen = (durationMs: number, easing: string) => {
        if (finished || settling) {
          return
        }
        settling = true
        cleanupListeners()
        if (Math.abs(readElementTranslateY(root) + height) <= 0.5) {
          finish()
          return
        }
        void root.offsetHeight
        root.style.willChange = 'transform'
        root.style.transition = `transform ${durationMs}ms ${easing}`
        root.style.transform = `translate3d(0, ${(-height).toFixed(2)}px, 0)`
        notifyAttachMotion({ phase: 'from-ime-settle', height, durationMs, easing })
        root.addEventListener('transitionend', onSettleTransitionEnd)
        collapseTimer = window.setTimeout(finish, durationMs + 50)
      }

      unsubscribeIme = subscribeImeMotion((phase, ime) => {
        if (finished || settling) {
          return
        }
        if (phase === 'prepare') {
          window.clearTimeout(noImeTimer)
          return
        }
        if (phase === 'start') {
          window.clearTimeout(noImeTimer)
          if (ime.shift > effectiveStartShift) {
            effectiveStartShift = ime.shift
          }
          window.clearTimeout(settleTimer)
          settleTimer = window.setTimeout(
            () => smoothSettleToOpen(160, ATTACH_OPEN_EASING),
            ime.durationMs + 220
          )
          return
        }
        if (phase === 'progress') {
          seenProgress = true
          window.clearTimeout(noImeTimer)
          if (ime.shift > effectiveStartShift) {
            effectiveStartShift = ime.shift
          }
          const progress =
            effectiveStartShift > 0.5
              ? Math.min(1, Math.max(0, 1 - ime.shift / effectiveStartShift))
              : 1
          lastProgress = progress
          const lift = height * progress
          root.style.transform =
            lift > 0.05 ? `translate3d(0, ${(-lift).toFixed(2)}px, 0)` : ''
          notifyAttachMotion({
            phase: 'from-ime-progress',
            progress,
            shift: ime.shift,
            startShift: effectiveStartShift,
          })
          return
        }
        if (phase === 'end') {
          if (ime.smoothSettle && lastProgress < 0.98) {
            smoothSettleToOpen(180, 'cubic-bezier(0.22, 1, 0.36, 1)')
            return
          }
          if (!seenProgress && ime.settled > 0.5) {
            smoothSettleToOpen(200, ATTACH_OPEN_EASING)
            return
          }
          finish()
        }
      })

      noImeTimer = window.setTimeout(() => {
        if (!finished && !settling) {
          smoothSettleToOpen(220, ATTACH_OPEN_EASING)
        }
      }, 320)

      attachMotionCleanupRef.current = () => {
        finished = true
        attachFromImeActiveRef.current = false
        cleanupAll()
      }
    },
    [cancelAttachToIme, clearPrewarmTimer, resolveAttachOpenDone, stopAttachMotion]
  )

  useLayoutEffect(() => {
    if (attachPhase !== 'opening' && attachPhase !== 'closing') {
      return
    }
    clearPrewarmTimer()
    const root = rootRef.current
    const panel = attachPanelRef.current
    const inner = attachPanelInnerRef.current
    if (!root || !panel || !inner) {
      const opening = attachPhase === 'opening'
      setAttachPhase(opening ? 'open' : 'closed')
      stopAttachMotion(true, opening)
      return
    }

    if (attachPhase === 'opening') {
      const height = inner.offsetHeight
      panel.style.setProperty('--attach-content-height', `${height}px`)
      attachOpenHeightRef.current = height
      if (height <= 0 || prefersReducedMotion()) {
        setAttachPhase('open')
        stopAttachMotion(true, true)
        return
      }
      const durationMs = isLowPerfTier() ? ATTACH_OPEN_DURATION_LOW_MS : ATTACH_OPEN_DURATION_MS
      const startLift = Math.min(height, Math.max(0, attachInterruptStartLiftRef.current ?? 0))
      attachInterruptStartLiftRef.current = null

      root.style.setProperty('--attach-open-duration', `${durationMs}ms`)
      root.style.transition = 'none'
      root.style.willChange = 'transform'
      root.style.transform = `translate3d(0, ${(-startLift).toFixed(2)}px, 0)`
      root.dataset.attachAnimating = 'opening'
      notifyAttachMotion({
        phase: 'open-start',
        height,
        startLift,
        durationMs,
        easing: ATTACH_OPEN_EASING,
      })

      void root.offsetHeight
      root.style.transition = `transform ${durationMs}ms ${ATTACH_OPEN_EASING}`
      root.style.transform = `translate3d(0, ${(-height).toFixed(2)}px, 0)`

      let done = false
      let fallbackTimer = 0
      const finishOpen = () => {
        if (done) {
          return
        }
        done = true
        window.clearTimeout(fallbackTimer)
        root.removeEventListener('transitionend', onTransitionEnd)
        attachMotionCleanupRef.current = null
        flushSync(() => {
          setAttachPhase('open')
        })
        stopAttachMotion(true, true)
      }
      const onTransitionEnd = (event: TransitionEvent) => {
        if (event.target === root && event.propertyName === 'transform') {
          finishOpen()
        }
      }
      root.addEventListener('transitionend', onTransitionEnd)
      fallbackTimer = window.setTimeout(finishOpen, durationMs + 50)
      attachMotionCleanupRef.current = () => {
        done = true
        window.clearTimeout(fallbackTimer)
        root.removeEventListener('transitionend', onTransitionEnd)
      }
      return
    }

    const height = panel.offsetHeight || attachOpenHeightRef.current
    if (height <= 0 || prefersReducedMotion()) {
      setAttachPhase('closed')
      stopAttachMotion(true, false)
      return
    }
    const durationMs = isLowPerfTier() ? ATTACH_CLOSE_DURATION_LOW_MS : ATTACH_CLOSE_DURATION_MS
    const startLift = Math.min(height, Math.max(0, attachInterruptStartLiftRef.current ?? height))
    attachInterruptStartLiftRef.current = null

    root.style.setProperty('--attach-close-duration', `${durationMs}ms`)
    root.style.transition = 'none'
    root.style.willChange = 'transform'
    root.style.transform = `translate3d(0, ${(-startLift).toFixed(2)}px, 0)`
    root.dataset.attachAnimating = 'closing'
    notifyAttachMotion({
      phase: 'close-start',
      height,
      startLift,
      durationMs,
      easing: ATTACH_CLOSE_EASING,
    })

    void root.offsetHeight
    root.style.transition = `transform ${durationMs}ms ${ATTACH_CLOSE_EASING}`
    root.style.transform = 'translate3d(0, 0, 0)'

    let done = false
    let fallbackTimer = 0
    const finishClose = () => {
      if (done) {
        return
      }
      done = true
      window.clearTimeout(fallbackTimer)
      root.removeEventListener('transitionend', onTransitionEnd)
      attachMotionCleanupRef.current = null
      flushSync(() => {
        setAttachPhase('closed')
      })
      stopAttachMotion(true, false)
    }
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === root && event.propertyName === 'transform') {
        finishClose()
      }
    }
    root.addEventListener('transitionend', onTransitionEnd)
    fallbackTimer = window.setTimeout(finishClose, durationMs + 50)
    attachMotionCleanupRef.current = () => {
      done = true
      window.clearTimeout(fallbackTimer)
      root.removeEventListener('transitionend', onTransitionEnd)
    }
  }, [attachPhase, clearPrewarmTimer, stopAttachMotion])

  /**
   * 附件菜单打开时点击文本框切输入法：
   * - Android 原生端：瞬间将附件菜单切为脱离文档流的浮层原地淡出，同时以纯 GPU translate3d
   *   锁定输入框/欢迎区/消息区位置，并按原生 imeMotion 逐帧进度同步消解补偿，零重排零弹跳。
   * - 普通移动浏览器：外层高度由 CSS calc() 与视口高度在同一 Layout Pass 内耦合收拢。
   */
  const dismissAttachToKeyboard = useCallback(() => {
    if (attachDismissModeRef.current !== 'idle') {
      return
    }
    const root = rootRef.current
    const panel = attachPanelRef.current
    const panelHeight = panel?.getBoundingClientRect().height ?? 0
    const fromFloating =
      attachPhaseRef.current === 'opening' ||
      attachPhaseRef.current === 'closing' ||
      attachPhaseRef.current === 'from-ime' ||
      attachFromImeActiveRef.current
    const visualHeight = fromFloating
      ? Math.max(0, -readElementTranslateY(root))
      : panelHeight

    if (!root || !panel || visualHeight <= 0.5 || prefersReducedMotion()) {
      stopAttachMotion(true, false)
      setAttachMenuOpen(false)
      setAttachPhase('closed')
      return
    }

    const androidHost = getAndroidHost()
    const hasNativeHost = Boolean(androidHost)

    if (hasNativeHost) {
      clearPrewarmTimer()
      attachFromImeActiveRef.current = false
      attachMotionCleanupRef.current?.()
      attachMotionCleanupRef.current = null
      attachInterruptStartLiftRef.current = null
      resolveAttachOpenDone()
      attachDismissCleanupRef.current?.()
      attachDismissCleanupRef.current = null

      panel.style.setProperty('--attach-start-h', `${panelHeight.toFixed(2)}px`)
      notifyAttachMotion({ phase: 'to-ime-prepare', height: visualHeight, fromFloating })

      flushSync(() => {
        setAttachDismissMode('to-ime-overlay')
        setAttachMenuOpen(false)
        setAttachPhase('closed')
      })

      root.dataset.attachAnimating = 'to-ime'
      root.style.transition = 'none'
      root.style.willChange = 'transform'
      root.style.transform = `translate3d(0, ${(-visualHeight).toFixed(2)}px, 0)`
      notifyAttachMotion({ phase: 'to-ime-hold', height: visualHeight, fromFloating })

      let targetShift = Math.max(
        computeImeShift(androidHost?.getKeyboardHeightCss?.() ?? 0),
        visualHeight
      )
      let seenProgress = false
      let lastProgress = 0
      let settling = false
      let finished = false
      let noImeTimer = 0
      let settleTimer = 0
      let collapseTimer = 0
      let unsubscribeIme: (() => void) | null = null

      const cleanupListeners = () => {
        window.clearTimeout(noImeTimer)
        window.clearTimeout(settleTimer)
        unsubscribeIme?.()
        unsubscribeIme = null
      }

      const cleanupAll = () => {
        cleanupListeners()
        window.clearTimeout(collapseTimer)
        root.removeEventListener('transitionend', onSettleTransitionEnd)
      }

      const finish = () => {
        if (finished) {
          return
        }
        finished = true
        cleanupAll()
        clearAttachToImeStyles(panel)
        clearAttachRootStyles(rootRef.current)
        setAttachDismissMode('idle')
        notifyAttachMotion({ phase: 'end', settledOpen: false })
        attachDismissCleanupRef.current = null
      }

      const onSettleTransitionEnd = (event: TransitionEvent) => {
        if (event.target === root && event.propertyName === 'transform') {
          finish()
        }
      }

      const smoothSettleToZero = (durationMs: number, easing: string) => {
        if (finished || settling) {
          return
        }
        settling = true
        cleanupListeners()
        if (Math.abs(readElementTranslateY(root)) <= 0.5) {
          finish()
          return
        }
        void root.offsetHeight
        root.style.willChange = 'transform'
        root.style.transition = `transform ${durationMs}ms ${easing}`
        root.style.transform = 'translate3d(0, 0, 0)'
        notifyAttachMotion({ phase: 'to-ime-settle', durationMs, easing })
        root.addEventListener('transitionend', onSettleTransitionEnd)
        collapseTimer = window.setTimeout(finish, durationMs + 50)
      }

      unsubscribeIme = subscribeImeMotion((phase, ime) => {
        if (finished || settling) {
          return
        }
        if (phase === 'prepare') {
          window.clearTimeout(noImeTimer)
          return
        }
        if (phase === 'start') {
          if (!ime.opening) {
            smoothSettleToZero(180, ATTACH_CLOSE_EASING)
            return
          }
          window.clearTimeout(noImeTimer)
          if (ime.targetRaise > 0) {
            targetShift = computeImeShift(ime.targetRaise)
          }
          window.clearTimeout(settleTimer)
          settleTimer = window.setTimeout(
            () => smoothSettleToZero(140, ATTACH_CLOSE_EASING),
            ime.durationMs + 220
          )
          return
        }
        if (phase === 'progress') {
          seenProgress = true
          window.clearTimeout(noImeTimer)
          if (targetShift <= 0.5 && ime.shift > 0.5) {
            targetShift = Math.max(ime.shift, visualHeight)
          }
          const progress =
            targetShift > 0.5 ? Math.min(1, Math.max(0, ime.shift / targetShift)) : 1
          lastProgress = progress
          const offset = visualHeight * (1 - progress)
          root.style.transform =
            offset > 0.05 ? `translate3d(0, ${(-offset).toFixed(2)}px, 0)` : ''
          notifyAttachMotion({
            phase: 'to-ime-progress',
            progress,
            shift: ime.shift,
            targetShift,
          })
          return
        }
        if (phase === 'end') {
          if (ime.smoothSettle && lastProgress < 0.98) {
            smoothSettleToZero(180, 'cubic-bezier(0.22, 1, 0.36, 1)')
            return
          }
          if (!seenProgress && ime.settled <= 0.5) {
            smoothSettleToZero(180, ATTACH_CLOSE_EASING)
            return
          }
          finish()
        }
      })

      noImeTimer = window.setTimeout(() => {
        if (!finished && !settling) {
          smoothSettleToZero(200, ATTACH_CLOSE_EASING)
        }
      }, 340)

      attachDismissCleanupRef.current = () => {
        finished = true
        cleanupAll()
        clearAttachRootStyles(rootRef.current)
        notifyAttachMotion({ phase: 'end' })
      }
      return
    }

    stopAttachMotion(true)
    setAttachPhase('closed')
    cancelAttachToIme()
    const getCurrentHeight = () => window.visualViewport?.height ?? window.innerHeight
    const startHeight = getCurrentHeight()
    const expectedRaise = Math.max(panelHeight + 48, Math.round(startHeight * 0.36))
    const ratio = Math.min(0.95, panelHeight / expectedRaise)

    panel.style.setProperty('--attach-start-h', `${panelHeight}px`)
    panel.style.setProperty('--attach-start-vh', `${startHeight}px`)
    panel.style.setProperty('--attach-ime-ratio', ratio.toFixed(4))
    setAttachDismissMode('to-ime')
    setAttachMenuOpen(false)

    let finished = false
    let fallingBack = false
    let noImeTimer = 0
    let settleTimer = 0
    let collapseTimer = 0

    const finish = () => {
      if (finished) {
        return
      }
      finished = true
      cleanupAll()
      clearAttachToImeStyles(panel)
      // 交还关闭态时避免从键盘接管的高度再补一段 CSS 退场动画。
      panel.style.transition = 'none'
      setAttachDismissMode('idle')
      attachDismissCleanupRef.current = null
    }

    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === panel && event.propertyName === 'height') {
        finish()
      }
    }

    const cleanupListeners = () => {
      window.clearTimeout(noImeTimer)
      window.clearTimeout(settleTimer)
      window.visualViewport?.removeEventListener('resize', onViewportChange)
      window.removeEventListener('resize', onViewportChange)
    }

    const cleanupAll = () => {
      cleanupListeners()
      window.clearTimeout(collapseTimer)
      panel.removeEventListener('transitionend', onTransitionEnd)
    }

    // 兜底收尾：当无软键盘弹起（如物理键盘）或键盘过矮留有残余高度时平滑收至 0
    const collapseRemaining = (durationMs: number) => {
      if (finished || fallingBack) {
        return
      }
      const remaining = panel.getBoundingClientRect().height
      if (remaining <= 2) {
        finish()
        return
      }
      fallingBack = true
      cleanupListeners()
      panel.style.height = `${remaining}px`
      void panel.getBoundingClientRect()
      panel.style.transition = `height ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`
      panel.style.height = '0px'
      panel.addEventListener('transitionend', onTransitionEnd)
      collapseTimer = window.setTimeout(finish, durationMs + 40)
    }

    const onViewportChange = () => {
      const raised = startHeight - getCurrentHeight()
      if (raised > 4) {
        window.clearTimeout(noImeTimer)
        window.clearTimeout(settleTimer)
        settleTimer = window.setTimeout(() => collapseRemaining(100), 180)
      }
    }

    window.visualViewport?.addEventListener('resize', onViewportChange)
    window.addEventListener('resize', onViewportChange)

    // 若长时间无软键盘弹起（如外接硬件键盘或桌面模拟器），温和收拢占位高度
    noImeTimer = window.setTimeout(() => {
      if (!finished && !fallingBack) {
        collapseRemaining(160)
      }
    }, 180)

    attachDismissCleanupRef.current = () => {
      finished = true
      cleanupAll()
    }
  }, [cancelAttachToIme, clearPrewarmTimer, resolveAttachOpenDone, stopAttachMotion])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(
    () => () => {
      cancelAttachToIme()
      stopAttachMotion(true)
    },
    [cancelAttachToIme, stopAttachMotion]
  )

  const editingId = activeEdit?.messageId
  useEffect(() => {
    if (!editingId) {
      return
    }
    closeAttachMenu(true)
    const textarea = textareaRef.current
    if (textarea) {
      textarea.focus({ preventScroll: true })
      const len = textarea.value.length
      textarea.setSelectionRange(len, len)
      textarea.scrollTop = textarea.scrollHeight
    }
  }, [editingId, closeAttachMenu])

  useEffect(() => {
    const host = getAndroidHost()
    if (!isMobile || !host?.requestRecentPhotos) {
      return
    }
    let revision = 0
    const handleRecentPhotos = async (event: Event) => {
      const result = (event as CustomEvent<{ granted: boolean; photos: RecentPhotoItem[] }>).detail
      if (!attachMenuOpen || document.hidden || !Array.isArray(result?.photos)) {
        return
      }
      const { granted, photos } = result
      const current = ++revision
      setGalleryGranted(granted)
      // 照片列表先就绪；首次缩略图的解码与纹理上传留到面板展开后。
      if (photos.length > 0 && attachOpenDoneRef.current) {
        await attachOpenDoneRef.current.promise
      }
      if (current === revision && !document.hidden) {
        setRecentPhotos(photos)
      }
    }
    const refresh = () => host.requestRecentPhotos?.(RECENT_PHOTOS_LIMIT)
    const onVisibilityChange = () => {
      if (document.hidden) {
        revision++
        setRecentPhotos(null)
      } else if (attachMenuOpen) {
        refresh()
      } else {
        setGalleryGranted(host.hasGalleryPermission?.() ?? false)
      }
    }
    // 先让加号和面板绘制第一帧，再向原生端请求轻量的照片列表。
    let frame = 0
    if (attachMenuOpen) {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(refresh)
      })
    }
    window.addEventListener('android-recent-photos', handleRecentPhotos)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      revision++
      cancelAnimationFrame(frame)
      window.removeEventListener('android-recent-photos', handleRecentPhotos)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [isMobile, attachMenuOpen])

  useEffect(() => {
    if (!isMobile || !attachMenuOpen) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeAttachMenu()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isMobile, attachMenuOpen, closeAttachMenu])

  const acceptFiles = (files: File[]) => {
    if (replyEdit || files.length === 0 || useChatStore.getState().importingHistory || !ensureApiKey()) {
      return
    }
    const error = addDraftFiles(
      draftKey,
      files,
      useSettings.getState().apiKey ?? '',
      useOcrModel,
      audioAllowed
    )
    if (error) {
      showToast(error)
    }
  }
  const handleFilesSelected = (event: ChangeEvent<HTMLInputElement>) => {
    acceptFiles(Array.from(event.target.files ?? []))
    event.target.value = ''
    closeAttachMenu()
  }
  const openPicker = (mode: PickerMode, input: HTMLInputElement | null) => {
    if (!input || (mode === 'video' && !video.canSelect())) {
      return
    }
    if (useChatStore.getState().importingHistory || !ensureApiKey()) {
      return
    }
    if (mode === 'camera') {
      dismissKeyboard()
    }
    if (mode !== 'video' || !video.preparePicker()) {
      getAndroidHost()?.setNextPickerMode?.(mode)
    }
    input.click()
    closeAttachMenu()
  }
  const openCamera = () => openPicker('camera', cameraInputRef.current)
  useImperativeHandle(cameraShortcutRef, () => () => {
    if (activeMode === 'fast' && !replyEdit) {
      openCamera()
    }
  })

  const toggleAttachMenu = () => {
    cancelAttachToIme()
    if (!attachMenuOpen) {
      const ime = getImeMotionState()
      const keyboardShift = Math.max(ime.shift, ime.settled)
      if (
        document.activeElement === textareaRef.current ||
        ime.opening ||
        ime.raise > 0 ||
        keyboardShift > 0.5 ||
        document.documentElement.dataset.imeOpen === 'true'
      ) {
        dismissKeyboard()
      }
      if (isMobile && Boolean(getAndroidHost()) && keyboardShift > 0.5 && !prefersReducedMotion()) {
        openAttachFromKeyboard(keyboardShift)
        return
      }
      openAttachMenu()
      return
    }
    closeAttachMenu()
  }
  const toggleRecentPhoto = async (photo: RecentPhotoItem) => {
    if (useChatStore.getState().importingHistory || !ensureApiKey()) {
      return
    }
    const existingId = mediaAttachmentMap[photo.id]
    if (existingId && attachments.some((item) => item.id === existingId)) {
      removeFile(existingId)
      setMediaAttachmentMap((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([key]) => key !== photo.id))
      )
      return
    }
    if (pendingPhotoId === photo.id) {
      return
    }
    setPendingPhotoId(photo.id)
    try {
      const response = await fetch(photo.url)
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      const blob = await response.blob()
      const file = new File([blob], photo.name || `photo_${photo.id}.jpg`, {
        type: photo.mimeType || blob.type || 'image/jpeg',
      })
      const { error, ids } = addDraftFilesWithIds(
        draftKey,
        [file],
        useSettings.getState().apiKey ?? '',
        useOcrModel
      )
      if (error) {
        showToast(error)
        return
      }
      const createdId = ids[0]
      if (createdId) {
        setMediaAttachmentMap((prev) => ({ ...prev, [photo.id]: createdId }))
      }
    } catch {
      // 若原图已从系统相册删除，刷新最近列表保持缩略图一致
      getAndroidHost()?.requestRecentPhotos?.(RECENT_PHOTOS_LIMIT)
    } finally {
      setPendingPhotoId((current) => (current === photo.id ? null : current))
    }
  }
  const retryFile = useCallback(
    (id: string) => {
      if (!useChatStore.getState().importingHistory && ensureApiKey()) {
        retryDraftAttachment(draftKey, id, useSettings.getState().apiKey ?? '', videoAllowed)
      }
    },
    [draftKey, videoAllowed]
  )
  const removeFile = useCallback(
    (id: string) => {
      if (!useChatStore.getState().importingHistory) {
        removeDraftAttachment(draftKey, id)
      }
    },
    [draftKey]
  )
  const dragging = useFileDrop(acceptFiles)

  /** 转写结果插入到光标处，并把光标移到插入内容之后 */
  const voice = useVoiceInput((transcript) => {
    const textarea = textareaRef.current
    const current = getDraft(draftKey).text
    const start = textarea?.selectionStart ?? current.length
    const end = textarea?.selectionEnd ?? current.length
    setDraftText(draftKey, current.slice(0, start) + transcript + current.slice(end))
    requestAnimationFrame(() => {
      textarea?.focus({ preventScroll: true })
      textarea?.setSelectionRange(start + transcript.length, start + transcript.length)
    })
  })

  // 欢迎页导入后会话 ID 不变，不能依赖卸载取消语音；订阅开始事件也覆盖快速完成的导入。
  const cancelVoice = voice.cancel
  useEffect(
    () =>
      useChatStore.subscribe((state, previous) => {
        if (state.importingHistory && !previous.importingHistory) {
          cancelVoice()
        }
      }),
    [cancelVoice]
  )

  const voiceActive = voice.status !== 'idle'
  const processingAudio =
    audio.status !== null || (video.status !== null && video.status.phase !== 'frames')

  useEffect(() => {
    if (streaming || processingAudio) {
      cancelVoice()
    }
  }, [streaming, processingAudio, cancelVoice])

  const toggleVoiceMode = () => {
    if (voiceActive) {
      // 在这次点击内恢复可聚焦的文本框，让系统键盘直接弹出；麦克风释放延后，避免阻塞弹键盘首帧。
      flushSync(() => cancelVoice({ deferRelease: true }))
      textareaRef.current?.focus({ preventScroll: true })
      return
    }
    if (
      useChatStore.getState().importingHistory ||
      audio.isProcessing() ||
      video.isProcessing() ||
      !ensureApiKey()
    ) {
      return
    }
    const hadKeyboard = isMobile && isKeyboardOpen()
    closeAttachMenu(true)
    dismissKeyboard()
    void voice.prepare({ waitForImeHide: hadKeyboard })
  }

  const parallaxPaused =
    inputFocused ||
    attachMenuOpen ||
    attachPhase !== 'closed' ||
    attachDismissMode !== 'idle' ||
    desktopAttachMenuOpen ||
    voiceActive

  useEffect(() => {
    onParallaxPauseChange?.(parallaxPaused)
  }, [onParallaxPauseChange, parallaxPaused])

  useEffect(() => () => onParallaxPauseChange?.(false), [onParallaxPauseChange])

  // 排队、上传中或上传失败的附件都留在输入框，全部上传成功后才能发送
  const canSend =
    !importingHistory &&
    !streaming &&
    !switching &&
    voice.status === 'idle' &&
    (replyEdit ? replyCanSave : audio.status === null && video.status === null && draftReady)

  const checkDraftAccess = () => {
    const draft = getDraft(draftKey)
    const command = parseUtilityCommand(draft.text)
    if (!command) {
      return ensureApiKey()
    }
    const error = utilityCommandError(
      command,
      activeMode,
      useSettings.getState(),
      Boolean(draft.attachments.length || draft.video || userEdit?.files.length)
    )
    if (error) {
      showToast({ key: error }, { placement: 'center' })
      textareaRef.current?.focus({ preventScroll: true })
      return false
    }
    return (
      command.name === 'get_current_time' || command.name === 'get_app_guide' || ensureApiKey()
    )
  }

  const submitDraft = (transcript?: DraftVideoTranscript) => {
    const edit = useUserEdit.getState().active
    const currentEdit = edit?.sessionId === sessionId ? edit : null
    if (currentEdit !== activeEdit) {
      return false
    }
    if (currentEdit?.kind === 'assistant') {
      const nextText = getDraft(draftKey).text
      if (!nextText.trim() || nextText === currentEdit.originalText) {
        return false
      }
      if (!editReply(currentEdit.sessionId, currentEdit.messageId, nextText)) {
        showToast({ key: 'editReplyFailed', type: 'error' })
        return false
      }
      cancelUserEdit()
    } else {
      if (!checkDraftAccess()) {
        return false
      }
      if (currentEdit) {
        if (
          !editMessage(currentEdit.sessionId, currentEdit.messageId, currentEdit.files, transcript)
        ) {
          return false
        }
        cancelUserEdit()
      } else if (!sendMessage(sessionId, transcript)) {
        return false
      }
    }
    stopReadAloud()
    closeAttachMenu(true)
    if (isMobile || currentEdit) {
      textareaRef.current?.blur()
    } else {
      textareaRef.current?.focus()
    }
    return true
  }

  const sendWithMedia = async (skipVideoDialogue = false) => {
    const chat = useChatStore.getState()
    if (
      chat.importingHistory ||
      (sessionId !== null && (Object.hasOwn(chat.streaming, sessionId) ||
        Object.hasOwn(chat.modeSwitching, sessionId))) ||
      voice.status !== 'idle' ||
      audio.isProcessing() ||
      video.isProcessing()
    ) {
      return
    }
    if (replyEdit) {
      submitDraft()
      return
    }
    if (!prepareDraftMessage(getDraft(draftKey), useUploads.getState().tasks, draftOptions)) {
      return
    }
    // 文本与上传完成态由提交动作读取最新快照，不使用上一次渲染的草稿。
    if (checkDraftAccess() && (await audio.prepare())) {
      await video.send(submitDraft, skipVideoDialogue)
    }
  }
  const send = () => void sendWithMedia()
  const sendRef = useRef(send)
  sendRef.current = send
  const handleTextareaSend = useCallback(() => sendRef.current(), [])
  const focusHandlerRef = useRef<() => void>(() => {})
  focusHandlerRef.current = () => {
    setInputFocused(true)
    if (isMobile && (attachMenuOpen || attachPhaseRef.current !== 'closed')) {
      dismissAttachToKeyboard()
    }
  }
  const handleTextareaFocus = useCallback(() => focusHandlerRef.current(), [])
  const handleTextareaBlur = useCallback(() => setInputFocused(false), [])
  const pasteHandlerRef = useRef<(event: ClipboardEvent<HTMLTextAreaElement>) => void>(() => {})
  pasteHandlerRef.current = (event) => {
    if (replyEdit) {
      return
    }
    const files = Array.from(event.clipboardData.files)
    if (files.length > 0) {
      event.preventDefault()
      acceptFiles(files)
    }
  }
  const handleTextareaPaste = useCallback<ClipboardEventHandler<HTMLTextAreaElement>>(
    (event) => pasteHandlerRef.current(event),
    []
  )

  const hasNativeGallery = Boolean(getAndroidHost())
  const fileAction = {
    key: 'file',
    icon: <IconFolderOutline20 />,
    label: t('attachFile'),
    onClick: () => openPicker('file', fileInputRef.current),
  }
  const videoAction = videoAllowed
    ? {
        key: 'video',
        icon: <IconVideoOutline20 />,
        label: t('attachVideo'),
        onClick: () => openPicker('video', videoInputRef.current),
      }
    : null
  const callAction =
    activeMode === 'fast' && !switching && activeEdit === null && onStartCall
      ? {
          key: 'call',
          icon: <IconPhoneOutline20 />,
          label: t('liveCall'),
          onClick: () => {
            stopAttachMotion(true)
            setAttachMenuOpen(false)
            setAttachPhase('closed')
            dismissKeyboard()
            onStartCall(sessionId)
          },
        }
      : null
  const cameraAction = {
    key: 'camera',
    icon: <IconCameraOutline20 />,
    label: t('attachCamera'),
    onClick: openCamera,
  }
  const galleryAction = {
    key: 'gallery',
    icon: <IconImageOutline20 />,
    label: t('attachAlbum'),
    onClick: () => openPicker('gallery', albumInputRef.current),
  }
  const primaryIsVideo = !activeEdit && videoAction !== null
  const primaryAction = primaryIsVideo ? videoAction : cameraAction
  const trailingAction = activeEdit ? videoAction : callAction
  const trailingKind =
    trailingAction === null ? null : trailingAction.key === 'video' ? 'video' : 'call'
  const showTrailing = trailingKind !== null
  // 切换模式收起第 4 张卡期间保留切换前的图标与文案，避免退场中途闪变
  const [shownTrailingKind, setShownTrailingKind] = useState<'call' | 'video'>(
    trailingKind ?? (activeEdit ? 'video' : 'call')
  )

  useEffect(() => {
    if (trailingKind !== null) {
      setShownTrailingKind(trailingKind)
    }
  }, [trailingKind])

  useLayoutEffect(() => {
    if (trailingSlotRef.current) {
      trailingSlotRef.current.inert = !showTrailing
    }
  }, [isMobile, showTrailing])

  const trailingDisplay =
    shownTrailingKind === 'video'
      ? { icon: <IconVideoOutline20 />, label: t('attachVideo') }
      : { icon: <IconPhoneOutline20 />, label: t('liveCall') }

  return (
    <div
      ref={rootRef}
      data-composer-shell="true"
      className={clsx(styles.root, activeEdit && styles.rootEditing)}
    >
      <SlashCommands
        onSend={handleTextareaSend}
        active={
          inputFocused &&
          !voiceActive &&
          !importingHistory &&
          !attachMenuOpen &&
          !desktopAttachMenuOpen &&
          !replyEdit
        }
        draftKey={draftKey}
        mode={activeMode}
        inputRef={textareaRef}
        isSession={sessionId !== null}
      />
      <div
        className={clsx(
          styles.wrapper,
          sessionId === null ? styles.home : styles.session,
          activeEdit && styles.editing,
          replyEdit && styles.replyEditing,
          voiceActive && styles.voiceActive
        )}
        onClick={(event) => {
          if (!voiceActive && event.target === event.currentTarget) {
            textareaRef.current?.focus({ preventScroll: true })
          }
        }}
      >
        {activeEdit ? (
          replyEdit ? (
            <div className={clsx(styles.editBanner, styles.editBannerReply)}>
              <span className={styles.editBannerTitle}>{t('editReply')}</span>
              <div className={styles.editBannerActions}>
                <button
                  type="button"
                  className={clsx(styles.editBannerClose, styles.editBannerAction)}
                  aria-label={t('close')}
                  onClick={cancelUserEdit}
                >
                  <IconCloseOutline16 />
                </button>
                <button
                  type="button"
                  className={clsx(
                    styles.editBannerConfirm,
                    styles.editBannerAction,
                    !canSend && styles.disabled
                  )}
                  aria-label={t('saveReplyVersion')}
                  disabled={!canSend}
                  onClick={send}
                >
                  <IconCheckOutline16 />
                </button>
              </div>
            </div>
          ) : (
            <div className={styles.editBanner}>
              <span className={styles.editBannerTitle}>{t('editInputTitle')}</span>
              <button
                type="button"
                className={styles.editBannerClose}
                aria-label={t('close')}
                onClick={cancelUserEdit}
              >
                <IconCloseOutline16 />
              </button>
            </div>
          )
        ) : null}
        {!replyEdit ? (
          <DraftAttachments
            items={attachments}
            sessionId={sessionId}
            existingFiles={userEdit?.files}
            existingVideo={userEdit?.video}
            video={draftVideo}
            useOcrModel={useOcrModel}
            showParseErrorDetail={activeMode === 'rp'}
            videoAllowed={videoAllowed}
            onRetry={retryFile}
            onRemove={removeFile}
            onRemoveExisting={removeUserEditExistingFile}
          />
        ) : null}
        {audio.status ? (
          <div className={styles.videoStatus}>
            <span role="status">
              {audio.status.phase === 'analyzing'
                ? t('audioAnalyzing', { name: audio.status.name })
                : t('audioTranscribing', {
                    name: audio.status.name,
                    current: audio.status.completed + 1,
                    count: audio.status.total,
                  })}
            </span>
            <button type="button" className={styles.videoAction} onClick={audio.cancel}>
              {t('cancel')}
            </button>
          </div>
        ) : audioInputFailure ? (
          <div className={styles.videoStatus} role="status">
            {t(audioInputFailure.code, {
              name: audioInputFailure.name,
              seconds: MAX_AUDIO_SECONDS,
            })}
          </div>
        ) : null}
        {audioBlocked ? <div className={styles.videoStatus}>{t('audioEnableToSend')}</div> : null}
        {video.status ? (
          <div className={styles.videoStatus}>
            <span role="status">
              {video.status.phase === 'frames'
                ? t('videoProcessing', { progress: video.status.progress })
                : t(
                    video.status.phase === 'extracting'
                      ? 'videoAudioExtracting'
                      : 'videoAudioTranscribing'
                  )}
            </span>
            <button type="button" className={styles.videoAction} onClick={video.cancel}>
              {t('cancel')}
            </button>
          </div>
        ) : videoAudioFailed ? (
          <div className={styles.videoStatus}>
            <span role="status">{t('videoAudioFailed')}</span>
            <div className={styles.videoActions}>
              <button
                type="button"
                className={styles.videoAction}
                disabled={!canSend}
                onClick={send}
              >
                {t('videoAudioRetry')}
              </button>
              <button
                type="button"
                className={styles.videoAction}
                disabled={!canSend}
                onClick={() => void sendWithMedia(true)}
              >
                {t('videoAudioSendVisuals')}
              </button>
            </div>
          </div>
        ) : null}
        {videoBlocked ? <div className={styles.videoStatus}>{t('videoEnableToSend')}</div> : null}
        <DraftTextarea
          draftKey={draftKey}
          inputRef={textareaRef}
          ariaLabel={replyEdit ? t('editReply') : undefined}
          autoFocus={!isMobile}
          disabled={importingHistory}
          onSend={handleTextareaSend}
          onFocus={handleTextareaFocus}
          onBlur={handleTextareaBlur}
          onPaste={handleTextareaPaste}
        >
          {!replyEdit && voice.status !== 'idle' ? (
            <VoiceInputSurface
              status={voice.status}
              seconds={voice.seconds}
              disabled={importingHistory || streaming || processingAudio}
              getAnalyser={voice.getAnalyser}
              onStart={voice.start}
              onFinish={voice.finish}
              onDiscard={voice.discard}
            />
          ) : null}
        </DraftTextarea>
        {!replyEdit ? (
          <div ref={controlsParallaxRef} className={styles.functionRow}>
            <ChatModeToggles mode={activeMode} sessionId={sessionId} disabled={switching} />
            <div className={styles.right}>
              {isMobile ? (
                <button
                  type="button"
                  className={styles.plusButton}
                  aria-label={attachMenuOpen ? t('collapseAttachments') : t('expandAttachments')}
                  aria-expanded={attachMenuOpen}
                  disabled={importingHistory}
                  onPointerDown={prewarmAttachMotion}
                  onClick={toggleAttachMenu}
                >
                  <IconPlusCircleOutline24 open={attachMenuOpen} />
                </button>
              ) : callAction || videoAction ? (
                <Menu
                  align="end"
                  onOpenChange={setDesktopAttachMenuOpen}
                  options={[fileAction, videoAction, callAction]
                    .filter((item) => item !== null)
                    .map(({ onClick, ...item }) => ({ ...item, onSelect: onClick }))}
                >
                  {({ open, toggle }) => (
                    <IconButton
                      size="m"
                      tone="primary"
                      icon={<IconPaperclipOutline16 />}
                      tooltip={t('expandAttachments')}
                      aria-haspopup="menu"
                      aria-expanded={open}
                      disabled={importingHistory}
                      onClick={toggle}
                    />
                  )}
                </Menu>
              ) : (
                <IconButton
                  size="m"
                  tone="primary"
                  icon={<IconPaperclipOutline16 />}
                  tooltip={t('uploadFile')}
                  disabled={importingHistory}
                  onClick={fileAction.onClick}
                />
              )}
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={handleFilesSelected}
              />
              {videoAllowed ? (
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/*"
                  hidden
                  onChange={(event) => {
                    const files = Array.from(event.target.files ?? [])
                    event.target.value = ''
                    void video.add(files)
                  }}
                />
              ) : null}
              <input
                ref={albumInputRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={handleFilesSelected}
              />
              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                accept={audioAllowed ? `${ACCEPT},${AUDIO_ACCEPT}` : ACCEPT}
                onChange={handleFilesSelected}
              />
              {streaming && sessionId ? (
                <button
                  type="button"
                  className={styles.sendButton}
                  aria-label={t('chatInputStopButtonTooltip')}
                  onClick={() => {
                    stopReadAloud()
                    stopReply(sessionId)
                  }}
                >
                  <IconStopFill16 />
                </button>
              ) : canSend ? (
                <button
                  type="button"
                  className={styles.sendButton}
                  aria-label={t('send')}
                  onClick={send}
                >
                  <IconSendOutline16 />
                </button>
              ) : processingAudio ? null : (
                <VoiceButton
                  active={voiceActive}
                  mobile={isMobile}
                  disabled={!voice.available}
                  onClick={toggleVoiceMode}
                />
              )}
            </div>
          </div>
        ) : null}
        {!replyEdit && dragging ? <DragMask /> : null}
      </div>
      {isMobile && !replyEdit ? (
        <div
          ref={attachPanelRef}
          className={clsx(
            styles.attachPanel,
            attachDismissMode === 'to-ime-overlay'
              ? styles.attachPanelToImeOverlay
              : attachDismissMode === 'to-ime'
                ? styles.attachPanelToIme
                : attachPhase === 'opening' ||
                    attachPhase === 'closing' ||
                    attachPhase === 'from-ime'
                  ? styles.attachPanelFloating
                  : attachMenuOpen && attachPhase === 'open' && styles.attachPanelOpen
          )}
          data-open={attachMenuOpen ? 'true' : undefined}
          data-attach-closing={attachPhase === 'closing' ? 'true' : undefined}
          data-attach-to-ime={attachDismissMode !== 'idle' ? 'true' : undefined}
          aria-hidden={!attachMenuOpen}
        >
          <div ref={attachPanelInnerRef} className={styles.attachPanelInner}>
            <div className={styles.attachPanelMotion}>
              {hasNativeGallery &&
              (attachMenuOpen || attachPhase !== 'closed' || attachDismissMode !== 'idle') ? (
              !galleryGranted ? (
                <div className={styles.permissionBanner}>
                  <span className={styles.permissionText}>{t('recentPhotosGrant')}</span>
                  <button
                    type="button"
                    className={styles.permissionButton}
                    onClick={() => getAndroidHost()?.requestGalleryPermission?.()}
                  >
                    {t('grantAccess')}
                  </button>
                </div>
              ) : recentPhotos?.length !== 0 ? (
                <div className={styles.recentSection}>
                  <div className={styles.recentTitle}>{t('recentPhotosTitle')}</div>
                  <div className={styles.recentPhotosBar} aria-busy={recentPhotos === null}>
                    {recentPhotos === null &&
                      [0, 1, 2, 3].map((slot) => (
                        <span key={slot} className={styles.recentPhoto} aria-hidden="true" />
                      ))}
                    {recentPhotos?.map((photo) => {
                      const mappedId = mediaAttachmentMap[photo.id]
                      const selected = Boolean(
                        mappedId && attachments.some((item) => item.id === mappedId)
                      )
                      const loading = pendingPhotoId === photo.id
                      return (
                        <button
                          key={photo.id}
                          type="button"
                          className={clsx(
                            styles.recentPhoto,
                            selected && styles.recentPhotoSelected
                          )}
                          aria-pressed={selected}
                          aria-label={photo.name}
                          disabled={loading}
                          onClick={() => void toggleRecentPhoto(photo)}
                        >
                          <img
                            src={photo.thumb}
                            alt={photo.name}
                            loading="lazy"
                            decoding="async"
                            onError={() =>
                              setRecentPhotos(
                                (current) =>
                                  current?.filter((item) => item.thumb !== photo.thumb) ?? null
                              )
                            }
                          />
                          <span
                            className={clsx(
                              styles.recentPhotoCheck,
                              selected && styles.recentPhotoCheckActive
                            )}
                          >
                            {selected ? <IconCheckOutline16 /> : null}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : null
            ) : null}
            <div className={styles.attachGrid}>
              <button
                type="button"
                className={styles.attachCard}
                disabled={importingHistory}
                onClick={primaryAction.onClick}
              >
                <span className={clsx(styles.attachCardIcon, styles.attachSwapStack)}>
                  <span
                    aria-hidden={!primaryIsVideo}
                    className={clsx(
                      styles.attachSwapItem,
                      primaryIsVideo ? styles.attachSwapActive : styles.attachSwapExitUp
                    )}
                  >
                    <IconVideoOutline20 />
                  </span>
                  <span
                    aria-hidden={primaryIsVideo}
                    className={clsx(
                      styles.attachSwapItem,
                      primaryIsVideo ? styles.attachSwapExitDown : styles.attachSwapActive
                    )}
                  >
                    <IconCameraOutline20 />
                  </span>
                </span>
                <span className={clsx(styles.attachCardLabel, styles.attachSwapStack)}>
                  <span
                    aria-hidden={!primaryIsVideo}
                    className={clsx(
                      styles.attachSwapItem,
                      primaryIsVideo ? styles.attachSwapActive : styles.attachSwapExitUp
                    )}
                  >
                    {t('attachVideo')}
                  </span>
                  <span
                    aria-hidden={primaryIsVideo}
                    className={clsx(
                      styles.attachSwapItem,
                      primaryIsVideo ? styles.attachSwapExitDown : styles.attachSwapActive
                    )}
                  >
                    {t('attachCamera')}
                  </span>
                </span>
              </button>
              {[galleryAction, fileAction].map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={styles.attachCard}
                  disabled={importingHistory}
                  onClick={item.onClick}
                >
                  <span className={styles.attachCardIcon}>{item.icon}</span>
                  <span className={styles.attachCardLabel}>{item.label}</span>
                </button>
              ))}
              <div
                ref={trailingSlotRef}
                className={clsx(
                  styles.attachTrailingSlot,
                  !showTrailing && styles.attachTrailingSlotHidden
                )}
                aria-hidden={!showTrailing}
              >
                <div className={styles.attachTrailingInner}>
                  <button
                    type="button"
                    className={styles.attachCard}
                    disabled={importingHistory || !showTrailing}
                    onClick={() => trailingAction?.onClick()}
                  >
                    <span className={styles.attachCardIcon}>{trailingDisplay.icon}</span>
                    <span className={styles.attachCardLabel}>{trailingDisplay.label}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
