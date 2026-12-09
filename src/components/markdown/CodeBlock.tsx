import { useTranslate } from '../../i18n/index.js'
import { memo, useEffect, useMemo, useReducer, useState } from 'react'
import Prism from 'prismjs'
import {
  getHighlightLang,
  isHighlightLoaded,
  loadHighlight,
} from '../../services/markdown/highlight.js'
import { IconCheckOutline16, IconCopyOutline16 } from '../base/icons.js'
import { showToast } from '../base/toastState.js'
import { copyText } from '../../utils/clipboard.js'
import { MermaidDiagram } from './MermaidDiagram.js'
import styles from './CodeBlock.module.css'

/** 代码块标题栏：左侧语言名，右侧复制 */
const CodeInfoRow = ({
  code,
  infostring,
  showDiagram,
  onToggleDiagram,
}: {
  code: string
  infostring: string
  showDiagram: boolean
  onToggleDiagram?: () => void
}) => {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  return (
    <div className={styles.container}>
      {onToggleDiagram ? (
        <div className="md-code-block-switch" aria-label={t('mermaidSwitchLabel')}>
          <button
            type="button"
            className={styles.button}
            aria-pressed={showDiagram}
            onClick={() => !showDiagram && onToggleDiagram()}
          >
            {t('mermaidDiagram')}
          </button>
          <button
            type="button"
            className={styles.button}
            aria-pressed={!showDiagram}
            onClick={() => showDiagram && onToggleDiagram()}
          >
            {t('mermaidCode')}
          </button>
        </div>
      ) : (
        <span className={styles.name}>{infostring}</span>
      )}
      <button
        type="button"
        className={styles.button}
        onClick={async () => {
          if (!(await copyText(code))) {
            showToast({ key: 'copyFailed' })
            return
          }
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
      >
        {copied ? <IconCheckOutline16 /> : <IconCopyOutline16 />}
        <span>{t(copied ? 'copied' : 'copy')}</span>
      </button>
    </div>
  )
}

const HIGHLIGHT_CACHE_MAX_ENTRIES = 160
const HIGHLIGHT_CACHE_MAX_CHARS = 1_000_000
const HIGHLIGHT_MAX_CODE_CHARS = 64_000
const highlightCache = new Map<string, { html: string; length: number }>()
let highlightCacheChars = 0

const getCachedHighlight = (key: string): string | undefined => {
  const hit = highlightCache.get(key)
  if (!hit) {
    return undefined
  }
  highlightCache.delete(key)
  highlightCache.set(key, hit)
  return hit.html
}

const setCachedHighlight = (key: string, html: string) => {
  const length = html.length
  if (length > HIGHLIGHT_MAX_CODE_CHARS * 4) {
    return
  }
  const existing = highlightCache.get(key)
  if (existing) {
    highlightCacheChars -= existing.length
    highlightCache.delete(key)
  }
  while (
    highlightCache.size >= HIGHLIGHT_CACHE_MAX_ENTRIES ||
    highlightCacheChars + length > HIGHLIGHT_CACHE_MAX_CHARS
  ) {
    const oldest = highlightCache.entries().next().value
    if (!oldest) {
      break
    }
    highlightCache.delete(oldest[0])
    highlightCacheChars -= oldest[1].length
  }
  highlightCache.set(key, { html, length })
  highlightCacheChars += length
}

/** 代码块：语言包按需加载，不支持或尚未加载的语言按纯文本显示 */
export const CodeBlock = memo(function CodeBlock({
  code,
  infostring,
  loading = false,
}: {
  code: string
  infostring: string
  loading?: boolean
}) {
  const isMermaid = infostring.toLowerCase() === 'mermaid'
  const [showDiagram, setShowDiagram] = useState(true)
  // 语言包注册在全局 Prism 上，每次渲染直接判断；加载完成后触发一次重渲染
  const rerender = useReducer((n: number) => n + 1, 0)[1]
  const lang = getHighlightLang(infostring)
  const loaded = lang !== null && isHighlightLoaded(lang)
  useEffect(() => {
    if (lang === null || loaded) {
      return
    }
    let unmounted = false
    loadHighlight(lang).then(() => {
      if (!unmounted) {
        rerender()
      }
    })
    return () => {
      unmounted = true
    }
  }, [lang, loaded, rerender])
  const renderedHtml = useMemo(() => {
    const name = lang !== null && loaded ? lang : 'plaintext'
    const cacheable = !loading && code.length <= HIGHLIGHT_MAX_CODE_CHARS
    const key = cacheable ? `${name}\0${code}` : ''
    if (cacheable) {
      const cached = getCachedHighlight(key)
      if (cached !== undefined) {
        return cached
      }
    }
    const html = Prism.highlight(code, Prism.languages[name], name)
    if (cacheable) {
      setCachedHighlight(key, html)
    }
    return html
  }, [code, lang, loaded, loading])
  return (
    <div className="md-code-block">
      <div className="md-code-block-banner">
        <CodeInfoRow
          code={code}
          infostring={infostring}
          showDiagram={showDiagram}
          onToggleDiagram={isMermaid ? () => setShowDiagram((show) => !show) : undefined}
        />
      </div>
      {isMermaid && showDiagram ? (
        <MermaidDiagram code={code} loading={loading} />
      ) : (
        <pre dangerouslySetInnerHTML={{ __html: renderedHtml }}></pre>
      )}
    </div>
  )
})
