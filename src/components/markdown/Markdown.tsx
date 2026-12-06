import clsx from 'clsx'
import type { Root } from 'mdast'
import { memo, useMemo, useRef } from 'react'
import type { Source } from '../../services/chat/view.js'
import { splitMarkdownAndHtml } from '../../services/markdown/htmlRender.js'
import { toMdAst } from '../../services/markdown/parse.js'
import { useScrollToBottom } from '../messages/scrollContext.js'
import { HtmlBlock } from './HtmlBlock.js'
import { MarkdownAstRenderer } from './MarkdownAstRenderer.js'
import { useThrottleMarkdownRender } from './useThrottleMarkdownRender.js'
import './markdown.css'
import './highlight.css'

type TopBlockCache = {
  cacheKey: string
  sources: Source[] | undefined
  disableLink: boolean
  blocks: Array<{ slice: string | null; node: Root['children'][number] }>
}

type MixedRenderedSegment =
  | { type: 'markdown'; ast: Root }
  | { type: 'html'; content: string }

/**
 * 渲染链路：节流 →（开启 HTML 美化时先切分块级 HTML）→ 解析 AST → 渲染。
 * 传入 sources 时把正文里的 [citation:N] 渲染为角标。
 */
export const Markdown = memo(function Markdown({
  content,
  loading,
  cacheKey,
  className,
  disableLink,
  sources,
  renderHtml = false,
}: {
  content: string
  loading: boolean
  cacheKey: string
  className?: string
  disableLink: boolean
  sources?: Source[]
  renderHtml?: boolean
}) {
  const scrollToBottom = useScrollToBottom()
  const throttledMarkdown = useThrottleMarkdownRender(content, loading)
  const blockCacheRef = useRef<TopBlockCache | null>(null)

  const splitResult = useMemo(() => {
    if (!renderHtml || !throttledMarkdown) {
      return null
    }
    const parsed = splitMarkdownAndHtml(throttledMarkdown)
    const hasHtml = parsed.segments.some((seg) => seg.type === 'html')
    if (!hasHtml && parsed.sharedStyles.length === 0) {
      return null
    }
    return parsed
  }, [renderHtml, throttledMarkdown])

  const singleMarkdownText = useMemo(() => {
    if (!splitResult) {
      return throttledMarkdown
    }
    const hasHtml = splitResult.segments.some((seg) => seg.type === 'html')
    if (hasHtml) {
      return ''
    }
    return splitResult.segments.map((seg) => seg.content).join('\n\n')
  }, [splitResult, throttledMarkdown])

  const ast = useMemo(() => {
    if (!singleMarkdownText) {
      blockCacheRef.current = null
      return null
    }
    const parsed = toMdAst(singleMarkdownText, { sources, disableLink })
    const prev = blockCacheRef.current
    const canReuse =
      prev !== null &&
      prev.cacheKey === cacheKey &&
      prev.sources === sources &&
      prev.disableLink === disableLink
    const stableCount = Math.max(0, parsed.children.length - 1)
    const nextCache: TopBlockCache['blocks'] = []
    const nextChildren: Root['children'] = parsed.children.map((node, index) => {
      const start = node.position?.start?.offset
      const end = node.position?.end?.offset
      const slice =
        typeof start === 'number' &&
        typeof end === 'number' &&
        start >= 0 &&
        end > start &&
        end <= singleMarkdownText.length
          ? singleMarkdownText.slice(start, end)
          : null
      const cached =
        canReuse &&
        index < stableCount &&
        slice !== null &&
        prev.blocks[index]?.slice === slice &&
        prev.blocks[index]?.node.type === node.type
          ? prev.blocks[index].node
          : node
      nextCache.push({ slice, node: cached })
      return cached
    })
    blockCacheRef.current = { cacheKey, sources, disableLink, blocks: nextCache }
    return { ...parsed, children: nextChildren }
  }, [singleMarkdownText, cacheKey, sources, disableLink])

  const mixedSegments = useMemo<MixedRenderedSegment[] | null>(() => {
    if (!splitResult || !splitResult.segments.some((seg) => seg.type === 'html')) {
      return null
    }
    const result: MixedRenderedSegment[] = []
    for (const seg of splitResult.segments) {
      if (seg.type === 'html') {
        result.push({ type: 'html', content: seg.content })
      } else {
        result.push({
          type: 'markdown',
          ast: toMdAst(seg.content, { sources, disableLink }),
        })
      }
    }
    return result
  }, [splitResult, sources, disableLink])

  if (mixedSegments && splitResult) {
    const lastIndex = mixedSegments.length - 1
    return (
      <div key={cacheKey} className={clsx('ds-markdown', className)}>
        {mixedSegments.map((seg, index) =>
          seg.type === 'html' ? (
            <HtmlBlock
              key={`html-${index}`}
              html={seg.content}
              sharedStyles={splitResult.sharedStyles}
              onUpdate={scrollToBottom}
            />
          ) : (
            <MarkdownAstRenderer
              key={`md-${index}`}
              ast={seg.ast}
              loading={loading && index === lastIndex}
              renderHtml
              bare
              onUpdate={scrollToBottom}
            />
          )
        )}
      </div>
    )
  }

  return ast ? (
    <MarkdownAstRenderer
      key={cacheKey}
      className={className}
      ast={ast}
      loading={loading}
      renderHtml={renderHtml}
      onUpdate={scrollToBottom}
    />
  ) : null
})
