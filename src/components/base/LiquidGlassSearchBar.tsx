/**
 * 参照 bilalgursen/liquid-glass（MIT，Copyright (c) 2026 Bilal Abdullah Gürşen）
 * GlassInput / GlassSearch / GlassLayer 实现的液态玻璃搜索框：
 * - 单一连续 WebGL2 玻璃本体，带边缘折射、螺旋磨砂、细外描边、指针高光与按压点光；
 * - 激活/输入时右侧操作按钮通过阻尼弹簧平滑从胶囊右端捏离（DROPLET_OUT / DROPLET_IN）成独立液滴，
 *   并在清空或关闭时弹性融回主胶囊体；
 * - 支持挂载背景扫描容器与滚动监听，以真实采样下层卡片与图标产生实时玻璃折射；
 * - 低性能档位或 WebGL2 不可用时自动优雅降级为高通透 CSS 磨砂玻璃胶囊。
 */
import clsx from 'clsx'
import {
  useEffect,
  useRef,
  useState,
  type ChangeEventHandler,
  type CSSProperties,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type MouseEventHandler,
  type PointerEventHandler,
  type ReactNode,
  type RefObject,
  type TouchEventHandler,
} from 'react'
import { useSettings } from '../../services/settings.js'
import { isLowPerfTier } from '../../app/perfTier.js'
import { drawBackdropRegion } from './liquidGlassBackdrop.js'
import {
  DROPLET_IN,
  DROPLET_OUT,
  getGlassControlRuntime,
  lerp,
  smoothstep,
  stepSpringConfig,
  type GlassThemeName,
  type GlassViewHandle,
  type GlassViewSpec,
  type Spring,
} from './liquidGlassControlRuntime.js'
import styles from './LiquidGlassSearchBar.module.css'

const DESIGN_HEIGHT = 120
const DROPLET_GAP = 0.25
const BORDER_FADE_PX = 14
const BACKDROP_THROTTLE_MS = 90
const BACKDROP_SETTLE_MS = 70

const getSearchShadowSpec = (theme: GlassThemeName) => {
  const isDark = theme === 'dark'
  return {
    opacity: isDark ? 0.17 : 0.075,
    softness: 22,
    offset: isDark ? 11 : 12,
  }
}

const computeSearchGlassPadding = (height: number) => {
  const safeH = Math.max(24, height)
  const unit = safeH / DESIGN_HEIGHT
  // 按最宽亮色阴影算足画布边界，彻底避开着色器外缘 14px 安全渐隐裁切
  const light = getSearchShadowSpec('light')
  const dark = getSearchShadowSpec('dark')
  const maxSoftness = Math.max(light.softness, dark.softness)
  const minOffset = Math.min(light.offset, dark.offset)
  const maxOffset = Math.max(light.offset, dark.offset)
  const farSpread = maxSoftness * 1.5 * unit
  const minOffsetY = minOffset * 1.6 * unit
  const maxOffsetY = maxOffset * 1.6 * unit

  return {
    padX: Math.max(16, Math.ceil(farSpread) + BORDER_FADE_PX),
    padTop: Math.max(14, Math.ceil(Math.max(0, farSpread - minOffsetY)) + BORDER_FADE_PX),
    padBottom: Math.max(20, Math.ceil(maxOffsetY + farSpread) + BORDER_FADE_PX),
  }
}

interface UseLiquidGlassCapsuleOptions {
  hostRef: RefObject<HTMLElement>
  canvasRef: RefObject<HTMLCanvasElement>
  height: number
  dropletOpen: boolean
  active: boolean
  backdropSourceRef?: RefObject<HTMLElement>
  backdropScrollRef?: RefObject<HTMLElement>
  backdropRefreshKey?: unknown
}

const useLiquidGlassCapsule = ({
  hostRef,
  canvasRef,
  height,
  dropletOpen,
  active,
  backdropSourceRef,
  backdropScrollRef,
  backdropRefreshKey,
}: UseLiquidGlassCapsuleOptions): boolean => {
  const handleRef = useRef<GlassViewHandle | null>(null)
  const [glassReady, setGlassReady] = useState(false)
  const sizeRef = useRef({ width: 0, height })
  const dropSpringRef = useRef<Spring>({ x: dropletOpen ? 1 : 0, v: 0 })
  const closingRef = useRef(dropletOpen ? 0 : 1)

  const latestRef = useRef({
    height,
    dropletOpen,
    active,
    backdropSourceRef,
  })
  latestRef.current = {
    height,
    dropletOpen,
    active,
    backdropSourceRef,
  }

  useEffect(() => {
    const host = hostRef.current
    const canvas = canvasRef.current
    if (!host || !canvas || !active || isLowPerfTier()) {
      setGlassReady(false)
      host?.removeAttribute('data-glass-ready')
      return
    }

    let disposed = false
    const syncCanvasPlacement = (w: number, h: number) => {
      const safeW = Math.max(2, w)
      const safeH = Math.max(24, h)
      const { padX, padTop, padBottom } = computeSearchGlassPadding(safeH)
      canvas.style.left = `${-padX}px`
      canvas.style.top = `${-padTop}px`
      canvas.style.width = `${safeW + padX * 2}px`
      canvas.style.height = `${safeH + padTop + padBottom}px`
    }

    let measured = false
    const measureHost = () => {
      const w = host.offsetWidth
      const h = host.offsetHeight || latestRef.current.height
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
    observer.observe(host)

    const readSpec = (): GlassViewSpec => {
      const current = latestRef.current
      const h = Math.max(sizeRef.current.height || current.height, 24)
      const w = Math.max(sizeRef.current.width, h)
      const unit = h / DESIGN_HEIGHT
      const { padX, padTop, padBottom } = computeSearchGlassPadding(h)

      return {
        width: w + padX * 2,
        height: h + padTop + padBottom,
        unit,
        cursorLight: true,
        pressHost: host,
        step(dt, reducedMotion) {
          const target = current.dropletOpen ? 1 : 0
          if (reducedMotion) {
            dropSpringRef.current.x = target
            dropSpringRef.current.v = 0
            closingRef.current = current.dropletOpen ? 0 : 1
            return false
          }
          const moving = stepSpringConfig(
            dropSpringRef.current,
            target,
            current.dropletOpen ? DROPLET_OUT : DROPLET_IN,
            dt
          )
          const nextClosing = Math.max(
            0,
            Math.min(1, closingRef.current + (current.dropletOpen ? -1 : 1) * dt * 12)
          )
          const closingMoving = Math.abs(nextClosing - closingRef.current) > 1e-4
          closingRef.current = nextClosing
          return moving || closingMoving
        },
        paintBackdrop(bg, tokens, theme) {
          drawBackdropRegion({
            bg,
            host,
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
          const rawT = Math.max(0, Math.min(1.06, dropSpringRef.current.x))
          const pull = h * (1 + DROPLET_GAP) * rawT
          const bodyW = Math.max(h, w - pull)
          const hx = bodyW / 2 / unit
          const hy = h / 2 / unit
          const bodyX = (-pull / 2) / unit
          const isDark = theme === 'dark'
          const shadowSpec = getSearchShadowSpec(theme)

          const droplet =
            rawT > 0.001
              ? (() => {
                  const bridge =
                    h *
                    0.34 *
                    smoothstep(0, 0.15, rawT) *
                    (1 - smoothstep(0.8, 1, rawT))
                  const dip = Math.hypot(h / 2, pull / 2) - h / 2
                  return {
                    x: (w / 2 - h / 2) / unit,
                    r: hy,
                    k: lerp(bridge, Math.min(bridge, 4 * dip), closingRef.current) / unit,
                  }
                })()
              : undefined

          return {
            x: (padX + w / 2) / unit,
            y: (padTop + h / 2) / unit,
            hx,
            hy,
            radius: hy,
            bodyX,
            droplet,
            bevel: DESIGN_HEIGHT * 0.42,
            refract: 34,
            mag: 0,
            disp: 0.14,
            blurCenter: 0.35,
            blurEdge: 2.2,
            frostBlurSigma: 3.5 / unit,
            frost: isDark ? 0.62 : 0.66,
            frostCenter: isDark ? '#262934' : '#ffffff',
            frostEdge: isDark ? '#181a22' : '#edf2f9',
            rim: isDark ? 0.58 : 0.52,
            topRefl: isDark ? 0.14 : 0.16,
            inner: isDark ? 0.06 : 0.055,
            caustic: isDark ? 0.03 : 0.04,
            saturation: isDark ? 1.6 : 1.75,
            hideOutsideBase: true,
            outlineColor: isDark ? '#ffffff' : '#000000',
            outlineAlpha: isDark ? 0.14 : 0.08,
            outlineWidth: 0.85 / unit,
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
        host.dataset.glassReady = 'true'
        setGlassReady(true)
        view.invalidate()
      })
      .catch(() => {
        if (!disposed) {
          delete host.dataset.glassReady
          setGlassReady(false)
        }
      })

    return () => {
      disposed = true
      observer.disconnect()
      delete host.dataset.glassReady
      handleRef.current?.dispose()
      handleRef.current = null
    }
  }, [active, hostRef, canvasRef])

  useEffect(() => {
    handleRef.current?.invalidate()
  }, [height, dropletOpen, active, backdropRefreshKey, backdropSourceRef, backdropScrollRef])

  // 滚动画布下方的列表内容时节流重采背景，产生真实的液态玻璃折射流动
  useEffect(() => {
    const scrollEl = backdropScrollRef?.current
    if (!scrollEl || !active || isLowPerfTier()) {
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
    scrollEl.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scrollEl.removeEventListener('scroll', onScroll)
      window.clearTimeout(settleTimer)
    }
  }, [backdropScrollRef, active, backdropRefreshKey])

  return glassReady
}

export interface LiquidGlassSearchBarProps {
  inputRef: RefObject<HTMLInputElement>
  value: string
  placeholder: string
  ariaLabel?: string
  height?: number
  leadingIcon: ReactNode
  dropletOpen: boolean
  actionLabel: string
  actionIcon: ReactNode
  actionPreventFocusLoss?: boolean
  active?: boolean
  tabIndex?: number
  enterKeyHint?: 'enter' | 'done' | 'go' | 'next' | 'previous' | 'search' | 'send'
  autoComplete?: string
  autoCorrect?: string
  spellCheck?: boolean
  backdropSourceRef?: RefObject<HTMLElement>
  backdropScrollRef?: RefObject<HTMLElement>
  backdropRefreshKey?: unknown
  className?: string
  inputClassName?: string
  onChange: ChangeEventHandler<HTMLInputElement>
  onFocus?: FocusEventHandler<HTMLInputElement>
  onBlur?: FocusEventHandler<HTMLInputElement>
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>
  onActionClick: () => void
  onTouchStart?: TouchEventHandler<HTMLDivElement>
  onPointerDown?: PointerEventHandler<HTMLDivElement>
}

export const LiquidGlassSearchBar = ({
  inputRef,
  value,
  placeholder,
  ariaLabel,
  height = 44,
  leadingIcon,
  dropletOpen,
  actionLabel,
  actionIcon,
  actionPreventFocusLoss = false,
  active = true,
  tabIndex,
  enterKeyHint,
  autoComplete = 'off',
  autoCorrect = 'off',
  spellCheck = false,
  backdropSourceRef,
  backdropScrollRef,
  backdropRefreshKey,
  className,
  inputClassName,
  onChange,
  onFocus,
  onBlur,
  onKeyDown,
  onActionClick,
  onTouchStart,
  onPointerDown,
}: LiquidGlassSearchBarProps) => {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const enabled = useSettings((state) => state.liquidGlassEnabled)
  const glassReady = useLiquidGlassCapsule({
    hostRef,
    canvasRef,
    height,
    dropletOpen,
    active: enabled && active,
    backdropSourceRef,
    backdropScrollRef,
    backdropRefreshKey,
  })

  const preventFocus: MouseEventHandler<HTMLButtonElement> | undefined = actionPreventFocusLoss
    ? (event) => event.preventDefault()
    : undefined

  return (
    <div
      ref={hostRef}
      data-glass-off={!enabled || undefined}
      style={{ '--lg-search-h': `${height}px` } as CSSProperties}
      className={clsx(styles.host, className)}
      onTouchStart={onTouchStart}
      onPointerDown={onPointerDown}
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          !event.target.closest('button') &&
          event.target !== inputRef.current
        ) {
          inputRef.current?.focus({ preventScroll: true })
        }
      }}
    >
      {enabled ? (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className={clsx(styles.canvas, !glassReady && styles.canvasHidden)}
        />
      ) : null}
      <span
        aria-hidden="true"
        className={clsx(styles.fallbackBody, dropletOpen && styles.fallbackBodyApart)}
      />
      <div className={clsx(styles.bodyRow, dropletOpen && styles.bodyRowApart)}>
        <span className={styles.leadingIcon} aria-hidden="true">
          {leadingIcon}
        </span>
        <input
          ref={inputRef}
          type="text"
          tabIndex={tabIndex}
          className={clsx(styles.input, inputClassName)}
          value={value}
          placeholder={placeholder}
          aria-label={ariaLabel ?? placeholder}
          enterKeyHint={enterKeyHint}
          autoComplete={autoComplete}
          autoCorrect={autoCorrect}
          spellCheck={spellCheck}
          onChange={onChange}
          onFocus={onFocus}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
        />
      </div>
      <button
        type="button"
        tabIndex={dropletOpen ? 0 : -1}
        disabled={!dropletOpen}
        aria-hidden={!dropletOpen || undefined}
        aria-label={actionLabel}
        className={clsx(styles.dropletButton, !dropletOpen && styles.dropletButtonHidden)}
        onPointerDown={actionPreventFocusLoss ? (event) => event.preventDefault() : undefined}
        onMouseDown={preventFocus}
        onClick={onActionClick}
      >
        <span
          aria-hidden="true"
          className={clsx(styles.fallbackDroplet, dropletOpen && styles.fallbackDropletVisible)}
        />
        <span
          aria-hidden="true"
          className={clsx(styles.dropletIcon, dropletOpen && styles.dropletIconVisible)}
        >
          {actionIcon}
        </span>
      </button>
    </div>
  )
}

export interface LiquidGlassSearchEntryProps {
  height: number
  active?: boolean
  dataMobileSearchEntry?: boolean
  ariaLabel: string
  className?: string
  onClick: () => void
  children: ReactNode
}

export const LiquidGlassSearchEntry = ({
  height,
  active = true,
  dataMobileSearchEntry = false,
  ariaLabel,
  className,
  onClick,
  children,
}: LiquidGlassSearchEntryProps) => {
  const hostRef = useRef<HTMLButtonElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const enabled = useSettings((state) => state.liquidGlassEnabled)
  const glassReady = useLiquidGlassCapsule({
    hostRef,
    canvasRef,
    height,
    dropletOpen: false,
    active: enabled && active,
  })

  return (
    <button
      ref={hostRef}
      data-glass-off={!enabled || undefined}
      type="button"
      style={{ '--lg-search-h': `${height}px` } as CSSProperties}
      className={clsx(styles.host, styles.entryHost, className)}
      data-mobile-search-entry={dataMobileSearchEntry ? 'true' : undefined}
      aria-label={ariaLabel}
      onClick={onClick}
    >
      {enabled ? (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className={clsx(styles.canvas, !glassReady && styles.canvasHidden)}
        />
      ) : null}
      <span aria-hidden="true" className={styles.fallbackBody} />
      <span className={styles.entryContent}>{children}</span>
    </button>
  )
}
