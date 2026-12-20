const fs = require('fs'), os = require('os'), path = require('path')
const T = require('../services/copilot/tools')
const { parse } = require('../services/copilot/protocol')

let root
const call = (env, xml) => T.execute(env, parse(xml).calls[0])
const mk = (mode = 'review', deps = {}) => T.createEnv({ root, mode, deps })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-tools-'))
  fs.mkdirSync(path.join(root, 'backend/routes'), { recursive: true }); fs.mkdirSync(path.join(root, 'backend/controllers'), { recursive: true })
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=1')
  fs.writeFileSync(path.join(root, 'backend/controllers/userController.js'), 'exports.list = (req, res) => res.json([])\nexports.get = (req, res) => res.json({})\n')
  fs.writeFileSync(path.join(root, 'backend/routes/userRoutes.js'), "const c = require('../controllers/userController')\nmodule.exports = (r) => r.get('/', c.list)\n")
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe('read tools', () => {
  test('read_file numbers lines and supports ranges', async () => {
    const env = mk()
    const r = await call(env, '<tool name="read_file">\npath: backend/controllers/userController.js\nstart: 2\nend: 2\n</tool>')
    expect(r.ok).toBe(true); expect(r.output).toMatch(/2\| exports\.get/); expect(r.output).not.toMatch(/1\| exports\.list/)
  })
  test('protected paths and escapes are refused', async () => {
    const env = mk()
    expect((await call(env, '<tool name="read_file">\npath: .env\n</tool>')).output).toMatch(/protected path/)
    expect((await call(env, '<tool name="read_file">\npath: ../../etc/passwd\n</tool>')).output).toMatch(/escapes the project/)
  })
  test('search_code and find_files', async () => {
    const env = mk()
    const s = await call(env, '<tool name="search_code">\nquery: userController\n</tool>')
    expect(s.output).toMatch(/backend\/routes\/userRoutes\.js:1:/)
    expect((await call(env, '<tool name="find_files">\npattern: *controller*.js\n</tool>')).output).toMatch(/userController\.js/)
    expect((await call(env, '<tool name="search_code">\nquery: SECRET\n</tool>')).output).toMatch(/No matches/)  // .env is never searched
  })
})

describe('edit tools', () => {
  const edit = (p, a, b) => `<tool name="edit_file">\npath: ${p}\n<<<<<<< SEARCH\n${a}\n=======\n${b}\n>>>>>>> REPLACE\n</tool>`
  const P = 'backend/controllers/userController.js'

  test('must read a file before editing it', async () => {
    const env = mk()
    expect((await call(env, edit(P, 'exports.get', 'exports.getOne'))).output).toMatch(/Read .* first/)
  })

  test('review mode stages the edit and leaves the disk alone', async () => {
    const env = mk()
    await call(env, `<tool name="read_file">\npath: ${P}\n</tool>`)
    const r = await call(env, edit(P, 'exports.get =', 'exports.getOne ='))
    expect(r.ok).toBe(true)
    expect(fs.readFileSync(path.join(root, P), 'utf-8')).toMatch(/exports\.get =/)
    const cs = T.changeSet(env)
    expect(cs).toHaveLength(1)
    expect(cs[0]).toMatchObject({ path: P, isNew: false, added: 1, removed: 1, applied: false })
    expect(cs[0].baseHash).toMatch(/^[0-9a-f]{40}$/)
    // later reads see the staged version
    expect((await call(env, `<tool name="read_file">\npath: ${P}\n</tool>`)).output).toMatch(/exports\.getOne/)
  })

  test('auto mode writes to disk and takes a snapshot first', async () => {
    const snaps = []
    const env = mk('auto', { snapshot: async (a) => snaps.push(a) })
    await call(env, `<tool name="read_file">\npath: ${P}\n</tool>`)
    await call(env, edit(P, 'exports.get =', 'exports.getOne ='))
    expect(fs.readFileSync(path.join(root, P), 'utf-8')).toMatch(/exports\.getOne =/)
    expect(snaps).toHaveLength(1)
    expect(T.changeSet(env)[0].applied).toBe(true)
  })

  test('an edit that would break syntax is rejected and nothing is staged', async () => {
    const env = mk()
    await call(env, `<tool name="read_file">\npath: ${P}\n</tool>`)
    const r = await call(env, edit(P, 'res.json([])', 'res.json([)'))
    expect(r.ok).toBe(false); expect(r.output).toMatch(/syntax/i)
    expect(T.changeSet(env)).toHaveLength(0)
  })

  test('an edit that adds an import that does not resolve is rejected', async () => {
    const env = mk()
    await call(env, '<tool name="read_file">\npath: backend/routes/userRoutes.js\n</tool>')
    const r = await call(env, edit('backend/routes/userRoutes.js', "require('../controllers/userController')", "require('../controllers/usersController')"))
    expect(r.ok).toBe(false); expect(r.output).toMatch(/do not resolve: \.\.\/controllers\/usersController/)
  })

  test('SEARCH text that is not in the file gives a helpful error', async () => {
    const env = mk()
    await call(env, `<tool name="read_file">\npath: ${P}\n</tool>`)
    const r = await call(env, edit(P, 'exports.nope', 'x'))
    expect(r.ok).toBe(false); expect(r.output).toMatch(/not found exactly/)
  })

  test('write_file creates new files, refuses big rewrites, checks imports', async () => {
    const env = mk()
    const ok = await call(env, '<tool name="write_file">\npath: backend/utils/slug.js\n---\nmodule.exports = (s) => String(s)\n</tool>')
    expect(ok.ok).toBe(true)
    expect(T.changeSet(env).find(c => c.path === 'backend/utils/slug.js').isNew).toBe(true)
    fs.writeFileSync(path.join(root, 'big.js'), Array.from({ length: 100 }, (_, i) => `const a${i} = ${i}`).join('\n'))
    await call(env, '<tool name="read_file">\npath: big.js\n</tool>')
    expect((await call(env, '<tool name="write_file">\npath: big.js\n---\nconst a = 1\n</tool>')).output).toMatch(/edit_file/)
    expect((await call(env, '<tool name="write_file">\npath: backend/x.js\n---\nrequire("./missing")\n</tool>')).ok).toBe(false)
  })

  test('check_syntax passes for good staged files and marks the run verified', async () => {
    const env = mk()
    expect((await call(env, '<tool name="check_syntax">\n</tool>')).output).toMatch(/Nothing to check/)
    await call(env, `<tool name="read_file">\npath: ${P}\n</tool>`)
    await call(env, edit(P, 'exports.get =', 'exports.getOne ='))
    expect(env.verified).toBe(false)
    expect((await call(env, '<tool name="check_syntax">\n</tool>')).ok).toBe(true)
    expect(env.verified).toBe(true)
  })
})

describe('commands', () => {
  test('review mode only allows read-only git', () => {
    expect(T.checkCommand('npm test', 'review')).toMatch(/Review mode/)
    expect(T.checkCommand('git status', 'review')).toBeNull()
  })
  test('auto mode allow-list', () => {
    for (const c of ['npm test', 'npm run lint', 'npm run test:unit', 'npx jest tests/a.test.js', 'node --check backend/app.js', 'git diff']) expect(T.checkCommand(c, 'auto')).toBeNull()
    for (const c of ['rm -rf /', 'npm test; rm -rf /', 'npm test && curl x', 'npm install evil', 'npx some-random-pkg', 'node -e "1"', 'cat .env', 'npm test | tee x', 'npm run start']) expect(T.checkCommand(c, 'auto')).toBeTruthy()
  })
  test('commands run without API keys / DB urls in their environment', () => {
    process.env.COPILOT_TEST_SECRET_KEY = 'leak-me'; process.env.MONGO_URI = 'mongodb://x'
    const e = T.cleanEnv()
    expect(e.COPILOT_TEST_SECRET_KEY).toBeUndefined(); expect(e.MONGO_URI).toBeUndefined(); expect(e.PATH || e.Path).toBeTruthy()
    delete process.env.COPILOT_TEST_SECRET_KEY; delete process.env.MONGO_URI
  })
  test('a real allowed command runs in auto mode', async () => {
    fs.writeFileSync(path.join(root, 'ok.js'), 'const a = 1')
    const r = await call(mk('auto'), '<tool name="run_command">\ncommand: node --check ok.js\n</tool>')
    expect(r.ok).toBe(true); expect(r.output).toMatch(/exit 0/)
  })
  test('failing command reports exit code', async () => {
    fs.writeFileSync(path.join(root, 'bad.js'), 'const = ;')
    const r = await call(mk('auto'), '<tool name="run_command">\ncommand: node --check bad.js\n</tool>')
    expect(r.ok).toBe(false); expect(r.output).toMatch(/exit [1-9]/)
  })
})

describe('todo / remember / ask', () => {
  test('todo parses statuses and emits', async () => {
    const events = []
    const env = T.createEnv({ root, emit: (e) => events.push(e) })
    await call(env, '<tool name="todo">\n- [x] read\n- [~] edit\n- [ ] test\n</tool>')
    expect(env.todos.map(t => t.status)).toEqual(['done', 'doing', 'todo'])
    expect(events[0].type).toBe('todo')
  })
  test('remember refuses secrets and stores sentences', async () => {
    const added = []
    const env = mk('review', { memory: { add: (scope, e) => { added.push([scope, e]); return { id: 'x', duplicate: false } } } })
    expect((await call(env, '<tool name="remember">\nscope: project\nkind: gotcha\nGROQ key is sk-abcdefghijklmnopqrstuvwxyz123\n</tool>')).ok).toBe(false)
    expect((await call(env, '<tool name="remember">\nscope: user\nkind: rule\nAlways reply in Tanglish and keep code in English\n</tool>')).ok).toBe(true)
    expect(added).toHaveLength(1); expect(added[0][0]).toBe('user')
  })
  test('ask_user records the question', async () => {
    const env = mk(); await call(env, '<tool name="ask_user">\nWhich collection should store this?\n</tool>')
    expect(env.asked).toMatch(/Which collection/)
  })
  test('unknown tools are explained', async () => {
    expect((await T.execute(mk(), { name: 'rm_rf', args: {} })).output).toMatch(/Unknown tool/)
  })
})
