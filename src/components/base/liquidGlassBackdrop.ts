/**
 * 通用液态玻璃背景采样工具：
 * 为基于 WebGL2 的玻璃控件从真实 DOM 源区域绘制下层表面底色、卡片、文字占位与同源图片，
 * 以便着色器对真实内容进行边缘折射与磨砂采样。
 */
import {
  drawRoundRect,
  parseCssColorToRgb,
  type GlassThemeName,
  type GlassTokens,
} from './liquidGlassControlRuntime.js'

const MAX_BACKDROP_NODES = 48

export const isTransparentColor = (color: string): boolean => {
  if (!color || color === 'transparent') {
    return true
  }
  const rgbaMatch = /rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)/i.exec(color)
  if (rgbaMatch) {
    return Number(rgbaMatch[1]) < 0.02
  }
  return /\/\s*0(?:\.0+)?\s*\)/.test(color)
}

export const resolveAncestorSurfaceColor = (el: HTMLElement | null, fallback: string): string => {
  let cursor = el?.parentElement ?? null
  while (cursor) {
    const bg = getComputedStyle(cursor).backgroundColor
    if (!isTransparentColor(bg)) {
      return bg
    }
    cursor = cursor.parentElement
  }
  return fallback
}

const getNodeEffectiveOpacity = (el: HTMLElement, root: HTMLElement): number => {
  let opacity = 1
  let cursor: HTMLElement | null = el
  while (cursor && cursor !== root) {
    if (cursor.getAttribute('aria-hidden') === 'true' || cursor.hasAttribute('inert')) {
      return 0
    }
    const style = getComputedStyle(cursor)
    if (style.display === 'none' || style.visibility === 'hidden') {
      return 0
    }
    const selfOpacity = Number(style.opacity)
    if (!Number.isNaN(selfOpacity)) {
      opacity *= selfOpacity
    }
    if (opacity < 0.05) {
      return 0
    }
    cursor = cursor.parentElement
  }
  return opacity
}

const isCanvasSafeImage = (img: HTMLImageElement): boolean => {
  const src = img.currentSrc || img.getAttribute('src') || ''
  if (!src) {
    return false
  }
  if (src.startsWith('data:') || src.startsWith('blob:')) {
    return true
  }
  if (img.crossOrigin === 'anonymous' || img.crossOrigin === 'use-credentials') {
    return true
  }
  if (window.location.protocol === 'file:' && src.startsWith('file:')) {
    return true
  }
  try {
    const resolved = new URL(src, window.location.href)
    return resolved.origin !== 'null' && resolved.origin === window.location.origin
  } catch {
    return false
  }
}

export interface DrawBackdropRegionOptions {
  bg: CanvasRenderingContext2D
  host: HTMLElement
  width: number
  height: number
  padX: number
  padTop: number
  padBottom: number
  sourceEl: HTMLElement | null
  tokens: GlassTokens
  theme: GlassThemeName
}

export const drawBackdropRegion = ({
  bg,
  host,
  width,
  height,
  padX,
  padTop,
  padBottom,
  sourceEl,
  tokens,
  theme,
}: DrawBackdropRegionOptions): void => {
  const totalW = width + padX * 2
  const totalH = height + padTop + padBottom
  const baseSurface = resolveAncestorSurfaceColor(host, tokens.surface)
  bg.fillStyle = baseSurface
  bg.fillRect(0, 0, totalW, totalH)

  // 无真实下层采样源时绘制极轻冷暖环境光晕，让边缘折射呈现玻璃立体轮廓
  if (!sourceEl) {
    const rgb = parseCssColorToRgb(baseSurface)
    const isDark =
      theme === 'dark' || (rgb ? 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2] < 0.4 : false)
    const warmGrad = bg.createLinearGradient(0, 0, totalW, totalH)
    warmGrad.addColorStop(0, isDark ? 'rgba(92, 138, 255, 0.08)' : 'rgba(57, 100, 254, 0.05)')
    warmGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0)')
    warmGrad.addColorStop(1, isDark ? 'rgba(130, 175, 255, 0.06)' : 'rgba(99, 132, 214, 0.045)')
    bg.fillStyle = warmGrad
    bg.fillRect(0, 0, totalW, totalH)
    return
  }

  const hostRect = host.getBoundingClientRect()
  const regionLeft = hostRect.left - padX
  const regionTop = hostRect.top - padTop
  const regionRight = regionLeft + totalW
  const regionBottom = regionTop + totalH

  bg.save()
  bg.translate(padX - hostRect.left, padTop - hostRect.top)

  const candidates = sourceEl.querySelectorAll<HTMLElement>(
    'div, section, article, button, a, li, img, svg, p, span, h1, h2, h3'
  )
  let drawn = 0
  for (let i = 0; i < candidates.length && drawn < MAX_BACKDROP_NODES; i++) {
    const el = candidates[i]
    if (el === host || host.contains(el) || el.contains(host) || el.hasAttribute('data-glass-skip')) {
      continue
    }
    const r = el.getBoundingClientRect()
    if (
      r.width < 4 ||
      r.height < 4 ||
      r.right <= regionLeft ||
      r.left >= regionRight ||
      r.bottom <= regionTop ||
      r.top >= regionBottom
    ) {
      continue
    }
    const effectiveOpacity = getNodeEffectiveOpacity(el, sourceEl)
    if (effectiveOpacity < 0.05) {
      continue
    }

    const cs = getComputedStyle(el)
    if (
      el instanceof HTMLImageElement &&
      el.complete &&
      el.naturalWidth > 0 &&
      el.naturalHeight > 0 &&
      isCanvasSafeImage(el)
    ) {
      const nw = el.naturalWidth
      const nh = el.naturalHeight
      const radius = parseFloat(cs.borderTopLeftRadius) || 0
      bg.save()
      if (effectiveOpacity < 0.999) {
        bg.globalAlpha *= effectiveOpacity
      }
      if (radius > 0.5) {
        drawRoundRect(bg, r.left, r.top, r.width, r.height, radius)
        bg.clip()
      } else {
        bg.beginPath()
        bg.rect(r.left, r.top, r.width, r.height)
        bg.clip()
      }
      let dx = r.left
      let dy = r.top
      let dw = r.width
      let dh = r.height
      if (cs.objectFit === 'cover' || cs.objectFit === 'contain') {
        const scale =
          cs.objectFit === 'cover'
            ? Math.max(r.width / nw, r.height / nh)
            : Math.min(r.width / nw, r.height / nh)
        dw = nw * scale
        dh = nh * scale
        dx = r.left + (r.width - dw) * 0.5
        dy = r.top + (r.height - dh) * 0.5
      }
      try {
        bg.drawImage(el, dx, dy, dw, dh)
        drawn++
      } catch {
        // 忽略无法安全绘制到纹理的图片异常
      }
      bg.restore()
      continue
    }

    const hasBg = !isTransparentColor(cs.backgroundColor)
    const bw = cs.borderTopStyle !== 'none' ? parseFloat(cs.borderTopWidth) || 0 : 0
    const hasBorder = bw > 0 && !isTransparentColor(cs.borderTopColor)
    const tagUpper = el.tagName.toUpperCase()
    const isTextLeaf =
      tagUpper === 'P' ||
      tagUpper === 'SPAN' ||
      tagUpper === 'SVG' ||
      tagUpper === 'H1' ||
      tagUpper === 'H2' ||
      tagUpper === 'H3'

    if (hasBg || hasBorder) {
      const radius = parseFloat(cs.borderTopLeftRadius) || 0
      bg.save()
      if (effectiveOpacity < 0.999) {
        bg.globalAlpha *= effectiveOpacity
      }
      drawRoundRect(bg, r.left, r.top, r.width, r.height, radius)
      if (hasBg) {
        bg.fillStyle = cs.backgroundColor
        bg.fill()
      }
      if (hasBorder) {
        bg.strokeStyle = cs.borderTopColor
        bg.lineWidth = Math.min(bw, 2)
        bg.stroke()
      }
      bg.restore()
      drawn++
    } else if (isTextLeaf && r.height <= 42 && r.width >= 12) {
      const alpha = (tagUpper === 'SVG' ? 0.24 : 0.14) * effectiveOpacity
      const parsed = parseCssColorToRgb(cs.color)
      if (parsed) {
        bg.fillStyle = `rgba(${Math.round(parsed[0] * 255)}, ${Math.round(parsed[1] * 255)}, ${Math.round(parsed[2] * 255)}, ${alpha.toFixed(3)})`
        const barH = Math.min(r.height * 0.52, 10)
        drawRoundRect(bg, r.left, r.top + (r.height - barH) / 2, r.width, barH, barH / 2)
        bg.fill()
        drawn++
      }
    }
  }

  bg.restore()
}
