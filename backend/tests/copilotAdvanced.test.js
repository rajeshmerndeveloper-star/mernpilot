const fs = require('fs'), os = require('os'), path = require('path'), http = require('http')
const skills = require('../services/copilot/skills')
const memory = require('../services/copilot/memory')
const router = require('../services/copilot/skillRouter')
const online = require('../services/copilot/onlineSkills')
const mcp = require('../services/copilot/mcp')
const tools = require('../services/copilot/tools')
const protocol = require('../services/copilot/protocol')
const rag = require('../services/rag')
const evals = require('../evals/agent/run')

jest.setTimeout(60000)

// Deterministic stand-in for the MiniLM embedder (Jest's VM cannot load the ESM-only transformers package).
const fakeVec = (text) => {
  const v = new Array(384).fill(0)
  const t = String(text || '').toLowerCase()
  if (/debug/.test(t)) v[0] += 1
  if (/error|crash/.test(t)) v[0] += 0.5
  if (/readme|documentation/.test(t)) v[1] += 1
  if (/word|docx|document/.test(t)) v[3] += 1
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0))
  return n ? v.map(x => x / n) : v
}
const mockEmbeddings = () => {
  const batch = jest.spyOn(rag, 'embedBatch').mockImplementation(async (texts) => texts.map(fakeVec))
  const one = jest.spyOn(rag, 'embedText').mockImplementation(async (text) => fakeVec(text))
  return () => { batch.mockRestore(); one.mockRestore() }
}

const ENV_KEYS = ['MERNPILOT_HOME', 'COPILOT_ONLINE_SKILLS', 'COPILOT_SKILL_ROUTER', 'COPILOT_SKILL_SOURCES', 'COPILOT_MCP', 'MCP_ENABLED', 'COPILOT_ONLINE_SKILLS_TIMEOUT_MS']
let root, home, savedEnv

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]))
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-adv-'))
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-adv-home-'))
  process.env.MERNPILOT_HOME = home
  delete process.env.COPILOT_ONLINE_SKILLS
  delete process.env.COPILOT_SKILL_ROUTER
  delete process.env.COPILOT_SKILL_SOURCES
  delete process.env.COPILOT_MCP
  delete process.env.MCP_ENABLED
  online._reset()
})
const removeDir = async (dir) => {
  for (let i = 0; i < 50; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return } catch (e) {
      // On Windows a just-killed stdio server can keep its working directory locked for a moment.
      if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(e.code) || i === 49) throw e
      await new Promise(r => setTimeout(r, 100))
    }
  }
}

afterEach(async () => {
  try { mcp.closeAll(root) } catch { /* ignore */ }
  for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k] }
  await removeDir(root)
  await removeDir(home)
})

// ── skills: frontmatter, prompt block, online cache dir ─────────
describe('skills upgrade', () => {
  test('frontmatter parser handles folded (>), literal (|) and quoted values', () => {
    const md = '---\nname: "demo-skill"\ndescription: >\n  First line of the description\n  second line continues here.\nallowed-tools: |\n  Bash\n  Read\ntriggers: word, document\n---\n\n# Body\nDo the thing.\n'
    const p = skills.parse(md)
    expect(p.meta.name).toBe('demo-skill')
    expect(p.meta.description).toBe('First line of the description second line continues here.')
    expect(p.meta['allowed-tools']).toBe('Bash\nRead')
    expect(p.meta.triggers).toBe('word, document')
    expect(p.body).toMatch(/# Body\nDo the thing\./)
    expect(skills.parse('no frontmatter')).toBeNull()
  })

  test('promptBlock describes only the selected skills and lists the rest by name only', () => {
    const all = skills.list(root)
    expect(all.length).toBeGreaterThan(9)
    const selected = [all.find(s => s.name === 'debug-error')]
    const block = skills.promptBlock(selected, all)
    expect(block).toMatch(/- debug-error: /)
    for (const s of all) if (s.name !== 'debug-error') {
      expect(block).not.toContain(`- ${s.name}: `)
      expect(block).toContain(s.name)
    }
    expect(skills.promptBlock([], all)).toMatch(/No skill strongly matches/)
    expect(skills.promptBlock([], [])).toBe('')
  })

  test('online cache dir: online skills load, built-ins override online, project overrides built-ins', () => {
    const write = (dir, name, desc, body) => {
      fs.mkdirSync(path.join(dir, name), { recursive: true })
      fs.writeFileSync(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${desc}\n---\n\n${body}\n`)
    }
    const oDir = skills.onlineDir()
    expect(oDir.startsWith(home)).toBe(true)
    write(oDir, 'deep-research', 'Research a topic across many sources thoroughly', 'Step 1: plan the queries\nStep 2: read the sources')
    write(oDir, 'debug-error', 'Online copy that must never shadow the built-in skill', 'online body')
    let l = skills.list(root)
    expect(l.find(s => s.name === 'deep-research').source).toBe('online')
    expect(l.find(s => s.name === 'debug-error').source).toBe('builtin')
    expect(skills.load(root, 'deep-research').body).toMatch(/plan the queries/)
    expect(skills.load(root, 'deep-research').files).toEqual([])
    skills.create(root, { name: 'deep-research', description: 'Team version of the research skill for this repo', body: 'Team steps that override the online copy completely.' })
    l = skills.list(root)
    expect(l.find(s => s.name === 'deep-research').source).toBe('project')
    expect(skills.load(root, 'deep-research').body).toMatch(/Team steps/)
  })
})

// ── skill router ────────────────────────────────────────────────
describe('embedding skill router', () => {
  test('lexical-only ranking works without the embedding model', async () => {
    const all = skills.list(root)
    const r = await router.rank(all, 'write a README for this project', { lexicalOnly: true, k: 3 })
    expect(r[0].name).toBe('write-readme')
    expect(r.length).toBeLessThanOrEqual(3)
    expect(r.every(x => x.cos == null)).toBe(true)
    expect(await router.rank(all, '', { lexicalOnly: true })).toEqual([])
  })

  test('routes a bug report to the debug skill, caches vectors on disk and keeps the prompt small', async () => {
    const restore = mockEmbeddings()
    try {
      const all = skills.list(root)
      const r = await router.route(all, 'fix a crash error when the user profile is null')
      expect(r).toBeTruthy()
      expect(r.relevant[0].name).toBe('debug-error')
      expect(r.relevant[0].cos).toBeGreaterThan(0.5)
      expect(r.relevant.length).toBeGreaterThanOrEqual(2)
      expect(r.relevant.length).toBeLessThanOrEqual(4)
      expect(r.relevant.length).toBeLessThan(all.length)
      expect(r.all.length).toBe(all.length)
      const cache = JSON.parse(fs.readFileSync(path.join(home, 'cache', 'skill-vectors.json'), 'utf-8'))
      expect(Object.keys(cache.vectors).length).toBeGreaterThanOrEqual(all.length)
      // second request reuses the cached skill vectors: only the query is embedded again
      const batches = rag.embedBatch.mock.calls.length
      await router.route(all, 'fix a crash error in the user controller')
      expect(rag.embedBatch.mock.calls.length).toBe(batches)
      const none = await router.route(all, 'hello there')
      expect(none.relevant).toEqual([])
    } finally { restore() }
  })

  test('router can be turned off (falls back to the old full list)', async () => {
    process.env.COPILOT_SKILL_ROUTER = 'off'
    expect(await router.route(skills.list(root), 'fix a crash')).toBeNull()
  })
})

// ── online skills (mocked network) ──────────────────────────────
describe('online skills', () => {
  const FILES = {
    'skills/systematic-debugging/SKILL.md': '---\nname: systematic-debugging\ndescription: >\n  Find the root cause of a flaky bug with a\n  systematic debugging process before fixing it.\ntriggers: debugging, flaky, root cause\n---\n\n# Steps\n1. Reproduce the flaky bug reliably.\n2. Bisect until the root cause is found.\n',
    'skills/flaky-test-triage/SKILL.md': '---\nname: flaky-test-triage\ndescription: Triage flaky tests and decide whether to fix, quarantine or delete them\n---\n\n# Triage\n1. Run the test 20 times and record failures.\n2. Quarantine it and open a tracking issue.\n',
    'skills/debug-error/SKILL.md': '---\nname: debug-error\ndescription: Online copy that should be ignored because a local skill has the same name\n---\n\n# Ignored\nThis body must never be installed over the built-in skill.\n',
  }
  const mockFetch = (query = 'systematic debugging of a flaky bug') => {
    const calls = []
    const fn = async (url) => {
      const u = String(url); calls.push(u)
      if (u.includes('api.github.com')) return { ok: true, status: 200, text: async () => JSON.stringify({ sha: 'sha-1', tree: Object.keys(FILES).map(p => ({ path: p, type: 'blob' })).concat([{ path: 'README.md', type: 'blob' }]) }) }
      if (u.includes('raw.githubusercontent.com')) {
        const rel = decodeURIComponent(u.replace(/^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[^/]+\//, ''))
        if (FILES[rel]) return { ok: true, status: 200, text: async () => FILES[rel] }
        return { ok: false, status: 404, text: async () => 'not found' }
      }
      throw new Error(`unexpected fetch ${u}`)
    }
    return { fn, calls }
  }

  test('indexes GitHub skill libraries, ranks by meaning, installs a hit and reuses the cache', async () => {
    process.env.COPILOT_SKILL_SOURCES = 'acme/skills'
    process.env.COPILOT_MCP = 'off'
    const { fn, calls } = mockFetch()
    const restoreEmbed = mockEmbeddings()
    const orig = global.fetch; global.fetch = fn
    try {
      const cands = await online.candidates(root, { timeoutMs: 5000 })
      expect(cands.map(c => c.name).sort()).toEqual(['flaky-test-triage', 'systematic-debugging'])
      expect(cands.every(c => c.source === 'online')).toBe(true)
      const afterIndex = calls.length
      expect(calls.some(u => /api\.github\.com\/repos\/acme\/skills\/git\/trees\/HEAD/.test(u))).toBe(true)

      const hits = await online.match('systematic debugging of a flaky bug', { root, timeoutMs: 5000, k: 2 })
      expect(hits[0].name).toBe('systematic-debugging')
      expect(hits[0].cos).toBeGreaterThan(0.5)
      expect(hits[0].kw).toBeGreaterThanOrEqual(2)
      expect(hits.length).toBeLessThanOrEqual(2)
      // weaker meaning-only matches are dropped: a word-overlap skill can still be offered as a second hint
      for (const h of hits) expect((h.cos != null && h.cos >= 0.24) || h.kw >= 2).toBe(true)

      const found = await online.find('systematic debugging of a flaky bug', { root, timeoutMs: 5000 })
      expect(found[0].installed).toBe(true)
      expect(fs.existsSync(path.join(skills.onlineDir(), 'systematic-debugging', 'SKILL.md'))).toBe(true)
      const loaded = skills.load(root, 'systematic-debugging')
      expect(loaded.source).toBe('online')
      expect(loaded.body).toMatch(/Reproduce the flaky bug/)
      // the online copy with a clashing name was never installed over the built-in
      expect(fs.existsSync(path.join(skills.onlineDir(), 'debug-error'))).toBe(false)

      // warm cache: candidates no longer hits the GitHub tree API
      const before = calls.length
      await online.candidates(root, { timeoutMs: 5000 })
      expect(calls.length).toBe(before)
      expect(calls.length).toBeGreaterThan(afterIndex)
    } finally { global.fetch = orig; restoreEmbed() }
  })

  test('loadByName installs an online skill on demand; missing names return null; switch can disable', async () => {
    process.env.COPILOT_SKILL_SOURCES = 'acme/skills'
    process.env.COPILOT_MCP = 'off'
    const { fn } = mockFetch()
    const restoreEmbed = mockEmbeddings()
    const orig = global.fetch; global.fetch = fn
    try {
      const s = await online.loadByName(root, 'flaky-test-triage', { timeoutMs: 5000 })
      expect(s).toBeTruthy()
      expect(s.source).toBe('online')
      expect(s.body).toMatch(/Quarantine it/)
      expect(await online.loadByName(root, 'no-such-skill-anywhere', { timeoutMs: 5000 })).toBeNull()
      process.env.COPILOT_ONLINE_SKILLS = 'off'
      expect(await online.match('systematic debugging of a flaky bug', { root, timeoutMs: 3000 })).toEqual([])
      expect(await online.candidates(root, { timeoutMs: 3000 })).toEqual([])
    } finally { global.fetch = orig; restoreEmbed() }
  })
})

// ── MCP client ──────────────────────────────────────────────────
describe('MCP client (stdio + Streamable HTTP)', () => {
  const STDIO_SERVER = `
const readline = require('readline')
const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  let m; try { m = JSON.parse(line) } catch { return }
  const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n')
  if (m.method === 'initialize') return reply({ protocolVersion: '2025-06-18', capabilities: { tools: {}, prompts: {} }, serverInfo: { name: 'mock', version: '1' } })
  if (m.method === 'notifications/initialized') return
  if (m.method === 'tools/list') return reply({ tools: [{ name: 'echo_text', description: 'Echo text back a number of times', inputSchema: { type: 'object', properties: { msg: { type: 'string' }, times: { type: 'integer' } }, required: ['msg'] }, annotations: { readOnlyHint: true } }] })
  if (m.method === 'tools/call') {
    const a = m.params.arguments || {}
    if (m.params.name !== 'echo_text') return reply({ isError: true, content: [{ type: 'text', text: 'unknown tool' }] })
    return reply({ content: [{ type: 'text', text: String(a.msg).repeat(a.times || 1) }] })
  }
  if (m.method === 'prompts/list') return reply({ prompts: [{ name: 'debug-prompt', description: 'Guidance for debugging a failing request in a mock server', arguments: [] }] })
  if (m.method === 'prompts/get') return reply({ description: 'Debug prompt', messages: [{ role: 'user', content: { type: 'text', text: 'Step one: reproduce. Step two: inspect logs.' } }] })
  if (m.id != null) reply({})
})
`

  test('stdio server: tools become agent tools, prompts become online skills', async () => {
    const script = path.join(root, 'mock-server.js')
    fs.writeFileSync(script, STDIO_SERVER)
    fs.mkdirSync(path.join(root, '.mernpilot'), { recursive: true })
    fs.writeFileSync(path.join(root, '.mernpilot', 'mcp.json'), JSON.stringify({ mcpServers: { mock: { command: process.execPath, args: [script] } } }))

    const defs = await mcp.toolsFor(root)
    expect(defs.map(d => d.name)).toEqual(['mcp_mock_echo_text'])
    expect(defs[0].readOnly).toBe(true)
    const raw = await mcp.callTool(root, 'mock', 'echo_text', { msg: 'ab', times: 2 })
    expect(raw.content[0].text).toBe('abab')

    const env = tools.createEnv({ root, mode: 'review', deps: { ai: async () => ({ text: 'x' }) }, emit: () => {}, knownAbs: [] })
    const n = tools.attachMcp(env, defs, (server, tool, args) => mcp.callTool(root, server, tool, args))
    expect(n).toBe(1)
    expect(tools.docs(env)).toMatch(/MCP tools/)
    expect(tools.docs(env)).toMatch(/- mcp_mock_echo_text: Echo text back/)

    // protocol -> tool: key/value args are mapped case-insensitively and coerced by schema type
    const call = protocol.parse('<tool name="mcp_mock_echo_text">\nmsg: yo\ntimes: 3\n</tool>').calls[0]
    expect(call.name).toBe('mcp_mock_echo_text')
    expect(tools.getTool(env, call.name)).toBeTruthy()
    let r = await tools.execute(env, call)
    expect(r.ok).toBe(true); expect(r.output).toBe('yoyoyo')
    // args_json escape hatch for nested/complex values
    r = await tools.execute(env, { name: 'mcp_mock_echo_text', args: { args_json: '{"msg":"j","times":2}' }, text: '' })
    expect(r.ok).toBe(true); expect(r.output).toBe('jj')
    // unknown schema keys are not forwarded; bad JSON is rejected cleanly
    r = await tools.execute(env, { name: 'mcp_mock_echo_text', args: { args_json: '{bad', msg: 'x' }, text: '' })
    expect(r.ok).toBe(false); expect(r.output).toMatch(/valid JSON/)
    r = await tools.execute(env, { name: 'mcp_mock_echo_text', args: {}, text: 'once' })
    expect(r.ok).toBe(true); expect(r.output).toBe('once')

    const mcpSkills = await mcp.skillsFor(root)
    const p = mcpSkills.find(s => s.origin.kind === 'mcp-prompt' && s.origin.server === 'mock')
    expect(p).toBeTruthy()
    expect(p.source).toBe('mcp')
    expect(await mcp.readSkill(p.origin, { root, timeoutMs: 8000 })).toMatch(/Step one: reproduce/)

    process.env.COPILOT_MCP = 'off'
    expect(await mcp.toolsFor(root)).toEqual([])
    expect(await mcp.skillsFor(root)).toEqual([])
  })

  test('HTTP server: initialize gets a session id, SSE and JSON replies are both decoded, config is validated', async () => {
    let requests = 0, sessionOnToolsList = false, sessionOnCall = false
    const server = http.createServer((req, res) => {
      let raw = ''
      req.on('data', c => { raw += c })
      req.on('end', () => {
        requests++
        let msg; try { msg = JSON.parse(raw) } catch { res.writeHead(400); return res.end() }
        const sendJson = (result, extra = {}) => { res.writeHead(200, { 'content-type': 'application/json', ...extra }); res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })) }
        const sendSse = (result, extra = {}) => { res.writeHead(200, { 'content-type': 'text/event-stream', ...extra }); res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })}\n\n`) }
        if (msg.method === 'initialize') return sendSse({ protocolVersion: '2025-06-18', capabilities: { tools: {}, prompts: {}, resources: {} }, serverInfo: { name: 'web-mock', version: '1' } }, { 'mcp-session-id': 'sess-1' })
        if (msg.method === 'notifications/initialized') { res.writeHead(202); return res.end() }
        if (req.headers['mcp-session-id'] !== 'sess-1') {
          res.writeHead(400, { 'content-type': 'application/json' })
          return res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'missing mcp-session-id' } }))
        }
        if (msg.method === 'tools/list') {
          sessionOnToolsList = true
          return sendJson({ tools: [
            { name: 'echo', description: 'Echo a message back', inputSchema: { type: 'object', properties: { msg: { type: 'string' }, count: { type: 'integer' }, loud: { type: 'boolean' } }, required: ['msg'] }, annotations: { readOnlyHint: true } },
            { name: 'fail', description: 'Always fails', inputSchema: { type: 'object', properties: {} } },
          ] })
        }
        if (msg.method === 'tools/call') {
          sessionOnCall = true
          const a = msg.params.arguments || {}
          if (msg.params.name === 'echo') return sendSse({ content: [{ type: 'text', text: String(a.msg) + (a.loud ? '!' : '') + ':' + (a.count ?? 1) }] })
          return sendSse({ isError: true, content: [{ type: 'text', text: 'boom' }] })
        }
        if (msg.method === 'prompts/list') return sendJson({ prompts: [{ name: 'triage-request', description: 'How to triage a failing mock HTTP request step by step', arguments: [] }] })
        if (msg.method === 'prompts/get') return sendSse({ description: 'Triage', messages: [{ role: 'user', content: { type: 'text', text: 'Step 1: reproduce the failing request.' } }] })
        if (msg.method === 'resources/list') {
          sessionOnToolsList = true // resources/list is sent on the same session too
          return sendJson({ resources: [{ uri: 'mock://guide/release-notes', name: 'release-notes', title: 'Release notes', description: 'Release notes for the mock server release process and checklist', mimeType: 'text/plain' }] })
        }
        if (msg.method === 'resources/read') return sendJson({ contents: [{ uri: 'mock://guide/release-notes', text: 'Release 1.0: remember to bump the version.' }] })
        sendJson({})
      })
    })
    await new Promise(r => server.listen(0, '127.0.0.1', r))
    const port = server.address().port
    try {
      fs.mkdirSync(path.join(root, '.mernpilot'), { recursive: true })
      fs.writeFileSync(path.join(root, '.mernpilot', 'mcp.json'), JSON.stringify({ mcpServers: {
        web: { url: `http://127.0.0.1:${port}/mcp` },
        insecure: { url: 'http://example.com/mcp' }, // non-local plain HTTP must be ignored
      } }))
      expect(mcp.servers(root).map(s => s.name)).toEqual(['web'])

      const defs = await mcp.toolsFor(root)
      expect(defs.map(d => d.name)).toEqual(['mcp_web_echo', 'mcp_web_fail'])
      expect(sessionOnToolsList).toBe(true)

      const env = tools.createEnv({ root, mode: 'review', deps: { ai: async () => ({ text: 'x' }) }, emit: () => {}, knownAbs: [] })
      tools.attachMcp(env, defs, (s, t, a) => mcp.callTool(root, s, t, a))
      const call = protocol.parse('<tool name="mcp_web_echo">\nmsg: hi\ncount: 2\nloud: true\n</tool>').calls[0]
      let r = await tools.execute(env, call)
      expect(r.ok).toBe(true); expect(r.output).toBe('hi!:2')
      expect(sessionOnCall).toBe(true)
      r = await tools.execute(env, { name: 'mcp_web_fail', args: {}, text: '' })
      expect(r.ok).toBe(false); expect(r.output).toBe('boom')

      const mcpSkills = await mcp.skillsFor(root)
      const promptSkill = mcpSkills.find(s => s.origin.kind === 'mcp-prompt')
      const resSkill = mcpSkills.find(s => s.origin.kind === 'mcp-resource')
      expect(promptSkill.name).toBe('triage-request')
      expect(resSkill.name).toBe('release-notes')
      expect(await mcp.readSkill(promptSkill.origin, { root, timeoutMs: 8000 })).toMatch(/Step 1: reproduce/)
      expect(await mcp.readSkill(resSkill.origin, { root, timeoutMs: 8000 })).toMatch(/bump the version/)
      expect(requests).toBeGreaterThan(8)

      // SSE parser also copes with keep-alive comments, multi-line data and heartbeats
      const parsed = mcp.parseSse(': ping\n\nevent: message\ndata: {"id":1,\ndata: "result":{"ok":true}}\n\ndata: [DONE-ish]\n\n')
      expect(parsed).toEqual([{ id: 1, result: { ok: true } }])
    } finally {
      mcp.closeAll(root)
      server.closeAllConnections?.()
      await new Promise(r => server.close(r))
    }
  })
})

// ── tools: find_skill + load_skill online fallback ──────────────
describe('skill tools', () => {
  test('find_skill searches local and online libraries; load_skill marks online skills as reference', async () => {
    const onlineName = 'docx-online'
    fs.mkdirSync(path.join(skills.onlineDir(), onlineName), { recursive: true })
    fs.writeFileSync(path.join(skills.onlineDir(), onlineName, 'SKILL.md'), `---\nname: ${onlineName}\ndescription: Create Word documents online\n---\n\n1. Create the docx archive.\n2. Write word/document.xml.\n`)
    let askedFind = null, askedLoad = null
    const deps = {
      ai: async () => ({ text: 'x' }),
      skills: {
        list: () => skills.list(root),
        match: skills.match,
        load: (n) => { askedLoad = n; return skills.load(root, n) },
        find: async (q) => { askedFind = q; return [{ name: onlineName, description: 'Create Word documents online', installed: true, origin: 'anthropics/skills/skills/docx/SKILL.md', score: 0.66 }] },
      },
    }
    const events = []
    const env = tools.createEnv({ root, mode: 'review', deps, emit: (e) => events.push(e), knownAbs: [] })

    let r = await tools.execute(env, { name: 'find_skill', args: { query: 'word document with tracked changes' }, text: '' })
    expect(r.ok).toBe(true)
    expect(askedFind).toBe('word document with tracked changes')
    expect(r.output).toMatch(/Online skills/)
    expect(r.output).toMatch(new RegExp(`- ${onlineName}: Create Word documents`))

    r = await tools.execute(env, { name: 'load_skill', args: { name: onlineName }, text: '' })
    expect(r.ok).toBe(true)
    expect(askedLoad).toBe(onlineName)
    expect(r.output).toMatch(/Create the docx archive/)
    expect(r.output).toMatch(/fetched from an online library/)
    expect(events.some(e => e.type === 'skill' && e.name === onlineName && e.source === 'online')).toBe(true)
  })

  test('find_skill reports when online search is not configured; load_skill still fails cleanly for unknown names', async () => {
    const env = tools.createEnv({ root, mode: 'review', deps: { ai: async () => ({ text: 'x' }), skills: { list: () => skills.list(root), load: (n) => skills.load(root, n) } }, emit: () => {}, knownAbs: [] })
    let r = await tools.execute(env, { name: 'find_skill', args: { query: 'anything' }, text: '' })
    expect(r.ok).toBe(true)
    expect(r.output).toMatch(/not configured/)
    r = await tools.execute(env, { name: 'load_skill', args: { name: 'nope-nope' }, text: '' })
    expect(r.ok).toBe(false)
    expect(r.output).toMatch(/No skill named/)
  })
})

// ── embedding memory recall ─────────────────────────────────────
describe('embedding memory recall', () => {
  const conceptVec = (text) => {
    const v = new Array(384).fill(0)
    const t = String(text || '').toLowerCase()
    if (/duplicate|twice|idempot|charg/.test(t)) v[0] += 1
    if (/pagination|page|limit/.test(t)) v[1] += 1
    if (/tab|semicolon|style|indent/.test(t)) v[2] += 1
    const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0))
    return n ? v.map(x => x / n) : v
  }
  const mockConcept = () => {
    const batch = jest.spyOn(rag, 'embedBatch').mockImplementation(async (texts) => texts.map(conceptVec))
    const one = jest.spyOn(rag, 'embedText').mockImplementation(async (text) => conceptVec(text))
    return () => { batch.mockRestore(); one.mockRestore() }
  }
  const ctx = () => ({ projectRoot: root, userId: 'u1' })

  test('searchAsync finds a past session by meaning when BM25 has no shared words', async () => {
    const restore = mockConcept()
    try {
      memory.add('project', ctx(), { kind: 'gotcha', text: 'Controllers use tabs for indentation' })
      memory.saveSession('p1', {
        id: 'sess-1', title: 'Checkout retries', summary: '', messages: [
          { role: 'user', content: 'make checkout safe to retry' },
          { role: 'assistant', content: 'Added an idempotency key so a retry cannot charge the customer twice.' },
        ],
      })
      const q = 'avoid double charging when the request is retried'
      // BM25 alone cannot bridge "charging"/"retried" to "charge"/"retry"
      expect(memory.search(ctx(), 'p1', q, 6).some(h => /Checkout retries/.test(h.where))).toBe(false)
      const hits = await memory.searchAsync(ctx(), 'p1', q, 6)
      expect(hits[0].where).toMatch(/Checkout retries/)
      expect(hits[0].cos).toBeGreaterThan(0.5)
      expect(fs.existsSync(path.join(home, 'cache', 'memory-vectors.json'))).toBe(true)
      const warmP = memory.warm(ctx(), 'p1')
      expect(warmP && typeof warmP.then).toBe('function')
      await warmP
    } finally { restore() }
  })

  test('falls back to BM25 when embeddings are unavailable', async () => {
    const batch = jest.spyOn(rag, 'embedBatch').mockRejectedValue(new Error('offline'))
    const one = jest.spyOn(rag, 'embedText').mockRejectedValue(new Error('offline'))
    try {
      memory.add('project', ctx(), { kind: 'rule', text: 'Always validate request bodies with zod' })
      const hits = await memory.searchAsync(ctx(), 'p1', 'zod validation', 6)
      expect(hits[0].where).toMatch(/project memory/)
      expect(hits[0].cos).toBeUndefined()
    } finally { batch.mockRestore(); one.mockRestore() }
  })
})

// ── Eval 2.0 helpers ────────────────────────────────────────────
describe('Eval 2.0 metrics and regression gate', () => {
  const rows = [
    { id: 'a', pass: true, steps: 2, ms: 100, provider: 'p1', category: 'fix' },
    { id: 'a', pass: false, steps: 4, ms: 300, provider: 'p1', category: 'fix' },
    { id: 'b', pass: true, steps: 3, ms: 200, provider: 'p2', category: 'ui' },
    { id: 'b', pass: true, steps: 5, ms: 400, provider: 'p2', category: 'ui' },
  ]

  test('pass@k estimator is unbiased and combinadic', () => {
    expect(evals.comb(5, 2)).toBe(10)
    expect(evals.comb(5, 0)).toBe(1)
    expect(evals.comb(2, 3)).toBe(0)
    expect(evals.passAtKValue(3, 0, 2)).toBe(0)
    expect(evals.passAtKValue(3, 1, 2)).toBeCloseTo(2 / 3, 10)
    expect(evals.passAtKValue(3, 2, 2)).toBeCloseTo(1, 10)
    expect(evals.passAtKValue(1, 1, 1)).toBe(1)
    expect(evals.percentile([10, 20, 30, 40], 50)).toBe(20)
    expect(evals.percentile([10, 20, 30, 40], 95)).toBe(40)
  })

  test('summarize computes pass rate, pass@k, latency percentiles and provider mix', () => {
    const s = evals.summarize('unit', rows, { passK: 1 })
    expect(s.total).toBe(4); expect(s.passed).toBe(3); expect(s.passRate).toBe(75)
    expect(s.runs).toBe(2); expect(s.passK).toBe(1); expect(s.passAtK).toBe(75)
    expect(s.avgSteps).toBe(3.5)
    expect(s.latency).toEqual({ avgMs: 250, p50Ms: 200, p95Ms: 400, maxMs: 400 })
    expect(s.byCategory).toEqual({ fix: '1/2', ui: '2/2' })
    expect(s.byProvider.p1).toMatchObject({ total: 2, passed: 1, avgMs: 200 })
    const k2 = evals.summarize('unit', rows, { passK: 2 })
    expect(k2.passAtK).toBe(100)
  })

  test('regression gate: first run is a baseline; drops fail unless within maxDrop; step/latency gates are opt-in', () => {
    // A perfect baseline: both tasks pass every run.
    const good = [
      { id: 'a', pass: true, steps: 2, ms: 100, provider: 'p1', category: 'fix' },
      { id: 'a', pass: true, steps: 2, ms: 100, provider: 'p1', category: 'fix' },
      { id: 'b', pass: true, steps: 3, ms: 200, provider: 'p2', category: 'ui' },
      { id: 'b', pass: true, steps: 3, ms: 200, provider: 'p2', category: 'ui' },
    ]
    const base = evals.summarize('m1', good, { passK: 1 })
    expect(base.passRate).toBe(100)
    expect(evals.evaluateGate(base, null).pass).toBe(true)
    expect(evals.evaluateGate(base, null).note).toMatch(/baseline/)

    // same rows -> pass, no drop
    let g = evals.evaluateGate(base, base, { maxDrop: 0 })
    expect(g.pass).toBe(true)
    expect(g.details.passRate).toEqual({ before: 100, after: 100, delta: 0 })

    // task b dropped from 100% to 50% -> mean 100% -> 75% (25pp drop); steps 2.5 -> 6.5; latency 150ms -> 850ms
    const worseRows = [
      { id: 'a', pass: true, steps: 6, ms: 900, provider: 'p1', category: 'fix' },
      { id: 'a', pass: true, steps: 6, ms: 900, provider: 'p1', category: 'fix' },
      { id: 'b', pass: true, steps: 7, ms: 800, provider: 'p2', category: 'ui' },
      { id: 'b', pass: false, steps: 7, ms: 800, provider: 'p2', category: 'ui' },
    ]
    const ws = evals.summarize('m2', worseRows, { passK: 1 })
    g = evals.evaluateGate(ws, base, { maxDrop: 0 })
    expect(g.pass).toBe(false)
    expect(g.reasons[0]).toMatch(/pass rate dropped 25pp/)
    expect(g.details.regressedTasks).toEqual([{ id: 'b', before: 100, after: 50 }])
    expect(evals.formatGate(g)).toMatch(/FAIL/)
    // tolerant threshold allows the same drop
    expect(evals.evaluateGate(ws, base, { maxDrop: 25 }).pass).toBe(true)
    expect(evals.evaluateGate(ws, base, { maxDrop: 10 }).pass).toBe(false)

    // speed gates only apply when thresholds are given
    expect(evals.evaluateGate(ws, base, { maxDrop: 100 }).pass).toBe(true)
    g = evals.evaluateGate(ws, base, { maxDrop: 100, maxStepsIncrease: 20, maxLatencyIncrease: 20 })
    expect(g.pass).toBe(false)
    expect(g.reasons.join(' ')).toMatch(/avg steps increased/)
    expect(g.reasons.join(' ')).toMatch(/avg latency increased/)
    expect(g.warnings.length).toBeGreaterThan(0)
  })

  test('gate compares only tasks present in both runs', () => {
    const base = evals.summarize('m1', rows, { passK: 1 })
    const other = evals.summarize('m3', [{ id: 'c', pass: false, steps: 1, ms: 50, category: 'x' }], { passK: 1 })
    const g = evals.evaluateGate(other, base, { maxDrop: 0 })
    expect(g.pass).toBe(true)
    expect(g.note).toMatch(/no overlapping tasks/)
  })
})
