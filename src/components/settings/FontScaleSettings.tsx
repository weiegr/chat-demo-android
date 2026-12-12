/**
 * 字体缩放设置页与液态玻璃滑块：
 * 滑块光学、几何与弹簧物理参照 bilalgursen/liquid-glass RangeSlider (MIT，
 * Copyright (c) 2026 Bilal Abdullah Gürşen)。完整许可见 THIRD_PARTY_NOTICES.md。
 */
import clsx from 'clsx'
import {
  startTransition,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import { useSystemFontScale } from '../../app/fontScale.js'
import { isLowPerfTier } from '../../app/perfTier.js'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import {
  DEFAULT_FONT_SCALE,
  FONT_SCALE_STEP,
  MAX_FONT_SCALE,
  MIN_FONT_SCALE,
  normalizeFontScale,
  setFontScale,
  setFontScaleFollowSystem,
  useSettings,
} from '../../services/settings.js'
import { Switch } from '../base/Switch.js'
import {
  drawRoundRect,
  getGlassControlRuntime,
  lerp,
  PRESS,
  pressedLens,
  saturate,
  sliderOptics,
  smoothstep,
  stepSpring,
  stepSpringConfig,
  type GlassViewHandle,
  type GlassViewSpec,
} from '../base/liquidGlassControlRuntime.js'
import styles from './FontScaleSettings.module.css'

const SCALE_STOPS = Array.from(
  { length: Math.round((MAX_FONT_SCALE - MIN_FONT_SCALE) / FONT_SCALE_STEP) + 1 },
  (_, index) => Math.round((MIN_FONT_SCALE + index * FONT_SCALE_STEP) * 100) / 100
)

const STOP_COUNT = SCALE_STOPS.length

/** 沿用原仓库 RangeSlider 的设计单位体系（轨道高 32 单位 → 10px，120 单位完整按压透镜）。 */
const TRACK = 32
const TRACK_H = 10
const UNIT = TRACK_H / TRACK
const REST = { w: 132, h: 68 }
const LENS = { w: 245, h: 120 }
const REST_HX_PX = (REST.w * UNIT) / 2
/** 端点中心较静止胶囊半宽内收约 1.25px，确保静止与欠阻尼回弹时完整包覆轨道端帽不露边。 */
const END_INSET = REST.w / 2 - 4
const END_INSET_PX = END_INSET * UNIT
/** 画布四周外扩（设计单位）：完整容纳按压膨胀、弹性拉伸与柔和投影而不裁切。 */
const MARGIN = { x: 104, top: 96, bottom: 200 }
const MARGIN_X_PX = MARGIN.x * UNIT
const MARGIN_TOP_PX = MARGIN.top * UNIT
const CANVAS_H_PX = (MARGIN.top + MARGIN.bottom) * UNIT
const MOTION_STRETCH = 3
const MOTION_SMOOTHING = 30
const SNAP_OMEGA = 24
const SNAP_ZETA = 0.78
const GLIDE_OMEGA = 18
const GLIDE_ZETA = 0.82
const DOT_R = 2.1

type DragState = {
  id: number
  startX: number
  startFraction: number
  beforeScale: number
  moved: boolean
  jumped: boolean
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
const scaleToFraction = (scale: number) =>
  clamp01((scale - MIN_FONT_SCALE) / (MAX_FONT_SCALE - MIN_FONT_SCALE))
const fractionToScale = (fraction: number) =>
  MIN_FONT_SCALE + clamp01(fraction) * (MAX_FONT_SCALE - MIN_FONT_SCALE)

const FontScaleSlider = ({
  scale,
  disabled,
  glass,
  fillRef,
  ariaLabel,
  onDragStart,
  onPreview,
  onCommit,
  onMotionSettled,
}: {
  scale: number
  disabled: boolean
  glass: boolean
  fillRef: RefObject<HTMLDivElement>
  ariaLabel: string
  onDragStart?: () => void
  onPreview: (scale: number) => void
  onCommit: (scale: number, deferGlobal?: boolean) => void
  onMotionSettled?: () => void
}) => {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const viewRef = useRef<GlassViewHandle | null>(null)
  const readyRef = useRef(false)
  const posRef = useRef({ x: scaleToFraction(scale), v: 0 })
  const pressRef = useRef({ x: 0, v: 0 })
  const stretchRef = useRef(0)
  const pressedRef = useRef(false)
  const glideRef = useRef(false)
  const justDraggedRef = useRef(false)
  const followPreviewRef = useRef(false)
  const awaitSettleRef = useRef(false)
  const prevScaleRef = useRef(scale)
  const targetRef = useRef(scaleToFraction(scale))
  const dragRef = useRef<DragState | null>(null)
  const onPreviewRef = useRef(onPreview)
  onPreviewRef.current = onPreview
  const onMotionSettledRef = useRef(onMotionSettled)
  onMotionSettledRef.current = onMotionSettled

  // 外部值（点标签、键盘方向键、跟随系统、恢复默认）变化时让滑块平滑过渡。
  useEffect(() => {
    const prev = prevScaleRef.current
    prevScaleRef.current = scale
    if (dragRef.current !== null) {
      return
    }
    const next = scaleToFraction(scale)
    targetRef.current = next
    if (justDraggedRef.current) {
      justDraggedRef.current = false
    } else if (Math.abs(scale - prev) > 0.001) {
      if (Math.abs(next - posRef.current.x) > 0.08) {
        glideRef.current = true
      }
      if (readyRef.current) {
        followPreviewRef.current = true
        awaitSettleRef.current = true
      }
    }
    viewRef.current?.invalidate()
  }, [scale])

  // 禁用时立即清理拖动与按压态，避免透镜卡在膨胀状态。
  useEffect(() => {
    if (!disabled) {
      return
    }
    dragRef.current = null
    pressedRef.current = false
    glideRef.current = false
    followPreviewRef.current = false
    awaitSettleRef.current = false
    viewRef.current?.invalidate()
  }, [disabled])

  useEffect(() => {
    const canvas = canvasRef.current
    const host = hostRef.current
    if (!glass || !canvas || !host) {
      return
    }
    let disposed = false
    let width = host.clientWidth
    let lastPreviewScale = -1
    const pos = posRef.current
    const press = pressRef.current
    const observer = new ResizeObserver(() => {
      width = host.clientWidth
      viewRef.current?.invalidate()
    })
    observer.observe(host)

    const glassCenter = () => {
      const length = Math.max(width / UNIT, 1)
      const travelDesign = Math.max(length - END_INSET * 2, 1)
      const lens = pressedLens(press.x, REST, LENS, 1, sliderOptics)
      const pc = saturate(press.x)
      const inset = Math.min(END_INSET, lens.hx * (1 - 0.44 * pc))
      const rawX = END_INSET + pos.x * travelDesign
      const x = Math.min(length - inset, Math.max(inset, rawX))
      return { lens, x }
    }

    const spec = (): GlassViewSpec => ({
      width: width + MARGIN_X_PX * 2,
      height: CANVAS_H_PX,
      unit: UNIT,
      cursorLight: true,
      repaintOnMotion: true,
      step(dt, reducedMotion) {
        const target = targetRef.current
        if (reducedMotion) {
          pos.x = target
          pos.v = 0
          press.x = pressedRef.current ? 1 : 0
          press.v = 0
          stretchRef.current = 0
          glideRef.current = false
          if (followPreviewRef.current) {
            followPreviewRef.current = false
            onPreviewRef.current(normalizeFontScale(fractionToScale(target)))
          }
          if (awaitSettleRef.current) {
            awaitSettleRef.current = false
            onMotionSettledRef.current?.()
          }
          return false
        }
        const dragging = dragRef.current !== null
        if (glideRef.current && Math.abs(pos.x - target) < 0.03) {
          glideRef.current = false
        }
        const omega = dragging ? MOTION_SMOOTHING : glideRef.current ? GLIDE_OMEGA : SNAP_OMEGA
        const zeta = dragging ? 1 : glideRef.current ? GLIDE_ZETA : SNAP_ZETA
        const moving = stepSpring(pos, target, omega, zeta, dt)
        const travelDesign = Math.max(width / UNIT - END_INSET * 2, 1)
        const speed = pos.v * travelDesign
        const targetStretch = Math.max(-0.045, Math.min(0.045, speed * 3e-5 * MOTION_STRETCH))
        stretchRef.current += (targetStretch - stretchRef.current) * Math.min(1, dt * 18)
        const pressTarget = pressedRef.current ? 1 : glideRef.current ? 0.85 : 0
        const pressing = stepSpringConfig(press, pressTarget, PRESS, dt)

        // 松手磁吸或点击标签滑行期间，让预览字号随弹簧平滑收敛，避免松手瞬间跳变。
        if (!dragging && followPreviewRef.current) {
          if (Math.abs(pos.x - target) < 0.002 && Math.abs(pos.v) < 0.02) {
            followPreviewRef.current = false
            const exact = normalizeFontScale(fractionToScale(target))
            lastPreviewScale = exact
            onPreviewRef.current(exact)
          } else {
            const liveScale = fractionToScale(pos.x)
            if (Math.abs(liveScale - lastPreviewScale) >= 0.001) {
              lastPreviewScale = liveScale
              onPreviewRef.current(liveScale)
            }
          }
        }

        // 等回弹与透镜收回动画在视觉上基本落定后，再通知页面静默提交全局字号，避免首帧卡顿。
        if (
          !dragging &&
          !pressedRef.current &&
          !glideRef.current &&
          awaitSettleRef.current &&
          Math.abs(pos.x - target) < 0.008 &&
          Math.abs(pos.v) < 0.08 &&
          Math.abs(press.x) < 0.03 &&
          Math.abs(press.v) < 0.15
        ) {
          awaitSettleRef.current = false
          if (followPreviewRef.current) {
            followPreviewRef.current = false
            const exact = normalizeFontScale(fractionToScale(target))
            lastPreviewScale = exact
            onPreviewRef.current(exact)
          }
          onMotionSettledRef.current?.()
        }

        return moving || pressing || Math.abs(stretchRef.current) > 1e-4
      },
      paintBackdrop(bg, tokens, theme) {
        const trackY = MARGIN_TOP_PX - TRACK_H / 2
        drawRoundRect(bg, MARGIN_X_PX, trackY, width, TRACK_H, TRACK_H / 2)
        bg.fillStyle = tokens.track
        bg.fill()

        const travelW = Math.max(1, width - END_INSET_PX * 2)
        const x = clamp01(pos.x)
        // 中间三档蓝灰交界精确对齐节点中心；滑到最左收净至 0，最右铺满整条圆角轨道。
        const leftBlend = smoothstep(0, 0.18, x)
        const rightBlend = smoothstep(0.82, 1, x)
        const centerOffset = END_INSET_PX + x * travelW
        const fillWidth = lerp(centerOffset * leftBlend, width, rightBlend)
        if (fillWidth > 0.5) {
          bg.save()
          drawRoundRect(bg, MARGIN_X_PX, trackY, width, TRACK_H, TRACK_H / 2)
          bg.clip()
          bg.fillStyle = tokens.accent
          bg.fillRect(MARGIN_X_PX, trackY, fillWidth, TRACK_H)
          bg.restore()
        }

        const dark = theme === 'dark'
        for (let index = 0; index < STOP_COUNT; index += 1) {
          const stopOffset = END_INSET_PX + (travelW * index) / (STOP_COUNT - 1)
          const cx = MARGIN_X_PX + stopOffset
          const active = stopOffset <= fillWidth + DOT_R
          bg.beginPath()
          bg.arc(cx, MARGIN_TOP_PX, DOT_R, 0, Math.PI * 2)
          if (active) {
            bg.fillStyle = dark ? 'rgba(255, 255, 255, 0.76)' : 'rgba(255, 255, 255, 0.86)'
          } else {
            bg.fillStyle = dark ? 'rgba(255, 255, 255, 0.34)' : 'rgba(15, 23, 42, 0.24)'
          }
          bg.fill()
        }
      },
      lens(theme) {
        const { lens, x } = glassCenter()
        const stretch = stretchRef.current
        const frostMix = saturate(lens.frost)
        const dark = theme === 'dark'
        return {
          ...lens,
          x: MARGIN.x + x,
          y: MARGIN.top,
          stretchX: 1 + Math.abs(stretch),
          stretchY: 1 - Math.abs(stretch) * 0.45,
          shiftX: stretch * -60,
          // 静止态为明暗统一的实心白色胶囊，按压态完全转为清澈液态玻璃透镜。
          frostCenter: '#ffffff',
          frostEdge: '#e9ebef',
          outlineColor: dark ? '#ffffff' : '#0f172a',
          outlineAlpha: (dark ? 0.14 : 0.1) * frostMix,
          outlineWidth: 0.75 / UNIT,
          shadowOpacity: Math.max(lens.shadowOpacity, (dark ? 0.18 : 0.11) * frostMix),
        }
      },
    })

    getGlassControlRuntime()
      .then((runtime) => runtime.createView(canvas, spec))
      .then((view) => {
        if (disposed) {
          view.dispose()
          return
        }
        viewRef.current = view
        readyRef.current = true
        host.dataset.glassReady = 'true'
      })
      .catch(() => observer.disconnect())

    return () => {
      disposed = true
      observer.disconnect()
      viewRef.current?.dispose()
      viewRef.current = null
      readyRef.current = false
      delete host.dataset.glassReady
    }
  }, [glass])

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!readyRef.current || disabled || event.button !== 0 || dragRef.current) {
      return
    }
    const host = hostRef.current
    if (!host) {
      return
    }
    onDragStart?.()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const rect = host.getBoundingClientRect()
    const x = event.clientX - rect.left
    const travelW = Math.max(1, rect.width - END_INSET_PX * 2)
    const knobX = END_INSET_PX + posRef.current.x * travelW
    let startFraction = targetRef.current
    let jumped = false
    // 点在滑块上时原地按住并相对拖动，避免指尖落下就跳动；点在空白轨道才直接跳到该处。
    if (Math.abs(x - knobX) > REST_HX_PX + 8) {
      startFraction = clamp01((x - END_INSET_PX) / travelW)
      targetRef.current = startFraction
      onPreview(fractionToScale(startFraction))
      jumped = true
    }
    glideRef.current = false
    followPreviewRef.current = false
    awaitSettleRef.current = false
    pressedRef.current = true
    dragRef.current = {
      id: event.pointerId,
      startX: x,
      startFraction,
      beforeScale: scale,
      moved: false,
      jumped,
    }
    viewRef.current?.invalidate()
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || event.pointerId !== drag.id) {
      return
    }
    const host = hostRef.current
    if (!host) {
      return
    }
    const rect = host.getBoundingClientRect()
    const dx = event.clientX - rect.left - drag.startX
    if (!drag.moved && Math.abs(dx) > 3) {
      drag.moved = true
    }
    if (!drag.moved && !drag.jumped) {
      return
    }
    const travelW = Math.max(1, rect.width - END_INSET_PX * 2)
    const fraction = clamp01(drag.startFraction + dx / travelW)
    targetRef.current = fraction
    viewRef.current?.invalidate()
    onPreview(fractionToScale(fraction))
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || event.pointerId !== drag.id) {
      return
    }
    dragRef.current = null
    pressedRef.current = false
    if (event.type === 'pointercancel') {
      targetRef.current = scaleToFraction(drag.beforeScale)
      followPreviewRef.current = true
      awaitSettleRef.current = false
      viewRef.current?.invalidate()
      return
    }
    if (!drag.moved && !drag.jumped) {
      awaitSettleRef.current = true
      viewRef.current?.invalidate()
      return
    }
    // 磁吸只在松手时生效：先让滑块与预览无阻滞地弹回节点，落定后再提交全局字号。
    const index = Math.round(targetRef.current * (STOP_COUNT - 1))
    const snapped = SCALE_STOPS[index]
    targetRef.current = index / (STOP_COUNT - 1)
    if (Math.abs(snapped - scale) > 0.001) {
      justDraggedRef.current = true
    }
    followPreviewRef.current = true
    awaitSettleRef.current = true
    viewRef.current?.invalidate()
    onCommit(snapped, true)
  }

  return (
    <div
      ref={hostRef}
      className={clsx(styles.sliderTrackArea, styles.fontSliderTrackArea)}
      data-disabled={disabled ? '' : undefined}
      aria-disabled={disabled || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div className={styles.sliderRail} aria-hidden="true">
        <div
          className={styles.sliderFill}
          ref={fillRef}
          style={{ width: `${scaleToFraction(scale) * 100}%` }}
        />
        {SCALE_STOPS.map((stop, index) => {
          const left = (index / (STOP_COUNT - 1)) * 100
          const active = stop <= scale + 0.001
          return (
            <span
              key={stop}
              className={clsx(styles.sliderDot, active && styles.sliderDotActive)}
              style={{ left: `${left}%` }}
            />
          )
        })}
      </div>
      {glass && <canvas ref={canvasRef} className={styles.sliderCanvas} aria-hidden="true" />}
      <input
        ref={inputRef}
        type="range"
        className={styles.sliderInput}
        aria-label={ariaLabel}
        min={MIN_FONT_SCALE}
        max={MAX_FONT_SCALE}
        step={FONT_SCALE_STEP}
        value={scale}
        disabled={disabled}
        aria-valuetext={`${Math.round(scale * 100)}%`}
        onChange={(event) => {
          // 玻璃态由外层接管拖动；这里承接键盘、无障碍与关闭玻璃时的原生拖动。
          onCommit(normalizeFontScale(event.currentTarget.valueAsNumber), false)
        }}
      />
    </div>
  )
}

/** 「字体缩放」独立设置页：上方独立滚动预览两条消息，下方固定停靠滑块与「跟随系统字体大小」开关 */
export const FontScalePage = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const glass = useSettings((state) => state.liquidGlassEnabled) && !isLowPerfTier()
  const followSystem = useSettings((state) => state.fontScaleFollowSystem)
  const manualScale = useSettings((state) => state.fontScale)
  const systemScale = useSystemFontScale()

  // 滑块松手磁吸或点击标签期间先用本地值即时响应高亮，等回弹动画落定后再写入全局字号，避免松手帧卡顿。
  const [pendingScale, setPendingScale] = useState<number | null>(null)
  const pendingCommitRef = useRef<number | null>(null)
  const fallbackTimerRef = useRef<number | null>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const fillRef = useRef<HTMLDivElement>(null)
  const initialScaleRef = useRef(followSystem ? systemScale : manualScale)

  const displayedManualScale = pendingScale ?? manualScale
  const currentScale = followSystem ? systemScale : displayedManualScale
  const systemPercent = Math.round(systemScale * 100)

  const clearPendingTimer = useCallback(() => {
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current)
      fallbackTimerRef.current = null
    }
  }, [])

  // 拖动过程不写设置也不触发重渲染，只改预览字号与填充宽度。
  const applyLive = useCallback((scale: number) => {
    previewRef.current?.style.setProperty('--preview-scale', String(scale))
    if (fillRef.current) {
      fillRef.current.style.width = `${scaleToFraction(scale) * 100}%`
    }
  }, [])

  const flushPendingCommit = useCallback(
    (immediate = false) => {
      clearPendingTimer()
      const next = pendingCommitRef.current
      if (next === null) {
        return
      }
      if (immediate) {
        pendingCommitRef.current = null
        setFontScale(next)
        return
      }
      // 避开触发 settle 的动画帧，在下一宏任务以低优先级同步全局字号与后台组件。
      fallbackTimerRef.current = window.setTimeout(() => {
        fallbackTimerRef.current = null
        const target = pendingCommitRef.current
        if (target === null) {
          return
        }
        pendingCommitRef.current = null
        startTransition(() => {
          setFontScale(target)
          setPendingScale(null)
        })
      }, 0)
    },
    [clearPendingTimer]
  )

  const pausePendingCommit = useCallback(() => {
    clearPendingTimer()
  }, [clearPendingTimer])

  const cancelPendingCommit = useCallback(() => {
    clearPendingTimer()
    pendingCommitRef.current = null
  }, [clearPendingTimer])

  // 外部设置（跟随系统、导入快照、键盘调整等）变化时同步预览字号。
  useEffect(() => {
    if (pendingCommitRef.current !== null) {
      return
    }
    applyLive(followSystem ? systemScale : manualScale)
  }, [followSystem, systemScale, manualScale, applyLive])

  // 离开字体缩放页时立刻落盘尚未提交的档位，防止快速返回丢设置。
  useEffect(() => () => flushPendingCommit(true), [flushPendingCommit])

  const commitScale = useCallback(
    (scale: number, deferGlobal = false) => {
      const next = normalizeFontScale(scale)
      if (!deferGlobal || !glass) {
        cancelPendingCommit()
        setPendingScale(null)
        applyLive(next)
        setFontScale(next)
        return
      }
      setPendingScale(next)
      if (Math.abs(next - manualScale) < 0.001) {
        cancelPendingCommit()
        return
      }
      pendingCommitRef.current = next
      clearPendingTimer()
      // 正常由动画落定回调触发；兜底定时器保证最晚 380ms 内必提交。
      fallbackTimerRef.current = window.setTimeout(() => {
        fallbackTimerRef.current = null
        flushPendingCommit(false)
      }, 380)
    },
    [glass, manualScale, applyLive, cancelPendingCommit, clearPendingTimer, flushPendingCommit]
  )

  const handleFollowSystemChange = useCallback(
    (next: boolean) => {
      flushPendingCommit(true)
      setPendingScale(null)
      setFontScaleFollowSystem(next)
    },
    [flushPendingCommit]
  )

  const previewArea = (
    <div
      ref={previewRef}
      className={styles.previewArea}
      style={{ '--preview-scale': String(initialScaleRef.current) } as CSSProperties}
    >
      <div className={styles.previewUserBubble}>{t('settingsFontScalePreviewUser')}</div>
      <div className={styles.previewAssistantText}>{t('settingsFontScalePreviewAssistant')}</div>
    </div>
  )

  const sliderContent = (
    <div className={clsx(styles.sliderBlock, followSystem && styles.sliderBlockDisabled)}>
      <FontScaleSlider
        scale={currentScale}
        disabled={followSystem}
        glass={glass}
        fillRef={fillRef}
        ariaLabel={t('settingsFontScaleSliderLabel')}
        onDragStart={pausePendingCommit}
        onPreview={applyLive}
        onCommit={commitScale}
        onMotionSettled={() => flushPendingCommit(false)}
      />
      <div className={styles.sliderTicks}>
        <button
          type="button"
          className={clsx(
            styles.tickButton,
            styles.tickStart,
            !followSystem &&
              Math.abs(displayedManualScale - MIN_FONT_SCALE) < 0.005 &&
              styles.tickButtonActive
          )}
          disabled={followSystem}
          onClick={() => commitScale(MIN_FONT_SCALE, glass)}
        >
          {t('settingsFontScaleSmall')}
        </button>
        <button
          type="button"
          className={clsx(
            styles.tickButton,
            styles.tickStandard,
            !followSystem &&
              Math.abs(displayedManualScale - DEFAULT_FONT_SCALE) < 0.005 &&
              styles.tickButtonActive
          )}
          disabled={followSystem}
          onClick={() => commitScale(DEFAULT_FONT_SCALE, glass)}
        >
          {t('settingsFontScaleStandard')}
        </button>
        <button
          type="button"
          className={clsx(
            styles.tickButton,
            styles.tickEnd,
            !followSystem &&
              Math.abs(displayedManualScale - MAX_FONT_SCALE) < 0.005 &&
              styles.tickButtonActive
          )}
          disabled={followSystem}
          onClick={() => commitScale(MAX_FONT_SCALE, glass)}
        >
          {t('settingsFontScaleLarge')}
        </button>
      </div>
    </div>
  )

  const followSystemLabel = t('settingsFontScaleFollowSystem')
  const followSystemSwitch = (
    <div className={styles.switchMeta}>
      {followSystem ? <span className={styles.systemPercent}>{systemPercent}%</span> : null}
      <Switch
        checked={followSystem}
        ariaLabel={followSystemLabel}
        onChange={handleFollowSystemChange}
      />
    </div>
  )

  return (
    <div className={clsx(styles.page, isMobile ? styles.mobilePage : styles.desktopPage)}>
      <div className={styles.previewScroll}>{previewArea}</div>
      <div className={styles.controlsDock}>
        <div className={styles.sliderSection}>{sliderContent}</div>
        {isMobile ? (
          <div data-setting-id="fontScaleFollowSystem" className={styles.mobileSwitchCard}>
            <div className={styles.mobileSwitchRow}>
              <span className={styles.switchLabel}>{followSystemLabel}</span>
              {followSystemSwitch}
            </div>
          </div>
        ) : (
          <div data-setting-id="fontScaleFollowSystem" className={styles.desktopSwitchCard}>
            <span className={styles.switchLabel}>{followSystemLabel}</span>
            {followSystemSwitch}
          </div>
        )}
        <p className={isMobile ? styles.mobileHint : styles.desktopHint}>
          {t('settingsFontScaleDesc')}
        </p>
      </div>
    </div>
  )
}
