const fs = require('fs'), os = require('os'), path = require('path')
const skills = require('../services/copilot/skills')
const memory = require('../services/copilot/memory')

let root, home
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-sk-')); home = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-home-')); process.env.MERNPILOT_HOME = home })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true }); delete process.env.MERNPILOT_HOME })

describe('skills', () => {
  test('built-in skills are discovered with name + description', () => {
    const l = skills.list(root)
    expect(l.length).toBeGreaterThanOrEqual(9)
    for (const s of l) { expect(s.description.length).toBeGreaterThan(15); expect(s.source).toBe('builtin') }
  })
  test('match picks the clear winner only', () => {
    const l = skills.list(root)
    expect(skills.match(l, 'fix this crash error in my controller')[0].name).toBe('debug-error')
    expect(skills.match(l, 'add a CRUD resource for invoices')[0].name).toBe('add-crud-resource')
    expect(skills.match(l, 'hello there')).toEqual([])
  })
  test('project skills are created, override built-ins, load and delete', () => {
    expect(() => skills.create(root, { name: 'Bad Name', description: 'x'.repeat(20), body: 'y'.repeat(40) })).toThrow(/Skill name/)
    expect(() => skills.create(root, { name: 'ok-name', description: 'short', body: 'y'.repeat(40) })).toThrow(/Description/)
    skills.create(root, { name: 'add-pagination', description: 'Add page/limit pagination to a list endpoint', triggers: 'pagination, page, limit', body: '1. Read the controller\n2. Add page and limit\n3. Return total' })
    skills.create(root, { name: 'debug-error', description: 'Our own debugging steps for this team', body: '1. Check the logs first\n2. Then the code' })
    const l = skills.list(root)
    expect(l.find(s => s.name === 'add-pagination').source).toBe('project')
    expect(l.find(s => s.name === 'debug-error').source).toBe('project')
    expect(skills.load(root, 'debug-error').body).toMatch(/Check the logs/)
    expect(skills.match(l, 'add pagination to the products list')[0].name).toBe('add-pagination')
    expect(skills.remove(root, 'add-pagination')).toBe(true)
    expect(skills.remove(root, 'code-review')).toBe(false)        // built-ins cannot be deleted
    expect(skills.load(root, '../../etc/passwd')).toBeNull()
  })
  test('broken SKILL.md files are ignored', () => {
    fs.mkdirSync(path.join(root, '.mernpilot/skills/broken'), { recursive: true })
    fs.writeFileSync(path.join(root, '.mernpilot/skills/broken/SKILL.md'), 'no frontmatter here')
    expect(skills.list(root).some(s => s.name === 'broken')).toBe(false)
  })
})

describe('memory', () => {
  const ctx = () => ({ projectRoot: root, userId: 'u1' })
  test('user memory is separate from project memory and reaches the prompt', () => {
    memory.add('user', ctx(), { kind: 'rule', text: 'Reply in Tanglish, keep code in English' })
    memory.add('project', ctx(), { kind: 'decision', text: 'Use zod for validation in this project' })
    expect(memory.list('user', ctx()).map(e => e.text)).toEqual(['Reply in Tanglish, keep code in English'])
    expect(memory.list('project', ctx())).toHaveLength(1)
    const block = memory.promptBlock(ctx(), 'add validation')
    expect(block).toMatch(/USER PREFERENCES[\s\S]*Tanglish/); expect(block).toMatch(/zod/)
    expect(memory.list('user', { projectRoot: root, userId: 'other' })).toHaveLength(0)
  })
  test('entries can be removed', () => {
    const { id } = memory.add('project', ctx(), { kind: 'gotcha', text: 'Port 5000 is used by MERNPilot itself' })
    expect(memory.remove('project', ctx(), id)).toBe(true); expect(memory.list('project', ctx())).toHaveLength(0)
  })
  test('sessions round-trip and list newest first; bad ids are rejected', () => {
    const s = memory.loadSession('p1', null); s.title = 'first'; s.messages.push({ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' })
    memory.saveSession('p1', s)
    expect(memory.loadSession('p1', s.id).messages).toHaveLength(2)
    expect(memory.listSessions('p1')[0]).toMatchObject({ id: s.id, title: 'first', turns: 1 })
    expect(() => memory.loadSession('p1', '../x').messages).not.toThrow()      // falls back to a fresh session
    expect(memory.removeSession('p1', s.id)).toBe(true)
  })
  test('old messages fold into the summary instead of growing forever', () => {
    const s = memory.loadSession('p2', null)
    for (let i = 0; i < 30; i++) s.messages.push({ role: 'user', content: `ask ${i}` }, { role: 'assistant', content: `answer ${i}` })
    const saved = memory.saveSession('p2', s)
    expect(saved.messages.length).toBe(40); expect(saved.summary).toMatch(/earlier: ask 0/)
  })
  test('reflection keeps only durable, non-secret lines (max 2)', () => {
    const out = memory.parseReflection('- gotcha: The login route must run after express.json() or req.body is empty\n- decision: Use zod for request validation everywhere\n- rule: Never hard-code sk-abcdefghijklmnopqrstuvwxyz123 keys\n- gotcha: I changed userController today\nNONE')
    expect(out).toHaveLength(2); expect(out[0].kind).toBe('gotcha')
    expect(memory.parseReflection('NONE')).toEqual([])
  })
  test('reflect() saves new lessons once (duplicates ignored)', async () => {
    const ai = async () => '- gotcha: Mongo ids from req.params must be checked with isValidObjectId'
    const a = await memory.reflect({ ai, ctx: ctx(), task: 't', answer: 'a', changed: ['x.js'] })
    const b = await memory.reflect({ ai, ctx: ctx(), task: 't', answer: 'a', changed: ['x.js'] })
    expect(a).toHaveLength(1); expect(b).toHaveLength(0)
  })
})
