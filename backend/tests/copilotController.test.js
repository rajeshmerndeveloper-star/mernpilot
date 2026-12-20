// Controller level: SSE run → staged changes on disk → apply (with stale-file protection) / discard.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto')
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex')

jest.mock('../models/Project', () => ({ findOne: jest.fn() }))
jest.mock('../services/fileHistory', () => ({ snapshotVersion: jest.fn(async () => ({ _id: 'v1' })), snapshotBeforeOverwrite: jest.fn(), restoreVersion: jest.fn() }))
jest.mock('../services/copilot', () => ({ runTurn: jest.fn() }))

const Project = require('../models/Project')
const copilot = require('../services/copilot')
const c = require('../controllers/copilotController')

let root, home, project
const mkRes = () => { const r = { chunks: [], writeHead() {}, write(x) { r.chunks.push(x) }, end() { r.writableEnded = true }, on() {}, status(n) { r.code = n; return r }, json(b) { r.body = b; return r } }; return r }
const events = (r) => r.chunks.join('').split('\n\n').filter(x => x.startsWith('event:')).map(f => ({ event: f.match(/event: (\w+)/)[1], data: JSON.parse(f.match(/data: (.*)/)[1]) }))
const req = (body, params) => ({ user: { _id: 'u1' }, body, params })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-ctl-')); home = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-home-')); process.env.MERNPILOT_HOME = home
  fs.writeFileSync(path.join(root, 'a.js'), 'const a = 1\n')
  project = { _id: 'p1', name: 'demo', path: root }
  Project.findOne.mockResolvedValue(project)
})
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true }); delete process.env.MERNPILOT_HOME })

const stage = async (changes) => {
  copilot.runTurn.mockResolvedValue({ answer: 'ok', changes, mode: 'review', changedFiles: [], usage: {}, sessionId: 's1abcdef' })
  const res = mkRes(); await c.run(req({ projectId: 'p1', message: 'do it' }), res)
  return events(res).find(e => e.event === 'result').data
}

test('run streams a result with a runId only when edits are staged', async () => {
  expect((await stage([])).runId).toBeNull()
  const r = await stage([{ path: 'a.js', isNew: false, content: 'const a = 2\n', baseHash: sha('const a = 1\n') }])
  expect(r.runId).toMatch(/^[0-9a-f]{16}$/)
})

test('apply writes the chosen files, snapshotting first', async () => {
  const r = await stage([{ path: 'a.js', isNew: false, content: 'const a = 2\n', baseHash: sha('const a = 1\n') }, { path: 'new.js', isNew: true, content: 'module.exports = 1\n', baseHash: null }])
  const res = mkRes(); await c.apply(req({ projectId: 'p1', runId: r.runId, paths: ['a.js', 'new.js'] }), res)
  expect(res.body.data.applied.map(a => a.path).sort()).toEqual(['a.js', 'new.js'])
  expect(fs.readFileSync(path.join(root, 'a.js'), 'utf-8')).toBe('const a = 2\n')
  expect(fs.existsSync(path.join(home, 'pending', `${r.runId}.json`))).toBe(false)   // nothing left to apply
})

test('a file edited after the agent read it is NOT overwritten', async () => {
  const r = await stage([{ path: 'a.js', isNew: false, content: 'const a = 2\n', baseHash: sha('const a = 1\n') }])
  fs.writeFileSync(path.join(root, 'a.js'), 'const a = 1\nconst mine = true\n')
  const res = mkRes(); await c.apply(req({ projectId: 'p1', runId: r.runId }), res)
  expect(res.body.data.applied).toHaveLength(0); expect(res.body.data.skipped[0].reason).toMatch(/changed after/)
  expect(fs.readFileSync(path.join(root, 'a.js'), 'utf-8')).toMatch(/mine/)
})

test('discard removes the staged changes; apply then reports they are gone', async () => {
  const r = await stage([{ path: 'a.js', isNew: false, content: 'x\n', baseHash: sha('const a = 1\n') }])
  await c.discard(req({ projectId: 'p1', runId: r.runId }), mkRes())
  const res = mkRes(); await c.apply(req({ projectId: 'p1', runId: r.runId }), res)
  expect(res.code).toBe(404)
})

test('other users cannot apply or run on a project they do not own', async () => {
  Project.findOne.mockResolvedValue(null)
  const res = mkRes(); await c.run(req({ projectId: 'p1', message: 'x' }), res); expect(res.code).toBe(404)
  const res2 = mkRes(); await c.apply(req({ projectId: 'p1', runId: 'abc' }), res2); expect(res2.code).toBe(404)
})

test('path traversal in apply is refused by the shared path guard', async () => {
  const r = await stage([{ path: '../evil.js', isNew: true, content: 'x', baseHash: null }, { path: '.env', isNew: true, content: 'X=1', baseHash: null }])
  const res = mkRes(); await c.apply(req({ projectId: 'p1', runId: r.runId }), res)
  expect(res.body.data.applied).toHaveLength(0); expect(res.body.data.failed).toHaveLength(2)
  expect(fs.existsSync(path.join(root, '..', 'evil.js'))).toBe(false)
})
