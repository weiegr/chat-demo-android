import type { Nodes } from 'mdast'
import { toMdAst } from './parse.js'

const MARKER = 'display-only'
const SUMMARY_PREFIX = `${MARKER}:`

export const DISPLAY_ONLY_MATH_PROMPT =
  `纯排版的 LaTeX 块用「$$ ${MARKER}」作为首行，末行单独写「$$」。` +
  `这种块只在界面显示。需要后续对话记住的状态、数值或事实用「$$ ${SUMMARY_PREFIX} 简短事实」作为首行。` +
  '需要理解或推导的数学公式用常规格式。'

// 回复块不可变。历史重放、RP 预算和记忆读取可复用同一段正文的投影。
const historyText = new WeakMap<object, Map<string, string>>()

const removeDisplayOnlyBlocks = (markdown: string): string => {
  const parts: string[] = []
  let offset = 0
  // Markdown 解析器会跳过开头的 BOM，节点偏移量从其后开始。
  const bom = markdown.charCodeAt(0) === 0xfeff ? 1 : 0

  const visit = (node: Nodes) => {
    if (node.type === 'math') {
      const meta = node.meta?.trim()
      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (
        !meta ||
        (meta !== MARKER && !meta.startsWith(SUMMARY_PREFIX)) ||
        start === undefined ||
        end === undefined ||
        !markdown.startsWith('$$', start + bom)
      ) {
        return
      }
      parts.push(markdown.slice(offset, start + bom), meta.slice(SUMMARY_PREFIX.length).trim())
      offset = end + bom
    } else if ('children' in node) {
      node.children.forEach(visit)
    }
  }

  visit(toMdAst(markdown, { sources: undefined, disableLink: false, cache: true }))
  if (offset === 0) {
    return markdown
  }
  parts.push(markdown.slice(offset))
  const projected = parts.join('')
  // 留下一个极短的回复，避免历史装配因回答为空而把这一轮用户问题也丢掉。
  return projected.trim() ? projected : '【界面装饰】'
}

/** 用原文位置裁剪历史，保留其余文本的格式和顺序。 */
export const omitDisplayOnlyMath = (markdown: string, sourceBlocks: object): string => {
  if (!markdown.includes(MARKER)) {
    return markdown
  }
  let cached = historyText.get(sourceBlocks)
  if (!cached) {
    cached = new Map()
    historyText.set(sourceBlocks, cached)
  }
  const previous = cached.get(markdown)
  if (previous !== undefined) {
    return previous
  }
  const projected = removeDisplayOnlyBlocks(markdown)
  cached.set(markdown, projected)
  return projected
}
