import assert from 'node:assert/strict'
import test from 'node:test'
import { documentPlan, replaceDocuments } from '../src/services/chat/documentLimit.ts'

const user = (n, offset = 0) => ({
  role: 'user',
  content: Array.from({ length: n }, (_, index) => ({
    type: 'document',
    source: { type: 'file', file_id: String(offset + index) },
  })),
})
const docs = (messages) => messages.flatMap((m) => m.content).filter((b) => b.type === 'document')
const ocr = () => 'ocr'

test('20 documents plus images and text stay unchanged', () => {
  const msg = user(20)
  msg.content.push({ type: 'image' }, { type: 'text', text: 'hi' })
  assert.equal(documentPlan([msg], ocr), undefined)
})
for (const messages of [[user(25)], [user(20), { role: 'assistant', content: [] }, user(5, 20)]]) {
  test(
    '25 documents in ' + messages.length + ' messages keep the newest 20 and inline the rest',
    () => {
      const plan = documentPlan(messages, ocr)
      assert.equal(plan.recognize, 5)
      const result = replaceDocuments(
        messages,
        new Map(plan.inline.map((id) => [id, 'text-' + id])),
        assert.fail
      )
      assert.equal(docs(result).length, 20)
      assert.equal(docs(result)[0].source.file_id, '5')
      assert.equal(result[0].content[4].text, 'text-4')
      assert.equal(docs(messages).length, 25)
      assert.equal(documentPlan(result, ocr), undefined)
    }
  )
}
test('repeat references retain one original, without OCR', () => {
  const messages = [user(20), user(5)]
  assert.equal(documentPlan(messages, ocr).recognize, 0)
  const result = replaceDocuments(messages, new Map(), (id) => 'repeat-' + id)
  assert.equal(docs(result).length, 20)
  assert.equal(result[1].content[0].text, 'repeat-0')
})
test('reuse cached text first and identify unsupported overflow separately', () => {
  const plan = documentPlan([user(25)], (id) =>
    id === '24' ? 'cached' : id === '2' ? 'ocr' : 'other'
  )
  assert.deepEqual(plan.inline, ['24', '2'])
  assert.deepEqual(plan.skipped, ['0', '1', '3'])
  assert.equal(plan.recognize, 1)
})
