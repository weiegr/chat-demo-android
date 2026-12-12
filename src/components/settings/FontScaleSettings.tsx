import clsx from 'clsx'
import {
  useEffect,
  useRef,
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
  PRESS,
  pressedLens,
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

/** 玻璃轨道几何，沿用「上下文压缩」滑块的设计单位与 10px 圆角轨道。 */
const UNIT = 0.32
const BLEED = 16
const RAIL_H = 10
const RAIL_Y = 27
const RAIL_INSET = 11
const KNOB_REST = { w: 132, h: 68 }
const KNOB_HELD = { w: 170, h: 92 }
const DOT_R = 3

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
  onPreview,
  onCommit,
}: {
  scale: number
  disabled: boolean
  glass: boolean
  fillRef: RefObject<HTMLDivElement>
  ariaLabel: string
  onPreview: (scale: number) => void
  onCommit: (scale: number) => void
}) => {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const viewRef = useRef<GlassViewHandle | null>(null)
  const readyRef = useRef(false)
  const posRef = useRef({ x: scaleToFraction(scale), v: 0 })
  const pressRef = useRef({ x: 0, v: 0 })
  const targetRef = useRef(scaleToFraction(scale))
  const dragRef = useRef<number | null>(null)

  // 外部值（点标签、跟随系统、恢复默认）变化时让滑块跟过去。
  useEffect(() => {
    if (dragRef.current !== null) {
      return
    }
    targetRef.current = scaleToFraction(scale)
    viewRef.current?.invalidate()
  }, [scale])

  useEffect(() => {
    const canvas = canvasRef.current
    const host = hostRef.current
    if (!glass || !canvas || !host) {
      return
    }
    let disposed = false
    let width = host.clientWidth
    const pos = posRef.current
    const press = pressRef.current
    const observer = new ResizeObserver(() => {
      width = host.clientWidth
      viewRef.current?.invalidate()
    })
    observer.observe(host)

    const spec = (): GlassViewSpec => {
      const railLength = Math.max(1, width - RAIL_INSET * 2)
      const railX = BLEED + RAIL_INSET
      return {
        width: width + BLEED * 2,
        height: 64,
        unit: UNIT,
        cursorLight: true,
        repaintOnMotion: true,
        step(dt, reducedMotion, pressed) {
          if (reducedMotion) {
            pos.x = targetRef.current
            pos.v = 0
            press.x = pressed ? 1 : 0
            press.v = 0
            return false
          }
          // 拖动时贴着手指走；松手后带一点回弹地吸到最近的节点。
          const dragging = dragRef.current !== null
          const moving = stepSpring(
            pos,
            targetRef.current,
            dragging ? 30 : 26,
            dragging ? 1 : 0.8,
            dt
          )
          const pressing = stepSpringConfig(press, pressed ? 1 : 0, PRESS, dt)
          return moving || pressing
        },
        paintBackdrop(bg, tokens, theme) {
          drawRoundRect(bg, railX, RAIL_Y, railLength, RAIL_H, RAIL_H / 2)
          bg.fillStyle = tokens.track
          bg.fill()
          const filled = railLength * clamp01(pos.x)
          if (filled > 1) {
            // 裁剪到轨道形状后填矩形，填充的右缘是平口，滑到透镜下面不会露出圆头。
            bg.save()
            drawRoundRect(bg, railX, RAIL_Y, railLength, RAIL_H, RAIL_H / 2)
            bg.clip()
            bg.fillStyle = tokens.accent
            bg.fillRect(railX, RAIL_Y, filled, RAIL_H)
            bg.restore()
          }
          const dark = theme === 'dark'
          const knobX = railX + pos.x * railLength
          for (let index = 0; index < STOP_COUNT; index += 1) {
            const cx = railX + (railLength * index) / (STOP_COUNT - 1)
            // 被滑块盖住的节点不画，避免隔着玻璃看到一个圈。
            if (Math.abs(cx - knobX) < 14) {
              continue
            }
            const active = index / (STOP_COUNT - 1) <= pos.x + 0.002
            bg.beginPath()
            bg.arc(cx, RAIL_Y + RAIL_H / 2, DOT_R, 0, Math.PI * 2)
            // 节点始终用底色填空 + 描边：落在蓝色填充上也能看见。
            bg.fillStyle = dark ? '#20222a' : '#ffffff'
            bg.fill()
            bg.lineWidth = 1.5
            bg.strokeStyle = active ? tokens.accent : dark ? '#5b5f6b' : '#c9cbd2'
            bg.stroke()
          }
        },
        lens() {
          const lens = pressedLens(press.x, KNOB_REST, KNOB_HELD, 0.8)
          return {
            ...lens,
            x: (railX + pos.x * railLength) / UNIT,
            y: (RAIL_Y + RAIL_H / 2) / UNIT,
            stretchX: 1,
            stretchY: 1,
            shiftX: 0,
            // 滑块在明暗两套主题里都保持白色，和「上下文压缩」滑块一致。
            frostCenter: '#ffffff',
            frostEdge: '#e9ebef',
          }
        },
      }
    }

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

  const scrub = (clientX: number) => {
    const host = hostRef.current
    if (!host) {
      return
    }
    const rect = host.getBoundingClientRect()
    const fraction = clamp01(
      (clientX - rect.left - RAIL_INSET) / Math.max(1, rect.width - RAIL_INSET * 2)
    )
    targetRef.current = fraction
    viewRef.current?.invalidate()
    onPreview(fractionToScale(fraction))
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!readyRef.current || disabled || event.button !== 0) {
      return
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    dragRef.current = event.pointerId
    scrub(event.clientX)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current !== event.pointerId) {
      return
    }
    scrub(event.clientX)
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current !== event.pointerId) {
      return
    }
    dragRef.current = null
    if (event.type === 'pointercancel') {
      targetRef.current = scaleToFraction(scale)
      viewRef.current?.invalidate()
      onPreview(scale)
      return
    }
    const rect = hostRef.current?.getBoundingClientRect()
    const fraction = rect
      ? clamp01((event.clientX - rect.left - RAIL_INSET) / Math.max(1, rect.width - RAIL_INSET * 2))
      : targetRef.current
    // 磁吸只在松手时生效：拖动过程保持自由，松手才落到最近的节点。
    const index = Math.round(fraction * (STOP_COUNT - 1))
    const snapped = SCALE_STOPS[index]
    targetRef.current = index / (STOP_COUNT - 1)
    viewRef.current?.invalidate()
    onCommit(snapped)
  }

  return (
    <div
      ref={hostRef}
      className={styles.sliderTrackArea}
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
          onCommit(normalizeFontScale(event.currentTarget.valueAsNumber))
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

  const previewRef = useRef<HTMLDivElement>(null)
  const fillRef = useRef<HTMLDivElement>(null)

  const currentScale = followSystem ? systemScale : manualScale
  const systemPercent = Math.round(systemScale * 100)

  // 拖动过程不写设置也不触发重渲染，只改预览字号与填充宽度。
  const applyLive = (scale: number) => {
    previewRef.current?.style.setProperty('--preview-scale', String(scale))
    if (fillRef.current) {
      fillRef.current.style.width = `${scaleToFraction(scale) * 100}%`
    }
  }

  const commitScale = (scale: number) => {
    const next = normalizeFontScale(scale)
    applyLive(next)
    setFontScale(next)
  }

  const previewArea = (
    <div
      ref={previewRef}
      className={styles.previewArea}
      style={{ '--preview-scale': String(currentScale) } as CSSProperties}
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
        onPreview={applyLive}
        onCommit={commitScale}
      />
      <div className={styles.sliderTicks}>
        <button
          type="button"
          className={clsx(
            styles.tickButton,
            styles.tickStart,
            !followSystem &&
              Math.abs(manualScale - MIN_FONT_SCALE) < 0.005 &&
              styles.tickButtonActive
          )}
          disabled={followSystem}
          onClick={() => commitScale(MIN_FONT_SCALE)}
        >
          {t('settingsFontScaleSmall')}
        </button>
        <button
          type="button"
          className={clsx(
            styles.tickButton,
            styles.tickStandard,
            !followSystem &&
              Math.abs(manualScale - DEFAULT_FONT_SCALE) < 0.005 &&
              styles.tickButtonActive
          )}
          disabled={followSystem}
          onClick={() => commitScale(DEFAULT_FONT_SCALE)}
        >
          {t('settingsFontScaleStandard')}
        </button>
        <button
          type="button"
          className={clsx(
            styles.tickButton,
            styles.tickEnd,
            !followSystem && Math.abs(manualScale - MAX_FONT_SCALE) < 0.005 && styles.tickButtonActive
          )}
          disabled={followSystem}
          onClick={() => commitScale(MAX_FONT_SCALE)}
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
        onChange={setFontScaleFollowSystem}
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
