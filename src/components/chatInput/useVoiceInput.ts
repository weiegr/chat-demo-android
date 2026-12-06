import { useCallback, useEffect, useRef, useState } from 'react'
import { hasNativeImeMotion, subscribeImeMotion } from '../../app/imeMotion.js'
import type { TranslationMessage } from '../../i18n/index.js'
import { transcribe } from '../../services/api/speech.js'
import { prepareRecording, type Recording } from '../../services/speech/recorder.js'
import { useSettings } from '../../services/settings.js'
import { showToast } from '../base/toastState.js'

export type VoiceInputStatus = 'idle' | 'preparing' | 'ready' | 'recording' | 'transcribing'

const DEFER_RELEASE_MS = 320
const IME_HIDE_FALLBACK_MS = 320
const IME_HIDE_WEB_DELAY_MS = 260

type VoiceInputOperation = {
  controller: AbortController
  recording: Recording | null
  ready: boolean
  held: boolean
  finishing: boolean
  startedPrepare: boolean
  cancelled: boolean
  launchPrepare: (() => void) | null
  cancelLaunchWait: (() => void) | null
}

/**
 * 录音依赖 getUserMedia，只在安全上下文可用（HTTPS、localhost、file://）。
 * 普通 HTTP 页面上直接禁用入口，避免点击后必然失败。
 */
const AVAILABLE = typeof window === 'undefined' || window.isSecureContext

const describeRecordingError = (error: unknown): TranslationMessage => {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return { key: 'voiceInputPermissionDenied' }
    }
    if (error.name === 'NotFoundError') {
      return { key: 'voiceInputNoDevice' }
    }
  }
  return { key: 'voiceInputFailed' }
}

/** 进入语音模式时准备麦克风，按住采样，松手或录满 120 秒时转写。 */
export const useVoiceInput = (onText: (text: string) => void) => {
  const [status, setStatus] = useState<VoiceInputStatus>('idle')
  const [seconds, setSeconds] = useState(0)
  const operationRef = useRef<VoiceInputOperation | null>(null)
  const deferredReleasesRef = useRef<
    Array<{ abort: () => void; timer: ReturnType<typeof setTimeout> }>
  >([])
  const onTextRef = useRef(onText)
  onTextRef.current = onText

  const flushDeferredReleases = useCallback(() => {
    const pending = deferredReleasesRef.current.splice(0)
    for (const item of pending) {
      clearTimeout(item.timer)
      item.abort()
    }
  }, [])

  const cancelOperation = useCallback((deferRelease = false) => {
    const operation = operationRef.current
    operationRef.current = null
    if (!operation) {
      return
    }
    operation.cancelled = true
    operation.cancelLaunchWait?.()
    operation.cancelLaunchWait = null
    operation.launchPrepare = null
    if (!deferRelease || !operation.startedPrepare) {
      operation.controller.abort()
      return
    }
    // 语音切回文本时延后释放麦克风与 AudioContext，避免同步阻塞主线程并与弹键盘首帧撞车。
    const abort = () => operation.controller.abort()
    const item = {
      abort,
      timer: setTimeout(() => {
        const index = deferredReleasesRef.current.indexOf(item)
        if (index >= 0) {
          deferredReleasesRef.current.splice(index, 1)
        }
        abort()
      }, DEFER_RELEASE_MS),
    }
    deferredReleasesRef.current.push(item)
  }, [])

  const cancel = useCallback(
    (options?: { deferRelease?: boolean }) => {
      cancelOperation(options?.deferRelease)
      setStatus('idle')
    },
    [cancelOperation]
  )

  const finish = useCallback(async () => {
    const operation = operationRef.current
    if (!operation?.held || operation.finishing) {
      return
    }
    operation.held = false
    const { recording, controller } = operation
    // 权限弹窗期间已松手时，继续准备麦克风，下一次按住再开始。
    if (!recording) {
      return
    }
    operation.finishing = true
    setStatus('transcribing')
    try {
      const audio = await recording.stop()
      if (controller.signal.aborted) {
        return
      }
      const text = audio
        ? (await transcribe(useSettings.getState().apiKey ?? '', audio, controller.signal)).trim()
        : ''
      if (controller.signal.aborted) {
        return
      }
      if (text) {
        onTextRef.current(text)
      } else {
        showToast({ key: 'voiceInputEmpty' })
      }
    } catch {
      if (!controller.signal.aborted) {
        showToast({ key: 'voiceInputFailed' })
      }
    } finally {
      if (operationRef.current === operation) {
        cancel()
      }
    }
  }, [cancel])

  const prepare = useCallback(
    async (options?: { waitForImeHide?: boolean }) => {
      if (!AVAILABLE || operationRef.current) {
        return
      }
      flushDeferredReleases()
      const operation: VoiceInputOperation = {
        controller: new AbortController(),
        recording: null,
        ready: false,
        held: false,
        finishing: false,
        startedPrepare: false,
        cancelled: false,
        launchPrepare: null,
        cancelLaunchWait: null,
      }
      operationRef.current = operation
      const { signal } = operation.controller
      // 立即切到 ready 态，避免进入语音模式先闪“准备中”再重渲染。
      setStatus('ready')

      const launchPrepare = () => {
        if (operation.startedPrepare || operation.cancelled || signal.aborted) {
          return
        }
        operation.startedPrepare = true
        operation.cancelLaunchWait?.()
        operation.cancelLaunchWait = null
        void (async () => {
          try {
            const recording = await prepareRecording({
              signal,
              onReady: () => {
                operation.ready = true
                if (!signal.aborted && !operation.finishing) {
                  setStatus(operation.held ? 'recording' : 'ready')
                }
              },
              onLimit: () => {
                if (!signal.aborted) {
                  showToast({ key: 'voiceInputLimitReached' })
                  void finish()
                }
              },
            })
            if (signal.aborted) {
              return
            }
            operation.recording = recording
            if (operation.held) {
              recording.start()
            }
          } catch (error) {
            if (!signal.aborted) {
              cancel()
              showToast(describeRecordingError(error))
            }
          }
        })()
      }

      operation.launchPrepare = launchPrepare

      if (options?.waitForImeHide) {
        if (hasNativeImeMotion()) {
          let rafId = 0
          let unsubscribe: (() => void) | null = null
          const scheduleAfterIme = () => {
            if (rafId) {
              return
            }
            unsubscribe?.()
            unsubscribe = null
            clearTimeout(fallbackTimer)
            rafId = requestAnimationFrame(() => {
              rafId = 0
              launchPrepare()
            })
          }
          const fallbackTimer = setTimeout(scheduleAfterIme, IME_HIDE_FALLBACK_MS)
          unsubscribe = subscribeImeMotion((phase, state) => {
            if (phase === 'end' && state.raise <= 1) {
              scheduleAfterIme()
            }
          })
          operation.cancelLaunchWait = () => {
            clearTimeout(fallbackTimer)
            unsubscribe?.()
            unsubscribe = null
            if (rafId) {
              cancelAnimationFrame(rafId)
              rafId = 0
            }
          }
        } else {
          const timer = setTimeout(launchPrepare, IME_HIDE_WEB_DELAY_MS)
          operation.cancelLaunchWait = () => clearTimeout(timer)
        }
        return
      }

      let raf1 = 0
      let raf2 = 0
      raf1 = requestAnimationFrame(() => {
        raf1 = 0
        raf2 = requestAnimationFrame(() => {
          raf2 = 0
          launchPrepare()
        })
      })
      operation.cancelLaunchWait = () => {
        if (raf1) {
          cancelAnimationFrame(raf1)
          raf1 = 0
        }
        if (raf2) {
          cancelAnimationFrame(raf2)
          raf2 = 0
        }
      }
    },
    [finish, cancel, flushDeferredReleases]
  )

  const start = useCallback(() => {
    const operation = operationRef.current
    if (!operation || operation.held || operation.finishing) {
      return
    }
    operation.held = true
    if (!operation.startedPrepare) {
      operation.launchPrepare?.()
    }
    operation.recording?.start()
    setSeconds(0)
    setStatus(operation.ready ? 'recording' : 'preparing')
  }, [])

  const discard = useCallback(() => {
    const operation = operationRef.current
    if (!operation?.held) {
      return
    }
    operation.held = false
    operation.recording?.discard()
    setStatus(operation.ready ? 'ready' : 'preparing')
  }, [])

  useEffect(() => {
    if (status !== 'recording') {
      return
    }
    const startedAt = Date.now()
    const timer = setInterval(() => {
      setSeconds(Math.floor((Date.now() - startedAt) / 1000))
    }, 500)
    return () => clearInterval(timer)
  }, [status])

  useEffect(() => {
    const handleHide = () => {
      cancel()
      flushDeferredReleases()
    }
    const onVisibilityChange = () => {
      if (document.hidden) {
        handleHide()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', handleHide)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', handleHide)
      cancelOperation()
      flushDeferredReleases()
    }
  }, [cancel, cancelOperation, flushDeferredReleases])

  /** 当前录音的频谱分析节点，未录音时为 null */
  const getAnalyser = useCallback(() => operationRef.current?.recording?.analyser ?? null, [])

  return {
    status,
    seconds,
    getAnalyser,
    prepare,
    start,
    finish,
    discard,
    cancel,
    available: AVAILABLE,
  }
}
