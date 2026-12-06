import clsx from 'clsx'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useSystemFontScale } from '../../app/fontScale.js'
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
import styles from './FontScaleSettings.module.css'

const SCALE_STOPS = Array.from(
  { length: Math.round((MAX_FONT_SCALE - MIN_FONT_SCALE) / FONT_SCALE_STEP) + 1 },
  (_, index) => Math.round((MIN_FONT_SCALE + index * FONT_SCALE_STEP) * 100) / 100
)

/** 「字体缩放」独立设置页：上方独立滚动预览两条消息，下方固定停靠滑块与「跟随系统字体大小」开关 */
export const FontScalePage = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const followSystem = useSettings((state) => state.fontScaleFollowSystem)
  const manualScale = useSettings((state) => state.fontScale)
  const systemScale = useSystemFontScale()

  const [draftScale, setDraftScale] = useState(manualScale)
  const draftScaleRef = useRef(manualScale)
  const pointerDraggingRef = useRef(false)

  useEffect(() => {
    draftScaleRef.current = manualScale
    setDraftScale(manualScale)
  }, [manualScale])

  const previewScale = followSystem ? systemScale : draftScale
  const systemPercent = Math.round(systemScale * 100)

  const sliderProgressScale = Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, previewScale))
  const progressPercent =
    ((sliderProgressScale - MIN_FONT_SCALE) / (MAX_FONT_SCALE - MIN_FONT_SCALE)) * 100

  const commitDraftScale = () => {
    if (!pointerDraggingRef.current) {
      return
    }
    pointerDraggingRef.current = false
    const next = normalizeFontScale(draftScaleRef.current)
    if (next !== manualScale) {
      setFontScale(next)
    }
  }

  const applyManualScaleImmediate = (target: number) => {
    if (followSystem) {
      return
    }
    const next = normalizeFontScale(target)
    draftScaleRef.current = next
    setDraftScale(next)
    setFontScale(next)
  }

  const previewArea = (
    <div
      className={styles.previewArea}
      style={{ '--preview-scale': String(previewScale) } as CSSProperties}
    >
      <div className={styles.previewUserBubble}>{t('settingsFontScalePreviewUser')}</div>
      <div className={styles.previewAssistantText}>{t('settingsFontScalePreviewAssistant')}</div>
    </div>
  )

  const sliderContent = (
    <div className={clsx(styles.sliderBlock, followSystem && styles.sliderBlockDisabled)}>
      <div className={styles.sliderTrackArea}>
        <div className={styles.sliderRail} aria-hidden="true">
          <div className={styles.sliderFill} style={{ width: `${progressPercent}%` }} />
          {SCALE_STOPS.map((stop, idx) => {
            const left = (idx / (SCALE_STOPS.length - 1)) * 100
            const active = stop <= sliderProgressScale + 0.001
            return (
              <span
                key={stop}
                className={clsx(styles.sliderDot, active && styles.sliderDotActive)}
                style={{ left: `${left}%` }}
              />
            )
          })}
        </div>
        <input
          type="range"
          className={styles.sliderInput}
          aria-label={t('settingsFontScaleSliderLabel')}
          min={MIN_FONT_SCALE}
          max={MAX_FONT_SCALE}
          step={FONT_SCALE_STEP}
          value={draftScale}
          disabled={followSystem}
          onPointerDown={() => {
            pointerDraggingRef.current = true
          }}
          onTouchStart={() => {
            pointerDraggingRef.current = true
          }}
          onChange={(event) => {
            const next = normalizeFontScale(Number(event.target.value))
            draftScaleRef.current = next
            setDraftScale(next)
            if (!pointerDraggingRef.current) {
              setFontScale(next)
            }
          }}
          onPointerUp={commitDraftScale}
          onPointerCancel={commitDraftScale}
          onTouchEnd={commitDraftScale}
          onBlur={commitDraftScale}
        />
      </div>

      <div className={styles.sliderTicks}>
        <button
          type="button"
          className={clsx(
            styles.tickButton,
            styles.tickStart,
            !followSystem && Math.abs(draftScale - MIN_FONT_SCALE) < 0.005 && styles.tickButtonActive
          )}
          disabled={followSystem}
          onClick={() => applyManualScaleImmediate(MIN_FONT_SCALE)}
        >
          {t('settingsFontScaleSmall')}
        </button>
        <button
          type="button"
          className={clsx(
            styles.tickButton,
            styles.tickStandard,
            !followSystem &&
              Math.abs(draftScale - DEFAULT_FONT_SCALE) < 0.005 &&
              styles.tickButtonActive
          )}
          disabled={followSystem}
          onClick={() => applyManualScaleImmediate(DEFAULT_FONT_SCALE)}
        >
          {t('settingsFontScaleStandard')}
        </button>
        <button
          type="button"
          className={clsx(
            styles.tickButton,
            styles.tickEnd,
            !followSystem && Math.abs(draftScale - MAX_FONT_SCALE) < 0.005 && styles.tickButtonActive
          )}
          disabled={followSystem}
          onClick={() => applyManualScaleImmediate(MAX_FONT_SCALE)}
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
