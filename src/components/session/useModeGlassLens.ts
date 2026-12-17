/**
 * Adapted from bilalgursen/liquid-glass GlassLens (MIT).
 * Copyright (c) 2026 Bilal Abdullah Gürşen. See THIRD_PARTY_NOTICES.md.
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { blockGlass } from '../../app/glassGuard.js'
import { subscribeImeMotion } from '../../app/imeMotion.js'
import { useActiveChatBackgroundUrl } from '../../services/chatBackground.js'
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
export const useModeGlassLens = (trackRef: RefObject<HTMLElement>, count: number, enabled: boolean) => {
  const backgroundUrl = useActiveChatBackgroundUrl()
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
    if (!canvas || !thumb || !track || !enabled) {
      return
    }

    const wallpaper = backgroundUrl
      ? track.closest('[data-chat-bg]')?.querySelector<HTMLImageElement>('[data-chat-wallpaper]')
      : null
    // 缓存轨道附近的一小条背景。滑动过程中只按进度取样，避免每帧测量 DOM 和缩放整张图。
    const strip = wallpaper ? document.createElement('canvas') : null
    let sampled = false
    let disposed = false
    let w = 0
    let h = 0
    let trackWidth = 0
    let trackHeight = 0
    const sampleStrip = () => {
      if (!wallpaper || !strip || !wallpaper.naturalWidth || !wallpaper.naturalHeight) {
        return
      }
      const box = wallpaper.getBoundingClientRect()
      const row = track.getBoundingClientRect()
      if (!box.width || !row.width || !row.height) {
        return
      }
      const ctx = strip.getContext('2d')
      if (!ctx) {
        return blockGlass('draw')
      }
      const scale = Math.max(box.width / wallpaper.naturalWidth, box.height / wallpaper.naturalHeight)
      const dw = wallpaper.naturalWidth * scale
      const dh = wallpaper.naturalHeight * scale
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      strip.width = Math.round((trackWidth + PAD * 4) * dpr)
      strip.height = Math.round((h + PAD * 2) * dpr)
      ctx.scale(dpr, dpr)
      const dx = box.left + (box.width - dw) / 2 - row.left + PAD * 2
      const dy = box.top + (box.height - dh) / 2 - row.top + (h + PAD * 2 - row.height) / 2
      ctx.drawImage(wallpaper, dx, dy, dw, dh)
      sampled = true
      if (viewRef.current) {
        thumb.dataset.glassReady = 'true'
        viewRef.current.invalidate()
      }
    }
    const sample = () => {
      if (disposed) {
        return
      }
      try {
        sampleStrip()
      } catch {
        blockGlass('draw')
      }
    }
    const measure = () => {
      w = Math.max(1, thumb.offsetWidth)
      h = Math.max(1, thumb.offsetHeight)
      trackWidth = track.clientWidth
      trackHeight = track.clientHeight
      canvas.style.left = canvas.style.top = `-${PAD}px`
      canvas.style.width = `calc(100% + ${2 * PAD}px)`
      canvas.style.height = `calc(100% + ${2 * PAD}px)`
      sample()
      viewRef.current?.invalidate()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(thumb)
    wallpaper?.addEventListener('load', sample)
    if (wallpaper) {
      observer.observe(wallpaper)
    }
    let timer = 0
    const resample = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(sample, 120)
    }
    const unsubscribe = wallpaper
      ? subscribeImeMotion((phase) => {
          if (phase === 'end') {
            resample()
          }
        })
      : undefined
    // 陀螺仪视差停止后校正采样位置，避免跟着每一帧重传纹理。
    const parallax = wallpaper ? new MutationObserver(resample) : null
    if (wallpaper?.parentElement) {
      parallax?.observe(wallpaper.parentElement, { attributes: true, attributeFilter: ['style'] })
    }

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
          if (sampled && strip) {
            // 保留与聊天壁纸相同的明暗遮罩，不在透镜里叠加默认轨道的蓝色渐变。
            bg.drawImage(strip, left - 2 * PAD, 0, trackWidth + 4 * PAD, h + 2 * PAD)
            bg.fillStyle = dark ? 'rgba(0,0,0,0.28)' : 'rgba(255,255,255,0.16)'
            bg.fillRect(0, 0, w + 2 * PAD, h + 2 * PAD)
            return
          }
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
            ...pressedLens(travel, size, size, sampled ? 0 : 0.54, optics),
            x: x / unit,
            y: y / unit,
            stretchX: 1,
            stretchY: 1,
            shiftX: 0,
            frostCenter: dark ? '#223253' : '#e7f1ff',
            frostEdge: dark ? '#19233c' : '#cbdffe',
            ...(sampled && {
              refract: lerp(24, 40, travel),
              mag: lerp(0.035, 0.12, travel),
              inner: 0.07,
            }),
            rim: lerp(sampled ? 0.72 : 0.5, 0.85, travel),
            outlineColor: sampled ? '#ffffff' : dark ? '#b7d0ff' : '#3972df',
            outlineAlpha: sampled ? 0.54 : dark ? 0.3 : 0.21,
            outlineWidth: 1 / unit,
            hideOutsideBase: true,
          }
        },
      }
    }

    const stopObserving = () => {
      observer.disconnect()
      wallpaper?.removeEventListener('load', sample)
      parallax?.disconnect()
      unsubscribe?.()
      window.clearTimeout(timer)
    }
    getGlassControlRuntime()
      .then((runtime) => runtime.createView(canvas, spec))
      .then((view) => {
        if (disposed) {
          view.dispose()
          return
        }
        viewRef.current = view
        if (!wallpaper || sampled) {
          thumb.dataset.glassReady = 'true'
        }
      })
      .catch(stopObserving)

    return () => {
      disposed = true
      stopObserving()
      if (strip) {
        strip.width = 0
        strip.height = 0
      }
      viewRef.current?.dispose()
      viewRef.current = null
      delete thumb.dataset.glassReady
    }
  }, [trackRef, count, enabled, backgroundUrl])

  return { canvasRef, updateLens }
}
