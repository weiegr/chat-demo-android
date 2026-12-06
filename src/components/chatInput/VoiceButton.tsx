import clsx from 'clsx'
import { memo, useRef } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconKeyboardCircleOutline24,
  IconMicOutline16,
  IconVoiceCircleOutline24,
} from '../base/icons.js'
import { Tooltip } from '../base/Tooltip.js'
import { Spectrum } from './Spectrum.js'
import type { VoiceInputStatus } from './useVoiceInput.js'
import styles from './VoiceButton.module.css'

export const VoiceButton = memo(function VoiceButton({
  active,
  mobile = false,
  disabled = false,
  onClick,
}: {
  active: boolean
  mobile?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  const t = useTranslate()
  const label = disabled
    ? t('voiceInputRequiresHttps')
    : t(active ? 'voiceInputKeyboard' : 'voiceInput')

  return (
    <Tooltip content={label}>
      <button
        type="button"
        className={clsx(styles.button, mobile && styles.mobileButton, disabled && styles.disabled)}
        aria-label={label}
        aria-disabled={disabled}
        onClick={disabled ? undefined : onClick}
      >
        {active ? (
          <IconKeyboardCircleOutline24 />
        ) : mobile ? (
          <IconVoiceCircleOutline24 />
        ) : (
          <IconMicOutline16 />
        )}
      </button>
    </Tooltip>
  )
})

export const VoiceInputSurface = ({
  status,
  seconds,
  disabled,
  getAnalyser,
  onStart,
  onFinish,
  onDiscard,
}: {
  status: Exclude<VoiceInputStatus, 'idle'>
  seconds: number
  disabled: boolean
  getAnalyser: () => AnalyserNode | null
  onStart: () => void
  onFinish: () => void
  onDiscard: () => void
}) => {
  const t = useTranslate()
  const holdRef = useRef<number | string | null>(null)
  const recording = status === 'recording'
  const transcribing = status === 'transcribing'
  const blocked = disabled || transcribing
  const label = t(
    status === 'preparing'
      ? 'voiceInputOpening'
      : recording
        ? 'voiceInputRelease'
        : transcribing
          ? 'voiceInputTranscribing'
          : 'voiceInputHold'
  )

  const startHold = (source: number | string) => {
    if (!blocked && holdRef.current === null) {
      holdRef.current = source
      onStart()
      return true
    }
    return false
  }

  const endHold = (source: number | string | null, commit: boolean) => {
    if (source === null || holdRef.current !== source) {
      return
    }
    holdRef.current = null
    if (commit) {
      onFinish()
    } else {
      onDiscard()
    }
  }

  return (
    <div className={styles.holdArea}>
      <button
        type="button"
        className={clsx(styles.holdButton, recording && styles.holdRecording)}
        aria-label={label}
        aria-disabled={blocked}
        onPointerDown={(event) => {
          if (event.isPrimary && event.button === 0 && startHold(event.pointerId)) {
            event.currentTarget.setPointerCapture(event.pointerId)
          }
        }}
        onPointerUp={(event) => endHold(event.pointerId, true)}
        onPointerCancel={(event) => endHold(event.pointerId, false)}
        onLostPointerCapture={(event) => endHold(event.pointerId, false)}
        onKeyDown={(event) => {
          if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault()
            if (!event.repeat) {
              startHold(event.key)
            }
          }
        }}
        onKeyUp={(event) => {
          if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault()
            endHold(event.key, true)
          }
        }}
        onClick={(event) => {
          // 辅助技术可使用无指针的点击开始或结束录音。
          if (event.detail === 0 && !blocked) {
            if (holdRef.current === 'click') {
              endHold('click', true)
            } else {
              startHold('click')
            }
          }
        }}
        onBlur={() => endHold(holdRef.current, false)}
        onContextMenu={(event) => event.preventDefault()}
      >
        {recording ? null : (
          <span className={styles.holdLabel}>
            {transcribing ? <span className={styles.loading} aria-hidden="true" /> : null}
            <span>{label}</span>
          </span>
        )}
      </button>
      {recording ? (
        <div className={styles.recordingContent} aria-hidden="true">
          <Spectrum getAnalyser={getAnalyser} className={styles.waveform} />
          <div className={styles.recordingLabel}>
            <span>{label}</span>
            <span>· {seconds}s</span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
