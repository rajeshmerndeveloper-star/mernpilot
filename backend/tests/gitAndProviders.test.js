// Git command bar / one-click GitHub repo + provider resilience (retry, reasoning budget, readable errors).
// No real network: GitHub API is mocked with fetch, push is spied on, OpenAI SDK is mocked.
const fs = require('fs')
const os = require('os')
const path = require('path')

const mockHandler = { fn: null }
jest.mock('openai', () => class FakeOpenAI {
  constructor(opts) { this.opts = opts; this.chat = { completions: { create: (body, req) => mockHandler.fn(body, req, opts) } } }
})

const git = require('../services/git')
const ig = require('isomorphic-git')

const KEYS = ['NVIDIA_API_KEY', 'OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'AI_PROVIDER_ORDER', 'NVIDIA_MODELS', 'OFFICE_MODE', 'ANTHROPIC_API_KEY']
const savedEnv = {}
beforeEach(() => { KEYS.forEach(k => { savedEnv[k] = process.env[k]; delete process.env[k] }); mockHandler.fn = null })
afterEach(() => { KEYS.forEach(k => { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k] }) })

const loadProviders = (env = {}) => {
  Object.assign(process.env, env)
  let m
  jest.isolateModules(() => { m = require('../services/providers') })
  return m
}

// ── Providers ────────────────────────────────────────────────────────────────
describe('provider resilience', () => {
  test('reasoning models get a real token budget and <thought> blocks are stripped', async () => {
    const calls = []
    mockHandler.fn = async (body) => {
      calls.push(body)
      if (calls.length === 1) throw Object.assign(new Error('Connection error.'), { name: 'APIConnectionError' })
      return { choices: [{ message: { content: '<thought>the user said hi…</thought>\nOK' } }] }
    }
    const p = loadProviders({ NVIDIA_API_KEY: 'nvapi-aaaaaaaaaaaaaaaaaaaa', AI_PROVIDER_ORDER: 'nvidia', NVIDIA_MODELS: 'nvidia/nemotron-3.5-super-vl-120b-a12b' })
    const r = await p.complete({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 20 })
    expect(r.text).toBe('OK')
    expect(r.provider).toBe('nvidia')
    expect(calls).toHaveLength(2)              // connection error retried on the same provider
    expect(calls[0].max_tokens).toBe(512)      // reasoning budget instead of 20
  })

  test('network errors are retried, never blacklisting the model, and the final error explains what to check', async () => {
    let attempts = 0
    mockHandler.fn = async () => { attempts++; throw Object.assign(new Error('Connection error.'), { name: 'APIConnectionError' }) }
    const p = loadProviders({ NVIDIA_API_KEY: 'nvapi-aaaaaaaaaaaaaaaaaaaa', AI_PROVIDER_ORDER: 'nvidia', NVIDIA_MODELS: 'nvidia/nemotron-3.5-super-vl-120b-a12b' })
    await expect(p.complete({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 100 })).rejects.toThrow(/nvidia: network error.*could not reach any provider/i)
    expect(attempts).toBe(3)                   // first try + 2 retries
    expect(p.getStatus().details.nvidia.lastError).toBe('network error')
  }, 15000)

  test('a missing model (404) fails fast without retrying', async () => {
    let attempts = 0
    mockHandler.fn = async () => { attempts++; throw Object.assign(new Error('not found'), { status: 404 }) }
    const p = loadProviders({ NVIDIA_API_KEY: 'nvapi-aaaaaaaaaaaaaaaaaaaa', AI_PROVIDER_ORDER: 'nvidia', NVIDIA_MODELS: 'nvidia/gone-model' })
    await expect(p.complete({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toThrow(/nvidia: model not found \(404\)/)
    expect(attempts).toBe(1)
  })

  test('helpers: cleanText, budgetFor, reasonOf', () => {
    const p = loadProviders({ NVIDIA_API_KEY: 'nvapi-aaaaaaaaaaaaaaaaaaaa' })
    expect(p.cleanText('<think>abc</think>Hello')).toBe('Hello')
    expect(p.cleanText('<thought>abc</thought>\n\nHello')).toBe('Hello')
    expect(p.cleanText('<thought>cut off mid-thought')).toBe('')
    expect(p.budgetFor('nvidia/nemotron-3.5-super-vl-120b-a12b', 60)).toBe(512)
    expect(p.budgetFor('meta/llama-3.3-70b-instruct', 60)).toBe(60)
    expect(p.budgetFor('qwen/qwen3.8-27b', 2048)).toBe(2048)
    expect(p.reasonOf({ status: 429 })).toBe('rate-limited (429)')
    expect(p.reasonOf({ status: 503 })).toBe('server error (503)')
    expect(p.reasonOf({ name: 'APIUserAbortError' })).toBe('timeout')
    expect(p.reasonOf({ cause: { cause: { code: 'ENOTFOUND' } } })).toBe('DNS failed')
  })
})

// ── Plain-language command parsing ───────────────────────────────────────────
describe('git plain-language parser', () => {
  test.each([
    ['push pannu', { intent: 'push' }],
    ['github ku anupu', { intent: 'push' }],
    ['pull pannu', { intent: 'pull' }],
    ['sync pannu', { intent: 'sync' }],
    ['pull pannitu push pannu', { intent: 'sync' }],
    ['commit pannu', { intent: 'commit', message: '' }],
    ['commit pannu fix login bug', { intent: 'commit', message: 'fix login bug' }],
    ['commit pannu first commit', { intent: 'commit', message: 'first commit' }],
    ['commit with message "fix: cart total"', { intent: 'commit', message: 'fix: cart total' }],
    ['commit pannitu push pannu', { intent: 'commit_push' }],
    ['save changes and push', { intent: 'commit_push' }],
    ['merge main', { intent: 'merge', branch: 'main', into: '' }],
    ['merge feature-x into main', { intent: 'merge', branch: 'feature-x', into: 'main' }],
    ['feature/login merge pannu', { intent: 'merge', branch: 'feature/login' }],
    ['main branch merge pannu', { intent: 'merge', branch: 'main' }],
    ['new branch login create pannu', { intent: 'branch_create', name: 'login' }],
    ['create login-fix branch', { intent: 'branch_create', name: 'login-fix' }],
    ['branch feature/pay pannu', { intent: 'branch_create', name: 'feature/pay' }],
    ['new branch create pannu', { intent: 'branch_create', name: '' }],
    ['switch main', { intent: 'branch_switch', name: 'main' }],
    ['checkout develop', { intent: 'branch_switch', name: 'develop' }],
    ['login branch ku switch pannu', { intent: 'branch_switch', name: 'login' }],
    ['delete branch old-fix', { intent: 'branch_delete', name: 'old-fix' }],
    ['status', { intent: 'status' }],
    ['enna changes irukku', { intent: 'status' }],
    ['history', { intent: 'history' }],
    ['git init', { intent: 'init' }],
    ['start git', { intent: 'init' }],
    ['create github repo my-app', { intent: 'create_repo', name: 'my-app' }],
    ['github la repo create pannu my-app', { intent: 'create_repo', name: 'my-app' }],
    ['github repo ku push pannu', { intent: 'push' }],
    ['push to github repo', { intent: 'push' }],
    ['remote add origin https://github.com/u/r.git', { intent: 'remote', url: 'https://github.com/u/r.git' }],
    ['help', { intent: 'help' }],
    ['blah blah', { intent: 'unknown' }],
  ])('parses "%s"', (text, expected) => {
    expect(git.parseCommand(text)).toEqual(expect.objectContaining(expected))
  })
})

// ── Real local repositories ──────────────────────────────────────────────────
describe('git service on a real local repo', () => {
  const author = { name: 'Tester', email: 'tester@example.com' }
  let dir
  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-git-test-'))
    fs.writeFileSync(path.join(dir, 'index.js'), 'console.log("hi")\n')
    fs.writeFileSync(path.join(dir, '.env'), 'SECRET=123\n')
    fs.mkdirSync(path.join(dir, 'node_modules', 'pkg'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'node_modules', 'pkg', 'a.js'), 'x')
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'export const a = 1\n')
    await git.init(dir)
  })
  afterEach(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 }) } catch { /* windows lock */ } })

  const cmd = (text, extra = {}) => git.runCommand(dir, text, { author, ...extra }).catch(e => ({ error: e.message, steps: e.steps }))

  test('init adds a .gitignore and status hides .env + node_modules', async () => {
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf-8')).toContain('node_modules/')
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf-8')).toContain('.env')
    const files = (await git.status(dir)).map(f => f.filepath).sort()
    expect(files).toEqual(['.gitignore', 'index.js', 'src/app.js'])
    expect(await git.log(dir)).toEqual([])
  })

  test('"commit pannu <msg>" stages and commits everything tracked-visible', async () => {
    const r = await cmd('commit pannu first commit')
    expect(r.ok).toBe(true)
    const log = await git.log(dir)
    expect(log).toHaveLength(1)
    expect(log[0].message).toBe('first commit')
    expect(await git.status(dir)).toEqual([])
  })

  test('branch create, commit, switch, fast-forward merge and delete via plain language', async () => {
    await cmd('commit pannu init')
    const created = await cmd('new branch feature-x create pannu')
    expect(created.branch).toBe('feature-x')
    fs.writeFileSync(path.join(dir, 'src', 'feature.js'), 'export const f = 2\n')
    expect((await cmd('commit pannu add feature')).ok).toBe(true)
    const sw = await cmd('checkout main')
    expect(sw.branch).toBe('main')
    const merged = await cmd('merge feature-x')
    expect(merged.ok).toBe(true)
    expect(fs.existsSync(path.join(dir, 'src', 'feature.js'))).toBe(true)
    expect((await git.status(dir)).length).toBe(0)
    expect((await cmd('delete branch feature-x')).ok).toBe(true)
    expect((await cmd('delete branch main')).error).toMatch(/current branch/i)
  })

  test('merge conflict aborts safely and leaves the working tree intact', async () => {
    await cmd('commit pannu init')
    await cmd('new branch conflict-a create pannu')
    fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'export const a = "A"\n')
    await cmd('commit pannu a change')
    await cmd('checkout main')
    fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'export const a = "MAIN"\n')
    await cmd('commit pannu main change')
    const r = await cmd('merge conflict-a')
    expect(r.ok).toBeUndefined()
    expect(r.error).toMatch(/conflict/i)
    expect(fs.readFileSync(path.join(dir, 'src', 'app.js'), 'utf-8')).toContain('MAIN')
  })

  test('merge is blocked while there are uncommitted changes', async () => {
    await cmd('commit pannu init')
    await cmd('new branch wip create pannu')
    fs.writeFileSync(path.join(dir, 'src', 'wip.js'), '1')
    await cmd('commit pannu wip')
    await cmd('switch main')
    fs.writeFileSync(path.join(dir, 'src', 'dirty.js'), 'wip')
    const r = await cmd('merge wip')
    expect(r.error).toMatch(/uncommitted/i)
    fs.unlinkSync(path.join(dir, 'src', 'dirty.js'))
  })

  test('push/pull without a token or remote fails with a helpful message', async () => {
    await cmd('commit pannu init')
    expect((await cmd('push pannu')).error).toMatch(/token/i)
    expect((await cmd('push pannu', { username: 'u', token: 'tok' })).error).toMatch(/remote/i)
  })

  test('remote URLs are validated and origin can be added', async () => {
    await expect(git.addRemote(dir, { url: 'file:///etc/passwd' })).rejects.toThrow(/https/i)
    const r = await git.addRemote(dir, { url: 'https://github.com/me/demo.git' })
    expect(r).toEqual({ remote: 'origin', url: 'https://github.com/me/demo.git' })
    expect((await git.listRemotes(dir))[0].url).toBe('https://github.com/me/demo.git')
  })

  test('diff shows changed lines and commitAll records deletions', async () => {
    await cmd('commit pannu init')
    fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'export const a = "CHANGED"\n')
    const d = await git.diffFile(dir, 'src/app.js')
    expect(d.diff.some(x => x.added)).toBe(true)
    expect(d.diff.some(x => x.removed)).toBe(true)
    fs.unlinkSync(path.join(dir, 'src', 'app.js'))
    const res = await git.commitAll(dir, 'remove app', author)
    expect(res.oid).toBeTruthy()
    expect((await git.status(dir)).length).toBe(0)
  })
})

// ── One-click GitHub repo ────────────────────────────────────────────────────
describe('publishToGitHub (mocked GitHub API)', () => {
  const author = { name: 'Tester', email: 'tester@example.com' }
  let dir, origFetch, pushSpy
  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-git-pub-'))
    fs.writeFileSync(path.join(dir, 'index.js'), '1\n')
    fs.writeFileSync(path.join(dir, '.env'), 'SECRET=1\n')
    origFetch = global.fetch
    pushSpy = jest.spyOn(ig, 'push').mockResolvedValue({ ok: true })
  })
  afterEach(() => {
    global.fetch = origFetch
    pushSpy.mockRestore()
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 }) } catch { /* windows lock */ }
  })

  const mockGithub = (overrides = {}) => {
    const calls = []
    global.fetch = async (url, opts = {}) => {
      calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null, auth: opts.headers?.Authorization })
      if (String(url).endsWith('/user')) return { ok: true, status: 200, json: async () => ({ login: 'octo' }) }
      if (String(url).endsWith('/user/repos')) {
        const b = JSON.parse(opts.body)
        const h = overrides.repo?.(b)
        if (h) return { ok: false, status: h.status, json: async () => h.body }
        return { ok: true, status: 201, json: async () => ({ name: b.name, full_name: `octo/${b.name}`, html_url: `https://github.com/octo/${b.name}`, clone_url: `https://github.com/octo/${b.name}.git`, private: b.private, owner: { login: 'octo' } }) }
      }
      return { ok: false, status: 404, json: async () => ({}) }
    }
    return calls
  }

  test('one click: verify → init + commit → create repo → origin → push (token never stored in .git/config)', async () => {
    const calls = mockGithub()
    const res = await git.publishToGitHub(dir, { token: 'ghp_test_token', name: 'My App', isPrivate: true, author })
    expect(res.ok).toBe(true)
    expect(res.repo.fullName).toBe('octo/my-app')
    expect(res.steps.map(s => s.action)).toEqual(expect.arrayContaining(['verify', 'init', 'commit', 'repo', 'remote', 'push']))
    expect(pushSpy).toHaveBeenCalledTimes(1)
    const pushOpts = pushSpy.mock.calls[0][0]
    expect(pushOpts.ref).toBe('main')
    expect(pushOpts.onAuth()).toEqual({ username: 'octo', password: 'ghp_test_token' })
    const apiRepo = calls.find(c => c.url.endsWith('/user/repos'))
    expect(apiRepo.auth).toBe('Bearer ghp_test_token')
    expect(apiRepo.body).toEqual(expect.objectContaining({ name: 'my-app', private: true, auto_init: false }))
    expect((await git.listRemotes(dir))[0].url).toBe('https://github.com/octo/my-app.git')
    expect(fs.readFileSync(path.join(dir, '.git', 'config'), 'utf-8')).not.toContain('ghp_test_token')
    // .env is ignored, .gitignore is committed
    const tracked = await git.log(dir)
    expect(tracked.length).toBeGreaterThanOrEqual(1)
    expect((await git.status(dir)).length).toBe(0)
  })

  test('friendly error when the repository name already exists (422)', async () => {
    mockGithub({ repo: () => ({ status: 422, body: { message: 'Repository creation failed.', errors: [{ message: 'name already exists on this account' }] } }) })
    await expect(git.publishToGitHub(dir, { token: 't', name: 'taken', author })).rejects.toThrow(/already exists/i)
    expect(pushSpy).not.toHaveBeenCalled()
  })

  test('invalid token (401) stops before creating anything locally or on GitHub', async () => {
    global.fetch = async (url) => String(url).endsWith('/user')
      ? { ok: false, status: 401, json: async () => ({ message: 'Bad credentials' }) }
      : { ok: false, status: 404, json: async () => ({}) }
    await expect(git.publishToGitHub(dir, { token: 'bad', name: 'x', author })).rejects.toThrow(/rejected the token/i)
    expect(git.isRepo(dir)).toBe(false)
    expect(pushSpy).not.toHaveBeenCalled()
  })

  test('network failure talking to api.github.com is reported clearly', async () => {
    global.fetch = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }) }
    await expect(git.publishToGitHub(dir, { token: 't', name: 'x', author })).rejects.toThrow(/api\.github\.com.*DNS failed/i)
  })
})
