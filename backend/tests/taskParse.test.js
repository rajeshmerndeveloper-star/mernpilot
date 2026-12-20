const { parseDeveloperOutput, applyEdits, buildChanges, resolveInProject } = require('../services/taskParse')
const fs = require('fs'), os = require('os'), path = require('path')

describe('taskParse', () => {
  test('parses EDIT and FILE blocks', () => {
    const txt = `note\n=== EDIT: a/b.js ===\n<<<<<<< SEARCH\nconst x = 1\n=======\nconst x = 2\n>>>>>>> REPLACE\n=== END ===\n=== FILE: c.js ===\n\`\`\`js\nmodule.exports = 1\n\`\`\`\n=== END ===`
    const b = parseDeveloperOutput(txt)
    expect(b).toHaveLength(2)
    expect(b[0].edits[0]).toEqual({ search: 'const x = 1', replace: 'const x = 2' })
    expect(b[1].content).toBe('module.exports = 1')
  })
  test('applyEdits: unique match, ambiguous, missing, trailing-space tolerant, CRLF kept', () => {
    expect(applyEdits('a\nb\nc', [{ search: 'b', replace: 'B' }]).content).toBe('a\nB\nc')
    expect(applyEdits('x\nx', [{ search: 'x', replace: 'y' }]).errors[0]).toMatch(/matches 2/)
    expect(applyEdits('a', [{ search: 'zzz', replace: 'y' }]).errors[0]).toMatch(/not found/)
    expect(applyEdits('foo()   \nbar', [{ search: 'foo()\nbar', replace: 'baz' }]).content).toBe('baz')
    expect(applyEdits('a\r\nb\r\n', [{ search: 'a\nb', replace: 'A\nB' }]).content).toBe('A\r\nB\r\n')
    expect(applyEdits('keep\ndrop\nkeep2', [{ search: 'drop\n', replace: '' }]).content).toBe('keep\nkeep2')
  })
  test('blocks path escape and .env, allows .env.example', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-'))
    expect(() => resolveInProject(root, '../evil.js')).toThrow(/escapes/)
    expect(() => resolveInProject(root, 'backend/.env')).toThrow(/protected/)
    expect(() => resolveInProject(root, 'node_modules/x/index.js')).toThrow(/protected/)
    expect(() => resolveInProject(root, 'backend/.env.example')).not.toThrow()
  })
  test('rejects placeholder / truncated full-file output', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-'))
    fs.writeFileSync(path.join(root, 'big.js'), 'x'.repeat(1000))
    const r1 = buildChanges([{ kind: 'FILE', rel: 'big.js', content: 'const a=1\n// ... existing code ...\n' }], root)
    expect(r1.errors[0]).toMatch(/placeholder/)
    const r2 = buildChanges([{ kind: 'FILE', rel: 'big.js', content: 'short' }], root)
    expect(r2.errors[0]).toMatch(/truncated/)
  })
})

describe('big existing files are never replaced by a partial FILE answer', () => {
  const fs = require('fs'), os = require('os'), path = require('path')
  const P = require('../services/taskParse')
  test('FILE for a 5000+ char file that is only 70% complete is refused with an EDIT-only message; EDIT still works', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'big-'))
    const original = Array.from({ length: 200 }, (_, i) => `const line${i} = ${i} // padding to make the file big`).join('\n') + '\n'
    fs.writeFileSync(path.join(root, 'big.js'), original)
    const partial = original.slice(0, Math.floor(original.length * 0.7))
    const r = P.buildChanges([{ kind: 'FILE', rel: 'big.js', content: partial }], root)
    expect(r.changes).toHaveLength(0)
    expect(r.errors[0]).toMatch(/this file is large \(\d+ lines\) — do NOT output it with FILE/)
    const ok = P.buildChanges([{ kind: 'EDIT', rel: 'big.js', edits: [{ search: 'const line5 = 5 // padding to make the file big', replace: 'const line5 = 55' }] }], root)
    expect(ok.errors).toEqual([]); expect(ok.changes[0].proposed).toMatch(/const line5 = 55/)
    const full = P.buildChanges([{ kind: 'FILE', rel: 'big.js', content: original + '// end\n' }], root)
    expect(full.errors).toEqual([])
    fs.rmSync(root, { recursive: true, force: true })
  })
})
