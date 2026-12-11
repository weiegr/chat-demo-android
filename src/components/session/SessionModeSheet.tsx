import clsx from 'clsx'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react'
import { isLowPerfTier } from '../../app/perfTier.js'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { subscribeDeviceTilt } from '../../services/deviceTilt.js'
import { useSettings, type ChatMode } from '../../services/settings.js'
import { useChatSearch } from '../search/chatSearchState.js'
import { useSettingsDialog } from '../settings/settingsDialogState.js'
import { useMobileSider } from '../sider/mobileSiderState.js'
import { CHAT_MODE_OPTIONS } from './chatModeMeta.js'
import {
  HINT_ALIGN_CLASS,
  ModeSwitch,
  OPTION_COUNT,
  getModeIndex,
  positionHintItems,
  positionTitleItems,
  prefersReducedMotion,
  type HintMetrics,
  type ModeMotionFrame,
  type ModeSwitchCommitSource,
} from './ModeSwitch.js'
import modeSwitchStyles from './ModeSwitch.module.css'
import styles from './SessionModeSheet.module.css'

const CLICK_SETTLE_DELAY_MS = 220
const DRAG_SETTLE_DELAY_MS = 120

interface StageParallaxTargets {
  bg: HTMLElement | null
  header: HTMLElement | null
  title: HTMLElement | null
  modeSwitch: HTMLElement | null
  modeHint: HTMLElement | null
}

/** 分层 2D GPU 视差映射（与新对话页一致，纯 translate3d 保持文字与磨砂玻璃锐利） */
const applyStageParallax = (targets: StageParallaxTargets, x: number, y: number) => {
  const settledZero = Math.abs(x) < 0.0005 && Math.abs(y) < 0.0005
  const setShift = (el: HTMLElement | null, dx: number, dy: number) => {
    if (!el) {
      return
    }
    if (settledZero) {
      el.style.removeProperty('transform')
      return
    }
    el.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`
  }

  setShift(targets.bg, -x * 10, -y * 8)
  setShift(targets.header, x * 4.5, y * 3.5)
  setShift(targets.title, x * 6.5, y * 5)
  setShift(targets.modeSwitch, x * 9, y * 7)
  setShift(targets.modeHint, x * 5.5, y * 4.2)
}

/** 会话居中三模式切换舞台：与新对话页一致的无框布局、物理弹簧滑块及 5 层动态视差 */
export const SessionModeSheet = ({
  open,
  mounted,
  visible,
  mode,
  disabled = false,
  bgParallaxRef,
  headerParallaxRef,
  onClose,
  onSelectMode,
}: {
  open: boolean
  mounted: boolean
  visible: boolean
  mode: ChatMode
  disabled?: boolean
  bgParallaxRef?: MutableRefObject<HTMLDivElement | null>
  headerParallaxRef?: MutableRefObject<HTMLDivElement | null>
  onClose: () => void
  onSelectMode: (next: ChatMode) => void
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const modeHintsEnabled = useSettings((state) => state.modeHintsEnabled)
  const chatParallaxEnabled = useSettings((state) => state.chatParallaxEnabled)
  const mobileSiderOpen = useMobileSider((state) => state.open)
  const chatSearchOpen = useChatSearch((state) => state.open)
  const settingsOpen = useSettingsDialog((state) => state.open)

  const [draftMode, setDraftMode] = useState<ChatMode>(mode)
  const [modeMotionActive, setModeMotionActive] = useState(false)

  const dialogRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const titleParallaxRef = useRef<HTMLDivElement>(null)
  const switchParallaxRef = useRef<HTMLDivElement>(null)
  const hintParallaxRef = useRef<HTMLDivElement>(null)
  const titleItemRefs = useRef<(HTMLSpanElement | null)[]>([])
  const hintStageRef = useRef<HTMLDivElement>(null)
  const hintItemRefs = useRef<(HTMLParagraphElement | null)[]>([])
  const hintMetricsRef = useRef<HintMetrics>({ stageWidth: 0, itemWidths: [] })
  const motionFrameRef = useRef<ModeMotionFrame>({
    progress: getModeIndex(mode),
    direct: null,
  })
  const commitTimerRef = useRef<number | null>(null)
  const pendingCommitModeRef = useRef<ChatMode | null>(null)
  const backdropPressRef = useRef(false)

  const tiltTargetRef = useRef({ x: 0, y: 0 })
  const tiltCurrentRef = useRef({ x: 0, y: 0 })
  const tiltRafRef = useRef(0)
  const tiltLastFrameRef = useRef(0)

  const clearCommitSchedule = useCallback(() => {
    if (commitTimerRef.current !== null) {
      window.clearTimeout(commitTimerRef.current)
      commitTimerRef.current = null
    }
  }, [])

  const flushPendingCommitAndClose = useCallback(() => {
    clearCommitSchedule()
    const pending = pendingCommitModeRef.current
    pendingCommitModeRef.current = null
    if (pending && pending !== mode) {
      onSelectMode(pending)
    }
    onClose()
  }, [clearCommitSchedule, mode, onClose, onSelectMode])

  // 打开舞台时对齐当前会话模式；完全卸载后再清理草稿状态，确保退场动画不闪回旧模式
  useLayoutEffect(() => {
    if (open) {
      clearCommitSchedule()
      pendingCommitModeRef.current = null
      backdropPressRef.current = false
      setDraftMode(mode)
      motionFrameRef.current = { progress: getModeIndex(mode), direct: null }
    } else if (!mounted) {
      clearCommitSchedule()
      pendingCommitModeRef.current = null
      backdropPressRef.current = false
      setModeMotionActive(false)
    }
  }, [open, mounted, mode, clearCommitSchedule])

  useEffect(() => () => clearCommitSchedule(), [clearCommitSchedule])

  // Escape 关闭舞台（无更高层模态框时）
  useEffect(() => {
    if (!open) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return
      }
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]')
      for (const dialog of dialogs) {
        if (dialog !== dialogRef.current) {
          return
        }
      }
      flushPendingCommitAndClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, flushPendingCommitAndClose])

  const getParallaxTargets = useCallback(
    (): StageParallaxTargets => ({
      bg: bgParallaxRef?.current ?? null,
      header: headerParallaxRef?.current ?? null,
      title: titleParallaxRef.current,
      modeSwitch: switchParallaxRef.current,
      modeHint: hintParallaxRef.current,
    }),
    [bgParallaxRef, headerParallaxRef]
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
      const reduced = prefersReducedMotion()
      const targetX = reduced ? 0 : tiltTargetRef.current.x
      const targetY = reduced ? 0 : tiltTargetRef.current.y
      const curr = tiltCurrentRef.current
      curr.x += (targetX - curr.x) * alpha
      curr.y += (targetY - curr.y) * alpha
      const settled = Math.abs(targetX - curr.x) < 0.001 && Math.abs(targetY - curr.y) < 0.001
      if (settled) {
        curr.x = targetX
        curr.y = targetY
      }
      applyStageParallax(getParallaxTargets(), curr.x, curr.y)
      if (settled) {
        tiltRafRef.current = 0
        return
      }
      tiltRafRef.current = requestAnimationFrame(tick)
    }
    tiltRafRef.current = requestAnimationFrame(tick)
  }, [getParallaxTargets])

  const parallaxActive =
    mounted &&
    visible &&
    open &&
    !isLowPerfTier() &&
    chatParallaxEnabled &&
    !mobileSiderOpen &&
    !chatSearchOpen &&
    !settingsOpen &&
    !modeMotionActive

  useEffect(() => {
    if (!parallaxActive || prefersReducedMotion()) {
      tiltTargetRef.current.x = 0
      tiltTargetRef.current.y = 0
      if (
        mounted &&
        (Math.abs(tiltCurrentRef.current.x) >= 0.001 ||
          Math.abs(tiltCurrentRef.current.y) >= 0.001)
      ) {
        wakeTiltLoop()
      } else {
        cancelAnimationFrame(tiltRafRef.current)
        tiltRafRef.current = 0
        tiltCurrentRef.current.x = 0
        tiltCurrentRef.current.y = 0
        applyStageParallax(getParallaxTargets(), 0, 0)
      }
      return
    }
    if (!isMobile) {
      return
    }
    let unsubscribe: (() => void) | null = null
    const timer = window.setTimeout(() => {
      unsubscribe = subscribeDeviceTilt((tilt) => {
        tiltTargetRef.current.x = tilt.x
        tiltTargetRef.current.y = tilt.y
        wakeTiltLoop()
      })
    }, 220)
    return () => {
      window.clearTimeout(timer)
      unsubscribe?.()
    }
  }, [mounted, parallaxActive, isMobile, wakeTiltLoop, getParallaxTargets])

  useEffect(() => {
    if (mounted) {
      return
    }
    cancelAnimationFrame(tiltRafRef.current)
    tiltRafRef.current = 0
    tiltTargetRef.current.x = 0
    tiltTargetRef.current.y = 0
    tiltCurrentRef.current.x = 0
    tiltCurrentRef.current.y = 0
    applyStageParallax(getParallaxTargets(), 0, 0)
  }, [mounted, getParallaxTargets])

  useEffect(
    () => () => {
      cancelAnimationFrame(tiltRafRef.current)
      tiltRafRef.current = 0
      tiltTargetRef.current.x = 0
      tiltTargetRef.current.y = 0
      tiltCurrentRef.current.x = 0
      tiltCurrentRef.current.y = 0
      applyStageParallax(getParallaxTargets(), 0, 0)
    },
    [getParallaxTargets]
  )

  const handleMotionFrame = useCallback((frame: ModeMotionFrame) => {
    motionFrameRef.current = frame
    positionTitleItems(titleItemRefs.current, frame.progress, frame.direct)
    positionHintItems(hintItemRefs.current, hintMetricsRef.current, frame.progress, frame.direct)
  }, [])

  const handleMotionActiveChange = useCallback((active: boolean) => {
    stageRef.current?.classList.toggle(styles.stageAnimating, active)
    setModeMotionActive(active)
  }, [])

  const handleCommitMode = useCallback(
    (nextMode: ChatMode, source: ModeSwitchCommitSource = 'click') => {
      if (disabled) {
        return
      }
      clearCommitSchedule()
      setDraftMode(nextMode)
      const delay = prefersReducedMotion()
        ? 0
        : source === 'drag'
          ? DRAG_SETTLE_DELAY_MS
          : CLICK_SETTLE_DELAY_MS

      if (nextMode === mode) {
        pendingCommitModeRef.current = null
        if (delay === 0) {
          onClose()
          return
        }
        commitTimerRef.current = window.setTimeout(() => {
          commitTimerRef.current = null
          onClose()
        }, delay)
        return
      }

      pendingCommitModeRef.current = nextMode
      if (delay === 0) {
        pendingCommitModeRef.current = null
        onSelectMode(nextMode)
        onClose()
        return
      }
      commitTimerRef.current = window.setTimeout(() => {
        commitTimerRef.current = null
        const target = pendingCommitModeRef.current
        pendingCommitModeRef.current = null
        if (target && target !== mode) {
          onSelectMode(target)
        }
        onClose()
      }, delay)
    },
    [clearCommitSchedule, disabled, mode, onClose, onSelectMode]
  )

  const handleSelectCurrent = useCallback(
    (_currentMode: ChatMode, source: ModeSwitchCommitSource) => {
      if (disabled || source === 'keyboard') {
        return
      }
      if (pendingCommitModeRef.current) {
        flushPendingCommitAndClose()
        return
      }
      clearCommitSchedule()
      if (source === 'click' || prefersReducedMotion()) {
        onClose()
        return
      }
      commitTimerRef.current = window.setTimeout(() => {
        commitTimerRef.current = null
        onClose()
      }, DRAG_SETTLE_DELAY_MS)
    },
    [clearCommitSchedule, disabled, flushPendingCommitAndClose, onClose]
  )

  // 挂载后测量提示语尺寸并同步初始/切换后的联动文字位置
  useLayoutEffect(() => {
    if (!mounted) {
      return
    }
    const stage = modeHintsEnabled ? hintStageRef.current : null
    if (!stage) {
      hintMetricsRef.current = { stageWidth: 0, itemWidths: [] }
      const { progress, direct } = motionFrameRef.current
      positionTitleItems(titleItemRefs.current, progress, direct)
      return
    }
    const measureAndSync = () => {
      const stageWidth = stage.clientWidth
      const itemWidths: number[] = []
      let maxHeight = 40
      for (let i = 0; i < OPTION_COUNT; i++) {
        const el = hintItemRefs.current[i]
        itemWidths.push(el ? el.offsetWidth : 0)
        if (el) {
          maxHeight = Math.max(maxHeight, el.offsetHeight)
        }
      }
      hintMetricsRef.current = { stageWidth, itemWidths }
      const nextMinHeight = `${maxHeight}px`
      if (stage.style.minHeight !== nextMinHeight) {
        stage.style.minHeight = nextMinHeight
      }
      const { progress, direct } = motionFrameRef.current
      positionTitleItems(titleItemRefs.current, progress, direct)
      positionHintItems(hintItemRefs.current, hintMetricsRef.current, progress, direct)
    }

    measureAndSync()
    let measureRafId: number | null = null
    const scheduleMeasure = () => {
      if (measureRafId !== null) {
        return
      }
      measureRafId = window.requestAnimationFrame(() => {
        measureRafId = null
        measureAndSync()
      })
    }
    const observer = new ResizeObserver(scheduleMeasure)
    observer.observe(stage)

    let cancelled = false
    void document.fonts?.ready.then(() => {
      if (!cancelled) {
        measureAndSync()
      }
    })

    return () => {
      cancelled = true
      observer.disconnect()
      if (measureRafId !== null) {
        window.cancelAnimationFrame(measureRafId)
      }
    }
  }, [mounted, modeHintsEnabled, t])

  if (!mounted) {
    return null
  }

  return (
    <div
      className={clsx(styles.root, visible ? styles.rootVisible : styles.rootHidden)}
      onPointerDown={(event) => {
        const inSwitch =
          event.target instanceof Node && Boolean(switchParallaxRef.current?.contains(event.target))
        backdropPressRef.current = !inSwitch
      }}
      onClick={(event) => {
        const fromBackdrop = backdropPressRef.current
        backdropPressRef.current = false
        const inSwitch =
          event.target instanceof Node && Boolean(switchParallaxRef.current?.contains(event.target))
        if (fromBackdrop && !inSwitch) {
          flushPendingCommitAndClose()
        }
      }}
      onPointerMove={(event) => {
        if (
          isMobile ||
          !parallaxActive ||
          event.pointerType !== 'mouse' ||
          prefersReducedMotion()
        ) {
          return
        }
        const rect = event.currentTarget.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) {
          return
        }
        const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.5) * 2))
        const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height - 0.5) * 2))
        tiltTargetRef.current.x = nx * 0.75
        tiltTargetRef.current.y = ny * 0.75
        wakeTiltLoop()
      }}
      onPointerLeave={() => {
        if (isMobile) {
          return
        }
        tiltTargetRef.current.x = 0
        tiltTargetRef.current.y = 0
        wakeTiltLoop()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('chatModeLabel')}
        className={clsx(styles.motion, visible ? styles.motionVisible : styles.motionHidden)}
      >
        <div ref={stageRef} className={styles.stage}>
          <div ref={titleParallaxRef} className={styles.titleStage}>
            {CHAT_MODE_OPTIONS.map((option, index) => (
              <span
                key={option.value}
                ref={(el) => {
                  titleItemRefs.current[index] = el
                }}
                aria-hidden={option.value !== draftMode}
                className={styles.titleText}
              >
                {t(option.switchTitleKey)}
              </span>
            ))}
          </div>

          <div ref={switchParallaxRef} className={styles.switchParallax}>
            <ModeSwitch
              mode={draftMode}
              disabled={disabled}
              onMotionFrame={handleMotionFrame}
              onMotionActiveChange={handleMotionActiveChange}
              onCommit={handleCommitMode}
              onSelectCurrent={handleSelectCurrent}
            />
          </div>

          {modeHintsEnabled ? (
            <div ref={hintParallaxRef} className={styles.hintParallax}>
              <div
                className={clsx(
                  modeSwitchStyles.modeHintViewport,
                  modeMotionActive && modeSwitchStyles.modeHintViewportAnimating
                )}
              >
                <div ref={hintStageRef} className={modeSwitchStyles.modeHintStage}>
                  {CHAT_MODE_OPTIONS.map((option, index) => (
                    <p
                      key={option.value}
                      ref={(el) => {
                        hintItemRefs.current[index] = el
                      }}
                      aria-hidden={option.value !== draftMode}
                      className={clsx(
                        modeSwitchStyles.modeHintItem,
                        HINT_ALIGN_CLASS[option.value]
                      )}
                    >
                      {t(option.hintKey)}
                    </p>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
