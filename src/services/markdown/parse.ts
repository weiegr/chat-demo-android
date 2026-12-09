import type { Node as MdAstNode, Nodes, Parent, RootContent, Root, Text } from 'mdast'
import { findAndReplace } from 'mdast-util-find-and-replace'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { mathFromMarkdown } from 'mdast-util-math'
import { gfm } from 'micromark-extension-gfm'
import { math } from 'micromark-extension-llm-math'
import type { Source } from '../chat/view.js'

/** 正文里的 [citation:N]，已换成对应来源 */
export interface CitationNode extends MdAstNode {
  type: 'citation'
  source: Source
}

declare module 'mdast' {
  interface RootContentMap {
    citation: CitationNode
  }

  interface PhrasingContentMap {
    citation: CitationNode
  }
}

const text = (value: string): Text => ({ type: 'text', value })

/** 保留有效的美元公式。游离的围栏和连续出现的金额由 Markdown 作为正文解析。 */
const createMathSyntax = (input: string, literalDollars: Set<number>) => {
  let lastClosingOffset = -1
  for (const { index } of input.matchAll(/\${2,}[ \t]*(?=[\r\n]|$)/g)) {
    lastClosingOffset = index
  }
  const syntax = math({ singleDollarTextMath: true })
  const dollar = '$'.charCodeAt(0)
  const block = syntax.flow?.[dollar]
  if (syntax.flow && block && !Array.isArray(block)) {
    syntax.flow[dollar] = {
      ...block,
      tokenize(effects, ok, nok) {
        const offset = this.now().offset
        if (offset >= lastClosingOffset || literalDollars.has(offset)) {
          return nok
        }
        const start = this.events.length
        return block.tokenize.call(
          this,
          effects,
          (code) => {
            if (this.interrupt) {
              return ok(code)
            }
            // 默认 tokenizer 在文末也会结束公式块。只有闭合围栏才产生块公式。
            const closed = this.events.at(-2)?.[1].type === 'mathFlowFence'
            const hasContent =
              closed &&
              this.events
                .slice(start)
                .some(
                  ([event, token]) =>
                    event === 'enter' &&
                    token.type === 'mathFlowValue' &&
                    this.sliceSerialize(token).trim()
                )
            if (hasContent) {
              return ok(code)
            }
            literalDollars.add(offset)
            return nok(code)
          },
          nok
        )
      },
    }
  }

  const inline = syntax.text?.[dollar]
  if (syntax.text && inline && !Array.isArray(inline)) {
    syntax.text[dollar] = {
      ...inline,
      tokenize(effects, ok, nok) {
        if (literalDollars.has(this.now().offset)) {
          return nok
        }
        const start = this.events.length
        return inline.tokenize.call(
          this,
          effects,
          (code) => {
            const delimiter = this.events[start + 1][1]
            const width = delimiter.end.offset - delimiter.start.offset
            const value = this.sliceSerialize(this.events[start][1]).slice(width, -width)
            if (!value.trim()) {
              return nok(code)
            }
            // 例如「$5 或 $10」及「$5，对应公式 $x$」，金额的美元符号应原样保留。
            const next = code !== null && code > 0 ? String.fromCharCode(code) : ''
            const isPrice =
              width === 1 &&
              /^\d/.test(value) &&
              (/\d/.test(next) || (/\s$/.test(value) && /[\p{L}\\]/u.test(next)))
            return isPrice ? nok(code) : ok(code)
          },
          nok
        )
      },
    }
  }
  return syntax
}

const AST_CACHE_MAX_ENTRIES = 160
const AST_CACHE_MAX_CHARS = 2_000_000
const AST_CACHE_MAX_ITEM_CHARS = 200_000
const astCache = new Map<string, { ast: Root; length: number }>()
let astCacheChars = 0

const getCachedAst = (key: string): Root | undefined => {
  const hit = astCache.get(key)
  if (!hit) {
    return undefined
  }
  astCache.delete(key)
  astCache.set(key, hit)
  return hit.ast
}

const setCachedAst = (key: string, ast: Root, length: number) => {
  if (length > AST_CACHE_MAX_ITEM_CHARS) {
    return
  }
  const existing = astCache.get(key)
  if (existing) {
    astCacheChars -= existing.length
    astCache.delete(key)
  }
  while (
    astCache.size >= AST_CACHE_MAX_ENTRIES ||
    astCacheChars + length > AST_CACHE_MAX_CHARS
  ) {
    const oldest = astCache.entries().next().value
    if (!oldest) {
      break
    }
    astCache.delete(oldest[0])
    astCacheChars -= oldest[1].length
  }
  astCache.set(key, { ast, length })
  astCacheChars += length
}

/**
 * 解析正文，并把渲染器不单独处理的节点提前换掉，渲染时无需再读原文：
 * - 传入 sources 时，[citation:N] 换成角标节点，找不到来源的直接去掉
 * - disableLink 时链接只保留文字
 * - 删除线保留原样的 ~ 定界符，脚注、引用式链接与定义显示原文
 */
export function toMdAst(
  input: string,
  {
    sources,
    disableLink,
    cache = false,
  }: { sources: Source[] | undefined; disableLink: boolean; cache?: boolean }
): Root {
  const canCache = cache && (!sources || sources.length === 0)
  const cacheKey = canCache
    ? `${disableLink ? '1' : '0'}\0${sources ? '1' : '0'}\0${input}`
    : ''
  if (canCache) {
    const cached = getCachedAst(cacheKey)
    if (cached) {
      return cached
    }
  }
  const literalDollars = new Set<number>()
  const markdownOptions = {
    extensions: [
      // codeIndented 语法导致有前导空格的列表无法正常渲染
      { ...gfm(), disable: { null: ['codeIndented'] } },
      createMathSyntax(input, literalDollars),
    ],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  }
  let ast: Root
  let literalCount: number
  // 多行公式回退时，micromark 已跳过其间的列表等容器。
  // 按原位置跳过无效开头再解析，使后续正文保持原来的 Markdown 结构。
  do {
    literalCount = literalDollars.size
    ast = fromMarkdown(input, markdownOptions)
  } while (literalDollars.size !== literalCount)
  if (sources) {
    const sourcesByIndex = new Map(sources.map((source) => [source.index, source]))
    findAndReplace(
      ast,
      [
        /\[citation:(\d+)\]/g,
        (_: string, index: string): CitationNode | '' => {
          const source = sourcesByIndex.get(Number(index))
          return source ? { type: 'citation', source } : ''
        },
      ],
      { ignore: ['linkReference'] }
    )
  }
  const raw = (node: Nodes) => input.slice(node.position?.start.offset, node.position?.end.offset)
  // 先处理子节点，再按需把当前节点换成若干节点
  const simplify = (node: Nodes): Nodes[] => {
    if ('children' in node) {
      ;(node as Parent).children = node.children.flatMap(simplify) as RootContent[]
    }
    switch (node.type) {
      case 'link':
        return disableLink ? node.children : [node]
      case 'delete': {
        // 解析器保证首尾定界符等长
        const delimiter = raw(node).match(/^~+/)?.[0] ?? ''
        return [text(delimiter), ...node.children, text(delimiter)]
      }
      case 'footnoteReference':
      case 'imageReference':
      case 'linkReference':
        return [text(raw(node))]
      case 'footnoteDefinition':
      case 'definition':
        return [{ type: 'paragraph', children: [text(raw(node))] }]
      default:
        return [node]
    }
  }
  simplify(ast)
  if (canCache) {
    setCachedAst(cacheKey, ast, input.length)
  }
  return ast
}

export type CachedAstBlock = {
  slice: string | null
  start: number | null
  end: number | null
  node: Root['children'][number]
}

export type IncrementalAstCache = {
  cacheKey: string
  sources: Source[] | undefined
  disableLink: boolean
  text: string
  frozenCount: number
  frozenEnd: number
  incremental: boolean
  ast: Root
  blocks: CachedAstBlock[]
}

const INCREMENTAL_MIN_CHARS = 1200
const INCREMENTAL_MIN_BLOCKS = 4

const toCachedBlock = (
  node: Root['children'][number],
  textValue: string,
  offsetDelta: number,
  previous?: CachedAstBlock
): CachedAstBlock => {
  const rawStart = node.position?.start?.offset
  const rawEnd = node.position?.end?.offset
  const start = typeof rawStart === 'number' ? rawStart + offsetDelta : null
  const end = typeof rawEnd === 'number' ? rawEnd + offsetDelta : null
  if (offsetDelta !== 0 && node.position && start !== null && end !== null) {
    node.position = {
      start: { ...node.position.start, offset: start },
      end: { ...node.position.end, offset: end },
    }
  }
  const slice =
    start !== null && end !== null && start >= 0 && end > start && end <= textValue.length
      ? textValue.slice(start, end)
      : null
  const reused =
    previous && slice !== null && previous.slice === slice && previous.node.type === node.type
      ? previous.node
      : node
  return { slice, start, end, node: reused }
}

/**
 * 在流式输出时复用已稳定前置顶层块，仅解析尾部新增部分；
 * 流式结束后若上次使用过增量路径则执行一次全量解析以保证 100% 一致。
 */
export function parseIncrementalMdAst(
  input: string,
  {
    cacheKey,
    sources,
    disableLink,
    loading,
  }: {
    cacheKey: string
    sources: Source[] | undefined
    disableLink: boolean
    loading: boolean
  },
  previous: IncrementalAstCache | null
): IncrementalAstCache | null {
  if (!input) {
    return null
  }
  const canReuse =
    previous !== null &&
    previous.cacheKey === cacheKey &&
    previous.sources === sources &&
    previous.disableLink === disableLink

  if (canReuse && previous.text === input && (!previous.incremental || loading)) {
    return previous
  }

  if (
    loading &&
    canReuse &&
    input.length > INCREMENTAL_MIN_CHARS &&
    previous.blocks.length >= INCREMENTAL_MIN_BLOCKS &&
    input.length > previous.text.length &&
    input.charCodeAt(0) !== 0xfeff &&
    (previous.frozenEnd === 0 || input.startsWith(previous.text.slice(0, previous.frozenEnd)))
  ) {
    for (
      let idx = previous.blocks.length - 3;
      idx >= Math.max(0, previous.frozenCount - 1);
      idx -= 1
    ) {
      const candidate = previous.blocks[idx]
      const end = candidate.end
      if (
        end === null ||
        end < previous.frozenEnd ||
        candidate.node.type === 'list' ||
        input.slice(previous.frozenEnd, end) !== previous.text.slice(previous.frozenEnd, end)
      ) {
        continue
      }
      const rest = input.slice(end)
      if (!/^\r?\n\r?\n/.test(rest)) {
        continue
      }
      const leadingBreaks = /^(?:\r?\n)+/.exec(rest)
      const tailOffset = end + (leadingBreaks ? leadingBreaks[0].length : 0)
      const tailText = input.slice(tailOffset)
      if (!tailText) {
        continue
      }
      const tailAst = toMdAst(tailText, { sources, disableLink })
      const frozenCount = idx + 1
      const frozenBlocks = previous.blocks.slice(0, frozenCount)
      const stableTailCount = Math.max(0, tailAst.children.length - 1)
      const tailBlocks = tailAst.children.map((node, index) =>
        toCachedBlock(
          node,
          input,
          tailOffset,
          index < stableTailCount ? previous.blocks[frozenCount + index] : undefined
        )
      )
      const blocks = [...frozenBlocks, ...tailBlocks]
      return {
        cacheKey,
        sources,
        disableLink,
        text: input,
        frozenCount,
        frozenEnd: end,
        incremental: true,
        ast: { ...tailAst, children: blocks.map((item) => item.node) },
        blocks,
      }
    }
  }

  const parsed = toMdAst(input, { sources, disableLink, cache: !loading })
  const stableCount = Math.max(0, parsed.children.length - 1)
  const blocks = parsed.children.map((node, index) =>
    toCachedBlock(
      node,
      input,
      0,
      canReuse && index < stableCount ? previous.blocks[index] : undefined
    )
  )
  return {
    cacheKey,
    sources,
    disableLink,
    text: input,
    frozenCount: 0,
    frozenEnd: 0,
    incremental: false,
    ast: { ...parsed, children: blocks.map((item) => item.node) },
    blocks,
  }
}
