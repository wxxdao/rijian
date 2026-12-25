import test from 'node:test'
import assert from 'node:assert/strict'
import { reconcilePrompts, sharedQuestion } from '../app/src/data/sharedPrompt.ts'

const date = '2026-12-25'
const id = 'invite:12345678-1234-1234-1234-123456789abc'
const key = id + ':' + date
const books = [{ id, partner: { type: 'human' } }]
const old = text => ({ date, scopeKey: id, source: 'ai', history: [text], text })
const mail = (text, revision) => ({ date, notebookId: id, id: 'mail:test', sharedPrompt: { text, revision } })

test('two installations converge today and retain previous questions and private settings', () => {
  const a = reconcilePrompts({ [key]: old('甲') }, books, [], date)
  const b = reconcilePrompts({ [key]: { ...old('乙'), collapsed: true } }, books, [], date)
  assert.equal(a[key].text, b[key].text)
  assert.equal(b[key].text, sharedQuestion(id, date))
  assert.equal(b[key].collapsed, true)
  assert.deepEqual(a[key].history, ['甲', a[key].text])
  assert.deepEqual(reconcilePrompts(a, books, [], date), a)
  assert.notEqual(sharedQuestion(id, '2026-12-26'), a[key].text)
  assert.equal(sharedQuestion('legacy1', date), sharedQuestion('legacy2', date))
})

test('edits survive late, concurrent and duplicate letters without affecting other scopes', () => {
  const a = { [key]: { ...old('甲'), source: 'manual' }, personal: old('独写') }
  const b = { [key]: { ...old('乙'), source: 'manual' } }
  const left = reconcilePrompts(a, books, [mail('乙', 1)], date)
  const right = reconcilePrompts(b, books, [mail('甲', 1)], date)
  assert.equal(left[key].text, right[key].text)
  const next = reconcilePrompts(left, books, [mail('新', 2), mail('旧', 1), mail('新', 2)], date)
  assert.equal(next[key].text, '新')
  assert.equal(next.personal, a.personal)
  assert.equal(next[key].history.filter(x => x === '新').length, 1)
  assert.deepEqual(reconcilePrompts(a, books, [], '2026-12-26'), a)
})
