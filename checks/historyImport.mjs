import { strict as assert } from 'node:assert'

export async function checkHistoryImport({
  page,
  btn,
  exact,
  dbSessions,
  shot,
  zipSync,
  strToU8,
  host,
}) {
  const now = '2026-12-14T06:00:00.000Z'
  const json = (data) => strToU8(JSON.stringify(data))
  const archive = (ids, body) => {
    const parts = { 'manifest.json': json({ export_format_version: 3 }) }
    const index = []
    for (const id of ids) {
      const row = { id, title: '同名会话', inserted_at: now, updated_at: now }
      index.push({ ...row, message_count: 1 })
      parts['chat_sessions/' + id + '.json'] = json({
        ...row,
        current_message_id: 1,
        messages: [
          {
            id: 1,
            parent_id: null,
            role: 'USER',
            status: 'FINISHED',
            thinking_enabled: false,
            search_enabled: false,
            accumulated_token_usage: 0,
            inserted_at: now,
            fragments: [
              { type: 'REQUEST', content: body },
              {
                type: 'FILE',
                files: [
                  {
                    id: 'shared',
                    file_name: 'image.png',
                    file_size: body.length,
                    token_usage: null,
                    inserted_at: now,
                    export_path: 'chat_sessions/' + id + '_files/shared.png',
                    is_image: true,
                    width: 1,
                    height: 1,
                  },
                ],
              },
            ],
          },
        ],
      })
    }
    parts['chat_session_index.json'] = json(index)
    for (const id of ids) parts['chat_sessions/' + id + '_files/shared.png'] = strToU8(body)
    return parts
  }
  const zip = (parts) => Buffer.from(zipSync(parts, { level: 0 }))
  const choose = async (parts, kind = 'historyImport') => {
    const input = page.locator('[data-setting-id="' + kind + '"] input[type=file]').first()
    await input.setInputFiles({
      name: 'fixture.zip',
      mimeType: 'application/zip',
      buffer: zip(parts),
    })
    await btn('追加导入').waitFor()
    await page.waitForTimeout(320)
    const left = await btn('覆盖导入').boundingBox()
    const right = await btn('追加导入').boundingBox()
    assert.ok(left.x + left.width <= right.x && right.x + right.width <= page.viewportSize().width)
  }
  const confirm = async (result, action = '追加导入') => {
    await btn(action).click()
    await btn(action).waitFor({ state: 'detached' })
    await exact(result).first().waitFor()
  }
  const read = (name) =>
    page.evaluate(async (name) => {
      const request = (req) =>
        new Promise((resolve, reject) => {
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
      const db = await request(indexedDB.open('chat-demo'))
      const rows = await request(db.transaction(name).objectStore(name).getAll())
      db.close()
      return name === 'files'
        ? Promise.all(rows.map(async ({ id, blob }) => [id, await blob.text()]))
        : rows
    }, name)
  await btn('打开边栏').first().click()
  await btn('设置').first().click()
  await btn('导入信息').first().click()
  await choose(archive(['local'], 'original'))
  await shot('import-confirm')
  await confirm('已导入 1 个对话', '覆盖导入')
  const original = (await dbSessions())[0]
  const incoming = archive(['local', 'new-1', 'new-2'], 'incoming')
  await page.setViewportSize({ width: 320, height: 680 })
  await choose(incoming)
  await shot('import-compact')
  await confirm('已追加 2 个会话')
  const chats = await dbSessions()
  assert.equal(chats.length, 3)
  assert.deepEqual(chats[0], original)
  const newId = chats[1].messages[0].files[0].id
  assert.notEqual(newId, 'shared')
  assert.equal(chats[2].messages[0].files[0].id, newId)
  const files = await read('files')
  assert.deepEqual(Object.fromEntries(files), { shared: 'original', [newId]: 'incoming' })
  await choose(incoming)
  await confirm('没有可追加的新会话')
  assert.deepEqual(await dbSessions(), chats)
  assert.deepEqual(await read('files'), files)
  await page.setViewportSize({ width: 390, height: 844 })
  // Fail after the session and index writes have been enqueued, while saving an original.
  await page.evaluate(() => {
    const originalAdd = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'files') {
        IDBObjectStore.prototype.add = originalAdd
        window.__failedAttachment = true
        throw new DOMException('No space', 'QuotaExceededError')
      }
      return originalAdd.apply(this, args)
    }
  })
  const beforeMeta = await read('snapshotMeta')
  await choose(archive(['rolled-back'], 'disk-full'))
  await btn('追加导入').click()
  await page
    .getByText(/存储空间不足/)
    .first()
    .waitFor()
  assert.equal(await page.evaluate(() => window.__failedAttachment), true)
  assert.deepEqual(await dbSessions(), chats)
  assert.deepEqual(await read('snapshotMeta'), beforeMeta)
  assert.equal((await read('sessionSummaries')).length, 3)
  assert.deepEqual(await read('filesStaging'), [])
  assert.deepEqual(await read('sessionsStaging'), [])
  await btn('追加导入').waitFor({ state: 'detached' })
  const malformed = archive(
    Array.from({ length: 66 }, (_, i) => 'broken-' + i),
    'invalid'
  )
  malformed['chat_session_index.json'] = json([])
  await choose(malformed)
  await btn('追加导入').click()
  await page
    .getByText(/文件导入失败/)
    .first()
    .waitFor()
  assert.deepEqual(await dbSessions(), chats)
  assert.deepEqual(await read('sessionsStaging'), [])
  assert.deepEqual(await read('files'), files)
  const url = host + '/backup.zip'
  await page.route(url, (route) => route.fulfill({ body: zip(archive(['url-1'], 'downloaded')) }))
  await btn('从 DeepSeek 导入历史会话').first().click()
  await page.getByPlaceholder('请粘贴 DeepSeek 历史对话下载链接').fill(url)
  await shot('url-import')
  await confirm('已追加 1 个会话')
  assert.equal((await dbSessions()).length, 4)
  await exact('已追加 1 个会话').waitFor({ state: 'hidden' })
  const snapshot = {
    'abyss_snapshot.json': json({ format: 'abyss-snapshot', version: 1, createdAt: now }),
    'records/0.json': json({ kind: 'preferences', values: {} }),
    'records/1.json': json({ kind: 'session', session: { ...original, id: 'from-snapshot' } }),
    'records/2.json': json({ kind: 'file', id: 'shared', data: { type: 'image/png', size: 4 } }),
    'records/2/data': strToU8('snap'),
    'records/3.json': json({
      kind: 'source',
      source: { id: 'from-snapshot', revision: 9, active: true, enabled: false },
    }),
    'records/4.json': json({
      kind: 'profile',
      profile: { id: 'profile', enabled: true, epoch: 9, markdown: 'foreign' },
    }),
    'abyss_snapshot_end.json': json({ recordCount: 5 }),
  }
  const prefs = await read('portablePreferences')
  const memory = await read('globalMemory')
  await choose(snapshot, 'snapshotImport')
  await shot('snapshot-import')
  await confirm('已追加 1 个会话')
  const merged = await dbSessions()
  assert.equal(merged.length, 5)
  assert.deepEqual(
    merged.find((s) => s.id === 'local'),
    original
  )
  const snapshotFile = merged.find((s) => s.id === 'from-snapshot').messages[0].files[0].id
  assert.equal(Object.fromEntries(await read('files'))[snapshotFile], 'snap')
  assert.deepEqual(await read('portablePreferences'), prefs)
  assert.deepEqual(await read('globalMemory'), memory)
  assert.equal((await read('memorySources')).find((s) => s.id === 'from-snapshot').enabled, false)
  await page.reload({ waitUntil: 'networkidle' })
  assert.deepEqual(await dbSessions(), merged)
  assert.equal((await read('sessionSummaries')).length, 5)
  const logs = await page.evaluate(() => localStorage.getItem('chat-demo:diagnostics'))
  assert.ok(logs.includes('QuotaExceededError'))
  const added = logs
    .trim()
    .split('\n')
    .map(JSON.parse)
    .filter((e) => e.event === 'history_appended')
  assert.deepEqual(
    added.map((e) => [e.sessions, e.skipped]),
    [
      [2, 1],
      [0, 3],
      [1, 0],
      [1, 0],
    ]
  )
}
