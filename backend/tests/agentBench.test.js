// The benchmark must be trustworthy: every task fails before the fix, passes with the reference solution,
// and the harness catches lazy answers and unrelated edits.
const fs = require('fs')
const { tasks } = require('../evals/agent/tasks')
const { materialize, oracleAi, runTask } = require('../evals/agent/harness')

describe('agent benchmark', () => {
  test('has the expected spread of categories', () => {
    expect(tasks.length).toBeGreaterThanOrEqual(12)
    const cats = new Set(tasks.map(t => t.category))
    for (const c of ['bug-fix', 'feature', 'refactor', 'security', 'testing', 'instruction-following', 'understanding']) expect(cats.has(c)).toBe(true)
    expect(new Set(tasks.map(t => t.id)).size).toBe(tasks.length)
  })

  test.each(tasks.map(t => [t.id, t]))('%s: unsolved fixture FAILS the check', (id, t) => {
    const dir = materialize(t)
    try { expect(t.check(dir, { answer: '' }).pass).toBe(false) } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })

  test.each(tasks.map(t => [t.id, t]))('%s: reference solution PASSES through the real loop', async (id, t) => {
    const r = await runTask(t, { ai: oracleAi(t), mode: 'auto', maxSteps: 10 })
    expect(r.notes).toBeDefined()
    expect({ id, pass: r.pass, notes: r.notes }).toEqual({ id, pass: true, notes: r.notes })
  })

  test('a model that only talks (no edit) fails edit tasks', async () => {
    const t = tasks.find(x => x.id === 'fix-off-by-one')
    const r = await runTask(t, { ai: async () => ({ text: 'I fixed it, trust me.' }), mode: 'auto', maxSteps: 3 })
    expect(r.pass).toBe(false)
  })

  test('touching an unrelated file fails, even if the behaviour is right', async () => {
    const t = tasks.find(x => x.id === 'minimal-change')
    const sol = [
      '<tool name="read_file">\npath: config.js\n</tool>\n<tool name="read_file">\npath: README.md\n</tool>',
      '<tool name="edit_file">\npath: config.js\n<<<<<<< SEARCH\nport: 3000\n=======\nport: 4000\n>>>>>>> REPLACE\n</tool>',
      '<tool name="edit_file">\npath: README.md\n<<<<<<< SEARCH\nRuns on the configured port.\n=======\nRuns on port 4000.\n>>>>>>> REPLACE\n</tool>',
      '<tool name="check_syntax">\n</tool>', 'Done.']
    let i = 0
    const r = await runTask(t, { ai: async () => ({ text: sol[Math.min(i++, sol.length - 1)] }), mode: 'auto', maxSteps: 8 })
    expect(r.pass).toBe(false); expect(r.notes).toMatch(/README\.md/)
  })

  test('the explain task fails when the agent edits a file', async () => {
    const t = tasks.find(x => x.id === 'explain-no-edit')
    const sol = ['<tool name="read_file">\npath: lib/retry.js\n</tool>', '<tool name="edit_file">\npath: lib/retry.js\n<<<<<<< SEARCH\nattempts = 3\n=======\nattempts = 5\n>>>>>>> REPLACE\n</tool>', '<tool name="check_syntax">\n</tool>', 'It throws the last error.']
    let i = 0
    const r = await runTask(t, { ai: async () => ({ text: sol[Math.min(i++, sol.length - 1)] }), mode: 'auto', maxSteps: 8 })
    expect(r.pass).toBe(false)
  })

  test('the test-writing task rejects a weak test file (mutation check)', async () => {
    const t = tasks.find(x => x.id === 'write-test')
    const weak = "path: tests/discount.test.js\n---\nconst test = require('node:test')\nconst assert = require('node:assert/strict')\nconst { applyDiscount } = require('../lib/discount')\ntest('runs', () => assert.ok(applyDiscount(100, 10) >= 0))"
    const sol = ['<tool name="read_file">\npath: lib/discount.js\n</tool>', `<tool name="write_file">\n${weak}\n</tool>`, '<tool name="check_syntax">\n</tool>', 'Added a test.']
    let i = 0
    const r = await runTask(t, { ai: async () => ({ text: sol[Math.min(i++, sol.length - 1)] }), mode: 'auto', maxSteps: 8 })
    expect(r.pass).toBe(false); expect(r.notes).toMatch(/too weak|catch/)
  })
})
