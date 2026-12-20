// services/learn.js — Explain / Learn mode (Phase 3)
// Facts come from the scan (deterministic, no hallucination); the AI only narrates them.
//   facts()      stack, entry points, endpoints with real mount prefixes, models, reading order
//   trace()      "what happens when X" → UI → route → middleware → controller → model chain
//   briefing()   new-joiner onboarding doc
//   explain()    file/snippet at 3 levels
//   quiz()       questions grounded in the code

const fs = require('fs')
const path = require('path')

const toPosix = (p) => p.replace(/\\/g, '/')
const STOP = new Set('the a an and or of to in on for with what when how does do is are it its this that from into by at as be can i my me we you your user users flow happens happen after before click button page api request call calls get post put delete patch'.split(' '))
const clip = (s, n) => (s && s.length > n ? s.slice(0, n) + '\n/* …truncated… */' : s || '')

// ── index of the scan ────────────────────────────────────────────
const EXTS = ['', '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.json', '/index.js', '/index.jsx', '/index.ts', '/index.tsx']

const indexScan = (scan, root) => {
  const R = path.resolve(root)
  const files = (scan.files || []).map(f => ({ ...f, abs: path.resolve(f.path) }))
  const byAbs = new Map(files.map(f => [f.abs, f]))
  const rel = (abs) => toPosix(path.relative(R, abs))
  const resolve = (from, spec) => {
    if (!spec || !spec.startsWith('.')) return null
    const base = path.resolve(path.dirname(from), spec)
    for (const e of EXTS) if (byAbs.has(base + e)) return base + e
    return null
  }
  const imports = new Map(), importedBy = new Map()
  for (const f of files) {
    const out = [...new Set((f.imports || []).map(s => resolve(f.abs, s)).filter(Boolean))]
    imports.set(f.abs, out)
    for (const t of out) importedBy.set(t, [...(importedBy.get(t) || []), f.abs])
  }
  return { root: R, files, byAbs, rel, resolve, imports, importedBy }
}

// app.use('/api/x', require('./routes/x'))  or  app.use('/api/x', xRoutes) with const xRoutes = require(...)
const mountPrefixes = async (idx) => {
  const direct = new Map() // target abs -> [{from, prefix}]
  for (const f of idx.files) {
    if (!(f.routes || []).some(r => r.method === 'USE')) continue
    let code = ''
    try { code = await fs.promises.readFile(f.abs, 'utf-8') } catch { continue }
    const vars = {}
    for (const m of code.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*require\(\s*['"`]([^'"`]+)['"`]\s*\)/g)) vars[m[1]] = m[2]
    for (const m of code.matchAll(/import\s+(\w+)\s+from\s+['"`]([^'"`]+)['"`]/g)) vars[m[1]] = m[2]
    const add = (prefix, spec) => {
      const t = idx.resolve(f.abs, spec)
      if (t) direct.set(t, [...(direct.get(t) || []), { from: f.abs, prefix }])
    }
    for (const m of code.matchAll(/\.use\(\s*['"`](\/[^'"`]*)['"`]\s*,\s*(?:[\w.]+\s*,\s*)*require\(\s*['"`]([^'"`]+)['"`]\s*\)/g)) add(m[1], m[2])
    for (const m of code.matchAll(/\.use\(\s*['"`](\/[^'"`]*)['"`]\s*,\s*(?:[\w.]+\s*,\s*)*(\w+)\s*\)/g)) if (vars[m[2]]) add(m[1], vars[m[2]])
  }
  const full = (abs, depth = 0) => {
    const ds = direct.get(abs)
    if (!ds || depth > 3) return ''
    const d = ds[0]
    return (depth < 3 ? full(d.from, depth + 1) : '') + d.prefix
  }
  return (abs) => full(abs).replace(/\/+$/, '')
}

const joinPath = (a, b) => ('/' + (a || '') + '/' + (b || '')).replace(/\/+/g, '/').replace(/(.)\/$/, '$1')

const endpointsOf = async (idx) => {
  const prefixOf = await mountPrefixes(idx)
  const eps = []
  for (const f of idx.files) {
    if (/\.(jsx|tsx)$/i.test(f.abs)) continue            // React files are callers, never servers
    if (f.type !== 'route' && !(f.routes || []).some(r => r.method !== 'USE')) continue
    const prefix = prefixOf(f.abs)
    for (const r of f.routes || []) {
      if (r.method === 'USE') continue
      // the scanner's route regex also matches axios.post('/x') in frontend code — skip those
      if ((f.apiCalls || []).some(c => c.url === r.path && c.method === r.method)) continue
      eps.push({ method: r.method, path: joinPath(prefix, r.path), routeFile: f.abs })
    }
  }
  return eps
}

// ── frontend ↔ endpoint matching ─────────────────────────────────
const segs = (u) => u.replace(/^https?:\/\/[^/]+/, '').split('?')[0].replace(/\$\{[^}]*\}/g, ':x').split('/').filter(Boolean)
const urlMatches = (endpointPath, callUrl) => {
  const e = segs(endpointPath)
  for (const c of [segs(callUrl), segs('/api' + (callUrl.startsWith('/') ? '' : '/') + callUrl)]) {
    if (c.length !== e.length) continue
    if (e.every((s, i) => s.startsWith(':') || c[i].startsWith(':') || s === c[i])) return true
  }
  return false
}

const callersOf = (idx, ep) => {
  const out = []
  for (const f of idx.files) for (const c of f.apiCalls || []) {
    if (urlMatches(ep.path, c.url) && (!c.method || c.method === ep.method)) out.push({ file: f.abs, call: c })
  }
  return out
}

// ── trace ────────────────────────────────────────────────────────
const tokenize = (q) => [...new Set((q.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) || []).filter(w => !STOP.has(w)))]
const has = (hay, tok) => hay.includes(tok) || (tok.endsWith('s') && hay.includes(tok.slice(0, -1))) || hay.includes(tok + 's')

const buildChain = (idx, ep, eps) => {
  const steps = []
  const push = (role, abs, detail) => { if (!steps.some(s => s.file === idx.rel(abs) && s.role === role)) steps.push({ role, file: idx.rel(abs), abs, detail }) }
  const callers = callersOf(idx, ep).slice(0, 2)
  callers.forEach(c => push('ui', c.file, `${c.call.method} ${c.call.url}`))
  const rf = idx.byAbs.get(ep.routeFile)
  push('route', ep.routeFile, `${ep.method} ${ep.path}`)
  const deps = (abs) => (idx.imports.get(abs) || []).map(a => idx.byAbs.get(a)).filter(Boolean)
  deps(ep.routeFile).filter(f => f.type === 'middleware').forEach(f => push('middleware', f.abs, (f.functions || []).slice(0, 4).join(', ')))
  const ctrls = deps(ep.routeFile).filter(f => f.type === 'controller')
  ctrls.forEach(f => push('controller', f.abs, (f.functions || []).slice(0, 8).join(', ')))
  const down = ctrls.length ? ctrls : deps(ep.routeFile).filter(f => f.type === 'service')
  down.forEach(c => deps(c.abs).forEach(f => {
    if (f.type === 'service') push('service', f.abs, (f.functions || []).slice(0, 6).join(', '))
    if (f.type === 'model') push('model', f.abs, (f.models || []).map(m => `${m.name}(${(m.fields || []).map(x => x.name).slice(0, 6).join(', ')})`).join('; '))
  }))
  return { endpoint: `${ep.method} ${ep.path}`, steps }
}

const traceFlow = async ({ idx, query, deps }) => {
  const eps = await endpointsOf(idx)
  const toks = tokenize(query)
  const explicit = (query.match(/\/[\w\-/:.]+/g) || []).map(s => s.toLowerCase())
  const verbs = (query.match(/\b(get|post|put|patch|delete)\b/gi) || []).map(s => s.toUpperCase())
  const scored = eps.map(ep => {
    const hay = (ep.path + ' ' + path.basename(ep.routeFile)).toLowerCase()
    let s = 0
    toks.forEach(t => { if (has(hay, t)) s += 3 })
    explicit.forEach(e => { if (ep.path.toLowerCase().includes(e)) s += 10 })
    if (verbs.includes(ep.method)) s += 2
    callersOf(idx, ep).forEach(c => { const n = (path.basename(c.file) + ' ' + (idx.byAbs.get(c.file)?.components || []).join(' ')).toLowerCase(); toks.forEach(t => { if (has(n, t)) s += 2 }) })
    const ctrl = (idx.imports.get(ep.routeFile) || []).map(a => path.basename(a).toLowerCase()).join(' ')
    toks.forEach(t => { if (has(ctrl, t)) s += 1 })
    return { ep, s }
  }).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 2)

  const chains = scored.map(x => buildChain(idx, x.ep, eps))
  let related = []
  if (!chains.length) { // nothing matched an endpoint: fall back to files whose names/functions match
    related = idx.files.map(f => {
      const hay = (f.name + ' ' + (f.functions || []).join(' ') + ' ' + (f.components || []).join(' ')).toLowerCase()
      return { f, s: toks.reduce((a, t) => a + (has(hay, t) ? 1 : 0), 0) }
    }).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 5).map(x => x.f)
    if (!related.length) return { chains: [], narrative: '', found: false }
  }
  const chainFiles = chains.length ? [...new Map(chains.flatMap(c => c.steps).map(s => [s.abs, s])).values()].slice(0, 7) : related.map(f => ({ abs: f.abs, file: idx.rel(f.abs), role: f.type, detail: '' }))
  let used = 0, code = ''
  for (const s of chainFiles) {
    let c = ''; try { c = clip(fs.readFileSync(s.abs, 'utf-8'), 3500) } catch { continue }
    if (used + c.length > 15000) continue
    used += c.length; code += `\n--- ${s.file} (${s.role}) ---\n${c}\n`
  }
  const narrative = await deps.ai({
    messages: [
      { role: 'system', content: 'You are a patient senior MERN engineer onboarding a developer who is new to this codebase and its business domain. Explain ONLY what the provided code shows. If something is not visible in the code, say "not visible in the code" instead of guessing.' },
      { role: 'user', content: `QUESTION: ${query}\n\nDETECTED FLOW (from static analysis):\n${chains.map(c => `${c.endpoint}\n${c.steps.map((s, i) => `  ${i + 1}. [${s.role}] ${s.file}${s.detail ? ' — ' + s.detail : ''}`).join('\n')}`).join('\n') || '(no endpoint matched; related files below)'}\n\nCODE:\n${code}\n
Answer in markdown:
## What happens, step by step
(numbered; each step names the file and function, and says what data goes in/out)
## Data & validation
(what is read/written in MongoDB, what is validated, how auth is checked)
## What can go wrong
(failure paths you can see in the code)
## Before you change this flow, check
(3-5 concrete things)` },
    ], maxTokens: 1800, temperature: 0.2, quality: 'smart',
  })
  return { chains: chains.map(c => ({ endpoint: c.endpoint, steps: c.steps.map(({ abs, ...s }) => s) })), narrative, found: true }
}

// ── facts ────────────────────────────────────────────────────────
const LABELS = { express: 'Express', mongoose: 'Mongoose/MongoDB', react: 'React', vite: 'Vite', next: 'Next.js', vue: 'Vue', redux: 'Redux', '@reduxjs/toolkit': 'Redux Toolkit', zustand: 'Zustand', '@tanstack/react-query': 'TanStack Query', axios: 'Axios', jsonwebtoken: 'JWT auth', bcryptjs: 'bcrypt', bcrypt: 'bcrypt', 'socket.io': 'Socket.IO', ws: 'WebSocket', jest: 'Jest', vitest: 'Vitest', tailwindcss: 'Tailwind', typescript: 'TypeScript', passport: 'Passport', multer: 'file uploads (multer)', nodemailer: 'email (nodemailer)', stripe: 'Stripe', razorpay: 'Razorpay', redis: 'Redis', bull: 'Bull queues', graphql: 'GraphQL', prisma: 'Prisma', sequelize: 'Sequelize', pg: 'PostgreSQL', mysql2: 'MySQL', 'react-router-dom': 'React Router', formik: 'Formik', 'react-hook-form': 'React Hook Form', mongodb: 'MongoDB driver' }

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf-8')) } catch { return null } }

const factsFor = async (idx) => {
  const dirs = [idx.root, path.join(idx.root, 'backend'), path.join(idx.root, 'frontend'), path.join(idx.root, 'client'), path.join(idx.root, 'server')]
  const stack = new Set(), scripts = []
  for (const d of dirs) {
    const pj = readJson(path.join(d, 'package.json'))
    if (!pj) continue
    Object.keys({ ...pj.dependencies, ...pj.devDependencies }).forEach(k => LABELS[k] && stack.add(LABELS[k]))
    const s = Object.entries(pj.scripts || {}).filter(([k]) => ['dev', 'start', 'build', 'test'].includes(k)).map(([k, v]) => `${k}: ${v}`)
    if (s.length) scripts.push({ dir: toPosix(path.relative(idx.root, d)) || '.', scripts: s })
  }
  const eps = await endpointsOf(idx)
  const endpoints = eps.map(e => ({ method: e.method, path: e.path, file: idx.rel(e.routeFile), callers: callersOf(idx, e).slice(0, 3).map(c => idx.rel(c.file)) }))
  const models = idx.files.filter(f => (f.models || []).length).flatMap(f => f.models.map(m => ({ name: m.name, file: idx.rel(f.abs), fields: (m.fields || []).map(x => `${x.name}:${x.type}`) })))
  const inDeg = (f) => (idx.importedBy.get(f.abs) || []).length
  const entries = idx.files.filter(f => /^(server|app|index|main)\.(js|jsx|ts|tsx)$/i.test(f.name) || /^App\.(jsx|tsx|js)$/.test(f.name))
  const order = []
  const add = (f, why) => { if (f && !order.some(o => o.file === idx.rel(f.abs))) order.push({ file: idx.rel(f.abs), role: f.type, why }) }
  entries.sort((a, b) => a.abs.length - b.abs.length).slice(0, 4).forEach(f => add(f, 'entry point — start here'))
  const epCount = (f) => eps.filter(e => e.routeFile === f.abs).length
  idx.files.filter(f => f.type === 'route').sort((a, b) => epCount(b) - epCount(a)).slice(0, 3).forEach(f => add(f, `defines ${epCount(f)} endpoint(s)`))
  idx.files.filter(f => f.type === 'controller').sort((a, b) => (b.functions || []).length - (a.functions || []).length).slice(0, 2).forEach(f => add(f, 'business logic for the endpoints'))
  idx.files.filter(f => f.type === 'model').slice(0, 3).forEach(f => add(f, `data shape: ${(f.models || []).map(m => m.name).join(', ')}`))
  idx.files.filter(f => ['page', 'component', 'context', 'hook'].includes(f.type)).sort((a, b) => inDeg(b) - inDeg(a)).slice(0, 3).forEach(f => add(f, `used by ${inDeg(f)} other file(s)`))
  idx.files.filter(f => inDeg(f) >= 3).sort((a, b) => inDeg(b) - inDeg(a)).slice(0, 3).forEach(f => add(f, `shared — imported by ${inDeg(f)} files`))
  const countBy = (t) => idx.files.filter(f => f.type === t).length
  let readme = ''
  for (const n of ['README.md', 'readme.md', 'Readme.md']) { try { readme = fs.readFileSync(path.join(idx.root, n), 'utf-8'); break } catch {} }
  return {
    stack: [...stack], scripts, endpoints, models, readingOrder: order.slice(0, 14),
    counts: { files: idx.files.length, routes: countBy('route'), controllers: countBy('controller'), models: countBy('model'), pages: countBy('page'), components: countBy('component') },
    files: idx.files.map(f => ({ path: f.abs, rel: idx.rel(f.abs), type: f.type })).sort((a, b) => a.rel.localeCompare(b.rel)),
    readmeExcerpt: clip(readme, 2500),
  }
}

// ── briefing ─────────────────────────────────────────────────────
const SAFE = 'Use ONLY the facts given. If something cannot be determined from them, write "unclear from the code" — never invent business rules.'

const makeBriefing = async ({ idx, project, deps }) => {
  const f = await factsFor(idx)
  const key = (abs, n = 2200) => { try { return clip(fs.readFileSync(abs, 'utf-8'), n) } catch { return '' } }
  const entryCode = f.readingOrder.filter(o => o.why.startsWith('entry')).slice(0, 2).map(o => `--- ${o.file} ---\n${key(path.join(idx.root, o.file))}`).join('\n')
  return deps.ai({
    messages: [
      { role: 'system', content: `You write onboarding briefings for a developer who is new to this project AND its business domain. Plain words, short sentences. ${SAFE}` },
      { role: 'user', content: `PROJECT: ${project.name}\nSTACK: ${f.stack.join(', ') || 'unknown'}\nCOUNTS: ${JSON.stringify(f.counts)}\nSCRIPTS: ${JSON.stringify(f.scripts)}\n
ENDPOINTS:\n${f.endpoints.slice(0, 60).map(e => `${e.method} ${e.path}  (${e.file})${e.callers.length ? ' ← ' + e.callers.join(', ') : ''}`).join('\n') || 'none detected'}\n
MODELS:\n${f.models.map(m => `${m.name} [${m.file}]: ${m.fields.join(', ')}`).join('\n') || 'none detected'}\n
README EXCERPT:\n${f.readmeExcerpt || '(none)'}\n\nENTRY CODE:\n${entryCode}\n
Write markdown with exactly these sections:
## What this application does
(3-5 lines; say how sure you are)
## How it is built
(layers, where the server starts, how the frontend talks to it)
## Main flows
(3-5 flows as "User does X → UI file → endpoint → controller → model")
## Data model in business words
(each model: what real-world thing it is, key fields; mark guesses)
## How to run it
(only from SCRIPTS/README; else say what is missing)
## Things the code can't tell you
(5-8 concrete questions to ask the team on day one)` },
    ], maxTokens: 2200, temperature: 0.25, quality: 'smart',
  })
}

// ── explain ──────────────────────────────────────────────────────
const LEVELS = {
  simple: 'LEVEL: simple. Explain to a developer who knows basic JavaScript but not this domain. Use one everyday analogy. Define every technical or business word the first time. Max ~25 lines.',
  standard: 'LEVEL: standard. Cover purpose, a walkthrough by section, inputs/outputs, dependencies, and gotchas.',
  deep: 'LEVEL: deep. Walk through every important block in order, explain edge cases, failure modes, security and performance implications, and what to verify before changing it.',
}

const explainCode = async ({ idx, abs, snippet, level = 'standard', deps }) => {
  const f = abs ? idx.byAbs.get(path.resolve(abs)) : null
  let code = snippet || ''
  if (!code && abs) code = fs.readFileSync(abs, 'utf-8')
  if (!code.trim()) throw new Error('Nothing to explain — pick a file or paste a snippet.')
  const names = (list) => list.map(a => idx.rel(a)).slice(0, 8).join(', ') || 'none'
  const ctx = f ? `FILE: ${idx.rel(f.abs)} [${f.type}]\nIMPORTS: ${names(idx.imports.get(f.abs) || [])}\nUSED BY: ${names(idx.importedBy.get(f.abs) || [])}\n${f.routes?.length ? 'ROUTES: ' + f.routes.map(r => `${r.method} ${r.path}`).join(', ') + '\n' : ''}` : ''
  return deps.ai({
    messages: [
      { role: 'system', content: `You are a patient senior MERN engineer explaining code to someone new to this codebase and domain. ${SAFE}` },
      { role: 'user', content: `${LEVELS[level] || LEVELS.standard}\n\n${ctx}\n${snippet ? 'SELECTED SNIPPET' : 'CODE'}:\n\`\`\`\n${clip(code, 9000)}\n\`\`\`\n
Markdown sections:
## In one sentence
## ${level === 'deep' ? 'Detailed walkthrough' : 'How it works'}
## Words you need to know
## Where it connects
## Watch out for
## Ask your team
(2-3 questions this code cannot answer)` },
    ], maxTokens: level === 'deep' ? 2400 : 1500, temperature: 0.2, quality: 'smart',
  })
}

// Short popup explanation for a selected snippet (editor "Learning Mode")
const explainSnippet = async ({ idx, abs, snippet, deps }) => {
  const f = abs ? idx.byAbs.get(path.resolve(abs)) : null
  const names = (list) => list.map(a => idx.rel(a)).slice(0, 6).join(', ') || 'none'
  const ctx = f ? `File: ${idx.rel(f.abs)} (${f.type}). Imports: ${names(idx.imports.get(f.abs) || [])}. Used by: ${names(idx.importedBy.get(f.abs) || [])}.` : ''
  return deps.ai({
    messages: [
      { role: 'system', content: `You explain code to a developer who is new to this codebase and its business domain. Plain words. ${SAFE}` },
      { role: 'user', content: `${ctx}\n\nSelected code:\n\`\`\`\n${clip(snippet, 3000)}\n\`\`\`\n\nIn at most 6 short lines: what it does, why it is probably there, and one thing to watch out for. No headings.` },
    ], maxTokens: 450, temperature: 0.2, quality: 'fast',
  })
}

// ── quiz ─────────────────────────────────────────────────────────
const parseQuiz = (text) => {
  const out = []
  for (const m of (text || '').matchAll(/###\s*Q\d+\s*\n([\s\S]*?)(?=\n###\s*Q\d+|$)/g)) {
    const body = m[1].trim()
    const opts = [...body.matchAll(/^\s*([A-D])[).:]\s*(.+)$/gm)].map(x => ({ id: x[1], text: x[2].trim() }))
    const ans = (body.match(/^\s*ANSWER:\s*([A-D])/mi) || [])[1]
    const why = (body.match(/^\s*WHY:\s*([\s\S]*)$/mi) || [])[1]?.trim() || ''
    const q = body.split(/\n\s*A[).:]/)[0].trim()
    if (!q || opts.length !== 4 || !ans) continue
    // shuffle so the right answer isn't always the same letter
    const correct = opts.find(o => o.id === ans).text
    for (let i = opts.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [opts[i], opts[j]] = [opts[j], opts[i]] }
    const options = opts.map((o, i) => ({ id: 'ABCD'[i], text: o.text }))
    out.push({ question: q, options, answer: options.find(o => o.text === correct).id, why })
  }
  return out
}

const makeQuiz = async ({ idx, topic, count = 6, deps }) => {
  let ctxText = ''
  if (topic && topic.trim()) {
    const t = await traceFlow({ idx, query: topic, deps: { ai: async () => '' } }).catch(() => null)
    const files = (t?.chains || []).flatMap(c => c.steps.map(s => s.file))
    const rels = files.length ? [...new Set(files)] : idx.files.filter(f => tokenize(topic).some(k => has((f.name + ' ' + (f.functions || []).join(' ')).toLowerCase(), k))).slice(0, 4).map(f => idx.rel(f.abs))
    for (const r of rels.slice(0, 5)) { try { ctxText += `\n--- ${r} ---\n${clip(fs.readFileSync(path.join(idx.root, r), 'utf-8'), 3000)}\n` } catch {} }
  }
  if (!ctxText) {
    const f = await factsFor(idx)
    ctxText = `STACK: ${f.stack.join(', ')}\nENDPOINTS:\n${f.endpoints.slice(0, 30).map(e => `${e.method} ${e.path} (${e.file})`).join('\n')}\nMODELS:\n${f.models.map(m => `${m.name}: ${m.fields.join(', ')}`).join('\n')}\nREADING ORDER:\n${f.readingOrder.map(o => `${o.file} — ${o.why}`).join('\n')}`
  }
  const n = Math.min(Math.max(+count || 6, 3), 10)
  let questions = []
  for (let attempt = 0; attempt < 2 && questions.length < 3; attempt++) {
    const raw = await deps.ai({
      messages: [
        { role: 'system', content: `You create quizzes that check whether a new developer truly understands THIS codebase. Every question must be answerable from the provided code/facts only (where is X, what happens if Y, why is Z needed, what breaks if W is removed). Exactly one option is correct; wrong options must be plausible. No trick questions.` },
        { role: 'user', content: `Write ${n} multiple-choice questions${topic ? ` about: ${topic}` : ''}.\n\n${ctxText}\n\nUse EXACTLY this format for each question and nothing else:\n### Q1\nQuestion text\nA) option\nB) option\nC) option\nD) option\nANSWER: B\nWHY: one or two sentences, mention the file` },
      ], maxTokens: 2600, temperature: 0.4, quality: 'smart',
    })
    questions = parseQuiz(raw)
  }
  if (questions.length < 3) throw new Error('The model could not produce a valid quiz. Try again or pick a more specific topic.')
  return questions.slice(0, n)
}

module.exports = { buildChain, callersOf, explainSnippet, indexScan, endpointsOf, factsFor, traceFlow, makeBriefing, explainCode, makeQuiz, parseQuiz, urlMatches, tokenize }
