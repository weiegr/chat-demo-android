/**
 * KaTeX 把 array 的各行按基线定位，直接允许换行会导致相邻行重叠。
 * 只重排独立的单列文字盒子，保留原 MathML 和 KaTeX 已转义、着色的文字。
 * 公式、多列、嵌套盒子或无法识别的结构沿用原始输出。
 */
export const layoutMathCard = (html: string): string | null => {
  const template = document.createElement('template')
  template.innerHTML = html
  const root = template.content
  const table = root.querySelector(
    'semantics > mrow > mpadded:only-child > mstyle:only-child > mtable:only-child[columnalign="left"]'
  )
  const frame = root.querySelector<HTMLElement>('.fcolorbox, .colorbox')
  const visual = root.querySelector<HTMLElement>('.katex-html')
  if (!table || !frame || !visual || table.children.length < 2) {
    return null
  }
  if (table.querySelector(':not(mtr):not(mtd):not(mstyle):not(mrow):not(mspace):not(mtext)')) {
    return null
  }

  const rows = visual.querySelectorAll<HTMLElement>(
    '.mtable > .col-align-l > .vlist-t > .vlist-r:first-child > .vlist > span > .mord'
  )
  if (rows.length !== table.children.length) {
    return null
  }
  const lines = table.getAttribute('rowlines')?.split(' ') ?? []
  const card = document.createElement('span')
  card.className = 'ds-math-card'
  card.style.backgroundColor = frame.style.backgroundColor
  // 显式白底的盒子在深色模式下也要能读到未指定文字颜色的部分。
  if (['white', 'rgb(255, 255, 255)'].includes(frame.style.backgroundColor)) {
    card.style.color = '#202124'
  }
  if (frame.style.borderColor) {
    card.style.borderColor = frame.style.borderColor
    card.style.setProperty('--card-rule', frame.style.borderColor)
  }

  for (const [index, row] of rows.entries()) {
    const line = document.createElement('span')
    line.className = 'ds-math-row'
    const rule = lines[index - 1]
    if (rule === 'solid' || rule === 'dashed') {
      line.style.setProperty('--row-rule', rule)
    }
    if (index === 0 && lines[0] && lines[0] !== 'none') {
      line.classList.add('ds-math-heading')
    }

    // 以 \quad 等显式间隔分组，同一组内的颜色和字重变化不产生额外间隔。
    let field: HTMLElement | undefined
    for (const child of Array.from(row.children)) {
      if (child.classList.contains('mspace')) {
        field = undefined
        continue
      }
      if (!field) {
        field = document.createElement('span')
        line.append(field)
      }
      field.append(child)
    }
    if (
      line.childElementCount >= 2 &&
      /^\d+[.、]?$/.test(line.firstElementChild?.textContent ?? '')
    ) {
      line.classList.add('ds-math-numbered')
    }
    card.append(line)
  }
  visual.textContent = ''
  visual.append(card)
  return template.innerHTML
}
