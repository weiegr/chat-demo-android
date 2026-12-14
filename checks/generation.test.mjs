// Run with Node 22.18+ using node --test checks/generation.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { withGenerationService } from '../src/services/chat/generationService.ts'

test('overlapping replies share one foreground service until the last save finishes', async (t) => {
  const calls = []
  globalThis.window = { AndroidHost: { setGenerating: (active) => calls.push(active) } }
  t.after(() => delete globalThis.window)
  const save = Promise.withResolvers()
  const first = withGenerationService(() => save.promise)
  const second = withGenerationService(async () => {
    throw new DOMException('Stopped', 'AbortError')
  })
  await assert.rejects(second, { name: 'AbortError' })
  assert.deepEqual(calls, [true])
  save.resolve('saved')
  assert.equal(await first, 'saved')
  assert.deepEqual(calls, [true, false])

  await assert.rejects(
    withGenerationService(() => {
      throw new Error('Network error')
    }),
    /Network error/
  )
  assert.deepEqual(calls, [true, false, true, false])
})

test('missing or failing Android bridge never blocks or replays a request', async (t) => {
  globalThis.window = {}
  t.after(() => delete globalThis.window)
  let sends = 0
  const send = async () => ++sends
  assert.equal(await withGenerationService(send), 1)
  globalThis.window.AndroidHost = {
    setGenerating() {
      throw new Error('Unavailable')
    },
  }
  assert.equal(await withGenerationService(send), 2)
  assert.equal(sends, 2)
})
