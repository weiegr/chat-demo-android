import clsx from 'clsx'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react'
import { bindImeSettledVar, getImeMotionState, hasNativeImeMotion, subscribeImeMotion } from '../../app/imeMotion.js'
import { isLowPerfTier } from '../../app/perfTier.js'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { subscribeDeviceTilt } from '../../services/deviceTilt.js'
import { setChatMode, useSettings } from '../../services/settings.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import {
  readElementTranslateY,
  subscribeAttachMotion,
} from '../chatInput/attachMotion.js'
import { useChatSearch } from '../search/chatSearchState.js'
import { useSettingsDialog } from '../settings/settingsDialogState.js'
import { useMobileSider } from '../sider/mobileSiderState.js'
import { CHAT_MODE_OPTIONS } from './chatModeMeta.js'
import { runComposerTransition } from './composerTransition.js'
import { MobileHeader } from './MobileHeader.js'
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
} from './ModeSwitch.js'
import modeSwitchStyles from './ModeSwitch.module.css'
import styles from './Welcome.module.css'

interface WelcomeParallaxTargets {
  bg: HTMLElement | null
  header: HTMLElement | null
  greeting: HTMLElement | null
  modeSwitch: HTMLElement | null
  modeHint: HTMLElement | null
  input: HTMLElement | null
  inputControls: HTMLElement | null
}

/**
 * 新对话界面分层 2D GPU 视差映射（纯 translate3d 保持磨砂玻璃与文字像素级锐利）：
 * 自定义背景图向反方向微退，顶栏按钮、说明、标题、文本框与三模式滑块/功能按钮逐层前移。
 */
const applyWelcomeParallax = (targets: WelcomeParallaxTargets, x: number, y: number) => {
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
  setShift(targets.greeting, x * 6.5, y * 5)
  setShift(targets.modeSwitch, x * 9, y * 7)
  setShift(targets.modeHint, x * 5.5, y * 4.2)
  setShift(targets.input, x * 6.5, y * 5)
  setShift(targets.inputControls, x * 2.2, y * 1.6)
}

/** 新对话：模式标题 + 物理弹性三模式滑块 + 模式说明 + 输入框。桌面端居中；移动端输入框吸底 */
export const Welcome = ({
  onStartCall,
  bgParallaxRef,
}: {
  onStartCall?: (sessionId: string | null) => void
  bgParallaxRef?: MutableRefObject<HTMLDivElement | null>
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const chatMode = useSettings((state) => state.chatMode)
  const modeHintsEnabled = useSettings((state) => state.modeHintsEnabled)
  const chatParallaxEnabled = useSettings((state) => state.chatParallaxEnabled)
  const mobileSiderOpen = useMobileSider((state) => state.open)
  const chatSearchOpen = useChatSearch((state) => state.open)
  const settingsOpen = useSettingsDialog((state) => state.open)

  const containerRef = useRef<HTMLDivElement>(null)
  const heroRef = useRef<HTMLDivElement>(null)
  const heroAttachRef = useRef<HTMLDivElement>(null)
  const headerParallaxRef = useRef<HTMLDivElement | null>(null)
  const greetingParallaxRef = useRef<HTMLDivElement>(null)
  const modeSwitchParallaxRef = useRef<HTMLDivElement>(null)
  const modeHintParallaxRef = useRef<HTMLDivElement>(null)
  const inputParallaxRef = useRef<HTMLDivElement>(null)
  const inputControlsParallaxRef = useRef<HTMLDivElement | null>(null)
  const cameraShortcutRef = useRef<(() => void) | null>(null)
  const inputSlotRef = useRef<HTMLDivElement>(null)
  const maxHeroLiftRef = useRef(0)
  const prewarmTimerRef = useRef<number | null>(null)
  const titleItemRefs = useRef<(HTMLSpanElement | null)[]>([])
  const hintStageRef = useRef<HTMLDivElement>(null)
  const hintItemRefs = useRef<(HTMLParagraphElement | null)[]>([])
  const hintMetricsRef = useRef<HintMetrics>({ stageWidth: 0, itemWidths: [] })
  const motionFrameRef = useRef<ModeMotionFrame>({
    progress: getModeIndex(chatMode),
    direct: null,
  })

  const [inputParallaxPaused, setInputParallaxPaused] = useState(false)
  const [modeMotionActive, setModeMotionActive] = useState(false)
  const [imeParallaxPaused, setImeParallaxPaused] = useState(() => {
    const ime = getImeMotionState()
    return ime.animating || ime.raise > 0.5 || ime.settled > 0.5
  })

  const tiltTargetRef = useRef({ x: 0, y: 0 })
  const tiltCurrentRef = useRef({ x: 0, y: 0 })
  const tiltRafRef = useRef(0)
  const tiltLastFrameRef = useRef(0)

  const getParallaxTargets = useCallback(
    (): WelcomeParallaxTargets => ({
      bg: bgParallaxRef?.current ?? null,
      header: headerParallaxRef.current,
      greeting: greetingParallaxRef.current,
      modeSwitch: modeSwitchParallaxRef.current,
      modeHint: modeHintParallaxRef.current,
      input: inputParallaxRef.current,
      inputControls: inputControlsParallaxRef.current,
    }),
    [bgParallaxRef]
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
      applyWelcomeParallax(getParallaxTargets(), curr.x, curr.y)
      if (settled) {
        tiltRafRef.current = 0
        return
      }
      tiltRafRef.current = requestAnimationFrame(tick)
    }
    tiltRafRef.current = requestAnimationFrame(tick)
  }, [getParallaxTargets])

  // 监听原生软键盘进退场，保证键盘弹起或动画期间立即停止视差
  useEffect(() => {
    if (!hasNativeImeMotion()) {
      return
    }
    const syncIme = () => {
      const ime = getImeMotionState()
      setImeParallaxPaused(ime.animating || ime.raise > 0.5 || ime.settled > 0.5)
    }
    syncIme()
    return subscribeImeMotion((phase, ime) => {
      if (phase === 'prepare') {
        setImeParallaxPaused(true)
        return
      }
      setImeParallaxPaused(ime.animating || ime.raise > 0.5 || ime.settled > 0.5)
    })
  }, [])

  const parallaxActive =
    !isLowPerfTier() &&
    chatParallaxEnabled &&
    !mobileSiderOpen &&
    !chatSearchOpen &&
    !settingsOpen &&
    !imeParallaxPaused &&
    !inputParallaxPaused &&
    !modeMotionActive

  // 仅在新对话页处于静置可读态时订阅陀螺仪；打开文本框/附件/弹窗/侧栏或关闭开关后立即停感并平滑归零
  useEffect(() => {
    if (!parallaxActive || prefersReducedMotion()) {
      tiltTargetRef.current.x = 0
      tiltTargetRef.current.y = 0
      if (
        Math.abs(tiltCurrentRef.current.x) >= 0.001 ||
        Math.abs(tiltCurrentRef.current.y) >= 0.001
      ) {
        wakeTiltLoop()
      } else {
        applyWelcomeParallax(getParallaxTargets(), 0, 0)
      }
      return
    }
    if (!isMobile) {
      return
    }
    return subscribeDeviceTilt((tilt) => {
      tiltTargetRef.current.x = tilt.x
      tiltTargetRef.current.y = tilt.y
      wakeTiltLoop()
    })
  }, [parallaxActive, isMobile, wakeTiltLoop, getParallaxTargets])

  // 离开新对话页（开始对话进入 SessionView）时彻底停止循环并将共享背景图层归零
  useEffect(
    () => () => {
      cancelAnimationFrame(tiltRafRef.current)
      tiltRafRef.current = 0
      tiltTargetRef.current.x = 0
      tiltTargetRef.current.y = 0
      tiltCurrentRef.current.x = 0
      tiltCurrentRef.current.y = 0
      applyWelcomeParallax(getParallaxTargets(), 0, 0)
    },
    [getParallaxTargets]
  )

  const handleMotionFrame = useCallback((frame: ModeMotionFrame) => {
    motionFrameRef.current = frame
    positionTitleItems(titleItemRefs.current, frame.progress, frame.direct)
    positionHintItems(hintItemRefs.current, hintMetricsRef.current, frame.progress, frame.direct)
  }, [])

  const handleMotionActiveChange = useCallback((active: boolean) => {
    heroRef.current?.classList.toggle(styles.heroAnimating, active)
    setModeMotionActive(active)
  }, [])

  // 手指刚触碰输入框时（早于系统 IME onPrepare ~50ms）提前预热两个小合成层，消除冷启动首帧上传尖峰
  const prewarmImeLayers = useCallback(() => {
    if (!isMobile || !hasNativeImeMotion()) {
      return
    }
    const hero = heroRef.current
    const inputSlot = inputSlotRef.current
    if (!hero || !inputSlot) {
      return
    }
    hero.style.willChange = 'transform'
    inputSlot.style.willChange = 'transform'
    if (prewarmTimerRef.current !== null) {
      window.clearTimeout(prewarmTimerRef.current)
    }
    prewarmTimerRef.current = window.setTimeout(() => {
      prewarmTimerRef.current = null
      const ime = getImeMotionState()
      if (!ime.animating && ime.shift <= 0.05) {
        heroRef.current?.style.removeProperty('will-change')
        inputSlotRef.current?.style.removeProperty('will-change')
      }
    }, 500)
  }, [isMobile])

  // Android 原生键盘动效：由纯 GPU translate3d 同步驱动输入框与 hero 区，零重排零 WebView Resize
  useLayoutEffect(() => {
    const hero = heroRef.current
    const inputSlot = inputSlotRef.current
    if (!isMobile || !hasNativeImeMotion() || !hero || !inputSlot) {
      return
    }

    const SMOOTH_SETTLE_TRANSITION = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)'
    let smoothTimer: number | null = null

    const clearSmoothTransition = () => {
      if (smoothTimer !== null) {
        window.clearTimeout(smoothTimer)
        smoothTimer = null
      }
      hero.style.removeProperty('transition')
      inputSlot.style.removeProperty('transition')
    }

    const cacheMaxHeroLift = () => {
      // 附件或命令面板展开时 hero 已被临时顶高，保持自然态上移余量。
      if (
        inputSlot.querySelector(
          '[data-slash-commands], [data-open="true"], [data-attach-closing="true"], [aria-hidden="true"][style*="height"]'
        ) &&
        maxHeroLiftRef.current > 0
      ) {
        return
      }
      // offsetTop 不受 transform 影响，直接反映自然状态下 hero 距顶栏下沿的可用上移余量
      maxHeroLiftRef.current = Math.max(0, hero.offsetTop - 8)
    }

    let lifted = false

    const applyShift = (shift: number, animating: boolean, smoothSettle = false) => {
      lifted = shift > 0.05
      clearSmoothTransition()
      if (smoothSettle && !prefersReducedMotion()) {
        hero.style.willChange = 'transform'
        inputSlot.style.willChange = 'transform'
        hero.style.transition = SMOOTH_SETTLE_TRANSITION
        inputSlot.style.transition = SMOOTH_SETTLE_TRANSITION
        const heroShift = shift > 0.05 ? Math.min(shift * 0.5, maxHeroLiftRef.current) : 0
        inputSlot.style.transform =
          shift > 0.05 ? `translate3d(0, ${(-shift).toFixed(2)}px, 0)` : 'translate3d(0, 0, 0)'
        hero.style.transform =
          heroShift > 0.05
            ? `translate3d(0, ${(-heroShift).toFixed(2)}px, 0)`
            : 'translate3d(0, 0, 0)'
        smoothTimer = window.setTimeout(() => {
          smoothTimer = null
          hero.style.removeProperty('transition')
          inputSlot.style.removeProperty('transition')
          if (shift <= 0.05) {
            inputSlot.style.removeProperty('transform')
            hero.style.removeProperty('transform')
            hero.style.removeProperty('will-change')
            inputSlot.style.removeProperty('will-change')
          }
        }, 200)
        return
      }
      if (animating) {
        hero.style.willChange = 'transform'
        inputSlot.style.willChange = 'transform'
      } else if (shift <= 0.05) {
        hero.style.removeProperty('will-change')
        inputSlot.style.removeProperty('will-change')
      }
      if (shift > 0.05) {
        const heroShift = Math.min(shift * 0.5, maxHeroLiftRef.current)
        inputSlot.style.transform = `translate3d(0, ${(-shift).toFixed(2)}px, 0)`
        hero.style.transform =
          heroShift > 0.05 ? `translate3d(0, ${(-heroShift).toFixed(2)}px, 0)` : ''
      } else {
        inputSlot.style.removeProperty('transform')
        hero.style.removeProperty('transform')
      }
    }

    cacheMaxHeroLift()
    const initial = getImeMotionState()
    if (!useMobileSider.getState().open) {
      applyShift(initial.shift, initial.animating)
    }

    const unsubscribe = subscribeImeMotion((phase, ime) => {
      if (prewarmTimerRef.current !== null) {
        window.clearTimeout(prewarmTimerRef.current)
        prewarmTimerRef.current = null
      }
      // 移动端侧边栏打开期间（如侧栏重命名会话）弹起键盘时，保持右侧露出的欢迎页静止
      if (useMobileSider.getState().open && !lifted) {
        return
      }
      if (phase === 'prepare') {
        clearSmoothTransition()
        cacheMaxHeroLift()
        hero.style.willChange = 'transform'
        inputSlot.style.willChange = 'transform'
        return
      }
      if (phase === 'start' && ime.opening && maxHeroLiftRef.current <= 0) {
        cacheMaxHeroLift()
      }
      applyShift(ime.shift, ime.animating, phase === 'end' && ime.smoothSettle)
    })

    return () => {
      unsubscribe()
      clearSmoothTransition()
      if (prewarmTimerRef.current !== null) {
        window.clearTimeout(prewarmTimerRef.current)
        prewarmTimerRef.current = null
      }
      hero.style.removeProperty('transform')
      hero.style.removeProperty('will-change')
      inputSlot.style.removeProperty('transform')
      inputSlot.style.removeProperty('will-change')
    }
  }, [isMobile])

  // 移动端附件面板开合期间，欢迎区以纯 GPU 位移同步跟进，消除弹性布局帧间掉帧
  useLayoutEffect(() => {
    const hero = heroRef.current
    const heroAttach = heroAttachRef.current
    if (!isMobile || !hero || !heroAttach) {
      return
    }
    let prevHeroTop: number | null = null
    let closeInterrupted = false
    let fromImeTargetLift = 0
    let toImeHoldDelta = 0
    let toImeFromFloating = false
    let prewarmTimer: number | null = null

    const clearPrewarm = () => {
      if (prewarmTimer !== null) {
        window.clearTimeout(prewarmTimer)
        prewarmTimer = null
      }
    }

    const clearHeroAttachStyles = () => {
      clearPrewarm()
      heroAttach.style.removeProperty('transition')
      heroAttach.style.removeProperty('transform')
      heroAttach.style.removeProperty('will-change')
    }

    const animateHeroLiftTo = (
      startLift: number,
      targetLift: number,
      durationMs: number,
      easing: string
    ) => {
      if (Math.abs(targetLift - startLift) > 0.5) {
        heroAttach.style.transition = 'none'
        heroAttach.style.willChange = 'transform'
        heroAttach.style.transform =
          startLift > 0.05 ? `translate3d(0, ${(-startLift).toFixed(2)}px, 0)` : 'translate3d(0, 0, 0)'
        void heroAttach.offsetHeight
        heroAttach.style.transition = `transform ${durationMs}ms ${easing}`
        heroAttach.style.transform =
          targetLift > 0.05 ? `translate3d(0, ${(-targetLift).toFixed(2)}px, 0)` : 'translate3d(0, 0, 0)'
      } else if (targetLift > 0.5) {
        heroAttach.style.removeProperty('transition')
        heroAttach.style.willChange = 'transform'
        heroAttach.style.transform = `translate3d(0, ${(-targetLift).toFixed(2)}px, 0)`
      } else {
        clearHeroAttachStyles()
      }
    }

    const unsubscribe = subscribeAttachMotion((event) => {
      if (event.phase === 'prewarm') {
        heroAttach.style.willChange = 'transform'
        clearPrewarm()
        prewarmTimer = window.setTimeout(() => {
          prewarmTimer = null
          if (!heroAttach.style.transform) {
            heroAttach.style.removeProperty('will-change')
          }
        }, 500)
        return
      }
      if (event.phase === 'before-open') {
        return
      }
      if (event.phase === 'open-start') {
        clearPrewarm()
        const available = Math.max(0, hero.offsetTop - 8)
        const targetLift = Math.min(
          event.height * 0.5,
          available > 0 ? available : event.height * 0.5
        )
        const currentLift = Math.max(0, -readElementTranslateY(heroAttach))
        animateHeroLiftTo(currentLift, targetLift, event.durationMs, event.easing)
        return
      }
      if (event.phase === 'before-close') {
        closeInterrupted = Boolean(event.interrupted)
        if (!closeInterrupted) {
          prevHeroTop = hero.getBoundingClientRect().top
        }
        return
      }
      if (event.phase === 'close-start') {
        clearPrewarm()
        let startLift: number
        if (closeInterrupted) {
          startLift = Math.max(0, -readElementTranslateY(heroAttach))
        } else {
          startLift =
            prevHeroTop !== null
              ? Math.max(0, hero.getBoundingClientRect().top - prevHeroTop)
              : event.height * 0.5
          prevHeroTop = null
        }
        animateHeroLiftTo(startLift, 0, event.durationMs, event.easing)
        return
      }
      if (event.phase === 'from-ime-prepare') {
        clearPrewarm()
        return
      }
      if (event.phase === 'from-ime-hold') {
        clearPrewarm()
        fromImeTargetLift = event.height * 0.5
        heroAttach.style.removeProperty('transition')
        heroAttach.style.removeProperty('transform')
        heroAttach.style.removeProperty('will-change')
        return
      }
      if (event.phase === 'from-ime-progress') {
        if (fromImeTargetLift <= 0.5) {
          return
        }
        const lift = fromImeTargetLift * event.progress
        heroAttach.style.transform =
          lift > 0.05 ? `translate3d(0, ${(-lift).toFixed(2)}px, 0)` : ''
        return
      }
      if (event.phase === 'from-ime-settle') {
        if (fromImeTargetLift <= 0.5) {
          clearHeroAttachStyles()
          return
        }
        const currentLift = Math.max(0, -readElementTranslateY(heroAttach))
        animateHeroLiftTo(currentLift, fromImeTargetLift, event.durationMs, event.easing)
        return
      }
      if (event.phase === 'to-ime-prepare') {
        clearPrewarm()
        toImeFromFloating = Boolean(event.fromFloating)
        if (toImeFromFloating) {
          toImeHoldDelta = Math.max(0, -readElementTranslateY(heroAttach))
        } else {
          prevHeroTop = hero.getBoundingClientRect().top
        }
        return
      }
      if (event.phase === 'to-ime-hold') {
        clearPrewarm()
        if (!toImeFromFloating) {
          const nextTop = hero.getBoundingClientRect().top
          toImeHoldDelta =
            prevHeroTop !== null ? Math.max(0, nextTop - prevHeroTop) : event.height * 0.5
          prevHeroTop = null
        }
        if (toImeHoldDelta > 0.5) {
          heroAttach.style.transition = 'none'
          heroAttach.style.willChange = 'transform'
          heroAttach.style.transform = `translate3d(0, ${(-toImeHoldDelta).toFixed(2)}px, 0)`
        } else {
          clearHeroAttachStyles()
        }
        return
      }
      if (event.phase === 'to-ime-progress') {
        if (toImeHoldDelta <= 0.5) {
          return
        }
        const remain = toImeHoldDelta * (1 - event.progress)
        heroAttach.style.transform =
          remain > 0.05 ? `translate3d(0, ${(-remain).toFixed(2)}px, 0)` : ''
        return
      }
      if (event.phase === 'to-ime-settle') {
        if (toImeHoldDelta <= 0.5) {
          clearHeroAttachStyles()
          return
        }
        void heroAttach.offsetHeight
        heroAttach.style.willChange = 'transform'
        heroAttach.style.transition = `transform ${event.durationMs}ms ${event.easing}`
        heroAttach.style.transform = 'translate3d(0, 0, 0)'
        return
      }
      prevHeroTop = null
      closeInterrupted = false
      fromImeTargetLift = 0
      toImeHoldDelta = 0
      toImeFromFloating = false
      clearHeroAttachStyles()
    })

    return () => {
      unsubscribe()
      clearHeroAttachStyles()
    }
  }, [isMobile])

  // 原生键盘位置同步后，再平滑过渡输入框位置。
  useLayoutEffect(() => runComposerTransition(containerRef.current, 'welcome').cleanup, [])

  useLayoutEffect(() => {
    if (!isMobile) {
      return
    }
    return bindImeSettledVar(containerRef.current)
  }, [isMobile])

  // 测量视口及三条提示语的实际宽度与最大高度，仅在布局/语言变动时执行，拖拽期间零布局读取
  useLayoutEffect(() => {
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
  }, [modeHintsEnabled, t])

  return (
    <div
      ref={containerRef}
      className={styles.container}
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
      {isMobile ? (
        <MobileHeader
          memorySession={null}
          parallaxRef={headerParallaxRef}
          onTakePhoto={() => cameraShortcutRef.current?.()}
        />
      ) : null}

      <div className={styles.welcome}>
        <div ref={heroRef} className={styles.hero}>
          <div ref={heroAttachRef} className={styles.heroInner}>
            <div ref={greetingParallaxRef} className={styles.greeting}>
              {CHAT_MODE_OPTIONS.map((option, index) => (
                <span
                  key={option.value}
                  ref={(el) => {
                    titleItemRefs.current[index] = el
                  }}
                  aria-hidden={option.value !== chatMode}
                  className={styles.greetingText}
                >
                  {t(option.titleKey)}
                </span>
              ))}
            </div>

            <div
              ref={modeSwitchParallaxRef}
              className={styles.modeSwitchParallax}
              onMouseDown={(event) => {
                // 保持输入焦点，避免在 click 前收起命令列表导致模式按钮移位。
                if (inputSlotRef.current?.querySelector('[data-slash-commands]')) {
                  event.preventDefault()
                }
              }}
            >
              <ModeSwitch
                mode={chatMode}
                onMotionFrame={handleMotionFrame}
                onMotionActiveChange={handleMotionActiveChange}
                onCommit={setChatMode}
              />
            </div>

            {modeHintsEnabled ? (
              <div
                ref={modeHintParallaxRef}
                className={clsx(
                  styles.modeHints,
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
                      aria-hidden={option.value !== chatMode}
                      className={clsx(modeSwitchStyles.modeHintItem, HINT_ALIGN_CLASS[option.value])}
                    >
                      {t(option.hintKey)}
                    </p>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div
          ref={inputSlotRef}
          className={styles.inputSlot}
          onTouchStartCapture={prewarmImeLayers}
          onFocusCapture={prewarmImeLayers}
        >
          <div ref={inputParallaxRef} className={styles.inputParallax}>
            <ChatInput
              sessionId={null}
              onStartCall={onStartCall}
              cameraShortcutRef={cameraShortcutRef}
              controlsParallaxRef={inputControlsParallaxRef}
              onParallaxPauseChange={setInputParallaxPaused}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
