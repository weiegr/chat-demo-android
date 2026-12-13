/**
 * Slider adapted from bilalgursen/liquid-glass RangeSlider (MIT).
 * Copyright (c) 2026 Bilal Abdullah Gürşen. See THIRD_PARTY_NOTICES.md.
 */
import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { isLowPerfTier } from '../../app/perfTier.js'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import {
  MAX_RP_COMPRESSION,
  MIN_RP_COMPRESSION,
  setRpCompressionPercent,
  useSettings,
} from '../../services/settings.js'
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
import { CompressionToolSwitch } from './ChatToolsSettings.js'
import { InfoModalButton } from './InfoModalButton.js'
import slider from './FontScaleSettings.module.css'
import styles from './Settings.module.css'

const unit = 0.32
const rest = { w: 132, h: 68 }
const held = { w: 224, h: 120 }

const GlassTrack = ({ fraction }: { fraction: number }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const view = useRef<GlassViewHandle | null>(null)
  const target = useRef(fraction)
  useEffect(() => {
    target.current = fraction
    view.current?.invalidate()
  }, [fraction])

  useEffect(() => {
    const canvas = canvasRef.current
    const host = canvas?.parentElement
    if (!canvas || !host) {
      return
    }
    let disposed = false
    const position = { x: target.current, v: 0 }
    const press = { x: 0, v: 0 }
    let stretch = 0
    let width = host.clientWidth
    const observer = new ResizeObserver(() => {
      const nextWidth = host.clientWidth
      if (nextWidth > 0 && nextWidth !== width) {
        width = nextWidth
        view.current?.invalidate()
      }
    })
    observer.observe(host)
    const spec = (): GlassViewSpec => ({
      width: width + 32,
      height: 64,
      unit,
      cursorLight: true,
      repaintOnMotion: true,
      step(dt, reduced, pressed) {
        if (reduced) {
          position.x = target.current
          press.x = pressed ? 1 : 0
          position.v = press.v = stretch = 0
          return false
        }
        const moving = stepSpring(position, target.current, 32, 1, dt)
        const pressing = stepSpringConfig(press, pressed ? 1 : 0, PRESS, dt)
        const speed = Math.min(0.04, (Math.abs(position.v) * width * 0.00009) / unit)
        stretch += (speed - stretch) * Math.min(1, dt * 18)
        return moving || pressing || stretch > 0.0001
      },
      paintBackdrop(bg, tokens) {
        drawRoundRect(bg, 16, 27, width, 10, 5)
        bg.fillStyle = tokens.track
        bg.fill()
        bg.save()
        bg.clip()
        bg.fillStyle = tokens.accent
        bg.fillRect(16, 27, position.x * width, 10)
        bg.restore()
      },
      lens() {
        const lens = pressedLens(press.x, rest, held, 0.8)
        return {
          ...lens,
          x: (16 + 21 + position.x * (width - 42)) / unit,
          y: 32 / unit,
          stretchX: 1 + stretch,
          stretchY: 1 - stretch * 0.45,
          shiftX: -Math.sign(position.v) * stretch * 60,
          outlineColor: '#354876',
          outlineAlpha: 0.16,
          outlineWidth: 0.8 / unit,
          shadowOpacity: Math.max(0.11, lens.shadowOpacity),
          frostCenter: '#ffffff',
          frostEdge: '#e9ebef',
        }
      },
    })
    getGlassControlRuntime()
      .then((runtime) => runtime.createView(canvas, spec))
      .then((handle) => {
        if (disposed) {
          handle.dispose()
          return
        }
        view.current = handle
        host.dataset.glassReady = 'true'
      })
      .catch(() => observer.disconnect())
    return () => {
      disposed = true
      observer.disconnect()
      view.current?.dispose()
      view.current = null
      delete host.dataset.glassReady
    }
  }, [])
  return <canvas aria-hidden="true" ref={canvasRef} />
}

export const ContextCompressionPage = () => {
  const t = useTranslate()
  const mobile = useIsMobile()
  const glass = useSettings((s) => s.liquidGlassEnabled) && !isLowPerfTier()
  const saved = useSettings((s) => s.rpCompressionPercent)
  const [value, setValue] = useState(saved)
  const dragging = useRef(false)
  useEffect(() => setValue(saved), [saved])
  const fraction = (value - MIN_RP_COMPRESSION) / (MAX_RP_COMPRESSION - MIN_RP_COMPRESSION)
  const label = t('settingsAutoCompress')
  const commit = (input: HTMLInputElement) => {
    dragging.current = false
    if (input.valueAsNumber !== saved) {
      setRpCompressionPercent(input.valueAsNumber)
    }
  }

  return (
    <div
      className={
        mobile ? clsx(styles.content, styles.mobileLocationContent) : styles.desktopSubScroll
      }
    >
      <div className={clsx(mobile && styles.mobileCard, styles.compressionCard)}>
        <div className={styles.switchHeader}>
          <div className={styles.labelRow}>
            <span className={styles.label}>{label}</span>
            <InfoModalButton ariaLabel={label} description={t('settingsContextCompressionDesc')} />
          </div>
          <output>{value}%</output>
        </div>
        <div className={clsx(slider.sliderTrackArea, styles.compressionSlider)}>
          <div className={slider.sliderRail} aria-hidden="true">
            <div className={slider.sliderFill} style={{ width: `${fraction * 100}%` }} />
            {[0, 25, 50, 75, 100].map((tick) => (
              <span
                key={tick}
                className={clsx(slider.sliderDot, tick <= fraction * 100 && slider.sliderDotActive)}
                style={{ left: `${tick}%` }}
              />
            ))}
          </div>
          {glass && <GlassTrack fraction={fraction} />}
          <input
            className={slider.sliderInput}
            type="range"
            min={MIN_RP_COMPRESSION}
            max={MAX_RP_COMPRESSION}
            step={1}
            value={value}
            aria-label={label}
            aria-valuetext={`${value}%`}
            onPointerDown={() => {
              dragging.current = true
            }}
            onChange={(event) => {
              setValue(event.currentTarget.valueAsNumber)
              if (!dragging.current) {
                commit(event.currentTarget)
              }
            }}
            onPointerUp={(event) => commit(event.currentTarget)}
            onPointerCancel={() => {
              dragging.current = false
              setValue(saved)
            }}
            onBlur={(event) => commit(event.currentTarget)}
          />
        </div>
      </div>
      <div className={mobile ? styles.mobileCard : styles.desktopGroup}>
        <CompressionToolSwitch />
      </div>
    </div>
  )
}
