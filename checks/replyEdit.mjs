import { strict as assert } from 'node:assert'

const old = '傍晚，雨落在站台的玻璃顶上。小满收起蓝伞，独自登上了末班车。'
const next = '傍晚，雨落在站台的玻璃顶上。\n\n小满收起**红伞**，在站台上等姐姐。'
const before = '她在车厢里找到了一个靠窗的座位。'
const after = '姐姐从街角跑来，两人一起撑开了红伞。'
const url = 'https://fixture.test/reference'

export function replyFixture(frames, model, n) {
  if (n > 1) return frames(model, n === 2 ? before : after)
  const chunks = frames(model, old).trim().split('\n\n')
  const blocks = [
    { type: 'thinking', thinking: 'private-reasoning', signature: 'private-signature' },
    { type: 'text', text: 'tool-preamble' },
    {
      type: 'server_tool_use',
      id: 'read',
      name: 'deepseek_read_url',
      kind: 'read_link',
      input: { action: 'read_link', url },
    },
    {
      type: 'web_fetch_tool_result',
      kind: 'read_link',
      tool_use_id: 'read',
      signature: 'private-web-signature',
      content: {
        type: 'web_fetch_result',
        url,
        published_at: null,
        content: {
          title: '资料',
          type: 'document',
          source: { type: 'text', media_type: 'text/plain', data: '' },
        },
      },
    },
    { type: 'text', text: old },
  ]
  const events = blocks.flatMap((block, index) => [
    { type: 'content_block_start', index, content_block: block },
    { type: 'content_block_stop', index },
  ])
  return (
    [
      chunks[0],
      ...events.map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e)),
      ...chunks.slice(-2),
    ].join('\n\n') + '\n\n'
  )
}

export async function checkReplyEdit({ page, btn, exact, send, dbSessions, shot, bodies }) {
  const mode = process.argv.includes('--rp')
    ? 'RP模式'
    : process.argv.includes('--expert')
      ? '专家模式'
      : '快速模式'
  const tab = page.getByRole('tab', { name: mode, exact: true })
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click()
  await btn('深度思考').first().click()
  await send('写一段关于小满和雨的故事。')
  await exact(old).first().waitFor()
  await btn('编辑回复').first().waitFor()
  await send('再写一句。')
  await exact(before).first().waitFor()
  await btn('编辑回复').nth(1).waitFor()
  const field = page.getByRole('textbox', { name: '编辑回复' })
  const save = btn('保存为新版本')
  const close = btn('关闭')
  // Editing an existing answer must leave the chat composer's unsent draft intact.
  const composer = page.locator('textarea:visible').first()
  await composer.fill('保留未发送的草稿')
  await btn('编辑回复').first().click()
  assert.equal(await field.inputValue(), old)
  assert.ok(await save.isDisabled())
  await field.fill('   ')
  assert.ok(await save.isDisabled())
  await close.click()
  await field.waitFor({ state: 'detached' })
  assert.equal((await dbSessions())[0].messages.length, 4)
  await btn('编辑回复').first().click()
  assert.equal(await field.inputValue(), old)
  await field.fill(next)
  await shot('edit')
  await save.click()
  await exact('已编辑').first().waitFor()
  assert.equal(bodies.length, 2)
  assert.equal(await composer.inputValue(), '保留未发送的草稿')
  assert.equal(await exact(before).count(), 0)
  assert.equal(await btn('用量与费用').count(), 0)
  await shot('version')
  await page.setViewportSize({ width: 320, height: 600 })
  await btn('编辑回复').first().click()
  assert.equal(await field.inputValue(), next)
  await field.fill(next.repeat(40))
  await field.press('Enter')
  await shot('compact')
  const rect = await save.boundingBox()
  assert.ok(
    rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= 320 && rect.y + rect.height <= 600
  )
  await close.click()
  await field.waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 390, height: 844 })
  await btn('上一个版本').click()
  await exact(old).first().waitFor()
  await exact(before).first().waitFor()
  await btn('下一个版本').click()
  await exact('已编辑').first().waitFor()
  await send('接下来发生了什么？')
  await exact(after).first().waitFor()
  await btn('编辑回复').nth(1).waitFor()
  assert.equal(bodies.length, 3)
  assert.equal(bodies[2].thinking.type, 'enabled')
  assert.equal(
    (await dbSessions())[0].mode,
    mode === '专家模式' ? 'expert' : mode === 'RP模式' ? 'rp' : 'fast'
  )
  assert.deepEqual(
    bodies[2].messages.filter((m) => m.role === 'assistant'),
    [{ role: 'assistant', content: [{ type: 'text', text: next }] }]
  )
  assert.doesNotMatch(JSON.stringify(bodies[2]), /private-|tool-preamble|蓝伞|车厢|fixture.test/)
  const [session] = await dbSessions()
  const [question, original, , , edited, followUp] = session.messages
  assert.ok(
    original.blocks.some((b) => b.type === 'thinking' && b.signature === 'private-signature')
  )
  assert.ok(original.blocks.some((b) => b.signature === 'private-web-signature'))
  assert.ok(original.billing.length > 0)
  assert.deepEqual(edited.billing, [])
  assert.equal(edited.edited, true)
  assert.equal(edited.parentId, question.id)
  assert.equal(question.selectedChildId, edited.id)
  assert.deepEqual(edited.blocks, [{ type: 'text', text: next }])
  assert.equal(followUp.parentId, edited.id)
  await page.reload({ waitUntil: 'networkidle' })
  await btn('打开边栏').first().click()
  await exact(session.title || '新对话')
    .first()
    .click()
  await exact('已编辑').first().waitFor()
  await exact(after).first().waitFor()
  await btn('上一个版本').click()
  await exact(before).first().waitFor()
  console.log('PASS:', mode, 'edit, cancel, billing, text-only request, switch and reload')
  if (mode !== '快速模式') return

  await btn('下一个版本').click()
  await exact(after).first().waitFor()
  await page.setViewportSize({ width: 1200, height: 880 })
  await page.waitForTimeout(450)
  await btn('设置').first().click()
  await page.getByRole('tab', { name: '数据管理', exact: true }).click()
  for (const [output, input, success] of [
    ['snapshotExport', 'snapshotImport', '已恢复全量快照（1 个会话）'],
    ['exportAll', 'historyImport', '已导入 1 个对话'],
  ]) {
    const setting = (id) => page.locator('[data-setting-id="' + id + '"]')
    // Operate on the actual backup Blob in this offline browser.
    await page.evaluate(() => {
      const create = URL.createObjectURL.bind(URL)
      URL.createObjectURL = (blob) => {
        if (blob instanceof Blob) {
          window.archive = blob
          URL.createObjectURL = create
        }
        return create(blob)
      }
    })
    const saving = page.waitForEvent('download', { timeout: 5000 })
    await setting(output).getByRole('button', { name: '下载' }).click()
    await saving
    const buffer = await page.evaluate(async () =>
      Array.from(new Uint8Array(await window.archive.arrayBuffer()))
    )
    await setting(input)
      .locator('input[type=file]')
      .first()
      .setInputFiles({
        name: 'edited.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from(buffer),
      })
    await btn('覆盖导入').click()
    await exact(success).first().waitFor()
    const [restored] = await dbSessions()
    assert.equal(restored.messages.length, 7)
    const version = restored.messages.find((m) => m.edited)
    assert.deepEqual(version.blocks, [{ type: 'text', text: next }])
    assert.deepEqual(version.billing, [])
    assert.equal(restored.messages[0].selectedChildId, version.id)
    assert.ok(restored.messages[1].blocks.some((b) => b.type === 'thinking'))
    console.log('PASS: edited and original branches round-trip', output)
  }
}
