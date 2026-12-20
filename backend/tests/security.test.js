// Tests for services/security.js
// These write small fixture files to a temp folder, run the real scanner on
// them, and assert on the findings — so if a check silently stops detecting
// something (a regex gets "fixed" and breaks, a new Node version changes
// string behaviour, etc.) this fails loudly instead of quietly going generic.

const fs = require('fs')
const os = require('os')
const path = require('path')
const { runScan } = require('../services/security')

let tmpDir

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mernpilot-sec-'))
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

// Helper: write a fixture file and return a "scanned file" object the way
// scanner.js would produce it.
function fixture(name, content, type = 'controller') {
  const p = path.join(tmpDir, name)
  fs.writeFileSync(p, content)
  return { path: p, name, type }
}

test('flags a hardcoded API key with the correct line number', () => {
  const f = fixture('config.js', `const x = 1\nconst apiKey = "sk_live_1234567890abcdef"\n`)
  const { findings } = runScan({ files: [f] })
  const hit = findings.find(x => x.category === 'Hardcoded Secrets')
  expect(hit).toBeDefined()
  expect(hit.line).toBe(2)
  expect(hit.severity).toBe('critical')
})

test('flags jwt.sign() with an obviously weak inline secret', () => {
  const f = fixture('authController.js', `jwt.sign({ id }, "secret", { expiresIn: '1d' })`)
  const { findings } = runScan({ files: [f] })
  expect(findings.some(x => x.category === 'Authentication' && /weak inline secret/.test(x.message))).toBe(true)
})

test('flags a Mongoose query built straight from req.body (NoSQL injection)', () => {
  const f = fixture('userController.js', `User.find(req.body)`, 'controller')
  const { findings, counts } = runScan({ files: [f] })
  expect(counts.high).toBeGreaterThan(0)
  expect(findings.some(x => x.category === 'NoSQL Injection')).toBe(true)
})

test('flags IDOR when a mutating query uses req.params.id with no req.user check', () => {
  const f = fixture('postController.js', `Post.findByIdAndDelete(req.params.id)`, 'controller')
  const { findings } = runScan({ files: [f] })
  expect(findings.some(x => x.category.startsWith('IDOR'))).toBe(true)
})

test('does NOT flag IDOR when the same file also checks req.user', () => {
  const f = fixture('postController.js', `
    if (post.owner.toString() !== req.user._id.toString()) return err(res, 403)
    Post.findByIdAndDelete(req.params.id)
  `, 'controller')
  const { findings } = runScan({ files: [f] })
  expect(findings.some(x => x.category.startsWith('IDOR'))).toBe(false)
})

test('flags JWT stored in localStorage (new check)', () => {
  const f = fixture('AuthContext.jsx', `localStorage.setItem('token', data.token)`, 'context')
  const { findings } = runScan({ files: [f] })
  expect(findings.some(x => x.category === 'Token Storage')).toBe(true)
})

test('flags raw error.message sent to client in every environment (new check)', () => {
  const f = fixture('projectController.js', `catch(e){ res.json({ error: e.message }) }`, 'controller')
  const { findings } = runScan({ files: [f] })
  expect(findings.some(x => /raw error message/.test(x.message))).toBe(true)
})

test('does not flag error leakage when the file already gates it behind NODE_ENV', () => {
  const f = fixture('projectController.js', `
    if (process.env.NODE_ENV) {}
    catch(e){ res.json({ error: e.message }) }
  `, 'controller')
  const { findings } = runScan({ files: [f] })
  expect(findings.some(x => /raw error message/.test(x.message))).toBe(false)
})

test('flags a controller that destructures req.body with no validation guard (new check)', () => {
  const f = fixture('taskController.js', `
    const { title, dueDate } = req.body
    Task.create({ title, dueDate })
  `, 'controller')
  const { findings } = runScan({ files: [f] })
  expect(findings.some(x => x.category === 'Input Validation')).toBe(true)
})

test('a clean file produces no findings and a perfect score', () => {
  const f = fixture('healthController.js', `const healthCheck = (req, res) => res.json({ ok: true })\nmodule.exports = { healthCheck }`, 'controller')
  const { findings, score } = runScan({ files: [f] })
  expect(findings).toHaveLength(0)
  expect(score).toBe(100)
})

test('score drops proportionally to severity — critical costs more than low', () => {
  const critical = fixture('a.js', `const secret = "sk_live_1234567890abcdef"`)
  const { score: scoreCritical } = runScan({ files: [critical] })
  const clean = fixture('b.js', `const x = 1`)
  const { score: scoreClean } = runScan({ files: [clean] })
  expect(scoreCritical).toBeLessThan(scoreClean)
})
