import test from 'node:test'
import assert from 'node:assert/strict'
import { lineDiff } from './lineDiff.js'

const fmt = (d) => d.map(x => ({ same: ' ', add: '+', del: '-' })[x.type] + x.text).join('|')

test('lineDiff: identical, change, insert, delete, empty', () => {
  assert.equal(fmt(lineDiff('a\nb', 'a\nb')), ' a| b')
  assert.equal(fmt(lineDiff('a\nb\nc', 'a\nX\nc')), ' a|-b|+X| c')
  assert.equal(fmt(lineDiff('a\nc', 'a\nb\nc')), ' a|+b| c')
  assert.equal(fmt(lineDiff('a\nb\nc', 'a\nc')), ' a|-b| c')
  assert.equal(fmt(lineDiff('', 'x')), '-|+x')
})

test('lineDiff: huge inputs fall back without blowing up', () => {
  const big = Array.from({ length: 800 }, (_, i) => 'l' + i).join('\n')
  const d = lineDiff(big, big + '\nz')
  assert.ok(d.length >= 800)
})
