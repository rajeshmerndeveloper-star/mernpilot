// services/copilot/semantic.js — hybrid code search for Copilot: keyword (BM25) + meaning (local embeddings).
// 100% local: reuses the @xenova/transformers MiniLM model already loaded by services/rag.js (no API key, no network).
// Speed on an 8 GB laptop: ONE small "file card" vector per source file (not per chunk), cached per project root;
// only new/changed files are re-embedded. BM25 picks exact hits, the card vectors add meaning-based file ranking.
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const rag = require('../rag')
const { rank } = require('./search')

const IGNORE = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.cache', '.mernpilot', '.vscode', '.idea', 'venv', '__pycache__', 'target', 'vendor'])
const CODE_EXT = /\.(js|jsx|ts|tsx|mjs|cjs|vue|svelte|py|java|cs|go|rb|php)$/i
const SKIP_NAME = /\.(min|bundle|chunk)\.\w+$|\.d\.ts$/i
const MAX_FILES = 300, MAX_READ = 60 * 1024, SNIP_LINES = 26
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex')
const toPosix = (p) => String(p).split(path.sep).join('/')

const readVia = (env, abs) => {
  if (env?.overlay?.has(abs)) return env.overlay.get(abs)
  try {
    const st = fs.statSync(abs)
    if (st.size > MAX_READ) return null
    return fs.readFileSync(abs, 'utf-8')
  } catch { return null }
}

// Walk source files under start. Skips deps, build output, minified bundles and secrets.
function* walkSource(env, start, limit = MAX_FILES) {
  let n = 0
  const stack = [start]
  while (stack.length && n < limit) {
    const dir = stack.pop()
    let items; try { items = fs.readdirSync(dir, { withFileTypes: true }) } catch { continue }
    items.sort((a, b) => a.name.localeCompare(b.name))
    for (const it of items) {
      if (it.isSymbolicLink()) continue
      const p = path.join(dir, it.name)
      if (it.isDirectory()) { if (!IGNORE.has(it.name)) stack.push(p) }
      else if (CODE_EXT.test(it.name) && !SKIP_NAME.test(it.name)) { if (++n > limit) return; yield p }
    }
  }
}

// A short "what is this file about" card: doc comments + declarations + routes, capped so MiniLM sees it all.
const DECL = /^(export\s|module\.exports|exports\.|(?:async\s+)?function\s*\*?\s|class\s|abstract\s+class\s|(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*(?:async\s*)?(?:\(|function\b)|\(?\s*(?:req|request)\s*,\s*(?:res|response)\b|(?:router|app|server)\.(?:get|post|put|patch|delete|all|use)\(|import\s|const\s+[A-Za-z_$][\w$]*\s*=\s*require\(|def\s|class\s)/
const cardOf = (rel, text) => {
  const keep = []
  let doc = 0
  for (const raw of String(text).replace(/\r\n/g, '\n').split('\n')) {
    const t = raw.trim()
    if (!t) continue
    if (/^(\/\/|\/\*|\*|#)/.test(t)) { if (doc++ < 3) keep.push(t.slice(0, 120)); continue }
    if (DECL.test(t)) keep.push(t.slice(0, 130))
    if (keep.length >= 14) break
  }
  return `${rel}\n${keep.join('\n')}`.slice(0, 560)
}

// root -> { files: Map<rel, { abs, hash, overlay, card, vec, text }> }
const CACHE = new Map()

// ── on-disk vector cache: a project's cards are embedded once, then reused after restarts ──
// (~0.5 MB per project; stored under ~/.mernpilot/cache or MERNPILOT_HOME; only changed files re-embed)
const HOMEDIR = process.env.MERNPILOT_HOME || path.join(os.homedir(), '.mernpilot')
const CACHE_DIR = path.join(HOMEDIR, 'cache')
const diskPath = (root) => path.join(CACHE_DIR, `sem-${hash(root).slice(0, 16)}.json`)
const DISK = new Map()
const loadDisk = (root) => {
  if (DISK.has(root)) return DISK.get(root)
  const rec = { vectors: new Map(), loaded: false }
  try {
    const j = JSON.parse(fs.readFileSync(diskPath(root), 'utf-8'))
    if (j && j.v === 1 && j.vectors) for (const [k, arr] of Object.entries(j.vectors)) if (Array.isArray(arr) && arr.length) rec.vectors.set(k, arr)
  } catch { /* first run */ }
  rec.loaded = true; DISK.set(root, rec)
  return rec
}
const saveDisk = (root) => {
  const rec = DISK.get(root); if (!rec) return
  try {
    const obj = {}
    let keys = [...rec.vectors.keys()]
    if (keys.length > 6000) keys = keys.slice(-6000)
    for (const k of keys) obj[k] = rec.vectors.get(k)
    fs.mkdirSync(CACHE_DIR, { recursive: true })
    fs.writeFileSync(diskPath(root), JSON.stringify({ v: 1, vectors: obj }))
  } catch { /* cache is best-effort */ }
}

const ensureIndex = async (env, root) => {
  let idx = CACHE.get(root)
  if (!idx) { idx = { files: new Map() }; CACHE.set(root, idx) }
  const disk = loadDisk(root)
  const seen = new Set()
  const todo = []
  for (const abs of walkSource(env, root)) {
    const rel = toPosix(path.relative(root, abs))
    seen.add(rel)
    const text = readVia(env, abs)
    if (text == null) continue
    const overlay = env?.overlay?.has(abs) ? 1 : 0
    const h = hash(text)
    const prev = idx.files.get(rel)
    if (prev && prev.hash === h && prev.overlay === overlay) continue
    const card = cardOf(rel, text)
    const chash = hash(card)
    const entry = { abs, hash: h, overlay, card, chash, vec: disk.vectors.get(chash) || null, text }
    idx.files.set(rel, entry)
    if (!entry.vec) todo.push(entry)
  }
  for (const rel of [...idx.files.keys()]) if (!seen.has(rel)) idx.files.delete(rel)
  let embedError = null
  if (todo.length) {
    // Adaptive batching: if embedding is slow on this machine, keep batches small so the server stays responsive.
    const t0 = Date.now()
    try {
      const first = todo.slice(0, 12)
      const vecs = await rag.embedBatch(first.map(e => e.card))
      first.forEach((e, i) => { e.vec = vecs[i] })
      const per = (Date.now() - t0) / Math.max(1, first.length)
      const batch = per < 70 ? 24 : per < 140 ? 12 : 6
      for (let i = first.length; i < todo.length; i += batch) {
        const part = todo.slice(i, i + batch)
        const vs = await rag.embedBatch(part.map(e => e.card))
        part.forEach((e, j) => { e.vec = vs[j] })
        await new Promise(r => setImmediate(r))
      }
      for (const e of todo) if (e.vec) disk.vectors.set(e.chash, e.vec.length === 384 ? e.vec.map(x => Math.round(x * 1e4) / 1e4) : e.vec)
      saveDisk(root)
    } catch (e) {
      embedError = e.message
      for (const e of todo) if (!e.vec) e.vec = undefined
    }
  }
  const docs = []
  for (const [rel, f] of idx.files) if (f.vec) docs.push(f)
  return { docs, embedError }
}

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }

// Background warm-up (called when a Copilot run starts) so the first semantic search does not wait for the build.
const WARM = new Map()
const warm = (root) => {
  const r = path.resolve(root)
  if (WARM.has(r)) return WARM.get(r)
  const p = ensureIndex({ root: r }, r).catch(() => {}).finally(() => WARM.delete(r))
  WARM.set(r, p)
  return p
}

// Pick the most relevant SNIP_LINES window of a file for the query terms (falls back to the top of the file).
const bestWindow = (text, qTerms) => {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n')
  if (lines.length <= SNIP_LINES) return { start: 1, end: lines.length, lines }
  const low = lines.map(l => l.toLowerCase())
  let best = 0, bestStart = 0
  for (let s = 0; s <= Math.max(0, lines.length - SNIP_LINES); s += 6) {
    let sc = 0
    for (let i = s; i < Math.min(lines.length, s + SNIP_LINES); i++) for (const t of qTerms) if (low[i].includes(t)) sc++
    if (sc > best) { best = sc; bestStart = s }
    if (lines.length - SNIP_LINES - s < 6) break
  }
  if (!best) { // no keyword hit in the body: show the first meaningful lines (skip leading blanks/imports when possible)
    let s = 0; while (s < lines.length && !lines[s].trim()) s++
    bestStart = s
  }
  return { start: bestStart + 1, end: Math.min(lines.length, bestStart + SNIP_LINES), lines: lines.slice(bestStart, bestStart + SNIP_LINES) }
}

// Hybrid search: BM25 over full file text + cosine similarity over file cards. Returns best files with a snippet.
const search = async (env, query, { k = 7 } = {}) => {
  const root = path.resolve(env.root)
  const q = String(query || '').trim()
  if (!q) return { hits: [], error: null }
  if (WARM.has(root)) { try { await WARM.get(root) } catch { /* warm-up is best-effort */ } }
  const { docs, embedError } = await ensureIndex(env, root)
  if (!docs.length) return { hits: [], error: embedError || 'No source files found' }
  let qVec = null
  try { qVec = await rag.embedText(q) } catch { qVec = null }
  const bm = new Map(rank(docs.map(d => ({ key: d.abs, text: d.card + '\n' + d.text })), q, { k: docs.length }).map(d => [d.key, d.score]))
  const maxBm = Math.max(0, ...bm.values()) || 1
  const qTerms = [...new Set(String(q).toLowerCase().match(/[a-z0-9_]{3,}/g) || [])].slice(0, 14)
  const scored = docs.map(d => {
    const cos = qVec && d.vec ? dot(qVec, d.vec) : 0
    const kw = (bm.get(d.abs) || 0) / maxBm
    return { d, cos, kw, score: qVec && d.vec ? 0.7 * cos + 0.3 * kw : kw }
  }).filter(x => x.score > 0.04).sort((a, b) => b.score - a.score).slice(0, k)
  const hits = scored.map(x => {
    const w = bestWindow(x.d.text, qTerms)
    return {
      rel: toPosix(path.relative(root, x.d.abs)), score: x.score, cos: x.cos, kw: x.kw,
      start: w.start, end: w.end, text: `${toPosix(path.relative(root, x.d.abs))}\n${w.lines.join('\n')}`,
    }
  })
  return { hits, error: qVec ? null : (embedError || 'embedding model unavailable (keyword-only)') }
}

// Format semantic hits as compact path:line snippets for the agent observation.
const format = (hits, query) => {
  const terms = [...new Set(String(query).toLowerCase().match(/[a-z0-9_]{3,}/g) || [])]
  const lines = []
  for (const c of hits) {
    lines.push(`${c.rel}:${c.start}-${c.end}  (score ${c.score.toFixed(2)}${c.cos ? `, meaning ${c.cos.toFixed(2)}` : ''})`)
    const body = c.text.split('\n').slice(1)
    const picked = []
    for (let i = 0; i < body.length && picked.length < 3; i++) {
      const low = body[i].toLowerCase()
      if (terms.length && terms.some(t => low.includes(t)) && body[i].trim().length > 3) picked.push({ i, l: body[i] })
    }
    if (!picked.length) for (let i = 0; i < body.length && picked.length < 2; i++) if (body[i].trim().length > 3 && !/^\s*(import|const .*require\()/.test(body[i])) picked.push({ i, l: body[i] })
    for (const p of picked) lines.push(`  ${c.start + p.i}: ${p.l.trim().slice(0, 150)}`)
  }
  return lines.join('\n')
}

module.exports = { search, format, ensureIndex, warm, walkSource, cardOf, CACHE }
