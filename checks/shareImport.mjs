import { strict as assert } from 'node:assert'

export async function checkShareImport({ page, btn, exact, dbSessions, shot, host, send, bodies }) {
  const link = 'https://chat.deepseek.com/share/test123'
  const api = 'https://chat.deepseek.com/api/v0/share/content?share_id='
  const messages = [
    {
      message_id: 7,
      parent_id: 6,
      role: 'USER',
      inserted_at: 1797449728.985,
      fragments: [{ type: 'REQUEST', content: '第一问' }],
    },
    {
      message_id: 8,
      parent_id: 7,
      role: 'ASSISTANT',
      inserted_at: 1797449728.981,
      thinking_enabled: true,
      search_enabled: true,
      fragments: [
        { type: 'THINK', content: '思考片段', elapsed_secs: 0.26 },
        {
          type: 'SEARCH',
          queries: [{ query: '搜索内容' }],
          results: [{ url: 'https://example.test', title: '来源' }],
        },
        { type: 'RESPONSE', content: '第一答' },
      ],
    },
    { message_id: 15, parent_id: 14, role: 'USER', fragments: [{ type: 'REQUEST', content: '第二问' }] },
    { message_id: 16, parent_id: 15, role: 'ASSISTANT', fragments: [{ type: 'RESPONSE', content: '第二答' }] },
  ]
  const success = { code: 0, data: { biz_code: 0, biz_data: { title: '分享测试', messages } } }
  const requests = []
  await page.evaluate(() => { window.AndroidHost = { hasUrlDownloadProxy: () => true } })
  await page.route(host + '/__android_proxy__**', async (route) => {
    const url = new URL(route.request().url()).searchParams.get('url')
    requests.push(url)
    if (url === api + 'expired') {
      return route.fulfill({ json: { code: 0, data: { biz_code: 1, biz_data: null } } })
    }
    if (url === api + 'empty') {
      return route.fulfill({ json: { code: 0, data: { biz_code: 0, biz_data: { messages: [] } } } })
    }
    return route.fulfill({ json: success })
  })
  await btn('打开边栏').first().click()
  await btn('设置').first().click()
  await btn('导入信息').first().click()
  const open = () => page.locator('[data-setting-id="shareImport"]').first().click()
  const input = page.getByRole('textbox', { name: '导入单个会话' })
  const submit = async (value) => {
    await input.fill(value)
    await btn('导入').click()
  }
  await shot('share-entry')
  await open()
  assert.equal(await btn('覆盖导入').count(), 0)
  await submit('https://chat.deepseek.com.invalid/share/test123')
  await exact('请粘贴有效的 DeepSeek 会话分享链接').waitFor()
  assert.equal(requests.length, 0)
  await submit('https://chat.deepseek.com/share/expired')
  await exact('链接无效或已过期').waitFor()
  await submit('https://chat.deepseek.com/share/empty')
  await exact('无法读取分享内容，请检查会话是否完整或稍后重试').waitFor()
  assert.equal((await dbSessions()).length, 0)
  await input.fill('[' + link + '](' + link + ')')
  await btn('导入').click()
  await exact('已追加 1 个会话').waitFor()
  await input.waitFor({ state: 'detached' })
  const saved = await dbSessions()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].title, '分享测试')
  const [a, b, c, d] = saved[0].messages
  assert.equal(a.createdAt, 1797449728985)
  assert.equal(a.parentId, null)
  assert.equal(b.blocks[0].thinking, '思考片段')
  assert.equal(b.blocks[2].content[0].title, '来源')
  assert.equal(c.parentId, b.id)
  assert.equal(d.blocks[0].text, '第二答')
  await open()
  await submit(link + '/?from=mobile#foo')
  await exact('该会话已导入，已保留本机版本').waitFor()
  assert.deepEqual(requests, ['expired', 'empty', 'test123', 'test123'].map(id => api + id))
  assert.deepEqual(await dbSessions(), saved)
  await page.reload({ waitUntil: 'networkidle' })
  await btn('打开边栏').first().click()
  await exact('分享测试').first().click()
  await exact('第二答').first().waitFor()
  await send('继续提问')
  await exact('第一轮 · 合成测试回复。').first().waitFor()
  const context = JSON.stringify(bodies[0].messages)
  for (const content of ['第一问', '第一答', '第二问', '第二答', '继续提问']) {
    assert.ok(context.includes(content))
  }
}
