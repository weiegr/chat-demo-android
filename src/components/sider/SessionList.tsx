import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useFontScale } from '../../app/fontScale.js'
import { isLowPerfTier } from '../../app/perfTier.js'
import {
  getImeMotionState,
  getLastKnownImeRaiseCss,
  hasNativeImeMotion,
  subscribeImeMotion,
} from '../../app/imeMotion.js'
import { useTranslate } from '../../i18n/index.js'
import { groupSessions, PINNED_SESSION_GROUP } from '../../services/chat/sessionGroups.js'
import { useChatStore } from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { IconButton } from '../base/IconButton.js'
import { IconChevronDownOutline14, IconSelectListOutline16 } from '../base/icons.js'
import { dismissKeyboard } from './mobileSiderState.js'
import { SessionItem } from './SessionItem.js'
import styles from './Sider.module.css'

const OVERSCAN_ROWS = 10
const WINDOW_STEP_ROWS = 4
// 与 CSS 中的会话行和日期分组尺寸保持一致。
const SECTION_PADDING = 4
const SECTION_GAP = 16
/** 重命名输入框底边与软键盘顶沿之间的呼吸间距 */
const EDIT_IME_GAP = 20
/** 键盘展开时在列表底部追加的额外滚动缓冲，避免最后一项紧贴硬底 */
const EDIT_IME_EXTRA_PAD = 24
/** 避开底部设置栏上方 24px 渐隐遮罩 */
const LIST_BOTTOM_FADE_GUARD = 24

const readSafeBottomCss = () => {
  if (typeof window === 'undefined') {
    return 0
  }
  const value = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom')
  )
  return Number.isFinite(value) && value > 0 ? value : 0
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3)

const PIN_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'
const PIN_COLLAPSE_MS = 250
const PIN_REORDER_MS = 260
const PIN_HERO_MS = 320

interface LayoutSnapshot {
  rowTops: Map<string, number>
  sectionTops: Map<string, number>
  pinnedIds: Set<string>
  dividerTop: number | null
  scrollTop: number
  rowHeight: number
  headerHeight: number
  pinnedCollapsed: boolean
}

const clearAnimatedStyles = (el: HTMLElement | null | undefined) => {
  if (!el) {
    return
  }
  el.style.transition = ''
  el.style.transform = ''
  el.style.opacity = ''
  el.style.clipPath = ''
  el.style.willChange = ''
  el.style.zIndex = ''
}

export const SessionList = memo(function SessionList({
  mobile,
  floatingBottom = false,
  onDelete,
  onManage,
  onTogglePin,
  onToggleSelected,
  selectedIds,
  selectionPhase,
  selectionPending,
}: {
  mobile: boolean
  floatingBottom?: boolean
  onDelete: (session: SessionSummary) => void
  onManage: (initialId?: string) => void
  onTogglePin: (session: SessionSummary) => void
  onToggleSelected: (id: string) => void
  selectedIds: ReadonlySet<string> | null
  selectionPhase: 'idle' | 'entering' | 'open' | 'exiting'
  selectionPending: boolean
}) {
  const t = useTranslate()
  const sessions = useChatStore((state) => state.sessions)
  const activeId = useChatStore((state) => state.activeId)
  const listRef = useRef<HTMLDivElement>(null)
  const bottomSpacerRef = useRef<HTMLDivElement>(null)
  const imeSpacerRef = useRef<HTMLDivElement>(null)
  const commitEditingRef = useRef<(() => void) | null>(null)
  const [now, setNow] = useState(Date.now)
  const [scroll, setScroll] = useState({ top: 0, sectionKey: '', stuck: false })
  const [pinnedCollapsed, setPinnedCollapsed] = useState(false)
  const [pinCollapsePhase, setPinCollapsePhase] = useState<'collapsing' | 'expanding' | null>(null)
  const [viewportHeight, setViewportHeight] = useState(0)
  const [editingId, setEditingId] = useState<string | null>(null)
  const fontScale = useFontScale()
  const sectionPadding = SECTION_PADDING * fontScale
  const sectionGap = SECTION_GAP * fontScale
  const rowHeight = (mobile ? 44 : 40) * fontScale
  const headerHeight = (mobile ? 30 : 22) * fontScale
  const dividerOffset = 7 * fontScale
  const visualCollapsed = pinnedCollapsed || pinCollapsePhase === 'collapsing'

  const groups = useMemo(() => groupSessions(sessions, now, t), [sessions, now, t])
  const sections = useMemo(() => {
    let end = 0
    return groups.map((group, index) => {
      const collapsed = group.key === PINNED_SESSION_GROUP && pinnedCollapsed
      const top = end + (index === 0 ? 0 : sectionGap)
      const rowsTop = top + sectionPadding + headerHeight
      end = rowsTop + (collapsed ? 0 : group.sessions.length * rowHeight)
      return { ...group, collapsed, top, rowsTop, end }
    })
  }, [groups, headerHeight, rowHeight, pinnedCollapsed, sectionGap, sectionPadding])
  const sectionsRef = useRef(sections)
  sectionsRef.current = sections
  const totalHeight = sections.at(-1)?.end ?? 0
  const hasPinnedSessions = sections[0]?.key === PINNED_SESSION_GROUP

  useEffect(() => {
    if (!hasPinnedSessions) {
      setPinnedCollapsed(false)
      setPinCollapsePhase(null)
    }
  }, [hasPinnedSessions])

  useEffect(() => {
    if (selectedIds !== null) {
      setEditingId(null)
    }
  }, [selectedIds])

  const editingPosition = useMemo(() => {
    if (editingId !== null) {
      for (const section of sections) {
        if (section.collapsed) {
          continue
        }
        const index = section.sessions.findIndex((session) => session.id === editingId)
        if (index !== -1) {
          const rowTop = section.rowsTop + index * rowHeight
          return { section, index, rowTop, rowBottom: rowTop + rowHeight }
        }
      }
    }
    return null
  }, [editingId, sections, rowHeight])

  const editingIdRef = useRef<string | null>(editingId)
  editingIdRef.current = editingId
  const editingBoundsRef = useRef<{ rowTop: number; rowBottom: number } | null>(null)
  editingBoundsRef.current = editingPosition
    ? { rowTop: editingPosition.rowTop, rowBottom: editingPosition.rowBottom }
    : null
  const totalHeightRef = useRef(totalHeight)
  totalHeightRef.current = totalHeight
  const headerHeightRef = useRef(headerHeight)
  headerHeightRef.current = headerHeight
  const fontScaleRef = useRef(fontScale)
  fontScaleRef.current = fontScale
  const sectionPaddingRef = useRef(sectionPadding)
  sectionPaddingRef.current = sectionPadding

  const rowElsRef = useRef<Map<string, HTMLDivElement>>(new Map())
  const headerElsRef = useRef<Map<string, HTMLDivElement>>(new Map())
  const sectionElsRef = useRef<Map<string, HTMLDivElement>>(new Map())
  const rowRefCallbacksRef = useRef<Map<string, (el: HTMLDivElement | null) => void>>(new Map())
  const headerRefCallbacksRef = useRef<Map<string, (el: HTMLDivElement | null) => void>>(new Map())
  const sectionRefCallbacksRef = useRef<Map<string, (el: HTMLDivElement | null) => void>>(
    new Map()
  )
  const getCachedRef = (
    targetMap: Map<string, HTMLDivElement>,
    callbacks: Map<string, (el: HTMLDivElement | null) => void>,
    key: string
  ) => {
    let cb = callbacks.get(key)
    if (!cb) {
      cb = (el: HTMLDivElement | null) => {
        if (el) {
          targetMap.set(key, el)
        } else {
          targetMap.delete(key)
          callbacks.delete(key)
        }
      }
      callbacks.set(key, cb)
    }
    return cb
  }
  const getRowRef = useCallback(
    (id: string) => getCachedRef(rowElsRef.current, rowRefCallbacksRef.current, id),
    []
  )
  const getSectionRef = useCallback(
    (key: string) => getCachedRef(sectionElsRef.current, sectionRefCallbacksRef.current, key),
    []
  )
  const getHeaderRef = useCallback(
    (key: string) => getCachedRef(headerElsRef.current, headerRefCallbacksRef.current, key),
    []
  )
  const pinnedRowsClipRef = useRef<HTMLDivElement | null>(null)
  const pinnedRowsCurtainRef = useRef<HTMLDivElement | null>(null)
  const pinnedRowsRef = useRef<HTMLDivElement | null>(null)
  const pinnedDividerRef = useRef<HTMLDivElement | null>(null)
  const prevSnapshotRef = useRef<LayoutSnapshot | null>(null)
  const prevCollapsePhaseRef = useRef<'collapsing' | 'expanding' | null>(null)
  const pinCollapseTimerRef = useRef(0)
  const pinCollapseListenerCleanupRef = useRef<(() => void) | null>(null)
  const pinCollapseScrollOffsetRef = useRef(0)
  const pinAnimHeightRef = useRef(0)
  const flipTimerRef = useRef(0)

  const imePadRef = useRef(0)
  const smoothScrollRafRef = useRef(0)
  const userTouchedRef = useRef(false)
  const hadImeVisibleRef = useRef(false)
  const cleanupTimerRef = useRef(0)
  const scrollIdleTimerRef = useRef(0)
  const scrollRafRef = useRef(0)
  const pendingScrollTopRef = useRef(0)
  const outsideTapRef = useRef<{ pointerId: number; x: number; y: number; moved: boolean } | null>(
    null
  )
  const swallowNextClickRef = useRef(false)
  const swallowResetTimerRef = useRef(0)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      const time = new Date()
      const today = time.toDateString()
      setNow((previous) => (new Date(previous).toDateString() === today ? previous : +time))
      timer = setTimeout(refresh, new Date(time).setHours(24, 0, 0, 0) - +time)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh()
      }
    }
    refresh()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  const updateScrollTop = useCallback(
    (top: number) => {
      const currentSections = sectionsRef.current
      const section = currentSections.find(({ end }) => end > top) ?? currentSections.at(-1)
      const sectionKey = section?.key ?? ''
      const stepPx = WINDOW_STEP_ROWS * rowHeight
      const rowTop = Math.floor(top / stepPx) * stepPx
      const stuck =
        section !== undefined && !section.collapsed && top > section.top + sectionPaddingRef.current
      setScroll((previous) =>
        previous.top === rowTop && previous.sectionKey === sectionKey && previous.stuck === stuck
          ? previous
          : { top: rowTop, sectionKey, stuck }
      )
    },
    [rowHeight]
  )

  const cancelSmoothScroll = useCallback(() => {
    if (smoothScrollRafRef.current) {
      window.cancelAnimationFrame(smoothScrollRafRef.current)
      smoothScrollRafRef.current = 0
    }
  }, [])

  const smoothScrollTo = useCallback(
    (targetTop: number, durationMs = 180, onDone?: () => void) => {
      cancelSmoothScroll()
      const list = listRef.current
      if (!list) {
        onDone?.()
        return
      }
      const startTop = list.scrollTop
      const delta = targetTop - startTop
      if (Math.abs(delta) < 0.5 || prefersReducedMotion() || durationMs <= 0) {
        list.scrollTop = targetTop
        updateScrollTop(list.scrollTop)
        onDone?.()
        return
      }
      const startTime = performance.now()
      const step = (nowTs: number) => {
        const raw = Math.min(1, Math.max(0, nowTs - startTime) / durationMs)
        const nextTop = startTop + delta * easeOutCubic(raw)
        list.scrollTop = nextTop
        updateScrollTop(list.scrollTop)
        if (raw < 1) {
          smoothScrollRafRef.current = window.requestAnimationFrame(step)
        } else {
          smoothScrollRafRef.current = 0
          list.scrollTop = targetTop
          updateScrollTop(list.scrollTop)
          onDone?.()
        }
      }
      smoothScrollRafRef.current = window.requestAnimationFrame(step)
    },
    [cancelSmoothScroll, updateScrollTop]
  )

  const setImePadding = useCallback((padPx: number) => {
    const spacer = imeSpacerRef.current
    const safePad = padPx > 0.5 ? Math.ceil(padPx) : 0
    imePadRef.current = safePad
    if (!spacer) {
      return
    }
    spacer.style.height = safePad > 0 ? `${safePad}px` : '0px'
  }, [])

  const computeRequiredPadding = useCallback((raise: number) => {
    const list = listRef.current
    if (!list || raise <= 0.5) {
      return 0
    }
    const listRect = list.getBoundingClientRect()
    const keyboardTop = window.innerHeight - readSafeBottomCss() - raise
    const imeOverlap = Math.max(0, listRect.bottom - keyboardTop)
    return imeOverlap > 0 ? Math.ceil(imeOverlap + EDIT_IME_GAP + EDIT_IME_EXTRA_PAD) : 0
  }, [])

  /** 计算使当前重命名行清晰露出在软键盘与底沿渐隐遮罩上方所需的目标 scrollTop */
  const computeTargetScrollTop = useCallback((raise: number) => {
    const list = listRef.current
    const bounds = editingBoundsRef.current
    if (!list || !bounds) {
      return null
    }
    const listRect = list.getBoundingClientRect()
    const keyboardTop = window.innerHeight - readSafeBottomCss() - raise
    const visibleBottom =
      raise > 0.5
        ? Math.min(keyboardTop - EDIT_IME_GAP, listRect.bottom - LIST_BOTTOM_FADE_GUARD)
        : listRect.bottom - LIST_BOTTOM_FADE_GUARD
    const headerClearance = headerHeightRef.current + 8 * fontScaleRef.current
    const topGuardMax = Math.max(0, bounds.rowTop - headerClearance)

    // 若当前行已位于顶部吸顶分组标题后面，优先把它拉回安全顶沿下方
    if (bounds.rowTop - list.scrollTop < headerClearance) {
      return topGuardMax
    }
    const neededScrollTop = bounds.rowBottom - (visibleBottom - listRect.top)
    if (neededScrollTop <= list.scrollTop) {
      return null
    }
    return Math.min(neededScrollTop, topGuardMax)
  }, [])

  const alignImmediateForRaise = useCallback(
    (raise: number) => {
      const list = listRef.current
      if (!list) {
        return
      }
      const target = computeTargetScrollTop(raise)
      if (target !== null && Math.abs(target - list.scrollTop) > 0.5) {
        list.scrollTop = target
        updateScrollTop(list.scrollTop)
      }
    },
    [computeTargetScrollTop, updateScrollTop]
  )

  const settlePaddingBackToNatural = useCallback(
    (animate: boolean) => {
      const list = listRef.current
      if (!list || imePadRef.current <= 0.5) {
        setImePadding(0)
        return
      }
      const extraBottom = bottomSpacerRef.current?.offsetHeight ?? 0
      const naturalMax = Math.max(0, totalHeightRef.current + extraBottom - list.clientHeight)
      if (list.scrollTop > naturalMax + 1) {
        if (animate) {
          smoothScrollTo(naturalMax, 180, () => setImePadding(0))
          return
        }
        list.scrollTop = naturalMax
        updateScrollTop(list.scrollTop)
      }
      setImePadding(0)
    },
    [setImePadding, smoothScrollTo, updateScrollTop]
  )

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) {
      return
    }
    const measure = () => {
      setViewportHeight(list.clientHeight)
      updateScrollTop(list.scrollTop)
    }
    measure()
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(measure)
      observer.observe(list)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [updateScrollTop])

  useLayoutEffect(() => {
    updateScrollTop(listRef.current?.scrollTop ?? 0)
  }, [sections, updateScrollTop])

  const clearFlipAnimations = useCallback(() => {
    window.clearTimeout(flipTimerRef.current)
    flipTimerRef.current = 0
    for (const el of rowElsRef.current.values()) {
      el.removeAttribute('data-pin-moving')
      clearAnimatedStyles(el)
    }
    for (const el of headerElsRef.current.values()) {
      clearAnimatedStyles(el)
    }
    clearAnimatedStyles(pinnedDividerRef.current)
  }, [])

  const cancelCollapseEndWatchers = useCallback(() => {
    window.clearTimeout(pinCollapseTimerRef.current)
    pinCollapseTimerRef.current = 0
    pinCollapseListenerCleanupRef.current?.()
    pinCollapseListenerCleanupRef.current = null
  }, [])

  const clearCollapseAnimations = useCallback(() => {
    cancelCollapseEndWatchers()
    if (pinnedRowsClipRef.current) {
      pinnedRowsClipRef.current.style.overflow = ''
    }
    if (pinnedRowsCurtainRef.current) {
      pinnedRowsCurtainRef.current.style.overflow = ''
    }
    clearAnimatedStyles(pinnedRowsClipRef.current)
    clearAnimatedStyles(pinnedRowsCurtainRef.current)
    clearAnimatedStyles(pinnedRowsRef.current)
    clearAnimatedStyles(pinnedDividerRef.current)
    for (const el of sectionElsRef.current.values()) {
      clearAnimatedStyles(el)
    }
  }, [cancelCollapseEndWatchers])

  // 置顶分组折叠/展开手风琴动画：FLIP 倒推终态 + 纯 GPU 反向平移裁剪（零 clip-path 重绘、原子无闪烁收尾）
  useLayoutEffect(() => {
    const prevPhase = prevCollapsePhaseRef.current
    prevCollapsePhaseRef.current = pinCollapsePhase
    if (pinCollapsePhase === null) {
      if (prevPhase !== null) {
        clearCollapseAnimations()
        pinCollapseScrollOffsetRef.current = 0
      }
      return
    }
    if (pinCollapsePhase === prevPhase) {
      return
    }
    const pinnedSection = sections[0]?.key === PINNED_SESSION_GROUP ? sections[0] : null
    if (!pinnedSection || prefersReducedMotion()) {
      cancelCollapseEndWatchers()
      pinCollapseScrollOffsetRef.current = 0
      if (pinCollapsePhase === 'collapsing') {
        setPinnedCollapsed(true)
      }
      setPinCollapsePhase(null)
      return
    }
    const visualH = pinAnimHeightRef.current
    if (visualH <= 0) {
      cancelCollapseEndWatchers()
      pinCollapseScrollOffsetRef.current = 0
      if (pinCollapsePhase === 'collapsing') {
        setPinnedCollapsed(true)
      }
      setPinCollapsePhase(null)
      return
    }

    clearFlipAnimations()
    clearCollapseAnimations()

    const clip = pinnedRowsClipRef.current
    const curtain = pinnedRowsCurtainRef.current
    const rows = pinnedRowsRef.current
    const divider = pinnedDividerRef.current
    const slideShift = Math.min(visualH * 0.22, 20)
    const otherSections: HTMLDivElement[] = []
    for (const [key, el] of sectionElsRef.current) {
      if (key !== PINNED_SESSION_GROUP) {
        otherSections.push(el)
      }
    }

    const primaryEl = otherSections[0] ?? curtain ?? rows
    const attachEndListener = (onComplete: () => void) => {
      let finished = false
      const finish = () => {
        if (finished) {
          return
        }
        finished = true
        onComplete()
      }
      if (primaryEl) {
        const onTransitionEnd = (event: TransitionEvent) => {
          if (event.target === primaryEl && event.propertyName === 'transform') {
            finish()
          }
        }
        primaryEl.addEventListener('transitionend', onTransitionEnd)
        pinCollapseListenerCleanupRef.current = () => {
          primaryEl.removeEventListener('transitionend', onTransitionEnd)
        }
      }
      pinCollapseTimerRef.current = window.setTimeout(finish, PIN_COLLAPSE_MS + 60)
    }

    if (pinCollapsePhase === 'collapsing') {
      const scrollOffset = pinCollapseScrollOffsetRef.current
      if (scrollOffset > 0 && listRef.current && listRef.current.scrollTop !== 0) {
        window.cancelAnimationFrame(scrollRafRef.current)
        scrollRafRef.current = 0
        pendingScrollTopRef.current = 0
        listRef.current.scrollTop = 0
        updateScrollTop(0)
      }

      if (clip) {
        clip.style.overflow = 'hidden'
      }
      if (curtain) {
        curtain.style.overflow = 'hidden'
        curtain.style.transform = 'translate3d(0, 0, 0)'
        curtain.style.willChange = 'transform'
      }
      if (rows) {
        rows.style.transform = `translate3d(0, -${scrollOffset}px, 0)`
        rows.style.opacity = '1'
        rows.style.willChange = 'transform, opacity'
      }
      if (divider) {
        divider.style.transform = 'translate3d(0, 0, 0)'
        divider.style.opacity = '1'
        divider.style.willChange = 'transform, opacity'
      }
      for (const sec of otherSections) {
        sec.style.transform = `translate3d(0, ${visualH}px, 0)`
      }

      void listRef.current?.offsetHeight

      const transitionMove = `transform ${PIN_COLLAPSE_MS}ms ${PIN_EASING}`
      const transitionRows = `transform ${PIN_COLLAPSE_MS}ms ${PIN_EASING}, opacity ${Math.round(PIN_COLLAPSE_MS * 0.68)}ms ease-out`
      const transitionFadeMove = `transform ${PIN_COLLAPSE_MS}ms ${PIN_EASING}, opacity ${Math.round(PIN_COLLAPSE_MS * 0.72)}ms ease-out`

      if (curtain) {
        curtain.style.transition = transitionMove
        curtain.style.transform = `translate3d(0, -${visualH}px, 0)`
      }
      if (rows) {
        rows.style.transition = transitionRows
        rows.style.transform = `translate3d(0, ${visualH - scrollOffset - slideShift}px, 0)`
        rows.style.opacity = '0'
      }
      if (divider) {
        divider.style.transition = transitionFadeMove
        divider.style.transform = `translate3d(0, -${visualH}px, 0)`
        divider.style.opacity = '0'
      }
      for (const sec of otherSections) {
        sec.style.transition = transitionMove
        sec.style.transform = 'translate3d(0, 0, 0)'
      }

      attachEndListener(() => {
        cancelCollapseEndWatchers()
        setPinCollapsePhase(null)
      })
      return
    }

    // pinCollapsePhase === 'expanding'
    if (clip) {
      clip.style.overflow = 'hidden'
    }
    if (curtain) {
      curtain.style.overflow = 'hidden'
      curtain.style.transform = `translate3d(0, -${visualH}px, 0)`
      curtain.style.willChange = 'transform'
    }
    if (rows) {
      rows.style.transform = `translate3d(0, ${visualH - slideShift}px, 0)`
      rows.style.opacity = '0'
      rows.style.willChange = 'transform, opacity'
    }
    if (divider) {
      divider.style.transform = `translate3d(0, -${visualH}px, 0)`
      divider.style.opacity = '0'
      divider.style.willChange = 'transform, opacity'
    }
    for (const sec of otherSections) {
      sec.style.transform = `translate3d(0, -${visualH}px, 0)`
    }

    void listRef.current?.offsetHeight

    const transitionMove = `transform ${PIN_COLLAPSE_MS}ms ${PIN_EASING}`
    const transitionFadeMove = `transform ${PIN_COLLAPSE_MS}ms ${PIN_EASING}, opacity ${Math.round(PIN_COLLAPSE_MS * 0.85)}ms ease-out`

    if (curtain) {
      curtain.style.transition = transitionMove
      curtain.style.transform = 'translate3d(0, 0, 0)'
    }
    if (rows) {
      rows.style.transition = transitionFadeMove
      rows.style.transform = 'translate3d(0, 0, 0)'
      rows.style.opacity = '1'
    }
    if (divider) {
      divider.style.transition = transitionFadeMove
      divider.style.transform = 'translate3d(0, 0, 0)'
      divider.style.opacity = '1'
    }
    for (const sec of otherSections) {
      sec.style.transition = transitionMove
      sec.style.transform = 'translate3d(0, 0, 0)'
    }

    attachEndListener(() => {
      cancelCollapseEndWatchers()
      setPinCollapsePhase(null)
    })
  }, [
    pinCollapsePhase,
    sections,
    cancelCollapseEndWatchers,
    clearCollapseAnimations,
    clearFlipAnimations,
    updateScrollTop,
  ])

  // 置顶/取消置顶列表重排 FLIP 动画（纯内存前后快照对比，仅作用于叶子行、标题和分割线）
  useLayoutEffect(() => {
    const nextRowTops = new Map<string, number>()
    const nextSectionTops = new Map<string, number>()
    const nextPinnedIds = new Set<string>()
    let nextDividerTop: number | null = null

    for (const section of sections) {
      nextSectionTops.set(section.key, section.top)
      if (section.key === PINNED_SESSION_GROUP) {
        for (const session of section.sessions) {
          nextPinnedIds.add(session.id)
        }
        if (!section.collapsed && sections.length > 1) {
          nextDividerTop = section.end + dividerOffset
        }
      }
      if (!section.collapsed) {
        section.sessions.forEach((session, idx) => {
          nextRowTops.set(session.id, section.rowsTop + idx * rowHeight)
        })
      }
    }

    const nextScrollTop = listRef.current?.scrollTop ?? 0
    const nextSnapshot: LayoutSnapshot = {
      rowTops: nextRowTops,
      sectionTops: nextSectionTops,
      pinnedIds: nextPinnedIds,
      dividerTop: nextDividerTop,
      scrollTop: nextScrollTop,
      rowHeight,
      headerHeight,
      pinnedCollapsed,
    }

    const prev = prevSnapshotRef.current
    prevSnapshotRef.current = nextSnapshot

    if (
      !prev ||
      prev.rowHeight !== rowHeight ||
      prev.headerHeight !== headerHeight ||
      prefersReducedMotion()
    ) {
      return
    }

    const addedIds: string[] = []
    const removedIds: string[] = []
    for (const id of nextPinnedIds) {
      if (!prev.pinnedIds.has(id)) {
        addedIds.push(id)
      }
    }
    for (const id of prev.pinnedIds) {
      if (!nextPinnedIds.has(id)) {
        removedIds.push(id)
      }
    }

    if (addedIds.length === 0 && removedIds.length === 0) {
      return
    }

    // 若之前在展开/折叠动画过程中发生了置顶数据变更，先复位折叠态内联样式
    if (pinCollapseTimerRef.current || pinCollapseListenerCleanupRef.current) {
      clearCollapseAnimations()
      pinCollapseScrollOffsetRef.current = 0
      setPinCollapsePhase(null)
    }

    // 在置顶分组折叠状态下新置顶了对话：自动丝滑展开
    if (prev.pinnedCollapsed && pinnedCollapsed && addedIds.length > 0) {
      const pinnedSection = sections[0]?.key === PINNED_SESSION_GROUP ? sections[0] : null
      if (pinnedSection) {
        const rowsH = pinnedSection.sessions.length * rowHeight
        pinAnimHeightRef.current = Math.min(rowsH, Math.max(viewportHeight, 360))
        setPinnedCollapsed(false)
        setPinCollapsePhase('expanding')
        return
      }
    }

    clearFlipAnimations()

    const changedSet = new Set<string>([...addedIds, ...removedIds])
    const maxShift = Math.max(viewportHeight, 480)
    const maxHeroRange = Math.max(viewportHeight * 1.15, 520)

    type AnimatedTask = {
      el: HTMLElement
      transition: string
      endTransform: string
      endOpacity?: string
      isHero?: boolean
    }
    const tasks: AnimatedTask[] = []

    for (const [id, el] of rowElsRef.current) {
      const nextAbsTop = nextRowTops.get(id)
      if (nextAbsTop === undefined) {
        continue
      }
      const prevAbsTop = prev.rowTops.get(id)
      const isHero = changedSet.has(id)

      if (isHero) {
        el.style.zIndex = '15'
        el.setAttribute('data-pin-moving', 'true')

        if (prevAbsTop !== undefined) {
          const rawDy = prevAbsTop - prev.scrollTop - (nextAbsTop - nextScrollTop)
          if (Math.abs(rawDy) <= maxHeroRange) {
            if (Math.abs(rawDy) >= 0.5) {
              el.style.transform = `translate3d(0, ${rawDy}px, 0) scale(1.015)`
            } else {
              el.style.transform = 'translate3d(0, 0, 0) scale(1.015)'
            }
            el.style.willChange = 'transform'
            tasks.push({
              el,
              transition: `transform ${PIN_HERO_MS}ms ${PIN_EASING}`,
              endTransform: 'translate3d(0, 0, 0) scale(1)',
              isHero: true,
            })
          } else {
            const sign = rawDy >= 0 ? 1 : -1
            el.style.transform = `translate3d(0, ${sign * 72}px, 0) scale(0.985)`
            el.style.opacity = '0'
            el.style.willChange = 'transform, opacity'
            tasks.push({
              el,
              transition: `transform 280ms ${PIN_EASING}, opacity 220ms ease-out`,
              endTransform: 'translate3d(0, 0, 0) scale(1)',
              endOpacity: '1',
              isHero: true,
            })
          }
        } else {
          // 折叠状态下取消置顶、或者原本在可视区外的新增置顶项
          const fromTop = addedIds.includes(id) ? 36 : -48
          el.style.transform = `translate3d(0, ${fromTop}px, 0) scale(0.985)`
          el.style.opacity = '0'
          el.style.willChange = 'transform, opacity'
          tasks.push({
            el,
            transition: `transform 280ms ${PIN_EASING}, opacity 220ms ease-out`,
            endTransform: 'translate3d(0, 0, 0) scale(1)',
            endOpacity: '1',
            isHero: true,
          })
        }
        continue
      }

      if (prevAbsTop === undefined) {
        continue
      }
      const rawDy = prevAbsTop - prev.scrollTop - (nextAbsTop - nextScrollTop)
      if (Math.abs(rawDy) < 0.5) {
        continue
      }
      const dy = Math.max(-maxShift, Math.min(maxShift, rawDy))
      el.style.transform = `translate3d(0, ${dy}px, 0)`
      el.style.willChange = 'transform'
      tasks.push({
        el,
        transition: `transform ${PIN_REORDER_MS}ms ${PIN_EASING}`,
        endTransform: 'translate3d(0, 0, 0)',
      })
    }

    for (const [key, headerEl] of headerElsRef.current) {
      const nextSecTop = nextSectionTops.get(key)
      if (nextSecTop === undefined) {
        continue
      }
      const prevSecTop = prev.sectionTops.get(key)
      if (prevSecTop === undefined) {
        headerEl.style.transform = 'translate3d(0, -8px, 0)'
        headerEl.style.opacity = '0'
        headerEl.style.willChange = 'transform, opacity'
        tasks.push({
          el: headerEl,
          transition: `transform 240ms ${PIN_EASING}, opacity 200ms ease-out`,
          endTransform: 'translate3d(0, 0, 0)',
          endOpacity: '1',
        })
        continue
      }
      const prevVisual = Math.max(0, prevSecTop - prev.scrollTop)
      const nextVisual = Math.max(0, nextSecTop - nextScrollTop)
      const rawDy = prevVisual - nextVisual
      if (Math.abs(rawDy) < 0.5) {
        continue
      }
      const dy = Math.max(-maxShift, Math.min(maxShift, rawDy))
      headerEl.style.transform = `translate3d(0, ${dy}px, 0)`
      headerEl.style.willChange = 'transform'
      tasks.push({
        el: headerEl,
        transition: `transform ${PIN_REORDER_MS}ms ${PIN_EASING}`,
        endTransform: 'translate3d(0, 0, 0)',
      })
    }

    const dividerEl = pinnedDividerRef.current
    if (dividerEl && nextDividerTop !== null) {
      if (prev.dividerTop === null) {
        dividerEl.style.opacity = '0'
        dividerEl.style.willChange = 'opacity'
        tasks.push({
          el: dividerEl,
          transition: 'opacity 220ms ease-out',
          endTransform: '',
          endOpacity: '1',
        })
      } else {
        const rawDy = prev.dividerTop - prev.scrollTop - (nextDividerTop - nextScrollTop)
        if (Math.abs(rawDy) >= 0.5) {
          const dy = Math.max(-maxShift, Math.min(maxShift, rawDy))
          dividerEl.style.transform = `translate3d(0, ${dy}px, 0)`
          dividerEl.style.willChange = 'transform'
          tasks.push({
            el: dividerEl,
            transition: `transform ${PIN_REORDER_MS}ms ${PIN_EASING}`,
            endTransform: 'translate3d(0, 0, 0)',
          })
        }
      }
    }

    if (tasks.length === 0) {
      return
    }

    void listRef.current?.offsetHeight

    for (const task of tasks) {
      task.el.style.transition = task.transition
      if (task.endTransform) {
        task.el.style.transform = task.endTransform
      }
      if (task.endOpacity !== undefined) {
        task.el.style.opacity = task.endOpacity
      }
    }

    flipTimerRef.current = window.setTimeout(() => {
      flipTimerRef.current = 0
      clearFlipAnimations()
    }, PIN_HERO_MS + 60)
  }, [
    sections,
    rowHeight,
    headerHeight,
    dividerOffset,
    pinnedCollapsed,
    viewportHeight,
    clearCollapseAnimations,
    clearFlipAnimations,
  ])

  // Android 原生软键盘逐帧联动：键盘升起时跟手把下方重命名行托至键盘上方，收起时平滑回落零闪跳
  useEffect(() => {
    if (!mobile || !hasNativeImeMotion()) {
      return
    }
    let mode: 'idle' | 'opening' | 'settled' | 'closing' = 'idle'
    let closeStartRaise = 0
    let closeStartScrollTop = 0
    let closeTargetScrollTop = 0

    const clearPendingCleanup = () => {
      if (cleanupTimerRef.current) {
        window.clearTimeout(cleanupTimerRef.current)
        cleanupTimerRef.current = 0
      }
    }

    const ensurePadding = (raise: number) => {
      const needed = computeRequiredPadding(raise)
      if (needed > imePadRef.current) {
        setImePadding(needed)
      }
    }

    const unsubscribe = subscribeImeMotion((phase, ime) => {
      const list = listRef.current
      if (!list) {
        return
      }
      const editing = editingIdRef.current !== null

      if (phase === 'prepare') {
        if (!editing) {
          return
        }
        clearPendingCleanup()
        cancelSmoothScroll()
        if (ime.raise <= 0.5) {
          const predicted = getLastKnownImeRaiseCss()
          if (predicted > 0.5) {
            ensurePadding(predicted)
          }
          userTouchedRef.current = false
          mode = 'opening'
        }
        return
      }

      if (phase === 'start') {
        if (ime.opening) {
          if (!editing) {
            return
          }
          clearPendingCleanup()
          cancelSmoothScroll()
          hadImeVisibleRef.current = true
          userTouchedRef.current = false
          mode = 'opening'
          ensurePadding(Math.max(ime.targetRaise, ime.raise))
          alignImmediateForRaise(ime.raise)
          return
        }
        // 仅当目标高度归零（键盘真正收起）才进入回落，忽略切换表情/候选栏导致的微幅变矮
        if (ime.targetRaise <= 0.5 && (editing || imePadRef.current > 0.5)) {
          clearPendingCleanup()
          cancelSmoothScroll()
          mode = 'closing'
          const extraBottom = bottomSpacerRef.current?.offsetHeight ?? 0
          const naturalMax = Math.max(0, totalHeightRef.current + extraBottom - list.clientHeight)
          closeStartRaise = Math.max(ime.raise, ime.settled, 1)
          closeStartScrollTop = list.scrollTop
          closeTargetScrollTop = Math.min(closeStartScrollTop, naturalMax)
        } else if (editing) {
          mode = 'settled'
        }
        return
      }

      if (phase === 'progress') {
        if (mode === 'opening' && editing) {
          if (ime.raise > 0.5) {
            hadImeVisibleRef.current = true
          }
          ensurePadding(ime.raise)
          alignImmediateForRaise(ime.raise)
          return
        }
        if (mode === 'closing' && closeStartScrollTop > closeTargetScrollTop + 0.5) {
          const ratio = Math.min(1, Math.max(0, ime.raise / closeStartRaise))
          const nextTop =
            closeTargetScrollTop + (closeStartScrollTop - closeTargetScrollTop) * ratio
          list.scrollTop = nextTop
          updateScrollTop(list.scrollTop)
        }
        return
      }

      // phase === 'end'
      if (ime.raise > 0.5) {
        if (!editing) {
          return
        }
        clearPendingCleanup()
        hadImeVisibleRef.current = true
        ensurePadding(ime.raise)
        if (!userTouchedRef.current) {
          const target = computeTargetScrollTop(ime.raise)
          if (target !== null && Math.abs(target - list.scrollTop) > 0.5) {
            if (ime.smoothSettle) {
              smoothScrollTo(target, 180)
            } else {
              list.scrollTop = target
              updateScrollTop(list.scrollTop)
            }
          }
        }
        mode = 'settled'
        return
      }

      // 键盘彻底收起：若编辑态仍挂起（如用户点了系统收起键盘键），自动提交并退出编辑
      if (editing && hadImeVisibleRef.current) {
        hadImeVisibleRef.current = false
        commitEditingRef.current?.()
        const active = document.activeElement
        if (active instanceof HTMLElement && list.contains(active)) {
          active.blur()
        }
      }
      clearPendingCleanup()
      if (imePadRef.current > 0.5) {
        // 正常逐帧 closing 已把列表带回自然底部，此处直接落位撤掉占位，仅无动画突收时补平滑回落
        settlePaddingBackToNatural(mode !== 'closing' && ime.smoothSettle)
      }
      mode = 'idle'
      closeStartRaise = 0
      closeStartScrollTop = 0
      closeTargetScrollTop = 0
    })

    return () => {
      unsubscribe()
      clearPendingCleanup()
      cancelSmoothScroll()
      setImePadding(0)
    }
  }, [
    mobile,
    alignImmediateForRaise,
    cancelSmoothScroll,
    computeRequiredPadding,
    computeTargetScrollTop,
    setImePadding,
    settlePaddingBackToNatural,
    smoothScrollTo,
    updateScrollTop,
  ])

  // 进入/退出编辑态时的衔接处理：已开键盘立即平滑露出、退出编辑无键盘时安全清理底部留白
  useLayoutEffect(() => {
    if (!mobile) {
      return
    }
    if (cleanupTimerRef.current) {
      window.clearTimeout(cleanupTimerRef.current)
      cleanupTimerRef.current = 0
    }

    if (editingId !== null) {
      userTouchedRef.current = false
      if (hasNativeImeMotion()) {
        const ime = getImeMotionState()
        hadImeVisibleRef.current = ime.raise > 0.5 || (ime.animating && ime.opening)
        if (ime.raise > 0.5) {
          const needed = computeRequiredPadding(ime.raise)
          if (needed > imePadRef.current) {
            setImePadding(needed)
          }
          const target = computeTargetScrollTop(ime.raise)
          if (target !== null) {
            smoothScrollTo(target, 180)
          }
        } else {
          // 键盘尚未升起时，先确保条目本身不在底部 24px 渐隐遮罩内被半截裁切
          const target = computeTargetScrollTop(0)
          if (target !== null) {
            smoothScrollTo(target, 160)
          }
        }
      }
      return
    }

    hadImeVisibleRef.current = false
    if (hasNativeImeMotion() && imePadRef.current > 0.5) {
      const ime = getImeMotionState()
      if (!ime.animating && ime.raise <= 0.5) {
        settlePaddingBackToNatural(true)
      } else {
        // 正常由紧随其后的键盘收起动画逐帧回落；超时兜底防止偶发未触发收起时残留留白
        cleanupTimerRef.current = window.setTimeout(() => {
          cleanupTimerRef.current = 0
          const latest = getImeMotionState()
          if (editingIdRef.current === null && !latest.animating && latest.raise <= 0.5) {
            settlePaddingBackToNatural(true)
          }
        }, 520)
      }
    }
  }, [
    mobile,
    editingId,
    computeRequiredPadding,
    computeTargetScrollTop,
    setImePadding,
    settlePaddingBackToNatural,
    smoothScrollTo,
  ])

  // 非原生移动浏览器（Safari / Chrome 移动网页）：基于 visualViewport 把下方重命名行平滑滚到键盘上方
  useEffect(() => {
    if (!mobile || hasNativeImeMotion() || editingId === null) {
      return
    }
    const alignForViewport = () => {
      const list = listRef.current
      const bounds = editingBoundsRef.current
      if (!list || !bounds || userTouchedRef.current) {
        return
      }
      const vv = window.visualViewport
      const vvBottom = (vv?.offsetTop ?? 0) + (vv?.height ?? window.innerHeight)
      const listRect = list.getBoundingClientRect()
      const overlap = Math.max(0, listRect.bottom - vvBottom)
      const neededPad = overlap > 0 ? Math.ceil(overlap + EDIT_IME_GAP + EDIT_IME_EXTRA_PAD) : 0
      if (neededPad > imePadRef.current) {
        setImePadding(neededPad)
      }
      const visibleBottom = Math.min(
        vvBottom - EDIT_IME_GAP,
        listRect.bottom - LIST_BOTTOM_FADE_GUARD
      )
      const headerClearance = headerHeightRef.current + 8 * fontScaleRef.current
      const topGuardMax = Math.max(0, bounds.rowTop - headerClearance)
      const neededScrollTop = bounds.rowBottom - (visibleBottom - listRect.top)
      const target =
        bounds.rowTop - list.scrollTop < headerClearance
          ? topGuardMax
          : neededScrollTop > list.scrollTop
            ? Math.min(neededScrollTop, topGuardMax)
            : null
      if (target !== null && Math.abs(target - list.scrollTop) > 0.5) {
        smoothScrollTo(target, 180)
      }
    }

    const rafId = window.requestAnimationFrame(alignForViewport)
    const timer1 = window.setTimeout(alignForViewport, 140)
    const timer2 = window.setTimeout(alignForViewport, 320)
    window.visualViewport?.addEventListener('resize', alignForViewport)
    return () => {
      window.cancelAnimationFrame(rafId)
      window.clearTimeout(timer1)
      window.clearTimeout(timer2)
      window.visualViewport?.removeEventListener('resize', alignForViewport)
      if (imePadRef.current > 0.5) {
        settlePaddingBackToNatural(true)
      }
    }
  }, [mobile, editingId, setImePadding, settlePaddingBackToNatural, smoothScrollTo])

  useEffect(
    () => () => {
      window.clearTimeout(swallowResetTimerRef.current)
      window.clearTimeout(cleanupTimerRef.current)
      window.clearTimeout(scrollIdleTimerRef.current)
      window.cancelAnimationFrame(scrollRafRef.current)
      window.clearTimeout(pinCollapseTimerRef.current)
      pinCollapseListenerCleanupRef.current?.()
      pinCollapseListenerCleanupRef.current = null
      window.clearTimeout(flipTimerRef.current)
      cancelSmoothScroll()
    },
    [cancelSmoothScroll]
  )

  const handleTogglePinnedCollapsed = useCallback(() => {
    const pinnedSection = sectionsRef.current[0]
    if (!pinnedSection || pinnedSection.key !== PINNED_SESSION_GROUP) {
      return
    }
    cancelSmoothScroll()
    const list = listRef.current
    const currentScrollTop = list?.scrollTop ?? 0
    const rowsH = pinnedSection.sessions.length * rowHeight
    const resetListScrollTop = () => {
      if (list && currentScrollTop > 0) {
        window.cancelAnimationFrame(scrollRafRef.current)
        scrollRafRef.current = 0
        pendingScrollTopRef.current = 0
        list.scrollTop = 0
        updateScrollTop(0)
      }
    }
    if (prefersReducedMotion() || rowsH <= 0) {
      if (pinCollapsePhase === null) {
        clearCollapseAnimations()
      } else {
        cancelCollapseEndWatchers()
      }
      pinCollapseScrollOffsetRef.current = 0
      setPinCollapsePhase(null)
      setPinnedCollapsed((collapsed) => !collapsed)
      return
    }
    const maxAnimH = Math.max(viewportHeight, 360)
    // 若正在折叠中被用户再次点击，立即反转回展开状态（不提前清样式，由新周期 useLayoutEffect 原子接管）
    if (pinCollapsePhase === 'collapsing') {
      cancelCollapseEndWatchers()
      pinCollapseScrollOffsetRef.current = 0
      pinAnimHeightRef.current = Math.min(rowsH, maxAnimH)
      setPinnedCollapsed(false)
      setPinCollapsePhase('expanding')
      return
    }
    // 若正在展开中被用户再次点击，立即反转回收起状态（不提前清样式，由新周期 useLayoutEffect 原子接管）
    if (pinCollapsePhase === 'expanding') {
      cancelCollapseEndWatchers()
      const visibleRowsH = Math.max(0, rowsH - currentScrollTop)
      if (visibleRowsH <= 0) {
        resetListScrollTop()
        pinCollapseScrollOffsetRef.current = 0
        setPinnedCollapsed(true)
        setPinCollapsePhase(null)
        return
      }
      pinCollapseScrollOffsetRef.current = currentScrollTop
      pinAnimHeightRef.current = Math.min(visibleRowsH, maxAnimH)
      setPinnedCollapsed(true)
      setPinCollapsePhase('collapsing')
      return
    }
    if (pinnedCollapsed) {
      resetListScrollTop()
      pinCollapseScrollOffsetRef.current = 0
      pinAnimHeightRef.current = Math.min(rowsH, maxAnimH)
      setPinnedCollapsed(false)
      setPinCollapsePhase('expanding')
    } else {
      const visibleRowsH = Math.max(0, rowsH - currentScrollTop)
      if (visibleRowsH <= 0) {
        resetListScrollTop()
        pinCollapseScrollOffsetRef.current = 0
        setPinnedCollapsed(true)
        setPinCollapsePhase(null)
        return
      }
      pinCollapseScrollOffsetRef.current = currentScrollTop
      pinAnimHeightRef.current = Math.min(visibleRowsH, maxAnimH)
      setPinnedCollapsed(true)
      setPinCollapsePhase('collapsing')
    }
  }, [
    cancelCollapseEndWatchers,
    cancelSmoothScroll,
    clearCollapseAnimations,
    pinCollapsePhase,
    pinnedCollapsed,
    rowHeight,
    updateScrollTop,
    viewportHeight,
  ])

  const startEditing = useCallback((id: string) => {
    setEditingId(id)
  }, [])

  const endEditing = useCallback((id: string) => {
    setEditingId((previous) => (previous === id ? null : previous))
  }, [])

  const overscan = OVERSCAN_ROWS * rowHeight
  const top = Math.min(scroll.top, Math.max(0, totalHeight - viewportHeight))
  const from = Math.max(0, top - overscan)
  const to = top + viewportHeight + overscan

  return (
    <div className={styles.listWrap}>
      <div
        ref={listRef}
        className={styles.list}
        onScroll={(event) => {
          const list = event.currentTarget
          pendingScrollTopRef.current = list.scrollTop
          if (!scrollRafRef.current) {
            scrollRafRef.current = window.requestAnimationFrame(() => {
              scrollRafRef.current = 0
              updateScrollTop(pendingScrollTopRef.current)
            })
          }
          if (!isLowPerfTier()) {
            if (!list.hasAttribute('data-scrolling')) {
              list.setAttribute('data-scrolling', '')
            }
            window.clearTimeout(scrollIdleTimerRef.current)
            scrollIdleTimerRef.current = window.setTimeout(() => {
              list.removeAttribute('data-scrolling')
            }, 90)
          }
        }}
        onWheel={() => {
          if (editingIdRef.current !== null) {
            userTouchedRef.current = true
            cancelSmoothScroll()
          }
        }}
        onPointerDownCapture={(event) => {
          if (editingIdRef.current === null) {
            return
          }
          if (
            event.target instanceof Element &&
            event.target.closest('[data-session-rename-box]')
          ) {
            return
          }
          // 编辑态下点列表内其他区域只用于提交退出重命名，防止误切会话并关闭侧边栏
          outsideTapRef.current = {
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            moved: false,
          }
          swallowNextClickRef.current = true
          window.clearTimeout(swallowResetTimerRef.current)
          swallowResetTimerRef.current = window.setTimeout(() => {
            swallowNextClickRef.current = false
            outsideTapRef.current = null
            swallowResetTimerRef.current = 0
          }, 450)
        }}
        onPointerMoveCapture={(event) => {
          const tap = outsideTapRef.current
          if (!tap || tap.pointerId !== event.pointerId || tap.moved) {
            return
          }
          if (Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 8) {
            tap.moved = true
            userTouchedRef.current = true
            cancelSmoothScroll()
            swallowNextClickRef.current = false
          }
        }}
        onClickCapture={(event) => {
          if (!swallowNextClickRef.current) {
            return
          }
          swallowNextClickRef.current = false
          outsideTapRef.current = null
          window.clearTimeout(swallowResetTimerRef.current)
          swallowResetTimerRef.current = 0
          event.preventDefault()
          event.stopPropagation()
          commitEditingRef.current?.()
          const list = listRef.current
          const active = document.activeElement
          if (list && active instanceof HTMLElement && list.contains(active)) {
            active.blur()
          }
          if (mobile) {
            dismissKeyboard()
          }
        }}
      >
        <div className={styles.listTrack} style={{ height: totalHeight }}>
          {sections.map((section) => {
            const pinned = section.key === PINNED_SESSION_GROUP
            const current = scroll.sectionKey === section.key
            const visible = section.top < to && section.end > from
            const editing = editingPosition?.section === section ? editingPosition.index : -1
            if (!visible && editing === -1) {
              return null
            }
            const first = Math.max(0, Math.floor((from - section.rowsTop) / rowHeight))
            const last = Math.min(
              section.sessions.length,
              Math.ceil((to - section.rowsTop) / rowHeight)
            )
            const renderRow = (session: SessionSummary, index: number) => (
              <div
                key={session.id}
                ref={getRowRef(session.id)}
                className={styles.sessionRow}
                style={{
                  top: (pinned ? 0 : section.rowsTop - section.top) + index * rowHeight,
                }}
              >
                <SessionItem
                  session={session}
                  active={session.id === activeId}
                  mobile={mobile}
                  editing={session.id === editingId}
                  anyEditing={editingId !== null}
                  commitEditingRef={session.id === editingId ? commitEditingRef : undefined}
                  selected={selectedIds?.has(session.id)}
                  selectionPhase={selectionPhase}
                  selectionPending={selectionPending}
                  onToggleSelected={onToggleSelected}
                  onTogglePin={onTogglePin}
                  onManage={onManage}
                  onDelete={onDelete}
                  onStartEditing={startEditing}
                  onEndEditing={endEditing}
                />
              </div>
            )
            const keepPinnedRowsForCollapse = pinned && pinCollapsePhase === 'collapsing'
            const rowFrom = keepPinnedRowsForCollapse
              ? Math.max(0, Math.floor(pinCollapseScrollOffsetRef.current / rowHeight))
              : first
            const rowTo = keepPinnedRowsForCollapse
              ? Math.min(
                  section.sessions.length,
                  Math.ceil(
                    (pinCollapseScrollOffsetRef.current + pinAnimHeightRef.current) / rowHeight
                  ) + 1
                )
              : last
            const rows =
              (visible && !section.collapsed) || keepPinnedRowsForCollapse
                ? section.sessions
                    .slice(rowFrom, Math.max(rowFrom, rowTo))
                    .map((session, index) => renderRow(session, rowFrom + index))
                : []
            // 滚出可视范围后保留正在重命名的输入框及其 DOM 顺序。
            if (editing !== -1 && (!visible || editing < rowFrom || editing >= rowTo)) {
              const row = renderRow(section.sessions[editing], editing)
              if (editing < rowFrom) {
                rows.unshift(row)
              } else {
                rows.push(row)
              }
            }
            const showPinnedDivider =
              pinned && (!section.collapsed || pinCollapsePhase !== null) && sections.length > 1
            const pinnedClipHeight =
              pinned && pinCollapsePhase !== null
                ? pinAnimHeightRef.current
                : section.collapsed
                  ? 0
                  : section.sessions.length * rowHeight
            const pinnedDividerTop =
              keepPinnedRowsForCollapse
                ? section.rowsTop - section.top + pinAnimHeightRef.current + dividerOffset
                : section.end - section.top + dividerOffset
            return (
              <div
                key={section.key}
                ref={getSectionRef(section.key)}
                className={styles.section}
                style={{ top: section.top, height: section.end - section.top }}
              >
                <div
                  ref={getHeaderRef(section.key)}
                  className={styles.sectionHeader}
                  data-stuck={current && scroll.stuck ? 'true' : undefined}
                >
                  {pinned ? (
                    <button
                      type="button"
                      className={styles.pinnedSectionToggle}
                      aria-expanded={!visualCollapsed}
                      onClick={handleTogglePinnedCollapsed}
                    >
                      {visualCollapsed
                        ? t('sessionHistoryPinnedCount', { count: section.sessions.length })
                        : section.label}
                      <IconChevronDownOutline14 />
                    </button>
                  ) : (
                    section.label
                  )}
                  {selectedIds === null && current ? (
                    <IconButton
                      className={styles.sectionAction}
                      icon={<IconSelectListOutline16 />}
                      tooltip={t('managePinnedChats')}
                      tooltipPlacement="bottom"
                      disabled={selectionPending}
                      onClick={() => onManage()}
                    />
                  ) : null}
                </div>
                {pinned ? (
                  <div
                    ref={pinnedRowsClipRef}
                    className={styles.pinnedRowsClip}
                    style={{
                      top: section.rowsTop - section.top,
                      height: pinnedClipHeight,
                    }}
                  >
                    <div ref={pinnedRowsCurtainRef} className={styles.pinnedRowsCurtain}>
                      <div ref={pinnedRowsRef} className={styles.pinnedRows}>
                        {rows}
                      </div>
                    </div>
                  </div>
                ) : (
                  rows
                )}
                {showPinnedDivider ? (
                  <div
                    ref={pinnedDividerRef}
                    className={styles.pinnedDivider}
                    aria-hidden="true"
                    style={{ top: pinnedDividerTop }}
                  />
                ) : null}
              </div>
            )
          })}
        </div>
        {/* 悬浮纯头像模式下给列表最末项预留底部滚动空间，使最后一条会话可完整滑出左下角头像上方 */}
        {floatingBottom ? (
          <div ref={bottomSpacerRef} className={styles.listBottomSpacer} aria-hidden="true" />
        ) : null}
        {/* 移动端重命名软键盘动态底部占位：只增加可滚动高度，不改变滚动容器自身尺寸 */}
        <div ref={imeSpacerRef} aria-hidden="true" />
      </div>
    </div>
  )
})
