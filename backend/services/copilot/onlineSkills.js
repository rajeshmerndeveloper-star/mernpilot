// services/copilot/onlineSkills.js — fetch skills on demand when the local skills do not fit the task.
// Sources (all free, no key required):
//   1. GitHub skill libraries: default "anthropics/skills,obra/superpowers" (override with COPILOT_SKILL_SOURCES).
//      Only SKILL.md files are read; index + descriptions are cached under ~/.mernpilot/cache, fetched skills under
//      ~/.mernpilot/skills-online/<name>/SKILL.md (so load_skill can use them and later runs are instant).
//   2. MCP prompts/resources from the configured MCP servers (see services/copilot/mcp.js).
// Fetched skills are reference material from the internet: follow them only when consistent with the user's request
// and the project rules (never secrets, never hiding changes). Set COPILOT_ONLINE_SKILLS=off to disable.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const skills = require('./skills')
const router = require('./skillRouter')
const mcp = require('./mcp')

const DEFAULT_SOURCES = 'anthropics/skills,obra/superpowers'
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex')
const enabled = () => process.env.COPILOT_ONLINE_SKILLS !== 'off'
const ttlMs = () => Math.max(0.05, parseFloat(process.env.COPILOT_ONLINE_SKILLS_TTL_HOURS) || 24) * 3600 * 1000
const timeoutMs = () => Math.max(1500, +process.env.COPILOT_ONLINE_SKILLS_TIMEOUT_MS || 7000)
const cacheFile = () => path.join(skills.home(), 'cache', 'online-skills-index.json')

const parseSource = (raw) => {
  let s = String(raw || '').trim()
  if (!s) return null
  let ref = 'HEAD'
  const hi = s.lastIndexOf('#')
  if (hi > 0) { ref = s.slice(hi + 1).trim() || 'HEAD'; s = s.slice(0, hi) }
  s = s.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '')
  const parts = s.split('/').filter(Boolean)
  if (parts.length < 2) return null
  return { repo: `${parts[0]}/${parts[1]}`, ref }
}
const sources = () => String(process.env.COPILOT_SKILL_SOURCES || DEFAULT_SOURCES).split(',').map(parseSource).filter(Boolean)

// ── index cache ──────────────────────────────────────────────────
const INDEX = new Map()
const loadIndex = () => {
  const file = cacheFile()
  if (INDEX.has(file)) return INDEX.get(file)
  let data = { v: 1, repos: {} }
  try { const j = JSON.parse(fs.readFileSync(file, 'utf-8')); if (j && j.v === 1 && j.repos) data = j } catch { /* first run */ }
  INDEX.set(file, data)
  return data
}
const saveIndex = () => {
  try {
    const file = cacheFile()
    const data = loadIndex()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(data))
  } catch { /* cache is best-effort */ }
}

// ── GitHub fetching ──────────────────────────────────────────────
const ghHeaders = () => {
  const h = { 'User-Agent': 'MERNPilot-Copilot', Accept: 'application/vnd.github+json' }
  if (process.env.GITHUB_TOKEN) h.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  return h
}
const fetchText = async (url, ms, headers = { 'User-Agent': 'MERNPilot-Copilot' }) => {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(Math.max(1000, ms)) })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url.replace(/\?.*$/, '')}`)
  return res.text()
}
const rawUrl = (repo, ref, p) => `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(ref)}/${String(p).split('/').map(encodeURIComponent).join('/')}`

const FLIGHT = new Map()
const BACKOFF = new Map()
const repoKey = (s) => `${s.repo.toLowerCase()}#${s.ref}`

const refreshRepo = async (source, { timeoutMs: ms = 8000 } = {}) => {
  const key = repoKey(source)
  const idx = loadIndex()
  const cached = idx.repos[key]
  if (cached && Date.now() - cached.checkedAt < ttlMs()) return cached
  if (BACKOFF.get(key) > Date.now()) return cached || { sha: null, checkedAt: 0, skills: [], error: 'backoff' }
  if (FLIGHT.has(key)) return FLIGHT.get(key)
  const work = (async () => {
    try {
      const treeText = await fetchText(`https://api.github.com/repos/${source.repo}/git/trees/${encodeURIComponent(source.ref)}?recursive=1`, ms, ghHeaders())
      const tree = JSON.parse(treeText)
      const sha = tree.sha || null
      if (cached && cached.sha && cached.sha === sha) { cached.checkedAt = Date.now(); saveIndex(); return cached }
      const paths = (Array.isArray(tree.tree) ? tree.tree : [])
        .filter(x => x && x.type === 'blob' && /(^|\/)SKILL\.md$/i.test(x.path || '') && !/node_modules|\/\.git\//.test(x.path))
        .map(x => x.path).sort().slice(0, 80)
      const items = [], seen = new Set()
      let at = 0
      const worker = async () => {
        while (at < paths.length) {
          const p = paths[at++]
          try {
            const txt = await fetchText(rawUrl(source.repo, source.ref, p), ms)
            if (txt.length > 200000) continue
            const parsed = skills.parse(txt); if (!parsed || !parsed.meta) continue
            const dirName = String(p).split('/').slice(-2, -1)[0] || ''
            const name = String(parsed.meta.name || dirName).trim().toLowerCase()
            if (!skills.NAME_RE.test(name) || seen.has(name)) continue
            const description = skills.collapse(parsed.meta.description || '').slice(0, 300)
            if (description.length < 15) continue
            const triggers = String(parsed.meta.triggers || '').split(',').map(s => s.trim()).filter(Boolean)
            seen.add(name)
            items.push({ name, description, triggers, repo: source.repo, ref: source.ref, path: p })
          } catch { /* skip one bad/unreachable skill */ }
        }
      }
      await Promise.all(Array.from({ length: Math.min(6, paths.length) }, worker))
      const rec = { repo: source.repo, ref: source.ref, sha, checkedAt: Date.now(), skills: items }
      idx.repos[key] = rec; saveIndex()
      return rec
    } catch (e) {
      BACKOFF.set(key, Date.now() + 60 * 1000)
      if (cached) return cached
      return { sha: null, checkedAt: 0, skills: [], error: e.message }
    }
  })().finally(() => FLIGHT.delete(key))
  FLIGHT.set(key, work)
  return work
}

const raceTimeout = (promise, ms, fallback) => new Promise((resolve) => {
  let done = false
  const t = setTimeout(() => { if (!done) { done = true; resolve(fallback) } }, Math.max(100, ms))
  if (t.unref) t.unref()
  Promise.resolve(promise).then(v => { if (!done) { done = true; clearTimeout(t); resolve(v) } }, () => { if (!done) { done = true; clearTimeout(t); resolve(fallback) } })
})

const collectGithub = async (timeout) => {
  const srcs = sources()
  if (!srcs.length) return []
  const deadline = Date.now() + timeout
  const per = Math.max(1500, Math.max(...srcs.map(() => timeout)))
  const recs = await Promise.all(srcs.map(async (s) => {
    const left = Math.max(300, deadline - Date.now())
    return raceTimeout(refreshRepo(s, { timeoutMs: Math.min(per, 9000) }), left, null)
  }))
  const out = [], seen = new Set()
  for (const rec of recs) for (const it of (rec?.skills || [])) {
    if (seen.has(it.name)) continue
    seen.add(it.name)
    out.push({ ...it, source: 'online' })
  }
  return out
}

const collectMcp = async (root, timeout) => {
  if (!root || !mcp.enabled()) return []
  const list = await raceTimeout(mcp.skillsFor(root), Math.min(timeout, 3500), [])
  return Array.isArray(list) ? list : []
}

// All online candidates matching nothing in particular (GitHub + MCP), excluding names already available locally.
const candidates = async (root, { timeoutMs: ms = timeoutMs() } = {}) => {
  if (!enabled()) return []
  const deadline = Date.now() + ms
  const [git, mc] = await Promise.all([
    collectGithub(ms),
    collectMcp(root, Math.max(500, deadline - Date.now())),
  ])
  const localNames = new Set((root ? skills.list(root) : []).map(s => s.name))
  const out = [], seen = new Set()
  for (const c of [...git, ...mc]) {
    if (!c || !skills.NAME_RE.test(c.name) || seen.has(c.name) || localNames.has(c.name)) continue
    seen.add(c.name)
    out.push(c)
  }
  return out
}

// Search the online libraries for skills relevant to the task. Returns ranked hits (not yet installed).
const match = async (query, { root = null, timeoutMs: ms = timeoutMs(), k = 3 } = {}) => {
  const q = String(query || '').trim()
  if (!enabled() || !q) return []
  const list = await candidates(root, { timeoutMs: ms })
  if (!list.length) return []
  let ranked = await router.rank(list, q, { k: 5, minCos: 0.18, minKw: 2 })
  // ignore very weak meaning-only matches: an online skill should not hijack an unrelated request
  ranked = ranked.filter(r => (r.cos != null && r.cos >= 0.24) || r.kw >= 2)
  return ranked.slice(0, k)
}

// Download a hit (GitHub raw SKILL.md or MCP prompt/resource) into the global online cache so load_skill can read it.
const ensure = async (hit, { root = null, timeoutMs: ms = 10000 } = {}) => {
  if (!hit || !skills.NAME_RE.test(hit.name)) return null
  const dir = path.join(skills.onlineDir(), hit.name), file = path.join(dir, 'SKILL.md')
  if (fs.existsSync(file)) return { name: hit.name, description: hit.description, source: 'online' }
  let body = ''
  if (hit.source === 'mcp') {
    body = await mcp.readSkill(hit.origin, { root, timeoutMs: ms }).catch(() => '')
  } else {
    const txt = await raceTimeout(fetchText(rawUrl(hit.repo, hit.ref, hit.path), ms), ms, '').catch(() => '')
    const parsed = txt ? skills.parse(txt) : null
    body = parsed?.body || ''
  }
  body = String(body || '').trim().slice(0, 12000)
  if (body.length < 30) return null
  const description = skills.collapse(hit.description || '').slice(0, 300)
  if (description.length < 15) return null
  const trig = (hit.triggers || []).join(', ')
  const origin = hit.source === 'mcp'
    ? `mcp:${hit.origin.server}/${hit.origin.prompt || hit.origin.uri}`
    : `${hit.repo}/${hit.path}`
  const md = `---\nname: ${hit.name}\ndescription: ${description}\n${trig ? `triggers: ${trig}\n` : ''}origin: ${origin}\n---\n\n${body}\n`
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, md, 'utf-8') } catch { return null }
  return { name: hit.name, description, source: 'online' }
}

// Search + install top hits (used by the agent's find_skill tool and the automatic router fallback).
const find = async (query, { root = null, timeoutMs: ms = timeoutMs(), k = 4 } = {}) => {
  const hits = await match(query, { root, timeoutMs: ms, k })
  const out = []
  for (const h of hits) {
    let installed = false
    try { installed = !!(await ensure(h, { root, timeoutMs: ms })) } catch { installed = false }
    out.push({ name: h.name, description: h.description, source: 'online', origin: h.source === 'mcp' ? `mcp:${h.origin.server}` : `${h.repo}/${h.path}`, score: Math.round(h.score * 100) / 100, cos: h.cos == null ? null : Math.round(h.cos * 100) / 100, installed })
  }
  return out
}

// load_skill fallback: exact name or closest online match by name, installed into the online cache.
const loadByName = async (root, name, { timeoutMs: ms = timeoutMs() } = {}) => {
  const n = String(name || '').trim().toLowerCase()
  if (!skills.NAME_RE.test(n) || !enabled()) return null
  const existing = skills.load(root, n)
  if (existing) return existing
  let list = await candidates(root, { timeoutMs: ms })
  let hit = list.find(x => x.name === n)
  if (!hit) {
    const ranked = await router.rank(list, n.replace(/-/g, ' '), { k: 3, minCos: 0.28, minKw: 2 })
    hit = ranked.find(r => r.name === n) || null
  }
  if (!hit) return null
  const installed = await ensure(hit, { root, timeoutMs: ms }).catch(() => null)
  if (!installed) return null
  return skills.load(root, n)
}

// Background refresh at the start of a Copilot run (so the first automatic online lookup is already cached).
const prewarm = (root) => {
  if (!enabled()) return
  for (const s of sources()) refreshRepo(s).catch(() => {})
  if (root && mcp.enabled()) mcp.skillsFor(root).catch(() => {})
}

const _reset = () => { INDEX.clear(); FLIGHT.clear(); BACKOFF.clear() }

module.exports = { enabled, sources, parseSource, candidates, match, ensure, find, loadByName, prewarm, timeoutMs, _reset }
