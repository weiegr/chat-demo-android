// Node 22.18+ and the Chrome setup in checks/README.md: node --test checks/math.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import katex from 'katex'
import { chromium } from 'playwright-core'
import { layoutMathCard } from '../src/components/markdown/mathCard.ts'
import { normalizeKatexCompat } from '../src/services/markdown/katexCompat.ts'
import { toMdAst } from '../src/services/markdown/parse.ts'

const cardLines = [
  '\\fcolorbox{orange}{white}{',
  '\\begin{array}{l}',
  '\\textbf{标题} \\\\',
  '\\hline',
  '\\textbf{1} \\quad \\text{正文} \\quad \\textcolor{red}{热} \\\\',
  '\\end{array}',
  '}',
]

test('pasted hard breaks and escaped row separators give the same array as plain TeX', () => {
  const expected = normalizeKatexCompat(cardLines.join('\n'))
  for (const repeat of [1, 2]) {
    const lines = cardLines.map((line) => line.replaceAll('\\\\', '\\\\'.repeat(repeat)))
    const input = ['$$', ...lines, '$$'].join('\\\r\n')
    const [node] = toMdAst(input, { disableLink: true }).children
    assert.equal(node.type, 'math')
    assert.equal(normalizeKatexCompat(node.value), expected)
  }
  const spaced = '\\begin{array}{l}\na \\\\\\\\\nb\n\\end{array}'
  assert.equal(normalizeKatexCompat(spaced), spaced)
})

test('text cards keep their fields and MathML, while math and multiple columns stay native', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }
  )
  t.after(() => browser.close())
  const page = await browser.newPage()
  const layout = (source) =>
    page.evaluate(
      layoutMathCard,
      katex.renderToString(normalizeKatexCompat(source), { displayMode: true, strict: false })
    )
  const source = cardLines.join('\n')
  const result = await layout(source)
  assert.ok(result)
  await page.setContent(result)
  assert.equal(await page.locator('mtr').count(), 2)
  assert.equal(await page.locator('.ds-math-row').count(), 2)
  assert.deepEqual(await page.locator('.ds-math-numbered > span').allTextContents(), [
    '1',
    '正文',
    '热',
  ])
  assert.equal(await layout(source.replace('\\text{正文}', '\\frac{1}{2}')), null)
  assert.equal(await layout(source.replace('{l}', '{ll}').replace('\\quad', '&')), null)
  assert.equal(await layout('x+' + source), null)
})
