import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { ensureKatex, type Katex } from '../../services/markdown/katex.js'
import { normalizeKatexCompat } from '../../services/markdown/katexCompat.js'
import { layoutMathCard } from './mathCard.js'

/** renderToString 外层包裹的标签，组件自己渲染外层，这里切掉 */
const KATEX_WRAPPER = {
  inline: ['<span class="katex">', '</span>'],
  display: ['<span class="katex-display"><span class="katex">', '</span></span>'],
} as const

type MathHtmlResult = {
  html: string
  renderMode: 'katex' | 'card' | 'fallback'
}

const noop = () => {}

const MATH_CACHE_MAX_ENTRIES = 300
const mathHtmlCache = new Map<string, MathHtmlResult>()

const getCachedMath = (key: string): MathHtmlResult | undefined => {
  const hit = mathHtmlCache.get(key)
  if (!hit) {
    return undefined
  }
  mathHtmlCache.delete(key)
  mathHtmlCache.set(key, hit)
  return hit
}

const setCachedMath = (key: string, result: MathHtmlResult) => {
  if (mathHtmlCache.has(key)) {
    mathHtmlCache.delete(key)
  } else if (mathHtmlCache.size >= MATH_CACHE_MAX_ENTRIES) {
    const oldestKey = mathHtmlCache.keys().next().value
    if (oldestKey !== undefined) {
      mathHtmlCache.delete(oldestKey)
    }
  }
  mathHtmlCache.set(key, result)
}

/** KaTeX 渲染公式；出错时保留上次成功的结果（流式中公式未写完），没有则展示原文 */
const useMathHtml = (input: string, isInline: boolean): MathHtmlResult => {
  const previousResultRef = useRef<MathHtmlResult | null>(null)
  const katexRef = useRef(ensureKatex())
  const [katex, setKatex] = useState<Katex | null>(
    katexRef.current instanceof Promise ? null : katexRef.current
  )

  useEffect(() => {
    if (katexRef.current instanceof Promise) {
      katexRef.current.then(setKatex, noop)
    }
  }, [])

  return useMemo((): MathHtmlResult => {
    if (!katex) {
      return { html: input, renderMode: 'fallback' }
    }
    const cacheKey = `${isInline ? '1' : '0'}\0${input}`
    const cached = getCachedMath(cacheKey)
    if (cached) {
      previousResultRef.current = cached
      return cached
    }
    const render = (source: string) => {
      const [prefix, suffix] = KATEX_WRAPPER[isInline ? 'inline' : 'display']
      const html = katex
        .renderToString(source, {
          throwOnError: true,
          strict: false,
          displayMode: !isInline,
          // 块级 array 默认行距略微舒展（1.25），避免中文卡片与 \hline 紧贴；每次新建对象防止公式内 \gdef 跨公式污染
          ...(isInline ? {} : { macros: { '\\arraystretch': '1.25' } }),
        })
        .slice(prefix.length, -suffix.length)
      const card =
        !isInline && source.includes('colorbox') && source.includes('\\begin{array}')
          ? layoutMathCard(html)
          : null
      const result: MathHtmlResult = { html: card ?? html, renderMode: card ? 'card' : 'katex' }
      previousResultRef.current = result
      setCachedMath(cacheKey, result)
      return result
    }
    try {
      return render(input)
    } catch (firstError) {
      let lastError: unknown = firstError
      const normalized = normalizeKatexCompat(input)
      if (normalized !== input) {
        try {
          return render(normalized)
        } catch (secondError) {
          lastError = secondError
        }
      }
      if (lastError instanceof Error && lastError.message.includes('Font metrics not found')) {
        const normalizedNoBold = normalizeKatexCompat(input, { avoidBoldMath: true })
        if (normalizedNoBold !== input && normalizedNoBold !== normalized) {
          try {
            return render(normalizedNoBold)
          } catch {
            // 仍无法解析（如流式输出尚未闭合）时保持原有回退逻辑
          }
        }
      }
      return previousResultRef.current ?? { html: input, renderMode: 'fallback' }
    }
  }, [input, isInline, katex])
}

export const MathBlock = memo(function MathBlock({ value }: { value: string }) {
  const { html, renderMode } = useMathHtml(value, false)
  if (renderMode === 'fallback') {
    return <p className="ds-markdown-paragraph">{html}</p>
  }
  return (
    <span className="katex-display ds-markdown-math">
      <span
        className={renderMode === 'card' ? 'katex ds-math-responsive' : 'katex'}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </span>
  )
})

export const InlineMath = memo(function InlineMath({ value }: { value: string }) {
  const { html, renderMode } = useMathHtml(value, true)
  if (renderMode === 'fallback') {
    return html
  }
  return (
    <span className="katex ds-markdown-inline-math" dangerouslySetInnerHTML={{ __html: html }} />
  )
})
