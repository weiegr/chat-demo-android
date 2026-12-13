/**
 * Adapted from bilalgursen/liquid-glass (MIT), Copyright (c) 2026 Bilal Abdullah Gürşen.
 * See THIRD_PARTY_NOTICES.md. 只绘制玻璃底板，由原有按钮或 label 处理焦点与切换。
 */
import { useEffect, useRef } from 'react'
import { useSettings } from '../../services/settings.js'
import { isLowPerfTier } from '../../app/perfTier.js'
import {
  getGlassControlRuntime,
  lerp,
  PRESS,
  pressedLens,
  saturate,
  sliderOptics,
  stepSpring,
  stepSpringConfig,
  type GlassViewHandle,
  type GlassViewSpec,
} from './liquidGlassControlRuntime.js'

const optics = { ...sliderOptics, restRefraction: 18, topReflection: 0.14 }

export const LiquidGlassToggleSurface = ({
  checked,
  checkbox = false,
}: {
  checked: boolean
  checkbox?: boolean
}) => {
  const enabled = useSettings((state) => state.liquidGlassEnabled)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewRef = useRef<GlassViewHandle | null>(null)
  const checkedRef = useRef(checked)

  useEffect(() => {
    checkedRef.current = checked
    viewRef.current?.invalidate()
  }, [checked])

  useEffect(() => {
    const canvas = canvasRef.current
    const host = canvas?.parentElement
    if (!enabled || !canvas || !host || isLowPerfTier()) {
      return
    }
    const pressHost = checkbox ? host.closest('label') : host
    const fill = { x: checkedRef.current ? 1 : 0, v: 0 }
    const press = { x: 0, v: 0 }
    let disposed = false
    let width = host.offsetWidth
    let height = host.offsetHeight
    const observer = new ResizeObserver(() => {
      const nextW = host.offsetWidth
      const nextH = host.offsetHeight
      if (nextW > 0 && nextH > 0 && (nextW !== width || nextH !== height)) {
        width = nextW
        height = nextH
        viewRef.current?.invalidate()
      }
    })
    observer.observe(host)

    // 圆形盖帽给按压膨胀留出边距。胶囊不外扩，避免影响窄屏文字折叠判断。
    const pad = checkbox ? 4 : 0
    const spec = (): GlassViewSpec => {
      const unit = Math.max(1, height) / 120
      const w = width + 2 * pad
      const h = height + 2 * pad
      return {
        width: w,
        height: h,
        unit,
        pressHost,
        cursorLight: !checkbox,
        step(dt, reducedMotion, pressed) {
          const target = checkedRef.current ? 1 : 0
          if (reducedMotion) {
            fill.x = target
            press.x = fill.v = press.v = 0
            return false
          }
          const filling = stepSpring(fill, target, 23, 0.86, dt)
          const pressing = stepSpringConfig(press, pressed ? 1 : 0, PRESS, dt)
          return filling || pressing
        },
        paintBackdrop(bg, tokens, theme) {
          const dark = theme === 'dark'
          const tint = bg.createLinearGradient(0, 0, w, h)
          tint.addColorStop(0, checkbox ? '#699eff' : dark ? '#304978' : '#c9deff')
          tint.addColorStop(0.55, checkbox ? tokens.accent : dark ? '#263b63' : '#e5efff')
          tint.addColorStop(1, checkbox ? '#214dce' : dark ? '#203256' : '#c0d6ff')
          bg.fillStyle = tint
          bg.fillRect(0, 0, w, h)
        },
        lens(theme) {
          const dark = theme === 'dark'
          const p = saturate(fill.x)
          const size = { w: width / unit, h: height / unit }
          const swell = checkbox ? 1.18 : 1
          const lens = pressedLens(
            press.x,
            size,
            { w: size.w * swell, h: size.h * swell },
            0,
            optics
          )
          return {
            ...lens,
            x: w / (2 * unit),
            y: h / (2 * unit),
            radius: lens.hy,
            stretchX: 1,
            stretchY: 1,
            shiftX: 0,
            frost: lerp(1, checkbox ? 0 : 0.14, p),
            frostCenter: dark ? '#26272d' : '#fcfdff',
            frostEdge: dark ? '#1c1e26' : '#e6ebf3',
            rim: 0.58 + press.x * 0.2,
            outlineColor: dark ? '#afcfff' : '#20458c',
            outlineAlpha: checkbox ? lerp(0.42, 0.18, p) : lerp(0.15, 0.32, p),
            outlineWidth: 1 / unit,
            hideOutsideBase: true,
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
  }, [checkbox, enabled])

  return enabled ? <canvas ref={canvasRef} aria-hidden="true" /> : null
}
