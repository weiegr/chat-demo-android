import { useTranslate } from '../../i18n/index.js'
import clsx from 'clsx'
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { isLowPerfTier } from '../../app/perfTier.js'
import { useIsMobile } from '../../app/viewport.js'
import { useActiveChatBackgroundUrl } from '../../services/chatBackground.js'
import { useSettings } from '../../services/settings.js'
import {
  IconBrowseOutline16,
  IconBrowseWarningOutline16,
  IconChevronDownOutline14,
  IconChevronRightOutline14,
  IconCheckedOutline14,
  IconClockOutline16,
  IconCloseFill14,
  IconDocumentOutline16,
  IconFileOutline16,
  IconImageOutline16,
  IconLinkOutline16,
  IconLocationOutline16,
  IconLocationWarningOutline16,
  IconRightUpOutline14,
  IconSearchOutline16,
  IconSearchWarningOutline16,
  IconThinkOutline16,
  IconWalletOutline16,
  IconWarningOutline16,
} from '../base/icons.js'
import { isRpCompactionOnly } from '../../services/chat/reply.js'
import type {
  AssistantMessage,
  MemoryToolStepBlock,
  RpCompactionResult,
} from '../../services/chat/types.js'
import {
  getAreaTitle,
  isDeepSearchKind,
  isImageSearchKind,
  type BalanceStep,
  type FindStep,
  type GuideStep,
  type ImageStep,
  type LocationStep,
  type OpenStep,
  type PageItem,
  type ReadLinkStep,
  type ReplyView,
  type SearchStep,
  type Source,
  type Step,
  type TimeStep,
} from '../../services/chat/view.js'
import { Tooltip } from '../base/Tooltip.js'
import { GeneratedImageCard } from './GeneratedImageCard.js'
import { openSettingsPage, readSettingsPageFromUrl } from '../settings/settingsDialogState.js'
import { Markdown } from '../markdown/Markdown.js'
import { SiteThumbnails } from '../search/SiteLogo.js'
import { toggleSearchPanel, useSearchPanel } from '../search/searchPanelState.js'
import {
  useBeginThinkTransition,
  useReportThinkStuck,
  type ThinkTransitionHandle,
} from './scrollContext.js'
import styles from './ReplyArea.module.css'
import './thinking.markdown.css'

/** 进行中时每秒刷新，用于思考用时与搜索词轮播 */
const useTicker = (active: boolean, interval: number) => {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!active) {
      return
    }
    const timer = setInterval(() => setTick((value) => value + 1), interval)
    return () => clearInterval(timer)
  }, [active, interval])
  return tick
}

/** 查找最近的可纵向滚动祖先容器，供滚动定位与吸顶检测共用 */
const findScrollContainer = (element: HTMLElement | null): HTMLElement | null => {
  let current = element?.parentElement ?? null
  while (current && current !== document.body) {
    if (/auto|scroll/.test(getComputedStyle(current).overflowY)) {
      return current
    }
    current = current.parentElement
  }
  return null
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** 清理展开/收起过渡期间写入的外盒尺寸、裁剪与内容位移内联样式 */
const resetCollapseInlineStyles = (container: HTMLElement | null, steps: HTMLElement | null) => {
  if (container) {
    container.style.removeProperty('height')
    container.style.removeProperty('overflow')
  }
  if (steps) {
    steps.style.removeProperty('transform')
  }
}

/** 计算标题底边下方到滚动容器底边的可视高度，用于展开/收起时跳过屏外长段 */
const getVisibleExpandSlot = (scroller: HTMLElement | null, titleElement: HTMLElement | null) => {
  if (!scroller) {
    return typeof window !== 'undefined' ? window.innerHeight : 800
  }
  const scrollerBottom = scroller.getBoundingClientRect().bottom
  const topEdge = titleElement
    ? titleElement.getBoundingClientRect().bottom
    : scroller.getBoundingClientRect().top
  return Math.max(0, scrollerBottom - topEdge)
}

interface StickyPairState {
  topPassed: boolean | null
  areaVisible: boolean | null
  lastStuck: boolean | null
  sentinel: Element
  area: Element
  onChange: (stuck: boolean) => void
}

interface StickyObserverBucket {
  observer: IntersectionObserver
  callbacks: Map<Element, (entry: IntersectionObserverEntry) => void>
}

const stickyObserverPools = new WeakMap<HTMLElement, Map<number, StickyObserverBucket>>()

/**
 * 按滚动容器与吸顶偏移池化复用 IntersectionObserver：
 * 同时观测 sentinel 与 area，确保已整块滚出视口上方的历史思考链及时解除 stuck 状态。
 */
const observeStickySentinel = (
  scroller: HTMLElement,
  inset: number,
  sentinel: Element,
  area: Element,
  onChange: (stuck: boolean) => void
) => {
  const key = Math.round(inset)
  let byInset = stickyObserverPools.get(scroller)
  if (!byInset) {
    byInset = new Map()
    stickyObserverPools.set(scroller, byInset)
  }
  let bucket = byInset.get(key)
  if (!bucket) {
    const callbacks = new Map<Element, (entry: IntersectionObserverEntry) => void>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const callback = callbacks.get(entry.target)
          if (callback) {
            callback(entry)
          }
        }
      },
      { root: scroller, rootMargin: `${-key}px 0px 0px`, threshold: [0, 1] }
    )
    bucket = { observer, callbacks }
    byInset.set(key, bucket)
  }

  const pair: StickyPairState = {
    topPassed: null,
    areaVisible: null,
    lastStuck: null,
    sentinel,
    area,
    onChange,
  }

  const emitIfChanged = () => {
    const next = Boolean(pair.topPassed && pair.areaVisible)
    if (pair.lastStuck !== next) {
      pair.lastStuck = next
      pair.onChange(next)
    }
  }

  const handleSentinel = (entry: IntersectionObserverEntry) => {
    const scrollerRect = entry.rootBounds ?? scroller.getBoundingClientRect()
    const rootTop = entry.rootBounds ? entry.rootBounds.top : scrollerRect.top + key
    pair.topPassed = !entry.isIntersecting && entry.boundingClientRect.top <= rootTop
    if (pair.areaVisible === null) {
      const areaRect = pair.area.getBoundingClientRect()
      pair.areaVisible = areaRect.bottom > rootTop && areaRect.top < scrollerRect.bottom
    }
    emitIfChanged()
  }

  const handleArea = (entry: IntersectionObserverEntry) => {
    pair.areaVisible = entry.isIntersecting
    if (pair.topPassed === null) {
      const scrollerRect = entry.rootBounds ?? scroller.getBoundingClientRect()
      const rootTop = entry.rootBounds ? entry.rootBounds.top : scrollerRect.top + key
      pair.topPassed = pair.sentinel.getBoundingClientRect().top <= rootTop
    }
    emitIfChanged()
  }

  bucket.callbacks.set(sentinel, handleSentinel)
  bucket.callbacks.set(area, handleArea)
  bucket.observer.observe(sentinel)
  bucket.observer.observe(area)

  return () => {
    const currentByInset = stickyObserverPools.get(scroller)
    const currentBucket = currentByInset?.get(key)
    if (!currentBucket) {
      return
    }
    currentBucket.observer.unobserve(sentinel)
    currentBucket.observer.unobserve(area)
    currentBucket.callbacks.delete(sentinel)
    currentBucket.callbacks.delete(area)
    if (currentBucket.callbacks.size === 0) {
      currentBucket.observer.disconnect()
      currentByInset?.delete(key)
      if (currentByInset && currentByInset.size === 0) {
        stickyObserverPools.delete(scroller)
      }
    }
  }
}

type ThinkDisplayMode = 'collapsed' | 'preview' | 'expanded'

/** 同步预览区内部滚动位置到底部，并标记顶部是否溢出以控制渐隐 */
const syncPreviewContainerScroll = (container: HTMLElement | null) => {
  if (!container) {
    return
  }
  const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight)
  if (Math.abs(container.scrollTop - maxScroll) > 0.5) {
    container.scrollTop = maxScroll
  }
  if (maxScroll > 2) {
    container.dataset.overflowTop = 'true'
  } else {
    delete container.dataset.overflowTop
  }
}

/**
 * 思考与工具步骤的时间线：
 * 开启深度思考时带可折叠的标题（正在思考 / 正在搜索 / 正在浏览网页 / 已思考（用时 N 秒））；
 * 未开启时只有工具步骤（如普通搜索的「已阅读 N 个网页」）。
 */
export const ReplyArea = memo(function ReplyArea({
  message,
  view,
  streaming,
  hasResponse,
}: {
  message: AssistantMessage
  view: ReplyView
  streaming: boolean
  hasResponse: boolean
}) {
  useTranslate()
  useTicker(streaming && !hasResponse, 1000)
  const hasContent = view.steps.length > 0 || Boolean(message.thinking && streaming)
  // 手动命令只有摘要，直接复用思考链标题，不再嵌套一层折叠区。
  if (isRpCompactionOnly(message)) {
    return <CompactionTimeline id={message.id} result={message.rpCompaction} />
  }
  const thinking = message.thinking ?? view.steps.some((step) => step.type === 'thinking')
  return (
    <ThinkingTimeline
      id={message.id}
      hasContent={hasContent}
      title={hasContent && thinking ? getAreaTitle(view, streaming, Date.now(), hasResponse) : null}
      streaming={streaming}
      hasResponse={hasResponse}
    >
      {() =>
        view.steps.map((step, index) => (
          <StepItem
            key={stepKey(step, index)}
            step={step}
            message={message}
            sources={view.sources}
            streaming={streaming}
            isLast={index === view.steps.length - 1}
          />
        ))
      }
    </ThinkingTimeline>
  )
})

function CompactionTimeline({
  id,
  result,
  nested = false,
}: {
  id: string
  result: RpCompactionResult
  nested?: boolean
}) {
  const t = useTranslate()
  const percent = (tokens: number) => Math.round((tokens * 1000) / Math.max(1, result.window)) / 10
  const before = percent(result.before)
  const after = percent(result.after)
  const title =
    before === after
      ? t('rpCompressedTokens', { before: result.before, after: result.after })
      : t('rpCompressed', { before, after })
  const content = (
    <Markdown
      className={styles.compaction}
      content={result.summary}
      cacheKey={id + '-compaction'}
      loading={false}
      disableLink
      selectScope="compaction"
    />
  )
  return (
    <ThinkingTimeline
      id={id}
      title={title}
      kind="compaction"
      nested={nested}
      hasContent
      hasResponse
      streaming={false}
    >
      {() =>
        nested ? (
          content
        ) : (
          <ContentItem isLast active={false}>
            {content}
          </ContentItem>
        )
      }
    </ThinkingTimeline>
  )
}

function ThinkingTimeline({
  id,
  title,
  kind = 'thinking',
  hasContent,
  streaming,
  hasResponse,
  nested = false,
  children,
}: {
  id: string
  title: string | null
  kind?: 'thinking' | 'compaction'
  hasContent: boolean
  streaming: boolean
  hasResponse: boolean
  nested?: boolean
  children: () => ReactNode
}) {
  const isMobile = useIsMobile()
  const hasChatBg = useActiveChatBackgroundUrl() !== null
  const autoCollapseThinking = useSettings((state) => nested || state.autoCollapseThinking)
  const reportThinkStuck = useReportThinkStuck()
  const beginThinkTransition = useBeginThinkTransition()
  const hasTitle = Boolean(title)
  const shouldAutoCollapse = hasTitle && (hasResponse || !streaming)

  const [displayMode, setDisplayMode] = useState<ThinkDisplayMode>(() => {
    if (!autoCollapseThinking || !hasTitle) {
      return 'expanded'
    }
    return shouldAutoCollapse ? 'collapsed' : 'preview'
  })
  const [animating, setAnimating] = useState(false)
  const [keepPreviewFade, setKeepPreviewFade] = useState(false)
  const areaRef = useRef<HTMLDivElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLDivElement>(null)
  const stepsContainerRef = useRef<HTMLDivElement>(null)
  const stepsRef = useRef<HTMLDivElement>(null)
  const stuckRef = useRef(false)
  const collapsingRef = useRef(false)
  const applyStuckRef = useRef<((next: boolean) => void) | null>(null)
  const displayModeRef = useRef(displayMode)
  displayModeRef.current = displayMode
  const userInteractedRef = useRef(false)
  const prevAutoCollapseRef = useRef(autoCollapseThinking)
  const prevShouldAutoCollapseRef = useRef(shouldAutoCollapse)
  const prevHasTitleRef = useRef(hasTitle)
  const cancelCollapseRef = useRef<(() => void) | null>(null)
  const pendingExpandRef = useRef<'expanded' | 'preview' | null>(null)
  const pendingMotionRef = useRef<ThinkTransitionHandle | null>(null)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)
  const touchMovedRef = useRef(false)
  const previewTouchStartRef = useRef<{ x: number; y: number } | null>(null)
  const previewTouchMovedRef = useRef(false)
  const titleActive = streaming && !hasResponse

  const effectiveMode: ThinkDisplayMode = hasTitle ? displayMode : 'expanded'
  const isExpanded = effectiveMode === 'expanded'
  const isPreview = effectiveMode === 'preview'
  const collapseVisible = effectiveMode !== 'collapsed'
  const shouldRenderSteps = collapseVisible || animating
  const activeSticky =
    !nested &&
    hasContent &&
    hasTitle &&
    (isExpanded || (animating && !isPreview && !keepPreviewFade))

  const applyMode = (nextMode: ThinkDisplayMode, animate: boolean, userInitiated = false) => {
    const steps = stepsRef.current
    const container = stepsContainerRef.current
    const shouldDetachBottom = userInitiated && !(streaming && !hasResponse)

    // 分支 1：从 collapsed 首次挂载展开（steps 尚未挂载）
    if (nextMode !== 'collapsed' && !steps) {
      cancelCollapseRef.current?.()
      cancelCollapseRef.current = null
      pendingMotionRef.current?.end()
      pendingMotionRef.current = null
      setKeepPreviewFade(false)
      if (userInitiated) {
        pendingMotionRef.current = beginThinkTransition({ detachBottom: shouldDetachBottom })
      }
      if (animate && !prefersReducedMotion() && container) {
        // 挂载前先锁住 0px 与裁剪，避免首次 commit 短暂撑开全高引发闪跳
        container.style.height = '0px'
        container.style.overflow = 'hidden'
        pendingExpandRef.current = nextMode
      } else {
        resetCollapseInlineStyles(container, null)
        pendingExpandRef.current = null
      }
      setAnimating(false)
      setDisplayMode(nextMode)
      return
    }
    if (nextMode === displayModeRef.current && !cancelCollapseRef.current) {
      return
    }
    pendingExpandRef.current = null
    pendingMotionRef.current?.end()
    pendingMotionRef.current = null

    const prevMode = displayModeRef.current
    const collapsing = nextMode === 'collapsed'
    if (nextMode === 'expanded' && container) {
      delete container.dataset.overflowTop
    }
    setKeepPreviewFade(collapsing && prevMode === 'preview')

    if (!collapsing && nextMode === 'expanded' && prevMode === 'preview' && container && steps) {
      const currentHeight = container.getBoundingClientRect().height
      const targetHeight = steps.offsetHeight
      if (Math.abs(targetHeight - currentHeight) <= 1) {
        cancelCollapseRef.current?.()
        cancelCollapseRef.current = null
        resetCollapseInlineStyles(container, steps)
        container.scrollTop = 0
        delete container.dataset.overflowTop
        if (userInitiated) {
          const motion = beginThinkTransition({ detachBottom: shouldDetachBottom })
          motion.end()
        }
        setAnimating(false)
        setDisplayMode('expanded')
        return
      }
    }

    const area = areaRef.current
    const titleElement = titleRef.current
    const scroller = findScrollContainer(area)

    // 先在取消旧动画前读取当前实际渲染高度与透明度，以便连续点击时平滑反向衔接
    const currentHeight = container ? container.getBoundingClientRect().height : 0
    const opacity = container ? getComputedStyle(container).opacity : '1'
    cancelCollapseRef.current?.()
    cancelCollapseRef.current = null

    if (collapsing) {
      const wasStuck = stuckRef.current
      const inset = titleElement ? Number.parseFloat(getComputedStyle(titleElement).top) || 0 : 0
      const topLimit = scroller ? scroller.getBoundingClientRect().top + inset : 0
      const scrollOffset = area && scroller ? topLimit - area.getBoundingClientRect().top : 0
      const initialScrollTop = scroller ? scroller.scrollTop : 0
      const distToBottom = scroller
        ? Math.max(0, scroller.scrollHeight - scroller.clientHeight - initialScrollTop)
        : 0
      const trimTop =
        scroller && scrollOffset > 0.5
          ? Math.max(0, Math.min(initialScrollTop, scrollOffset, currentHeight))
          : 0
      const remainingHeight = Math.max(0, currentHeight - trimTop)
      const visibleSlot = getVisibleExpandSlot(scroller, titleElement)
      const trimBottom =
        prevMode !== 'preview' && scroller
          ? Math.max(0, Math.min(remainingHeight - visibleSlot, distToBottom))
          : 0
      const startHeight = Math.max(0, remainingHeight - trimBottom)
      const motion =
        animate || userInitiated ? beginThinkTransition({ detachBottom: shouldDetachBottom }) : null
      const skipAnimation =
        !animate ||
        startHeight <= 0.5 ||
        (isLowPerfTier() && startHeight > 480) ||
        !container ||
        !steps ||
        prefersReducedMotion() ||
        typeof container.animate !== 'function'

      if (skipAnimation) {
        resetCollapseInlineStyles(container, steps)
        collapsingRef.current = false
        if (container) {
          container.scrollTop = 0
          delete container.dataset.overflowTop
        }
        if ((animate || userInitiated) && scroller && scrollOffset > 0.5) {
          scroller.scrollTop = Math.max(0, initialScrollTop - scrollOffset)
          motion?.syncScroll()
          if (area && area.getBoundingClientRect().top >= topLimit - 0.5) {
            applyStuckRef.current?.(false)
          }
        }
        if (hasChatBg && wasStuck && startHeight <= 0.5 && animate && !prefersReducedMotion()) {
          // 留出 180ms 让 topFrost 平滑退回后再撤掉标题吸顶层级，避免被模糊层半路遮住
          const timer = window.setTimeout(() => {
            if (cancelCollapseRef.current === cancel) {
              cancelCollapseRef.current = null
              setKeepPreviewFade(false)
              motion?.end()
              setAnimating(false)
            }
          }, 180)
          const cancel = () => {
            window.clearTimeout(timer)
            motion?.end()
          }
          cancelCollapseRef.current = cancel
          setAnimating(true)
        } else {
          setKeepPreviewFade(false)
          motion?.end()
          setAnimating(false)
        }
        setDisplayMode('collapsed')
        return
      }

      const rawDuration = Math.round(Math.min(260, Math.max(150, 120 + startHeight * 0.2)))
      const duration = hasChatBg && wasStuck ? Math.max(180, rawDuration) : rawDuration
      collapsingRef.current = true
      if (titleElement?.style.opacity) {
        titleElement.style.removeProperty('opacity')
      }
      const animation = container.animate(
        [
          { height: `${startHeight}px`, opacity },
          { height: '0px', opacity: 0 },
        ],
        {
          duration,
          easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
          fill: 'both',
        }
      )
      container.style.overflow = 'hidden'
      // 同步裁掉已滚出顶栏的上方段并一次性回位 scrollTop，屏幕上可见像素零跳变
      if (trimTop > 0.5 && scroller) {
        steps.style.transform = `translate3d(0, ${-trimTop}px, 0)`
        scroller.scrollTop = Math.max(0, initialScrollTop - trimTop)
        motion?.syncScroll()
        if (area && area.getBoundingClientRect().top >= topLimit - 0.5) {
          applyStuckRef.current?.(false)
        }
      }
      const cancel = () => {
        collapsingRef.current = false
        resetCollapseInlineStyles(container, steps)
        animation.cancel()
        motion?.end()
      }
      cancelCollapseRef.current = cancel
      animation.onfinish = () => {
        if (cancelCollapseRef.current === cancel) {
          cancelCollapseRef.current = null
          collapsingRef.current = false
          resetCollapseInlineStyles(container, steps)
          animation.cancel()
          setKeepPreviewFade(false)
          delete container.dataset.overflowTop
          motion?.end()
          setAnimating(false)
        }
      }
      setAnimating(true)
      setDisplayMode('collapsed')
      return
    }

    // 分支 3：steps 已挂载在 DOM 中的展开（如 preview -> expanded 或收起中途反悔展开）
    const fullHeight = steps ? steps.offsetHeight : currentHeight
    const skipLowPerfLongExpand = isLowPerfTier() && fullHeight > 480
    const motion =
      animate || userInitiated ? beginThinkTransition({ detachBottom: shouldDetachBottom }) : null

    if (
      animate &&
      nextMode !== 'preview' &&
      !skipLowPerfLongExpand &&
      container &&
      steps &&
      !prefersReducedMotion() &&
      typeof container.animate === 'function'
    ) {
      if (scroller && area && titleElement) {
        const inset = Number.parseFloat(getComputedStyle(titleElement).top) || 0
        const topLimit = scroller.getBoundingClientRect().top + inset
        const areaTop = area.getBoundingClientRect().top
        if (areaTop < topLimit - 0.5) {
          scroller.scrollTop = Math.max(0, scroller.scrollTop - (topLimit - areaTop))
          motion?.syncScroll()
        }
      }
      const preserveFullForPreview = prevMode === 'preview' && container.scrollTop > 0
      const visibleSlot = getVisibleExpandSlot(scroller, titleElement)
      const animTargetHeight = preserveFullForPreview
        ? fullHeight
        : Math.min(fullHeight, Math.max(currentHeight, visibleSlot, 240))
      const capped = animTargetHeight < fullHeight - 0.5
      container.style.overflow = 'hidden'
      const animation = container.animate(
        [
          { height: `${currentHeight}px`, opacity },
          { height: `${animTargetHeight}px`, opacity: 1 },
        ],
        {
          duration: 220,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'backwards',
        }
      )
      const finishOnUserScroll = () => animation.finish()
      if (capped && scroller) {
        scroller.addEventListener('wheel', finishOnUserScroll, { passive: true, once: true })
        scroller.addEventListener('touchmove', finishOnUserScroll, { passive: true, once: true })
      }
      const detachScrollFinish = () => {
        if (capped && scroller) {
          scroller.removeEventListener('wheel', finishOnUserScroll)
          scroller.removeEventListener('touchmove', finishOnUserScroll)
        }
      }
      const cancel = () => {
        detachScrollFinish()
        resetCollapseInlineStyles(container, steps)
        animation.cancel()
        motion?.end()
      }
      cancelCollapseRef.current = cancel
      animation.onfinish = () => {
        if (cancelCollapseRef.current === cancel) {
          cancelCollapseRef.current = null
          detachScrollFinish()
          resetCollapseInlineStyles(container, steps)
          setKeepPreviewFade(false)
          delete container.dataset.overflowTop
          container.scrollTop = 0
          motion?.end()
          setAnimating(false)
        }
      }
      setAnimating(true)
    } else {
      resetCollapseInlineStyles(container, steps)
      setKeepPreviewFade(false)
      if (container && nextMode !== 'preview') {
        container.scrollTop = 0
        delete container.dataset.overflowTop
      }
      if (userInitiated && scroller && area && titleElement) {
        const inset = Number.parseFloat(getComputedStyle(titleElement).top) || 0
        const topLimit = scroller.getBoundingClientRect().top + inset
        const areaTop = area.getBoundingClientRect().top
        if (areaTop < topLimit - 0.5) {
          scroller.scrollTop = Math.max(0, scroller.scrollTop - (topLimit - areaTop))
          motion?.syncScroll()
        }
      }
      motion?.end()
      setAnimating(false)
    }
    setDisplayMode(nextMode)
  }

  useLayoutEffect(() => {
    const pending = pendingExpandRef.current
    const motion = pendingMotionRef.current
    pendingExpandRef.current = null
    pendingMotionRef.current = null
    const container = stepsContainerRef.current
    const steps = stepsRef.current
    const area = areaRef.current
    const titleElement = titleRef.current
    const scroller = findScrollContainer(area)

    if (!pending || pending !== displayMode) {
      resetCollapseInlineStyles(container, steps)
      if (motion && scroller && area && titleElement) {
        const inset = Number.parseFloat(getComputedStyle(titleElement).top) || 0
        const topLimit = scroller.getBoundingClientRect().top + inset
        const areaTop = area.getBoundingClientRect().top
        if (areaTop < topLimit - 0.5) {
          scroller.scrollTop = Math.max(0, scroller.scrollTop - (topLimit - areaTop))
          motion.syncScroll()
        }
      }
      motion?.end()
      return
    }
    if (!container || !steps || prefersReducedMotion() || typeof container.animate !== 'function') {
      resetCollapseInlineStyles(container, steps)
      motion?.end()
      return
    }
    if (pending === 'preview') {
      resetCollapseInlineStyles(container, steps)
      syncPreviewContainerScroll(container)
      const targetHeight = container.getBoundingClientRect().height
      if (targetHeight <= 0) {
        motion?.end()
        return
      }
      cancelCollapseRef.current?.()
      const animation = container.animate(
        [
          { height: '0px', opacity: 0 },
          { height: `${targetHeight}px`, opacity: 1 },
        ],
        {
          duration: 220,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'backwards',
        }
      )
      const cancel = () => {
        animation.cancel()
        motion?.end()
      }
      cancelCollapseRef.current = cancel
      animation.onfinish = () => {
        if (cancelCollapseRef.current === cancel) {
          cancelCollapseRef.current = null
          syncPreviewContainerScroll(container)
          motion?.end()
          setAnimating(false)
        }
      }
      setAnimating(true)
      return
    }
    container.scrollTop = 0
    delete container.dataset.overflowTop
    const fullHeight = steps.offsetHeight
    if (scroller && area && titleElement) {
      const inset = Number.parseFloat(getComputedStyle(titleElement).top) || 0
      const topLimit = scroller.getBoundingClientRect().top + inset
      const areaTop = area.getBoundingClientRect().top
      if (areaTop < topLimit - 0.5) {
        scroller.scrollTop = Math.max(0, scroller.scrollTop - (topLimit - areaTop))
        motion?.syncScroll()
      }
    }
    if (fullHeight <= 0 || (isLowPerfTier() && fullHeight > 480)) {
      resetCollapseInlineStyles(container, steps)
      motion?.end()
      return
    }
    const visibleSlot = getVisibleExpandSlot(scroller, titleElement)
    const animTargetHeight = Math.min(fullHeight, Math.max(visibleSlot, 240))
    const capped = animTargetHeight < fullHeight - 0.5
    cancelCollapseRef.current?.()
    container.style.removeProperty('height')
    container.style.overflow = 'hidden'
    const animation = container.animate(
      [
        { height: '0px', opacity: 0 },
        { height: `${animTargetHeight}px`, opacity: 1 },
      ],
      {
        duration: 220,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'backwards',
      }
    )
    const finishOnUserScroll = () => animation.finish()
    if (capped && scroller) {
      scroller.addEventListener('wheel', finishOnUserScroll, { passive: true, once: true })
      scroller.addEventListener('touchmove', finishOnUserScroll, { passive: true, once: true })
    }
    const detachScrollFinish = () => {
      if (capped && scroller) {
        scroller.removeEventListener('wheel', finishOnUserScroll)
        scroller.removeEventListener('touchmove', finishOnUserScroll)
      }
    }
    const cancel = () => {
      detachScrollFinish()
      resetCollapseInlineStyles(container, steps)
      animation.cancel()
      motion?.end()
    }
    cancelCollapseRef.current = cancel
    animation.onfinish = () => {
      if (cancelCollapseRef.current === cancel) {
        cancelCollapseRef.current = null
        detachScrollFinish()
        resetCollapseInlineStyles(container, steps)
        motion?.end()
        setAnimating(false)
      }
    }
    setAnimating(true)
  }, [displayMode])

  const applyModeRef = useRef(applyMode)
  applyModeRef.current = applyMode

  useLayoutEffect(() => {
    const justEnabled = !prevAutoCollapseRef.current && autoCollapseThinking
    const justDisabled = prevAutoCollapseRef.current && !autoCollapseThinking
    const becameCollapsible = !prevShouldAutoCollapseRef.current && shouldAutoCollapse
    const resumedThinking = prevShouldAutoCollapseRef.current && !shouldAutoCollapse
    const titleAppeared = !prevHasTitleRef.current && hasTitle
    prevAutoCollapseRef.current = autoCollapseThinking
    prevShouldAutoCollapseRef.current = shouldAutoCollapse
    prevHasTitleRef.current = hasTitle

    if (justEnabled) {
      userInteractedRef.current = false
      if (shouldAutoCollapse && displayModeRef.current !== 'collapsed') {
        applyModeRef.current('collapsed', false)
      } else if (hasTitle && displayModeRef.current === 'expanded') {
        applyModeRef.current('preview', false)
      }
      return
    }
    if (justDisabled) {
      if (displayModeRef.current === 'preview') {
        applyModeRef.current('expanded', true)
      }
      return
    }
    if (titleAppeared && autoCollapseThinking && !userInteractedRef.current) {
      if (shouldAutoCollapse && displayModeRef.current !== 'collapsed') {
        applyModeRef.current('collapsed', false)
      } else if (!shouldAutoCollapse && displayModeRef.current === 'expanded') {
        applyModeRef.current('preview', false)
      }
      return
    }
    if (
      autoCollapseThinking &&
      becameCollapsible &&
      !userInteractedRef.current &&
      displayModeRef.current !== 'collapsed'
    ) {
      applyModeRef.current('collapsed', true)
      return
    }
    if (
      autoCollapseThinking &&
      resumedThinking &&
      hasTitle &&
      !userInteractedRef.current &&
      displayModeRef.current === 'collapsed'
    ) {
      applyModeRef.current('preview', true)
    }
  }, [autoCollapseThinking, shouldAutoCollapse, hasTitle])

  useLayoutEffect(() => {
    if (!isPreview || animating) {
      return
    }
    const container = stepsContainerRef.current
    const steps = stepsRef.current
    if (!container || !steps) {
      return
    }
    const sync = () => syncPreviewContainerScroll(container)
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(steps)
    observer.observe(container)
    return () => observer.disconnect()
  }, [isPreview, animating])

  useLayoutEffect(() => {
    if (!isPreview || animating) {
      return
    }
    syncPreviewContainerScroll(stepsContainerRef.current)
  }, [isPreview, animating, children])

  useEffect(
    () => () => {
      cancelCollapseRef.current?.()
      pendingMotionRef.current?.end()
      pendingMotionRef.current = null
    },
    []
  )

  useEffect(() => {
    let fadeListening = false
    let fadeRaf: number | null = null
    let activeScroller: HTMLElement | null = null
    let activeInset = 0
    let activeFadeTitle: HTMLElement | null = null

    const syncExitFade = () => {
      fadeRaf = null
      if (!activeScroller || !activeFadeTitle) {
        return
      }
      if (collapsingRef.current) {
        if (activeFadeTitle.style.opacity) {
          activeFadeTitle.style.removeProperty('opacity')
        }
        return
      }
      const topLimit = activeScroller.getBoundingClientRect().top + activeInset
      const rect = activeFadeTitle.getBoundingClientRect()
      if (rect.top >= topLimit - 0.5) {
        if (activeFadeTitle.style.opacity) {
          activeFadeTitle.style.removeProperty('opacity')
        }
        return
      }
      const height = Math.max(rect.height, 1)
      const visible = Math.max(0, Math.min(1, (rect.bottom - topLimit) / height))
      activeFadeTitle.style.opacity = visible.toFixed(3)
    }

    const scheduleSyncExitFade = () => {
      if (fadeRaf === null) {
        fadeRaf = requestAnimationFrame(syncExitFade)
      }
    }

    const detachExitFade = () => {
      if (fadeListening && activeScroller) {
        activeScroller.removeEventListener('scroll', scheduleSyncExitFade)
        fadeListening = false
      }
      if (fadeRaf !== null) {
        cancelAnimationFrame(fadeRaf)
        fadeRaf = null
      }
      if (activeFadeTitle) {
        activeFadeTitle.style.removeProperty('opacity')
      }
    }

    const applyStuck = (next: boolean) => {
      const titleElement = titleRef.current
      if (titleElement) {
        if (next) {
          titleElement.dataset.stuck = 'true'
        } else {
          delete titleElement.dataset.stuck
        }
      }
      // 自定义背景时滚动层延伸至顶栏背后：仅在当前标题真正处于吸顶态时监听滚出淡出，避免历史思考链常驻绑定 scroll。
      if (hasChatBg && activeInset > 0 && activeScroller && titleElement) {
        if (next) {
          if (!fadeListening) {
            activeScroller.addEventListener('scroll', scheduleSyncExitFade, { passive: true })
            fadeListening = true
          }
          syncExitFade()
        } else {
          detachExitFade()
        }
      }
      if (stuckRef.current === next) {
        return
      }
      stuckRef.current = next
      reportThinkStuck(id, next)
    }

    applyStuckRef.current = applyStuck

    if (!activeSticky) {
      applyStuck(false)
      return () => {
        applyStuckRef.current = null
      }
    }
    const sentinel = sentinelRef.current
    const area = areaRef.current
    const titleElement = titleRef.current
    const scroller = findScrollContainer(area)
    if (!sentinel || !area || !scroller || !titleElement) {
      applyStuck(false)
      return () => {
        applyStuckRef.current = null
      }
    }
    const inset = Number.parseFloat(getComputedStyle(titleElement).top) || 0
    activeScroller = scroller
    activeInset = inset
    activeFadeTitle = titleElement
    if ((!hasChatBg || inset <= 0) && titleElement.style.opacity) {
      titleElement.style.removeProperty('opacity')
    }
    const unobserve = observeStickySentinel(scroller, inset, sentinel, area, applyStuck)
    return () => {
      applyStuckRef.current = null
      unobserve()
      detachExitFade()
      if (titleElement.style.opacity) {
        titleElement.style.removeProperty('opacity')
      }
      applyStuck(false)
    }
  }, [activeSticky, isMobile, hasChatBg, id, reportThinkStuck])

  if (!hasContent) {
    return null
  }
  const stopped = !streaming && !hasResponse

  const toggleOpen = () => {
    if (touchMovedRef.current) {
      touchMovedRef.current = false
      return
    }
    userInteractedRef.current = true
    applyMode(isExpanded ? 'collapsed' : 'expanded', true, true)
  }

  const handlePreviewClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!isPreview) {
      return
    }
    if (previewTouchMovedRef.current) {
      previewTouchMovedRef.current = false
      return
    }
    if (window.getSelection()?.toString()) {
      return
    }
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest(`a, button, [role="button"], .${CSS.escape(styles.clickable)}`)) {
      return
    }
    userInteractedRef.current = true
    applyMode('expanded', true, true)
  }

  const compaction = kind === 'compaction'

  return (
    <div
      ref={areaRef}
      className={
        nested ? styles.nestedTimeline : clsx(styles.area, compaction && styles.compactionArea)
      }
    >
      {title ? (
        <div ref={sentinelRef} className={styles.stickySentinel} aria-hidden="true" />
      ) : null}
      {title ? (
        <div
          ref={titleRef}
          role="button"
          tabIndex={0}
          aria-expanded={isExpanded}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              toggleOpen()
            }
          }}
          className={clsx(styles.title, activeSticky && styles.titleSticky)}
          onTouchStart={(event) => {
            const touch = event.touches[0]
            touchStartRef.current = touch ? { x: touch.clientX, y: touch.clientY } : null
            touchMovedRef.current = false
          }}
          onTouchMove={(event) => {
            const start = touchStartRef.current
            const touch = event.touches[0]
            if (!start || !touch) {
              return
            }
            if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 8) {
              touchMovedRef.current = true
            }
          }}
          onTouchCancel={() => {
            touchStartRef.current = null
            touchMovedRef.current = false
          }}
          onClick={toggleOpen}
        >
          {!nested && (
            <span
              className={clsx(
                styles.titleIcon,
                stopped && styles.stoppedIcon,
                compaction && styles.compactionIcon
              )}
            >
              {compaction ? <IconDocumentOutline16 /> : <IconThinkOutline16 />}
            </span>
          )}
          <span className={clsx(styles.titleText, titleActive && styles.shimmer)}>{title}</span>
          {isExpanded ? <IconChevronDownOutline14 /> : <IconChevronRightOutline14 />}
        </div>
      ) : null}
      <div
        ref={stepsContainerRef}
        className={clsx(
          animating && styles.stepsAnimating,
          isPreview && !animating && styles.stepsPreview,
          keepPreviewFade && styles.stepsPreviewFade,
          !collapseVisible && styles.stepsCollapsed
        )}
        aria-hidden={!collapseVisible}
        onTouchStart={
          isPreview
            ? (event) => {
                const touch = event.touches[0]
                previewTouchStartRef.current = touch ? { x: touch.clientX, y: touch.clientY } : null
                previewTouchMovedRef.current = false
              }
            : undefined
        }
        onTouchMove={
          isPreview
            ? (event) => {
                const start = previewTouchStartRef.current
                const touch = event.touches[0]
                if (!start || !touch) {
                  return
                }
                if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 8) {
                  previewTouchMovedRef.current = true
                }
              }
            : undefined
        }
        onTouchCancel={
          isPreview
            ? () => {
                previewTouchStartRef.current = null
                previewTouchMovedRef.current = false
              }
            : undefined
        }
        onClick={isPreview ? handlePreviewClick : undefined}
      >
        {shouldRenderSteps ? (
          <div ref={stepsRef} className={styles.steps}>
            {children()}
          </div>
        ) : null}
      </div>
    </div>
  )
}

const stepKey = (step: Step, index: number) =>
  step.type === 'thinking' || step.type === 'text' || step.type === 'search'
    ? step.key
    : step.type === 'location' || step.type === 'time'
      ? `${step.type}-${step.id}`
      : step.type === 'balance'
        ? `balance-${step.id}`
        : step.type === 'guide'
          ? `guide-${step.id}`
          : step.type === 'image'
            ? `image-${step.id}`
            : step.type === 'memory_tool_step'
              ? `memory-${step.id}`
              : `${step.type}-${index}`

const StepItem = memo(function StepItem({
  step,
  message,
  sources,
  streaming,
  isLast,
}: {
  step: Step
  message: AssistantMessage
  sources: Source[]
  streaming: boolean
  isLast: boolean
}) {
  const toolRenderHtmlEnabled = useSettings((state) => state.toolRenderHtmlEnabled)
  switch (step.type) {
    case 'rp_compaction':
      return (
        <ContentItem isLast={isLast} active={false}>
          <CompactionTimeline id={message.id} result={step.result} nested />
        </ContentItem>
      )
    case 'thinking': {
      const lastBlock = step.blocks.at(-1)
      const thinking =
        streaming && lastBlock?.startedAt !== undefined && lastBlock.endedAt === undefined
      return (
        <ContentItem isLast={isLast} active={thinking}>
          <Markdown
            content={step.blocks.map((block) => block.thinking).join('')}
            loading={thinking}
            cacheKey={`${message.id}-${step.key}`}
            disableLink
            selectScope="thinking"
          />
        </ContentItem>
      )
    }
    case 'text':
      return (
        <ContentItem isLast={isLast} active={false}>
          <Markdown
            content={step.markdown}
            loading={streaming && isLast}
            cacheKey={`${message.id}-${step.key}`}
            disableLink={false}
            sources={sources}
            renderHtml={toolRenderHtmlEnabled}
            selectScope="thinking-text"
          />
        </ContentItem>
      )
    case 'search':
      return <SearchRow step={step} message={message} streaming={streaming} isLast={isLast} />
    case 'open':
      return <OpenRow step={step} sources={sources} isLast={isLast} />
    case 'find':
      return <FindRow step={step} isLast={isLast} />
    case 'read_link':
      return <ReadLinkRow step={step} isLast={isLast} />
    case 'location':
      return <LocationRow step={step} message={message} streaming={streaming} isLast={isLast} />
    case 'time':
      return <TimeRow step={step} stopped={message.status === 'stopped'} isLast={isLast} />
    case 'balance':
      return <BalanceRow step={step} message={message} streaming={streaming} isLast={isLast} />
    case 'guide':
      return <GuideRow step={step} message={message} streaming={streaming} isLast={isLast} />
    case 'image':
      return <ImageRow step={step} message={message} streaming={streaming} isLast={isLast} />
    case 'memory_tool_step':
      return <HistoryToolRow step={step} isLast={isLast} />
    default:
      return null
  }
})

/** 思考或过程性文字：左侧圆点 + 竖线，小号 markdown */
const ContentItem = ({
  children,
  active,
  isLast,
}: {
  children: ReactNode
  active: boolean
  isLast: boolean
}) => (
  <div className={clsx(styles.content, 'ds-think-content', isLast && styles.lastItem)}>
    <span className={styles.dot}>
      <span className={clsx(styles.dotInner, !active && styles.inactive)} />
    </span>
    {children}
  </div>
)

/** 搜索：普通搜索为「已阅读 N 个网页」，边想边搜为「搜索到 N 个网页」，点击打开搜索结果 */
const SearchRow = ({
  step,
  message,
  streaming,
  isLast,
}: {
  step: SearchStep
  message: AssistantMessage
  streaming: boolean
  isLast: boolean
}) => {
  const t = useTranslate()
  const panelEntry = `${message.id}-search-${step.key}`
  const isActive = useSearchPanel((state) => state.entry === panelEntry)
  const wip = step.status === 'wip'
  const tick = useTicker(wip && step.queries.length > 1, 2000)
  const count = step.results.length
  const clickable = !wip && count > 0
  const failed = step.status === 'failed'
  const interrupted = failed && !streaming && message.status === 'stopped'

  let body: ReactNode
  if (wip) {
    body =
      step.queries.length > 0 ? (
        <>
          <span className={styles.prefix}>{t('toolSearchIntro')}</span>
          <span className={styles.query} key={tick}>
            {step.queries[tick % step.queries.length]}
          </span>
        </>
      ) : (
        <span>{t(isImageSearchKind(step.kind) ? 'imageSearching' : 'messageSearching')}</span>
      )
  } else if (interrupted) {
    body = <span>{t('searchStopped')}</span>
  } else if (failed) {
    body = <span>{t('toolSearchFail')}</span>
  } else if (count === 0) {
    body = (
      <span>{t(isDeepSearchKind(step.kind) ? 'toolSearchNoResult' : 'messageSearchNoResult')}</span>
    )
  } else {
    const text = t(
      isDeepSearchKind(step.kind)
        ? count === 1
          ? 'toolSearch1Result'
          : 'toolSearchResults'
        : count === 1
          ? 'messageSearchResult'
          : 'messageSearchResults',
      { count }
    )
    body = (
      <>
        <span className={styles.summary}>{text}</span>
        <SiteThumbnails sources={step.results} />
      </>
    )
  }
  return (
    <div
      className={clsx(
        styles.row,
        !isLast && styles.withLine,
        clickable && styles.clickable,
        isActive && styles.active
      )}
      onClick={clickable ? () => toggleSearchPanel(panelEntry, step.results) : undefined}
    >
      <span className={styles.rowIcon}>
        {failed ? <IconSearchWarningOutline16 /> : <IconSearchOutline16 />}
      </span>
      {body}
    </div>
  )
}

/** 工具行外壳：左侧图标，右侧可换行的内容 */
const ToolRow = ({
  icon,
  children,
  isLast,
}: {
  icon: ReactNode
  children: ReactNode
  isLast: boolean
}) => (
  <div className={clsx(styles.tool, !isLast && styles.withLine)}>
    <span className={clsx(styles.rowIcon, styles.toolIcon)}>{icon}</span>
    <div className={styles.toolBody}>{children}</div>
  </div>
)

const historyToolLabels = {
  search: {
    wip: 'toolHistorySearchPending',
    done: 'toolHistorySearchDone',
    failed: 'toolHistorySearchFailed',
    stopped: 'toolHistorySearchStopped',
  },
  read: {
    wip: 'toolHistoryReadPending',
    done: 'toolHistoryReadDone',
    failed: 'toolHistoryReadFailed',
    stopped: 'toolHistoryReadStopped',
  },
} as const

const HistoryToolRow = ({ step, isLast }: { step: MemoryToolStepBlock; isLast: boolean }) => {
  const t = useTranslate()
  const searching = step.action === 'search'
  const failed = step.status === 'failed'
  const icon = searching ? (
    failed ? (
      <IconSearchWarningOutline16 />
    ) : (
      <IconSearchOutline16 />
    )
  ) : failed ? (
    <IconBrowseWarningOutline16 />
  ) : (
    <IconFileOutline16 />
  )
  const matches = searching && step.status === 'done' ? step.matchCount : undefined
  const label =
    matches === 0 ? 'toolHistorySearchEmpty' : historyToolLabels[step.action][step.status]
  return (
    <ToolRow icon={icon} isLast={isLast}>
      <span role="status" className={clsx(styles.intro, step.status === 'wip' && styles.shimmer)}>
        {t(label)}
      </span>
      {matches ? (
        <span className={styles.chip}>
          <span className={styles.chipText}>
            {t(matches === 1 ? 'toolHistorySearchOne' : 'toolHistorySearchMatches', {
              count: matches,
            })}
          </span>
        </span>
      ) : null}
    </ToolRow>
  )
}

const PageLink = ({ page, failedTip }: { page: PageItem; failedTip?: string }) => (
  <span
    className={clsx(styles.page, page.status === 'failed' ? styles.pageFailed : styles.pageDone)}
  >
    {page.status === 'failed' ? (
      <Tooltip content={failedTip}>
        <span className={styles.pageText}>{page.title}</span>
      </Tooltip>
    ) : (
      <a className={styles.pageText} href={page.url} target="_blank" rel="noreferrer">
        {page.title}
      </a>
    )}
    <span className={styles.pageIcon}>
      <IconRightUpOutline14 />
    </span>
  </span>
)

/** 边想边搜打开的网页：「浏览 N 个页面」+ 最多 5 个页面 */
const OpenRow = ({
  step,
  sources,
  isLast,
}: {
  step: OpenStep
  sources: Source[]
  isLast: boolean
}) => {
  const t = useTranslate()
  const allFailed = step.pages.every((page) => page.status === 'failed')
  const count = step.pages.length
  const intro = t(count === 1 ? 'toolOpenOneIntro' : 'toolOpensIntro', { count })
  const panelEntry = `open-${step.pages[0]?.id}`
  return (
    <ToolRow
      icon={allFailed ? <IconBrowseWarningOutline16 /> : <IconBrowseOutline16 />}
      isLast={isLast}
    >
      {allFailed ? (
        t('toolOpenFail')
      ) : (
        <>
          <span className={styles.intro}>{intro}</span>
          {step.pages.slice(0, 5).map((page) => (
            <PageLink key={page.id} page={page} failedTip={t('toolOpenFailTooltip')} />
          ))}
          {count > 5 ? (
            <span
              className={styles.chip}
              onClick={() =>
                toggleSearchPanel(
                  panelEntry,
                  sources.filter((source) => step.pages.some((page) => page.url === source.url))
                )
              }
            >
              {t('toolOpenViewAll')}
            </span>
          ) : null}
        </>
      )}
    </ToolRow>
  )
}

/** 边想边搜的页内查找：「查找关键词」+ 关键词标签 */
const FindRow = ({ step, isLast }: { step: FindStep; isLast: boolean }) => {
  const t = useTranslate()
  const allFailed = step.patterns.every((item) => item.status === 'failed')
  return (
    <ToolRow
      icon={allFailed ? <IconBrowseWarningOutline16 /> : <IconBrowseOutline16 />}
      isLast={isLast}
    >
      {allFailed ? (
        t('toolFindFail')
      ) : (
        <>
          <span className={styles.intro}>{t('toolFindIntro')}</span>
          {step.patterns.map((item) => (
            <Tooltip
              key={item.id}
              content={item.status === 'failed' ? t('toolFindFailTooltip') : null}
            >
              <span className={clsx(styles.chip, item.status === 'failed' && styles.chipFailed)}>
                {item.status === 'wip' ? null : (
                  <span className={styles.chipIcon}>
                    {item.status === 'failed' ? <IconCloseFill14 /> : <IconCheckedOutline14 />}
                  </span>
                )}
                <span className={styles.chipText}>{item.pattern}</span>
              </span>
            </Tooltip>
          ))}
        </>
      )}
    </ToolRow>
  )
}

const readLinkLabels = {
  wip: 'readingLink',
  done: 'toolReadLinkDone',
  failed: 'toolOpenFail',
  stopped: 'toolReadLinkStopped',
} as const

/** 独立抓取的网页标题和最终状态保留在时间线上。 */
const ReadLinkRow = ({ step, isLast }: { step: ReadLinkStep; isLast: boolean }) => {
  const t = useTranslate()
  const label = t(readLinkLabels[step.status])
  return (
    <ToolRow
      icon={step.status === 'failed' ? <IconBrowseWarningOutline16 /> : <IconLinkOutline16 />}
      isLast={isLast}
    >
      <span role="status" className={clsx(styles.intro, step.status === 'wip' && styles.shimmer)}>
        {label}
      </span>
      {step.links.map((link) => (
        <PageLink key={link.id} page={link} failedTip={label} />
      ))}
    </ToolRow>
  )
}

const locationErrorKey = (code?: string) => {
  switch (code) {
    case 'permission_denied':
      return 'toolLocationPermissionDenied'
    case 'precise_location_required':
      return 'toolLocationPreciseRequired'
    case 'location_disabled':
      return 'toolLocationServiceDisabled'
    case 'timeout':
      return 'toolLocationTimeout'
    default:
      return 'toolLocationUnavailable'
  }
}

/** 真实位置工具行：对齐搜索/网页步骤时间线风格 */
const LocationRow = ({
  step,
  message,
  streaming,
  isLast,
}: {
  step: LocationStep
  message: AssistantMessage
  streaming: boolean
  isLast: boolean
}) => {
  const t = useTranslate()
  const wip = step.status === 'wip'
  const failed = step.status === 'failed'
  const interrupted = failed && !streaming && message.status === 'stopped'

  if (wip) {
    return (
      <ToolRow icon={<IconLocationOutline16 />} isLast={isLast}>
        <span className={clsx(styles.intro, styles.shimmer)}>{t('toolLocationPending')}</span>
      </ToolRow>
    )
  }
  if (interrupted) {
    return (
      <ToolRow icon={<IconLocationOutline16 />} isLast={isLast}>
        <span className={styles.intro}>{t('toolLocationStopped')}</span>
      </ToolRow>
    )
  }
  if (failed) {
    return (
      <ToolRow icon={<IconLocationWarningOutline16 />} isLast={isLast}>
        <span className={styles.intro}>
          {t('toolLocationFail')} · {t(locationErrorKey(step.errorCode))}
        </span>
      </ToolRow>
    )
  }
  return (
    <ToolRow icon={<IconLocationOutline16 />} isLast={isLast}>
      <span className={styles.intro}>{t('toolLocationDone')}</span>
      {step.summary ? (
        <span className={styles.chip}>
          <span className={styles.chipText}>{step.summary}</span>
        </span>
      ) : null}
    </ToolRow>
  )
}

const TimeRow = ({
  step,
  stopped,
  isLast,
}: {
  step: TimeStep
  stopped: boolean
  isLast: boolean
}) => {
  const t = useTranslate()
  const pending = step.status === 'wip'
  const done = step.status === 'done'
  const title = pending
    ? 'toolCurrentTimePending'
    : done
      ? 'toolCurrentTimeDone'
      : stopped
        ? 'toolCurrentTimeStopped'
        : 'toolCurrentTimeFailed'

  return (
    <ToolRow icon={<IconClockOutline16 />} isLast={isLast}>
      <span className={clsx(styles.intro, pending && styles.shimmer)}>{t(title)}</span>
      {done && step.summary ? (
        <span className={styles.chip}>
          <span className={styles.chipText}>{step.summary}</span>
        </span>
      ) : null}
    </ToolRow>
  )
}

const balanceErrorKey = (code?: string) => {
  switch (code) {
    case 'missing_api_key':
      return 'toolBalanceMissingKey'
    case 'unauthorized':
      return 'toolBalanceUnauthorized'
    case 'insufficient_balance':
      return 'toolBalanceInsufficient'
    case 'rate_limited':
      return 'toolBalanceRateLimited'
    case 'network':
      return 'toolBalanceNetwork'
    default:
      return 'toolBalanceUnavailable'
  }
}

/** 账户余额工具行：与定位工具共用时间线样式，金额以芯片展示 */
const BalanceRow = ({
  step,
  message,
  streaming,
  isLast,
}: {
  step: BalanceStep
  message: AssistantMessage
  streaming: boolean
  isLast: boolean
}) => {
  const t = useTranslate()
  const wip = step.status === 'wip'
  const failed = step.status === 'failed'
  const interrupted = failed && !streaming && message.status === 'stopped'

  if (wip) {
    return (
      <ToolRow icon={<IconWalletOutline16 />} isLast={isLast}>
        <span className={clsx(styles.intro, styles.shimmer)}>{t('toolBalancePending')}</span>
      </ToolRow>
    )
  }
  if (interrupted) {
    return (
      <ToolRow icon={<IconWalletOutline16 />} isLast={isLast}>
        <span className={styles.intro}>{t('toolBalanceStopped')}</span>
      </ToolRow>
    )
  }
  if (failed) {
    return (
      <ToolRow icon={<IconWarningOutline16 />} isLast={isLast}>
        <span className={styles.intro}>
          {t('toolBalanceFail')} · {t(balanceErrorKey(step.errorCode))}
        </span>
      </ToolRow>
    )
  }
  return (
    <ToolRow icon={<IconWalletOutline16 />} isLast={isLast}>
      <span className={styles.intro}>{t('toolBalanceDone')}</span>
      {step.summary ? (
        <span className={styles.chip}>
          <span className={styles.chipText}>
            {step.available === false
              ? `${step.summary} · ${t('toolBalanceInsufficient')}`
              : step.summary}
          </span>
        </span>
      ) : null}
    </ToolRow>
  )
}

/** 功能文档工具行：每个命中项一个可点击设置入口，模型正文里也会给出同样的链接 */
const GuideRow = ({
  step,
  message,
  streaming,
  isLast,
}: {
  step: GuideStep
  message: AssistantMessage
  streaming: boolean
  isLast: boolean
}) => {
  const t = useTranslate()
  const wip = step.status === 'wip'
  const failed = step.status === 'failed'
  const interrupted = failed && !streaming && message.status === 'stopped'

  if (wip) {
    return (
      <ToolRow icon={<IconDocumentOutline16 />} isLast={isLast}>
        <span className={clsx(styles.intro, styles.shimmer)}>{t('toolGuidePending')}</span>
      </ToolRow>
    )
  }
  if (interrupted) {
    return (
      <ToolRow icon={<IconDocumentOutline16 />} isLast={isLast}>
        <span className={styles.intro}>{t('toolGuideStopped')}</span>
      </ToolRow>
    )
  }
  if (failed) {
    return (
      <ToolRow icon={<IconWarningOutline16 />} isLast={isLast}>
        <span className={styles.intro}>
          {t('toolGuideFail')}
          {step.errorCode === 'missing_topic' ? ` · ${t('toolGuideMissingTopic')}` : ''}
        </span>
      </ToolRow>
    )
  }
  if (!step.overview && step.items.length === 0) {
    return (
      <ToolRow icon={<IconDocumentOutline16 />} isLast={isLast}>
        <span className={styles.intro}>{t('toolGuideEmpty')}</span>
      </ToolRow>
    )
  }
  return (
    <ToolRow icon={<IconDocumentOutline16 />} isLast={isLast}>
      <span className={styles.intro}>
        {t(step.overview ? 'toolGuideOverview' : 'toolGuideDone')}
      </span>
      {step.overview?.categories.map((category) => (
        <span key={category} className={styles.chip}>
          <span className={styles.chipText}>{category}</span>
        </span>
      ))}
      {step.items.map((item, index) => {
        const page = item.settingsUrl ? readSettingsPageFromUrl(item.settingsUrl) : null
        return page ? (
          <button
            key={`${item.id}-${index}`}
            type="button"
            className={clsx(styles.chip, styles.guideChip)}
            onClick={(event) => {
              event.stopPropagation()
              openSettingsPage(page)
            }}
            title={item.summary}
          >
            <span className={styles.chipText}>
              {item.title} · {t('guideOpenSettings')}
            </span>
          </button>
        ) : (
          <span key={`${item.id}-${index}`} className={styles.chip} title={item.summary}>
            <span className={styles.chipText}>{item.title}</span>
          </span>
        )
      })}
    </ToolRow>
  )
}

const imageErrorKey = (code?: string) => {
  switch (code) {
    case 'missing_blockout':
      return 'toolImageMissingBlockout'
    case 'empty_canvas':
      return 'toolImageEmptyCanvas'
    case 'too_many_instructions':
      return 'toolImageTooComplex'
    case 'unknown_instruction':
    case 'unknown_palette_index':
    case 'invalid_stage':
    case 'invalid_color':
    case 'invalid_palette':
    case 'invalid_argument':
    case 'invalid_point':
    case 'missing_argument':
    case 'missing_color':
    case 'missing_ops':
    case 'missing_point':
    case 'missing_palette':
    case 'palette_too_large':
      return 'toolImageInvalid'
    default:
      return 'toolImageFail'
  }
}

/**
 * 本地绘制的像素画：草图留在时间线里展示两轮过程，成品改到回复正文展示，时间线只留一条状态。
 */
const ImageRow = ({
  step,
  message,
  streaming,
  isLast,
}: {
  step: ImageStep
  message: AssistantMessage
  streaming: boolean
  isLast: boolean
}) => {
  const t = useTranslate()
  const wip = step.status === 'wip'
  const failed = step.status === 'failed'
  const interrupted = failed && !streaming && message.status === 'stopped'
  const title = step.title?.trim() || t('toolImageAlt')

  if (wip) {
    return (
      <ToolRow icon={<IconImageOutline16 />} isLast={isLast}>
        <span className={clsx(styles.intro, styles.shimmer)}>
          {t(step.stage === 'blockout' ? 'toolImageBlockoutPending' : 'toolImagePending')}
        </span>
      </ToolRow>
    )
  }
  if (interrupted) {
    return (
      <ToolRow icon={<IconImageOutline16 />} isLast={isLast}>
        <span className={styles.intro}>{t('toolImageStopped')}</span>
      </ToolRow>
    )
  }
  if (failed || !step.dataUrl) {
    return (
      <ToolRow icon={<IconWarningOutline16 />} isLast={isLast}>
        <span className={styles.intro}>
          {t('toolImageFail')} · {t(imageErrorKey(step.errorCode))}
        </span>
      </ToolRow>
    )
  }
  if (step.stage === 'refine') {
    return (
      <ToolRow icon={<IconImageOutline16 />} isLast={isLast}>
        <span className={styles.intro}>{t('toolImageDone')}</span>
        <span className={styles.chip}>
          <span className={styles.chipText}>{title}</span>
        </span>
      </ToolRow>
    )
  }
  return (
    <ToolRow icon={<IconImageOutline16 />} isLast={isLast}>
      <GeneratedImageCard dataUrl={step.dataUrl} title={title} />
    </ToolRow>
  )
}
