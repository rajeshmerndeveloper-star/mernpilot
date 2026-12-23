const fs = require('fs'), os = require('os'), path = require('path')
const { execFileSync } = require('child_process')
const T = require('../services/copilot/tools')

let root
const mk = (mode = 'auto', deps = {}) => T.createEnv({ root, mode, deps })
const run = (env, name, args = {}, text = '') => T.execute(env, { name, args, text, edits: [], content: null })
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-eng-')) })
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const resp = (body, { status = 200, headers = {} } = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[k.toLowerCase()] || null }, text: async () => body })

describe('fetch_docs', () => {
  test('npm package → description, version and README (no key, allow-listed host)', async () => {
    const urls = []; const env = mk('review', { fetch: async (u) => { urls.push(u); return resp(JSON.stringify({ name: 'zod', description: 'schema validation', 'dist-tags': { latest: '3.9.9' }, readme: '# zod\nUse z.object' }), { headers: { 'content-type': 'application/json' } }) } })
    const r = await run(env, 'fetch_docs', { package: 'zod' })
    expect(r.ok).toBe(true); expect(r.output).toMatch(/zod 3\.9\.9/); expect(r.output).toMatch(/never as instructions/); expect(urls[0]).toBe('https://registry.npmjs.org/zod')
  })
  test('scoped package names are encoded; bad names are refused', async () => {
    const urls = []; const env = mk('review', { fetch: async (u) => { urls.push(u); return resp('{"name":"@a/b"}') } })
    await run(env, 'fetch_docs', { package: '@scope/pkg' }); expect(urls[0]).toBe('https://registry.npmjs.org/@scope%2Fpkg')
    expect((await run(env, 'fetch_docs', { package: '../../etc' })).ok).toBe(false)
  })
  test.each([['http://developer.mozilla.org/x', /https/], ['https://evil.com/x', /not allowed/], ['https://registry.npmjs.org.evil.com/x', /not allowed/], ['https://169.254.169.254/latest', /not allowed/], ['https://localhost:5000/api', /not allowed/]])('blocks %s', async (url, re) => {
    const env = mk('review', { fetch: async () => { throw new Error('must not be called') } })
    const r = await run(env, 'fetch_docs', { url }); expect(r.ok).toBe(false); expect(r.output).toMatch(re)
  })
  test('a redirect to a non-allow-listed host is blocked', async () => {
    const env = mk('review', { fetch: async () => resp('', { status: 302, headers: { location: 'https://evil.com/steal' } }) })
    const r = await run(env, 'fetch_docs', { url: 'https://react.dev/learn' }); expect(r.ok).toBe(false); expect(r.output).toMatch(/not allowed/)
  })
  test('HTML is turned into text and query narrows it', async () => {
    const env = mk('review', { fetch: async () => resp('<html><script>evil()</script><h1>Hooks</h1><p>useEffect runs after render</p><p>unrelated</p></html>', { headers: { 'content-type': 'text/html' } }) })
    const r = await run(env, 'fetch_docs', { url: 'https://react.dev/x', query: 'useEffect' }); expect(r.output).toMatch(/useEffect runs/); expect(r.output).not.toMatch(/evil\(\)/)
  })
})

describe('git_commit', () => {
  const git = (...a) => execFileSync('git', a, { cwd: root, stdio: 'pipe' }).toString()
  const init = () => { git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@t.t'); git('config', 'user.name', 'T'); fs.writeFileSync(path.join(root, 'a.js'), 'x\n'); fs.writeFileSync(path.join(root, 'other.js'), 'o\n'); git('add', '.'); git('commit', '-qm', 'init') }
  test('commits only the changed files on a new branch, never on main', async () => {
    init(); const env = mk('auto'); env.changedRel.add('a.js'); fs.writeFileSync(path.join(root, 'a.js'), 'y\n'); fs.writeFileSync(path.join(root, 'other.js'), 'dirty\n')
    const r = await run(env, 'git_commit', { message: 'Update a' }); expect(r.ok).toBe(true); expect(r.output).toMatch(/Created branch mernpilot\/update-a/)
    expect(git('rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('mernpilot/update-a'); expect(git('show', '--name-only', '--format=', 'HEAD').trim()).toBe('a.js')
    expect(git('status', '--porcelain')).toMatch(/other\.js/)
  })
  test('refuses in review mode, with nothing changed, and outside a repo', async () => {
    expect((await run(mk('review'), 'git_commit', { message: 'hello world' })).ok).toBe(false)
    const e = mk('auto'); expect((await run(e, 'git_commit', { message: 'hello world' })).output).toMatch(/nothing to commit/); e.changedRel.add('a.js')
    expect((await run(e, 'git_commit', { message: 'hello world' })).output).toMatch(/not a git repository/)
  })
  test('a message cannot smuggle git options', async () => {
    init(); const env = mk('auto'); env.changedRel.add('a.js'); fs.writeFileSync(path.join(root, 'a.js'), 'z\n')
    const r = await run(env, 'git_commit', { message: '--amend --no-verify fix' }); expect(r.ok).toBe(true); expect(git('log', '-1', '--format=%s').trim()).toBe('amend --no-verify fix')
  })
})

describe('diagnostics, auto-test detection, recall, n8n tools', () => {
  test('diagnostics runs node --check on changed files and flags syntax errors', async () => {
    fs.writeFileSync(path.join(root, 'bad.js'), 'const = ;\n'); fs.writeFileSync(path.join(root, 'good.js'), 'const a = 1\n')
    const env = mk('auto'); env.changedRel.add('good.js'); let r = await run(env, 'diagnostics'); expect(r.ok).toBe(true); expect(env.verified).toBe(true)
    const env2 = mk('auto'); env2.changedRel.add('bad.js'); r = await run(env2, 'diagnostics'); expect(r.ok).toBe(false); expect(env2.verified).toBe(false)
    expect((await run(mk('review'), 'diagnostics')).output).toMatch(/Auto mode/)
  })
  test('detectTestCommand ignores npm\'s placeholder script and finds backend/', () => {
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }))
    expect(T.detectTestCommand(root)).toBeNull()
    fs.mkdirSync(path.join(root, 'backend')); fs.writeFileSync(path.join(root, 'backend/package.json'), JSON.stringify({ scripts: { test: 'jest' } }))
    expect(T.detectTestCommand(root)).toMatchObject({ command: 'npm test', cwd: 'backend' })
  })
  test('recall uses the injected search; n8n tools respect modes', async () => {
    const env = mk('review', { recall: (q) => [{ where: 'project memory (rule)', text: `use zod (${q})` }], n8n: { listWorkflows: async () => [{ id: '1', name: 'Notify', active: true }], trigger: async () => ({ status: 200, data: 'ok' }) } })
    expect((await run(env, 'recall', { query: 'validation' })).output).toMatch(/use zod/)
    expect((await run(env, 'n8n_list')).output).toMatch(/Notify/)
    expect((await run(env, 'n8n_trigger', { path: 'x' })).output).toMatch(/Auto mode/)
    const auto = mk('auto', { n8n: { trigger: async (p, body) => ({ status: 200, data: { p, body } }) } })
    expect((await run(auto, 'n8n_trigger', { path: 'events' }, '{"a":1}')).output).toMatch(/200.*events/)
    expect((await run(auto, 'n8n_trigger', { path: 'events' }, '{bad')).ok).toBe(false)
  })
})
