import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'

/** 窄于 768px 按移动端布局 */
const query = window.matchMedia('not all and (min-width: 768px)')

const subscribe = (onChange: () => void) => {
  if (typeof query.addEventListener === 'function') {
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }
  query.addListener(onChange)
  return () => query.removeListener(onChange)
}

export const useIsMobile = () => useSyncExternalStore(subscribe, () => query.matches)

const hasScrollableAncestor = (target: EventTarget | null): boolean => {
  for (
    let element = target instanceof Element ? target : null;
    element && element !== document.body;
    element = element.parentElement
  ) {
    const style = getComputedStyle(element)
    const scrollsY =
      /auto|scroll/.test(style.overflowY) && element.scrollHeight > element.clientHeight
    const scrollsX =
      /auto|scroll/.test(style.overflowX) && element.scrollWidth > element.clientWidth
    if (scrollsY || scrollsX) {
      return true
    }
  }
  return false
}

/** 阻止移动端整页滚动，关闭双指缩放，保留内部区域的单指滚动。 */
export const usePreventPageScroll = (enabled: boolean) => {
  useEffect(() => {
    if (!enabled) {
      return
    }
    // Android 原生 WebView 宿主已通过 setSupportZoom(false)、viewport meta 与根容器 overflow: hidden/clip
    // 锁死整页滚动；跳过全局 non-passive touchmove 监听器，避免每次滑屏阻塞合成线程等待 JS。
    if ((window as Window & { AndroidHost?: unknown }).AndroidHost) {
      return
    }
    let gestureCanScroll = false
    const onTouchStart = (event: TouchEvent) => {
      gestureCanScroll = event.touches.length === 1 && hasScrollableAncestor(event.target)
    }
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length > 1 || !gestureCanScroll) {
        event.preventDefault()
      }
    }
    const onTouchReset = () => {
      gestureCanScroll = false
    }
    document.addEventListener('touchstart', onTouchStart, { passive: true })
    document.addEventListener('touchmove', onTouchMove, { passive: false })
    document.addEventListener('touchend', onTouchReset, { passive: true })
    document.addEventListener('touchcancel', onTouchReset, { passive: true })
    return () => {
      document.removeEventListener('touchstart', onTouchStart)
      document.removeEventListener('touchmove', onTouchMove)
      document.removeEventListener('touchend', onTouchReset)
      document.removeEventListener('touchcancel', onTouchReset)
    }
  }, [enabled])
}

/** 移动端页面跟随视觉视口，键盘弹出后顶栏和输入框仍留在可见区域。 */
export const useMobileViewport = (enabled: boolean) => {
  const frameRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const frame = frameRef.current
    if (!enabled || !frame) {
      return
    }
    const viewport = window.visualViewport
    const hasNativeHost = Boolean((window as Window & { AndroidHost?: unknown }).AndroidHost)
    // Android 原生层保持 WebView 全屏物理尺寸，通过 WindowInsetsAnimation 经 imeMotion
    // 驱动局部纯 GPU transform，跳过 JS 改写 --app-viewport-height 以避免与原生错帧回弹。
    if (hasNativeHost) {
      return
    }
    const inputSelector = 'textarea, input:not([type="file"])'
    let animationFrame = 0
    let baseWidth = window.innerWidth
    let baseHeight = viewport?.height ?? window.innerHeight
    const reset = () => {
      frame.style.removeProperty('--app-viewport-height')
      frame.style.removeProperty('--app-viewport-top')
      delete document.documentElement.dataset.imeOpen
    }
    const update = () => {
      // 浏览器强制缩放时，不把视觉视口的变化误判为键盘高度变化。
      if (viewport && viewport.scale !== 1) {
        return
      }
      const width = window.innerWidth
      const height = viewport?.height ?? window.innerHeight
      if (Math.abs(width - baseWidth) > 20 || height > baseHeight) {
        baseWidth = width
        baseHeight = height
      }
      // 失焦后直接恢复 CSS 的全高布局，不等 Safari 收键盘后的 resize。
      if (!document.activeElement?.matches(inputSelector)) {
        reset()
        return
      }
      frame.style.setProperty('--app-viewport-height', `${height}px`)
      frame.style.setProperty('--app-viewport-top', `${viewport?.offsetTop ?? 0}px`)
      if (baseHeight - height > 80) {
        document.documentElement.dataset.imeOpen = 'true'
      } else {
        delete document.documentElement.dataset.imeOpen
      }
    }
    const scheduleFrame = () => {
      cancelAnimationFrame(animationFrame)
      animationFrame = requestAnimationFrame(update)
    }
    const schedule = () => {
      // 先同步跟上键盘动画，下一帧再校准 Safari 延迟更新的视口读数。
      update()
      scheduleFrame()
    }
    const onFocusIn = () => {
      if (document.activeElement?.matches(inputSelector)) {
        schedule()
      }
    }

    update()
    viewport?.addEventListener('resize', schedule)
    viewport?.addEventListener('scroll', schedule)
    window.addEventListener('resize', schedule)
    document.addEventListener('focusin', onFocusIn)
    // 等点击和焦点切换完成，避免按钮移动、或切换输入框时短暂恢复全高。
    document.addEventListener('focusout', scheduleFrame)
    return () => {
      cancelAnimationFrame(animationFrame)
      viewport?.removeEventListener('resize', schedule)
      viewport?.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('focusout', scheduleFrame)
      reset()
    }
  }, [enabled])

  return frameRef
}
