import { createRequire } from 'node:module'
import { log, error as reportError } from 'node:console'
import { strict as assert } from 'node:assert'
import { chromium } from 'playwright-core'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
const { unzipSync, zipSync, strToU8, strFromU8 } = createRequire(path.resolve('package.json'))(
  'fflate'
)
const en = process.argv.includes('--en')
const timing = process.argv.includes('--time')
const documents = process.argv.includes('--documents')
const editReplies = process.argv.includes('--edit-reply')
let uploads = 0
let ocrCalls = 0
const bodies = []
const [input, output] = process.argv.slice(2).filter((arg) => !arg.startsWith('--'))
const dist = path.resolve(input || 'dist')
const out = path.resolve(output || 'tmp/billing-ui/' + (en ? 'en' : timing ? 'time' : 'zh'))
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH }
    : { channel: 'chrome' }),
  args: [
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--disable-extensions',
  ],
})
const context = await browser.newContext({
  locale: en ? 'en-US' : 'zh-CN',
  timezoneId: timing ? 'America/Los_Angeles' : 'Asia/Shanghai',
  colorScheme: en ? 'light' : 'dark',
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 1,
  hasTouch: true,
  isMobile: true,
  serviceWorkers: 'block',
  acceptDownloads: true,
})
const page = await context.newPage()
page.setDefaultTimeout(5000)
const errors = []
page.on('pageerror', (e) => {
  errors.push(String(e))
  reportError(e)
})
const host = 'https://app.example.test'
const types = {
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.html': 'text/html; charset=UTF-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.avif': 'image/avif',
}
const calls = [],
  blocked = []
const frames = (
  model,
  txt,
  reason = 'end_turn',
  usage = {
    input_tokens: 6925,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 6528,
    output_tokens: 831,
    output_tokens_details: { thinking_tokens: 101, safety_tokens: 6 },
  }
) =>
  [
    {
      type: 'message_start',
      message: { id: 'fixture', model, usage: { ...usage, output_tokens: 0 } },
    },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: txt } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: reason, stop_sequence: null }, usage },
    { type: 'message_stop' },
  ]
    .map((frame) => 'event: ' + frame.type + '\ndata: ' + JSON.stringify(frame) + '\n\n')
    .join('')
let reply = (req) => frames(req.model, '第一轮 · 合成测试回复。')
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST,GET,OPTIONS',
  'access-control-allow-headers': '*',
}
await context.route('**/*', async (route) => {
  const req = route.request(),
    url = new URL(req.url())
  if (url.origin === host) {
    const file = path.resolve(dist, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    if (!file.startsWith(dist + path.sep)) {
      return route.abort()
    }
    try {
      return route.fulfill({
        body: await readFile(file),
        contentType: types[path.extname(file)] || 'application/octet-stream',
      })
    } catch {
      return route.fulfill({ status: 404 })
    }
  }
  if (url.origin === 'https://api.deepseek.com') {
    if (req.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: cors })
    }
    if (documents && url.pathname === '/anthropic/v1/files') {
      return route.fulfill({ headers: cors, json: { id: 'file-' + ++uploads, page_count: 1 } })
    }
    if (documents && url.pathname === '/v1/tools/ocr') {
      return route.fulfill({ headers: cors, json: { pages: [{ text: 'private-ocr-' + ++ocrCalls }] } })
    }
    if (url.pathname === '/anthropic/v1/messages') {
      const params = req.postDataJSON()
      if (documents || editReplies || process.argv.includes('--share')) bodies.push(params)
      calls.push(params.model)
      return route.fulfill({
        status: 200,
        headers: cors,
        contentType: 'text/event-stream; charset=utf-8',
        body: reply(params, calls.length),
      })
    }
    if (url.pathname === '/models') {
      return route.fulfill({
        headers: cors,
        json: {
          data: [{ id: 'deepseek-flash', context_window: 1048576, max_output_tokens: 393216 }],
        },
      })
    }
    if (url.pathname === '/v1/tools/tts') {
      return route.fulfill({ headers: cors, body: Buffer.alloc(65536), contentType: 'audio/pcm' })
    }
    if (url.pathname === '/v1/tools/search') {
      return route.fulfill({
        headers: cors,
        json: {
          results: [
            { url: 'https://example.test/ok', title: '示例', snippet: '测试', summary: '测试摘要' },
          ],
        },
      })
    }
  }
  blocked.push(url.origin + url.pathname)
  return route.abort()
})
// Even a mistake in the handler cannot contact a provider.
await context.setOffline(true)
await page.clock.setFixedTime(new Date('2026-12-14T07:30:10+08:00'))
await page.addInitScript((en) => {
  if (location.origin === 'https://app.example.test' && !localStorage.getItem('seeded')) {
    for (const [key, value] of Object.entries({
      'api-key': 'fake-local-only',
      'estimate-period': 'peak',
      'billing-period': 'peak',
      'estimate-speech': 'discount',
      locale: en ? 'en-US' : 'zh-CN',
      'mode-hints-enabled': false,
      'theme-preference': en ? 'light' : 'dark',
      'liquid-glass-enabled': false,
      search: false,
    })) {
      localStorage.setItem('chat-demo:' + key, String(value))
    }
    localStorage.setItem('seeded', '1')
  }
}, en)
const exact = (title) => page.getByText(title, { exact: true })
const btn = (name) => page.getByRole('button', { name, exact: true })
const show = async () => log((await page.locator('body').ariaSnapshot()).slice(-2000))
const shot = async (name) => {
  await page.waitForTimeout(380)
  await page.screenshot({ path: path.join(out, name + '.png') })
}
const dbSessions = () =>
  page.evaluate(async () => {
    const req = (p) =>
      new Promise((resolve, reject) => {
        p.onsuccess = () => resolve(p.result)
        p.onerror = () => reject(p.error)
      })
    const db = await req(indexedDB.open('chat-demo'))
    const result = await req(db.transaction('sessions').objectStore('sessions').getAll())
    db.close()
    return result
  })
const send = async (text) => {
  await page.locator('textarea:visible').first().fill(text)
  await btn(en ? 'Send' : '发送').click()
}
const openBill = async () => {
  await btn(en ? 'Usage & cost' : '用量与费用')
    .last()
    .click()
  await page
    .getByRole('dialog', { name: en ? 'Usage & cost' : '用量与费用', exact: true })
    .waitFor()
}
const closeBill = async () => {
  await page.keyboard.press('Escape')
  await page.locator('[data-billing-start]').waitFor({ state: 'detached' })
}
const sheet = page.locator('[data-billing-start]')
const overview = page.locator('[data-billing-overview]')
const view = sheet.or(overview)
const section = (name) =>
  overview.getByRole('button', { name }).and(overview.locator('[aria-expanded]'))
const checkOverview = async () => {
  await overview.getByRole('region', { name: en ? 'Device overview' : '本机总览' }).waitFor()
  const labels = en
    ? ['Model fees', 'Tool fees', 'Call details', 'Pricing & scope']
    : ['模型费用', '工具费用', '调用明细', '计价与统计范围']
  for (const label of labels) {
    assert.equal(await section(label).getAttribute('aria-expanded'), 'false', label)
  }
  assert.equal(await sheet.count(), 0)
  assert.equal(await page.getByRole('dialog').count(), 1)
}
const toggle = async (label, expanded) => {
  const button = section(label)
  await button.click()
  assert.equal(await button.getAttribute('aria-expanded'), String(expanded), label)
  await overview.getByRole('region', { name: label }).waitFor({
    state: expanded ? 'visible' : 'hidden',
  })
}
const setBeijing = async (local) => page.clock.setFixedTime(new Date(local + '+08:00'))
const checkReply = async (band, amount) => {
  const badge = sheet.locator('[data-billing-band]')
  await badge.waitFor()
  assert.equal(await badge.getAttribute('data-billing-band'), band)
  const text = await sheet.innerText()
  const tag = (
    en
      ? { off: 'Off-peak', peak: 'Peak' }
      : { off: '空闲', peak: '高峰', mixed: '跨时段', pending: '待确认' }
  )[band]
  assert.equal(await badge.textContent(), tag)
  assert.equal(await sheet.locator('[aria-pressed], [aria-expanded=true]').count(), 0)
  for (const hidden of [
    '调用明细',
    '计价与统计范围',
    'Call details',
    'Pricing & scope',
    '分支小计',
    '本机小计',
    'Estimate',
    '估算',
  ]) {
    assert.ok(!text.includes(hidden), hidden)
  }
  if (amount) {
    assert.ok(text.includes(amount), text)
    assert.ok(text.includes(en ? 'not an actual charge' : '非官方实扣'), text)
  } else {
    assert.ok(!text.includes(' 元') && !text.includes('$'), text)
  }
  assert.ok(
    await sheet.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth + 1 &&
        document.documentElement.scrollWidth <= window.innerWidth + 1
    )
  )
}
try {
  await page.goto(host + '/', { waitUntil: 'networkidle' })
  if (editReplies) {
    const { checkReplyEdit, replyFixture } = await import('./replyEdit.mjs')
    reply = (req, n) => replyFixture(frames, req.model, n)
    await checkReplyEdit({ page, btn, exact, send, dbSessions, shot, bodies })
  } else if (process.argv.includes('--recovery')) {
    await page.evaluate(async () => {
      const now = Date.now()
      // Earlier recovery APK wrote both stores without updating the current sidebar.
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('chat-demo')
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      const tx = db.transaction(['sessions', 'sessionSummaries'], 'readwrite')
      const old = { id: 'old', title: '先前已找回', createdAt: now, updatedAt: now }
      tx.objectStore('sessions').add({ ...old, messages: [] })
      tx.objectStore('sessionSummaries').add({ ...old, fileIds: [] })
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve
        tx.onabort = reject
      })
      db.close()
      const rows = ['找回甲', '找回乙', '忽略丙'].map((title, i) => ({
        id: 'mirror' + i, title, createdAt: now, updatedAt: now - i,
        messages: [{ id: 'u' + i, role: 'user', content: '正文' + i, files: [], createdAt: now }],
      }))
      window.AndroidHost = {
        mirrorPutSession: () => true,
        mirrorListIds: () => JSON.stringify(rows),
        mirrorGetSession: id => JSON.stringify(rows.find(s => s.id === id)),
      }
    })
    await btn('打开边栏').first().click()
    await btn('设置').first().click()
    await btn('调试').first().click()
    await btn('扫描可找回的会话').click()
    for (const title of ['找回甲', '找回乙']) {
      await page.locator('label').filter({ hasText: title }).locator('input').check()
    }
    await btn('找回所选（2）· 不覆盖').click()
    await page.getByText(/已找回 2 个/).first().waitFor()
    assert.equal((await dbSessions()).length, 3)
    await btn('返回').last().click()
    await page.waitForTimeout(400)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
    await exact('先前已找回').first().waitFor()
    await exact('找回甲').first().waitFor()
    await exact('找回乙').first().waitFor()
    assert.equal(await exact('忽略丙').count(), 0)
    await shot('sidebar')
    await exact('找回甲').first().click()
    await exact('正文0').first().waitFor()
    await page.reload({ waitUntil: 'networkidle' })
    await btn('打开边栏').first().click()
    await exact('找回乙').first().click()
    await exact('正文1').first().waitFor()
    log('PASS: recovered sessions visible immediately and after reload')
  } else if (process.argv.includes('--share')) {
    const { checkShareImport } = await import('./shareImport.mjs')
    await checkShareImport({ page, btn, exact, dbSessions, shot, host, send, bodies })
  } else if (process.argv.includes('--append')) {
    const { checkHistoryImport } = await import('./historyImport.mjs')
    await checkHistoryImport({ page, btn, exact, dbSessions, shot, zipSync, strToU8, host })
  } else if (documents) {
    reply = (req, n) => frames(req.model, 'received-' + n)
    const attach = (n, offset) => page.locator('input[type=file][accept*=".pdf"]').first().setInputFiles(
      Array.from({ length: n }, (_, i) => ({
        name: 'private-file-' + (offset + i) + '.pdf',
        mimeType: 'application/pdf', buffer: Buffer.from('%PDF-test-' + (offset + i)),
      }))
    )
    const count = (body) => body.messages.flatMap(m => m.content).filter(b => b.type === 'document').length
    const single = process.argv.includes('--single-turn')
    if (single) {
      await attach(25, 0)
    } else {
      await attach(20, 0)
      await send('private-question-1')
      await exact('received-1').first().waitFor()
      assert.equal(count(bodies[0]), 20)
      assert.equal(ocrCalls, 0)
      await attach(5, 20)
    }
    await send('private-question-2')
    await page.getByRole('dialog').getByText(/5 份文档/).waitFor()
    assert.equal(ocrCalls, 0)
    await btn('确定').click()
    await exact(single ? 'received-1' : 'received-2').first().waitFor()
    await send('private-question-3')
    await exact(single ? 'received-2' : 'received-3').first().waitFor()
    assert.equal(uploads, 25)
    assert.equal(ocrCalls, 5)
    for (const body of bodies.slice(single ? 0 : 1)) {
      assert.equal(count(body), 20)
      assert.equal(JSON.stringify(body).match(/private-ocr-/g)?.length, 5)
    }
    const [session] = await dbSessions()
    assert.equal(session.messages.flatMap(m => m.files ?? []).filter(f => f.ocrText).length, 5)
    await attach(1, 25)
    await send('private-question-cancel')
    await page.getByRole('dialog').getByText(/1 份文档/).waitFor()
    await btn('取消').click()
    await page.getByText(/已取消发送/).first().waitFor()
    assert.equal(ocrCalls, 5)
    assert.equal(bodies.length, single ? 2 : 3)
    // Delete only a synthetic list index in this isolated, offline browser context.
    await page.evaluate(async (id) => {
      const db = await new Promise(resolve => {
        const request = indexedDB.open('chat-demo')
        request.onsuccess = () => resolve(request.result)
      })
      const tx = db.transaction('sessionSummaries', 'readwrite')
      tx.objectStore('sessionSummaries').delete(id)
      await new Promise(resolve => { tx.oncomplete = resolve })
      db.close()
    }, session.id)
    await page.reload({ waitUntil: 'networkidle' })
    const raw = await page.evaluate(() => localStorage.getItem('chat-demo:diagnostics'))
    assert.ok(!raw.includes(session.id) && !raw.includes('private-') && !raw.includes('fake-local-only'))
    const lines = raw.trim().split('\n').map(JSON.parse)
    assert.equal(lines.findLast(e => e.event === 'session_inventory').missingIndex, 1)
    const tag = lines.find(e => e.event === 'session_saved').sessionTag
    assert.equal(typeof tag, 'number')
    assert.equal(lines.find(e => e.event === 'session_mismatch').sessionTag, tag)
    assert.equal(lines.find(e => e.event === 'document_limit').documents, 25)
    assert.equal(lines.find(e => e.event === 'document_ready').converted, 5)
    log('PASS:', single ? '25' : '20+5', 'documents, approval, cancellation, OCR cache, follow-up, missing index and redacted logs')
  } else if (timing) {
    assert.equal(
      await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
      'America/Los_Angeles'
    )
    let number = 0
    const query = async (t, answer, end = 'end_turn') => {
      await setBeijing(t)
      reply = (req) => frames(req.model, answer, end)
      await send('时段示例 ' + ++number)
      await exact(answer).first().waitFor()
      await btn('用量与费用')
        .nth(number - 1)
        .waitFor()
    }
    await query('2026-12-14T08:59:59.999', '开始于空闲。', 'max_tokens')
    await setBeijing('2026-12-14T09:00:00.000')
    await openBill()
    await checkReply('off', '0.01037956 元')
    await closeBill()
    reply = (req) => frames(req.model, '续写于高峰。')
    await btn('继续生成').click()
    await exact('开始于空闲。续写于高峰。').waitFor()
    await openBill()
    await checkReply('mixed', '0.03113868 元')
    await shot('mixed')
    await closeBill()
    const ledger = (await dbSessions())[0].messages.at(-1).billing
    assert.deepEqual(
      ledger.map((r) => r.at),
      [Date.parse('2026-12-14T08:59:59.999+08:00'), Date.parse('2026-12-14T09:00:00+08:00')]
    )
    log('PASS: cross-boundary continuation priced separately, not by opening time; LA timezone')
    await query('2026-12-14T14:00:00', '这是高峰时段的示例。')
    await setBeijing('2026-12-14T18:00:00')
    await openBill()
    await checkReply('peak', '0.02075912 元')
    await shot('peak')
    await closeBill()
    await query('2027-02-05T10:20:00', '节假日空闲。')
    await openBill()
    await checkReply('off', '0.01037956 元')
    await closeBill()
    await query('2027-02-14T10:20:00', '周日补班。')
    await openBill()
    await checkReply('off', '0.01037956 元')
    await closeBill()
    await query('2028-01-03T10:20:00', '超出日历覆盖年份。')
    await openBill()
    await checkReply('pending')
    await shot('unknown-date')
    await closeBill()
    log(
      'PASS: peak, confirmed holiday, weekend makeup, unknown future year and no fictitious price'
    )
  } else if (en) {
    await page.setViewportSize({ width: 360, height: 780 })
    reply = (req) => frames(req.model, 'Synthetic reply, no external requests.')
    await send('Show this example.')
    await openBill()
    await exact('$0.001556934').first().waitFor()
    await checkReply('off', '$0.001556934')
    await shot('reply-light')
    assert.ok(await view.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await closeBill()
    await btn('Open sidebar').click()
    await btn('Settings').first().click()
    await page.locator('[data-setting-id="billing"]').first().click()
    await checkOverview()
    await exact('$0.001556934').first().waitFor()
    await shot('settings-light')
    await page.setViewportSize({ width: 320, height: 680 })
    await shot('en-small')
    assert.ok(await view.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await toggle('Pricing & scope', true)
    assert.equal(await btn('50% off').getAttribute('aria-pressed'), 'true')
    await btn('Back').last().click()
    await overview.waitFor({ state: 'detached' })
    log('PASS: light theme, English, default USD, 360px, mobile settings')
  } else {
    const ensure = async (text) => await view.getByText(text, { exact: true }).first().waitFor()
    const fits = async () =>
      assert.ok(await view.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    const waitBill = () => btn('用量与费用').last().waitFor()
    await send('给我一个示例回答。')
    await waitBill()
    await shot('entry')
    await openBill()
    await ensure('0.01037956 元')
    await ensure('0.00013056 元')
    await ensure('0.006925 元')
    await ensure('0.003324 元')
    await fits()
    await checkReply('off', '0.01037956 元')
    await shot('reply')
    log('PASS: reference prices, CNY quantities and totals')
    const record = (await dbSessions())[0]?.messages?.at(-1)?.billing
    assert.equal(record.length, 1)
    assert.equal(record[0].source, 'deepseek')
    assert.equal(record[0].fresh, 6925)
    assert.equal(record[0].thinking, 101)
    assert.equal(record[0].safety, 6)
    assert.ok(!JSON.stringify(record).includes('fixture'))
    const grip = page.locator('[role="dialog"] button[aria-label="关闭"]').first()
    const xy = await grip.boundingBox()
    await page.mouse.move(xy.x + xy.width / 2, xy.y + xy.height / 2)
    await page.mouse.down()
    await page.mouse.move(xy.x + xy.width / 2, xy.y + 122, { steps: 8 })
    await page.mouse.up()
    await view.waitFor({ state: 'detached' })
    log('PASS: reply-only, hidden disclosures, retained ledger, drag dismiss')
    await btn('朗读').last().click()
    await page.waitForTimeout(550)
    reply = (req, i) =>
      frames(req.model, '第二轮 · 继续测试。', i === 2 ? 'max_tokens' : 'end_turn')
    await send('测试续写。')
    await btn('继续生成').click()
    await exact('第二轮 · 继续测试。第二轮 · 继续测试。').waitFor()
    await btn('用量与费用').nth(1).waitFor()
    log(
      'continued:',
      (await dbSessions())[0].messages.at(-1).billing.map((r) => r.kind)
    )
    await openBill()
    await ensure('0.02075912 元')
    await checkReply('off', '0.02075912 元')
    await closeBill()
    reply = (req) => frames(req.model, '第二轮 · 另一个版本。')
    await btn('重新生成').last().click()
    await exact('第二轮 · 另一个版本。').waitFor()
    await openBill()
    await ensure('0.01037956 元')
    await checkReply('off', '0.01037956 元')
    log('PASS: continuation and regenerated replies retain separate charges')
    const allSessions = await dbSessions()
    assert.equal(allSessions.length, 1)
    const assistants = allSessions[0].messages.filter((x) => x.role === 'assistant')
    assert.deepEqual(
      assistants.map((x) => x.billing.map((r) => r.kind)),
      [['chat'], ['chat', 'continue'], ['chat']]
    )
    const uniqueIds = new Set(assistants.flatMap((x) => x.billing.map((r) => r.id)))
    assert.equal(uniqueIds.size, 4)
    const speech = await page.evaluate(async () => {
      const req = (p) =>
        new Promise((resolve, reject) => {
          p.onsuccess = () => resolve(p.result)
          p.onerror = () => reject(p.error)
        })
      const db = await req(indexedDB.open('chat-demo:independent-costs-v1'))
      const result = await req(db.transaction('calls').objectStore('calls').getAll())
      db.close()
      return result
    })
    log(
      'Independent logs:',
      speech.map((x) => [x.kind, x.units, x.source])
    )
    assert.equal(speech[0].kind, 'tts')
    assert.equal(speech[0].units, 22)
    await fits()
    await closeBill()
    await page.setViewportSize({ width: 320, height: 668 })
    await page.emulateMedia({ colorScheme: 'light' })
    await openBill()
    await ensure('0.01037956 元')
    await fits()
    await checkReply('off', '0.01037956 元')
    await shot('compact')
    await closeBill()
    log('PASS: independent TTS and 320px reply')
    await page.setViewportSize({ width: 1200, height: 880 })
    await page.waitForTimeout(500)
    await btn('设置').first().click()
    const setting = page.getByRole('dialog', { name: '设置', exact: true })
    await setting.waitFor()
    await setting.getByText('用量与费用', { exact: true }).first().waitFor()
    const fromSettings = setting.locator('[data-setting-id="billing"] button')
    await fromSettings.click()
    const goBack = async () => {
      await btn('返回').last().click()
      await page.locator('[data-billing-overview]').waitFor({ state: 'detached' })
      await setting.waitFor()
    }
    await goBack()
    await fromSettings.click()
    await checkOverview()
    await shot('desktop')
    await toggle('模型费用', true)
    await ensure('0.04151824 元')
    await toggle('模型费用', false)
    await toggle('工具费用', true)
    const tools = overview.getByRole('region', { name: '工具费用' })
    await tools.getByText('0.0033 元', { exact: true }).waitFor()
    await tools.getByText('TTS', { exact: true }).waitFor()
    await tools.getByText('ASR', { exact: true }).waitFor()
    await toggle('工具费用', false)
    await ensure('0.04481824 元')
    await btn('今天').click()
    assert.equal(await btn('今天').getAttribute('aria-pressed'), 'true')
    await ensure('0.04481824 元')
    await toggle('调用明细', true)
    await ensure('404 tokens')
    await ensure('24 tokens')
    await toggle('调用明细', false)
    await toggle('计价与统计范围', true)
    assert.equal(await btn('限时五折').getAttribute('aria-pressed'), 'true')
    await btn('刊例价').click()
    await ensure('0.04811824 元')
    await btn('限时五折').click()
    await ensure('0.04481824 元')
    await btn('高峰时段').click()
    await ensure('0.08633648 元')
    await btn('自动').click()
    await btn('USD $').click()
    await ensure('$0.006722736')
    await btn('刊例价').click()
    await ensure('$0.007217736')
    await btn('限时五折').click()
    await ensure('$0.006722736')
    await btn('刊例价').click()
    await btn('CNY ¥').click()
    await btn('高峰时段').click()
    await ensure('0.08963648 元')
    await goBack()
    await page.keyboard.press('Escape')
    await setting.waitFor({ state: 'detached' })
    await openBill()
    await checkReply('off', '0.01037956 元')
    await closeBill()
    await btn('设置').first().click()
    await setting.waitFor()
    await fromSettings.click()
    await checkOverview()
    await ensure('0.04481824 元')
    await toggle('计价与统计范围', true)
    assert.equal(await btn('限时五折').getAttribute('aria-pressed'), 'true')
    assert.equal(await btn('自动').getAttribute('aria-pressed'), 'true')
    log(
      'PASS: device preserves details, date filter, temporary peak and voice controls, CNY/USD, isolated auto replies'
    )
    await goBack()
    await page.getByRole('tab', { name: '数据管理', exact: true }).click()
    await page.evaluate(() => {
      const create = URL.createObjectURL.bind(URL)
      URL.createObjectURL = (blob) => {
        if (blob instanceof Blob) {
          window.__fixtureDownload = blob
        }
        return create(blob)
      }
    })
    const download = async (id) => {
      await page.evaluate(() => {
        window.__fixtureDownload = null
      })
      const waiter = page.waitForEvent('download')
      await page
        .locator('[data-setting-id="' + id + '"]')
        .getByRole('button', { name: '下载', exact: true })
        .click()
      await waiter
      // Blob downloads can be canceled by headless offline mode. Inspect the exact Blob passed to the browser.
      const bytes = await page.evaluate(async () =>
        Array.from(new Uint8Array(await window.__fixtureDownload.arrayBuffer()))
      )
      return unzipSync(new Uint8Array(bytes))
    }
    const upload = async (archive, ok = true) => {
      const choose = page.waitForEvent('filechooser')
      await page
        .locator('[data-setting-id="snapshotImport"]')
        .getByRole('button', { name: '上传', exact: true })
        .click()
      await (
        await choose
      ).setFiles({
        name: 'fixture.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(zipSync(archive, { level: 0 })),
      })
      await page
        .getByRole('dialog', { name: '导入全量快照？' })
        .getByRole('button', { name: '覆盖导入' })
        .click()
      await exact(
        ok ? '已恢复全量快照（1 个会话）' : '全量快照不完整或已损坏，请重新导出。'
      ).waitFor()
      await page.waitForTimeout(320)
    }
    const sessionFile = (parts) =>
      Object.keys(parts).find(
        (k) =>
          /^records\/[0-9]+\.json$/.test(k) && JSON.parse(strFromU8(parts[k])).kind === 'session'
      )
    const exported = await download('snapshotExport')
    const compat = await download('snapshotExport32')
    const key = sessionFile(exported)
    const full = JSON.parse(strFromU8(exported[key]))
    assert.equal(
      full.session.messages.filter((m) => m.role === 'assistant').flatMap((m) => m.billing).length,
      4
    )
    assert.ok(Object.values(exported).every((x) => !strFromU8(x).includes('fake-local-only')))
    assert.ok(!strFromU8(compat[sessionFile(compat)]).includes('"billing"'))
    const ill = JSON.parse(JSON.stringify(full))
    ill.session.messages[1].billing[0].output = -3
    await upload({ ...exported, [key]: strToU8(JSON.stringify(ill)) }, false)
    assert.deepEqual(
      (await dbSessions())[0].messages
        .filter((m) => m.role === 'assistant')
        .map((m) => m.billing.map((r) => r.id)),
      assistants.map((m) => m.billing.map((r) => r.id))
    )
    log('PASS: exported full and v3.2 compatibility snapshots, invalid-counter rollback, no key')
    const v1 = JSON.parse(JSON.stringify(full))
    v1.session.title = '旧计价记录'
    const savedRows = v1.session.messages.filter((m) => m.role === 'assistant')
    for (const m of savedRows) {
      for (const row of m.billing) {
        row.card = 'ds-20261214'
      }
    }
    savedRows.at(-1).billing[0].card = 'ds-20261214-auto-v2'
    delete savedRows.at(-1).billing[0].at
    await upload({ ...exported, [key]: strToU8(JSON.stringify(v1)) })
    await page.keyboard.press('Escape')
    await setting.waitFor({ state: 'detached' })
    await exact('旧计价记录').first().click()
    await btn('用量与费用').nth(1).waitFor()
    const savedBefore = await dbSessions()
    await btn('用量与费用').first().click()
    await checkReply('pending')
    await ensure('6,925 tokens')
    await ensure('旧版未保存当时的计价方式，仅显示已记录用量。')
    await closeBill()
    await openBill()
    await checkReply('pending')
    await ensure('请求时间缺失或超出已核实的日历范围。')
    await closeBill()
    assert.deepEqual(await dbSessions(), savedBefore)
    await btn('设置').first().click()
    await setting.waitFor()
    await page.getByRole('tab', { name: '数据管理', exact: true }).click()
    log('PASS: previous patch ledger and missing time remain read-only, no repricing')
    const old = JSON.parse(JSON.stringify(full))
    old.session.title = '兼容性样例'
    for (const m of old.session.messages) {
      delete m.billing
    }
    const last = old.session.messages.at(-1)
    delete last.usage
    last.model = null
    await upload({ ...exported, [key]: strToU8(JSON.stringify(old)) })
    const before = await dbSessions()
    assert.ok(!JSON.stringify(before).includes('"billing"'))
    await page.keyboard.press('Escape')
    await setting.waitFor({ state: 'detached' })
    await exact('兼容性样例').first().click()
    await btn('用量与费用').nth(1).waitFor()
    await btn('用量与费用').first().click()
    await checkReply('pending')
    await ensure('6,925 tokens')
    await shot('old-usage')
    await closeBill()
    await openBill()
    await ensure('未记录用量')
    await checkReply('pending')
    await shot('legacy')
    await closeBill()
    assert.deepEqual(await dbSessions(), before)
    log(
      'PASS: older snapshot imported, old last usage unpriced, missing usage unpriced, read-only inspection'
    )
    await send('导入后新的一轮')
    await btn('用量与费用').nth(2).waitFor()
    await openBill()
    await ensure('0.01037956 元')
    await checkReply('off', '0.01037956 元')
    await closeBill()
    await btn('设置').first().click()
    await setting.waitFor()
    await page.getByRole('tab', { name: '数据管理', exact: true }).click()
    await upload(exported)
    const restored = (await dbSessions())[0]
    assert.deepEqual(
      restored.messages
        .filter((m) => m.role === 'assistant')
        .map((m) => m.billing.map((r) => r.id)),
      assistants.map((m) => m.billing.map((r) => r.id))
    )
    log('PASS: new call in an old thread, mixed-history partial estimate, full snapshot round-trip')
  }
  assert.equal(errors.length, 0, JSON.stringify(errors))
  assert.deepEqual(blocked, [])
  log('Finished', calls, 'blocked', blocked)
} catch (error) {
  reportError(error)
  reportError('calls', calls, 'blocked', blocked)
  await show()
  await shot('failure')
  process.exitCode = 1
} finally {
  await browser.close()
}
