// services/dataflow.js — "click → API → controller → service → model" trace.
// Built on the same index as Learn mode, so mount prefixes (/api/users) and callers are accurate.
const fs = require('fs')
const path = require('path')
const http = require('http')
const https = require('https')
const learn = require('./learn')

const STAGE = { ui: 'Frontend', route: 'Express route', middleware: 'Middleware', controller: 'Controller', service: 'Service', model: 'Model / MongoDB' }

const norm = (p) => ('/' + p).replace(/\/+/g, '/').replace(/:[^/]+/g, ':p').replace(/(.)\/$/, '$1').toLowerCase()

const listRoutes = async (idx) => {
  const eps = await learn.endpointsOf(idx)
  return eps.map(e => ({ method: e.method, path: e.path, file: idx.rel(e.routeFile), fileName: path.basename(e.routeFile) }))
    .sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method))
}

const buildTrace = async (idx, method, routePath) => {
  const eps = await learn.endpointsOf(idx)
  const ep = eps.find(e => e.method === String(method).toUpperCase() && norm(e.path) === norm(routePath))
  if (!ep) throw new Error('That endpoint is not in the scan. Re-scan the project if it is new.')
  const chain = learn.buildChain(idx, ep, eps)
  const steps = chain.steps.map(s => ({ stage: STAGE[s.role] || s.role, role: s.role, detail: s.detail || '', files: [{ path: s.abs, name: path.basename(s.abs), rel: s.file }] }))
  if (!steps.some(s => s.role === 'ui')) steps.unshift({ stage: STAGE.ui, role: 'ui', detail: 'No React file calling this endpoint was found in the scan', files: [] })
  if (!steps.some(s => s.role === 'controller')) steps.push({ stage: STAGE.controller, role: 'controller', detail: 'No controller import found — the handler may be inline in the route file', files: [] })
  steps.push({ stage: 'Response', role: 'response', detail: 'JSON goes back to the browser', files: [] })
  return { method: ep.method, path: ep.path, steps }
}

const explainLayman = async (idx, trace, deps) => {
  let code = ''
  for (const s of trace.steps) for (const f of s.files || []) {
    if (code.length > 9000) break
    try { code += `\n--- ${f.rel} ---\n${fs.readFileSync(f.path, 'utf-8').slice(0, 2500)}\n` } catch {}
  }
  return deps.ai({
    messages: [{ role: 'user', content: `Explain to someone who has never coded what happens, step by step, when this API call runs: ${trace.method} ${trace.path}.
Use an everyday analogy (restaurant, post office…). 5-8 sentences. Use ONLY what the code shows; if something is not visible say so.\n\nSteps:\n${trace.steps.map((s, i) => `${i + 1}. ${s.stage}: ${s.detail}`).join('\n')}\n\nCode:\n${code}` }],
    maxTokens: 600, temperature: 0.4, quality: 'fast',
  })
}

// ── live timing from the SERVER (the browser can't reach localhost:5000 of another origin without CORS, and must never send MERNPilot's token there)
const isLoopback = (h) => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(h)
const timeRequest = (rawUrl, method = 'GET') => new Promise((resolve, reject) => {
  let u; try { u = new URL(rawUrl) } catch { return reject(new Error('Not a valid URL')) }
  if (!/^https?:$/.test(u.protocol)) return reject(new Error('Only http(s) URLs'))
  if (!isLoopback(u.hostname)) return reject(new Error('For safety, live timing only works on localhost URLs'))
  const lib = u.protocol === 'https:' ? https : http
  const t0 = Date.now()
  const req = lib.request(u, { method: String(method).toUpperCase(), timeout: 8000 }, (res) => {
    res.resume(); res.on('end', () => resolve({ status: res.statusCode, ms: Date.now() - t0 }))
  })
  req.on('timeout', () => req.destroy(new Error('Timed out after 8s')))
  req.on('error', (e) => reject(new Error(e.code === 'ECONNREFUSED' ? 'Nothing is listening on that port — start your backend first' : e.message)))
  req.end()
})

module.exports = { listRoutes, buildTrace, explainLayman, timeRequest, norm }
