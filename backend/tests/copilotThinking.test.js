const fs = require('fs'), os = require('os'), path = require('path')
const loop = require('../services/copilot/loop')
const planner = require('../services/copilot/plan')
const bm25 = require('../services/copilot/search')
const memory = require('../services/copilot/memory')
const feedback = require('../services/copilot/feedback')

// These tests run real child processes (npm test), which can be slow when all 32 suites run in parallel.
jest.setTimeout(20000)

let root, home
const F = 'src/sum.js'
const read = `<tool name="read_file">\npath: ${F}\n</tool>`
const edit = (a, b) => `<tool name="edit_file">\npath: ${F}\n<<<<<<< SEARCH\n${a}\n=======\n${b}\n>>>>>>> REPLACE\n</tool>`
const check = '<tool name="check_syntax">\n</tool>'
const scripted = (replies) => { const seen = []; let i = 0; const ai = async (o) => { seen.push(o.messages.map(m => ({ ...m }))); return replies[Math.min(i++, replies.length - 1)] }; ai.seen = seen; return ai }
const go = (ai, o = {}) => { const events = []; return loop.run({ project: { name: 'demo', path: root }, message: o.message || 'make sum add numbers correctly', session: null, mode: o.mode || 'review', deps: { ai, ...o.deps }, emit: (e) => events.push(e) }).then(r => ({ ...r, events })) }

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-think-')); home = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-home-')); process.env.MERNPILOT_HOME = home; fs.mkdirSync(path.join(root, 'src')); fs.writeFileSync(path.join(root, F), 'exports.sum = (a, b) => a - b\n') })
// Windows keeps a just-exited child process's working directory locked for a moment, so retry EBUSY cleanups.
const rmDir = async (dir) => { for (let i = 0; i < 40; i++) { try { fs.rmSync(dir, { recursive: true, force: true }); return } catch (e) { if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(e.code) || i === 39) throw e; await new Promise(r => setTimeout(r, 75)) } } }
afterEach(async () => { delete process.env.MERNPILOT_HOME; await rmDir(root); await rmDir(home) })

describe('planner & reviewer helpers', () => {
  test('shouldPlan: short asks skip, big asks plan, env switch works', () => {
    expect(planner.shouldPlan('fix typo in readme')).toBe(false)
    expect(planner.shouldPlan('please add pagination and search to the orders list page with tests and docs')).toBe(true)
    expect(planner.shouldPlan('please add pagination to the orders list page', 'off')).toBe(false)
    expect(planner.shouldPlan('hi there friend', 'always')).toBe(true)
  })
  test('parseReview keeps real findings only, max 5, ignores praise', () => {
    const t = '- bug: src/a.js: missing await on save() so the response is sent before the write\n- risk: src/b.js: no input validation on limit\nLooks good overall!\n- nit: style'
    expect(planner.parseReview(t)).toEqual([{ severity: 'bug', text: expect.stringMatching(/missing await/) }, { severity: 'risk', text: expect.stringMatching(/validation/) }])
    expect(planner.parseReview('LGTM')).toEqual([])
  })
  test('review/plan never throw when the AI fails, and review honours COPILOT_REVIEW=off', async () => {
    const boom = async () => { throw new Error('429') }
    expect(await planner.makePlan({ ai: boom, message: 'x' })).toBe(''); expect(await planner.review({ ai: boom, message: 'x', changes: [{ patch: 'p' }] })).toEqual([])
    process.env.COPILOT_REVIEW = 'off'; let called = false
    expect(await planner.review({ ai: async () => { called = true; return 'LGTM' }, message: 'x', changes: [{ patch: 'p' }] })).toEqual([]); expect(called).toBe(false); delete process.env.COPILOT_REVIEW
  })
})

describe('loop: plan, review, automatic tests', () => {
  test('a plan is shown to the model and emitted as an event', async () => {
    const ai = scripted(['Done.'])
    const r = await go(ai, { message: 'please add a sum function that handles many numbers and write the docs for it too', deps: { plan: async () => 'Steps: 1. read sum.js' } })
    expect(r.plan).toMatch(/Steps/); expect(r.events.some(e => e.type === 'plan')).toBe(true)
    expect(JSON.stringify(ai.seen[0])).toMatch(/PLAN \(from a planning pass/)
  })
  test('a planning failure does not stop the run', async () => {
    const r = await go(scripted(['Fine.']), { message: 'please add a sum function that handles many numbers and write the docs for it too', deps: { plan: async () => '' } })
    expect(r.answer).toBe('Fine.'); expect(r.plan).toBe('')
  })
  test('reviewer finding a bug sends the agent back exactly once; a clean review passes', async () => {
    let n = 0; const review = async () => (++n === 1 ? [{ severity: 'bug', text: 'src/sum.js: still subtracts' }] : [])
    const ai = scripted([read, edit('a - b', 'a - b + 0'), check, 'Done.', edit('a - b + 0', 'a + b'), check, 'Fixed after review.'])
    const r = await go(ai, { deps: { review } })
    expect(n).toBe(1); expect(r.answer).toBe('Fixed after review.'); expect(r.review).toEqual([{ severity: 'bug', text: expect.any(String) }])
    expect(JSON.stringify(ai.seen[ai.seen.length - 1])).toMatch(/independent reviewer/)
    expect(r.changes[0].content).toMatch(/a \+ b/)
  })
  test('risk-only findings do not block; they are returned for the user', async () => {
    const r = await go(scripted([read, edit('a - b', 'a + b'), check, 'Done.']), { deps: { review: async () => [{ severity: 'risk', text: 'no validation' }] } })
    expect(r.answer).toBe('Done.'); expect(r.review[0].severity).toBe('risk')
  })
  test('Auto mode runs the project tests itself after edits and feeds failures back', async () => {
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node check.js' } }))
    fs.writeFileSync(path.join(root, 'check.js'), "const {sum}=require('./src/sum');if(sum(2,3)!==5){console.error('sum(2,3) expected 5');process.exit(1)}console.log('ok')")
    const ai = scripted([read, edit('a - b', 'a * b'), 'Done (model forgot to test).', edit('a * b', 'a + b'), 'Fixed.'])
    const r = await go(ai, { mode: 'auto' })
    expect(r.answer).toBe('Fixed.'); expect(r.verified).toBe(true); expect(fs.readFileSync(path.join(root, F), 'utf-8')).toMatch(/a \+ b/)
    const auto = r.events.filter(e => e.type === 'observation' && String(e.id).startsWith('auto'))
    expect(auto).toHaveLength(2); expect(auto[0].ok).toBe(false); expect(auto[0].preview).toMatch(/expected 5/); expect(auto[1].ok).toBe(true)
  })
  test('automatic tests are capped at 3 runs so a hopeless failure cannot loop forever', async () => {
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(1)"' } }))
    const ai = scripted([read, edit('a - b', 'a * b'), 'Done.', 'Done.', 'Done.', 'Done.', 'Done.'])
    const r = await go(ai, { mode: 'auto' }); expect(r.events.filter(e => e.type === 'tool' && String(e.id).startsWith('auto'))).toHaveLength(3); expect(r.answer).toBeTruthy()
  })
  test('review mode never runs tests automatically', async () => {
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(1)"' } }))
    const r = await go(scripted([read, edit('a - b', 'a + b'), check, 'Done.'])); expect(r.events.some(e => String(e.id).startsWith('auto'))).toBe(false)
  })
})

describe('BM25 recall', () => {
  const docs = [{ id: 1, text: 'use zod for request validation in controllers' }, { id: 2, text: 'deploy with docker compose on port 8080' }, { id: 3, text: 'mongo indexes must be added for sort fields' }]
  test('ranks the relevant entry first and drops non-matches', () => {
    expect(bm25.rank(docs, 'how do we validate request bodies?', { k: 2 }).map(d => d.id)).toEqual([1]) // "validate" ≠ "validation" is a known limit; request matches
    expect(bm25.rank(docs, 'docker port')[0].id).toBe(2); expect(bm25.rank(docs, 'kubernetes helm')).toEqual([])
  })
  test('camelCase and empty queries are handled', () => { expect(bm25.tokens('loadUserName')).toEqual(expect.arrayContaining(['load', 'user', 'name'])); expect(bm25.rank(docs, '')).toEqual([]) })
  test('memory.search finds project memory and earlier sessions', () => {
    const ctx = { projectRoot: root, userId: 'u1' }
    memory.add('project', ctx, { kind: 'rule', text: 'always validate request bodies with zod' })
    memory.add('user', ctx, { kind: 'rule', text: 'I prefer tabs and no semicolons' })
    const s = memory.loadSession('p1'); s.title = 'orders'; s.messages.push({ role: 'user', content: 'add pagination to the orders endpoint' }, { role: 'assistant', content: 'Added page and limit query params in orderController' }); memory.saveSession('p1', s)
    expect(memory.search(ctx, 'p1', 'zod request validation')[0].where).toMatch(/project memory/)
    const hit = memory.search(ctx, 'p1', 'orders pagination')[0]; expect(hit.where).toMatch(/earlier session/); expect(hit.text).toMatch(/orderController/)
    expect(memory.search(ctx, 'p1', 'tabs semicolons')[0].where).toMatch(/user memory/)
  })
})

describe('learning from rejected changes', () => {
  test('records task, files and reason; surfaces newest first in the prompt block; keeps secrets out', () => {
    feedback.record('p1', { task: 'add caching layer', paths: ['a.js', 'b.js'], reason: 'too complex, use a plain Map', kind: 'discarded' })
    feedback.record('p1', { task: 'rename user model', paths: ['u.js'], reason: 'password=hunter2hunter2', kind: 'partial' })
    const block = feedback.promptBlock('p1'); expect(block).toMatch(/RECENTLY REJECTED/)
    expect(block.indexOf('rename user model')).toBeLessThan(block.indexOf('add caching layer')); expect(block).toMatch(/plain Map/); expect(block).not.toMatch(/hunter2/)
    expect(feedback.promptBlock('other-project')).toBe('')
  })
  test('empty feedback is ignored and the file is capped', () => {
    expect(feedback.record('p2', { task: '', reason: '' })).toBeNull()
    for (let i = 0; i < 55; i++) feedback.record('p2', { task: `t${i}` }); expect(feedback.recent('p2', 100).length).toBe(40)
  })
})
