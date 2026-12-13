import clsx from 'clsx'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { isLowPerfTier } from '../../app/perfTier.js'
import styles from './Billing.module.css'

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

const findVerticalScroller = (node: HTMLElement | null): HTMLElement | null => {
  let current = node?.parentElement ?? null
  while (current && current !== document.body && current !== document.documentElement) {
    const overflowY = getComputedStyle(current).overflowY
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      current.scrollHeight > current.clientHeight + 2
    ) {
      return current
    }
    current = current.parentElement
  }
  return null
}

/** 展开后若内容超出可视滚动区底部，温和滚入视野且不把触发标题顶出视口 */
const revealExpandedArea = (trigger: HTMLElement | null, panel: HTMLElement | null) => {
  if (!trigger || !panel) {
    return
  }
  const scroller = findVerticalScroller(panel)
  if (!scroller) {
    return
  }
  const scrollerRect = scroller.getBoundingClientRect()
  const triggerRect = trigger.getBoundingClientRect()
  const panelRect = panel.getBoundingClientRect()
  const overflowBottom = panelRect.bottom + 16 - scrollerRect.bottom
  const maxShift = Math.max(0, triggerRect.top - scrollerRect.top - 12)
  if (overflowBottom <= 6 || maxShift <= 4) {
    return
  }
  const targetTop = scroller.scrollTop + Math.min(overflowBottom, maxShift)
  if (prefersReducedMotion()) {
    scroller.scrollTop = targetTop
    return
  }
  try {
    scroller.scrollTo({ top: targetTop, behavior: 'smooth' })
  } catch {
    scroller.scrollTop = targetTop
  }
}

export const CollapseChevron = ({
  open,
  size = 14,
  className,
}: {
  open: boolean
  size?: number
  className?: string
}) => (
  <svg
    className={clsx(styles.chevron, open && styles.chevronOpen, className)}
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M3.5 6L8 10.5L12.5 6"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

export const CollapseBody = ({
  id,
  open,
  unmountOnExit = false,
  className,
  innerClassName,
  labelledBy,
  onEntered,
  children,
}: {
  id: string
  open: boolean
  unmountOnExit?: boolean
  className?: string
  innerClassName?: string
  labelledBy?: string
  onEntered?: (panel: HTMLDivElement) => void
  children: ReactNode
}) => {
  const outerRef = useRef<HTMLDivElement | null>(null)
  const innerRef = useRef<HTMLDivElement | null>(null)
  const [settledClosed, setSettledClosed] = useState(!open)
  const settledClosedRef = useRef(settledClosed)
  settledClosedRef.current = settledClosed
  const prevOpenRef = useRef(open)
  const animationRef = useRef<Animation | null>(null)
  const onEnteredRef = useRef(onEntered)
  onEnteredRef.current = onEntered

  // 当收起完成、React 已把 hidden 提交到 DOM 后，再释放用于定格 0px 尾帧的收起动画
  useLayoutEffect(() => {
    if (!open && settledClosed) {
      const active = animationRef.current
      if (active) {
        animationRef.current = null
        active.cancel()
      }
      outerRef.current?.style.removeProperty('overflow')
    }
  }, [open, settledClosed])

  useLayoutEffect(() => {
    const wasOpen = prevOpenRef.current
    prevOpenRef.current = open
    if (wasOpen === open) {
      return
    }

    const outer = outerRef.current
    const inner = innerRef.current
    const prevAnimation = animationRef.current

    if (!outer || !inner) {
      if (prevAnimation) {
        animationRef.current = null
        prevAnimation.cancel()
      }
      setSettledClosed(!open)
      return
    }

    const canAnimate = !prefersReducedMotion() && typeof outer.animate === 'function'
    const lowPerf = isLowPerfTier()

    if (open) {
      const wasSettledClosed = settledClosedRef.current
      let fromHeight = 0
      let fromOpacity = 0

      if (!wasSettledClosed) {
        fromHeight = outer.getBoundingClientRect().height
        const parsedOpacity = Number.parseFloat(getComputedStyle(outer).opacity)
        fromOpacity = Number.isFinite(parsedOpacity) ? parsedOpacity : 1
      }

      if (prevAnimation) {
        animationRef.current = null
        prevAnimation.cancel()
      }
      outer.style.removeProperty('overflow')

      if (wasSettledClosed) {
        setSettledClosed(false)
      }

      // 在浏览器首次绘制前同步读取自然高度，并立即用 WAAPI fill: 'backwards' 锁定第 0 帧起点
      const rectHeight = inner.getBoundingClientRect().height
      const targetHeight = rectHeight > 0 ? rectHeight : inner.scrollHeight

      if (!canAnimate || targetHeight <= 0.5 || (lowPerf && targetHeight > 960)) {
        onEnteredRef.current?.(outer)
        return
      }

      const delta = Math.max(0, targetHeight - fromHeight)
      const duration = Math.round(Math.min(290, Math.max(185, 160 + Math.sqrt(delta) * 7.0)))

      outer.style.overflow = 'hidden'
      const animation = outer.animate(
        [
          { height: `${fromHeight}px`, opacity: fromOpacity },
          { height: `${targetHeight}px`, opacity: 1 },
        ],
        {
          duration,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'backwards',
        }
      )
      animationRef.current = animation
      animation.onfinish = () => {
        if (animationRef.current !== animation) {
          return
        }
        animationRef.current = null
        outer.style.removeProperty('overflow')
        onEnteredRef.current?.(outer)
      }
      return
    }

    const currentHeight = outer.getBoundingClientRect().height
    const parsedOpacity = Number.parseFloat(getComputedStyle(outer).opacity)
    const currentOpacity = Number.isFinite(parsedOpacity) ? parsedOpacity : 1

    if (prevAnimation) {
      animationRef.current = null
      prevAnimation.cancel()
    }

    if (!canAnimate || currentHeight <= 0.5 || (lowPerf && currentHeight > 960)) {
      outer.style.removeProperty('overflow')
      setSettledClosed(true)
      return
    }

    const duration = Math.round(Math.min(240, Math.max(150, 130 + Math.sqrt(currentHeight) * 5.5)))

    outer.style.overflow = 'hidden'
    // fill: 'both' 在动画结束瞬间将元素定格在 0px/opacity:0，直到 React 提交 hidden 后再 cancel，彻底杜绝尾帧闪回
    const animation = outer.animate(
      [
        { height: `${currentHeight}px`, opacity: currentOpacity },
        { height: '0px', opacity: 0 },
      ],
      {
        duration,
        easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
        fill: 'both',
      }
    )
    animationRef.current = animation
    animation.onfinish = () => {
      if (animationRef.current !== animation) {
        return
      }
      setSettledClosed(true)
    }
  }, [open])

  useEffect(
    () => () => {
      const active = animationRef.current
      if (active) {
        animationRef.current = null
        active.cancel()
      }
    },
    []
  )

  const hidden = !open && settledClosed
  const shouldRender = !unmountOnExit || !hidden

  return (
    <div
      id={id}
      ref={outerRef}
      role={labelledBy ? 'region' : undefined}
      aria-labelledby={labelledBy}
      aria-hidden={!open}
      hidden={hidden}
      className={clsx(styles.collapseOuter, className)}
    >
      {shouldRender ? (
        <div ref={innerRef} className={clsx(styles.collapseInner, innerClassName)}>
          {children}
        </div>
      ) : null}
    </div>
  )
}

export const DisclosureSection = ({
  className,
  triggerClassName,
  bodyClassName,
  chevronSize = 14,
  defaultOpen = false,
  unmountOnExit = false,
  revealOnExpand = true,
  header,
  children,
}: {
  className?: string
  triggerClassName?: string
  bodyClassName?: string
  chevronSize?: number
  defaultOpen?: boolean
  unmountOnExit?: boolean
  revealOnExpand?: boolean
  header: ReactNode
  children: ReactNode
}) => {
  const [open, setOpen] = useState(defaultOpen)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const triggerId = useId()
  const panelId = useId()

  return (
    <div
      className={clsx(className, open && styles.sectionOpen)}
      data-billing-expanded={open ? 'true' : undefined}
    >
      <button
        id={triggerId}
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((prev) => !prev)}
      >
        {header}
        <CollapseChevron open={open} size={chevronSize} />
      </button>
      <CollapseBody
        id={panelId}
        open={open}
        unmountOnExit={unmountOnExit}
        labelledBy={triggerId}
        innerClassName={bodyClassName}
        onEntered={
          revealOnExpand
            ? (panel) => {
                revealExpandedArea(triggerRef.current, panel)
              }
            : undefined
        }
      >
        {children}
      </CollapseBody>
    </div>
  )
}
