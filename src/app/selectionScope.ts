/**
 * 单消息选择边界控制：
 * 当用户在某条消息（[data-select-scope]）内长按、拖选或产生选区时，
 * 临时给根节点挂 data-select-scoped="true"、给当前消息挂 data-select-active="true"，
 * 借助 CSS 屏蔽页面其余非当前边界内容，使系统“全选”与选择手柄严格停留在单条消息内。
 *
 * 平时无激活选区时不触碰 DOM，保证普通点击与 120Hz 滚动零额外开销。
 */

const SCOPED_ATTR = 'data-select-scoped'
const SCOPE_SELECTOR = '[data-select-scope]'
const ACTIVE_ATTR = 'data-select-active'
const EDITABLE_SELECTOR = 'input, textarea, [contenteditable="true"]'
const RELEASE_DELAY_MS = 80

let activeScope: HTMLElement | null = null
let releaseTimer: number | null = null

const cancelRelease = () => {
  if (releaseTimer !== null) {
    window.clearTimeout(releaseTimer)
    releaseTimer = null
  }
}

const nodeToElement = (target: Node | EventTarget | null): Element | null => {
  if (target instanceof Element) {
    return target
  }
  if (target instanceof Node) {
    return target.parentElement
  }
  return null
}

const findScope = (target: Node | EventTarget | null): HTMLElement | null => {
  const el = nodeToElement(target)
  if (!el || el.closest(EDITABLE_SELECTOR)) {
    return null
  }
  return el.closest<HTMLElement>(SCOPE_SELECTOR)
}

const findSelectionScope = (selection: Selection | null): HTMLElement | null => {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return null
  }
  const anchorScope = findScope(selection.anchorNode)
  if (anchorScope) {
    return anchorScope
  }
  const focusScope = findScope(selection.focusNode)
  if (focusScope) {
    return focusScope
  }
  try {
    const range = selection.getRangeAt(0)
    const commonScope = findScope(range.commonAncestorContainer)
    if (commonScope) {
      return commonScope
    }
    if (activeScope && activeScope.isConnected && range.intersectsNode(activeScope)) {
      return activeScope
    }
  } catch {
    return null
  }
  return null
}

const lockScope = (scope: HTMLElement) => {
  cancelRelease()
  if (!scope.isConnected) {
    clearSelectionScope()
    return
  }
  if (activeScope === scope && document.documentElement.getAttribute(SCOPED_ATTR) === 'true') {
    return
  }
  if (activeScope && activeScope !== scope) {
    activeScope.removeAttribute(ACTIVE_ATTR)
  }
  activeScope = scope
  scope.setAttribute(ACTIVE_ATTR, 'true')
  document.documentElement.setAttribute(SCOPED_ATTR, 'true')
}

/** 立即解除当前消息选择边界锁定 */
export const clearSelectionScope = () => {
  cancelRelease()
  if (activeScope) {
    activeScope.removeAttribute(ACTIVE_ATTR)
    activeScope = null
  }
  if (typeof document !== 'undefined') {
    document.documentElement.removeAttribute(SCOPED_ATTR)
  }
}

const scheduleRelease = () => {
  cancelRelease()
  releaseTimer = window.setTimeout(() => {
    releaseTimer = null
    const scope = findSelectionScope(window.getSelection())
    if (scope && scope.isConnected) {
      lockScope(scope)
    } else {
      clearSelectionScope()
    }
  }, RELEASE_DELAY_MS)
}

/** 在应用根部挂载一次全局选择边界监听，返回清理函数 */
export const bindSelectionScope = (): (() => void) => {
  const onSelectStart = (event: Event) => {
    const scope = findScope(event.target)
    if (scope) {
      lockScope(scope)
      return
    }
    // Blink 执行 SelectAll 时会以 body 或祖先容器为 target 派发 selectstart，此时必须保留当前边界锁
    const el = nodeToElement(event.target)
    if (
      activeScope &&
      el &&
      el !== document.body &&
      el !== document.documentElement &&
      !el.contains(activeScope)
    ) {
      clearSelectionScope()
    }
  }

  const onContextMenu = (event: Event) => {
    const scope = findScope(event.target)
    if (scope) {
      lockScope(scope)
    }
  }

  const onSelectionChange = () => {
    if (activeScope && !activeScope.isConnected) {
      clearSelectionScope()
      return
    }
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      if (activeScope) {
        scheduleRelease()
      }
      return
    }
    const scope = findSelectionScope(selection)
    if (scope) {
      lockScope(scope)
    } else if (activeScope) {
      clearSelectionScope()
    }
  }

  const onOutsideEngage = (event: Event) => {
    if (!activeScope) {
      return
    }
    if (!activeScope.isConnected) {
      clearSelectionScope()
      return
    }
    const el = nodeToElement(event.target)
    if (!el || !activeScope.contains(el)) {
      // 用户点击或长按当前消息之外的区域时立即同步解锁，避免下次长按其他消息需要点两次
      clearSelectionScope()
    }
  }

  const onFocusIn = (event: FocusEvent) => {
    if (!activeScope) {
      return
    }
    const el = nodeToElement(event.target)
    if (!el || el.closest(EDITABLE_SELECTOR) || !activeScope.contains(el)) {
      clearSelectionScope()
    }
  }

  document.addEventListener('selectstart', onSelectStart, true)
  document.addEventListener('contextmenu', onContextMenu, true)
  document.addEventListener('selectionchange', onSelectionChange)
  document.addEventListener('focusin', onFocusIn, true)

  const usePointer = typeof window !== 'undefined' && 'PointerEvent' in window
  if (usePointer) {
    document.addEventListener('pointerdown', onOutsideEngage, { capture: true, passive: true })
  } else {
    document.addEventListener('touchstart', onOutsideEngage, { capture: true, passive: true })
    document.addEventListener('mousedown', onOutsideEngage, { capture: true, passive: true })
  }

  return () => {
    document.removeEventListener('selectstart', onSelectStart, true)
    document.removeEventListener('contextmenu', onContextMenu, true)
    document.removeEventListener('selectionchange', onSelectionChange)
    document.removeEventListener('focusin', onFocusIn, true)
    if (usePointer) {
      document.removeEventListener('pointerdown', onOutsideEngage, true)
    } else {
      document.removeEventListener('touchstart', onOutsideEngage, true)
      document.removeEventListener('mousedown', onOutsideEngage, true)
    }
    clearSelectionScope()
  }
}
