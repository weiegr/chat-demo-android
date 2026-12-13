import clsx from 'clsx'
import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { getImeMotionState, hasNativeImeMotion, subscribeImeMotion } from '../../app/imeMotion.js'
import { isLowPerfTier } from '../../app/perfTier.js'
import { useIsMobile } from '../../app/viewport.js'
import { IconChevronDownOutline14 } from '../base/icons.js'
import {
  buildMessageVersions,
  getVisibleMessages,
  type MessageVersions,
} from '../../services/chat/branches.js'
import { selectMessageVersion, useChatStore } from '../../services/chat/store.js'
import type {
  AssistantMessage as AssistantMessageType,
  Message,
  Session,
} from '../../services/chat/types.js'
import { closeSearchPanel } from '../search/searchPanelState.js'
import { readElementTranslateY, subscribeAttachMotion } from '../chatInput/attachMotion.js'
import { useMobileSider } from '../sider/mobileSiderState.js'
import type { SelectMessageVersion } from './BranchSwitcher.js'
import { AssistantMessage } from './AssistantMessage.js'
import { clearMessageReveal, useMessageReveal } from './messageRevealState.js'
import {
  ScrollToBottomContext,
  ThinkStuckContext,
  ThinkTransitionContext,
  type BeginThinkTransition,
} from './scrollContext.js'
import { cancelUserEdit, useUserEdit } from './userEditState.js'
import { UserMessage } from './UserMessage.js'

/** 计算消息内容底边到滚动视口底边的真实空白（内容不足一屏时按真实内容高度裁剪，避免误判为 0） */
const computeScrollGapBelow = (scroll: HTMLElement, content: HTMLElement): number => {
  const natural = content.offsetHeight
  const contentHeight =
    scroll.scrollHeight > scroll.clientHeight + 1
      ? Math.max(scroll.scrollHeight, natural)
      : Math.min(scroll.scrollHeight, natural)
  return Math.max(0, scroll.clientHeight - (contentHeight - scroll.scrollTop))
}

/**
 * 会话共用可重试的附件上传失败入口，覆盖当前提问与历史消息中的附件。
 * 点击后按失败的回答重新补传附件并请求。
 */
const getUploadRetryId = (messages: Message[], streaming: boolean) => {
  const last = messages.at(-1)
  return !streaming &&
    last?.role === 'assistant' &&
    last.status === 'error' &&
    last.error?.kind === 'upload' &&
    last.error.retryable
    ? last.id
    : null
}
import styles from './MessageList.module.css'

/** 距底部小于该值时视为在底部，流式内容增长时跟随 */
const STICKY_THRESHOLD = 40
const IME_SETTLE_DURATION_MS = 180
const EMPTY_VERSIONS: MessageVersions = { ids: [], index: -1 }
const INITIAL_WINDOW_SIZE = 24
const WINDOW_ACTIVATION_THRESHOLD = 32
const LOAD_MORE_BATCH = 20
const LOAD_MORE_THRESHOLD_PX = 600
const COLLAPSE_WINDOW_THRESHOLD = 64

const computeInitialStart = (messages: Message[], sessionId: string) => {
  if (messages.length <= WINDOW_ACTIVATION_THRESHOLD) {
    return 0
  }
  const revealTarget = useMessageReveal.getState().target
  if (revealTarget?.sessionId === sessionId) {
    const targetIndex = messages.findIndex((item) => item.id === revealTarget.messageId)
    if (targetIndex >= 0) {
      return Math.max(0, Math.min(messages.length - INITIAL_WINDOW_SIZE, targetIndex - 4))
    }
  }
  return Math.max(0, messages.length - INITIAL_WINDOW_SIZE)
}

/**
 * 最后一条回复单独订阅草稿槽：流式增量只重渲染这一条，
 * 历史消息既不重渲染，也不必各自挂一份订阅。
 */
const LiveAssistantMessage = ({
  sessionId,
  message,
  isLast,
  streaming,
  readOnly,
  versions,
  onSelectVersion,
}: {
  sessionId: string
  message: AssistantMessageType
  isLast: boolean
  streaming: boolean
  readOnly: boolean
  versions: MessageVersions
  onSelectVersion: SelectMessageVersion
}) => {
  const draft = useChatStore((state) =>
    Object.hasOwn(state.draftReplies, sessionId) ? state.draftReplies[sessionId] : undefined
  )
  return (
    <AssistantMessage
      sessionId={sessionId}
      message={draft?.id === message.id ? draft : message}
      isLast={isLast}
      streaming={streaming}
      readOnly={readOnly}
      versions={versions}
      onSelectVersion={onSelectVersion}
    />
  )
}

export const MessageList = memo(function MessageList({
  session,
  streaming,
  footer,
  readOnly = false,
  scrollToTopRef,
}: {
  session: Session
  streaming: boolean
  footer?: React.ReactNode
  readOnly?: boolean
  scrollToTopRef?: React.Ref<() => void>
}) {
  const isMobile = useIsMobile()
  const containerRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const topFrostRef = useRef<HTMLDivElement>(null)
  const footerSlotRef = useRef<HTMLDivElement>(null)
  const scrollButtonRef = useRef<HTMLButtonElement>(null)
  const stickyRef = useRef(true)
  const scrollTopRef = useRef(0)
  const lastReportedScrollTopRef = useRef(0)
  const thinkTransitionCountRef = useRef(0)
  const stuckThinkIdsRef = useRef(new Set<string>())
  const imeTransitioningRef = useRef(false)
  const attachTransitioningRef = useRef(false)
  const imeCachedGapBelowRef = useRef<number | null>(null)
  const imeButtonShiftRef = useRef(0)
  const attachButtonOffsetRef = useRef(0)
  const syncScrollButtonTransform = useCallback(() => {
    const btn = scrollButtonRef.current
    if (!btn) {
      return
    }
    const y = attachButtonOffsetRef.current - imeButtonShiftRef.current
    if (Math.abs(y) > 0.05) {
      btn.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`
    } else {
      btn.style.removeProperty('transform')
    }
  }, [])
  const showScrollButtonRef = useRef(false)
  const [showScrollButton, setShowScrollButton] = useState(false)
  const updateShowScrollButton = useCallback((next: boolean) => {
    if (showScrollButtonRef.current !== next) {
      showScrollButtonRef.current = next
      setShowScrollButton(next)
    }
  }, [])
  const restoreScrollRef = useRef<{ messageId: string; top: number } | null>(null)
  const streamingRef = useRef(streaming)
  streamingRef.current = streaming
  const sessionIdRef = useRef(session.id)
  sessionIdRef.current = session.id
  const messages = useMemo(() => getVisibleMessages(session), [session])
  const [previousVersions, setPreviousVersions] = useState(() =>
    buildMessageVersions(session, new Map())
  )
  const versions = useMemo(
    () => buildMessageVersions(session, previousVersions),
    [session, previousVersions]
  )
  if (versions !== previousVersions) {
    setPreviousVersions(versions)
  }
  const [windowState, setWindowState] = useState(() => ({
    sessionId: session.id,
    startIndex: computeInitialStart(messages, session.id),
  }))
  const derivedStart =
    windowState.sessionId === session.id
      ? windowState.startIndex
      : computeInitialStart(messages, session.id)
  if (windowState.sessionId !== session.id) {
    setWindowState({ sessionId: session.id, startIndex: derivedStart })
  }
  const startIndex =
    messages.length <= WINDOW_ACTIVATION_THRESHOLD
      ? 0
      : Math.max(0, Math.min(derivedStart, messages.length - 1))
  const startIndexRef = useRef(startIndex)
  startIndexRef.current = startIndex
  const totalMessagesRef = useRef(messages.length)
  totalMessagesRef.current = messages.length
  const prependAnchorRef = useRef<{ prevScrollHeight: number; prevScrollTop: number } | null>(null)
  const loadingOlderRef = useRef(false)
  const scrollToTopPendingRef = useRef(false)
  const scrollToBottomRafRef = useRef<number | null>(null)
  const lastMessageId = messages.at(-1)?.id

  const syncTopFrostScrolled = useCallback((el: HTMLElement | null) => {
    const frost = topFrostRef.current
    if (!frost || !el) {
      return
    }
    const next = el.scrollTop > 2 ? 'true' : 'false'
    if (frost.dataset.scrolled !== next) {
      frost.dataset.scrolled = next
    }
  }, [])

  const reportThinkStuck = useCallback((id: string, stuck: boolean) => {
    const set = stuckThinkIdsRef.current
    if (stuck) {
      set.add(id)
    } else {
      set.delete(id)
    }
    const frost = topFrostRef.current
    if (frost) {
      const next = set.size > 0 ? 'true' : 'false'
      if (frost.dataset.thinkStuck !== next) {
        frost.dataset.thinkStuck = next
      }
    }
  }, [])

  const syncImeContentRef = useRef<((forceFollow?: boolean) => void) | null>(null)

  const beginThinkTransition = useCallback<BeginThinkTransition>(
    ({ detachBottom = false } = {}) => {
      thinkTransitionCountRef.current += 1
      if (detachBottom) {
        stickyRef.current = false
        if (scrollToBottomRafRef.current !== null) {
          cancelAnimationFrame(scrollToBottomRafRef.current)
          scrollToBottomRafRef.current = null
        }
      }
      const syncScroll = () => {
        const el = scrollRef.current
        if (!el) {
          return
        }
        const top = el.scrollTop
        scrollTopRef.current = top
        lastReportedScrollTopRef.current = top
        syncTopFrostScrolled(el)
        const nearBottom = el.scrollHeight - top - el.clientHeight < STICKY_THRESHOLD
        updateShowScrollButton(!stickyRef.current && !nearBottom)
      }
      let ended = false
      return {
        syncScroll,
        end: () => {
          if (ended) {
            return
          }
          ended = true
          thinkTransitionCountRef.current = Math.max(0, thinkTransitionCountRef.current - 1)
          if (thinkTransitionCountRef.current === 0) {
            syncScroll()
          }
        },
      }
    },
    [syncTopFrostScrolled, updateShowScrollButton]
  )

  const followScrollBottom = useCallback(
    (el: HTMLElement) => {
      const bottom = el.scrollHeight - el.clientHeight
      if (Math.abs(el.scrollTop - bottom) >= 1) {
        el.scrollTop = bottom
      }
      scrollTopRef.current = el.scrollTop
      lastReportedScrollTopRef.current = el.scrollTop
      syncTopFrostScrolled(el)
      updateShowScrollButton(false)
    },
    [syncTopFrostScrolled, updateShowScrollButton]
  )

  const scrollToBottom = useCallback(() => {
    if (
      editingUserMessageRef.current ||
      attachTransitioningRef.current ||
      thinkTransitionCountRef.current > 0
    ) {
      return
    }
    if (imeTransitioningRef.current) {
      syncImeContentRef.current?.(false)
      return
    }
    const el = scrollRef.current
    if (el && stickyRef.current) {
      followScrollBottom(el)
    }
  }, [followScrollBottom])

  const editingUserMessage = useUserEdit(
    (state) => !readOnly && state.active?.sessionId === session.id
  )
  const editingUserMessageRef = useRef(editingUserMessage)
  editingUserMessageRef.current = editingUserMessage

  const collapseWindowIfExpanded = useCallback(() => {
    const total = totalMessagesRef.current
    if (
      !editingUserMessageRef.current &&
      total > WINDOW_ACTIVATION_THRESHOLD &&
      total - startIndexRef.current > COLLAPSE_WINDOW_THRESHOLD
    ) {
      prependAnchorRef.current = null
      loadingOlderRef.current = false
      setWindowState({
        sessionId: sessionIdRef.current,
        startIndex: Math.max(0, total - INITIAL_WINDOW_SIZE),
      })
    }
  }, [])

  const scheduleScrollToBottom = useCallback(() => {
    if (
      editingUserMessageRef.current ||
      attachTransitioningRef.current ||
      thinkTransitionCountRef.current > 0 ||
      scrollToBottomRafRef.current !== null
    ) {
      return
    }
    scrollToBottomRafRef.current = requestAnimationFrame(() => {
      scrollToBottomRafRef.current = null
      if (
        !editingUserMessageRef.current &&
        !attachTransitioningRef.current &&
        thinkTransitionCountRef.current === 0
      ) {
        scrollToBottom()
      }
    })
  }, [scrollToBottom])

  useEffect(
    () => () => {
      if (scrollToBottomRafRef.current !== null) {
        cancelAnimationFrame(scrollToBottomRafRef.current)
        scrollToBottomRafRef.current = null
      }
    },
    []
  )

  const jumpToBottom = useCallback(() => {
    stickyRef.current = true
    collapseWindowIfExpanded()
    if (imeTransitioningRef.current) {
      syncImeContentRef.current?.(true)
      return
    }
    scrollToBottom()
  }, [collapseWindowIfExpanded, scrollToBottom])

  useImperativeHandle(
    scrollToTopRef,
    () => () => {
      const el = scrollRef.current
      if (!el) {
        return
      }
      if (startIndexRef.current > 0) {
        stickyRef.current = false
        scrollToTopPendingRef.current = true
        prependAnchorRef.current = null
        loadingOlderRef.current = false
        setWindowState({ sessionId: session.id, startIndex: 0 })
        return
      }
      if (el.scrollTop <= 0) {
        return
      }
      stickyRef.current = false
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      el.scrollTo({ top: 0, behavior: reduceMotion ? 'instant' : 'smooth' })
    },
    [session.id]
  )

  // 内容、键盘和输入框高度变化时，继续遵循当前跟随状态；编辑态不因输入框增高强行重排滚底。
  useLayoutEffect(() => {
    const content = contentRef.current
    const scroll = scrollRef.current
    if (!content || !scroll) {
      return
    }
    const observer = new ResizeObserver(scheduleScrollToBottom)
    observer.observe(content)
    observer.observe(scroll)
    return () => {
      observer.disconnect()
    }
  }, [isMobile, scheduleScrollToBottom])

  // 切换会话时重置窗口滚动状态
  useLayoutEffect(() => {
    prependAnchorRef.current = null
    loadingOlderRef.current = false
    scrollToTopPendingRef.current = false
  }, [session.id])

  // 搜索直达：目标消息在窗口之前时提前展开对应窗口区间
  const revealTarget = useMessageReveal((state) =>
    state.target?.sessionId === session.id ? state.target : null
  )
  useLayoutEffect(() => {
    if (!revealTarget) {
      return
    }
    const targetIndex = messages.findIndex((item) => item.id === revealTarget.messageId)
    if (targetIndex >= 0 && targetIndex < startIndexRef.current) {
      stickyRef.current = false
      prependAnchorRef.current = null
      scrollToTopPendingRef.current = false
      setWindowState({
        sessionId: session.id,
        startIndex: Math.max(0, targetIndex - 4),
      })
    }
    clearMessageReveal(revealTarget.nonce)
  }, [revealTarget, messages, session.id])

  // 向上加载历史或滚顶展开全部消息后，同步补偿 scrollTop 防止视口跳动
  useLayoutEffect(() => {
    const scroll = scrollRef.current
    if (scrollToTopPendingRef.current && startIndex === 0) {
      scrollToTopPendingRef.current = false
      prependAnchorRef.current = null
      loadingOlderRef.current = false
      if (scroll) {
        scroll.scrollTo({ top: 0, behavior: 'instant' })
        scrollTopRef.current = 0
        syncTopFrostScrolled(scroll)
      }
      return
    }
    const anchor = prependAnchorRef.current
    if (!anchor || !scroll) {
      return
    }
    prependAnchorRef.current = null
    const delta = scroll.scrollHeight - anchor.prevScrollHeight
    if (delta > 0) {
      scroll.scrollTop = anchor.prevScrollTop + delta
      scrollTopRef.current = scroll.scrollTop
      syncTopFrostScrolled(scroll)
    }
    const raf = requestAnimationFrame(() => {
      loadingOlderRef.current = false
    })
    return () => {
      cancelAnimationFrame(raf)
      loadingOlderRef.current = false
    }
  }, [session.id, startIndex, syncTopFrostScrolled])

  // 切换版本后将选择器留在原位置，避免回答长短变化导致操作区跳出视口。
  useLayoutEffect(() => {
    const anchor = restoreScrollRef.current
    const scroll = scrollRef.current
    if (anchor && scroll) {
      const switcher = scroll.querySelector<HTMLElement>(
        `[data-message-version="${CSS.escape(anchor.messageId)}"]`
      )
      if (switcher) {
        scroll.scrollTop += switcher.getBoundingClientRect().top - anchor.top
        scrollTopRef.current = scroll.scrollTop
      }
      restoreScrollRef.current = null
      return
    }
    if (useMessageReveal.getState().target?.sessionId === session.id) {
      return
    }
    jumpToBottom()
  }, [session.id, lastMessageId, jumpToBottom])

  useEffect(closeSearchPanel, [session.id, lastMessageId])
  useEffect(() => {
    stuckThinkIdsRef.current.clear()
    if (topFrostRef.current) {
      topFrostRef.current.dataset.thinkStuck = 'false'
    }
    if (!readOnly) {
      cancelUserEdit()
    }
  }, [session.id, lastMessageId, readOnly])

  // 移动端进入编辑态时：
  // 1) 立即清理滚动容器与内容列残留的 transform/will-change，防止成为 position: fixed .editMask 的包含块导致全屏遮罩缩进两侧闪烁；
  // 2) 早于 ChatInput useEffect 拉起软键盘前提前预热 footerSlot 合成层消除首帧冷上传尖峰。
  useLayoutEffect(() => {
    if (!isMobile) {
      return
    }
    if (editingUserMessage) {
      const content = contentRef.current
      if (content) {
        content.style.removeProperty('transition')
        content.style.removeProperty('transform')
        content.style.removeProperty('will-change')
      }
      const scroll = scrollRef.current
      if (scroll) {
        scroll.style.removeProperty('transform')
        scroll.style.removeProperty('will-change')
      }
    }
    if (!hasNativeImeMotion()) {
      return
    }
    const footerSlot = footerSlotRef.current
    if (!footerSlot) {
      return
    }
    if (editingUserMessage) {
      footerSlot.style.willChange = 'transform'
    } else if (!imeTransitioningRef.current && !footerSlot.style.transform) {
      footerSlot.style.removeProperty('will-change')
    }
  }, [editingUserMessage, isMobile])

  useEffect(() => {
    if (!editingUserMessage) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
        cancelUserEdit()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [editingUserMessage])

  const selectVersion = useCallback(
    (messageId: string, anchorTop: number) => {
      if (readOnly || streamingRef.current) {
        return
      }
      restoreScrollRef.current = { messageId, top: anchorTop }
      stickyRef.current = false
      closeSearchPanel()
      cancelUserEdit()
      selectMessageVersion(session.id, messageId)
    },
    [session.id, readOnly]
  )

  // 跨移动端断点时切换滚动层，并保持输入框及当前阅读位置。
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    if (stickyRef.current) {
      scrollToBottom()
    } else {
      el.scrollTop = scrollTopRef.current
    }
    syncTopFrostScrolled(el)
    let scrollCheckRaf: number | null = null
    lastReportedScrollTopRef.current = el.scrollTop
    const runScrollFrame = () => {
      scrollCheckRaf = null
      const top = el.scrollTop
      const nearBottom = el.scrollHeight - top - el.clientHeight < STICKY_THRESHOLD
      // 仅在用户向上滚动时停止跟随底部，布局或内容增高时保持跟随状态；思考链过渡期间不自动翻回跟底。
      if (thinkTransitionCountRef.current === 0) {
        if (nearBottom && top >= scrollTopRef.current) {
          stickyRef.current = true
        } else if (!nearBottom && top < scrollTopRef.current) {
          stickyRef.current = false
        }
      }
      scrollTopRef.current = top
      lastReportedScrollTopRef.current = top
      syncTopFrostScrolled(el)
      updateShowScrollButton(!stickyRef.current && !nearBottom)
      if (
        top <= LOAD_MORE_THRESHOLD_PX &&
        startIndexRef.current > 0 &&
        !loadingOlderRef.current &&
        !imeTransitioningRef.current &&
        !attachTransitioningRef.current &&
        thinkTransitionCountRef.current === 0 &&
        !scrollToTopPendingRef.current
      ) {
        prependAnchorRef.current = { prevScrollHeight: el.scrollHeight, prevScrollTop: top }
        loadingOlderRef.current = true
        const currentSessionId = sessionIdRef.current
        setWindowState((previous) => {
          const currentStart =
            previous.sessionId === currentSessionId ? previous.startIndex : startIndexRef.current
          return {
            sessionId: currentSessionId,
            startIndex: Math.max(0, currentStart - LOAD_MORE_BATCH),
          }
        })
      }
    }
    const onScroll = () => {
      const top = el.scrollTop
      if (thinkTransitionCountRef.current === 0 && top < lastReportedScrollTopRef.current) {
        stickyRef.current = false
      }
      lastReportedScrollTopRef.current = top
      if (scrollCheckRaf === null) {
        scrollCheckRaf = requestAnimationFrame(runScrollFrame)
      }
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      if (scrollCheckRaf !== null) {
        cancelAnimationFrame(scrollCheckRaf)
      }
    }
  }, [isMobile, scrollToBottom, syncTopFrostScrolled, updateShowScrollButton])

  // Android 原生键盘动效：动画期间以纯 GPU transform 同步托起输入区与底部消息，静止后无缝移交真实底距以保留原生滚动
  // readOnly 仅用于 Live 通话记录，外部 LiveCallView 已通过 --live-ime-inset 避让键盘，避免双倍扣减
  useLayoutEffect(() => {
    const container = containerRef.current
    const scroll = scrollRef.current
    const content = contentRef.current
    if (!isMobile || readOnly || !hasNativeImeMotion() || !container || !scroll || !content) {
      return
    }

    const reducedMotion = () =>
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let mode: 'idle' | 'opening' | 'closing' = 'idle'
    let activeShift = 0
    let openSticky = true
    let closeSticky = true
    let closeStartShift = 0
    let closeDeltaScroll = 0
    let currentContentLift = 0
    let cachedGapBelow: number | null = null
    let scrollLayerBudgetOk = false
    let settleFrame: number | null = null

    const getPaddingBottom = () => Number.parseFloat(container.style.paddingBottom) || 0

    const resetContainerScroll = () => {
      // 兼容不支持 overflow: clip 的旧 WebView：阻止焦点自动滚偏外层容器
      if (container.scrollTop !== 0) {
        container.scrollTop = 0
      }
    }

    const getGapBelow = () => computeScrollGapBelow(scroll, content)

    /** 移除落定底距并同步 scrollTopRef，避免浏览器回收 scrollTop 后的异步 scroll 事件误杀跟底态 */
    const clearPaddingBottom = () => {
      if (getPaddingBottom() <= 0.5) {
        return 0
      }
      const prevScrollTop = scroll.scrollTop
      container.style.removeProperty('padding-bottom')
      const nextScrollTop = scroll.scrollTop
      scrollTopRef.current = nextScrollTop
      syncTopFrostScrolled(scroll)
      return Math.max(0, prevScrollTop - nextScrollTop)
    }

    const cancelSettle = () => {
      if (settleFrame !== null) {
        cancelAnimationFrame(settleFrame)
        settleFrame = null
      }
    }

    const refreshScrollLayerBudget = () => {
      scrollLayerBudgetOk =
        !isLowPerfTier() && scroll.scrollHeight <= Math.max(scroll.clientHeight * 2.5, 1800)
    }

    const setContentLift = (lift: number) => {
      // 编辑态下禁止给 scroll 施加 transform/will-change，避免把内部 position: fixed 的 .editMask 截断进滚动区
      const safeLift = !editingUserMessageRef.current && lift > 0.05 ? lift : 0
      currentContentLift = safeLift
      if (safeLift > 0) {
        if (scrollLayerBudgetOk) {
          scroll.style.willChange = 'transform'
        } else {
          scroll.style.removeProperty('will-change')
        }
        scroll.style.transform = `translate3d(0, ${(-safeLift).toFixed(2)}px, 0)`
      } else {
        scroll.style.removeProperty('transform')
        if (mode === 'idle' || editingUserMessageRef.current) {
          scroll.style.removeProperty('will-change')
        }
      }
    }

    const clearTransforms = () => {
      cancelSettle()
      currentContentLift = 0
      cachedGapBelow = null
      const footerSlot = footerSlotRef.current
      if (footerSlot) {
        footerSlot.style.removeProperty('transform')
        footerSlot.style.removeProperty('will-change')
      }
      scroll.style.removeProperty('transform')
      scroll.style.removeProperty('will-change')
      imeButtonShiftRef.current = 0
      syncScrollButtonTransform()
    }

    /** 键盘动画期间按缓存的底距计算 GPU 抬升量，仅在打开起点或流式内容增长时刷新布局读取 */
    const syncStickyContentForShift = (shift: number, refreshMetrics = false) => {
      if (refreshMetrics || cachedGapBelow === null) {
        followScrollBottom(scroll)
        cachedGapBelow = getGapBelow()
        imeCachedGapBelowRef.current = cachedGapBelow
      }
      const lift = shift > 0.05 ? Math.max(0, shift - cachedGapBelow) : 0
      setContentLift(lift)
    }

    const followsDuringIme = () =>
      (mode === 'opening' ? openSticky : mode === 'closing' && closeSticky) &&
      stickyRef.current &&
      !editingUserMessageRef.current

    const applyImeTransforms = (shift: number) => {
      activeShift = shift
      if (followsDuringIme()) {
        syncStickyContentForShift(shift, false)
      } else {
        const lift =
          mode === 'closing' && closeDeltaScroll > 0.5 && closeStartShift > 0.5
            ? closeDeltaScroll * Math.min(1, shift / closeStartShift)
            : 0
        setContentLift(lift)
      }
      const transform = shift > 0.05 ? `translate3d(0, ${(-shift).toFixed(2)}px, 0)` : ''
      const footerSlot = footerSlotRef.current
      if (footerSlot) {
        footerSlot.style.transform = transform
      }
      imeButtonShiftRef.current = shift > 0.05 ? shift : 0
      syncScrollButtonTransform()
    }

    const beginOpening = () => {
      cancelSettle()
      // 若此前已有落定底距（如键盘高度二次调整或乱序 progress），先清掉再切 GPU transform，杜绝双倍顶起
      clearPaddingBottom()
      resetContainerScroll()
      imeTransitioningRef.current = true
      mode = 'opening'
      refreshScrollLayerBudget()
      // 编辑态下保留正在编辑的气泡在原位，不对滚动层施加跟随抬升。
      openSticky = !editingUserMessageRef.current && stickyRef.current
      if (openSticky) {
        followScrollBottom(scroll)
        cachedGapBelow = getGapBelow()
      } else {
        cachedGapBelow = null
      }
      imeCachedGapBelowRef.current = cachedGapBelow
      if (footerSlotRef.current) {
        footerSlotRef.current.style.willChange = 'transform'
      }
    }

    const beginClosing = (fallbackShift: number) => {
      cancelSettle()
      resetContainerScroll()
      imeTransitioningRef.current = true
      cachedGapBelow = null
      imeCachedGapBelowRef.current = null
      refreshScrollLayerBudget()
      closeSticky = !editingUserMessageRef.current && stickyRef.current
      const settledPx = getPaddingBottom()
      if (settledPx > 0.5) {
        closeDeltaScroll = clearPaddingBottom()
        closeStartShift = settledPx
        mode = 'closing'
        if (footerSlotRef.current) {
          footerSlotRef.current.style.willChange = 'transform'
        }
        applyImeTransforms(settledPx)
      } else {
        // 中途打断弹出转收起：尚未移交 padding-bottom，沿用当前内容已抬升的位移平滑降回 0，避免消息区冻在半空再闪现
        mode = 'closing'
        closeStartShift = Math.max(fallbackShift, 1)
        closeDeltaScroll = currentContentLift
        if (footerSlotRef.current) {
          footerSlotRef.current.style.willChange = 'transform'
        }
      }
    }

    const commitImeLayout = (shift: number) => {
      const keepSticky =
        mode === 'idle' ? stickyRef.current && !editingUserMessageRef.current : followsDuringIme()
      activeShift = shift
      resetContainerScroll()
      imeTransitioningRef.current = false
      mode = 'idle'
      closeStartShift = 0
      closeDeltaScroll = 0
      cachedGapBelow = null
      imeCachedGapBelowRef.current = null
      if (shift > 0.5) {
        container.style.paddingBottom = `${shift.toFixed(2)}px`
      } else {
        clearPaddingBottom()
      }
      clearTransforms()
      if (keepSticky) {
        followScrollBottom(scroll)
      }
    }

    const settle = (shift: number, smoothSettle = false) => {
      cancelSettle()
      const from = activeShift
      if (!smoothSettle || Math.abs(shift - from) <= 0.5 || reducedMotion()) {
        commitImeLayout(shift)
        return
      }

      if (shift > from && mode !== 'opening') {
        beginOpening()
      } else if (shift < from && mode !== 'closing') {
        beginClosing(from)
      }
      // 原生只上报终点或漏掉末尾帧时，从当前画面补完位移，期间继续跟随流式回复。
      applyImeTransforms(from)
      const startedAt = performance.now()
      const step = (now: number) => {
        const progress = Math.max(0, (now - startedAt) / IME_SETTLE_DURATION_MS)
        if (progress >= 1) {
          settleFrame = null
          commitImeLayout(shift)
          return
        }
        const eased = 1 - (1 - progress) ** 3
        applyImeTransforms(from + (shift - from) * eased)
        settleFrame = requestAnimationFrame(step)
      }
      settleFrame = requestAnimationFrame(step)
    }

    syncImeContentRef.current = (forceFollow = false) => {
      if (forceFollow && mode === 'opening') {
        openSticky = true
      }
      if (forceFollow && mode === 'closing') {
        closeSticky = true
      }
      if (followsDuringIme()) {
        resetContainerScroll()
        syncStickyContentForShift(activeShift, true)
      }
    }

    const initial = getImeMotionState()
    if (!useMobileSider.getState().open) {
      if (!initial.animating && initial.settled > 0.5) {
        settle(initial.settled)
      } else if (initial.animating && initial.shift > 0.5) {
        if (initial.opening) {
          beginOpening()
        } else {
          beginClosing(initial.shift)
        }
        applyImeTransforms(initial.shift)
      }
    }

    const isLifted = () =>
      mode !== 'idle' ||
      getPaddingBottom() > 0.5 ||
      currentContentLift > 0.5 ||
      Boolean(footerSlotRef.current?.style.transform)

    const unsubscribe = subscribeImeMotion((phase, ime) => {
      // 移动端侧边栏打开期间（如侧栏重命名会话）弹起键盘时，保持右侧露出的对话页与输入区静止
      if (useMobileSider.getState().open && !isLifted()) {
        return
      }
      if (phase === 'prepare') {
        cancelSettle()
        if (getPaddingBottom() <= 0.5) {
          beginOpening()
        }
        return
      }
      if (phase === 'start') {
        if (ime.opening) {
          beginOpening()
          applyImeTransforms(ime.shift)
        } else {
          beginClosing(ime.shift || ime.settled)
        }
        return
      }
      if (phase === 'progress') {
        cancelSettle()
        if (mode === 'idle') {
          const settledPx = getPaddingBottom()
          if (settledPx > 0.5 && ime.shift < settledPx - 0.5) {
            beginClosing(settledPx)
          } else {
            beginOpening()
          }
        }
        applyImeTransforms(ime.shift)
        return
      }
      settle(ime.shift, ime.smoothSettle)
    })

    return () => {
      unsubscribe()
      syncImeContentRef.current = null
      imeTransitioningRef.current = false
      imeCachedGapBelowRef.current = null
      clearPaddingBottom()
      clearTransforms()
    }
  }, [isMobile, readOnly, followScrollBottom, syncTopFrostScrolled, syncScrollButtonTransform])

  // 移动端附件面板开合期间，消息区以纯 GPU 位移同步跟进（含切软键盘的同帧无缝交接）
  useLayoutEffect(() => {
    const scroll = scrollRef.current
    const content = contentRef.current
    if (!isMobile || readOnly || !scroll || !content) {
      return
    }
    let prewarmTimer: number | null = null
    let btnSettleRaf: number | null = null
    let wasSticky = false
    let prevScrollTop = 0
    let closeInterrupted = false
    let fromImeHeight = 0
    let fromImeHoldBtn = 0
    let fromImeSticky = false
    let toImeHoldContent = 0
    let toImeHoldBtn = 0
    let toImeSticky = false
    let toImePrevScrollTop = 0
    let toImeFromFloating = false

    const clearPrewarm = () => {
      if (prewarmTimer !== null) {
        window.clearTimeout(prewarmTimer)
        prewarmTimer = null
      }
    }

    const clearBtnSettleRaf = () => {
      if (btnSettleRaf !== null) {
        cancelAnimationFrame(btnSettleRaf)
        btnSettleRaf = null
      }
    }

    const clearAttachContentTransforms = () => {
      clearPrewarm()
      clearBtnSettleRaf()
      content.style.removeProperty('transition')
      content.style.removeProperty('transform')
      content.style.removeProperty('will-change')
      attachButtonOffsetRef.current = 0
      const btn = scrollButtonRef.current
      if (btn) {
        btn.style.removeProperty('transition')
        btn.style.removeProperty('will-change')
      }
      syncScrollButtonTransform()
    }

    const settleScrollButtonTo = (targetOffset: number, durationMs: number, easing: string) => {
      const btn = scrollButtonRef.current
      const startBtnOffset = attachButtonOffsetRef.current
      if (!btn || Math.abs(targetOffset - startBtnOffset) <= 0.5) {
        attachButtonOffsetRef.current = targetOffset
        syncScrollButtonTransform()
        return
      }
      if (imeTransitioningRef.current) {
        clearBtnSettleRaf()
        const startedAt = performance.now()
        const stepBtn = (now: number) => {
          const t = Math.min(1, Math.max(0, (now - startedAt) / durationMs))
          const eased = 1 - (1 - t) ** 3
          attachButtonOffsetRef.current = startBtnOffset + (targetOffset - startBtnOffset) * eased
          syncScrollButtonTransform()
          if (t < 1) {
            btnSettleRaf = requestAnimationFrame(stepBtn)
          } else {
            btnSettleRaf = null
          }
        }
        btnSettleRaf = requestAnimationFrame(stepBtn)
      } else {
        void btn.offsetHeight
        btn.style.willChange = 'transform'
        btn.style.transition = `transform ${durationMs}ms ${easing}`
        attachButtonOffsetRef.current = targetOffset
        syncScrollButtonTransform()
      }
    }

    const animateContentLiftTo = (
      startLift: number,
      targetLift: number,
      durationMs: number,
      easing: string
    ) => {
      if (editingUserMessageRef.current) {
        content.style.removeProperty('transition')
        content.style.removeProperty('transform')
        content.style.removeProperty('will-change')
        return
      }
      if (Math.abs(targetLift - startLift) > 0.5) {
        content.style.transition = 'none'
        content.style.willChange = 'transform'
        content.style.transform =
          startLift > 0.05
            ? `translate3d(0, ${(-startLift).toFixed(2)}px, 0)`
            : 'translate3d(0, 0, 0)'
        void content.offsetHeight
        content.style.transition = `transform ${durationMs}ms ${easing}`
        content.style.transform =
          targetLift > 0.05
            ? `translate3d(0, ${(-targetLift).toFixed(2)}px, 0)`
            : 'translate3d(0, 0, 0)'
      } else if (targetLift > 0.5) {
        content.style.removeProperty('transition')
        content.style.willChange = 'transform'
        content.style.transform = `translate3d(0, ${(-targetLift).toFixed(2)}px, 0)`
      } else {
        content.style.removeProperty('transition')
        content.style.removeProperty('transform')
        content.style.removeProperty('will-change')
      }
    }

    const unsubscribe = subscribeAttachMotion((event) => {
      if (event.phase === 'prewarm') {
        // 编辑态下消息列表不动；若给 .column 设 will-change: transform，会立刻把后代 position: fixed 的 .editMask
        // 截断进 .column（左右各缩进 20px），导致按下「+」瞬间屏幕两侧闪出亮灰竖条。
        if (editingUserMessageRef.current) {
          return
        }
        content.style.willChange = 'transform'
        clearPrewarm()
        prewarmTimer = window.setTimeout(() => {
          prewarmTimer = null
          if (!attachTransitioningRef.current && !content.style.transform) {
            content.style.removeProperty('will-change')
          }
        }, 500)
        return
      }
      if (event.phase === 'before-open') {
        if (imeTransitioningRef.current) {
          return
        }
        if (!event.interrupted) {
          wasSticky = stickyRef.current && !editingUserMessageRef.current
        }
        attachTransitioningRef.current = true
        return
      }
      if (event.phase === 'open-start') {
        clearPrewarm()
        if (imeTransitioningRef.current) {
          attachTransitioningRef.current = false
          return
        }
        attachTransitioningRef.current = true
        const gapBelow = computeScrollGapBelow(scroll, content)
        const targetLift = wasSticky ? Math.max(0, event.height - gapBelow) : 0
        const currentLift = Math.max(0, -readElementTranslateY(content))
        animateContentLiftTo(currentLift, targetLift, event.durationMs, event.easing)
        const btn = scrollButtonRef.current
        if (btn && event.height > 0.5) {
          btn.style.transition = 'none'
          btn.style.willChange = 'transform'
          attachButtonOffsetRef.current = -event.startLift
          syncScrollButtonTransform()
          void btn.offsetHeight
          btn.style.transition = `transform ${event.durationMs}ms ${event.easing}`
          attachButtonOffsetRef.current = -event.height
          syncScrollButtonTransform()
        }
        return
      }
      if (event.phase === 'before-close') {
        if (imeTransitioningRef.current) {
          return
        }
        closeInterrupted = Boolean(event.interrupted)
        if (!closeInterrupted) {
          wasSticky = stickyRef.current && !editingUserMessageRef.current
          prevScrollTop = scroll.scrollTop
        }
        attachTransitioningRef.current = true
        return
      }
      if (event.phase === 'close-start') {
        clearPrewarm()
        if (imeTransitioningRef.current) {
          return
        }
        attachTransitioningRef.current = true
        let startContentLift: number
        if (closeInterrupted) {
          startContentLift = Math.max(0, -readElementTranslateY(content))
        } else {
          startContentLift = Math.max(0, prevScrollTop - scroll.scrollTop)
          scrollTopRef.current = scroll.scrollTop
          syncTopFrostScrolled(scroll)
        }
        animateContentLiftTo(startContentLift, 0, event.durationMs, event.easing)
        const btn = scrollButtonRef.current
        if (btn && event.startLift > 0.5) {
          btn.style.transition = 'none'
          btn.style.willChange = 'transform'
          attachButtonOffsetRef.current = -event.startLift
          syncScrollButtonTransform()
          void btn.offsetHeight
          btn.style.transition = `transform ${event.durationMs}ms ${event.easing}`
          attachButtonOffsetRef.current = 0
          syncScrollButtonTransform()
        }
        return
      }
      if (event.phase === 'from-ime-prepare') {
        clearPrewarm()
        clearBtnSettleRaf()
        fromImeSticky = stickyRef.current && !editingUserMessageRef.current
        wasSticky = fromImeSticky
        attachTransitioningRef.current = true
        return
      }
      if (event.phase === 'from-ime-hold') {
        clearPrewarm()
        clearBtnSettleRaf()
        fromImeHeight = event.height
        fromImeHoldBtn = event.height
        content.style.removeProperty('transition')
        content.style.removeProperty('transform')
        content.style.removeProperty('will-change')
        if (scrollButtonRef.current) {
          attachButtonOffsetRef.current = 0
          syncScrollButtonTransform()
        }
        return
      }
      if (event.phase === 'from-ime-progress') {
        if (!editingUserMessageRef.current) {
          const gap = imeCachedGapBelowRef.current ?? computeScrollGapBelow(scroll, content)
          const finalAttachLift = fromImeSticky ? Math.max(0, fromImeHeight - gap) : 0
          const initialOuterLift =
            fromImeSticky && imeTransitioningRef.current ? Math.max(0, event.startShift - gap) : 0
          const outerLift =
            fromImeSticky && imeTransitioningRef.current ? Math.max(0, event.shift - gap) : 0
          const desiredTotalLift =
            initialOuterLift + (finalAttachLift - initialOuterLift) * event.progress
          const contentLift = desiredTotalLift - outerLift
          content.style.transform =
            Math.abs(contentLift) > 0.05 ? `translate3d(0, ${(-contentLift).toFixed(2)}px, 0)` : ''
        }
        if (fromImeHoldBtn > 0.5) {
          attachButtonOffsetRef.current = -fromImeHoldBtn * event.progress
          syncScrollButtonTransform()
        }
        return
      }
      if (event.phase === 'from-ime-settle') {
        const gap = imeCachedGapBelowRef.current ?? computeScrollGapBelow(scroll, content)
        const finalAttachLift = fromImeSticky ? Math.max(0, fromImeHeight - gap) : 0
        const currentLift = Math.max(0, -readElementTranslateY(content))
        animateContentLiftTo(currentLift, finalAttachLift, event.durationMs, event.easing)
        settleScrollButtonTo(-fromImeHoldBtn, event.durationMs, event.easing)
        return
      }
      if (event.phase === 'to-ime-prepare') {
        clearPrewarm()
        clearBtnSettleRaf()
        toImeSticky = stickyRef.current && !editingUserMessageRef.current
        toImePrevScrollTop = scroll.scrollTop
        toImeFromFloating = Boolean(event.fromFloating)
        if (toImeFromFloating) {
          toImeHoldContent = Math.max(0, -readElementTranslateY(content))
        }
        attachTransitioningRef.current = true
        return
      }
      if (event.phase === 'to-ime-hold') {
        clearPrewarm()
        clearBtnSettleRaf()
        if (editingUserMessageRef.current) {
          toImeHoldContent = 0
        } else if (!toImeFromFloating) {
          toImeHoldContent = Math.max(0, toImePrevScrollTop - scroll.scrollTop)
        }
        toImeHoldBtn = event.height
        scrollTopRef.current = scroll.scrollTop
        syncTopFrostScrolled(scroll)
        if (!editingUserMessageRef.current && toImeHoldContent > 0.5) {
          content.style.transition = 'none'
          content.style.willChange = 'transform'
          content.style.transform = `translate3d(0, ${(-toImeHoldContent).toFixed(2)}px, 0)`
        } else {
          content.style.removeProperty('transition')
          content.style.removeProperty('transform')
          content.style.removeProperty('will-change')
        }
        const btn = scrollButtonRef.current
        if (btn && toImeHoldBtn > 0.5) {
          btn.style.removeProperty('transition')
          btn.style.willChange = 'transform'
          attachButtonOffsetRef.current = -toImeHoldBtn
          syncScrollButtonTransform()
        }
        return
      }
      if (event.phase === 'to-ime-progress') {
        if (!editingUserMessageRef.current) {
          const gap = imeCachedGapBelowRef.current ?? 0
          const outerLift =
            toImeSticky && imeTransitioningRef.current ? Math.max(0, event.shift - gap) : 0
          const finalOuterLift =
            toImeSticky && imeTransitioningRef.current ? Math.max(0, event.targetShift - gap) : 0
          const desiredTotalLift =
            toImeHoldContent + (finalOuterLift - toImeHoldContent) * event.progress
          const contentOffset = desiredTotalLift - outerLift
          content.style.transform =
            Math.abs(contentOffset) > 0.05
              ? `translate3d(0, ${(-contentOffset).toFixed(2)}px, 0)`
              : ''
        }
        if (toImeHoldBtn > 0.5) {
          attachButtonOffsetRef.current = -toImeHoldBtn * (1 - event.progress)
          syncScrollButtonTransform()
        }
        return
      }
      if (event.phase === 'to-ime-settle') {
        if (!editingUserMessageRef.current && toImeHoldContent > 0.5) {
          void content.offsetHeight
          content.style.willChange = 'transform'
          content.style.transition = `transform ${event.durationMs}ms ${event.easing}`
          content.style.transform = 'translate3d(0, 0, 0)'
        }
        settleScrollButtonTo(0, event.durationMs, event.easing)
        return
      }
      const wasActive = attachTransitioningRef.current
      attachTransitioningRef.current = false
      closeInterrupted = false
      fromImeHeight = 0
      fromImeHoldBtn = 0
      toImeHoldContent = 0
      toImeHoldBtn = 0
      toImeFromFloating = false
      clearAttachContentTransforms()
      if (event.settledOpen && wasSticky && !imeTransitioningRef.current) {
        followScrollBottom(scroll)
      }
      if (wasActive && !imeTransitioningRef.current) {
        scrollTopRef.current = scroll.scrollTop
        syncTopFrostScrolled(scroll)
      }
    })

    return () => {
      unsubscribe()
      attachTransitioningRef.current = false
      clearAttachContentTransforms()
    }
  }, [isMobile, readOnly, followScrollBottom, syncTopFrostScrolled, syncScrollButtonTransform])

  const lastIndex = messages.length - 1
  const visibleSlice = startIndex > 0 ? messages.slice(startIndex) : messages
  const uploadRetryId = readOnly ? null : getUploadRetryId(messages, streaming)
  return (
    <ScrollToBottomContext.Provider value={scheduleScrollToBottom}>
      <ThinkStuckContext.Provider value={reportThinkStuck}>
        <ThinkTransitionContext.Provider value={beginThinkTransition}>
          <div ref={isMobile ? containerRef : scrollRef} className={styles.container}>
            <div
              className={styles.scrollArea}
              data-editing={editingUserMessage ? 'true' : undefined}
            >
              <div
                ref={topFrostRef}
                className={clsx(styles.topFrost, editingUserMessage && styles.topFrostHidden)}
                data-read-only={readOnly ? 'true' : undefined}
                aria-hidden="true"
              />
              <div ref={isMobile ? scrollRef : undefined} className={styles.scroll}>
                <div
                  ref={contentRef}
                  className={styles.column}
                  data-inset-header={readOnly ? undefined : 'true'}
                  data-busy={streaming ? 'true' : undefined}
                >
                  {editingUserMessage ? (
                    <div data-open="true" className={styles.editMask} onClick={cancelUserEdit} />
                  ) : null}
                  {startIndex > 0 ? (
                    <div className={styles.windowTopSpacer} aria-hidden="true" />
                  ) : null}
                  {visibleSlice.map((message, index) => {
                    const absoluteIndex = startIndex + index
                    return message.role === 'user' ? (
                      <UserMessage
                        key={message.id}
                        sessionId={session.id}
                        message={message}
                        retryUploadId={uploadRetryId}
                        showParseErrorDetail={session.mode === 'rp'}
                        isFirst={absoluteIndex === 0}
                        readOnly={readOnly}
                        versions={versions.get(message.id) ?? EMPTY_VERSIONS}
                        onSelectVersion={selectVersion}
                      />
                    ) : absoluteIndex === lastIndex ? (
                      <LiveAssistantMessage
                        key={message.id}
                        sessionId={session.id}
                        message={message}
                        isLast
                        streaming={streaming}
                        readOnly={readOnly}
                        versions={versions.get(message.id) ?? EMPTY_VERSIONS}
                        onSelectVersion={selectVersion}
                      />
                    ) : (
                      <AssistantMessage
                        key={message.id}
                        sessionId={session.id}
                        message={message}
                        isLast={false}
                        streaming={false}
                        readOnly={readOnly}
                        versions={versions.get(message.id) ?? EMPTY_VERSIONS}
                        onSelectVersion={selectVersion}
                      />
                    )
                  })}
                </div>
              </div>
              {isMobile && showScrollButton && !editingUserMessage ? (
                <button
                  ref={scrollButtonRef}
                  type="button"
                  className={styles.scrollBottomButton}
                  aria-label="Scroll to bottom"
                  onClick={jumpToBottom}
                >
                  <IconChevronDownOutline14 />
                </button>
              ) : null}
            </div>
            {footer ? (
              <div ref={footerSlotRef} className={styles.footerSlot}>
                {footer}
              </div>
            ) : null}
          </div>
        </ThinkTransitionContext.Provider>
      </ThinkStuckContext.Provider>
    </ScrollToBottomContext.Provider>
  )
})
