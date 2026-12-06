const AT_RULE_NAMES = new Set(['media', 'supports', 'container'])
const SKIP_PROPERTIES = new Set(['backdrop-filter', '-webkit-backdrop-filter', 'filter'])
const PX_RE = /(?<![a-zA-Z0-9_])(-?(?:\d+\.?\d*|\.\d+))px(?![a-zA-Z0-9_-])/g

/**
 * 跳过字符串字面量、注释与 url(...) 后向前扫描直到闭合引号/括号。
 */
const skipString = (source, start) => {
  const quote = source[start]
  let i = start + 1
  while (i < source.length) {
    if (source[i] === '\\') {
      i += 2
      continue
    }
    if (source[i] === quote) {
      return i + 1
    }
    i += 1
  }
  return i
}

const skipComment = (source, start) => {
  const end = source.indexOf('*/', start + 2)
  return end === -1 ? source.length : end + 2
}

const skipParenGroup = (source, start) => {
  let depth = 1
  let i = start + 1
  while (i < source.length && depth > 0) {
    const ch = source[i]
    if (ch === '"' || ch === "'") {
      i = skipString(source, i)
      continue
    }
    if (ch === '/' && source[i + 1] === '*') {
      i = skipComment(source, i)
      continue
    }
    if (ch === '(') {
      depth += 1
    } else if (ch === ')') {
      depth -= 1
    }
    i += 1
  }
  return i
}

const isWordChar = (ch) => Boolean(ch && /[a-zA-Z0-9_-]/.test(ch))

const replacePxSegment = (segment, rootValue, minPixelValue) =>
  segment.replace(PX_RE, (match, numStr) => {
    const num = Number(numStr)
    if (!Number.isFinite(num) || Math.abs(num) <= minPixelValue) {
      return match
    }
    const rem = Number.parseFloat((num / rootValue).toFixed(4))
    return `${rem}rem`
  })

/**
 * 对 CSS 声明的值部分执行 px -> rem 替换：
 * 跳过注释、字符串、url(...)，以及 var(--xxx...) 的自定义属性名。
 */
const transformValuePxToRem = (value, rootValue, minPixelValue) => {
  let out = ''
  let chunkStart = 0
  let i = 0

  while (i < value.length) {
    const ch = value[i]

    if (ch === '"' || ch === "'") {
      out += replacePxSegment(value.slice(chunkStart, i), rootValue, minPixelValue)
      const end = skipString(value, i)
      out += value.slice(i, end)
      i = end
      chunkStart = i
      continue
    }

    if (ch === '/' && value[i + 1] === '*') {
      out += replacePxSegment(value.slice(chunkStart, i), rootValue, minPixelValue)
      const end = skipComment(value, i)
      out += value.slice(i, end)
      i = end
      chunkStart = i
      continue
    }

    // 跳过 url(...) 内容
    if (
      (ch === 'u' || ch === 'U') &&
      !isWordChar(value[i - 1]) &&
      value.slice(i, i + 4).toLowerCase() === 'url('
    ) {
      out += replacePxSegment(value.slice(chunkStart, i), rootValue, minPixelValue)
      const end = skipParenGroup(value, i + 3)
      out += value.slice(i, end)
      i = end
      chunkStart = i
      continue
    }

    // 保护 var(--custom-prop-name, fallback) 中的 --custom-prop-name
    if (
      (ch === 'v' || ch === 'V') &&
      !isWordChar(value[i - 1]) &&
      value.slice(i, i + 4).toLowerCase() === 'var('
    ) {
      let cursor = i + 4
      while (cursor < value.length && /\s/.test(value[cursor])) {
        cursor += 1
      }
      if (value[cursor] === '-' && value[cursor + 1] === '-') {
        while (cursor < value.length && value[cursor] !== ',' && value[cursor] !== ')') {
          if (value[cursor] === '/' && value[cursor + 1] === '*') {
            cursor = skipComment(value, cursor)
          } else {
            cursor += 1
          }
        }
        out += replacePxSegment(value.slice(chunkStart, i), rootValue, minPixelValue)
        out += value.slice(i, cursor)
        i = cursor
        chunkStart = i
        continue
      }
    }

    i += 1
  }

  out += replacePxSegment(value.slice(chunkStart), rootValue, minPixelValue)
  return out
}

/** 查找顶层（非注释/字符串/括号内）第一个冒号索引 */
const findTopLevelColon = (stmt) => {
  let parenDepth = 0
  let bracketDepth = 0
  let i = 0
  while (i < stmt.length) {
    const ch = stmt[i]
    if (ch === '"' || ch === "'") {
      i = skipString(stmt, i)
      continue
    }
    if (ch === '/' && stmt[i + 1] === '*') {
      i = skipComment(stmt, i)
      continue
    }
    if (ch === '(') {
      parenDepth += 1
    } else if (ch === ')') {
      if (parenDepth > 0) parenDepth -= 1
    } else if (ch === '[') {
      bracketDepth += 1
    } else if (ch === ']') {
      if (bracketDepth > 0) bracketDepth -= 1
    } else if (ch === ':' && parenDepth === 0 && bracketDepth === 0) {
      return i
    }
    i += 1
  }
  return -1
}

/** 去除前导空白与注释后提取属性名 */
const extractPropertyName = (rawProp) => {
  let s = ''
  let i = 0
  while (i < rawProp.length) {
    if (rawProp[i] === '/' && rawProp[i + 1] === '*') {
      i = skipComment(rawProp, i)
      continue
    }
    s += rawProp[i]
    i += 1
  }
  return s.trim().toLowerCase()
}

const hasKeepPxMarker = (text) => /\/\*\s*keep-px\s*\*\//i.test(text)

/** 检查分号后同行紧邻注释是否包含 keep-px 标记 */
const hasTrailingKeepPxComment = (source, semiIndex) => {
  let i = semiIndex + 1
  while (i < source.length) {
    const ch = source[i]
    if (ch === ' ' || ch === '\t') {
      i += 1
      continue
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = skipComment(source, i)
      if (hasKeepPxMarker(source.slice(i, end))) {
        return true
      }
      i = end
      continue
    }
    break
  }
  return false
}

const readAtRuleName = (source, atIndex) => {
  let i = atIndex + 1
  while (i < source.length && /[a-zA-Z-]/.test(source[i])) {
    i += 1
  }
  return source.slice(atIndex + 1, i).toLowerCase()
}

/**
 * 将 CSS 源码中的像素单位按 rootValue 转为 rem，
 * 同时保护媒体查询/特性查询条件、<= minPixelValue 的细线边框、backdrop-filter/filter 与 keep-px 声明。
 */
const transformCssPxToRem = (source, { rootValue = 16, minPixelValue = 1.5 } = {}) => {
  let out = ''
  let stmtStart = 0
  let inAtRuleHeader = false
  let protectAtRuleHeader = false
  let parenDepth = 0
  let i = 0

  const flushDeclaration = (endIndex, semiIndex) => {
    const stmt = source.slice(stmtStart, endIndex)
    if (inAtRuleHeader) {
      out += stmt
      return
    }
    const colonIdx = findTopLevelColon(stmt)
    if (colonIdx === -1) {
      out += stmt
      return
    }
    const rawProp = stmt.slice(0, colonIdx)
    const rawValue = stmt.slice(colonIdx + 1)
    const propName = extractPropertyName(rawProp)
    if (
      SKIP_PROPERTIES.has(propName) ||
      hasKeepPxMarker(stmt) ||
      (semiIndex !== -1 && hasTrailingKeepPxComment(source, semiIndex))
    ) {
      out += stmt
      return
    }
    out += rawProp + ':' + transformValuePxToRem(rawValue, rootValue, minPixelValue)
  }

  while (i < source.length) {
    const ch = source[i]

    if (ch === '"' || ch === "'") {
      i = skipString(source, i)
      continue
    }

    if (ch === '/' && source[i + 1] === '*') {
      i = skipComment(source, i)
      continue
    }

    if (ch === '(') {
      parenDepth += 1
      i += 1
      continue
    }

    if (ch === ')') {
      if (parenDepth > 0) parenDepth -= 1
      i += 1
      continue
    }

    if (ch === '@' && parenDepth === 0 && !inAtRuleHeader) {
      const atName = readAtRuleName(source, i)
      inAtRuleHeader = true
      protectAtRuleHeader = AT_RULE_NAMES.has(atName) || atName.length > 0
      i += 1
      continue
    }

    if (ch === '{' && parenDepth === 0) {
      out += source.slice(stmtStart, i + 1)
      inAtRuleHeader = false
      protectAtRuleHeader = false
      stmtStart = i + 1
      i += 1
      continue
    }

    if (ch === ';' && parenDepth === 0) {
      if (inAtRuleHeader && protectAtRuleHeader) {
        out += source.slice(stmtStart, i + 1)
      } else {
        flushDeclaration(i, i)
        out += ';'
      }
      inAtRuleHeader = false
      protectAtRuleHeader = false
      stmtStart = i + 1
      i += 1
      continue
    }

    if (ch === '}' && parenDepth === 0) {
      flushDeclaration(i, -1)
      out += '}'
      inAtRuleHeader = false
      protectAtRuleHeader = false
      stmtStart = i + 1
      i += 1
      continue
    }

    i += 1
  }

  if (stmtStart < source.length) {
    flushDeclaration(source.length, -1)
  }

  return out
}

module.exports = function pxToRemLoader(source) {
  const options = typeof this.getOptions === 'function' ? this.getOptions() : {}
  return transformCssPxToRem(source, options)
}

module.exports.transformCssPxToRem = transformCssPxToRem
