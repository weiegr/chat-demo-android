// Run after tsc --noEmit false --outDir .billing-test. Only synthetic SSE fixtures are used.
import test from 'node:test'
import assert from 'node:assert/strict'

const origin = 'https://api.deepseek.com'
Object.assign(globalThis, { __API_ORIGIN__: origin, __BETA__: true, __SINGLE_FILE__: false })
const { streamMessage } = await import('../.billing-test/src/services/api/client.js')
const { beginBilling } = await import('../.billing-test/src/services/billing/capture.js')
const { applyEvent, settleReply } = await import('../.billing-test/src/services/chat/reply.js')
const { parsePortablePreferences } = await import('../.billing-test/src/services/portableData.js')
const messages = '/anthropic/v1/messages'
const beta = '/beta/chat/completions'
const base = {
  model: 'deepseek-flash',
  system: 'Test',
  thinking: { type: 'enabled' },
  messages: [{ role: 'user', content: '测试' }],
}
const clock = {
  name: 'get_current_time',
  description: 'time',
  input_schema: { type: 'object', properties: {} },
}
const chunk = (delta, finish_reason = null, server_tool_event) => ({
  id: 'resp',
  model: base.model,
  choices: [{ delta, finish_reason, server_tool_event }],
})
const usage = {
  prompt_tokens: 98,
  prompt_cache_hit_tokens: 57,
  prompt_cache_miss_tokens: 41,
  completion_tokens: 26,
  completion_tokens_details: { reasoning_tokens: 16, safety_tokens: 1 },
}
const done = '[DONE]'
const normal = [{ type: 'message_stop' }]

const run = async (
  t,
  frames,
  {
    body = base,
    enabled = true,
    purpose = 'chat',
    calls = [],
    controller = new AbortController(),
    onEvent,
    status,
  } = {}
) => {
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ path: new URL(url).pathname, body: JSON.parse(init.body), headers: init.headers })
    if (status && calls.length === 1) return new Response('unsupported', { status })
    const stream = frames
      .map((f) => 'data: ' + (f === done ? done : JSON.stringify(f)) + '\n\n')
      .join('')
    const response = new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
    Object.defineProperty(response, 'url', { value: url })
    return response
  })
  let reply = { status: 'pending', blocks: [] }
  const finish = beginBilling(controller.signal, reply)
  const indexes = new Map()
  const events = []
  for await (const event of streamMessage('fixture', body, controller.signal, purpose, enabled)) {
    events.push(event)
    reply = applyEvent(reply, event, events.length, indexes)
    onEvent?.(event)
  }
  assert.equal(indexes.size, 0)
  return { reply: settleReply(reply, 'done', events.length), calls, events, bill: finish() }
}

test('the optional preference accepts only a serialized boolean', () => {
  const key = 'chat-demo:structured-thinking'
  assert.deepEqual(parsePortablePreferences({ [key]: 'true' }), { [key]: 'true' })
  assert.throws(() => parsePortablePreferences({ [key]: '1' }))
})

test('RP chats keep their original reasoning style even when the preference is on', async () => {
  const { canStructureThinking } = await import('../.billing-test/src/services/api/structuredThinking.js')
  assert.equal(canStructureThinking(true, 'rp'), false)
  assert.equal(canStructureThinking(true, 'fast'), true)
  assert.equal(canStructureThinking(true, 'expert'), true)
  assert.equal(canStructureThinking(false, 'expert'), false)
})

test('only prefill the first thought, never the answer or history, and bill one request', async (t) => {
  const body = {
    ...base,
    title: { enabled: true },
    safety_check: { level: 'low' },
    messages: [
      ...base.messages,
      { role: 'assistant', content: [{ type: 'text', text: '上轮' }] },
      { role: 'latest_reminder', content: 'reminder' },
      { role: 'user', content: [{ type: 'text', text: '问题' }] },
    ],
    tools: [{ type: 'deepseek_web_search', name: 'deepseek_web_search' }, clock],
  }
  const original = structuredClone(body)
  const { reply, calls, events, bill } = await run(
    t,
    [
      chunk({ role: 'assistant', reasoning_content: '', content: '' }),
      chunk({ reasoning_content: '.' }),
      chunk({ reasoning_content: ' **第一步**\n2. 下一步' }),
      chunk({ content: '正文' }),
      chunk({ title: '标题' }, 'stop'),
      { choices: [], usage },
      done,
    ],
    { body }
  )
  assert.deepEqual(original, body)
  assert.equal(calls.length, 1)
  const [call] = calls
  assert.equal(call.path, beta)
  assert.equal(call.headers.Authorization, 'Bearer fixture')
  assert.deepEqual(call.body.messages, [
    { role: 'system', content: 'Test' },
    ...base.messages,
    { role: 'assistant', content: '上轮', reasoning_content: '' },
    { role: 'latest_reminder', content: 'reminder' },
    { role: 'user', content: '问题' },
    { role: 'assistant', prefix: true, content: null, reasoning_content: '1' },
  ])
  assert.deepEqual(call.body.tools, [
    { type: 'deepseek_web_search' },
    {
      type: 'function',
      function: {
        name: clock.name,
        description: clock.description,
        parameters: clock.input_schema,
      },
    },
  ])
  assert.deepEqual(call.body.safety_check, body.safety_check)
  assert.equal(call.body.stream_options.include_usage, true)
  assert.equal(reply.blocks[0].thinking, '1. **第一步**\n2. 下一步')
  assert.equal(reply.blocks[0].signature, 'resp')
  assert.equal(reply.blocks[1].text, '正文')
  assert.equal(events.at(-2).delta.title, '标题')
  assert.equal(reply.stopReason, 'end_turn')
  assert.equal(bill.length, 1)
  const [{ fresh, read, output, thinking, safety, status }] = bill
  assert.deepEqual([fresh, read, output, thinking, safety, status], [41, 57, 26, 16, 1, 'done'])
})

for (const [label, options] of Object.entries({
  off: { enabled: false },
  fastAnswer: { body: { ...base, thinking: { type: 'disabled' } } },
  live: { purpose: 'live' },
  continue: { purpose: 'continue' },
  toolReply: { purpose: 'toolReply' },
  attachment: {
    body: {
      ...base,
      messages: [
        { role: 'user', content: [{ type: 'image', source: { type: 'file', file_id: 'file' } }] },
      ],
    },
  },
  existingPrefix: {
    body: {
      ...base,
      messages: [
        ...base.messages,
        { role: 'assistant', content: [{ type: 'text', text: '原文' }] },
      ],
    },
  },
})) {
  test(label + ' keeps the original Messages request unchanged', async (t) => {
    const { calls } = await run(t, normal, options)
    assert.deepEqual(
      calls.map((c) => c.path),
      [messages]
    )
    assert.deepEqual(calls[0].body, { ...(options.body ?? base), stream: true })
    if (label === 'attachment') assert.ok(calls[0].headers['anthropic-beta'])
  })
}

test('Pro without thinking output does not get a stray prefix or title', async (t) => {
  const { calls, reply } = await run(
    t,
    [{ ...chunk({ content: '原样' }, 'length'), usage }, done],
    {
      body: { ...base, model: 'deepseek-v4-pro', system: '' },
    }
  )
  assert.equal(calls[0].path, beta)
  assert.equal(calls[0].body.title, undefined)
  assert.equal(calls[0].body.messages[0].role, 'user')
  assert.deepEqual(
    reply.blocks.map((b) => b.text),
    ['原样']
  )
  assert.equal(reply.stopReason, 'max_tokens')
  assert.equal(reply.usage.output_tokens, 26)
})

test('search steps, read-link signatures and Unicode citations are restored once', async (t) => {
  const url = 'https://example.test/'
  const server = (type, call) => chunk({}, null, { type, call })
  const { reply, bill } = await run(t, [
    chunk({ reasoning_content: '. 搜索' }),
    server('step_reasoning_done'),
    server('call_started', {
      id: 's',
      type: 'deepseek_web_search',
      kind: 'deep_search',
      action: { type: 'search', queries: ['foo'] },
    }),
    server('call_started', {
      id: 'r',
      type: 'deepseek_read_url',
      kind: 'read_link',
      action: { type: 'read_link', url },
    }),
    server('call_completed', { id: 'r', status: 'completed', page: { url, title: '网页' } }),
    server('call_completed', {
      id: 's',
      status: 'completed',
      sources: [{ url, title: '标题', snippet: '摘要' }],
    }),
    chunk({ reasoning_content: '2. 核对' }),
    chunk({ content: '🧭甲乙丙' }),
    {
      ...chunk(
        {
          server_tool_calls: [
            { reasoning_content: '. 搜索', calls: [{ id: 'r', signature: 'signed' }] },
          ],
          annotations: [3, 2, 2].map((end_index) => ({
            type: 'url_citation',
            url_citation: { url, end_index },
          })),
        },
        'stop'
      ),
      usage: { ...usage, server_tool_use: { tool_search: 2, tool_fetch: 1 } },
    },
    done,
  ])
  assert.deepEqual(
    reply.blocks.filter((b) => b.type === 'thinking').map((b) => b.thinking),
    ['1. 搜索', '2. 核对']
  )
  assert.equal(reply.blocks[3].signature, 'signed')
  assert.equal(reply.blocks[4].content[0].snippet, '摘要')
  assert.deepEqual(
    reply.blocks.slice(-3).map((b) => b.text),
    ['🧭甲', '乙', '丙']
  )
  assert.equal(reply.blocks.at(-3).citations.length, 1)
  assert.equal(bill[0].serverSearch, 1)
  assert.equal(bill[0].serverFetch, 1)
})

const toolFrames = [
  chunk({ reasoning_content: '. 时间' }),
  chunk({
    tool_calls: [{ index: 0, id: 'call-1', function: { name: clock.name, arguments: '{' } }],
  }),
  chunk(
    { tool_calls: [{ index: 0, function: { arguments: '}' } }], title: '不用的标题' },
    'tool_calls'
  ),
]
test('local-only tools work without enabling web search or replacing the title', async (t) => {
  const { calls, reply, events } = await run(t, [...toolFrames, done], {
    body: { ...base, tools: [clock] },
  })
  assert.equal(calls[0].body.title.enabled, true)
  assert.deepEqual(
    calls[0].body.tools.map((x) => x.type),
    ['function']
  )
  assert.equal(events.at(-2).delta.title, undefined)
  assert.equal(reply.stopReason, 'tool_use')
  assert.deepEqual(reply.blocks[1], { type: 'tool_use', id: 'call-1', name: clock.name, input: {} })
})
test('a truncated tool stream cannot trigger a client tool or another POST', async (t) => {
  const calls = [],
    events = []
  await assert.rejects(run(t, toolFrames, { calls, onEvent: (e) => events.push(e) }), {
    kind: 'interrupted',
  })
  assert.equal(calls.length, 1)
  assert.ok(!events.some((e) => e.content_block?.type === 'tool_use'))
})
test('an explicit prefix rejection falls back to the original body once', async (t) => {
  const { calls } = await run(t, normal, { status: 400 })
  assert.deepEqual(
    calls.map((c) => c.path),
    [beta, messages]
  )
  assert.deepEqual(calls[1].body, { ...base, stream: true })
})
test('authentication failure, stream errors and abort do not resend', async (t) => {
  const calls = []
  await assert.rejects(run(t, [], { calls, status: 401 }), { status: 401 })
  const start = chunk({ reasoning_content: '. 想法' })
  await assert.rejects(run(t, [start, { error: { message: 'error' } }], { calls }), {
    kind: 'stream',
  })
  const controller = new AbortController()
  await assert.rejects(
    run(t, [start, chunk({}, 'stop'), done], {
      calls,
      controller,
      onEvent: () => controller.abort(),
    }),
    { name: 'AbortError' }
  )
  assert.deepEqual(
    calls.map((c) => c.path),
    [beta, beta, beta]
  )
})
test('the existing refusal handling also clears structured partial content', async (t) => {
  const { reply } = await run(t, [
    chunk({ reasoning_content: '. 临时' }),
    chunk({ content: '临时' }),
    chunk({}, 'content_filter'),
    done,
  ])
  assert.equal(reply.stopReason, 'refusal')
  assert.deepEqual(reply.blocks, [])
})
