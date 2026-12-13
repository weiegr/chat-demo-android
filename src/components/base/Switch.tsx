/**
 * 开关控件：开启时呈现蓝色强调色轨道。
 * 液态玻璃效果移植自 bilalgursen/liquid-glass 的 controls/Switch.tsx（MIT，
 * Copyright (c) 2026 Bilal Abdullah Gürşen）：按下时滑块膨胀成透镜并透出轨道底色，
 * 拖动或回弹经过轨道时保持透明，松手后回弹归位。见 THIRD_PARTY_NOTICES.md。
 */
import clsx from 'clsx'
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { isLowPerfTier } from '../../app/perfTier.js'
import { useSettings } from '../../services/settings.js'
import {
  drawRoundRect,
  getGlassControlRuntime,
  PRESS,
  pressedLens,
  saturate,
  scaleOptics,
  sliderOptics,
  stepSpring,
  stepSpringConfig,
  type GlassViewHandle,
  type GlassViewSpec,
} from './liquidGlassControlRuntime.js'
import styles from './Switch.module.css'

/** 轨道、滑块与内边距（CSS 像素），与 Switch.module.css 中的尺寸一致。 */
const TRACK = { w: 44, h: 26 }
const KNOB = 22
const PAD = 2
const TRAVEL = TRACK.w - KNOB - PAD * 2
/** 画布外扩，给按压缩放与投影留出空间。 */
const MARGIN = { x: 10, top: 10, bottom: 14 }
const CANVAS = {
  w: TRACK.w + MARGIN.x * 2,
  h: TRACK.h + MARGIN.top + MARGIN.bottom,
}
/** 按压时滑块相对静止尺寸的放大倍数（参考实现为 1.55，此处按 44×26 的小尺寸收敛）。 */
const LENS_SCALE = 1.3
/** 快速一甩：最后 80ms 内速度超过 0.11px/ms 时按甩动方向切换。 */
const FLICK = { speed: 0.11, window: 80 }

type Drag = {
  id: number
  startX: number
  startPos: number
  moved: boolean
  trail: { x: number; t: number }[]
}

export const Switch = ({
  checked,
  disabled = false,
  ariaLabel,
  onChange,
}: {
  checked: boolean
  disabled?: boolean
  ariaLabel: string
  onChange: (checked: boolean) => void
}) => {
  const glass = useSettings((state) => state.liquidGlassEnabled) && !isLowPerfTier()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewRef = useRef<GlassViewHandle | null>(null)
  const checkedRef = useRef(checked)
  const posRef = useRef({ x: checked ? 1 : 0, v: 0 })
  const pressRef = useRef({ x: 0, v: 0 })
  const pressedRef = useRef(false)
  const dragPosRef = useRef<number | null>(null)
  const dragRef = useRef<Drag | null>(null)
  // 拖动结束后浏览器还可能补发 click（移动距离小于触摸容差时），短暂忽略它。
  const swallowClickUntilRef = useRef(0)

  useEffect(() => {
    if (checkedRef.current === checked) {
      return
    }
    checkedRef.current = checked
    viewRef.current?.invalidate()
  }, [checked])

  useEffect(() => {
    const canvas = canvasRef.current
    const host = canvas?.parentElement
    if (!glass || !canvas || !host) {
      return
    }
    let disposed = false
    // 一个设计单位约为轨道高度的 1/120，与其它玻璃控件保持一致。
    const unit = TRACK.h / 120
    const pos = posRef.current
    const press = pressRef.current
    let prevW = host.offsetWidth
    let prevH = host.offsetHeight
    const observer = new ResizeObserver(() => {
      const nextW = host.offsetWidth
      const nextH = host.offsetHeight
      if (nextW > 0 && nextH > 0 && (nextW !== prevW || nextH !== prevH)) {
        prevW = nextW
        prevH = nextH
        viewRef.current?.invalidate()
      }
    })
    observer.observe(host)

    const spec = (): GlassViewSpec => ({
      width: CANVAS.w,
      height: CANVAS.h,
      unit,
      cursorLight: true,
      // 轨道底色随滑块位置淡入，需要在运动时重绘底板。
      repaintOnMotion: true,
      step(dt, reducedMotion) {
        const target = dragPosRef.current ?? (checkedRef.current ? 1 : 0)
        if (reducedMotion) {
          pos.x = target
          press.x = pressedRef.current ? 1 : 0
          pos.v = press.v = 0
          return false
        }
        // 松手后滑块穿过轨道时膨胀成透明透镜，落位后收回。
        const travelling = dragPosRef.current === null && Math.abs(pos.x - target) > 0.08
        const moving =
          dragPosRef.current !== null
            ? stepSpring(pos, target, 40, 1, dt)
            : stepSpring(pos, target, 15, 0.7, dt)
        const pressing = stepSpringConfig(press, pressedRef.current || travelling ? 1 : 0, PRESS, dt)
        return moving || pressing
      },
      paintBackdrop(bg, tokens) {
        const x = MARGIN.x
        const y = MARGIN.top
        drawRoundRect(bg, x, y, TRACK.w, TRACK.h, TRACK.h / 2)
        bg.fillStyle = tokens.track
        bg.fill()
        const fill = saturate(pos.x)
        if (fill <= 0.002) {
          return
        }
        bg.save()
        bg.globalAlpha = fill
        drawRoundRect(bg, x, y, TRACK.w, TRACK.h, TRACK.h / 2)
        bg.fillStyle = tokens.accent
        bg.fill()
        bg.restore()
      },
      lens(theme) {
        const lensSize = (KNOB * LENS_SCALE) / unit
        const optics = { ...scaleOptics(sliderOptics, lensSize / 120), cornerRadius: 999 }
        const lens = pressedLens(
          press.x,
          { w: KNOB / unit, h: KNOB / unit },
          { w: lensSize, h: lensSize },
          1,
          optics
        )
        return {
          ...lens,
          x: (MARGIN.x + PAD + KNOB / 2 + pos.x * TRAVEL) / unit,
          y: (MARGIN.top + TRACK.h / 2) / unit,
          stretchX: 1,
          stretchY: 1,
          shiftX: 0,
          // 静止时是白色实心滑块，与关闭液态玻璃时的观感一致。
          frostCenter: '#ffffff',
          frostEdge: '#e9ebef',
          // 小尺寸开关不需要浮在轨道外的重投影，收窄阴影避免外溢成黑边。
          shadowOpacity: lens.shadowOpacity * 0.5,
          shadowSoftness: lens.shadowSoftness * 0.72,
          shadowOffset: lens.shadowOffset * 0.5,
          // 按压后给透镜补一圈细描边，避免滑块与蓝色轨道糊成一片。
          outlineColor: theme === 'dark' ? '#cfe1ff' : '#0f2f66',
          outlineAlpha: 0.26 * saturate(press.x),
          outlineWidth: 1 / unit,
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
        host.dataset.glassReady = 'true'
      })
      .catch(() => observer.disconnect())

    return () => {
      disposed = true
      observer.disconnect()
      viewRef.current?.dispose()
      viewRef.current = null
      delete host.dataset.glassReady
    }
  }, [glass])

  const localX = (event: ReactPointerEvent<HTMLButtonElement>) =>
    event.clientX - event.currentTarget.getBoundingClientRect().left

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    // 只有玻璃态才需要拖动；普通样式保持原来的点击切换。
    if (!glass || disabled || event.button !== 0 || dragRef.current) {
      return
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    pressedRef.current = true
    dragRef.current = {
      id: event.pointerId,
      startX: localX(event),
      startPos: checkedRef.current ? 1 : 0,
      moved: false,
      trail: [{ x: localX(event), t: event.timeStamp }],
    }
    viewRef.current?.invalidate()
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    if (!drag || event.pointerId !== drag.id) {
      return
    }
    const x = localX(event)
    drag.trail.push({ x, t: event.timeStamp })
    while (drag.trail.length > 2 && event.timeStamp - drag.trail[0].t > FLICK.window) {
      drag.trail.shift()
    }
    const dx = x - drag.startX
    if (!drag.moved && Math.abs(dx) < 3) {
      return
    }
    drag.moved = true
    dragPosRef.current = saturate(drag.startPos + dx / TRAVEL)
    viewRef.current?.invalidate()
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    if (drag && event.pointerId !== drag.id) {
      return
    }
    dragRef.current = null
    pressedRef.current = false
    viewRef.current?.invalidate()
    if (!drag) {
      return
    }
    // 被浏览器接管（滚动、系统手势）：保持原状。
    if (event.type === 'pointercancel') {
      dragPosRef.current = null
      return
    }
    if (!drag.moved) {
      return
    }
    const first = drag.trail[0]
    const span = event.timeStamp - first.t
    const speed = span > 0 && span <= FLICK.window * 2 ? (localX(event) - first.x) / span : 0
    const next =
      Math.abs(speed) >= FLICK.speed ? speed > 0 : (dragPosRef.current ?? 0) > 0.5
    dragPosRef.current = null
    // 切换已在拖动里完成，忽略紧随其后的合成 click。
    swallowClickUntilRef.current = performance.now() + 250
    if (next !== checked) {
      onChange(next)
    }
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      className={clsx(styles.switch, checked && styles.checked)}
      onClick={() => {
        if (performance.now() < swallowClickUntilRef.current) {
          swallowClickUntilRef.current = 0
          return
        }
        onChange(!checked)
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {glass && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          style={{
            left: -MARGIN.x,
            top: -MARGIN.top,
            width: CANVAS.w,
            height: CANVAS.h,
          }}
        />
      )}
      <span className={styles.thumb} />
    </button>
  )
}
