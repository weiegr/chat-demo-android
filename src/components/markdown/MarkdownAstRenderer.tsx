import { createElement, memo, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import clsx from 'clsx'
import type {
  BlockContent,
  DefinitionContent,
  List as ListNode,
  PhrasingContent,
  Root,
  Table as TableNode,
} from 'mdast'
import {
  createSafeInlineElement,
  parseInlineHtmlToken,
} from '../../services/markdown/htmlRender.js'
import { CitationLink } from '../search/CitationLink.js'
import { CodeBlock } from './CodeBlock.js'
import { HtmlBlock } from './HtmlBlock.js'
import { ImageAsLink, Link } from './Link.js'
import { InlineMath, MathBlock } from './MathFormula.js'

const Html = memo(function Html({ value }: { value: string }) {
  if (/^<br\s*\/?>$/i.test(value)) {
    return <br />
  }
  return <span className="ds-markdown-html">{value}</span>
})

const BlockHtml = memo(function BlockHtml({
  value,
  renderHtml,
}: {
  value: string
  renderHtml: boolean
}) {
  if (!renderHtml) {
    return <Html value={value} />
  }
  if (/^<br\s*\/?>$/i.test(value.trim())) {
    return <br />
  }
  if (/^<!--[\s\S]*-->$/.test(value.trim())) {
    return null
  }
  if (/^<style\b[^>]*>[\s\S]*<\/style>$/i.test(value.trim())) {
    return null
  }
  return <HtmlBlock html={value} />
})

const List = memo(function List({
  node,
  loading,
  renderHtml,
}: {
  node: ListNode
  loading: boolean
  renderHtml: boolean
}) {
  const ListTag = node.ordered ? 'ol' : 'ul'
  return (
    <ListTag start={node.ordered ? node.start || undefined : undefined}>
      {node.children.map((child, index) => {
        // GFM: task item 的 checked 为 boolean；普通 listItem 为 null
        const checked = child.checked
        const isTaskItem = typeof checked === 'boolean'
        return (
          <li key={index} className={isTaskItem ? 'ds-markdown-task-list-item' : undefined}>
            {isTaskItem ? (
              // □ U+25A1 / ☑ U+2611
              <span className="ds-markdown-task-checkbox">{checked ? '☑  ' : '□  '}</span>
            ) : null}
            <MarkdownBlockContentOrDefinitionContent
              nodes={child.children}
              loading={loading}
              renderHtml={renderHtml}
            />
          </li>
        )
      })}
    </ListTag>
  )
})

const Table = memo(function Table({
  node,
  renderHtml,
}: {
  node: TableNode
  renderHtml: boolean
}) {
  const columnCount = node.children[0]?.children.length
  return (
    <div className="markdown-table-wrapper">
      <table>
        {node.children[0] ? (
          <thead>
            <tr>
              {node.children[0].children.map((cell, cellIndex) => {
                return (
                  <th key={cellIndex}>
                    <MarkdownPhrasingContent nodes={cell.children} renderHtml={renderHtml} />
                  </th>
                )
              })}
            </tr>
          </thead>
        ) : null}
        {node.children[1] ? (
          <tbody>
            {node.children.slice(1).map((row, rowIndex) => {
              const curColumnCount = row.children.length || 0
              return (
                <tr key={rowIndex}>
                  {row.children.map((cell, cellIndex) => {
                    return (
                      <td key={cellIndex}>
                        <MarkdownPhrasingContent nodes={cell.children} renderHtml={renderHtml} />
                      </td>
                    )
                  })}
                  {/* 补齐到列数 */}
                  {Array.from({ length: columnCount - curColumnCount }).map((_, idx) => (
                    <td key={`ptd_${idx}`} />
                  ))}
                </tr>
              )
            })}
          </tbody>
        ) : null}
      </table>
    </div>
  )
})

const MarkdownPhrasingContent = memo(function MarkdownPhrasingContent({
  nodes,
  renderHtml,
}: {
  nodes: PhrasingContent[]
  renderHtml: boolean
}) {
  if (!renderHtml || !nodes.some((node) => node.type === 'html')) {
    return (
      <>
        {nodes.map((node, index) => {
          return <MarkdownPhrasingContentItem key={index} node={node} renderHtml={renderHtml} />
        })}
      </>
    )
  }

  const rootChildren: ReactNode[] = []
  const stack: Array<{
    tagName: string
    reactTag: string
    props: Record<string, unknown>
    children: ReactNode[]
  }> = []
  let keyCounter = 0

  const pushNode = (element: ReactNode) => {
    const top = stack[stack.length - 1]
    if (top) {
      top.children.push(element)
    } else {
      rootChildren.push(element)
    }
  }

  const closeToIndex = (targetIndex: number) => {
    while (stack.length > targetIndex) {
      const popped = stack.pop()
      if (popped) {
        pushNode(
          createSafeInlineElement(
            popped.reactTag,
            popped.props,
            `inline-html-${keyCounter++}`,
            popped.children
          )
        )
      }
    }
  }

  nodes.forEach((node, index) => {
    if (node.type !== 'html') {
      pushNode(
        <MarkdownPhrasingContentItem
          key={`phrasing-${index}`}
          node={node}
          renderHtml={renderHtml}
        />
      )
      return
    }

    const token = parseInlineHtmlToken(node.value)
    switch (token.kind) {
      case 'comment':
      case 'drop':
        return
      case 'br':
        pushNode(<br key={`inline-br-${keyCounter++}`} />)
        return
      case 'wbr':
        pushNode(<wbr key={`inline-wbr-${keyCounter++}`} />)
        return
      case 'raw_text':
        pushNode(token.text)
        return
      case 'void':
        pushNode(
          createSafeInlineElement(token.reactTag, token.props, `inline-void-${keyCounter++}`)
        )
        return
      case 'open':
        stack.push({
          tagName: token.tagName,
          reactTag: token.reactTag,
          props: token.props,
          children: [],
        })
        return
      case 'close': {
        for (let i = stack.length - 1; i >= 0; i -= 1) {
          if (stack[i].tagName === token.tagName) {
            closeToIndex(i)
            break
          }
        }
        return
      }
    }
  })

  if (stack.length > 0) {
    closeToIndex(0)
  }

  return <>{rootChildren}</>
})

const MarkdownPhrasingContentItem = memo(function MarkdownPhrasingContentItem({
  node,
  renderHtml,
}: {
  node: PhrasingContent
  renderHtml: boolean
}) {
  switch (node.type) {
    case 'inlineMath':
      return <InlineMath value={node.value} />
    case 'break':
      return <br />
    case 'emphasis':
      return (
        <em>
          <MarkdownPhrasingContent nodes={node.children} renderHtml={renderHtml} />
        </em>
      )
    case 'image':
      return <ImageAsLink node={node} />
    case 'html':
      return <Html value={node.value} />
    case 'inlineCode':
      return <code>{node.value}</code>
    case 'link':
      return (
        <Link node={node}>
          <MarkdownPhrasingContent nodes={node.children} renderHtml={renderHtml} />
        </Link>
      )
    case 'strong':
      return (
        <strong>
          <MarkdownPhrasingContent nodes={node.children} renderHtml={renderHtml} />
        </strong>
      )
    case 'text':
      return <TextContent>{node.value}</TextContent>
    case 'citation':
      return <CitationLink source={node.source} />
    default:
      // 删除线、脚注、引用式链接已在解析时换成文本
      return null
  }
})

// 按 \n 拆行插 <br>：源文每个换行（含软换行）都渲染为视觉换行
const TextContent = memo(function TextContent({ children }: { children: string }) {
  if (!children.includes('\n')) {
    return children
  }
  const result: ReactNode[] = []
  children.split(/\r?\n/).forEach((line, index) => {
    if (index > 0) {
      result.push(<br key={index} />)
    }
    if (line) {
      result.push(line)
    }
  })
  return result
})

const MarkdownBlockItem = memo(function MarkdownBlockItem({
  node,
  loading,
  renderHtml,
}: {
  node: BlockContent | DefinitionContent
  loading: boolean
  renderHtml: boolean
}) {
  switch (node.type) {
    case 'math':
      return <MathBlock value={node.value} />
    case 'thematicBreak':
      return <hr />
    case 'blockquote':
      return (
        <blockquote>
          <MarkdownBlockContentOrDefinitionContent
            nodes={node.children}
            loading={loading}
            renderHtml={renderHtml}
          />
        </blockquote>
      )
    case 'html':
      return <BlockHtml value={node.value} renderHtml={renderHtml} />
    case 'heading':
      return node.children.length === 0
        ? null
        : createElement(
            `h${node.depth}`,
            undefined,
            <MarkdownPhrasingContent nodes={node.children} renderHtml={renderHtml} />
          )
    case 'paragraph':
      return (
        <p className="ds-markdown-paragraph">
          <MarkdownPhrasingContent nodes={node.children} renderHtml={renderHtml} />
        </p>
      )
    case 'code':
      return <CodeBlock code={node.value} infostring={node.lang || 'text'} loading={loading} />
    case 'table':
      return <Table node={node} renderHtml={renderHtml} />
    case 'list':
      return <List node={node} loading={loading} renderHtml={renderHtml} />
    default:
      // 脚注与定义已在解析时换成段落
      return null
  }
})

const MarkdownBlockContentOrDefinitionContent = memo(
  function MarkdownBlockContentOrDefinitionContent({
    nodes,
    loading,
    renderHtml,
  }: {
    nodes: Array<BlockContent | DefinitionContent>
    loading: boolean
    renderHtml: boolean
  }) {
    const lastIndex = nodes.length - 1
    return nodes.map((node, index) => (
      <MarkdownBlockItem
        key={index}
        node={node}
        loading={loading && index === lastIndex}
        renderHtml={renderHtml}
      />
    ))
  }
)

export const MarkdownAstRenderer = memo(function MarkdownAstRenderer({
  ast,
  onUpdate,
  className,
  loading = false,
  renderHtml = false,
  bare = false,
  selectScope,
}: {
  ast: Root
  className?: string
  loading?: boolean
  renderHtml?: boolean
  bare?: boolean
  selectScope?: string
  /**
   * layoutEffect 之后触发 -> 进行页面滚动
   */
  onUpdate: () => void
}) {
  const onUpdateRef = useRef<() => void>(() => 0)
  onUpdateRef.current = onUpdate
  useLayoutEffect(() => {
    onUpdateRef.current()
  }, [ast.children])

  return useMemo(() => {
    const content = (
      <MarkdownBlockContentOrDefinitionContent
        nodes={ast.children as Array<BlockContent | DefinitionContent>}
        loading={loading}
        renderHtml={renderHtml}
      />
    )
    if (bare) {
      return content
    }
    return (
      <div className={clsx('ds-markdown', className)} data-select-scope={selectScope}>
        {/* 解析器在根节点下产出块级内容。 */}
        {content}
      </div>
    )
  }, [className, ast.children, loading, renderHtml, bare, selectScope])
})
