import { createElement, type CSSProperties, type ReactNode } from 'react'

export type ContentSegment =
  | { type: 'markdown'; content: string }
  | { type: 'html'; content: string }

export interface SplitMarkdownHtmlResult {
  segments: ContentSegment[]
  sharedStyles: string[]
}

export interface SanitizedShadowHtml {
  styles: string[]
  bodyClassName: string
  bodyStyle: string
  fragment: DocumentFragment
}

export type InlineHtmlToken =
  | { kind: 'br' }
  | { kind: 'wbr' }
  | { kind: 'comment' }
  | { kind: 'close'; tagName: string }
  | {
      kind: 'open' | 'void'
      tagName: string
      reactTag: string
      props: Record<string, unknown>
    }
  | { kind: 'raw_text'; text: string }
  | { kind: 'drop' }

const ALWAYS_BLOCK_HTML_TAGS = new Set([
  'html',
  'head',
  'body',
  'style',
  'script',
  'svg',
  'canvas',
])

const CONTAINER_BLOCK_HTML_TAGS = new Set([
  'div',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'nav',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'details',
  'summary',
  'figure',
  'figcaption',
  'form',
  'fieldset',
  'center',
  'video',
  'audio',
  'blockquote',
  'ul',
  'ol',
  'dl',
  'pre',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'hr',
])

const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])

const RAW_TEXT_HTML_TAGS = new Set(['style', 'script'])

const FORBIDDEN_ELEMENTS = new Set([
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'base',
  'meta',
  'link',
  'title',
  'noscript',
])

const SAFE_HTML_TAGS = new Set([
  'a',
  'abbr',
  'address',
  'article',
  'aside',
  'audio',
  'b',
  'bdi',
  'bdo',
  'blockquote',
  'br',
  'button',
  'caption',
  'center',
  'cite',
  'code',
  'col',
  'colgroup',
  'data',
  'dd',
  'del',
  'details',
  'dfn',
  'div',
  'dl',
  'dt',
  'em',
  'fieldset',
  'figcaption',
  'figure',
  'font',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'i',
  'img',
  'input',
  'ins',
  'kbd',
  'label',
  'legend',
  'li',
  'main',
  'mark',
  'menu',
  'meter',
  'nav',
  'ol',
  'optgroup',
  'option',
  'output',
  'p',
  'picture',
  'pre',
  'progress',
  'q',
  'rp',
  'rt',
  'ruby',
  's',
  'samp',
  'section',
  'select',
  'small',
  'source',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'time',
  'tr',
  'track',
  'u',
  'ul',
  'var',
  'video',
  'wbr',
])

const SAFE_SVG_TAGS = new Set([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'textPath',
  'defs',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'mask',
  'pattern',
  'use',
  'symbol',
  'view',
  'desc',
  'filter',
  'feBlend',
  'feColorMatrix',
  'feComponentTransfer',
  'feComposite',
  'feConvolveMatrix',
  'feDiffuseLighting',
  'feDisplacementMap',
  'feDropShadow',
  'feFlood',
  'feFuncA',
  'feFuncB',
  'feFuncG',
  'feFuncR',
  'feGaussianBlur',
  'feImage',
  'feMerge',
  'feMergeNode',
  'feMorphology',
  'feOffset',
  'feSpecularLighting',
  'feTile',
  'feTurbulence',
  'animate',
  'animateTransform',
  'animateMotion',
  'mpath',
  'set',
])

const SAFE_SVG_TAGS_LOWER = new Set(Array.from(SAFE_SVG_TAGS, (tag) => tag.toLowerCase()))

const INLINE_SAFE_TAGS = new Set([
  'span',
  'font',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'del',
  'ins',
  'mark',
  'small',
  'sub',
  'sup',
  'ruby',
  'rt',
  'rp',
  'kbd',
  'abbr',
  'cite',
  'q',
  'time',
  'code',
  'var',
  'samp',
  'a',
  'bdi',
  'bdo',
  'img',
  'wbr',
  'hr',
])

const SAFE_HTML_ATTRS = new Set([
  'class',
  'id',
  'style',
  'title',
  'lang',
  'dir',
  'role',
  'hidden',
  'tabindex',
  'open',
  'colspan',
  'rowspan',
  'headers',
  'scope',
  'align',
  'valign',
  'width',
  'height',
  'alt',
  'src',
  'poster',
  'controls',
  'loop',
  'muted',
  'preload',
  'playsinline',
  'href',
  'type',
  'value',
  'min',
  'max',
  'low',
  'high',
  'optimum',
  'checked',
  'disabled',
  'readonly',
  'name',
  'for',
  'start',
  'reversed',
  'datetime',
  'cite',
  'color',
  'size',
  'face',
  'border',
  'cellpadding',
  'cellspacing',
  'bgcolor',
])

const SAFE_SVG_ATTRS = new Set([
  'class',
  'id',
  'style',
  'viewbox',
  'xmlns',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'dx',
  'dy',
  'd',
  'points',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'stroke-opacity',
  'opacity',
  'transform',
  'transform-origin',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'patternunits',
  'patterntransform',
  'clippathunits',
  'maskunits',
  'offset',
  'stop-color',
  'stop-opacity',
  'preserveaspectratio',
  'text-anchor',
  'dominant-baseline',
  'alignment-baseline',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'letter-spacing',
  'clip-path',
  'mask',
  'filter',
  'href',
  'xlink:href',
  'marker-start',
  'marker-mid',
  'marker-end',
  'in',
  'in2',
  'result',
  'stddeviation',
  'mode',
  'type',
  'values',
  'operator',
  'k1',
  'k2',
  'k3',
  'k4',
  'flood-color',
  'flood-opacity',
  'attributename',
  'attributetype',
  'from',
  'to',
  'by',
  'begin',
  'dur',
  'end',
  'repeatcount',
  'repeatdur',
  'calcmode',
  'keysplines',
  'keytimes',
  'path',
  'rotatemode',
  'rotate',
])

const FONT_SIZE_MAP: Record<string, string> = {
  '1': '10px',
  '2': '13px',
  '3': '16px',
  '4': '18px',
  '5': '24px',
  '6': '32px',
  '7': '48px',
}

const stripCssComments = (value: string): string => value.replace(/\/\*[\s\S]*?\*\//g, '')

const hasDangerousCssValue = (value: string): boolean => {
  const normalized = stripCssComments(value).replace(/\s+/g, '')
  return /expression\s*\(|-moz-binding\s*:|behavior\s*:|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html/i.test(
    normalized
  )
}

/** 净化内联 style 属性：剥离危险表达式并将 position: fixed 降级为 absolute */
export const sanitizeInlineCss = (rawStyle: string): string => {
  if (!rawStyle || hasDangerousCssValue(rawStyle)) {
    return rawStyle
      ? rawStyle
          .split(';')
          .map((decl) => decl.trim())
          .filter((decl) => decl && !hasDangerousCssValue(decl))
          .map((decl) =>
            decl.replace(/^position\s*:\s*fixed(\s*!important)?$/i, 'position: absolute$1')
          )
          .join('; ')
      : ''
  }
  return rawStyle.replace(
    /(^|;|\s)position\s*:\s*fixed(\s*!important)?(?=\s*;|\s*$)/gi,
    '$1position: absolute$2'
  )
}

const replaceRootTokensInSelector = (selector: string): string => {
  let out = ''
  let i = 0
  let quote: string | null = null
  let bracketDepth = 0

  while (i < selector.length) {
    const ch = selector[i]
    if (quote) {
      out += ch
      if (ch === '\\' && i + 1 < selector.length) {
        out += selector[i + 1]
        i += 2
        continue
      }
      if (ch === quote) {
        quote = null
      }
      i += 1
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      out += ch
      i += 1
      continue
    }
    if (ch === '[') {
      bracketDepth += 1
      out += ch
      i += 1
      continue
    }
    if (ch === ']' && bracketDepth > 0) {
      bracketDepth -= 1
      out += ch
      i += 1
      continue
    }
    if (bracketDepth > 0) {
      out += ch
      i += 1
      continue
    }
    if (selector.slice(i, i + 5).toLowerCase() === ':root') {
      const prev = i > 0 ? selector[i - 1] : ''
      const next = selector[i + 5] ?? ''
      if (!/[a-zA-Z0-9_-]/.test(prev) && !/[a-zA-Z0-9_-]/.test(next)) {
        out += '.ds-html-body'
        i += 5
        continue
      }
    }
    if (selector.slice(i, i + 4).toLowerCase() === 'html' || selector.slice(i, i + 4).toLowerCase() === 'body') {
      const prev = i > 0 ? selector[i - 1] : ''
      const next = selector[i + 4] ?? ''
      if (!/[a-zA-Z0-9_.-]/.test(prev) && prev !== '#' && !/[a-zA-Z0-9_-]/.test(next)) {
        out += '.ds-html-body'
        i += 4
        continue
      }
    }
    out += ch
    i += 1
  }
  return out
}

const stripDangerousDeclarations = (block: string): string => {
  return block
    .replace(/@import\b[^;]*(?:;|$)/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, 'none')
    .replace(/(?:javascript|vbscript)\s*:[^;)"']*/gi, 'about:blank')
    .replace(/data\s*:\s*text\/html[^;)"']*/gi, 'about:blank')
    .replace(/-moz-binding\s*:[^;]*(?:;|$)/gi, '')
    .replace(/behavior\s*:[^;]*(?:;|$)/gi, '')
    .replace(/(\bposition\s*:\s*)fixed(\s*!important)?/gi, '$1absolute$2')
}

/**
 * 净化 CSS 并重写根选择器：
 * - 移除 @import、expression()、javascript:、-moz-binding、behavior
 * - 将 position: fixed 降级为 position: absolute
 * - 仅在选择器位置把 html / body / :root 映射为 .ds-html-body
 */
export const sanitizeAndScopeCss = (rawCss: string): string => {
  if (!rawCss.trim()) {
    return ''
  }

  let cleaned = ''
  let i = 0
  let quote: string | null = null
  let inComment = false
  let braceDepth = 0
  let selectorBuf = ''
  let blockBuf = ''
  const atRuleStack: Array<{ isKeyframes: boolean; depth: number }> = []

  const flushSelector = () => {
    const insideKeyframes = atRuleStack.some((item) => item.isKeyframes)
    const stripped = selectorBuf.replace(/@import\b[^;]*(?:;|$)/gi, '')
    cleaned += insideKeyframes ? stripped : replaceRootTokensInSelector(stripped)
    selectorBuf = ''
  }

  const flushBlock = () => {
    cleaned += stripDangerousDeclarations(blockBuf)
    blockBuf = ''
  }

  while (i < rawCss.length) {
    const ch = rawCss[i]
    const next = rawCss[i + 1] ?? ''

    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false
        i += 2
        continue
      }
      i += 1
      continue
    }

    if (quote) {
      if (braceDepth === 0) {
        selectorBuf += ch
      } else {
        blockBuf += ch
      }
      if (ch === '\\' && i + 1 < rawCss.length) {
        if (braceDepth === 0) {
          selectorBuf += next
        } else {
          blockBuf += next
        }
        i += 2
        continue
      }
      if (ch === quote) {
        quote = null
      }
      i += 1
      continue
    }

    if (ch === '/' && next === '*') {
      inComment = true
      i += 2
      continue
    }

    if (ch === '"' || ch === "'") {
      quote = ch
      if (braceDepth === 0) {
        selectorBuf += ch
      } else {
        blockBuf += ch
      }
      i += 1
      continue
    }

    if (ch === '{') {
      const selTrim = selectorBuf.trim()
      const isAtRule = selTrim.startsWith('@')
      const isKeyframes = /^@(?:-\w+-)?keyframes\b/i.test(selTrim)
      if (braceDepth === 0) {
        flushSelector()
      } else {
        flushBlock()
      }
      cleaned += '{'
      braceDepth += 1
      if (isAtRule) {
        atRuleStack.push({ isKeyframes, depth: braceDepth })
      }
      i += 1
      continue
    }

    if (ch === '}') {
      if (braceDepth > 0) {
        flushBlock()
        const top = atRuleStack[atRuleStack.length - 1]
        if (top && top.depth === braceDepth) {
          atRuleStack.pop()
        }
        braceDepth -= 1
      } else {
        flushSelector()
      }
      cleaned += '}'
      i += 1
      continue
    }

    if (braceDepth === 0) {
      if (ch === ';') {
        selectorBuf += ch
        flushSelector()
      } else {
        selectorBuf += ch
      }
    } else {
      blockBuf += ch
    }
    i += 1
  }

  if (selectorBuf) {
    flushSelector()
  }
  if (blockBuf) {
    flushBlock()
  }
  return cleaned.trim()
}

const stripControlAndWhitespace = (value: string): string => {
  let result = ''
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f || /\s/.test(value[i])) {
      continue
    }
    result += value[i]
  }
  return result
}

const isSafeHref = (url: string, allowOnlyFragment: boolean): string | null => {
  const trimmed = url.trim()
  if (!trimmed) {
    return null
  }
  if (trimmed.startsWith('#')) {
    return trimmed
  }
  if (allowOnlyFragment) {
    return null
  }
  const normalized = stripControlAndWhitespace(trimmed)
  if (/^(?:javascript|vbscript|data):/i.test(normalized)) {
    return null
  }
  if (/^mailto:/i.test(normalized) || /^https?:\/\//i.test(normalized)) {
    return trimmed
  }
  return null
}

const isSafeMediaSrc = (url: string): string | null => {
  const trimmed = url.trim()
  if (!trimmed) {
    return null
  }
  const normalized = stripControlAndWhitespace(trimmed)
  if (/^data:image\/(?:png|jpe?g|gif|webp|bmp|avif|svg\+xml);/i.test(normalized)) {
    return trimmed
  }
  if (/^https?:\/\//i.test(normalized)) {
    return trimmed
  }
  return null
}

const extractFontStyleDeclarations = (el: Element): string => {
  const parts: string[] = []
  const color = el.getAttribute('color')
  if (color && !hasDangerousCssValue(color)) {
    parts.push(`color: ${color.trim()}`)
  }
  const size = el.getAttribute('size')
  if (size && FONT_SIZE_MAP[size.trim()]) {
    parts.push(`font-size: ${FONT_SIZE_MAP[size.trim()]}`)
  }
  const face = el.getAttribute('face')
  if (face && !hasDangerousCssValue(face)) {
    parts.push(`font-family: ${face.trim()}`)
  }
  return parts.join('; ')
}

const cloneSanitizedNode = (node: Node, doc: Document, insideSvg: boolean): Node | null => {
  if (node.nodeType === 3) {
    return doc.createTextNode(node.textContent ?? '')
  }
  if (node.nodeType !== 1) {
    return null
  }
  const el = node as Element
  const rawTag = el.tagName
  const tagLower = rawTag.toLowerCase()

  if (FORBIDDEN_ELEMENTS.has(tagLower) || tagLower === 'style') {
    return null
  }

  const isSvgRoot = tagLower === 'svg'
  const isSvgContext = insideSvg || isSvgRoot

  if (isSvgContext) {
    if (!SAFE_SVG_TAGS_LOWER.has(tagLower)) {
      return null
    }
  } else if (!SAFE_HTML_TAGS.has(tagLower)) {
    // 非危险未知标签保留内部安全文本/子元素，避免丢失文字内容
    const frag = doc.createDocumentFragment()
    for (const child of Array.from(el.childNodes)) {
      const sanitizedChild = cloneSanitizedNode(child, doc, false)
      if (sanitizedChild) {
        frag.appendChild(sanitizedChild)
      }
    }
    return frag
  }

  const targetTag = tagLower === 'font' ? 'span' : isSvgContext ? rawTag : tagLower
  const outEl = isSvgContext
    ? doc.createElementNS('http://www.w3.org/2000/svg', targetTag)
    : doc.createElement(targetTag)

  const allowedAttrs = isSvgContext ? SAFE_SVG_ATTRS : SAFE_HTML_ATTRS

  let combinedStyle = ''
  if (tagLower === 'font') {
    combinedStyle = extractFontStyleDeclarations(el)
  }

  for (const attr of Array.from(el.attributes)) {
    const attrName = attr.name
    const attrLower = attrName.toLowerCase()
    const attrValue = attr.value

    if (attrLower.startsWith('on') || attrLower === 'srcdoc' || attrLower === 'formaction') {
      continue
    }

    if (attrLower.startsWith('data-') || attrLower.startsWith('aria-')) {
      outEl.setAttribute(attrName, attrValue)
      continue
    }

    if (!allowedAttrs.has(attrLower)) {
      continue
    }

    if (tagLower === 'font' && (attrLower === 'color' || attrLower === 'size' || attrLower === 'face')) {
      continue
    }

    if (attrLower === 'style') {
      const cleanStyle = sanitizeInlineCss(attrValue)
      if (cleanStyle) {
        combinedStyle = combinedStyle ? `${combinedStyle}; ${cleanStyle}` : cleanStyle
      }
      continue
    }

    if (attrLower === 'href' || attrLower === 'xlink:href') {
      const onlyFragment = isSvgContext || tagLower === 'use'
      const safeHref = isSafeHref(attrValue, onlyFragment)
      if (safeHref) {
        outEl.setAttribute(attrLower, safeHref)
      }
      continue
    }

    if (attrLower === 'src' || attrLower === 'poster') {
      const safeSrc = isSafeMediaSrc(attrValue)
      if (safeSrc) {
        outEl.setAttribute(attrLower, safeSrc)
      }
      continue
    }

    if (tagLower === 'input' && attrLower === 'type') {
      const inputType = attrValue.trim().toLowerCase()
      outEl.setAttribute('type', inputType === 'checkbox' || inputType === 'radio' ? inputType : 'text')
      continue
    }

    outEl.setAttribute(attrLower, attrValue)
  }

  if (combinedStyle) {
    outEl.setAttribute('style', combinedStyle)
  }

  if (tagLower === 'a' && outEl.getAttribute('href')) {
    const href = outEl.getAttribute('href') ?? ''
    if (!href.startsWith('#')) {
      outEl.setAttribute('target', '_blank')
      outEl.setAttribute('rel', 'noopener noreferrer')
    }
  }

  if (tagLower === 'img') {
    outEl.setAttribute('loading', 'lazy')
    outEl.setAttribute('referrerpolicy', 'no-referrer')
  }

  if (tagLower === 'input' && !outEl.hasAttribute('type')) {
    outEl.setAttribute('type', 'text')
  }

  for (const child of Array.from(el.childNodes)) {
    const sanitizedChild = cloneSanitizedNode(child, doc, isSvgContext)
    if (sanitizedChild) {
      outEl.appendChild(sanitizedChild)
    }
  }

  return outEl
}

/** 解析并净化块级 HTML，返回样式表列表、body 属性和安全的 DocumentFragment */
export const sanitizeHtmlToShadowData = (
  rawHtml: string,
  targetDoc: Document
): SanitizedShadowHtml => {
  const parser = new DOMParser()
  const parsed = parser.parseFromString(rawHtml, 'text/html')

  const styles: string[] = []
  for (const styleEl of Array.from(parsed.querySelectorAll('style'))) {
    const scoped = sanitizeAndScopeCss(styleEl.textContent ?? '')
    if (scoped) {
      styles.push(scoped)
    }
  }

  const bodyClassName = parsed.body?.getAttribute('class')?.trim() ?? ''
  const bodyStyle = sanitizeInlineCss(parsed.body?.getAttribute('style')?.trim() ?? '')

  const fragment = targetDoc.createDocumentFragment()
  if (parsed.body) {
    for (const child of Array.from(parsed.body.childNodes)) {
      const clean = cloneSanitizedNode(child, targetDoc, false)
      if (clean) {
        fragment.appendChild(clean)
      }
    }
  }

  return { styles, bodyClassName, bodyStyle, fragment }
}

/** 扫描当前行的 Markdown 围栏状态 */
const parseFenceOpen = (line: string): { char: '`' | '~'; length: number } | null => {
  const match = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
  if (!match) {
    return null
  }
  const fence = match[1]
  const info = match[2] ?? ''
  const char = fence[0] as '`' | '~'
  if (char === '`' && info.includes('`')) {
    return null
  }
  return { char, length: fence.length }
}

const isFenceClose = (line: string, open: { char: '`' | '~'; length: number }): boolean => {
  const match = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
  if (!match) {
    return false
  }
  const fence = match[1]
  return fence[0] === open.char && fence.length >= open.length
}

const isBareSingleLineDividerOrBreak = (trimmedLine: string): boolean => {
  return /^<(?:br|hr)\s*\/?>$/i.test(trimmedLine)
}

const isBlockHtmlStartLine = (line: string): { isFullDocument: boolean } | null => {
  const match = /^[ ]{0,3}(.+)$/.exec(line)
  if (!match) {
    return null
  }
  const trimmed = match[1].trimStart()
  if (!trimmed.startsWith('<')) {
    return null
  }
  if (/^<!doctype\s+html\b/i.test(trimmed) || /^<html(?:\s|>|\/|$)/i.test(trimmed)) {
    return { isFullDocument: true }
  }
  if (isBareSingleLineDividerOrBreak(trimmed.trim())) {
    return null
  }
  const tagMatch = /^<([a-zA-Z][a-zA-Z0-9-]*)(?=[\s/>]|$)/.exec(trimmed)
  if (!tagMatch) {
    return null
  }
  const tagLower = tagMatch[1].toLowerCase()
  if (ALWAYS_BLOCK_HTML_TAGS.has(tagLower) || CONTAINER_BLOCK_HTML_TAGS.has(tagLower)) {
    return { isFullDocument: false }
  }
  return null
}

interface HtmlScanState {
  stack: string[]
  inComment: boolean
  rawTextTag: string | null
  inTag: boolean
  tagQuote: string | null
  hasSeenRootTag: boolean
}

const scanHtmlLine = (line: string, state: HtmlScanState): void => {
  let i = 0
  const len = line.length

  while (i < len) {
    if (state.inComment) {
      const endIdx = line.indexOf('-->', i)
      if (endIdx === -1) {
        return
      }
      state.inComment = false
      i = endIdx + 3
      continue
    }

    if (state.rawTextTag) {
      const closePattern = new RegExp(`</${state.rawTextTag}\\s*>`, 'i')
      const rest = line.slice(i)
      const match = closePattern.exec(rest)
      if (!match) {
        return
      }
      const tagLower = state.rawTextTag
      state.rawTextTag = null
      const stackIdx = state.stack.lastIndexOf(tagLower)
      if (stackIdx !== -1) {
        state.stack.length = stackIdx
      }
      i += match.index + match[0].length
      continue
    }

    if (state.inTag) {
      const ch = line[i]
      if (state.tagQuote) {
        if (ch === state.tagQuote) {
          state.tagQuote = null
        }
        i += 1
        continue
      }
      if (ch === '"' || ch === "'") {
        state.tagQuote = ch
        i += 1
        continue
      }
      if (ch === '>') {
        state.inTag = false
      }
      i += 1
      continue
    }

    const lt = line.indexOf('<', i)
    if (lt === -1) {
      return
    }

    if (line.startsWith('<!--', lt)) {
      state.inComment = true
      i = lt + 4
      continue
    }

    if (/^<!doctype\b/i.test(line.slice(lt))) {
      state.inTag = true
      i = lt + 9
      continue
    }

    const closeMatch = /^<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>/.exec(line.slice(lt))
    if (closeMatch) {
      const tagLower = closeMatch[1].toLowerCase()
      const stackIdx = state.stack.lastIndexOf(tagLower)
      if (stackIdx !== -1) {
        state.stack.length = stackIdx
      }
      i = lt + closeMatch[0].length
      continue
    }

    const openMatch = /^<([a-zA-Z][a-zA-Z0-9-]*)(?=[\s/>]|$)/.exec(line.slice(lt))
    if (openMatch) {
      const tagLower = openMatch[1].toLowerCase()
      state.hasSeenRootTag = true

      // 查找此开始标签对应的 '>' 以判断是否为自闭合
      let j = lt + openMatch[0].length
      let quote: string | null = null
      let closedOnLine = false
      let selfClosing = false
      while (j < len) {
        const ch = line[j]
        if (quote) {
          if (ch === quote) {
            quote = null
          }
          j += 1
          continue
        }
        if (ch === '"' || ch === "'") {
          quote = ch
          j += 1
          continue
        }
        if (ch === '>') {
          closedOnLine = true
          let k = j - 1
          while (k > lt && /\s/.test(line[k])) {
            k -= 1
          }
          if (line[k] === '/') {
            selfClosing = true
          }
          break
        }
        j += 1
      }

      if (!selfClosing && !VOID_HTML_TAGS.has(tagLower)) {
        state.stack.push(tagLower)
        if (closedOnLine && RAW_TEXT_HTML_TAGS.has(tagLower)) {
          state.rawTextTag = tagLower
        }
      }

      if (!closedOnLine) {
        state.inTag = true
        state.tagQuote = quote
        return
      }
      i = j + 1
      continue
    }

    i = lt + 1
  }
}

const extractOnlyStylesIfPureStyleBlock = (htmlContent: string): string[] | null => {
  const withoutComments = htmlContent.replace(/<!--[\s\S]*?-->/g, '')
  const styleMatches: string[] = []
  const withoutStyles = withoutComments.replace(
    /<style\b[^>]*>([\s\S]*?)<\/style>/gi,
    (_full, cssText: string) => {
      styleMatches.push(cssText)
      return ''
    }
  )
  // 如果未闭合的流式 <style>... 仅含样式文本，也先暂存避免露源码
  const withoutUnclosedStyle = withoutStyles.replace(/<style\b[^>]*>([\s\S]*)$/gi, (_full, cssText: string) => {
    styleMatches.push(cssText)
    return ''
  })
  if (withoutUnclosedStyle.trim().length > 0 || styleMatches.length === 0) {
    return null
  }
  return styleMatches.map((css) => sanitizeAndScopeCss(css)).filter(Boolean)
}

/**
 * 将回复文本按块级 HTML 与普通 Markdown 切分，同时保护围栏代码块内部不被误解析为 HTML。
 * 独立的 <style> 块会被提取到 sharedStyles 中，供整条消息内的所有 HtmlBlock 共享。
 */
export const splitMarkdownAndHtml = (input: string): SplitMarkdownHtmlResult => {
  if (!input) {
    return { segments: [], sharedStyles: [] }
  }

  const lines = input.split(/\r?\n/)
  const rawSegments: ContentSegment[] = []
  let mdLines: string[] = []
  let fence: { char: '`' | '~'; length: number } | null = null
  let idx = 0

  const flushMarkdown = () => {
    if (mdLines.length > 0) {
      rawSegments.push({ type: 'markdown', content: mdLines.join('\n') })
      mdLines = []
    }
  }

  while (idx < lines.length) {
    const line = lines[idx]

    if (fence) {
      mdLines.push(line)
      if (isFenceClose(line, fence)) {
        fence = null
      }
      idx += 1
      continue
    }

    const fenceOpen = parseFenceOpen(line)
    if (fenceOpen) {
      fence = fenceOpen
      mdLines.push(line)
      idx += 1
      continue
    }

    const htmlStart = isBlockHtmlStartLine(line)
    if (!htmlStart) {
      mdLines.push(line)
      idx += 1
      continue
    }

    flushMarkdown()

    const htmlLines: string[] = [line]
    if (htmlStart.isFullDocument) {
      let closed = /<\/html\s*>/i.test(line)
      idx += 1
      while (idx < lines.length && !closed) {
        const nextLine = lines[idx]
        htmlLines.push(nextLine)
        if (/<\/html\s*>/i.test(nextLine)) {
          closed = true
        }
        idx += 1
      }
      rawSegments.push({ type: 'html', content: htmlLines.join('\n') })
      continue
    }

    const state: HtmlScanState = {
      stack: [],
      inComment: false,
      rawTextTag: null,
      inTag: false,
      tagQuote: null,
      hasSeenRootTag: false,
    }
    scanHtmlLine(line, state)
    idx += 1

    while (
      idx < lines.length &&
      (state.stack.length > 0 || state.inComment || state.rawTextTag !== null || state.inTag)
    ) {
      const nextLine = lines[idx]
      htmlLines.push(nextLine)
      scanHtmlLine(nextLine, state)
      idx += 1
    }

    rawSegments.push({ type: 'html', content: htmlLines.join('\n') })
  }

  flushMarkdown()

  // 合并被纯空白分隔的相邻 HTML 段
  const merged: ContentSegment[] = []
  for (const seg of rawSegments) {
    if (seg.type === 'markdown' && !seg.content.trim() && merged.length > 0) {
      const last = merged[merged.length - 1]
      if (last.type === 'html') {
        last.content += `\n${seg.content}`
        continue
      }
    }
    if (seg.type === 'html' && merged.length > 0) {
      const last = merged[merged.length - 1]
      if (last.type === 'html') {
        last.content += `\n${seg.content}`
        continue
      }
    }
    merged.push(seg)
  }

  const sharedStyles: string[] = []
  const segments: ContentSegment[] = []
  for (const seg of merged) {
    if (seg.type === 'html') {
      const onlyStyles = extractOnlyStylesIfPureStyleBlock(seg.content)
      if (onlyStyles !== null) {
        sharedStyles.push(...onlyStyles)
        continue
      }
    }
    if (seg.type === 'markdown' && !seg.content.trim()) {
      continue
    }
    segments.push(seg)
  }

  return { segments, sharedStyles }
}

const cssPropToCamel = (prop: string): string => {
  const trimmed = prop.trim()
  if (trimmed.startsWith('--')) {
    return trimmed
  }
  return trimmed.toLowerCase().replace(/-([a-z])/g, (_m, ch: string) => ch.toUpperCase())
}

/** 将内联 CSS 文本解析为 React CSSProperties 对象 */
export const parseInlineStyleToReact = (rawStyle: string): CSSProperties | undefined => {
  const safe = sanitizeInlineCss(rawStyle)
  if (!safe) {
    return undefined
  }
  const styleObj: Record<string, string> = {}
  let current = ''
  let quote: string | null = null
  let parenDepth = 0

  const commitDecl = (decl: string) => {
    const colonIdx = decl.indexOf(':')
    if (colonIdx <= 0) {
      return
    }
    const key = cssPropToCamel(decl.slice(0, colonIdx))
    const val = decl.slice(colonIdx + 1).trim()
    if (!key || !val || hasDangerousCssValue(val)) {
      return
    }
    styleObj[key] = val
  }

  for (let i = 0; i < safe.length; i += 1) {
    const ch = safe[i]
    if (quote) {
      current += ch
      if (ch === quote && safe[i - 1] !== '\\') {
        quote = null
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    if (ch === '(') {
      parenDepth += 1
      current += ch
      continue
    }
    if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1
      current += ch
      continue
    }
    if (ch === ';' && parenDepth === 0) {
      commitDecl(current)
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim()) {
    commitDecl(current)
  }
  return Object.keys(styleObj).length > 0 ? (styleObj as CSSProperties) : undefined
}

const parseHtmlAttributes = (rawAttrs: string): Record<string, string> => {
  const attrs: Record<string, string> = {}
  const attrRegex = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let match: RegExpExecArray | null = attrRegex.exec(rawAttrs)
  while (match !== null) {
    const name = match[1].toLowerCase()
    const value = match[2] ?? match[3] ?? match[4] ?? ''
    attrs[name] = value
    match = attrRegex.exec(rawAttrs)
  }
  return attrs
}

const buildInlineReactProps = (tagLower: string, rawAttrs: string): Record<string, unknown> => {
  const parsed = parseHtmlAttributes(rawAttrs)
  const props: Record<string, unknown> = {}
  const extraStyleParts: string[] = []

  if (tagLower === 'font') {
    if (parsed.color && !hasDangerousCssValue(parsed.color)) {
      extraStyleParts.push(`color: ${parsed.color.trim()}`)
    }
    if (parsed.size && FONT_SIZE_MAP[parsed.size.trim()]) {
      extraStyleParts.push(`font-size: ${FONT_SIZE_MAP[parsed.size.trim()]}`)
    }
    if (parsed.face && !hasDangerousCssValue(parsed.face)) {
      extraStyleParts.push(`font-family: ${parsed.face.trim()}`)
    }
  }

  for (const [name, value] of Object.entries(parsed)) {
    if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') {
      continue
    }
    if (tagLower === 'font' && (name === 'color' || name === 'size' || name === 'face')) {
      continue
    }
    if (name === 'style') {
      extraStyleParts.push(value)
      continue
    }
    if (name === 'class') {
      if (value.trim()) {
        props.className = value.trim()
      }
      continue
    }
    if (name === 'id' || name === 'title' || name === 'dir' || name === 'lang' || name === 'datetime' || name === 'alt') {
      props[name] = value
      continue
    }
    if (name.startsWith('data-') || name.startsWith('aria-')) {
      props[name] = value
      continue
    }
    if (tagLower === 'a' && name === 'href') {
      const safeHref = isSafeHref(value, false)
      if (safeHref) {
        props.href = safeHref
        if (!safeHref.startsWith('#')) {
          props.target = '_blank'
          props.rel = 'noopener noreferrer'
        }
      }
      continue
    }
    if (tagLower === 'img') {
      if (name === 'src') {
        const safeSrc = isSafeMediaSrc(value)
        if (safeSrc) {
          props.src = safeSrc
        }
      } else if (name === 'width' || name === 'height') {
        props[name] = value
      }
    }
  }

  if (tagLower === 'img') {
    props.loading = 'lazy'
    props.referrerPolicy = 'no-referrer'
  }

  if (extraStyleParts.length > 0) {
    const reactStyle = parseInlineStyleToReact(extraStyleParts.join('; '))
    if (reactStyle) {
      props.style = reactStyle
    }
  }

  return props
}

/** 解析单个行内 Markdown `html` 节点 */
export const parseInlineHtmlToken = (value: string): InlineHtmlToken => {
  const trimmed = value.trim()
  if (/^<!--[\s\S]*-->$/.test(trimmed)) {
    return { kind: 'comment' }
  }
  if (/^<br\s*\/?>$/i.test(trimmed)) {
    return { kind: 'br' }
  }
  if (/^<wbr\s*\/?>$/i.test(trimmed)) {
    return { kind: 'wbr' }
  }

  const closeMatch = /^<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>$/.exec(trimmed)
  if (closeMatch) {
    const tagLower = closeMatch[1].toLowerCase()
    if (FORBIDDEN_ELEMENTS.has(tagLower) || tagLower === 'style') {
      return { kind: 'drop' }
    }
    if (INLINE_SAFE_TAGS.has(tagLower) || SAFE_HTML_TAGS.has(tagLower)) {
      return { kind: 'close', tagName: tagLower }
    }
    return { kind: 'raw_text', text: value }
  }

  const openMatch = /^<([a-zA-Z][a-zA-Z0-9-]*)([\s\S]*?)\s*(\/?)>$/.exec(trimmed)
  if (!openMatch) {
    return { kind: 'raw_text', text: value }
  }

  const tagLower = openMatch[1].toLowerCase()
  const rawAttrs = openMatch[2] ?? ''
  const selfClosing = openMatch[3] === '/'

  if (FORBIDDEN_ELEMENTS.has(tagLower) || tagLower === 'style') {
    return { kind: 'drop' }
  }

  if (!INLINE_SAFE_TAGS.has(tagLower) && !SAFE_HTML_TAGS.has(tagLower)) {
    return { kind: 'raw_text', text: value }
  }

  const reactTag = tagLower === 'font' ? 'span' : tagLower
  const props = buildInlineReactProps(tagLower, rawAttrs)
  if (tagLower === 'img' && !props.src) {
    return { kind: 'drop' }
  }
  if (selfClosing || VOID_HTML_TAGS.has(tagLower)) {
    return { kind: 'void', tagName: tagLower, reactTag, props }
  }
  return { kind: 'open', tagName: tagLower, reactTag, props }
}

/** 构造带 key 的 React 行内 HTML 元素，供 MarkdownPhrasingContent 使用 */
export const createSafeInlineElement = (
  reactTag: string,
  props: Record<string, unknown>,
  key: string | number,
  children?: ReactNode[]
): ReactNode => {
  if (VOID_HTML_TAGS.has(reactTag)) {
    return createElement(reactTag, { ...props, key })
  }
  return createElement(reactTag, { ...props, key }, ...(children ?? []))
}
