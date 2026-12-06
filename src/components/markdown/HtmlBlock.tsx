import { memo, useLayoutEffect, useRef } from 'react'
import { sanitizeHtmlToShadowData } from '../../services/markdown/htmlRender.js'

const BASE_SHADOW_CSS = [
  ':host { display: block; max-width: 100%; }',
  '*, *::before, *::after { box-sizing: border-box; }',
  '.ds-html-body { position: relative; max-width: 100%; overflow-x: auto; overflow-wrap: anywhere; line-height: 1.6; color: inherit; font-family: inherit; }',
  '.ds-html-body > *:first-child { margin-top: 0; }',
  '.ds-html-body > *:last-child { margin-bottom: 0; }',
  'img, svg, video, canvas { max-width: 100%; }',
  'img { height: auto; }',
  'summary { cursor: pointer; }',
].join('\n')

const EMPTY_SHARED_STYLES: string[] = []

/**
 * 使用 Shadow DOM 隔离并安全渲染 AI 输出的块级 HTML 与美化样式。
 * 通过 DOMParser 离线解析与白名单净化，杜绝脚本及事件处理器执行。
 */
export const HtmlBlock = memo(function HtmlBlock({
  html,
  sharedStyles = EMPTY_SHARED_STYLES,
  onUpdate,
}: {
  html: string
  sharedStyles?: string[]
  onUpdate?: () => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const shadowRootRef = useRef<ShadowRoot | null>(null)
  const onUpdateRef = useRef<(() => void) | undefined>(onUpdate)
  onUpdateRef.current = onUpdate

  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) {
      return
    }

    const doc = host.ownerDocument
    const { styles, bodyClassName, bodyStyle, fragment } = sanitizeHtmlToShadowData(html, doc)
    const hasContent = fragment.childNodes.length > 0
    host.hidden = !hasContent

    if (!hasContent) {
      if (shadowRootRef.current) {
        shadowRootRef.current.textContent = ''
      } else {
        host.textContent = ''
      }
      return
    }

    const cleanupListeners: Array<() => void> = []
    const bindImageLoads = (root: ParentNode) => {
      const images = root.querySelectorAll('img')
      for (const img of Array.from(images)) {
        if (!img.complete) {
          const handleLoad = () => {
            onUpdateRef.current?.()
          }
          img.addEventListener('load', handleLoad, { once: true })
          cleanupListeners.push(() => img.removeEventListener('load', handleLoad))
        }
      }
    }

    if (typeof host.attachShadow === 'function') {
      let shadow = shadowRootRef.current
      if (!shadow) {
        shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
        shadowRootRef.current = shadow
      }
      shadow.textContent = ''

      const appendStyle = (cssText: string) => {
        if (!cssText) {
          return
        }
        const styleEl = doc.createElement('style')
        styleEl.textContent = cssText
        shadow?.appendChild(styleEl)
      }

      appendStyle(BASE_SHADOW_CSS)
      for (const css of sharedStyles) {
        appendStyle(css)
      }
      for (const css of styles) {
        appendStyle(css)
      }

      const wrapper = doc.createElement('div')
      wrapper.className = bodyClassName ? `ds-html-body ${bodyClassName}` : 'ds-html-body'
      if (bodyStyle) {
        wrapper.setAttribute('style', bodyStyle)
      }
      wrapper.appendChild(fragment)
      shadow.appendChild(wrapper)
      bindImageLoads(wrapper)
    } else {
      host.textContent = ''
      const wrapper = doc.createElement('div')
      wrapper.className = bodyClassName ? `ds-html-body ${bodyClassName}` : 'ds-html-body'
      if (bodyStyle) {
        wrapper.setAttribute('style', bodyStyle)
      }
      wrapper.appendChild(fragment)
      host.appendChild(wrapper)
      bindImageLoads(wrapper)
    }

    onUpdateRef.current?.()

    return () => {
      for (const dispose of cleanupListeners) {
        dispose()
      }
    }
  }, [html, sharedStyles])

  return <div ref={hostRef} className="ds-markdown-html-block" />
})
