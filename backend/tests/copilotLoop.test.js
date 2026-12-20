const fs = require('fs'), os = require('os'), path = require('path')
const loop = require('../services/copilot/loop')
const ctxMgr = require('../services/copilot/context')
const skills = require('../services/copilot/skills')

let root
const P = 'backend/controllers/userController.js'
const edit = (a, b) => `<tool name="edit_file">\npath: ${P}\n<<<<<<< SEARCH\n${a}\n=======\n${b}\n>>>>>>> REPLACE\n</tool>`
const read = `<thought>Goal: rename\nNext: read</thought>\n<tool name="read_file">\npath: ${P}\n</tool>`

// scripted model: returns the next reply each call and records what it was shown
const scripted = (replies) => { const seen = []; let i = 0; const ai = async (o) => { seen.push(o.messages.map(m => ({ ...m }))); const r = replies[Math.min(i++, replies.length - 1)]; if (r instanceof Error) throw r; return r }; ai.seen = seen; ai.calls = () => i; return ai }
const deps = (ai, extra = {}) => ({ ai, skills: { list: () => skills.list(root), load: (n) => skills.load(root, n), match: skills.match, indexBlock: skills.indexBlock }, ...extra })
const go = (ai, o = {}) => { const events = []; const p = loop.run({ project: { name: 'demo', path: root }, message: o.message || 'rename get to getOne in the user controller', session: null, mode: o.mode || 'review', deps: deps(ai, o.deps), emit: (e) => events.push(e), ...o.args }); return p.then(r => ({ ...r, events })) }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-loop-'))
  fs.mkdirSync(path.join(root, 'backend/controllers'), { recursive: true })
  fs.writeFileSync(path.join(root, P), 'exports.list = (req, res) => res.json([])\nexports.get = (req, res) => res.json({})\n')
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe('agent loop', () => {
  test('read → edit → check → answer: stages one verified change, disk untouched', async () => {
    const ai = scripted([read, edit('exports.get =', 'exports.getOne ='), '<tool name="check_syntax">\n</tool>', 'Renamed `get` to `getOne` in the user controller. Syntax checked; tests were not run (review mode).'])
    const r = await go(ai)
    expect(r.error).toBeNull()
    expect(r.answer).toMatch(/Renamed/)
    expect(r.changes).toHaveLength(1); expect(r.changes[0].path).toBe(P)
    expect(r.verified).toBe(true)
    expect(fs.readFileSync(path.join(root, P), 'utf-8')).toMatch(/exports\.get =/)
    const types = r.events.map(e => e.type)
    expect(types).toEqual(expect.arrayContaining(['start', 'thinking', 'thought', 'tool', 'observation']))
    expect(r.usage.steps).toBe(4)
  })

  test('answering after an unverified edit triggers one verify nudge', async () => {
    const ai = scripted([read, edit('exports.get =', 'exports.getOne ='), 'All done.', '<tool name="check_syntax">\n</tool>', 'Done and checked.'])
    const r = await go(ai)
    expect(r.answer).toBe('Done and checked.')
    expect(r.verified).toBe(true)
    const lastShown = ai.seen[3].at(-1).content
    expect(lastShown).toMatch(/have not verified them yet/)
  })

  test('the nudge is only sent once (no infinite loop)', async () => {
    const ai = scripted([read, edit('exports.get =', 'exports.getOne ='), 'All done.', 'Really done.'])
    const r = await go(ai)
    expect(r.answer).toBe('Really done.')
    expect(r.verified).toBe(false)
  })

  test('ask_user ends the turn with the question', async () => {
    const r = await go(scripted(['<tool name="ask_user">\nShould list also be renamed?\n</tool>']))
    expect(r.asked).toMatch(/Should list/); expect(r.answer).toMatch(/Should list/); expect(r.changes).toHaveLength(0)
  })

  test('a failing edit is reported back to the model, which can retry', async () => {
    const ai = scripted([read, edit('exports.nope', 'x'), edit('exports.get =', 'exports.getOne ='), '<tool name="check_syntax">\n</tool>', 'Fixed after retry.'])
    const r = await go(ai)
    expect(ai.seen[2].at(-1).content).toMatch(/ok="false"[\s\S]*not found exactly/)
    expect(r.changes).toHaveLength(1)
  })

  test('malformed tool block gets format help', async () => {
    const ai = scripted(['<tool path: a.js>', 'Never mind, nothing to do.'])
    const r = await go(ai)
    expect(ai.seen[1].at(-1).content).toMatch(/malformed <tool> block/)
    expect(r.answer).toMatch(/Never mind/)
  })

  test('repeating the same call is stopped and staged work is kept', async () => {
    const spin = `<tool name="read_file">\npath: ${P}\n</tool>`
    const ai = scripted([read, edit('exports.get =', 'exports.getOne ='), ...Array(12).fill(spin)])
    const r = await go(ai)
    expect(r.error).toMatch(/repeating/)
    expect(r.changes).toHaveLength(1)
    expect(r.answer).toMatch(/changes made so far/)
  })

  test('a provider error mid-run keeps what was staged', async () => {
    const ai = scripted([read, edit('exports.get =', 'exports.getOne ='), new Error('All AI providers failed')])
    const r = await go(ai)
    expect(r.error).toMatch(/All AI providers failed/); expect(r.changes).toHaveLength(1)
  })

  test('out of steps: model is told to wrap up honestly', async () => {
    const ai = scripted([`<tool name="find_files">\npattern: a\n</tool>`, `<tool name="find_files">\npattern: b\n</tool>`, 'Stopped early: found nothing yet.'])
    const r = await go(ai, { args: { maxSteps: 2 } })
    expect(ai.seen.at(-1).at(-1).content).toMatch(/run out of steps/)
    expect(r.answer).toMatch(/Stopped early/)
  })

  test('@mentioned and open files are preloaded and may be edited without reading', async () => {
    const ai = scripted([edit('exports.get =', 'exports.getOne ='), '<tool name="check_syntax">\n</tool>', 'ok'])
    const r = await go(ai, { message: `rename get in @${P}` })
    expect(ai.seen[0].at(-1).content).toMatch(/Files already loaded/)
    expect(r.changes).toHaveLength(1)
  })

  test('relevant skill is hinted and load_skill returns its steps', async () => {
    const ai = scripted(['<tool name="load_skill">\nname: debug-error\n</tool>', 'Followed the debug skill.'])
    const r = await go(ai, { message: 'fix this crash error in my controller' })
    expect(ai.seen[0].at(-1).content).toMatch(/load_skill the best match/)
    expect(ai.seen[1].at(-1).content).toMatch(/Debug an error/)
    expect(r.events.some(e => e.type === 'skill' && e.name === 'debug-error')).toBe(true)
  })

  test('system prompt carries the rules, tools, skills, memory and conventions', async () => {
    const ai = scripted(['Hello'])
    await go(ai, { deps: { memoryBlock: () => '\nUSER PREFERENCES:\n- reply in Tanglish\n', context: async () => ({ conventions: ['Backend modules: CommonJS'], playbook: '', knownAbs: [] }) } })
    const sys = ai.seen[0][0].content
    for (const s of ['THINK FIRST', 'LOOK BEFORE YOU ACT', 'VERIFY', 'REPORT HONESTLY', 'edit_file', 'debug-error', 'reply in Tanglish', 'CommonJS', 'MODE: REVIEW']) expect(sys).toMatch(s)
  })

  test('reflection results are returned and announced', async () => {
    const ai = scripted([read, edit('exports.get =', 'exports.getOne ='), '<tool name="check_syntax">\n</tool>', 'Done.'])
    const r = await go(ai, { deps: { reflect: async () => [{ scope: 'project', kind: 'gotcha', text: 'Controllers export plain functions, not classes', id: 'abc' }] } })
    expect(r.memorySaved).toHaveLength(1); expect(r.events.some(e => e.type === 'memory')).toBe(true)
  })

  test('abort signal stops the run', async () => {
    const ctrl = new AbortController(); ctrl.abort()
    const r = await go(scripted(['x']), { args: { signal: ctrl.signal } })
    expect(r.error).toMatch(/Stopped by you/)
  })
})

describe('context compaction', () => {
  const msgs = (n, size) => [{ role: 'system', content: 'sys' }, ...Array.from({ length: n }, (_, i) => i % 2 === 0
    ? { role: 'user', content: `<observation tool="read_file" ok="true">\n${'x'.repeat(size)}\n</observation>` }
    : { role: 'assistant', content: 'thinking '.repeat(5) })]
  test('under budget: untouched', async () => {
    const m = msgs(4, 50); const r = await ctxMgr.compact({ messages: m, ai: async () => 'S', budget: 10000 })
    expect(r.compacted).toBe(false); expect(r.messages).toBe(m)
  })
  test('old observations are shortened first, recent ones kept', async () => {
    const m = msgs(12, 3000); const r = await ctxMgr.compact({ messages: m, ai: async () => { throw new Error('should not be called') }, budget: 3000, keepRecent: 4 })
    expect(r.compacted).toBe(true)
    expect(r.messages[1].content).toMatch(/older result shortened/)
    expect(r.messages.at(-2).content.length).toBeGreaterThan(2900)
  })
  test('still too big: earlier steps are summarised by the AI and roles keep alternating', async () => {
    const m = msgs(30, 3000); let asked = false
    const r = await ctxMgr.compact({ messages: m, ai: async () => { asked = true; return 'GOAL — x\nDONE — y' }, budget: 2500, keepRecent: 4 })
    expect(asked).toBe(true)
    expect(r.messages[1].content).toMatch(/<session_summary>[\s\S]*GOAL/)
    for (let i = 2; i < r.messages.length; i++) expect(r.messages[i].role).not.toBe(r.messages[i - 1].role)
  })
  test('summary failure falls back to a plain note', async () => {
    const r = await ctxMgr.compact({ messages: msgs(30, 3000), ai: async () => { throw new Error('down') }, budget: 2500, keepRecent: 4 })
    expect(r.messages[1].content).toMatch(/session_summary/)
  })
})
