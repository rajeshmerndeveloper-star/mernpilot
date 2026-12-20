const n8n = require('../services/n8n')
const templates = require('../services/n8nTemplates')
const ctl = require('../controllers/n8nController')

const fakeFetch = (status = 200, body = {}, spy = []) => async (url, opts) => { spy.push({ url, opts }); return { ok: status < 400, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) } }
const res = () => { const r = { code: 0, body: null, status(c) { r.code = c; return r }, json(b) { r.body = b; return r } }; return r }
beforeEach(() => { process.env.N8N_BASE_URL = 'http://localhost:5678/'; process.env.N8N_API_KEY = 'k'; process.env.N8N_WEBHOOK_SECRET = 's3cret-value'; delete process.env.N8N_EVENTS_PATH })

describe('n8n service', () => {
  test('trigger posts to the configured origin with the secret header', async () => {
    const spy = []; const r = await n8n.trigger('mernpilot-events', { a: 1 }, { fetch: fakeFetch(200, { ok: true }, spy) })
    expect(r.status).toBe(200); expect(spy[0].url).toBe('http://localhost:5678/webhook/mernpilot-events')
    expect(spy[0].opts.headers['X-MernPilot-Secret']).toBe('s3cret-value'); expect(spy[0].opts.redirect).toBe('error')
  })
  test('test mode uses webhook-test', async () => { const spy = []; await n8n.trigger('x', {}, { test: true, fetch: fakeFetch(200, {}, spy) }); expect(spy[0].url).toContain('/webhook-test/x') })
  test.each(['../etc/passwd', 'http://evil.com/x', 'a b', '', 'a/../b', '/abs'])('rejects unsafe webhook path %p', async (p) => { await expect(n8n.trigger(p, {}, { fetch: fakeFetch() })).rejects.toThrow(/path/i) })
  test('404 explains the active/test url mistake', async () => { await expect(n8n.trigger('nope', {}, { fetch: fakeFetch(404, 'x') })).rejects.toThrow(/ACTIVE/) })
  test('unreachable n8n gives a human message', async () => { await expect(n8n.trigger('x', {}, { fetch: async () => { throw new Error('boom') } })).rejects.toThrow(/Cannot reach n8n/) })
  test('API calls need the key and send it', async () => {
    const spy = []; const w = await n8n.listWorkflows({ fetch: fakeFetch(200, { data: [{ id: '1', name: 'A', active: true }] }, spy) })
    expect(w).toEqual([{ id: '1', name: 'A', active: true }]); expect(spy[0].opts.headers['X-N8N-API-KEY']).toBe('k')
    delete process.env.N8N_API_KEY; await expect(n8n.listWorkflows({ fetch: fakeFetch() })).rejects.toThrow(/N8N_API_KEY/)
  })
  test('import creates the workflow inactive by default', async () => {
    const spy = []; const out = await n8n.importWorkflow(templates.build('ask-copilot'), { fetch: fakeFetch(200, { id: '9', name: 'W' }, spy) })
    expect(out).toEqual({ id: '9', name: 'W', active: false }); expect(spy).toHaveLength(1); expect(JSON.parse(spy[0].opts.body).nodes.length).toBeGreaterThan(1)
  })
  test('secretOk is exact and refuses when no secret is configured', () => {
    expect(n8n.secretOk('s3cret-value')).toBe(true); expect(n8n.secretOk('s3cret-valuf')).toBe(false); expect(n8n.secretOk('')).toBe(false)
    process.env.N8N_WEBHOOK_SECRET = ''; expect(n8n.secretOk('')).toBe(false); expect(n8n.secretOk('anything')).toBe(false)
  })
  test('emitEvent is silent without N8N_EVENTS_PATH and never throws', () => { expect(() => n8n.emitEvent('x', {})).not.toThrow() })
  test('status reports reachability', async () => { expect((await n8n.status({ fetch: fakeFetch(200, 'ok') })).reachable).toBe(true); expect((await n8n.status({ fetch: async () => { throw new Error('x') } })).reachable).toBe(false) })
})

describe('n8n templates', () => {
  test.each(templates.list().map(t => [t.id]))('%s is a well-formed workflow', (id) => {
    const wf = templates.build(id)
    expect(wf.name).toMatch(/MERNPilot/); expect(wf.nodes.length).toBeGreaterThanOrEqual(2)
    const names = new Set(wf.nodes.map(n => n.name)); expect(names.size).toBe(wf.nodes.length)
    for (const n of wf.nodes) { expect(n.type).toMatch(/^n8n-nodes-base\./); expect(typeof n.typeVersion).toBe('number'); expect(n.position).toHaveLength(2) }
    for (const [from, v] of Object.entries(wf.connections)) { expect(names.has(from)).toBe(true); for (const t of v.main[0]) expect(names.has(t.node)).toBe(true) }
    expect(JSON.stringify(wf)).not.toMatch(/sk-|AIza|password/i)
  })
  test('the inbound-call templates send the secret from n8n env, never a literal', () => {
    for (const id of ['ask-copilot', 'daily-health-check', 'github-pr-review']) expect(JSON.stringify(templates.build(id))).toContain('$env.N8N_WEBHOOK_SECRET')
  })
})

describe('inbound endpoint auth', () => {
  test('wrong or missing secret → 401, before touching the database', async () => {
    const r = res(); await ctl.inboundRun({ get: () => 'wrong', body: { projectId: 'x', message: 'hi' } }, r); expect(r.code).toBe(401)
    const r2 = res(); await ctl.inboundRun({ get: () => undefined, body: {} }, r2); expect(r2.code).toBe(401)
  })
  test('with the right secret, a bad body is rejected', async () => {
    const r = res(); await ctl.inboundRun({ get: () => 's3cret-value', body: { projectId: 'x' } }, r); expect(r.code).toBe(400)
    const r2 = res(); await ctl.inboundRun({ get: () => 's3cret-value', body: { projectId: 'x', message: 'hi', callbackPath: '../x' } }, r2); expect(r2.code).toBe(400)
  })
})
