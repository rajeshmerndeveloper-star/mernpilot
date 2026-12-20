// project brain + editor AI against a real tiny MERN project on disk (real scanner, scripted fake AI)
const fs = require('fs'), os = require('os'), path = require('path')
const scanner = require('../services/scanner')
const learn = require('../services/learn')
const brain = require('../services/brain')
const editorAI = require('../services/editorAI')

const w = (root, rel, txt) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt) }
let root, idx

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-'))
  w(root, 'backend/package.json', JSON.stringify({ dependencies: { express: '^4', mongoose: '^7', zod: '^3' } }))
  w(root, 'backend/server.js', `const express = require('express')\nconst app = express()\napp.use('/api/users', require('./routes/userRoutes'))\napp.listen(process.env.PORT || 5000)\n`)
  w(root, 'backend/utils/response.js', `exports.ok = (res, c, m, d) => res.status(c).json({ success: true, message: m, data: d })\nexports.err = (res, c, m) => res.status(c).json({ success: false, message: m })\n`)
  w(root, 'backend/models/User.js', `const mongoose = require('mongoose')\nconst s = new mongoose.Schema({ name: String, email: String, owner: String })\nmodule.exports = mongoose.model('User', s)\n`)
  w(root, 'backend/controllers/userController.js', `const User = require('../models/User')\nconst { ok, err } = require('../utils/response')\nconst createUser = async (req, res) => {\n  try {\n    const u = await User.create({ ...req.body, owner: req.user._id })\n    return ok(res, 201, 'created', u)\n  } catch (e) { return err(res, 500, e.message) }\n}\nconst listUsers = async (req, res) => {\n  try { return ok(res, 200, 'ok', await User.find({ owner: req.user._id })) } catch (e) { return err(res, 500, e.message) }\n}\nmodule.exports = { createUser, listUsers }\n`)
  w(root, 'backend/routes/userRoutes.js', `const router = require('express').Router()\nconst { createUser, listUsers } = require('../controllers/userController')\nrouter.get('/', listUsers)\nrouter.post('/', createUser)\nmodule.exports = router\n`)
  w(root, 'backend/controllers/orderController.js', `const getOrders = async (req, res) => { const o = await require('../models/User').find(); res.json(o) }\nmodule.exports = { getOrders }\n`)
  w(root, 'frontend/package.json', JSON.stringify({ dependencies: { react: '^18.2.0', axios: '^1' } }))
  w(root, 'frontend/src/services/api.js', `import axios from 'axios'\nexport default axios.create({ baseURL: '/api' })\n`)
  w(root, 'frontend/src/pages/Users.jsx', `import { useState, useEffect } from 'react'\nimport api from '../services/api'\nimport './Users.css'\nexport default function Users() {\n  const [u, setU] = useState([])\n  useEffect(() => { api.get('/users').then(r => setU(r.data.data)) }, [])\n  const buy = () => api.post('/orders', { a: 1 })\n  return <div onClick={buy}>{u.length}</div>\n}\n`)
  const result = await scanner.scanProjectAsync(root)
  idx = learn.indexScan({ files: result.files }, root)
})

test('conventions are read from the real code', () => {
  const c = brain.conventions(idx).join('\n')
  expect(c).toMatch(/CommonJS/)
  expect(c).toMatch(/response helpers like `ok\(res/)
  expect(c).toMatch(/owner: req\.user/)
  expect(c).toMatch(/Validation library: zod/)
  expect(c).toMatch(/function components \+ hooks/)
  expect(c).toMatch(/shared client `frontend\/src\/services\/api\.js`/)
  expect(c).toMatch(/plain CSS/)
})

test('suggest finds missing endpoint, unprotected writes, no tests, missing env example', async () => {
  const s = await brain.suggest(idx)
  const ids = s.map(x => x.id)
  expect(ids).toEqual(expect.arrayContaining(['missing-endpoint', 'no-auth', 'no-try', 'no-tests', 'env-example', 'readme']))
  expect(s[0].severity).toBe('high')
  expect(s.find(x => x.id === 'missing-endpoint').title).toMatch(/POST \/orders/)
  expect(s.find(x => x.id === 'no-auth').files[0]).toMatch(/userRoutes/)
  expect(s.find(x => x.id === 'no-try').files[0]).toMatch(/orderController/)
})

test('contextFor: ranks by request, honours @mentions and the focus file, pulls neighbours', () => {
  let f = brain.contextFor({ idx, query: 'add delete user endpoint' })
  expect(f[0].rel).toMatch(/user/i)
  expect(f.map(x => x.rel).join()).toMatch(/userController/)
  expect(f.map(x => x.rel).join()).toMatch(/models\/User\.js/)           // neighbour via import
  f = brain.contextFor({ idx, query: 'anything', mentions: ['@backend/utils/response.js'] })
  expect(f[0].rel).toBe('backend/utils/response.js')
  f = brain.contextFor({ idx, query: 'x', focusAbs: path.join(root, 'frontend/src/pages/Users.jsx') })
  expect(f[0].why).toMatch(/editing/)
  const tiny = brain.contextFor({ idx, query: 'user', budget: 300, perFile: 5000 })
  expect(tiny.reduce((a, x) => a + x.content.length, 0)).toBeLessThanOrEqual(300)
})

describe('inlineEdit', () => {
  const rel = 'backend/controllers/userController.js'
  const abs = () => path.join(root, rel)
  const content = () => fs.readFileSync(abs(), 'utf-8')
  const ai = (...answers) => { const calls = []; return { calls, ai: async (o) => { calls.push(o); return answers[Math.min(calls.length - 1, answers.length - 1)] } } }

  test('returns the replacement, explanation and does not touch the file', async () => {
    const before = content()
    const d = ai('```js\nconst listUsers = async (req, res) => {\n  try { return ok(res, 200, "ok", await User.find({ owner: req.user._id }).sort({ createdAt: -1 })) } catch (e) { return err(res, 500, e.message) }\n}\n```\nSorted newest first.')
    const r = await editorAI.inlineEdit({ idx, abs: abs(), rel, fileContent: before, startLine: 9, endLine: 11, instruction: 'sort newest first', deps: d })
    expect(r.replacement).toMatch(/sort\(\{ createdAt: -1 \}\)/)
    expect(r.explanation).toBe('Sorted newest first.')
    expect(r.warning).toBeNull()
    expect(d.calls[0].messages[1].content).toMatch(/PROJECT CONVENTIONS/)
    expect(d.calls[0].messages[1].content).toMatch(/SELECTED LINES 9-11/)
    expect(content()).toBe(before)
  })
  test('syntax error → one automatic repair round', async () => {
    const d = ai('```js\nconst listUsers = async (req, res) => {\n```', '```js\nconst listUsers = async (req, res) => {\n  return ok(res, 200, "ok", [])\n}\n```')
    const r = await editorAI.inlineEdit({ idx, abs: abs(), rel, fileContent: content(), startLine: 9, endLine: 11, instruction: 'return empty', deps: d })
    expect(d.calls).toHaveLength(2)
    expect(d.calls[1].messages[1].content).toMatch(/syntax error/)
    expect(r.repaired).toBe(true); expect(r.warning).toBeNull()
  })
  test('still broken after repair → warning, not silent', async () => {
    const d = ai('```js\nconst x = (\n```')
    const r = await editorAI.inlineEdit({ idx, abs: abs(), rel, fileContent: content(), startLine: 9, endLine: 11, instruction: 'x', deps: d })
    expect(r.warning).toMatch(/syntax error/i)
  })
  test('CANNOT and malformed answers become errors; bad ranges are rejected', async () => {
    expect((await editorAI.inlineEdit({ idx, abs: abs(), rel, fileContent: content(), startLine: 1, endLine: 2, instruction: 'x', deps: ai('CANNOT: needs another file') })).error).toBe('needs another file')
    expect((await editorAI.inlineEdit({ idx, abs: abs(), rel, fileContent: content(), startLine: 1, endLine: 2, instruction: 'x', deps: ai('just prose') })).error).toMatch(/expected format/)
    await expect(editorAI.inlineEdit({ idx, abs: abs(), rel, fileContent: 'a\nb', startLine: 5, endLine: 9, instruction: 'x', deps: ai('') })).rejects.toThrow(/Select/)
  })
})

test('complete: strips fences/chatter/repeated text and caps length', async () => {
  const run = (out, prefix = 'const total = items.reduce(') => editorAI.complete({ idx, abs: path.join(root, 'frontend/src/pages/Users.jsx'), rel: 'x.jsx', prefix, suffix: '', deps: { ai: async () => out } })
  expect(await run('```js\n(a, b) => a + b, 0)\n```')).toBe('(a, b) => a + b, 0)')
  expect(await run('const total = items.reduce((a, b) => a + b, 0)')).toBe('(a, b) => a + b, 0)')
  expect(await run('Sure, here is the code')).toBe('')
  expect((await run(Array.from({ length: 30 }, (_, i) => 'l' + i).join('\n'))).split('\n')).toHaveLength(12)
})

test('refineTask parses title/description and is grounded in real files', async () => {
  let seen
  const r = await editorAI.refineTask({ idx, text: 'add delete user', deps: { ai: async (o) => { seen = o.messages[1].content; return 'TITLE: Add delete user endpoint\nDESCRIPTION:\nAdd DELETE /api/users/:id in backend/routes/userRoutes.js.\nACCEPTANCE:\n- returns 200\nASSUMPTIONS:\n- soft delete not required' } } })
  expect(r.title).toBe('Add delete user endpoint')
  expect(r.description).toMatch(/ACCEPTANCE/)
  expect(r.files.join()).toMatch(/userRoutes/)
  expect(seen).toMatch(/RELEVANT FILES/)
})

describe('complete: never breaks the code around the cursor', () => {
  const { fitCompletion, enclosing } = editorAI
  test('does not close a function the file already closes', () => {
    const prefix = 'async function load() {\n  const res = await api.get(\'/x\')\n  '
    expect(fitCompletion(prefix, 'setItems(res.data)\n}', '\n}\n')).toBe('setItems(res.data)')
  })
  test('closes the block when the file does NOT have the closer yet', () => {
    expect(fitCompletion('function a() {\n  ', 'return 1\n}', '')).toBe('return 1\n}')
  })
  test('drops re-typed trailing closers that are already after the cursor', () => {
    expect(fitCompletion('app.get(\'/x\', (req, res) => {\n  ', 'res.send(1)\n})', '\n})')).toBe('res.send(1)')
  })
  test('trims unfinished blocks the model opened; empty when nothing safe', () => {
    expect(fitCompletion('x = 1\n', 'if (a) {\n  b()', '')).toBe('')
    expect(fitCompletion('x = 1\n', 'foo()\nif (a) {\n  b()', '')).toBe('foo()')
  })
  test('brackets inside strings/comments do not count', () => {
    expect(fitCompletion('const s = ', '"}" + x // )', '')).toBe('"}" + x // )')
  })
  test('finds the enclosing function', () => {
    expect(enclosing('const a = 1\nconst save = async (req, res) => {\n  if (x) {\n    ').name).toBe('save')
    expect(enclosing('function top() {\n}\n\n')).toBeNull()
  })
  test('complete() passes the enclosing function, imports and related files to the model', async () => {
    let seen
    const prefix = "import api from './api'\nasync function loadUsers() {\n  const r = await api.get('/users')\n  "
    const out = await editorAI.complete({ idx, abs: path.join(root, 'frontend/src/pages/Users.jsx'), rel: 'frontend/src/pages/Users.jsx', prefix, suffix: '\n}\n', deps: { ai: async (o) => { seen = o.messages[1].content; return 'setUsers(r.data)\n}' } } })
    expect(seen).toMatch(/CURSOR IS INSIDE: async function loadUsers/); expect(seen).toMatch(/api <- \.\/api/)
    expect(out).toBe('setUsers(r.data)')
  })
})
