import test from 'node:test'
import assert from 'node:assert/strict'
import { activeMention, applyMention } from './mentions.js'

test('detects a mention at the caret, only after start/whitespace', () => {
  assert.deepEqual(activeMention('fix @user', 9), { start: 4, end: 9, query: 'user' })
  assert.deepEqual(activeMention('@', 1), { start: 0, end: 1, query: '' })
  assert.equal(activeMention('mail me@home', 12), null)           // an e-mail is not a mention
  assert.equal(activeMention('fix @user now', 13), null)          // caret already past the word
  assert.deepEqual(activeMention('see @backend/models/User.js', 27)?.query, 'backend/models/User.js')
})
test('applies a pick in the middle of a sentence and puts the caret after it', () => {
  const m = activeMention('explain @ord please', 10)
  const r = applyMention('explain @ord please', m, 'backend/controllers/orderController.js')
  assert.equal(r.text, 'explain @backend/controllers/orderController.js please')
  assert.equal(r.caret, 'explain @backend/controllers/orderController.js '.length)
})
