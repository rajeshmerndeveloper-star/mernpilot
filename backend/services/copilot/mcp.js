// services/copilot/mcp.js — minimal Model Context Protocol client for Copilot (no extra npm packages).
// Config: <project>/.mernpilot/mcp.json or <project>/.mcp.json or <home>/mcp.json
//   { "mcpServers": { "name": { "command": "npx", "args": ["-y", "some-server"], "env": {} },
//                      "docs": { "url": "https://example.com/mcp", "headers": {} } } }
// Transports: stdio (newline JSON-RPC) and Streamable HTTP (JSON or SSE response, mcp-session-id aware).
// The agent sees each server tool as mcp_<server>_<tool>; prompts/resources can also be offered as online skills.
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const { spawn } = require('child_process')

const PROTOCOL = '2025-06-18'
const CLIENT_INFO = { name: 'MERNPilot Copilot', version: '1.0.0' }
const NAME_RE = /^[a-z0-9][a-z0-9-]{1,48}$/
const DEAD_RE = /KEY|SECRET|TOKEN|PASSWORD|MONGO|URI|CREDENTIAL/i
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex')
const collapse = (s) => String(s || '').replace(/\s+/g, ' ').trim()
const home = () => process.env.MERNPILOT_HOME || path.join(os.homedir(), '.mernpilot')
const enabled = () => process.env.COPILOT_MCP !== 'off' && process.env.MCP_ENABLED !== 'off'
const cleanEnv = (extra = {}) => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !DEAD_RE.test(k))),
  ...Object.fromEntries(Object.entries(extra || {}).map(([k, v]) => [k, String(v)])),
})
const withTimeout = (promise, ms, label = 'MCP request') => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
  if (t.unref) t.unref()
  Promise.resolve(promise).then(v => { clearTimeout(t); resolve(v) }, e => { clearTimeout(t); reject(e) })
})

// ── config ───────────────────────────────────────────────────────
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf-8')) } catch { return null } }
const servers = (root) => {
  const out = new Map()
  const files = [path.join(home(), 'mcp.json'), path.join(root || '.', '.mcp.json'), path.join(root || '.', '.mernpilot', 'mcp.json')]
  for (const file of files) {
    const j = readJson(file); if (!j || typeof j !== 'object') continue
    const map = j.mcpServers && typeof j.mcpServers === 'object' ? j.mcpServers : j
    for (const [name, raw] of Object.entries(map)) {
      if (!raw || typeof raw !== 'object' || raw.disabled === true) continue
      const okName = /^[A-Za-z0-9][\w.-]{0,39}$/.test(name)
      if (!okName) continue
      const cfg = {}
      if (typeof raw.url === 'string' && raw.url.trim()) {
        let u; try { u = new URL(raw.url.trim()) } catch { continue }
        const local = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(u.hostname)
        if (u.protocol !== 'https:' && !(local && (u.protocol === 'http:' || process.env.MCP_ALLOW_HTTP === '1'))) continue
        cfg.url = u.toString()
        if (raw.headers && typeof raw.headers === 'object') cfg.headers = Object.fromEntries(Object.entries(raw.headers).map(([k, v]) => [k, String(v)]))
      } else if (typeof raw.command === 'string' && raw.command.trim()) {
        cfg.command = raw.command.trim()
        cfg.args = Array.isArray(raw.args) ? raw.args.map(String) : []
        if (raw.env && typeof raw.env === 'object') cfg.env = raw.env
        if (typeof raw.cwd === 'string' && raw.cwd.trim()) cfg.cwd = raw.cwd.trim()
      } else continue
      out.set(name, { name, cfg, hash: hash(JSON.stringify(cfg)).slice(0, 12) })
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name))
}

// ── SSE / HTTP helpers ───────────────────────────────────────────
const parseSse = (raw) => {
  const msgs = []
  let data = []
  const flush = () => {
    if (!data.length) return
    const payload = data.join('\n').trim()
    data = []
    if (!payload) return
    try { const j = JSON.parse(payload); if (Array.isArray(j)) msgs.push(...j); else msgs.push(j) } catch { /* ignore keep-alives / non-JSON events */ }
  }
  for (const line of String(raw || '').split(/\r?\n/)) {
    if (!line.trim()) { flush(); continue }
    if (line.startsWith(':')) continue
    if (/^data:/i.test(line)) data.push(line.replace(/^data:\s?/i, ''))
  }
  flush()
  return msgs
}
const quoteWin = (a) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '\\"')}"`)
// On Windows a stdio server started through the shell is a tree (cmd.exe -> node.exe); killing only cmd.exe
// would leave the real server running, so terminate the whole tree with taskkill.
const killTree = (proc) => {
  if (!proc) return
  try {
    if (process.platform === 'win32' && proc.pid) {
      const k = spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      k.on('error', () => { try { proc.kill() } catch { /* already gone */ } })
      if (k.unref) k.unref()
    } else proc.kill()
  } catch { try { proc.kill() } catch { /* already gone */ } }
}

// ── stdio transport ──────────────────────────────────────────────
class StdioClient {
  constructor(name, cfg, root) {
    this.kind = 'stdio'; this.name = name; this.cfg = cfg; this.root = root; this.id = 0
    this.pending = new Map(); this.buf = ''; this.stderr = ''; this.closed = false
  }
  start() {
    const args = this.cfg.args || []
    const opts = {
      cwd: this.cfg.cwd ? path.resolve(this.root, this.cfg.cwd) : this.root,
      env: cleanEnv(this.cfg.env),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    }
    if (process.platform === 'win32') {
      const line = [this.cfg.command, ...args].map(quoteWin).join(' ')
      this.proc = spawn(line, { ...opts, shell: true })
    } else this.proc = spawn(this.cfg.command, args, opts)
    this.proc.on('error', (e) => this.fail(new Error(`Could not start MCP server ${this.name}: ${e.message}`)))
    this.proc.on('exit', (code) => this.fail(new Error(`MCP server ${this.name} exited (${code})${this.stderr ? `: ${this.stderr.slice(-200)}` : ''}`)))
    this.proc.stderr.on('data', (d) => { this.stderr = (this.stderr + d.toString()).slice(-1500) })
    this.proc.stdout.on('data', (d) => this.onData(d.toString()))
    this.proc.stdin.on('error', () => {})
  }
  onData(chunk) {
    this.buf += chunk
    let i
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).replace(/\r$/, '').trim()
      this.buf = this.buf.slice(i + 1)
      if (!line) continue
      let msg; try { msg = JSON.parse(line) } catch { continue }
      this.handle(msg)
    }
  }
  handle(msg) {
    if (Array.isArray(msg)) return msg.forEach(m => this.handle(m))
    if (msg && msg.id != null && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id); this.pending.delete(msg.id); clearTimeout(p.timer)
      if (msg.error) p.reject(new Error(msg.error.message || `MCP error ${msg.error.code}`))
      else p.resolve(msg.result)
    }
    // server-initiated requests (sampling/roots) are not supported: ignore them safely
  }
  fail(err) {
    if (this.closed) return
    this.closed = true
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(err) }
    this.pending.clear()
    killTree(this.proc)
  }
  request(method, params, timeoutMs = 20000) {
    if (this.closed || !this.proc) return Promise.reject(new Error(`MCP server ${this.name} is not running`))
    const id = ++this.id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`MCP ${this.name} ${method} timed out after ${timeoutMs}ms`)) }, timeoutMs)
      if (timer.unref) timer.unref()
      this.pending.set(id, { resolve, reject, timer })
      try { this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }) + '\n') }
      catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e) }
    })
  }
  notify(method, params) {
    if (this.closed || !this.proc) return
    try { this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) }) + '\n') } catch { /* ignore */ }
  }
  async init() {
    this.start()
    const r = await this.request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT_INFO }, connectTimeout())
    this.notify('notifications/initialized', {})
    return r || {}
  }
  async callTool(name, args = {}) { return this.request('tools/call', { name, arguments: args }, callTimeout()) }
  async getPrompt(name, args = {}) { return this.request('prompts/get', { name, arguments: args }, callTimeout()) }
  async readResource(uri) { return this.request('resources/read', { uri }, callTimeout()) }
  close() { this.closed = true; killTree(this.proc); for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('MCP closed')) } this.pending.clear() }
}

// ── Streamable HTTP transport ────────────────────────────────────
class HttpClient {
  constructor(name, cfg) {
    this.kind = 'http'; this.name = name; this.url = cfg.url; this.headers = cfg.headers || {}
    this.sessionId = null; this.protocolVersion = null; this.initialized = false; this.id = 0
  }
  async rpc(method, params, { timeoutMs = 20000, notification = false } = {}) {
    const id = notification ? undefined : ++this.id
    const body = { jsonrpc: '2.0', method, ...(id !== undefined ? { id } : {}), ...(params === undefined ? {} : { params }) }
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'user-agent': 'MERNPilot-Copilot/1.0', ...this.headers }
    if (this.sessionId) headers['mcp-session-id'] = this.sessionId
    if (this.initialized) headers['mcp-protocol-version'] = this.protocolVersion || PROTOCOL
    const res = await fetch(this.url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })
    const sid = res.headers.get('mcp-session-id'); if (sid) this.sessionId = sid
    const raw = await res.text().catch(() => '')
    if (notification) return null
    if (!res.ok) throw new Error(`MCP ${this.name} HTTP ${res.status}${raw ? `: ${raw.slice(0, 180)}` : ''}`)
    const ct = res.headers.get('content-type') || ''
    let msgs
    if (/text\/event-stream/i.test(ct) || /^\s*(event:|data:)/m.test(raw)) msgs = parseSse(raw)
    else {
      try { const j = JSON.parse(raw); msgs = Array.isArray(j) ? j : [j] } catch { throw new Error(`MCP ${this.name}: invalid JSON response`) }
    }
    const reply = msgs.find(m => m && m.id === id)
    if (!reply) throw new Error(`MCP ${this.name}: no response for ${method}`)
    if (reply.error) throw new Error(reply.error.message || `MCP error ${reply.error.code}`)
    return reply.result
  }
  async init() {
    const r = await this.rpc('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT_INFO }, { timeoutMs: connectTimeout() })
    this.protocolVersion = r?.protocolVersion || PROTOCOL
    this.initialized = true
    try { await this.rpc('notifications/initialized', undefined, { notification: true, timeoutMs: 5000 }) } catch { /* some servers do not accept notifications without a session */ }
    return r || {}
  }
  async callTool(name, args = {}) { return this.rpc('tools/call', { name, arguments: args }, { timeoutMs: callTimeout() }) }
  async getPrompt(name, args = {}) { return this.rpc('prompts/get', { name, arguments: args }, { timeoutMs: callTimeout() }) }
  async readResource(uri) { return this.rpc('resources/read', { uri }, { timeoutMs: callTimeout() }) }
  close() { /* stateless */ }
}

const connectTimeout = () => Math.max(1500, +process.env.MCP_CONNECT_TIMEOUT_MS || 12000)
const callTimeout = () => Math.max(2000, +process.env.MCP_CALL_TIMEOUT_MS || 60000)
const IDLE_MS = 10 * 60 * 1000

// ── connection pool ──────────────────────────────────────────────
// key: <root>|<server>|<cfgHash> -> { at, lastUsed, promise, value, error }
const CONNS = new Map()
let cleanupTimer = null
const ensureCleanup = () => {
  if (cleanupTimer) return
  cleanupTimer = setInterval(() => {
    const now = Date.now()
    for (const [key, e] of CONNS) {
      if (e.value?.client && now - e.lastUsed > IDLE_MS) { try { e.value.client.close() } catch { /* ignore */ } CONNS.delete(key) }
    }
  }, 60 * 1000)
  if (cleanupTimer.unref) cleanupTimer.unref()
}
const keyOf = (root, name, h) => `${path.resolve(root || '.')}|${name}|${h}`

const listAll = async (client, method, field, timeoutMs = 12000) => {
  const out = []
  let cursor = null
  for (let page = 0; page < 10; page++) {
    const params = cursor ? { cursor } : {}
    const call = client.request
      ? () => client.request(method, params, timeoutMs)
      : () => client.rpc(method, params, { timeoutMs })
    const r = await call().catch(() => null)
    if (!r) break
    out.push(...(Array.isArray(r[field]) ? r[field] : []))
    cursor = r.nextCursor || null
    if (!cursor) break
  }
  return out
}

const connect = async (root, srv) => {
  const key = keyOf(root, srv.name, srv.hash)
  const existing = CONNS.get(key)
  if (existing) {
    existing.lastUsed = Date.now()
    try { return await existing.promise } catch (e) { if (Date.now() - existing.at < 30000) throw e; CONNS.delete(key) }
  }
  ensureCleanup()
  const entry = { at: Date.now(), lastUsed: Date.now() }
  entry.promise = (async () => {
    // only http(s) urls use the HTTP transport; a "local" command wins when both are present
    const client = srv.cfg.command ? new StdioClient(srv.name, srv.cfg, root) : new HttpClient(srv.name, srv.cfg)
    try {
      const init = await withTimeout(client.init(), connectTimeout(), `MCP connect ${srv.name}`)
      const caps = init.capabilities || {}
      const tools = caps.tools ? await listAll(client, 'tools/list', 'tools', 12000) : []
      const prompts = caps.prompts ? await listAll(client, 'prompts/list', 'prompts', 8000) : []
      const resources = caps.resources ? await listAll(client, 'resources/list', 'resources', 8000) : []
      return { name: srv.name, client, capabilities: caps, tools, prompts, resources }
    } catch (e) {
      try { client.close() } catch { /* ignore */ }
      throw e
    }
  })()
  CONNS.set(key, entry)
  try {
    const val = await entry.promise
    entry.value = val
    return val
  } catch (e) {
    entry.error = e
    throw e
  }
}

const serversFor = async (root) => {
  if (!enabled()) return []
  const list = servers(root)
  if (!list.length) return []
  const settled = await Promise.allSettled(list.map(s => connect(root, s)))
  return settled.map((r, i) => r.status === 'fulfilled'
    ? { name: list[i].name, ok: true, ...r.value }
    : { name: list[i].name, ok: false, error: r.reason?.message || String(r.reason), tools: [], prompts: [], resources: [] })
}

// Find a live connection for a server (connect if needed, e.g. when reading a skill after a restart).
const connectionOf = async (root, name) => {
  const prefix = `${path.resolve(root || '.')}|${name}|`
  for (const [key, e] of CONNS) if (key.startsWith(prefix) && e.value?.client) { e.lastUsed = Date.now(); return e.value }
  const srv = servers(root).find(s => s.name === name)
  if (!srv) throw new Error(`MCP server "${name}" is not configured`)
  return connect(root, srv)
}

// ── tool definitions for the agent ───────────────────────────────
const safeName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'x'
const argList = (schema) => {
  const props = schema && schema.properties && typeof schema.properties === 'object' ? Object.keys(schema.properties) : []
  const req = new Set(Array.isArray(schema?.required) ? schema.required : [])
  if (!props.length) return 'args_json (optional JSON object)'
  return props.slice(0, 10).map(k => `${k}${req.has(k) ? '*' : ''}`).join(', ') + ' (or args_json: {...} for nested values)'
}
const toolsFor = async (root) => {
  if (!enabled()) return []
  const maxPer = Math.max(1, +process.env.MCP_MAX_TOOLS_PER_SERVER || 8)
  const results = await serversFor(root)
  const defs = [], used = new Set()
  for (const r of results) {
    if (!r.ok) continue
    for (const t of (r.tools || []).slice(0, maxPer)) {
      const rawTool = String(t.name || '').trim(); if (!rawTool) continue
      let name = `mcp_${safeName(r.name)}_${safeName(rawTool)}`.slice(0, 56)
      let n = 2; const base = name
      while (used.has(name)) name = `${base.slice(0, 54)}_${n++}`
      used.add(name)
      const desc = collapse(t.description || t.title || t.annotations?.title || `MCP tool ${rawTool}`).slice(0, 300)
      defs.push({
        name, server: r.name, tool: rawTool, description: desc,
        inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : {},
        readOnly: t.annotations?.readOnlyHint === true,
      })
    }
  }
  return defs
}

const callTool = async (root, serverName, toolName, args = {}) => {
  const conn = await connectionOf(root, serverName)
  return withTimeout(conn.client.callTool(toolName, args), callTimeout(), `MCP ${serverName}/${toolName}`)
}

// ── prompts/resources as online skills ───────────────────────────
const skillName = (raw, server) => {
  let n = String(raw || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 44)
  if (!n || n.length < 2) n = `mcp-skill-${hash(`${server}/${raw}`).slice(0, 6)}`
  if (!NAME_RE.test(n)) n = `mcp-${n}`.slice(0, 48).replace(/-+$/g, '')
  if (!NAME_RE.test(n)) n = `mcp-skill-${hash(`${server}/${raw}`).slice(0, 8)}`
  return n
}
const skillsFor = async (root) => {
  if (!enabled()) return []
  const results = await serversFor(root)
  const out = [], used = new Set()
  const add = (item) => {
    let name = item.name
    if (used.has(name)) name = item.name.slice(0, 40) + '-' + safeName(item.origin.server).replace(/_/g, '-').slice(0, 8)
    if (used.has(name)) return
    used.add(name)
    out.push({ ...item, name })
  }
  for (const r of results) {
    if (!r.ok) continue
    for (const p of (r.prompts || []).slice(0, 20)) {
      if (!p || !p.name) continue
      const desc = collapse(p.description || p.title || `MCP prompt "${p.name}" from ${r.name}`).slice(0, 300)
      add({ name: skillName(p.name, r.name), description: desc.length >= 15 ? desc : `${desc} (MCP prompt from ${r.name})`, triggers: '', source: 'mcp', origin: { kind: 'mcp-prompt', server: r.name, prompt: String(p.name) } })
    }
    for (const res of (r.resources || []).slice(0, 30)) {
      if (!res || !res.uri) continue
      const label = res.title || res.name || String(res.uri).split('/').pop()
      const desc = collapse(res.description || `MCP resource "${label}" from ${r.name}`).slice(0, 300)
      if (desc.length < 15) continue
      add({ name: skillName(label, r.name), description: desc, triggers: '', source: 'mcp', origin: { kind: 'mcp-resource', server: r.name, uri: String(res.uri), mimeType: res.mimeType || '' } })
    }
  }
  return out
}
const textOfContent = (content) => {
  if (!content) return ''
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(textOfContent).filter(Boolean).join('\n\n')
  if (content.type === 'text') return String(content.text || '')
  if (content.type === 'resource') return textOfContent(content.resource?.text || content.resource?.blob || '')
  if (content.type === 'image' || content.type === 'audio') return `[${content.type} content omitted]`
  return typeof content === 'object' ? JSON.stringify(content) : String(content)
}
const readSkill = async (origin, { root, timeoutMs } = {}) => {
  if (!origin || !origin.server) throw new Error('Bad MCP skill origin')
  const conn = await connectionOf(root, origin.server)
  let body
  if (origin.kind === 'mcp-prompt') {
    const r = await withTimeout(conn.client.getPrompt(origin.prompt, {}), timeoutMs || callTimeout(), `MCP prompt ${origin.prompt}`)
    body = [r?.description || '', ...(r?.messages || []).map(m => textOfContent(m.content))].filter(Boolean).join('\n\n')
  } else if (origin.kind === 'mcp-resource') {
    const r = await withTimeout(conn.client.readResource(origin.uri), timeoutMs || callTimeout(), `MCP resource ${origin.uri}`)
    body = (r?.contents || []).map(c => c.text || (c.blob ? `[binary content omitted]` : '')).filter(Boolean).join('\n\n')
  } else throw new Error(`Unsupported MCP skill type: ${origin.kind}`)
  return String(body || '').trim()
}

const closeAll = (root) => {
  const prefix = root ? `${path.resolve(root)}|` : null
  for (const [key, e] of [...CONNS]) {
    if (prefix && !key.startsWith(prefix)) continue
    CONNS.delete(key)
    try { e.value?.client?.close() } catch { /* ignore */ }
    if (e.promise) e.promise.then(v => { try { v.client.close() } catch { /* ignore */ } }).catch(() => {})
  }
  if (!prefix && cleanupTimer) { clearInterval(cleanupTimer); cleanupTimer = null }
}
const _entryCount = (root) => {
  const prefix = root ? `${path.resolve(root)}|` : null
  let n = 0; for (const key of CONNS.keys()) if (!prefix || key.startsWith(prefix)) n++
  return n
}

process.once('exit', () => closeAll())

module.exports = { enabled, servers, serversFor, toolsFor, callTool, skillsFor, readSkill, argList, safeName, closeAll, parseSse, _entryCount, PROTOCOL }
