/**
 * Adapted from bilalgursen/liquid-glass GlassLens (MIT).
 * Copyright (c) 2026 Bilal Abdullah Gürşen. See THIRD_PARTY_NOTICES.md.
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { isLowPerfTier } from '../../app/perfTier.js'
import {
  drawRoundRect,
  getGlassControlRuntime,
  lerp,
  pressedLens,
  sliderOptics,
  type GlassViewHandle,
  type GlassViewSpec,
} from '../base/liquidGlassControlRuntime.js'

const PAD = 24
const optics = {
  ...sliderOptics,
  magnification: 0.12,
  topReflection: 0.16,
  shadowOpacity: 0.085,
  shadowOffset: 13,
}

/** 只绘制选中胶囊大小的纹理。位移、形变和高亮文字共用 ModeSwitch 的弹簧进度。 */
export const useModeGlassLens = (trackRef: RefObject<HTMLElement>, count: number) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewRef = useRef<GlassViewHandle | null>(null)
  const motion = useRef({ progress: 0, travel: 0 })
  const updateLens = useCallback((progress: number, travel: number) => {
    if (motion.current.progress === progress && motion.current.travel === travel) {
      return
    }
    motion.current = { progress, travel }
    viewRef.current?.invalidate()
  }, [])

  useEffect(() => {
    const track = trackRef.current
    const canvas = canvasRef.current
    const thumb = canvas?.parentElement
    if (!canvas || !thumb || !track || isLowPerfTier()) {
      return
    }

    let disposed = false
    let w = 0
    let h = 0
    let trackWidth = 0
    let trackHeight = 0
    const measure = () => {
      w = Math.max(1, thumb.offsetWidth)
      h = Math.max(1, thumb.offsetHeight)
      trackWidth = track.clientWidth
      trackHeight = track.clientHeight
      canvas.style.left = canvas.style.top = `-${PAD}px`
      canvas.style.width = `calc(100% + ${2 * PAD}px)`
      canvas.style.height = `calc(100% + ${2 * PAD}px)`
      viewRef.current?.invalidate()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(thumb)

    const spec = (): GlassViewSpec => {
      const unit = h / 120
      const size = { w: w / unit, h: h / unit }
      const x = PAD + w / 2
      const y = PAD + h / 2
      return {
        width: w + 2 * PAD,
        height: h + 2 * PAD,
        unit,
        pressHost: track,
        cursorLight: true,
        paintBackdrop(bg, tokens, theme) {
          const dark = theme === 'dark'
          const { progress } = motion.current
          // 将轨道投到透镜局部坐标，滑到两端时边框随曲面折射。
          const left = x - ((progress + 0.5) * trackWidth) / count
          bg.fillStyle = tokens.surface
          bg.fillRect(0, 0, w + 2 * PAD, h + 2 * PAD)
          drawRoundRect(bg, left, y - trackHeight / 2, trackWidth, trackHeight, trackHeight / 2)
          const tint = bg.createLinearGradient(left, 0, left + trackWidth, h)
          tint.addColorStop(0, dark ? '#26395a' : '#d8e8ff')
          tint.addColorStop(0.5, dark ? '#32476f' : '#f1f6ff')
          tint.addColorStop(1, dark ? '#2d3656' : '#dde4ff')
          bg.fillStyle = tint
          bg.fill()
          bg.strokeStyle = dark ? 'rgba(158,190,255,0.38)' : 'rgba(92,134,228,0.3)'
          bg.stroke()
        },
        lens(theme) {
          const dark = theme === 'dark'
          const { travel } = motion.current
          return {
            ...pressedLens(travel, size, size, 0.54, optics),
            x: x / unit,
            y: y / unit,
            stretchX: 1,
            stretchY: 1,
            shiftX: 0,
            frostCenter: dark ? '#223253' : '#e7f1ff',
            frostEdge: dark ? '#19233c' : '#cbdffe',
            rim: lerp(0.5, 0.8, travel),
            outlineColor: dark ? '#b7d0ff' : '#3972df',
            outlineAlpha: dark ? 0.3 : 0.21,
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
        thumb.dataset.glassReady = 'true'
      })
      .catch(() => observer.disconnect())

    return () => {
      disposed = true
      observer.disconnect()
      viewRef.current?.dispose()
      viewRef.current = null
      delete thumb.dataset.glassReady
    }
  }, [trackRef, count])

  return { canvasRef, updateLens }
}
