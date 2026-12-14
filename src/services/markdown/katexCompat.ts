/**
 * KaTeX 0.16 文本模式兼容修复：
 * 仅在原始 renderToString 抛错后作为二次尝试调用，不影响任何标准数学公式。
 * 解决官方导出 / RP 样式模板中常见的两类 KaTeX 文本模式报错：
 * 1. `\textsf{}` / `\textbf{}` / `\text{}` / `\colorbox{}{}` / `\fcolorbox{}{}{}` 内的中文中圆点 `·`（U+00B7）
 *    在 KaTeX 文本模式下映射为未定义的 `\cdotp`，以及部分数学 Unicode 符号报错；
 * 2. 文本模式内直接嵌套 `\begin{array}...\end{array}` 等数学环境、`\substack{...}` 等数学排版命令，
 *    或常见数学符号命令（如 `\cdot`、`\bullet`）触发的
 *    `Can't use function '\begin' in text mode` / `Undefined control sequence`。
 */

/** 进入文本模式的命令 -> 进入文本参数前需先原样保留的必填花括号参数数量 */
const TEXT_MODE_COMMANDS: Record<string, number> = {
  text: 0,
  textrm: 0,
  textsf: 0,
  texttt: 0,
  textbf: 0,
  textit: 0,
  textup: 0,
  textnormal: 0,
  textmd: 0,
  emph: 0,
  hbox: 0,
  mbox: 0,
  fbox: 0,
  raisebox: 1,
  colorbox: 1,
  fcolorbox: 2,
}

/** 文本模式下允许自动切入内联数学模式渲染的 KaTeX 数学环境 */
const MATH_MODE_ENVIRONMENTS = new Set([
  'array',
  'darray',
  'matrix',
  'pmatrix',
  'bmatrix',
  'Bmatrix',
  'vmatrix',
  'Vmatrix',
  'matrix*',
  'pmatrix*',
  'bmatrix*',
  'Bmatrix*',
  'vmatrix*',
  'Vmatrix*',
  'smallmatrix',
  'subarray',
  'cases',
  'dcases',
  'rcases',
  'drcases',
  'align',
  'align*',
  'aligned',
  'split',
  'gathered',
  'gather',
  'gather*',
  'alignat',
  'alignat*',
  'alignedat',
  'equation',
  'equation*',
  'CD',
])

/** 文本模式下允许自动切入内联数学模式渲染的排版命令 -> 必填花括号参数数量 */
const MATH_MODE_COMMANDS: Record<string, number> = {
  substack: 1,
  overrightarrow: 1,
  overleftarrow: 1,
  overline: 1,
  underline: 1,
  widehat: 1,
  widetilde: 1,
  overbrace: 1,
  underbrace: 1,
  sqrt: 1,
  mathbb: 1,
  mathcal: 1,
  mathfrak: 1,
  mathscr: 1,
  mathsf: 1,
  mathit: 1,
  mathbf: 1,
  mathrm: 1,
  xrightarrow: 1,
  xleftarrow: 1,
  xRightarrow: 1,
  xLeftarrow: 1,
  xleftrightarrow: 1,
  xLeftrightarrow: 1,
  overset: 2,
  underset: 2,
  stackrel: 2,
  frac: 2,
  dfrac: 2,
  tfrac: 2,
  binom: 2,
}

/** 文本模式下允许自动切入内联数学模式渲染的装饰/运算符控制序列 */
const MATH_ONLY_SYMBOLS = new Set([
  'cdot',
  'cdotp',
  'bullet',
  'star',
  'diamond',
  'circ',
  'times',
  'div',
  'pm',
  'mp',
  'to',
  'rightarrow',
  'leftarrow',
  'leftrightarrow',
  'Rightarrow',
  'Leftarrow',
  'Leftrightarrow',
  'heartsuit',
  'spadesuit',
  'clubsuit',
  'diamondsuit',
  'triangle',
  'triangledown',
  'checkmark',
  'perp',
  // 几何与装饰
  'blacktriangle',
  'blacktriangledown',
  'blacktriangleleft',
  'blacktriangleright',
  'triangleleft',
  'triangleright',
  'bigtriangleup',
  'bigtriangledown',
  'blacksquare',
  'square',
  'Box',
  'lozenge',
  'blacklozenge',
  'bigcirc',
  'bigstar',
  'ast',
  'dagger',
  'ddagger',
  'flat',
  'natural',
  'sharp',
  'maltese',
  // 箭头
  'rightsquigarrow',
  'leftrightsquigarrow',
  'leadsto',
  'mapsto',
  'longmapsto',
  'longrightarrow',
  'longleftarrow',
  'longleftrightarrow',
  'Longrightarrow',
  'Longleftarrow',
  'Longleftrightarrow',
  'hookrightarrow',
  'hookleftarrow',
  'uparrow',
  'downarrow',
  'updownarrow',
  'Uparrow',
  'Downarrow',
  'Updownarrow',
  'nearrow',
  'searrow',
  'swarrow',
  'nwarrow',
  'curvearrowleft',
  'curvearrowright',
  'circlearrowleft',
  'circlearrowright',
  'twoheadrightarrow',
  'twoheadleftarrow',
  'rightharpoonup',
  'rightharpoondown',
  'leftharpoonup',
  'leftharpoondown',
  // 常用数学运算符与关系符
  'infty',
  'partial',
  'nabla',
  'forall',
  'exists',
  'nexists',
  'emptyset',
  'varnothing',
  'angle',
  'measuredangle',
  'sphericalangle',
  'parallel',
  'approx',
  'equiv',
  'sim',
  'simeq',
  'cong',
  'neq',
  'ne',
  'le',
  'leq',
  'ge',
  'geq',
  'll',
  'gg',
  'subset',
  'supset',
  'subseteq',
  'supseteq',
  'in',
  'notin',
  'ni',
  'cup',
  'cap',
  'oplus',
  'otimes',
  'odot',
  'ominus',
  'oslash',
  'vee',
  'wedge',
  'neg',
  'lnot',
  'land',
  'lor',
  'vdash',
  'models',
  'therefore',
  'because',
  'propto',
  'mid',
  'nmid',
  'vdots',
  'cdots',
  'ddots',
  'ldots',
  'dots',
])

/** 在 KaTeX 文本模式中直接出现会抛 parse error、但切入数学模式即可正常显示的 Unicode 符号 */
const MATH_ONLY_UNICODE = new Set([
  '\u203C', // ‼
  '\u2209', // ∉
  '\u220C', // ∌
  '\u220F', // ∏
  '\u2210', // ∐
  '\u2211', // ∑
  '\u222B', // ∫
  '\u222C', // ∬
  '\u222D', // ∭
  '\u222E', // ∮
  '\u222F', // ∯
  '\u2230', // ∰
  '\u2237', // ∷
  '\u2239', // ∹
  '\u2254', // ≔
  '\u2255', // ≕
  '\u2258', // ≘
  '\u2259', // ≙
  '\u225A', // ≚
  '\u225B', // ≛
  '\u225D', // ≝
  '\u225E', // ≞
  '\u225F', // ≟
  '\u2260', // ≠
  '\u22C0', // ⋀
  '\u22C1', // ⋁
  '\u22C2', // ⋂
  '\u22C3', // ⋃
  '\u231C', // ⌜
  '\u231D', // ⌝
  '\u231E', // ⌞
  '\u231F', // ⌟
  '\u27C2', // ⟂
  '\u27E6', // ⟦
  '\u27E7', // ⟧
  '\u2983', // ⦃
  '\u2984', // ⦄
  '\u29B5', // ⦵
  '\u2A00', // ⨀
  '\u2A01', // ⨁
  '\u2A02', // ⨂
  '\u2A04', // ⨄
  '\u2A06', // ⨆
  '\u2A74', // ⩴
])

const isAsciiLetter = (ch: string | undefined): boolean =>
  ch !== undefined && ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z'))

/** 从指定索引跳过空白并读取一组完整配对的 `{...}`，返回起止索引；未配对返回 null */
const readBracedGroup = (
  input: string,
  from: number
): { start: number; end: number; inner: string } | null => {
  let i = from
  while (
    i < input.length &&
    (input[i] === ' ' || input[i] === '\t' || input[i] === '\r' || input[i] === '\n')
  ) {
    i++
  }
  if (input[i] !== '{') {
    return null
  }
  const start = i
  let depth = 0
  while (i < input.length) {
    const ch = input[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '{') {
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) {
        return { start, end: i + 1, inner: input.slice(start + 1, i) }
      }
    }
    i++
  }
  return null
}

export type KatexCompatOptions = {
  /** 为 true 时，在粗体文本上下文（如 \textbf{...}）切入数学模式时外包 \textmd{$...$}，避开 KaTeX 缺失 AMS-Bold 字体度量报错 */
  avoidBoldMath?: boolean
}

type CompatContext = {
  inTextMode: boolean
  inBold: boolean
  restoreBold: boolean
  avoidBoldMath: boolean
}

/** 从指定索引跳过空白并读取一组可选的 `[...]` 参数（跳过转义字符与嵌套 `{...}`），未遇到或未闭合返回 null */
const readOptionalBracketGroup = (
  input: string,
  from: number
): { start: number; end: number } | null => {
  let i = from
  while (
    i < input.length &&
    (input[i] === ' ' || input[i] === '\t' || input[i] === '\r' || input[i] === '\n')
  ) {
    i++
  }
  if (input[i] !== '[') {
    return null
  }
  const start = i
  let braceDepth = 0
  i++
  while (i < input.length) {
    const ch = input[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '{') {
      braceDepth++
    } else if (ch === '}' && braceDepth > 0) {
      braceDepth--
    } else if (ch === ']' && braceDepth === 0) {
      return { start, end: i + 1 }
    }
    i++
  }
  return null
}

/** 从 `$` 之后查找配对的单个结束 `$` 索引，未配对返回 -1 */
const findClosingDollar = (input: string, from: number): number => {
  let i = from
  while (i < input.length) {
    const ch = input[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '$') {
      if (input[i + 1] === '$') {
        return -1
      }
      return i
    }
    i++
  }
  return -1
}

/** 从 `\(` 之后查找配对的 `\)` 中 `\` 的索引，未配对返回 -1 */
const findClosingParenMath = (input: string, from: number): number => {
  let i = from
  while (i < input.length) {
    if (input[i] === '\\') {
      if (input[i + 1] === ')') {
        return i
      }
      i += 2
      continue
    }
    i++
  }
  return -1
}

/** 从 `\begin{env}` 之后查找配对的 `\end{env}`（支持同名嵌套），未闭合返回 null */
const findMatchingEnvironmentEnd = (
  input: string,
  from: number,
  envName: string
): { bodyEnd: number; end: number } | null => {
  let i = from
  let depth = 1
  while (i < input.length) {
    if (input[i] !== '\\') {
      i++
      continue
    }
    const next = input[i + 1]
    if (!next) {
      return null
    }
    if (!isAsciiLetter(next)) {
      i += 2
      continue
    }
    let cmdEnd = i + 2
    while (cmdEnd < input.length && isAsciiLetter(input[cmdEnd])) {
      cmdEnd++
    }
    const cmd = input.slice(i + 1, cmdEnd)
    if (cmd === 'begin' || cmd === 'end') {
      const nameGroup = readBracedGroup(input, cmdEnd)
      if (nameGroup && nameGroup.inner.trim() === envName) {
        if (cmd === 'begin') {
          depth++
        } else {
          depth--
          if (depth === 0) {
            return { bodyEnd: i, end: nameGroup.end }
          }
        }
        i = nameGroup.end
        continue
      }
    }
    i = cmdEnd
  }
  return null
}

const wrapInlineMath = (mathBody: string, wrapNoBold: boolean): string =>
  wrapNoBold ? `\\textmd{$${mathBody}$}` : `$${mathBody}$`

/** 递归改写公式片段；仅在 inTextMode 为 true 时做文本模式兼容转换 */
const transformSegment = (input: string, ctx: CompatContext): string => {
  let out = ''
  let i = 0
  let inlineMath = false
  let boldActive = ctx.inBold

  while (i < input.length) {
    const ch = input[i]

    // 文本模式内的内联数学切换 $...$
    if (ctx.inTextMode && ch === '$') {
      if (!inlineMath && ctx.avoidBoldMath && boldActive && input[i + 1] !== '$') {
        const closeIdx = findClosingDollar(input, i + 1)
        if (closeIdx !== -1) {
          const inner = transformSegment(input.slice(i + 1, closeIdx), {
            inTextMode: false,
            inBold: false,
            restoreBold: true,
            avoidBoldMath: ctx.avoidBoldMath,
          })
          out += `\\textmd{$${inner}$}`
          i = closeIdx + 1
          continue
        }
      }
      inlineMath = !inlineMath
      out += ch
      i++
      continue
    }

    const activeText = ctx.inTextMode && !inlineMath

    if (ch === '\\') {
      const next = input[i + 1]
      if (!next) {
        out += ch
        i++
        continue
      }
      // 控制符号（非字母，如 \\、\{、\}、\$、\ ）原样透传；文本模式内的 \( / \) 同步切换数学态
      if (!isAsciiLetter(next)) {
        if (activeText && next === '(' && ctx.avoidBoldMath && boldActive) {
          const closeIdx = findClosingParenMath(input, i + 2)
          if (closeIdx !== -1) {
            const inner = transformSegment(input.slice(i + 2, closeIdx), {
              inTextMode: false,
              inBold: false,
              restoreBold: true,
              avoidBoldMath: ctx.avoidBoldMath,
            })
            out += `\\textmd{$${inner}$}`
            i = closeIdx + 2
            continue
          }
        }
        if (ctx.inTextMode && next === '(') {
          inlineMath = true
        } else if (ctx.inTextMode && next === ')') {
          inlineMath = false
        }
        out += ch + next
        i += 2
        continue
      }
      let end = i + 2
      while (end < input.length && isAsciiLetter(input[end])) {
        end++
      }
      const cmd = input.slice(i + 1, end)

      // 进入文本模式的命令：递归处理其文本参数，并追踪粗体字重以便按需解除 AMS-Bold 继承
      if (Object.hasOwn(TEXT_MODE_COMMANDS, cmd)) {
        const prefixArgCount = TEXT_MODE_COMMANDS[cmd]
        let cursor = end
        let prefixText = ''
        let ok = true
        for (let a = 0; a < prefixArgCount; a++) {
          const arg = readBracedGroup(input, cursor)
          if (!arg) {
            ok = false
            break
          }
          prefixText += input.slice(cursor, arg.end)
          cursor = arg.end
        }
        const body = ok ? readBracedGroup(input, cursor) : null
        if (ok && body) {
          const gap = input.slice(cursor, body.start)
          const isExplicitWeight = cmd === 'textbf' || cmd === 'textmd' || cmd === 'textnormal'
          const shouldRestoreBold = ctx.restoreBold && !isExplicitWeight
          const childInBold =
            cmd === 'textbf'
              ? true
              : cmd === 'textmd' || cmd === 'textnormal'
                ? false
                : shouldRestoreBold
                  ? true
                  : boldActive
          const transformedBody = transformSegment(body.inner, {
            inTextMode: true,
            inBold: childInBold,
            restoreBold: false,
            avoidBoldMath: ctx.avoidBoldMath,
          })
          // 多行盒装容器（如 \fcolorbox{...}{...}{\n\begin{array}...\end{array}\n}）去掉首尾格式换行空白，防止两侧多出不对称空格
          const cleanedBody =
            (cmd === 'fcolorbox' || cmd === 'colorbox' || cmd === 'fbox') &&
            /[\r\n]/.test(transformedBody)
              ? transformedBody.replace(/^[ \t]*\r?\n\s*/, '').replace(/\s*\r?\n[ \t]*$/, '')
              : transformedBody
          const wrappedBody = shouldRestoreBold ? `\\textbf{${cleanedBody}}` : cleanedBody
          out += `\\${cmd}${prefixText}${gap}{${wrappedBody}}`
          i = body.end
          continue
        }
      }

      if (activeText) {
        if (cmd === 'bfseries' || cmd === 'bf') {
          boldActive = true
          out += `\\${cmd}`
          i = end
          continue
        }
        if (cmd === 'mdseries') {
          boldActive = false
          out += `\\${cmd}`
          i = end
          continue
        }

        // 文本模式下直接嵌套的数学环境（如 \fcolorbox{...}{...}{\begin{array}{l}...\end{array}}）：切入内联数学模式并递归修复内部
        if (cmd === 'begin') {
          const nameGroup = readBracedGroup(input, end)
          const envName = nameGroup ? nameGroup.inner.trim() : ''
          if (nameGroup && MATH_MODE_ENVIRONMENTS.has(envName)) {
            const matched = findMatchingEnvironmentEnd(input, nameGroup.end, envName)
            if (matched) {
              const wrapNoBold = ctx.avoidBoldMath && boldActive
              const childCtx: CompatContext = {
                inTextMode: false,
                inBold: wrapNoBold ? false : boldActive,
                restoreBold: wrapNoBold,
                avoidBoldMath: ctx.avoidBoldMath,
              }
              const beginPrefix = input.slice(i, nameGroup.end)
              const inner = input.slice(nameGroup.end, matched.bodyEnd)
              const endSuffix = input.slice(matched.bodyEnd, matched.end)
              const transformedInner = transformSegment(inner, childCtx)
              out += wrapInlineMath(`${beginPrefix}${transformedInner}${endSuffix}`, wrapNoBold)
              i = matched.end
              continue
            }
          }
        }

        // 文本模式下嵌套的纯数学排版命令（如 \overset、\underset、\substack、\frac 等）：切入内联数学模式渲染
        if (Object.hasOwn(MATH_MODE_COMMANDS, cmd)) {
          const argCount = MATH_MODE_COMMANDS[cmd]
          let cursor = end
          const opt = readOptionalBracketGroup(input, cursor)
          const optSegment = opt ? input.slice(cursor, opt.end) : ''
          if (opt) {
            cursor = opt.end
          }
          const args: Array<{ gap: string; inner: string }> = []
          let ok = true
          for (let a = 0; a < argCount; a++) {
            const body = readBracedGroup(input, cursor)
            if (!body) {
              ok = false
              break
            }
            args.push({ gap: input.slice(cursor, body.start), inner: body.inner })
            cursor = body.end
          }
          if (ok) {
            const wrapNoBold = ctx.avoidBoldMath && boldActive
            const childCtx: CompatContext = {
              inTextMode: false,
              inBold: wrapNoBold ? false : boldActive,
              restoreBold: wrapNoBold,
              avoidBoldMath: ctx.avoidBoldMath,
            }
            const rebuiltArgs = args
              .map(({ gap, inner }) => `${gap}{${transformSegment(inner, childCtx)}}`)
              .join('')
            out += wrapInlineMath(`\\${cmd}${optSegment}${rebuiltArgs}`, wrapNoBold)
            i = cursor
            continue
          }
        }

        // 文本模式下裸写的数学符号控制序列：包入 $...$（必要时包入 \textmd{$...$}）
        if (MATH_ONLY_SYMBOLS.has(cmd)) {
          out += wrapInlineMath(`\\${cmd}`, ctx.avoidBoldMath && boldActive)
          i = end
          continue
        }
      }

      out += `\\${cmd}`
      i = end
      continue
    }

    if (activeText) {
      if (ch === '\u00B7') {
        // 中圆点 U+00B7 在 KaTeX text mode 会被展开成未定义的 \cdotp，改用 \char"00B7 原样输出
        out += '{\\char"00B7}'
        i++
        continue
      }
      if (ch === '\u2028' || ch === '\u2029') {
        out += ' '
        i++
        continue
      }
      if (MATH_ONLY_UNICODE.has(ch)) {
        out += wrapInlineMath(ch, ctx.avoidBoldMath && boldActive)
        i++
        continue
      }
    }

    out += ch
    i++
  }

  return out
}

// 从 Markdown 复制的数组有时每行都带硬换行标记，行分隔符也被二次转义。
// 仅在完整的这类输入中还原，保留普通数组的换行和显式空行。
const restoreArrayLines = (input: string): string => {
  if (!input.includes('\\begin{array}') || !input.includes('\\end{array}')) {
    return input
  }
  const lines = input
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
  if (lines.length < 3 || !lines.every((line) => !line || line.endsWith('\\'))) {
    return input
  }
  return lines
    .map((line) => {
      const slashes = line.match(/\\+$/)?.[0].length
      if (slashes === 1 || slashes === 3) {
        return line.slice(0, -1)
      }
      return slashes === 5 ? line.slice(0, -3) : line
    })
    .join('\n')
}

/** 对 KaTeX 原样渲染失败的表达式尝试做文本模式兼容归一化 */
export const normalizeKatexCompat = (input: string, options: KatexCompatOptions = {}): string =>
  transformSegment(restoreArrayLines(input), {
    inTextMode: false,
    inBold: false,
    restoreBold: false,
    avoidBoldMath: Boolean(options.avoidBoldMath),
  })
