// services/n8n.js — talks to a self-hosted n8n (free, open source). Three directions:
//   MERNPilot → n8n   trigger(path, payload)   POST <N8N_BASE_URL>/webhook/<path>
//   MERNPilot → n8n   listWorkflows / importWorkflow   n8n public API (needs N8N_API_KEY)
//   n8n → MERNPilot   see controllers/n8nController.js (secret-protected inbound endpoint)
// Safety: requests only ever go to the origin in N8N_BASE_URL; webhook paths are validated; the secret is never logged.
const crypto = require('crypto')

const cfg = () => {
  const base = String(process.env.N8N_BASE_URL || 'http://localhost:5678').replace(/\/+$/, '')
  return { base, apiKey: process.env.N8N_API_KEY || '', secret: process.env.N8N_WEBHOOK_SECRET || '', eventsPath: process.env.N8N_EVENTS_PATH || '', timeout: +process.env.N8N_TIMEOUT_MS || 15000 }
}
const PATH_RE = /^[A-Za-z0-9][\w\-./]{0,118}$/
const validPath = (p) => PATH_RE.test(String(p || '')) && !String(p).includes('..')
const doFetch = (f) => f || globalThis.fetch

const call = async (url, opts, { fetch: f, timeout } = {}) => {
  const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), timeout || cfg().timeout)
  try { return await doFetch(f)(url, { ...opts, signal: ctrl.signal, redirect: 'error' }) }
  catch (e) { throw new Error(e.name === 'AbortError' ? 'n8n did not answer in time' : `Cannot reach n8n at ${cfg().base} (${e.cause?.code || e.message}). Is it running?`) }
  finally { clearTimeout(t) }
}
const body = async (r) => { const t = await r.text(); try { return JSON.parse(t) } catch { return t.slice(0, 2000) } }

const trigger = async (path, payload = {}, { test = false, fetch: f } = {}) => {
  if (!validPath(path)) throw new Error('Webhook path may only contain letters, digits, - _ . /')
  const c = cfg()
  const r = await call(`${c.base}/${test ? 'webhook-test' : 'webhook'}/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(c.secret ? { 'X-MernPilot-Secret': c.secret } : {}) }, body: JSON.stringify(payload),
  }, { fetch: f })
  const data = await body(r)
  if (!r.ok) throw new Error(`n8n answered ${r.status}${r.status === 404 ? ' — webhook not found. Is the workflow ACTIVE (production URL) or listening (test URL)?' : ''}`)
  return { status: r.status, data }
}

const api = async (method, p, json, { fetch: f } = {}) => {
  const c = cfg(); if (!c.apiKey) throw new Error('Set N8N_API_KEY in backend/.env (n8n → Settings → n8n API → Create key).')
  const r = await call(`${c.base}/api/v1${p}`, { method, headers: { 'X-N8N-API-KEY': c.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' }, ...(json ? { body: JSON.stringify(json) } : {}) }, { fetch: f })
  const data = await body(r)
  if (!r.ok) throw new Error(`n8n API ${r.status}: ${typeof data === 'string' ? data : data?.message || 'error'}`)
  return data
}
const listWorkflows = async (o) => { const d = await api('GET', '/workflows?limit=100', null, o); return (d.data || []).map(w => ({ id: w.id, name: w.name, active: !!w.active })) }
const importWorkflow = async (wf, { activate = false, fetch: f } = {}) => {
  const clean = { name: String(wf.name || 'MERNPilot workflow').slice(0, 120), nodes: wf.nodes, connections: wf.connections, settings: wf.settings || { executionOrder: 'v1' } }
  const made = await api('POST', '/workflows', clean, { fetch: f })
  if (activate) await api('POST', `/workflows/${made.id}/activate`, null, { fetch: f })
  return { id: made.id, name: made.name, active: !!activate }
}
const status = async ({ fetch: f } = {}) => {
  const c = cfg(), out = { baseUrl: c.base, apiKey: !!c.apiKey, secret: !!c.secret, eventsPath: c.eventsPath || null, reachable: false }
  try { const r = await call(`${c.base}/healthz`, { method: 'GET' }, { fetch: f, timeout: 4000 }); out.reachable = r.ok } catch (e) { out.error = e.message }
  return out
}
// fire-and-forget event for "every finished Copilot run" (only if N8N_EVENTS_PATH is set). Never throws.
const emitEvent = (event, data) => {
  const c = cfg(); if (!c.eventsPath || !validPath(c.eventsPath)) return
  trigger(c.eventsPath, { event, at: new Date().toISOString(), ...data }).catch(() => {})
}
const secretOk = (given) => {
  const want = cfg().secret; if (!want || !given) return false
  const a = crypto.createHash('sha256').update(String(given)).digest(), b = crypto.createHash('sha256').update(want).digest()
  return crypto.timingSafeEqual(a, b)
}
module.exports = { cfg, validPath, trigger, listWorkflows, importWorkflow, status, emitEvent, secretOk }
