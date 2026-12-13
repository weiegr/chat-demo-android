import clsx from 'clsx'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { replyPricing, summarize } from '../../services/billing/prices.js'
import { Modal } from '../base/Modal.js'
import { usePresence } from '../base/usePresence.js'
import { Breakdown } from './Breakdown.js'
import { closeBilling, readPricing, useBilling } from './billingState.js'
import { useEntries } from './useEntries.js'
import styles from './Billing.module.css'

const EXIT_PRESENCE_MS = 280
const MOBILE_SHEET_QUERY = '(max-width: 767px)'

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

const isMobileSheetViewport = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia(MOBILE_SHEET_QUERY).matches

type DragSession = {
  source: 'grip' | 'body'
  id: number
  startX: number
  startY: number
  active: boolean
  cancelled: boolean
  distance: number
  lastY: number
  lastTime: number
  velocity: number
}

const BillingContent = ({
  visible,
  sessionId,
  messageId,
}: {
  visible: boolean
  sessionId: string
  messageId: string
}) => {
  const t = useTranslate()
  const [prefs] = useState(() => replyPricing(readPricing().currency))
  const [dragging, setDragging] = useState(false)
  const { entries, message } = useEntries('reply', 'all', sessionId, messageId)
  const data = useMemo(() => summarize(entries, prefs), [entries, prefs])
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const gripRef = useRef<HTMLButtonElement | null>(null)
  const bodyMarkerRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<DragSession | null>(null)
  const suppressClickRef = useRef(false)
  const settleCleanupRef = useRef<(() => void) | null>(null)

  const clearInlineMotion = useCallback(() => {
    settleCleanupRef.current?.()
    settleCleanupRef.current = null
    const dialog = dialogRef.current
    if (!dialog) {
      return
    }
    const overlay = dialog.parentElement
    dialog.style.removeProperty('transition')
    dialog.style.removeProperty('transform')
    dialog.style.removeProperty('opacity')
    if (overlay) {
      overlay.style.removeProperty('transition')
      overlay.style.removeProperty('opacity')
    }
  }, [])

  const previousFocusRef = useRef<Element | null>(null)
  const focusedOnOpenRef = useRef(false)

  // 重新显示时清理上一次拖拽退场或回弹残留的内联样式，确保正常播放入场动画
  useLayoutEffect(() => {
    if (visible) {
      clearInlineMotion()
    }
  }, [visible, clearInlineMotion])

  // 记录打开前的焦点并在卸载时恢复；等入场状态就绪后再聚焦顶部抓手，避免屏幕外聚焦引起视口抖动
  useEffect(() => {
    previousFocusRef.current = document.activeElement
    return () => {
      clearInlineMotion()
      const previous = previousFocusRef.current
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [clearInlineMotion])

  useEffect(() => {
    if (visible && !focusedOnOpenRef.current) {
      focusedOnOpenRef.current = true
      gripRef.current?.focus({ preventScroll: true })
    }
  }, [visible])

  const applyDragFrame = useCallback((distance: number) => {
    const dialog = dialogRef.current
    if (!dialog) {
      return
    }
    dialog.style.transform = `translate3d(0, ${distance.toFixed(1)}px, 0)`
    const overlay = dialog.parentElement
    if (overlay) {
      const sheetHeight = Math.max(dialog.getBoundingClientRect().height, 260)
      const progress = Math.min(1, distance / sheetHeight)
      overlay.style.opacity = String(Math.max(0.08, 1 - progress * 0.92))
    }
  }, [])

  const beginVisualDrag = useCallback(() => {
    settleCleanupRef.current?.()
    settleCleanupRef.current = null
    const dialog = dialogRef.current
    if (!dialog) {
      return
    }
    dialog.style.transition = 'none'
    const overlay = dialog.parentElement
    if (overlay) {
      overlay.style.transition = 'none'
    }
    setDragging(true)
  }, [])

  const updateDragPosition = useCallback(
    (session: DragSession, clientY: number) => {
      const now = performance.now()
      const dt = now - session.lastTime
      if (dt > 0) {
        const sampleVelocity = (clientY - session.lastY) / dt
        session.velocity =
          session.distance === 0 ? sampleVelocity : session.velocity * 0.4 + sampleVelocity * 0.6
        session.lastY = clientY
        session.lastTime = now
      }
      const distance = Math.max(0, clientY - session.startY)
      session.distance = distance
      applyDragFrame(distance)
    },
    [applyDragFrame]
  )

  const finishDrag = useCallback(
    (allowClose: boolean) => {
      const session = dragRef.current
      dragRef.current = null
      setDragging(false)

      const dialog = dialogRef.current
      if (!session || !dialog) {
        return
      }
      if (!session.active) {
        clearInlineMotion()
        return
      }

      const overlay = dialog.parentElement
      const sheetHeight = Math.max(dialog.getBoundingClientRect().height, 260)
      const distanceThreshold = Math.min(96, sheetHeight * 0.28)
      const shouldClose =
        allowClose &&
        (session.distance > distanceThreshold || (session.velocity > 0.5 && session.distance > 24))

      if (shouldClose) {
        if (prefersReducedMotion()) {
          clearInlineMotion()
          closeBilling()
          return
        }
        const remaining = Math.max(0, sheetHeight - session.distance)
        const closeMs = Math.round(
          Math.min(220, Math.max(130, remaining / Math.max(session.velocity, 1.35)))
        )
        void dialog.offsetHeight
        if (isMobileSheetViewport()) {
          dialog.style.transition = `transform ${closeMs}ms cubic-bezier(0.32, 0.72, 0, 1)`
          dialog.style.transform = 'translate3d(0, 100%, 0)'
        } else {
          dialog.style.transition = `transform ${closeMs}ms cubic-bezier(0.32, 0.72, 0, 1), opacity ${Math.min(closeMs, 170)}ms ease-out`
          dialog.style.transform = `translate3d(0, ${(session.distance + 36).toFixed(1)}px, 0) scale(0.97)`
          dialog.style.opacity = '0'
        }
        if (overlay) {
          overlay.style.transition = `opacity ${closeMs}ms ease-out`
          overlay.style.opacity = '0'
        }
        closeBilling()
        return
      }

      if (session.distance <= 0.5 || prefersReducedMotion()) {
        clearInlineMotion()
        return
      }

      void dialog.offsetHeight
      dialog.style.transition = 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)'
      dialog.style.transform = 'translate3d(0, 0, 0)'
      if (overlay) {
        overlay.style.transition = 'opacity 220ms ease-out'
        overlay.style.opacity = ''
      }

      let finished = false
      const done = () => {
        if (finished) {
          return
        }
        finished = true
        settleCleanupRef.current = null
        dialog.removeEventListener('transitionend', handleEnd)
        window.clearTimeout(timer)
        dialog.style.removeProperty('transition')
        dialog.style.removeProperty('transform')
        if (overlay) {
          overlay.style.removeProperty('transition')
          overlay.style.removeProperty('opacity')
        }
      }
      const handleEnd = (event: TransitionEvent) => {
        if (event.target === dialog && event.propertyName === 'transform') {
          done()
        }
      }
      dialog.addEventListener('transitionend', handleEnd)
      const timer = window.setTimeout(done, 280)
      settleCleanupRef.current = () => {
        finished = true
        dialog.removeEventListener('transitionend', handleEnd)
        window.clearTimeout(timer)
      }
    },
    [clearInlineMotion]
  )

  const handleGripPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || event.button !== 0 || !dialogRef.current) {
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    suppressClickRef.current = false
    const now = performance.now()
    dragRef.current = {
      source: 'grip',
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      cancelled: false,
      distance: 0,
      lastY: event.clientY,
      lastTime: now,
      velocity: 0,
    }
  }

  const handleGripPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const session = dragRef.current
    if (!session || session.source !== 'grip' || event.pointerId !== session.id) {
      return
    }
    if (!session.active) {
      if (Math.abs(event.clientY - session.startY) <= 5) {
        return
      }
      suppressClickRef.current = true
      session.active = true
      beginVisualDrag()
    }
    updateDragPosition(session, event.clientY)
  }

  const handleGripPointerEnd = (event: PointerEvent<HTMLButtonElement>) => {
    const session = dragRef.current
    if (!session || session.source !== 'grip' || event.pointerId !== session.id) {
      return
    }
    finishDrag(event.type === 'pointerup')
  }

  // 移动端内容滚到顶部时，支持在内容区直接下滑跟手关闭抽屉，不干扰正常内容滚动
  useEffect(() => {
    const scrollEl = bodyMarkerRef.current?.parentElement
    if (!scrollEl) {
      return
    }

    const findTouch = (list: TouchList, id: number): Touch | null => {
      for (let i = 0; i < list.length; i++) {
        if (list[i].identifier === id) {
          return list[i]
        }
      }
      return null
    }

    const onTouchStart = (event: TouchEvent) => {
      if (
        dragRef.current ||
        !isMobileSheetViewport() ||
        event.touches.length !== 1 ||
        scrollEl.scrollTop > 0
      ) {
        return
      }
      const touch = event.touches[0]
      if (!touch) {
        return
      }
      const now = performance.now()
      dragRef.current = {
        source: 'body',
        id: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        active: false,
        cancelled: false,
        distance: 0,
        lastY: touch.clientY,
        lastTime: now,
        velocity: 0,
      }
    }

    const onTouchMove = (event: TouchEvent) => {
      const session = dragRef.current
      if (!session || session.source !== 'body' || session.cancelled) {
        return
      }
      if (event.touches.length !== 1) {
        if (session.active) {
          finishDrag(false)
        } else {
          session.cancelled = true
        }
        return
      }
      const touch = findTouch(event.touches, session.id)
      if (!touch) {
        return
      }
      if (!session.active) {
        if (scrollEl.scrollTop > 0) {
          session.cancelled = true
          return
        }
        const dx = touch.clientX - session.startX
        const dy = touch.clientY - session.startY
        if (Math.hypot(dx, dy) < 8) {
          return
        }
        if (dy > 0 && dy > Math.abs(dx) * 1.25) {
          session.active = true
          session.startY = touch.clientY
          session.lastY = touch.clientY
          session.lastTime = performance.now()
          beginVisualDrag()
        } else {
          session.cancelled = true
          return
        }
      }
      if (event.cancelable) {
        event.preventDefault()
      }
      updateDragPosition(session, touch.clientY)
    }

    const onTouchEnd = (event: TouchEvent) => {
      const session = dragRef.current
      if (!session || session.source !== 'body') {
        return
      }
      if (!findTouch(event.changedTouches, session.id) && event.touches.length > 0) {
        return
      }
      finishDrag(event.type === 'touchend')
    }

    scrollEl.addEventListener('touchstart', onTouchStart, { passive: true })
    scrollEl.addEventListener('touchmove', onTouchMove, { passive: false })
    scrollEl.addEventListener('touchend', onTouchEnd, { passive: true })
    scrollEl.addEventListener('touchcancel', onTouchEnd, { passive: true })
    return () => {
      scrollEl.removeEventListener('touchstart', onTouchStart)
      scrollEl.removeEventListener('touchmove', onTouchMove)
      scrollEl.removeEventListener('touchend', onTouchEnd)
      scrollEl.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [beginVisualDrag, updateDragPosition, finishDrag])

  return (
    <Modal
      title={
        <div role="group" aria-label={t('billTitle')}>
          <button
            ref={gripRef}
            className={styles.grip}
            type="button"
            aria-label={t('close')}
            onClick={(event) => {
              if (!suppressClickRef.current || event.detail === 0) {
                closeBilling()
              }
            }}
            onPointerDown={handleGripPointerDown}
            onPointerMove={handleGripPointerMove}
            onPointerUp={handleGripPointerEnd}
            onPointerCancel={handleGripPointerEnd}
            onLostPointerCapture={handleGripPointerEnd}
          ></button>
        </div>
      }
      visible={visible}
      onClose={closeBilling}
      dialogRef={dialogRef}
      className={clsx(
        styles.sheet,
        visible && styles.sheetVisible,
        dragging && styles.sheetDragging
      )}
      overlayClassName={clsx(styles.overlay, visible && styles.overlayVisible)}
      headerClassName={styles.header}
      mainClassName={styles.body}
    >
      <div ref={bodyMarkerRef} data-billing-start="">
        <Breakdown scope="reply" data={data} message={message} prefs={prefs} />
      </div>
    </Modal>
  )
}

export const BillingDialog = () => {
  const { open, sessionId, messageId } = useBilling()
  const { mounted, visible } = usePresence(open, EXIT_PRESENCE_MS)
  // Modal registers its own Escape handler only after the two-frame entry transition.
  // Dismissing immediately must not close the underlying page instead.
  useEffect(() => {
    if (!open || visible) {
      return
    }
    const dismissOnEntry = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeBilling()
      }
    }
    window.addEventListener('keydown', dismissOnEntry, true)
    return () => window.removeEventListener('keydown', dismissOnEntry, true)
  }, [open, visible])
  return mounted && sessionId && messageId ? (
    <BillingContent key={messageId} visible={visible} sessionId={sessionId} messageId={messageId} />
  ) : null
}
