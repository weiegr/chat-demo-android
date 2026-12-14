import assert from 'node:assert/strict'
import test from 'node:test'
import { diagnosticReason, recordDiagnostic, sessionTag } from '../src/services/diagnostics.ts'

test('distinct failures in one burst retain tags and only allowed fields cross the bridge', (t) => {
  const events = []
  const storage = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
    },
  })
  globalThis.window = {
    AndroidHost: {
      appendDiagnosticDetails: (event, status, ms, raw) =>
        events.push({ event, status, ms, fields: JSON.parse(raw) }),
    },
  }
  t.after(() => {
    delete globalThis.window
    delete globalThis.localStorage
  })
  const error = new DOMException('private title and key', 'QuotaExceededError')
  for (const id of ['private-one', 'private-two', 'private-three']) {
    recordDiagnostic('session_write_error', 0, 17, {
      action: 'save',
      reason: diagnosticReason(error),
      sessionTag: sessionTag(id),
      sessionId: id,
      title: 'private title',
      files: 'private file',
      pending: 3,
    })
  }
  assert.equal(events.length, 3)
  assert.equal(new Set(events.map((e) => e.fields.sessionTag)).size, 3)
  assert.deepEqual(events[0].fields, {
    sessionTag: sessionTag('private-one'),
    action: 'save',
    reason: 'QuotaExceededError',
    pending: 3,
  })
  recordDiagnostic('upload_error', 400, 200, {
    action: 'private-action',
    reason: 'private-message',
    sizeKiB: 40,
    status: 'private status',
  })
  assert.deepEqual(events.at(-1).fields, { sizeKiB: 40 })
  assert.ok(!JSON.stringify(events).includes('private'))
})
