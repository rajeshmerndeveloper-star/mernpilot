// services/copilot/memory.js — layered memory for the Copilot (all plain files, no extra database):
//   1. Project memory   <project>/.mernpilot/memory.md   decisions / rules / gotchas, committed with the code (services/projectMemory.js)
//   2. User memory      <home>/users/<userId>/.mernpilot/memory.md   your own preferences, used in EVERY project
//   3. Sessions         <home>/sessions/<projectId>/<id>.json        conversation + rolling summary, so you can continue later
// <home> = $MERNPILOT_HOME or ~/.mernpilot.  After a run, reflect() may add up to 2 durable lessons (shown to the user, deletable).
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const projectMemory = require('../projectMemory')
const { looksSecret } = require('./tools')
const bm25 = require('./search')
const memorySearch = require('./memorySearch')

const home = () => process.env.MERNPILOT_HOME || path.join(os.homedir(), '.mernpilot')
const safe = (s) => String(s || '').replace(/[^\w-]/g, '').slice(0, 64) || 'x'
const userRoot = (userId) => path.join(home(), 'users', safe(userId))
const scopeRoot = (scope, { projectRoot, userId }) => (scope === 'user' ? userRoot(userId) : projectRoot)

// ── memory entries ───────────────────────────────────────────────
const list = (scope, ctx) => { try { return projectMemory.list(scopeRoot(scope, ctx)) } catch { return [] } }
const add = (scope, ctx, { kind, text }) => projectMemory.add(scopeRoot(scope, ctx), { kind: scope === 'user' ? 'rule' : kind, text })
const remove = (scope, ctx, id) => projectMemory.remove(scopeRoot(scope, ctx), id)

// text for the system prompt: user preferences first (they apply everywhere), then this project's memory
const promptBlock = (ctx, query = '') => {
  let out = ''
  const mine = list('user', ctx).filter(e => !e.auto).slice(0, 15)
  if (mine.length) out += `\nUSER PREFERENCES (from earlier sessions — apply them everywhere):\n${mine.map(e => `- ${e.text}`).join('\n')}\n`
  try { out += projectMemory.block(ctx.projectRoot, query) } catch { /* unreadable memory never blocks a run */ }
  return out
}

// ── sessions ─────────────────────────────────────────────────────
const sessDir = (projectId) => path.join(home(), 'sessions', safe(projectId))
const ID_RE = /^[\w-]{6,40}$/
const newId = () => crypto.randomBytes(6).toString('hex')
const fileOf = (projectId, id) => { if (!ID_RE.test(String(id))) throw new Error('Bad session id'); return path.join(sessDir(projectId), `${id}.json`) }
const MAX_STORED = 40

const loadSession = (projectId, id) => {
  if (id && ID_RE.test(String(id))) { try { return JSON.parse(fs.readFileSync(fileOf(projectId, id), 'utf-8')) } catch { /* new session with that id */ } }
  const now = new Date().toISOString()
  return { id: id && ID_RE.test(String(id)) ? id : newId(), title: '', summary: '', messages: [], createdAt: now, updatedAt: now }
}
const saveSession = (projectId, s) => {
  fs.mkdirSync(sessDir(projectId), { recursive: true })
  const dropped = s.messages.length > MAX_STORED ? s.messages.slice(0, s.messages.length - MAX_STORED) : []
  const keep = { ...s, messages: s.messages.slice(-MAX_STORED), updatedAt: new Date().toISOString() }
  // what falls off the end is folded into the summary (cheap, deterministic: the user's own asks)
  if (dropped.length) keep.summary = [keep.summary, ...dropped.filter(m => m.role === 'user').map(m => `- earlier: ${m.content.replace(/\s+/g, ' ').slice(0, 140)}`)].filter(Boolean).join('\n').slice(-2000)
  fs.writeFileSync(fileOf(projectId, s.id), JSON.stringify(keep), 'utf-8')
  return keep
}
const listSessions = (projectId) => {
  let names = []; try { names = fs.readdirSync(sessDir(projectId)).filter(n => n.endsWith('.json')) } catch { return [] }
  return names.map(n => { try { const s = JSON.parse(fs.readFileSync(path.join(sessDir(projectId), n), 'utf-8')); return { id: s.id, title: s.title, updatedAt: s.updatedAt, turns: s.messages.filter(m => m.role === 'user').length } } catch { return null } })
    .filter(Boolean).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 50)
}
const removeSession = (projectId, id) => { try { fs.rmSync(fileOf(projectId, id)); return true } catch { return false } }

// ── reflection: durable lessons from a finished run ──────────────
const REFLECT_SYS = `You maintain a software team's project memory. Read one finished task and list AT MOST 2 durable facts worth remembering for FUTURE tasks:
- a decision the user made or a rule/preference they stated
- a gotcha discovered in this codebase (root cause of a bug, a required env var, a non-obvious convention)
Do NOT list: what was done, which files changed, anything obvious from reading the code, temporary state, or anything you are not sure about.
Format, one per line:  - decision: <sentence>   or   - rule: <sentence>   or   - gotcha: <sentence>
If nothing is durable, reply exactly: NONE`

const parseReflection = (text) => {
  const out = []
  for (const l of String(text || '').split('\n')) {
    const m = l.match(/^\s*[-*]\s*(decision|rule|gotcha)\s*:\s*(.{15,220})$/i)
    if (m && !looksSecret(m[2]) && !/\b(today|just now|this session|i (changed|added|fixed))\b/i.test(m[2])) out.push({ kind: m[1].toLowerCase(), text: m[2].trim() })
  }
  return out.slice(0, 2)
}
const reflect = async ({ ai, ctx, task, answer, changed = [] }) => {
  const out = await ai({ messages: [{ role: 'system', content: REFLECT_SYS }, { role: 'user', content: `USER ASKED:\n${task.slice(0, 1500)}\n\nFILES CHANGED: ${changed.join(', ') || 'none'}\n\nAGENT'S REPORT:\n${answer.slice(0, 2500)}` }], maxTokens: 300, temperature: 0, quality: 'fast' })
  const saved = []
  for (const e of parseReflection(typeof out === 'string' ? out : out?.text)) {
    const r = add('project', ctx, e)
    if (!r.duplicate) saved.push({ scope: 'project', kind: e.kind, text: e.text, id: r.id, auto: true })
  }
  return saved
}

// ── recall: hybrid (BM25 + local embeddings) search over memory entries + past sessions ──
// `search` stays synchronous and keyword-only (used by tests and simple callers); `searchAsync` adds meaning.
const docsFor = (ctx, projectId) => {
  const docs = []
  for (const scope of ['user', 'project']) for (const e of list(scope, ctx)) docs.push({ id: `${scope}:${e.id}`, where: `${scope} memory (${e.kind})`, text: e.text })
  let names = []; try { names = fs.readdirSync(sessDir(projectId)).filter(n => n.endsWith('.json')) } catch { /* no sessions yet */ }
  for (const n of names.slice(0, 60)) {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(sessDir(projectId), n), 'utf-8'))
      s.messages.forEach((m, i) => { if (m.role === 'user') docs.push({ id: `session:${s.id}:${i}`, where: `earlier session "${(s.title || s.id).slice(0, 40)}"`, text: `${m.content.slice(0, 300)} ${(s.messages[i + 1]?.content || '').slice(0, 500)}`, show: `asked: ${m.content.replace(/\s+/g, ' ').slice(0, 140)} → ${(s.messages[i + 1]?.content || '').replace(/\s+/g, ' ').slice(0, 220)}` }) })
    } catch { /* skip unreadable */ }
  }
  return docs
}
const recallOut = (d) => ({ id: d.id, where: d.where, text: d.show || d.text, score: Math.round(d.score * 100) / 100, ...(d.cos != null ? { cos: Math.round(d.cos * 100) / 100 } : {}) })
const search = (ctx, projectId, query, k = 6) => bm25.rank(docsFor(ctx, projectId), query, { k }).map(recallOut)
// Hybrid: finds "avoid charging twice" in a session about "idempotency keys", even with no shared words.
const searchAsync = async (ctx, projectId, query, k = 6) => {
  const docs = docsFor(ctx, projectId)
  let ranked = []
  try { ranked = await memorySearch.hybrid(docs, query, { k }) } catch { ranked = bm25.rank(docs, query, { k }) }
  return ranked.map(recallOut)
}
// Background warm-up: embed all memory/session documents once so the next recall is instant.
const warm = (ctx, projectId) => {
  try { return memorySearch.ensureVectors(docsFor(ctx, projectId)).catch(() => null) } catch { return Promise.resolve(null) }
}

module.exports = { search, searchAsync, warm, home, list, add, remove, promptBlock, loadSession, saveSession, listSessions, removeSession, newId, reflect, parseReflection, userRoot }
