/**
 * 通用液态玻璃动效按钮（参照 bilalgursen/liquid-glass，MIT，Copyright (c) 2026 Bilal Abdullah Gürşen）：
 * - 物理弹簧交互：悬停微颤（hoverX/hoverY）、按压饱满膨胀（PRESS_SCALE）、按住拖拽果冻跟随与弹性回弹（PULL），
 *   拖拽超距自动取消点击；
 * - 玻璃材质：通过共享 WebGL2 控件运行时实时采样下层 DOM / 图片并绘制折射、磨砂、Bezel 高光与按压点光，
 *   支持 plain 纯物理动效模式（适配无需玻璃底板的极简图标按钮），低性能档或不支持 WebGL2 时平滑降级。
 */
import clsx from 'clsx'
import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type MouseEventHandler,
  type PointerEventHandler,
  type ReactNode,
  type RefObject,
  type TouchEventHandler,
} from 'react'
import { useSettings } from '../../services/settings.js'
import { isLowPerfTier } from '../../app/perfTier.js'
import { Tooltip, type TooltipPlacement } from './Tooltip.js'
import { drawBackdropRegion } from './liquidGlassBackdrop.js'
import {
  PRESS,
  getGlassControlRuntime,
  stepSpring,
  type GlassThemeName,
  type GlassViewHandle,
  type GlassViewSpec,
  type Spring,
} from './liquidGlassControlRuntime.js'
import styles from './LiquidGlassButton.module.css'

const DESIGN_HEIGHT = 120
const BACKDROP_THROTTLE_MS = 90
const BACKDROP_SETTLE_MS = 70

const PRESS_SCALE = 1.08
const HOVER_SCALE = 1.04
const HOVER_GROW = 0.06
const PULL_SMALL_REACH = 4
const PULL_SMALL_REACH_PER_PX = 0.15
const PULL_RESISTANCE = 0.55
const PULL_FOLLOW_SEC = 0.18
const PULL_RELEASE_SEC = 0.5
const PULL_RELEASE_BOUNCE = 0.42
const PULL_STRETCH = 0.5
const PULL_STRETCH_MAX = 0.2
const CANCEL_CLICK_DISTANCE_PX = 44

const SPRINGS = {
  press: PRESS,
  hoverX: { omega: 17, zeta: 0.42 },
  hoverY: { omega: 12, zeta: 0.34 },
  glowRise: { omega: 60, zeta: 1 },
  glowFade: { omega: 5.5, zeta: 1 },
  glowSpread: { omega: 5, zeta: 1 },
  pullFollow: { omega: (2 * Math.PI) / PULL_FOLLOW_SEC, zeta: 1 },
  pullRelease: { omega: (2 * Math.PI) / PULL_RELEASE_SEC, zeta: 1 - PULL_RELEASE_BOUNCE },
} as const

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

const rubberBandPull = (raw: number, reach: number): number => {
  const abs = Math.abs(raw)
  if (abs <= 0) {
    return 0
  }
  const damped = (reach * abs * PULL_RESISTANCE) / (abs * PULL_RESISTANCE + reach)
  return Math.sign(raw) * damped
}

export type LiquidGlassButtonVariant = 'frosted' | 'clear'
export type LiquidGlassButtonSurface = 'glass' | 'plain'

const getButtonShadowSpec = (theme: GlassThemeName, variant: LiquidGlassButtonVariant) => {
  const isDark = theme === 'dark'
  if (variant === 'clear') {
    return {
      opacity: isDark ? 0.2 : 0.085,
      softness: 20,
      offset: isDark ? 9 : 10,
    }
  }
  return {
    opacity: isDark ? 0.18 : 0.075,
    softness: 20,
    offset: isDark ? 9 : 10,
  }
}

const computeButtonGlassPadding = (size: number) => {
  const safeSize = Math.max(24, size)
  const unit = safeSize / DESIGN_HEIGHT
  const farSpread = 20 * 1.5 * unit
  const minOffsetY = 9 * 1.6 * unit
  const maxOffsetY = 10 * 1.6 * unit
  return {
    padX: Math.max(12, Math.ceil(farSpread) + 7),
    padTop: Math.max(10, Math.ceil(Math.max(0, farSpread - minOffsetY)) + 5),
    padBottom: Math.max(14, Math.ceil(maxOffsetY + farSpread) + 7),
  }
}

export interface LiquidGlassButtonProps {
  icon: ReactNode
  size?: number
  surface?: LiquidGlassButtonSurface
  glassVariant?: LiquidGlassButtonVariant
  active?: boolean
  disabled?: boolean
  'aria-label'?: string
  'aria-expanded'?: boolean
  title?: string
  tooltip?: string
  tooltipPlacement?: TooltipPlacement
  tabIndex?: number
  className?: string
  shellClassName?: string
  fallbackClassName?: string
  iconClassName?: string
  style?: CSSProperties
  backdropSourceRef?: RefObject<HTMLElement>
  backdropScrollRef?: RefObject<HTMLElement>
  backdropRefreshKey?: unknown
  onClick?: MouseEventHandler<HTMLButtonElement>
  onPointerDown?: PointerEventHandler<HTMLButtonElement>
  onTouchStart?: TouchEventHandler<HTMLButtonElement>
}

export const LiquidGlassButton = forwardRef<HTMLButtonElement, LiquidGlassButtonProps>(
  function LiquidGlassButton(
    {
      icon,
      size,
      surface = 'glass',
      glassVariant = 'frosted',
      active: visible = true,
      disabled = false,
      'aria-label': ariaLabel,
      'aria-expanded': ariaExpanded,
      title,
      tooltip,
      tooltipPlacement,
      tabIndex,
      className,
      shellClassName,
      fallbackClassName,
      iconClassName,
      style,
      backdropSourceRef,
      backdropScrollRef,
      backdropRefreshKey,
      onClick,
      onPointerDown,
      onTouchStart,
    },
    forwardedRef
  ) {
    const enabled = useSettings((state) => state.liquidGlassEnabled)
    const active = enabled && visible
    const resolvedSize = size ?? 36
    const buttonRef = useRef<HTMLButtonElement | null>(null)
    const shellRef = useRef<HTMLSpanElement>(null)
    const glowRef = useRef<HTMLSpanElement>(null)
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const suppressClickRef = useRef(false)
    const handleRef = useRef<GlassViewHandle | null>(null)
    const sizeRef = useRef({ width: resolvedSize, height: resolvedSize })
    const [glassReady, setGlassReady] = useState(false)

    const latestRef = useRef({
      size: resolvedSize,
      surface,
      glassVariant,
      active,
      disabled,
      backdropSourceRef,
    })
    latestRef.current = {
      size: resolvedSize,
      surface,
      glassVariant,
      active,
      disabled,
      backdropSourceRef,
    }

    const assignButtonRef = (el: HTMLButtonElement | null) => {
      buttonRef.current = el
      if (typeof forwardedRef === 'function') {
        forwardedRef(el)
      } else if (forwardedRef) {
        forwardedRef.current = el
      }
    }

    // 1. 物理弹簧动效循环：悬停微颤、按压饱满膨胀、拖拽果冻跟随与回弹、按压高光 GLOW
    useEffect(() => {
      const button = buttonRef.current
      const shell = shellRef.current
      const glow = glowRef.current
      if (!enabled || !button || !shell) {
        return
      }

      let disposed = false
      let rafId = 0
      let lastTime = 0
      let hovered = false
      let pressed = false
      let activePointerId: number | null = null
      let pressOriginX = 0
      let pressOriginY = 0
      let pointerOffsetX = 0
      let pointerOffsetY = 0
      let targetPullX = 0
      let targetPullY = 0
      let glowHold = 0

      const scaleSpring: Spring = { x: 1, v: 0 }
      const hoverXSpring: Spring = { x: 0, v: 0 }
      const hoverYSpring: Spring = { x: 0, v: 0 }
      const pullXSpring: Spring = { x: 0, v: 0 }
      const pullYSpring: Spring = { x: 0, v: 0 }
      const glowSpring: Spring = { x: 0, v: 0 }
      const glowSpreadSpring: Spring = { x: 0, v: 0 }

      const applyTransform = () => {
        if (prefersReducedMotion()) {
          shell.style.removeProperty('transform')
          return
        }
        const s = scaleSpring.x
        const gx = 1 + hoverXSpring.x * HOVER_GROW * 0.45
        const gy = 1 + hoverYSpring.x * HOVER_GROW * 0.45
        const sxBase = s * gx
        const syBase = s * gy

        const tx = pullXSpring.x
        const ty = pullYSpring.x
        const pullMag = Math.hypot(tx, ty)
        const side = Math.max(shell.offsetWidth, shell.offsetHeight, 1)
        const speedMag = Math.hypot(pullXSpring.v, pullYSpring.v)
        const stretchRaw = (pullMag / side) * PULL_STRETCH + speedMag * 7e-5
        const stretchAdd = clamp(stretchRaw, 0, PULL_STRETCH_MAX)

        if (pullMag <= 0.02 && Math.abs(sxBase - 1) <= 0.0008 && Math.abs(syBase - 1) <= 0.0008) {
          shell.style.removeProperty('transform')
          return
        }

        if (stretchAdd > 0.002 && pullMag > 0.05) {
          const angle = (Math.atan2(ty, tx) * 180) / Math.PI
          const stretchFactor = 1 + stretchAdd
          const crossFactor = 1 / Math.sqrt(stretchFactor)
          shell.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${sxBase.toFixed(4)}, ${syBase.toFixed(4)}) rotate(${angle.toFixed(2)}deg) scale(${stretchFactor.toFixed(4)}, ${crossFactor.toFixed(4)}) rotate(${(-angle).toFixed(2)}deg)`
        } else {
          shell.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${sxBase.toFixed(4)}, ${syBase.toFixed(4)})`
        }
      }

      const applyGlow = () => {
        if (!glow) {
          return
        }
        if (prefersReducedMotion() || glowSpring.x <= 0.003) {
          glow.style.opacity = '0'
          glow.style.removeProperty('transform')
          return
        }
        const amount = clamp(glowSpring.x, 0, 1)
        const spreadScale = 0.88 + glowSpreadSpring.x * 0.24
        glow.style.opacity = amount.toFixed(3)
        glow.style.transform = `scale(${spreadScale.toFixed(3)})`
      }

      const tick = (now: number) => {
        rafId = 0
        if (disposed) {
          return
        }
        const dt = lastTime > 0 ? Math.max(0.001, (now - lastTime) / 1000) : 0.016
        lastTime = now

        if (prefersReducedMotion()) {
          scaleSpring.x = 1
          hoverXSpring.x = 0
          hoverYSpring.x = 0
          pullXSpring.x = 0
          pullYSpring.x = 0
          glowSpring.x = 0
          glowSpreadSpring.x = 0
          applyTransform()
          applyGlow()
          lastTime = 0
          return
        }

        const scaleTarget = pressed ? PRESS_SCALE : hovered ? HOVER_SCALE : 1
        const hoverTarget = hovered || pressed ? 1 : 0
        const pulling = activePointerId !== null
        const pullCfg = pulling ? SPRINGS.pullFollow : SPRINGS.pullRelease

        if (glowHold > 0) {
          glowHold = Math.max(0, glowHold - dt)
        }
        const glowLit = pressed || glowHold > 0

        const movingScale = stepSpring(
          scaleSpring,
          scaleTarget,
          SPRINGS.press.omega,
          SPRINGS.press.zeta,
          dt
        )
        const movingHx = stepSpring(
          hoverXSpring,
          hoverTarget,
          SPRINGS.hoverX.omega,
          SPRINGS.hoverX.zeta,
          dt
        )
        const movingHy = stepSpring(
          hoverYSpring,
          hoverTarget,
          SPRINGS.hoverY.omega,
          SPRINGS.hoverY.zeta,
          dt
        )
        const movingPx = stepSpring(
          pullXSpring,
          pulling ? targetPullX : 0,
          pullCfg.omega,
          pullCfg.zeta,
          dt
        )
        const movingPy = stepSpring(
          pullYSpring,
          pulling ? targetPullY : 0,
          pullCfg.omega,
          pullCfg.zeta,
          dt
        )
        const glowCfg = glowLit ? SPRINGS.glowRise : SPRINGS.glowFade
        const movingGlow = stepSpring(glowSpring, glowLit ? 1 : 0, glowCfg.omega, glowCfg.zeta, dt)
        const movingSpread =
          glowLit || glowSpring.x > 0.004
            ? stepSpring(
                glowSpreadSpring,
                glowLit || glowSpring.x > 0.004 ? 1 : 0,
                SPRINGS.glowSpread.omega,
                SPRINGS.glowSpread.zeta,
                dt
              )
            : ((glowSpreadSpring.x = 0), (glowSpreadSpring.v = 0), false)

        applyTransform()
        applyGlow()

        const stillBusy =
          movingScale ||
          movingHx ||
          movingHy ||
          movingPx ||
          movingPy ||
          movingGlow ||
          movingSpread ||
          glowHold > 0 ||
          pressed
        if (stillBusy) {
          rafId = window.requestAnimationFrame(tick)
        } else {
          lastTime = 0
        }
      }

      const wakeLoop = () => {
        if (disposed || rafId) {
          return
        }
        lastTime = performance.now()
        rafId = window.requestAnimationFrame(tick)
      }

      const handlePointerEnter = (event: PointerEvent) => {
        if (event.pointerType === 'mouse' && !latestRef.current.disabled) {
          hovered = true
          wakeLoop()
        }
      }

      const handlePointerLeave = (event: PointerEvent) => {
        if (event.pointerType === 'mouse') {
          hovered = false
          wakeLoop()
        }
      }

      const handlePointerDown = (event: PointerEvent) => {
        if (latestRef.current.disabled || (event.pointerType === 'mouse' && event.button !== 0)) {
          return
        }
        activePointerId = event.pointerId
        pressed = true
        suppressClickRef.current = false
        pressOriginX = event.clientX
        pressOriginY = event.clientY
        pointerOffsetX = 0
        pointerOffsetY = 0
        targetPullX = 0
        targetPullY = 0

        const rect = shell.getBoundingClientRect()
        if (glow && rect.width > 0 && rect.height > 0) {
          const pctX = clamp(((event.clientX - rect.left) / rect.width) * 100, 8, 92)
          const pctY = clamp(((event.clientY - rect.top) / rect.height) * 100, 8, 92)
          glow.style.setProperty('--lg-glow-x', `${pctX.toFixed(1)}%`)
          glow.style.setProperty('--lg-glow-y', `${pctY.toFixed(1)}%`)
        }
        glowHold = 0.2
        glowSpreadSpring.x = 0
        glowSpreadSpring.v = 0

        try {
          button.setPointerCapture(event.pointerId)
        } catch {
          // 忽略不支持指针捕获的 WebView
        }
        wakeLoop()
      }

      const handlePointerMove = (event: PointerEvent) => {
        if (activePointerId === null || event.pointerId !== activePointerId) {
          return
        }
        pointerOffsetX = event.clientX - pressOriginX
        pointerOffsetY = event.clientY - pressOriginY
        const side = Math.max(shell.offsetWidth, shell.offsetHeight, 36)
        const reach = PULL_SMALL_REACH + PULL_SMALL_REACH_PER_PX * side
        targetPullX = rubberBandPull(pointerOffsetX, reach)
        targetPullY = rubberBandPull(pointerOffsetY, reach)
        wakeLoop()
      }

      const finishPointer = (event: PointerEvent, cancelled: boolean) => {
        if (activePointerId === null || event.pointerId !== activePointerId) {
          return
        }
        const dist = Math.hypot(pointerOffsetX, pointerOffsetY)
        if (cancelled || dist > CANCEL_CLICK_DISTANCE_PX) {
          suppressClickRef.current = true
        }
        activePointerId = null
        pressed = false
        targetPullX = 0
        targetPullY = 0
        if (event.pointerType !== 'mouse') {
          hovered = false
        }
        try {
          if (button.hasPointerCapture(event.pointerId)) {
            button.releasePointerCapture(event.pointerId)
          }
        } catch {
          // ignore
        }
        wakeLoop()
      }

      const handlePointerUp = (event: PointerEvent) => finishPointer(event, false)
      const handlePointerCancel = (event: PointerEvent) => finishPointer(event, true)

      button.addEventListener('pointerenter', handlePointerEnter)
      button.addEventListener('pointerleave', handlePointerLeave)
      button.addEventListener('pointerdown', handlePointerDown)
      button.addEventListener('pointermove', handlePointerMove)
      button.addEventListener('pointerup', handlePointerUp)
      button.addEventListener('pointercancel', handlePointerCancel)

      return () => {
        disposed = true
        if (rafId) {
          window.cancelAnimationFrame(rafId)
        }
        shell.style.removeProperty('transform')
        if (glow) {
          glow.style.opacity = '0'
          glow.style.removeProperty('transform')
        }
        button.removeEventListener('pointerenter', handlePointerEnter)
        button.removeEventListener('pointerleave', handlePointerLeave)
        button.removeEventListener('pointerdown', handlePointerDown)
        button.removeEventListener('pointermove', handlePointerMove)
        button.removeEventListener('pointerup', handlePointerUp)
        button.removeEventListener('pointercancel', handlePointerCancel)
      }
    }, [enabled])

    // 2. WebGL2 液态玻璃圆球与缓存背景折射管线（仅 glass 模式且非低性能档时启用）
    useEffect(() => {
      const button = buttonRef.current
      const canvas = canvasRef.current
      if (!button || !canvas || surface !== 'glass' || !active || isLowPerfTier()) {
        setGlassReady(false)
        delete button?.dataset.glassReady
        return
      }

      let disposed = false
      const syncCanvasPlacement = (w: number, h: number) => {
        const safeW = Math.max(24, w)
        const safeH = Math.max(24, h)
        const { padX, padTop, padBottom } = computeButtonGlassPadding(safeH)
        canvas.style.left = `${-padX}px`
        canvas.style.top = `${-padTop}px`
        canvas.style.width = `${safeW + padX * 2}px`
        canvas.style.height = `${safeH + padTop + padBottom}px`
      }

      let measured = false
      const measureHost = () => {
        const w = button.offsetWidth || latestRef.current.size
        const h = button.offsetHeight || latestRef.current.size
        if (w > 0 && h > 0) {
          const changed = !measured || sizeRef.current.width !== w || sizeRef.current.height !== h
          measured = true
          if (!changed) {
            return
          }
          sizeRef.current = { width: w, height: h }
          syncCanvasPlacement(w, h)
          handleRef.current?.invalidate()
        }
      }
      measureHost()

      const observer = new ResizeObserver(measureHost)
      observer.observe(button)

      const readSpec = (): GlassViewSpec => {
        const current = latestRef.current
        const w = Math.max(sizeRef.current.width || current.size, 24)
        const h = Math.max(sizeRef.current.height || current.size, 24)
        const unit = h / DESIGN_HEIGHT
        const { padX, padTop, padBottom } = computeButtonGlassPadding(h)
        const totalW = w + padX * 2
        const totalH = h + padTop + padBottom

        return {
          width: totalW,
          height: totalH,
          unit,
          cursorLight: true,
          pressHost: button,
          paintBackdrop(bg, tokens, theme) {
            drawBackdropRegion({
              bg,
              host: button,
              width: w,
              height: h,
              padX,
              padTop,
              padBottom,
              sourceEl: current.backdropSourceRef?.current ?? null,
              tokens,
              theme,
            })
          },
          lens(theme) {
            const isDark = theme === 'dark'
            const isClear = current.glassVariant === 'clear'
            const shadowSpec = getButtonShadowSpec(theme, current.glassVariant)
            const hx = w / 2 / unit
            const hy = h / 2 / unit

            return {
              x: (padX + w / 2) / unit,
              y: (padTop + h / 2) / unit,
              hx,
              hy,
              radius: Math.min(hx, hy),
              bevel: DESIGN_HEIGHT * (isClear ? 0.48 : 0.44),
              refract: isClear ? 40 : 36,
              mag: isClear ? 0.08 : 0.05,
              disp: isClear ? 0.18 : 0.16,
              blurCenter: isClear ? 0.25 : 0.35,
              blurEdge: isClear ? 1.8 : 2.0,
              frostBlurSigma: (isClear ? 1.5 : 2.6) / unit,
              frost: isClear ? (isDark ? 0.28 : 0.32) : isDark ? 0.56 : 0.6,
              frostCenter: isClear
                ? isDark
                  ? '#222633'
                  : '#ffffff'
                : isDark
                  ? '#262934'
                  : '#ffffff',
              frostEdge: isClear
                ? isDark
                  ? '#161922'
                  : '#edf2f9'
                : isDark
                  ? '#181a22'
                  : '#edf2f9',
              rim: isClear ? (isDark ? 0.7 : 0.66) : isDark ? 0.62 : 0.58,
              topRefl: isClear ? (isDark ? 0.22 : 0.24) : isDark ? 0.16 : 0.18,
              inner: isClear ? (isDark ? 0.07 : 0.06) : isDark ? 0.06 : 0.05,
              caustic: isClear ? 0.06 : isDark ? 0.04 : 0.05,
              saturation: isClear ? (isDark ? 1.6 : 1.65) : isDark ? 1.6 : 1.7,
              hideOutsideBase: true,
              outlineColor: isDark ? '#ffffff' : '#000000',
              outlineAlpha: isClear ? (isDark ? 0.18 : 0.1) : isDark ? 0.16 : 0.09,
              outlineWidth: (isClear ? 0.9 : 0.85) / unit,
              shadowFlush: 0,
              shadowOpacity: shadowSpec.opacity,
              shadowSoftness: shadowSpec.softness,
              shadowOffset: shadowSpec.offset,
              stretchX: 1,
              stretchY: 1,
              shiftX: 0,
            }
          },
        }
      }

      getGlassControlRuntime()
        .then((runtime) => runtime.createView(canvas, readSpec))
        .then((view) => {
          if (disposed) {
            view.dispose()
            return
          }
          handleRef.current = view
          button.dataset.glassReady = 'true'
          setGlassReady(true)
          view.invalidate()
        })
        .catch(() => {
          if (!disposed) {
            delete button.dataset.glassReady
            setGlassReady(false)
          }
        })

      return () => {
        disposed = true
        observer.disconnect()
        delete button.dataset.glassReady
        handleRef.current?.dispose()
        handleRef.current = null
      }
    }, [active, surface])

    useEffect(() => {
      handleRef.current?.invalidate()
    }, [size, glassVariant, active, backdropRefreshKey, backdropSourceRef, backdropScrollRef])

    // 监听下层滚动区域并节流重采背景，使用 capture 兼容嵌套滚动容器
    useEffect(() => {
      const scrollEl = backdropScrollRef?.current
      if (!scrollEl || surface !== 'glass' || !active || isLowPerfTier()) {
        return
      }
      let lastRefreshAt = 0
      let settleTimer = 0
      const triggerRefresh = () => {
        lastRefreshAt = performance.now()
        handleRef.current?.invalidate()
      }
      const onScroll = () => {
        const elapsed = performance.now() - lastRefreshAt
        if (elapsed >= BACKDROP_THROTTLE_MS) {
          triggerRefresh()
        }
        window.clearTimeout(settleTimer)
        settleTimer = window.setTimeout(triggerRefresh, BACKDROP_SETTLE_MS)
      }
      scrollEl.addEventListener('scroll', onScroll, { passive: true, capture: true })
      return () => {
        scrollEl.removeEventListener('scroll', onScroll, { capture: true })
        window.clearTimeout(settleTimer)
      }
    }, [backdropScrollRef, active, surface, backdropRefreshKey])

    const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
      if (suppressClickRef.current) {
        suppressClickRef.current = false
        event.preventDefault()
        event.stopPropagation()
        return
      }
      onClick?.(event)
    }

    const buttonStyle: CSSProperties | undefined =
      size === undefined
        ? style
        : {
            ...style,
            ['--lg-btn-size' as string]: `${size}px`,
          }

    const buttonNode = (
      <button
        ref={assignButtonRef}
        type="button"
        disabled={disabled}
        tabIndex={tabIndex}
        data-glass-off={!enabled || undefined}
        className={clsx(enabled && styles.btn, enabled && surface === 'plain' && styles.plainBtn, className)}
        style={buttonStyle}
        aria-label={ariaLabel ?? tooltip}
        aria-expanded={ariaExpanded}
        title={tooltip ? undefined : title}
        onClick={enabled ? handleClick : onClick}
        onPointerDown={onPointerDown}
        onTouchStart={onTouchStart}
      >
        {enabled ? (
          <span
            ref={shellRef}
            className={clsx(styles.shell, surface === 'plain' && styles.plainShell, shellClassName)}
          >
            {surface === 'glass' ? (
              <>
                <span
                  className={clsx(
                    styles.fallback,
                    glassVariant === 'clear' && styles.fallbackClear,
                    fallbackClassName
                  )}
                  aria-hidden="true"
                />
                <canvas
                  ref={canvasRef}
                  className={clsx(styles.canvas, !glassReady && styles.canvasHidden)}
                  aria-hidden="true"
                />
              </>
            ) : null}
            <span
              ref={glowRef}
              className={clsx(styles.glow, surface === 'plain' && styles.plainGlow)}
              aria-hidden="true"
            />
            <span className={clsx(styles.icon, iconClassName)} aria-hidden="true">
              {icon}
            </span>
          </span>
        ) : icon}
      </button>
    )

    return tooltip ? (
      <Tooltip content={tooltip} placement={tooltipPlacement}>
        {buttonNode}
      </Tooltip>
    ) : (
      buttonNode
    )
  }
)
