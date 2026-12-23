import test from 'node:test'
import assert from 'node:assert/strict'
import { foldEvents } from './copilotStream.js'

  test('attaches each observation to its tool call and keeps the latest todo list', () => {
    const { items, todos } = foldEvents([
      { type: 'thought', text: 'Goal: x', step: 1 },
      { type: 'tool', id: '1.1', name: 'read_file', summary: 'a.js' },
      { type: 'observation', id: '1.1', ok: true, preview: '1| x' },
      { type: 'tool', id: '2.1', name: 'edit_file', summary: 'a.js' },
      { type: 'observation', id: '2.1', ok: false, preview: 'not found' },
      { type: 'todo', todos: [{ text: 'a', status: 'done' }] },
      { type: 'todo', todos: [{ text: 'a', status: 'done' }, { text: 'b', status: 'doing' }] },
      { type: 'skill', name: 'debug-error' },
    ])
    assert.deepEqual(items.map(i => i.kind), ['thought', 'tool', 'tool', 'chip'])
    assert.equal(items[1].state, 'ok'); assert.equal(items[1].preview, '1| x'); assert.equal(items[2].state, 'fail')
    assert.equal(todos.length, 2)
  })
  test('a tool without an observation yet is still running', () => {
    assert.equal(foldEvents([{ type: 'tool', id: '1.1', name: 'search_code', summary: 'x' }]).items[0].state, 'run')
  })

test('plan and review events become their own items', () => {
  const { items } = foldEvents([{ type: 'plan', text: 'Steps: 1' }, { type: 'review', issues: [{ severity: 'bug', text: 'x' }] }])
  assert.deepEqual(items.map(i => i.kind), ['plan', 'review']); assert.equal(items[1].issues.length, 1)
})

test('rules files and sub-agent events become chips, and child tool calls never collide with the parent', () => {
  const { items } = foldEvents([
    { type: 'rules', sources: [{ path: 'CLAUDE.md' }, { path: '.cursorrules' }] },
    { type: 'tool', id: '1.1', name: 'read_file', summary: 'parent.js' },
    { type: 'subagent', id: 'subagent:explore', kind: 'explore', label: 'Explorer', state: 'start', task: 'where is login?' },
    { type: 'subagent_event', id: 'subagent:explore', event: { type: 'tool', id: '1.1', name: 'search_code', summary: 'login' } },
    { type: 'subagent_event', id: 'subagent:explore', event: { type: 'observation', id: '1.1', ok: true, preview: 'found' } },
    { type: 'subagent', id: 'subagent:explore', kind: 'explore', label: 'Explorer', state: 'done', ok: true, steps: 2 },
    { type: 'observation', id: '1.1', ok: true, preview: 'parent preview' },
  ])
  assert.deepEqual(items.map(i => i.kind), ['chip', 'tool', 'chip', 'tool', 'chip'])
  assert.match(items[0].text, /Project rules: CLAUDE\.md, \.cursorrules/)
  assert.equal(items[1].preview, 'parent preview')            // parent observation still lands on the parent tool
  assert.equal(items[2].text, 'Explorer: where is login?')
  assert.equal(items[3].name, 'search_code'); assert.equal(items[3].sub, true); assert.equal(items[3].state, 'ok'); assert.equal(items[3].preview, 'found')
  assert.equal(items[4].text, 'Explorer finished (2 steps)')
})

test('sub-agent completion reports when it was stopped', () => {
  const { items } = foldEvents([{ type: 'subagent', id: 'subagent:review', kind: 'review', label: 'Reviewer', state: 'done', ok: false, summary: 'x' }])
  assert.equal(items[0].text, 'Reviewer stopped')
})
