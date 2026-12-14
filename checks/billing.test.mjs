/**
 * Run from the Android project root with pnpm run test:billing.
 * Uses only local modules and synthetic fixtures. No real provider requests.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const load = (name) =>
  import(pathToFileURL(path.resolve('.billing-test/src/services/' + name + '.js')))
const ORIGIN = 'https://api.deepseek.com'
Object.assign(globalThis, { __API_ORIGIN__: ORIGIN, __BETA__: true, __SINGLE_FILE__: false })
let responses = []
const queue = (...frames) => {
  responses.push(...frames)
}
globalThis.fetch = async (url) => {
  const reply = responses.shift()
  if (reply === undefined) {
    throw Error('Unexpected request to fixture')
  }
  if (reply instanceof Error) {
    throw reply
  }
  const res = new Response(typeof reply === 'string' ? reply : JSON.stringify(reply), {
    status: 200,
    headers: {
      'content-type': typeof reply === 'string' ? 'text/event-stream' : 'application/json',
    },
  })
  Object.defineProperty(res, 'url', { value: String(url) })
  return res
}
const { rateCard, entriesFor, modelOf, messageTokens } = await load('billing/model')
const { timeBand, defaultPricing, quote, summarize } = await load('billing/prices')
const {
  beginBilling,
  checkpointBilling,
  inheritBilling,
  observePlanner,
  observeMessage,
  sourceFor,
  speechCharacters,
  asrSeconds,
  ocrPages,
  withToolBilling,
} = await load('billing/capture')
const { readIndependent, clearIndependent } = await load('billing/independent')
const { streamMessage, uploadFile } = await load('api/client')
const { searchWeb, fetchWebPage, planSearchQuery } = await load('api/search')
const { recognizeFileText } = await load('api/ocr')
const { synthesize, transcribe } = await load('api/speech')
const { readSnapshotSession, snapshot32Session } = await load('chat/snapshot/schema')
const { toLocalSession } = await load('chat/history/toLocal')
const { forkAtReply, getVisibleMessages, nextForkName } = await load('chat/branches')
const at = Date.parse('2026-12-14T00:30:00Z')
const base = {
  kind: 'chat',
  id: 'local-1',
  at,
  source: 'deepseek',
  card: rateCard,
  status: 'done',
  model: 'flash',
  read: 6528,
  fresh: 6925,
  write: 0,
  output: 831,
}
const fixture = {
  input_tokens: 6925,
  cache_read_input_tokens: 6528,
  cache_creation_input_tokens: 0,
  output_tokens: 831,
  output_tokens_details: { thinking_tokens: 101, safety_tokens: 6 },
}
const now = Date.now
Date.now = () => at
test.after(() => {
  Date.now = now
  assert.equal(responses.length, 0)
})
const resp = { url: ORIGIN + '/anthropic/v1/messages', redirected: false, status: 200 }
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-11, String(actual) + ' != ' + String(expected))
const call = (overrides = {}, prefs = {}) =>
  quote({ ...base, ...overrides }, { ...defaultPricing, ...prefs })
const prefix = {
  role: 'assistant',
  id: 'historical-2',
  status: 'done',
  createdAt: at - 1,
  model: 'deepseek-flash',
  usage: fixture,
  blocks: [],
  prefix: true,
}
const begin = (initial = {}, old) => {
  const signal = new AbortController().signal
  return { signal, close: beginBilling(signal, initial, old) }
}
const start = (model = 'deepseek-flash') => ({
  type: 'message_start',
  message: { id: 'sensitive-server-id', model, usage: { ...fixture, output_tokens: 0 } },
})
const delta = (usage) => ({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage })
const stop = { type: 'message_stop' }
const sse = (...frames) =>
  frames.map((frame) => 'data: ' + JSON.stringify(frame) + '\r\n\r\n').join('')
const run = async (signal, kind = 'chat', model = 'deepseek-flash') => {
  const list = []
  for await (const event of streamMessage(
    'fake-only',
    { model, messages: [], system: 'fixture-private-text', thinking: { type: 'disabled' } },
    signal,
    kind
  )) {
    list.push(event.type)
  }
  return list
}
test('reference UI vector: exact hit/miss/output and total; USD is independent', () => {
  const q = call()
  near(q.hit, 0.00013056)
  near(q.miss, 0.006925)
  near(q.out, 0.003324)
  near(q.total, 0.01037956)
  near(q.saved, 0.00639744)
  near(call({}, { period: 'peak' }).total, 0.02075912)
  near(call({}, { currency: 'USD' }).total, 0.001556934)
  near(call({}, { currency: 'USD', period: 'peak' }).total, 0.003113868)
})
test('all four rate cards, both schedules and model aliases', () => {
  for (const [currency, model, expected] of [
    ['CNY', 'flash', [0.04, 2, 8]],
    ['CNY', 'pro', [0.3, 9, 27]],
    ['USD', 'flash', [0.006, 0.3, 1.2]],
    ['USD', 'pro', [0.044, 1.32, 3.96]],
  ]) {
    for (const period of ['peak', 'off']) {
      const factor = period === 'peak' ? 1 : 0.5
      const q = call({ model, read: 1e6, fresh: 1e6, output: 1e6 }, { currency, period })
      near(q.hit, expected[0] * factor)
      near(q.miss, expected[1] * factor)
      near(q.out, expected[2] * factor)
    }
  }
  for (const alias of [
    'deepseek-flash',
    'DeepSeek-V4.1-Flash-1017',
    'deepseek-v4-flash',
    'deepseek-v4-flash-vision-exp',
  ]) {
    assert.equal(modelOf(alias), 'flash')
  }
  assert.equal(modelOf('DeepSeek-V4-Pro-0813'), 'pro')
  assert.equal(modelOf('deepseek-chat'), 'unknown')
})
test('Beijing schedule boundaries use UTC, weekends off', () => {
  for (const [time, value] of [
    ['00:59', 'off'],
    ['01:00', 'peak'],
    ['03:59', 'peak'],
    ['04:00', 'off'],
    ['05:59', 'off'],
    ['06:00', 'peak'],
    ['09:59', 'peak'],
    ['10:00', 'off'],
  ]) {
    assert.equal(timeBand(Date.parse('2026-12-14T' + time + ':00Z')), value)
    assert.equal(timeBand(Date.parse('2026-12-19T' + time + ':00Z')), 'off')
  }
})
test('incomplete, stale, non-official and inconsistent counters never price as zero', () => {
  for (const bad of [
    { source: 'unknown' },
    { source: 'other' },
    { status: 'partial' },
    { card: 'stale' },
    { model: 'unknown' },
    { at: NaN },
    { at: 0 },
    { at: at - 86400e3 },
    { write: 1 },
    { write: undefined },
    { fresh: -1 },
    { read: 1.5 },
    { output: null },
    { read: Infinity },
    { fresh: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    assert.equal(call(bad), undefined, JSON.stringify(bad))
  }
  near(call({ read: 0, fresh: 0, output: 0 }).total, 0)
  near(call({ read: 1, fresh: 0, output: 0 }, { currency: 'USD' }).total, 3e-9)
  assert.equal(sourceFor(ORIGIN, resp), 'deepseek')
  assert.equal(sourceFor('https://proxy.invalid', resp), 'other')
  assert.equal(
    sourceFor(ORIGIN, { ...resp, url: 'https://api.deepseek.com.invalid/test' }),
    'other'
  )
  assert.equal(sourceFor(ORIGIN, { ...resp, redirected: true }), 'unknown')
  assert.equal(sourceFor(ORIGIN, {}), 'unknown')
})
test('Messages SSE: one HTTP call, many deltas, no second charge for thinking/safety', async () => {
  const turn = begin()
  queue(sse(start(), delta({ ...fixture, output_tokens: 245 }), delta(fixture), stop))
  await run(turn.signal)
  const rows = turn.close()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].output, 831)
  assert.equal(rows[0].thinking, 101)
  assert.equal(rows[0].safety, 6)
  assert.equal(summarize(rows, defaultPricing).totalTokens, 14284)
  near(quote(rows[0], defaultPricing).total, 0.01037956)
  assert.equal(JSON.stringify(rows).includes('fake-only'), false)
  assert.equal(JSON.stringify(rows).includes('sensitive-server-id'), false)
  assert.equal(JSON.stringify(rows).includes('fixture-private-text'), false)
})
test('split input at start / output at end; no final usage = partial; failed attempt retained', async () => {
  const turn = begin()
  queue(
    sse(start(), delta({ output_tokens: 831 }), stop),
    sse(start(), stop),
    sse(start()),
    new Error('offline')
  )
  await run(turn.signal)
  await run(turn.signal)
  await assert.rejects(run(turn.signal))
  await assert.rejects(run(turn.signal))
  const rows = turn.close()
  assert.deepEqual(
    rows.map((r) => r.status),
    ['done', 'partial', 'partial', 'partial']
  )
  assert.equal(rows[1].output, undefined)
  assert.equal(summarize(rows, defaultPricing).unpriced, 3)
  near(summarize(rows, defaultPricing).total, 0.01037956)
})
test('model switching, duplicate server tool frames, changed gateway, unknown provider', () => {
  const turn = begin(),
    use = (source, returned, request = 'deepseek-flash') => {
      const meter = observeMessage('chat', turn.signal, request)
      meter.response(source)
      meter.event(start(returned))
      for (const id of ['a', 'a', 'b']) {
        meter.event({
          type: 'content_block_start',
          content_block: {
            type: 'server_tool_use',
            id,
            input: { action: id === 'a' ? 'search' : 'open_page' },
          },
        })
      }
      meter.event(delta(fixture))
      meter.finish()
    }
  use(resp, 'deepseek-flash')
  use(resp, 'deepseek-v4-pro')
  use({ ...resp, url: 'https://gateway.invalid/' }, 'deepseek-flash')
  use(resp, 'deepseek-v4-pro', 'deepseek-v4-pro')
  const rows = turn.close()
  assert.equal(rows[0].serverSearch, 1)
  assert.equal(rows[0].serverFetch, 1)
  assert.equal(rows[1].model, 'unknown')
  assert.equal(rows[2].source, 'other')
  assert.equal(rows[3].model, 'pro')
  const result = summarize(rows, defaultPricing)
  assert.equal(result.priced, 2)
  near(result.total, call().total + call({ model: 'pro' }).total)
})
test('concurrent turns and child timeouts do not cross-contaminate; retries charged per actual request', async () => {
  const a = begin(),
    b = begin(),
    deadline = new AbortController()
  inheritBilling(a.signal, deadline.signal)
  queue(...Array.from({ length: 7 }, () => sse(start(), delta(fixture), stop)))
  await Promise.all([
    run(a.signal, 'chat'),
    run(b.signal, 'live'),
    run(deadline.signal, 'describe'),
  ])
  await run(a.signal, 'compact')
  await run(a.signal, 'toolReply')
  await run(a.signal, 'rewrite')
  await run(a.signal, 'chat')
  const first = a.close(),
    second = b.close()
  assert.deepEqual(
    first.map((r) => r.kind),
    ['chat', 'describe', 'compact', 'toolReply', 'rewrite', 'chat']
  )
  assert.deepEqual(
    second.map((r) => r.kind),
    ['live']
  )
  assert.equal(new Set(first.map((r) => r.id)).size, 6)
  near(summarize([...first, ...first], defaultPricing).total, 6 * 0.01037956)
})
test('planner Completions does not bill prompt tokens twice; inconsistent split is unpriced', () => {
  const turn = begin()
  for (const prompt_tokens of [13453, 13454]) {
    const plan = observePlanner(turn.signal)
    plan.accept(resp, {
      model: 'deepseek-flash',
      usage: {
        prompt_tokens,
        prompt_cache_hit_tokens: 6528,
        prompt_cache_miss_tokens: 6925,
        completion_tokens: 831,
        completion_tokens_details: { reasoning_tokens: 101, safety_tokens: 6 },
      },
    })
    plan.finish()
  }
  const rows = turn.close()
  assert.equal(rows[0].thinking, 101)
  assert.equal(rows[0].status, 'done')
  assert.equal(rows[1].status, 'partial')
  near(summarize(rows, defaultPricing).total, 0.01037956)
})
test('legacy usage is preserved but not repriced; continuing an old reply counts the new request once', async () => {
  const before = structuredClone(prefix)
  const noUsage = { ...prefix, id: 'none', usage: undefined }
  const old = entriesFor([prefix, noUsage])
  assert.equal(old.length, 2)
  assert.equal(summarize(old, defaultPricing).priced, 0)
  assert.equal(summarize(old, defaultPricing).totalTokens, 14284)
  const a = begin(prefix, prefix)
  queue(sse(start(), delta(fixture), stop))
  await run(a.signal, 'continue')
  const mixed = a.close()
  assert.equal(mixed.length, 2)
  assert.equal(mixed[0].status, 'legacy')
  near(summarize(mixed, defaultPricing).total, 0.01037956)
  assert.deepEqual(prefix, before)
  const b = begin({ ...prefix, billing: mixed }, prefix)
  queue(sse(start(), delta(fixture), stop))
  await run(b.signal, 'continue')
  const after = b.close()
  assert.equal(after.length, 3)
  near(summarize(after, defaultPricing).total, 0.02075912)
})
test('local live copies and untouched branches; only actual siblings count', () => {
  const s = {
    id: 's',
    title: '你好',
    rootMessageId: 'q',
    messages: [
      { role: 'user', id: 'q', parentId: null, selectedChildId: 'second' },
      { ...prefix, id: 'first', parentId: 'q', billing: [base] },
      { ...prefix, id: 'second', parentId: 'q', billing: [{ ...base, id: 'B' }] },
    ],
  }
  assert.equal(entriesFor(getVisibleMessages(s)).length, 1)
  assert.equal(entriesFor(s.messages).length, 2)
  assert.equal(entriesFor([{ ...prefix, billing: [], usage: undefined }]).length, 0)
  const fork = forkAtReply(s, 'second', nextForkName(s, [s], 'new'))
  const child = forkAtReply(fork, fork.messages.at(-1).id, nextForkName(fork, [s, fork], 'new'))
  assert.equal(fork.title, '你好（2）')
  assert.equal(child.title, '你好（3）')
  assert.equal(nextForkName(child, [s, child], 'new').title, fork.title)
  assert.deepEqual(entriesFor(child.messages), [])
  const device = (...sessions) =>
    summarize(
      sessions.flatMap((item) => entriesFor(item.messages, 'device')),
      defaultPricing
    )
  assert.equal(device(s, fork, child).observed, 2)
  assert.deepEqual(
    device(child).rows.map((row) => row.entry.id),
    ['B']
  )
})
test('full snapshot accepts older sessions and new entries, 3.2 export strips additions, invalid numbers rejected', () => {
  const old = { id: 's', title: 'demo', createdAt: at, updatedAt: at, messages: [prefix] }
  assert.equal(readSnapshotSession(old).messages[0].billing, undefined)
  const current = { ...old, messages: [{ ...prefix, billing: [base], archivedContext: 33 }] }
  const before = structuredClone(current)
  assert.deepEqual(readSnapshotSession(current).messages[0].billing, [base])
  const compat = snapshot32Session(current).messages[0]
  assert.equal(compat.billing, undefined)
  assert.equal(compat.archivedContext, undefined)
  assert.deepEqual(current, before)
  for (const patch of [
    { read: -1 },
    { read: 2.75 },
    { model: 'rogue' },
    { source: 'custom' },
    { card: 'forged' },
    { unknown: 'private' },
  ]) {
    const s = structuredClone(current)
    Object.assign(s.messages[0].billing[0], patch)
    assert.throws(() => readSnapshotSession(s))
  }
})
test('archive accumulated_token_usage is context only, not a new usage estimate', () => {
  const t = '2026-11-10T00:00:00.000Z'
  const { session } = toLocalSession({
    id: 's',
    title: 'old',
    inserted_at: t,
    updated_at: t,
    current_message_id: 2,
    messages: [
      {
        id: 1,
        role: 'USER',
        inserted_at: t,
        parent_id: null,
        fragments: [{ type: 'REQUEST', content: 'test' }],
      },
      {
        id: 2,
        role: 'ASSISTANT',
        inserted_at: t,
        parent_id: 1,
        fragments: [{ type: 'RESPONSE', content: 'test' }],
        status: 'FINISHED',
        accumulated_token_usage: 20000,
      },
    ],
  })
  const row = session.messages[1]
  assert.equal(row.archivedContext, 20000)
  assert.equal(row.usage, undefined)
  const subtotal = summarize(entriesFor(session.messages), defaultPricing)
  assert.equal(subtotal.totalTokens, 0)
  assert.equal(subtotal.priced, 0)
  assert.equal(subtotal.unpriced, 1)
})
test('independent Search/Fetch API only price HTTP 200 with results, per request not result count', async () => {
  const a = begin()
  queue(
    { results: [{ url: 'https://example.test/a' }, { url: 'https://example.test/b' }] },
    { results: [] },
    { title: 'test', content: 'ok' },
    { title: 'empty', content: ' ' }
  )
  await searchWeb('mock', { query: 'test' }, a.signal)
  await searchWeb('mock', { query: 'empty' }, a.signal)
  await fetchWebPage('mock', 'https://example.test/a', a.signal)
  await assert.rejects(fetchWebPage('mock', 'https://example.test/b', a.signal))
  const rows = a.close()
  assert.deepEqual(
    rows.map((r) => r.units),
    [1, 0, 1, 0]
  )
  near(summarize(rows, defaultPricing).total, 0.01)
  near(summarize(rows, { ...defaultPricing, currency: 'USD' }).total, 0.0015)
})
test('search planning is a model call, valid no-search plan does not charge independent search', async () => {
  const a = begin()
  queue(
    sse(
      start(),
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'NO_SEARCH' } },
      delta(fixture),
      stop
    )
  )
  assert.equal(await planSearchQuery('mock', 'What is the weather?', '', a.signal), null)
  const rows = a.close()
  assert.deepEqual(
    rows.map((r) => r.kind),
    ['planSearch']
  )
})
test('OCR pages, blank page, unknown page count and layout-only uploads, not OCR token usage', async () => {
  const a = begin()
  const file = new File(['dummy'], 'demo.pdf', { type: 'application/pdf' })
  queue(
    {
      page_count: 2,
      pages: [
        { index: 0, text: 'ok' },
        { index: 1, text: '' },
      ],
      usage: fixture,
    },
    { id: 'file-1' },
    { id: 'file-2', page_count: 7 },
    { id: 'file-3' }
  )
  assert.equal(await recognizeFileText('mock', file, file.name, a.signal), 'ok')
  await uploadFile('mock', file, 'rich_layout_recognition', a.signal)
  await uploadFile('mock', file, 'rich_layout_recognition', a.signal)
  await uploadFile('mock', file, 'user_data', a.signal)
  const rows = a.close()
  assert.deepEqual(
    rows.map((r) => r.units),
    [2, undefined, 7]
  )
  near(summarize(rows, defaultPricing).total, 0.0135)
  assert.equal(summarize(rows, defaultPricing).totalTokens, 0)
  assert.equal(ocrPages({ page_count: 3, pages: [{ text: '1' }] }), undefined)
})
test('ASR rounds per response, TTS counts Unicode correctly, missing duration and external images remain unpriced', async () => {
  const a = begin(),
    wav = new Blob(['wav'])
  queue({ text: 'ok', duration_ms: 1201 }, { text: 'ok' }, 'pcm')
  await transcribe('mock', wav, a.signal)
  await transcribe('mock', wav, a.signal)
  await synthesize('mock', '中文 A🙂', 'tide', a.signal)
  await withToolBilling('image', a.signal, async (report) => report(undefined, 1))
  const rows = a.close()
  assert.deepEqual(
    rows.map((r) => r.units),
    [2, undefined, 7, 1]
  )
  assert.equal(speechCharacters('中A1 🙂'), 6)
  assert.equal(asrSeconds(1), 1)
  assert.equal(asrSeconds(1000), 1)
  assert.equal(asrSeconds(0), undefined)
  assert.equal(summarize(rows, defaultPricing).unpriced, 2)
  for (const [currency, asr, tts] of [
    ['CNY', 0.78, 3],
    ['USD', 0.116, 0.45],
  ]) {
    const prefs = { ...defaultPricing, currency }
    const list = (asr * 2) / 3600 + (tts * 7) / 10000
    near(summarize(rows, prefs).total, list / 2)
    near(summarize(rows, { ...prefs, speech: 'list' }).total, list)
    near(summarize(rows, { ...prefs, speech: 'discount' }).total, list / 2)
  }
})
test('background draft check-point is immutable and final report does not overwrite it', () => {
  const a = begin(),
    meter = observeMessage('chat', a.signal, 'deepseek-flash')
  meter.response(resp)
  meter.event(start())
  const checkpoint = checkpointBilling(a.signal)
  assert.equal(checkpoint[0].status, 'partial')
  assert.equal(quote(checkpoint[0], defaultPricing), undefined)
  meter.event(delta(fixture))
  meter.finish()
  const complete = a.close()
  assert.equal(complete[0].id, checkpoint[0].id)
  assert.equal(checkpoint[0].status, 'partial')
  assert.equal(complete[0].status, 'done')
  assert.equal(checkpointBilling(a.signal), undefined)
})
test('independent fallback survives an unavailable database; no bodies or keys saved', async () => {
  const { signal } = new AbortController()
  const m = observeMessage('memory', signal, 'deepseek-flash')
  m.response(resp)
  m.event(start())
  m.event(delta(fixture))
  m.finish()
  const data = await readIndependent()
  assert.equal(data.degraded, true)
  assert.equal(data.entries.length, 1)
  assert.equal(data.entries[0].kind, 'memory')
  await clearIndependent()
  assert.deepEqual((await readIndependent()).entries, [])
  assert.equal(responses.length, 0)
  assert.equal(messageTokens({ input_tokens: 0, output_tokens: 1 }).read, undefined)
})

test('cumulative server search/fetch/image metrics beat visible frames and do not change the fee', () => {
  const turn = begin(),
    meter = observeMessage('chat', turn.signal, 'deepseek-flash')
  meter.response(resp)
  meter.event(start())
  for (const [id, kind, action] of [
    ['a', 'search', 'search'],
    ['b', 'image_search', 'search'],
    ['c', 'read_link', 'read_link'],
  ]) {
    meter.event({
      type: 'content_block_start',
      content_block: { type: 'server_tool_use', id, kind, input: { action } },
    })
  }
  const tools = {
    web_search_requests: 8,
    tool_search: 6,
    web_fetch_requests: 5,
    tool_fetch: 4,
    tool_image_search: 2,
  }
  meter.event(delta({ ...fixture, server_tool_use: tools }))
  meter.event(delta({ ...fixture, server_tool_use: tools }))
  meter.finish()
  const rows = turn.close(),
    summary = summarize(rows, defaultPricing)
  const { serverSearch, searchResults, serverFetch, fetchBlocks, imageSearch } = summary.tokens
  assert.deepEqual(
    [serverSearch, searchResults, serverFetch, fetchBlocks, imageSearch],
    [8, 6, 4, 5, 2]
  )
  near(summary.total, 0.01037956)
  near(summary.extra, 0)
  const snap = readSnapshotSession({
    id: 's',
    title: 'demo',
    createdAt: at,
    updatedAt: at,
    messages: [{ ...prefix, billing: JSON.parse(JSON.stringify(rows)) }],
  })
  assert.equal(snap.messages[0].billing[0].imageSearch, 2)
})
test('mixed tools show only priced units next to the amount; other units remain in request detail', () => {
  const rows = [
    { ...base, kind: 'asr', units: 7 },
    { ...base, id: 'other', source: 'other', kind: 'asr', units: 90 },
  ]
  const summary = summarize(rows, defaultPricing)
  assert.equal(summary.groups.get('asr').units, 97)
  assert.equal(summary.groups.get('asr').pricedUnits, 7)
  assert.equal(summary.priced, 1)
  assert.equal(summary.unpriced, 1)
  near(summary.total, (7 * 0.39) / 3600)
  near(summarize(rows, { ...defaultPricing, speech: 'list' }).total, (7 * 0.78) / 3600)
})

const { replyPricing, replyBand } = await load('billing/prices')
const { previousRateCard } = await load('billing/model')
const { holidayYears } = await load('billing/calendar')
const bj = (local) => Date.parse(local + '+08:00')

test('calendar: both PRC notice years, every holiday and every ordinary date', () => {
  const daysOff = {
    2026: ['01-01+3', '02-15+9', '04-04+3', '05-01+5', '06-19+3', '09-25+3', '10-01+7'],
    2027: ['01-01+3', '02-05+9', '04-03+3', '05-01+5', '06-09+1', '09-15+1', '10-01+7'],
  }
  for (const y of [2026, 2027]) {
    const exempt = new Set()
    assert.match(holidayYears[y].source, /^https:\/\/www\.[a-z]+\.gov\.cn\//)
    for (const dt of daysOff[y]) {
      const [mmdd, length] = dt.split('+')
      for (let i = 0; i < Number(length); i++) {
        exempt.add(bj(y + '-' + mmdd + 'T10:30:00') + i * 86400000)
      }
    }
    let days = 0
    for (let t = bj(y + '-01-01T10:30:00'); t < bj(y + 1 + '-01-01T10:30:00'); t += 86400000) {
      const weekday = new Date(t).getUTCDay()
      const expected = weekday === 6 || weekday === 0 || exempt.has(t) ? 'off' : 'peak'
      for (const h of [0, 5]) {
        assert.equal(timeBand(t + h * 3600000), expected, new Date(t).toISOString())
      }
      assert.equal(timeBand(t + 2 * 3600000), 'off')
      days++
    }
    assert.equal(days, 365)
  }
})
test('holiday calendar: official weekend makeup dates always off', () => {
  for (const day of [
    '2026-01-04',
    '2026-02-14',
    '2026-02-28',
    '2026-05-09',
    '2026-09-20',
    '2026-10-10',
    '2027-01-31',
    '2027-02-14',
    '2027-05-08',
    '2027-09-26',
    '2027-10-09',
  ]) {
    for (const hour of ['09', '16']) {
      assert.equal(timeBand(bj(day + 'T' + hour + ':25:00')), 'off', day)
    }
  }
})
test('boundaries to 1 ms, timezone-independent Beijing year rollover, future calendar unknown', () => {
  for (const [clock, before, after] of [
    ['09', 'off', 'peak'],
    ['12', 'peak', 'off'],
    ['14', 'off', 'peak'],
    ['18', 'peak', 'off'],
  ]) {
    const t = bj('2026-12-14T' + clock + ':00:00.000')
    assert.equal(timeBand(t - 1), before)
    assert.equal(timeBand(t), after)
    assert.equal(timeBand(t + 1), after)
  }
  const first = bj('2026-01-01T00:00:00'),
    next = bj('2028-01-01T00:00:00')
  assert.equal(timeBand(first - 1), undefined)
  assert.equal(timeBand(first), 'off')
  assert.equal(timeBand(next - 1), 'off')
  assert.equal(timeBand(next), undefined)
  assert.equal(timeBand(Date.parse('2026-12-13T17:15:00-08:00')), 'peak')
  for (const invalid of [
    undefined,
    null,
    NaN,
    '2026-12-14T10:00:00Z',
    1e40,
    next,
    next + 7 * 86400000,
    at + 0.25,
  ]) {
    assert.equal(timeBand(invalid), undefined)
    assert.equal(call({ at: invalid }), undefined)
    assert.equal(call({ at: invalid }, { period: 'peak' }), undefined)
  }
})
test('request timestamp fixed at start, no inheritance of cached scenario, no repricing on view', () => {
  const original = Date.now
  try {
    const begun = bj('2026-12-14T08:59:59.999')
    Date.now = () => begun
    const turn = begin()
    const meter = observeMessage('chat', turn.signal, 'deepseek-flash')
    Date.now = () => begun + 100
    meter.response(resp)
    meter.event(start())
    meter.event(delta(fixture))
    meter.finish()
    const entries = turn.close()
    assert.equal(entries[0].at, begun)
    const preview = { currency: 'CNY', speech: 'list', period: 'peak' }
    near(summarize(entries, preview).total, 0.02075912)
    const prefs = replyPricing(preview.currency)
    assert.deepEqual(prefs, { currency: 'CNY', speech: 'discount', period: 'auto' })
    const result = summarize(entries, prefs)
    assert.equal(replyBand(result), 'off')
    near(result.total, 0.01037956)
    Date.now = () => bj('2028-04-22T14:35:00')
    assert.equal(replyBand(summarize(entries, prefs)), 'off')
  } finally {
    Date.now = original
  }
})
test('reply labels: repeat same band, mixed periods, per-unit tools, incomplete sources', () => {
  const view = (...entries) => summarize(entries, replyPricing('CNY'))
  const high = { ...base, id: 'B', at: bj('2026-12-14T14:00:00') }
  assert.equal(replyBand(view(base)), 'off')
  assert.equal(replyBand(view(high)), 'peak')
  assert.equal(replyBand(view(high, { ...high, id: 'P', model: 'pro' })), 'peak')
  const mixed = view(base, high)
  assert.equal(replyBand(mixed), 'mixed')
  near(mixed.total, 0.03113868)
  const flat = { ...base, kind: 'fetch', units: 1, id: 'T' }
  assert.equal(replyBand(view(flat)), 'units')
  assert.equal(replyBand(view(base, flat)), 'off')
  assert.equal(replyBand(view()), 'pending')
  for (const bad of [
    { card: previousRateCard },
    { at: null },
    { source: 'other' },
    { source: 'unknown' },
    { status: 'partial' },
    { card: undefined },
    { model: 'unknown' },
  ]) {
    const row = { ...base, ...bad }
    const one = view(row),
      partial = view(high, row)
    assert.equal(one.priced, 0)
    assert.equal(replyBand(one), 'pending')
    assert.equal(replyBand(partial), 'pending')
    near(partial.total, 0.02075912)
    assert.equal(partial.unpriced, 1)
  }
})
test('v1 ledger and undated snapshots keep counters and IDs but never invent a charge', () => {
  const v1 = { ...base, card: 'ds-20261214' }
  assert.equal(v1.card, previousRateCard)
  for (const row of [v1, { ...base, at: null }, { ...base, at: undefined }]) {
    const exported = JSON.parse(
      JSON.stringify({
        id: 'test',
        title: 'saved',
        createdAt: at,
        updatedAt: at,
        messages: [{ ...prefix, billing: [row] }],
      })
    )
    const saved = structuredClone(exported)
    const rows = entriesFor(readSnapshotSession(exported).messages)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].read, 6528)
    assert.equal(quote(rows[0], defaultPricing), undefined)
    assert.equal(quote(rows[0], { ...defaultPricing, period: 'off' }), undefined)
    assert.deepEqual(saved, exported)
    assert.equal(snapshot32Session(exported).messages[0].billing, undefined)
  }
})
test('calendar evidence is independent from the price-card start and handles known notices', () => {
  assert.equal(timeBand(bj('2026-06-18T10:30:00')), 'peak')
  assert.equal(call({ at: bj('2026-06-18T10:30:00') }), undefined)
  near(call({ at: bj('2027-02-05T10:30:00') }).total, 0.01037956)
  near(call({ at: bj('2027-02-15T10:30:00') }).total, 0.02075912)
  near(call({ at: bj('2027-10-09T10:30:00') }).total, 0.01037956)
  assert.equal(call({ at: bj('2028-03-10T10:30:00'), kind: 'search', units: 1 }), undefined)
})
