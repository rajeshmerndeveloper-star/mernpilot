// services/brain.js — "project brain": what makes AI output fit THIS codebase.
//  • conventions(): deterministic style facts extracted from the real code (no AI, no guessing)
//  • contextFor(): picks the files that matter for a request (mentions, focus file, name/function hits, 1-hop neighbours)
//  • suggest(): concrete next tasks found by static checks, each with a ready-to-run prompt
const fs = require('fs')
const path = require('path')
const learn = require('./learn')

const toPosix = (p) => p.replace(/\\/g, '/')
const read = (abs, max = 200000) => { try { return fs.readFileSync(abs, 'utf-8').slice(0, max) } catch { return '' } }
const readJson = (abs) => { try { return JSON.parse(fs.readFileSync(abs, 'utf-8')) } catch { return null } }
const isFront = (f) => /\.(jsx|tsx)$/i.test(f.abs) || ['component', 'page', 'hook', 'context'].includes(f.type)

const depsOf = (root) => {
  const all = {}
  for (const d of ['', 'backend', 'server', 'api', 'frontend', 'client', 'web'])
    Object.assign(all, readJson(path.join(root, d, 'package.json'))?.dependencies, readJson(path.join(root, d, 'package.json'))?.devDependencies)
  return all
}

// ── conventions ──────────────────────────────────────────────────
const conventions = (idx) => {
  const root = idx.root, deps = depsOf(root)
  const back = idx.files.filter(f => !isFront(f) && /\.(js|mjs|cjs|ts)$/i.test(f.abs) && !/node_modules/.test(f.abs))
  const ctrls = back.filter(f => f.type === 'controller').slice(0, 30)
  const routes = back.filter(f => f.type === 'route').slice(0, 30)
  const lines = []

  const esm = back.filter(f => /^\s*import\s.+from\s/m.test(read(f.abs, 4000))).length
  const cjs = back.filter(f => /\brequire\(/.test(read(f.abs, 4000))).length
  if (back.length) lines.push(`Backend modules: ${esm > cjs ? 'ES modules (import/export)' : 'CommonJS (require/module.exports)'}.`)

  const src = ctrls.map(f => read(f.abs, 12000))
  if (src.length) {
    const ok = src.filter(s => /\b(ok|success|sendSuccess)\(\s*res\b/.test(s)).length
    const raw = src.filter(s => /res\.(status\(\d+\)\.)?json\(/.test(s)).length
    const names = [...new Set((src.join('\n').match(/\b(ok|success|sendSuccess|err|sendError|fail)\(\s*res\b/g) || []).map(h => h.replace(/\(\s*res/, '')))]
    names.sort((a, b) => (/^(err|sendError|fail)$/.test(a) ? 1 : 0) - (/^(err|sendError|fail)$/.test(b) ? 1 : 0))
    const helper = names.slice(0, 2).map(n => `${n}(res …)`).join('` / `')
    if (ok > raw / 2 && helper) lines.push(`Controllers reply through response helpers like \`${helper}\` (see utils/response) — reuse them, do not hand-roll res.json.`)
    else if (raw) lines.push('Controllers reply with res.status(n).json({...}).')
    const tc = src.filter(s => /\btry\s*{/.test(s)).length
    lines.push(tc >= src.length / 2 ? 'Handlers are async with try/catch; errors are returned as JSON, never thrown to the client.' : 'Handlers rarely use try/catch — follow the surrounding file.')
    const scope = src.join('\n').match(/\b(?:find|findOne|findOneAndUpdate|findOneAndDelete|countDocuments|updateOne|deleteOne)\(\s*\{[^}]*?\b(owner|user|userId|createdBy)\s*:\s*req\.user\.?\w*/)
    if (scope) lines.push(`Resources are scoped to the logged-in user (${scope[1]}: req.user…) — keep that check in every new query.`)
  }
  const auth = routes.map(f => read(f.abs, 3000).match(/\b(protect|auth|authenticate|verifyToken|requireAuth|isAuthenticated)\b/)?.[1]).filter(Boolean)
  if (auth.length) lines.push(`Auth middleware: \`${auth.sort((a, b) => auth.filter(x => x === b).length - auth.filter(x => x === a).length)[0]}\` is applied on routes.`)

  const val = ['zod', 'joi', 'express-validator', 'yup', 'celebrate'].find(k => deps[k])
  lines.push(val ? `Validation library: ${val}.` : 'No validation library installed — validate request bodies by hand, keep it small.')

  const names = [...ctrls, ...routes].map(f => f.name.replace(/\.\w+$/, ''))
  if (names.length >= 3) {
    const camel = names.filter(n => /^[a-z]+([A-Z][a-z0-9]*)*$/.test(n)).length, kebab = names.filter(n => n.includes('-')).length
    lines.push(`File naming: ${kebab > camel ? 'kebab-case' : 'camelCase'} (e.g. ${names[0]}).`)
  }

  const front = idx.files.filter(isFront)
  if (front.length) {
    const fs_ = front.slice(0, 25).map(f => read(f.abs, 6000))
    const hooks = fs_.filter(s => /\buse(State|Effect)\b/.test(s)).length
    lines.push(`React: ${hooks >= fs_.length / 2 ? 'function components + hooks' : 'mixed class/function components'}${deps['react'] ? ` (react ${String(deps['react']).replace(/[^\d.]/g, '')})` : ''}.`)
    const state = ['@reduxjs/toolkit', 'redux', 'zustand', 'jotai', 'recoil', 'mobx'].find(k => deps[k])
    lines.push(`Shared state: ${state || 'React Context / local state'}.`)
    const data = ['@tanstack/react-query', 'swr', 'react-query'].find(k => deps[k])
    const apiFile = idx.files.find(f => /(^|\/)(services\/)?api\.(js|ts)$/.test(toPosix(idx.rel(f.abs))))
    lines.push(`API calls: ${apiFile ? `through the shared client \`${idx.rel(apiFile.abs)}\`` : (deps['axios'] ? 'axios' : 'fetch')}${data ? `, cached with ${data}` : ''} — do not add a second HTTP client.`)
    const style = deps['tailwindcss'] ? 'Tailwind classes' : deps['styled-components'] ? 'styled-components' : fs_.some(s => /import\s+['"][^'"]+\.module\.css['"]/.test(s)) ? 'CSS modules' : fs_.some(s => /import\s+['"][^'"]+\.css['"]/.test(s)) ? 'plain CSS files next to components' : 'inline/unknown'
    lines.push(`Styling: ${style}.`)
  }
  const test = ['vitest', 'jest', 'mocha', '@playwright/test', 'cypress'].filter(k => deps[k])
  lines.push(test.length ? `Tests: ${test.join(', ')}.` : 'No test framework installed.')
  if (deps['typescript'] || idx.files.some(f => /\.tsx?$/.test(f.abs))) lines.push('TypeScript is used — keep types.')
  return lines
}

// ── context picker ───────────────────────────────────────────────
const STOP = new Set('the and for with that this from into when how what where which should would could please want need make create add new use using can will have has are was were you your our their its not but all any also just let then than them they been being does did done get got out off over under more most some such only own same too very one two via per etc'.split(' '))
// own tokenizer: unlike Learn mode, words such as "user", "api", "post" are meaningful here
const toks = (q) => [...new Set((String(q || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z][a-z0-9]{2,}/g) || []).filter(w => !STOP.has(w)))]
const hasTok = (hay, t) => hay.includes(t) || (t.endsWith('s') && hay.includes(t.slice(0, -1))) || hay.includes(t + 's')

// mentions: ['@src/a.js', 'controllers/user'] resolved against the scan by path suffix
const resolveMentions = (idx, mentions = []) => {
  const out = []
  for (const m of mentions) {
    const q = toPosix(String(m)).replace(/^@/, '').toLowerCase()
    const f = idx.files.find(f => toPosix(idx.rel(f.abs)).toLowerCase() === q) || idx.files.find(f => toPosix(idx.rel(f.abs)).toLowerCase().endsWith(q))
    if (f) out.push(f)
  }
  return out
}

const contextFor = ({ idx, query = '', focusAbs = null, mentions = [], maxFiles = 8, budget = 18000, perFile = 5000 }) => {
  const t = toks(query)
  const score = new Map(), why = new Map()
  const bump = (f, s, w) => { score.set(f.abs, (score.get(f.abs) || 0) + s); if (!why.has(f.abs) || s >= 8) why.set(f.abs, w) }
  const focus = focusAbs ? idx.byAbs.get(path.resolve(focusAbs)) : null
  const mentioned = resolveMentions(idx, mentions)
  mentioned.forEach(f => bump(f, 100, 'mentioned by you'))
  if (focus) bump(focus, 60, 'the file you are editing')
  for (const f of idx.files) {
    if (/node_modules|\.min\./.test(f.abs)) continue
    const hay = (idx.rel(f.abs) + ' ' + (f.functions || []).join(' ') + ' ' + (f.components || []).join(' ') + ' ' + (f.models || []).map(m => m.name).join(' ') + ' ' + (f.routes || []).map(r => r.path).join(' ')).toLowerCase()
    let s = 0
    for (const x of t) if (hasTok(hay, x)) s += hasTok(path.basename(f.abs).toLowerCase(), x) ? 6 : 2
    if (s) bump(f, s, 'matches your request')
  }
  // content match: words that appear in only a few files (rare = informative), e.g. "token" -> the axios client that stores it
  if (t.length) {
    const code = idx.files.filter(f => !/node_modules|\.min\.|\.(css|json|md|lock)$/.test(f.abs))
    const cache = idx._text || (idx._text = new Map())
    const text = (f) => { if (!cache.has(f.abs)) cache.set(f.abs, read(f.abs, 8000).toLowerCase()); return cache.get(f.abs) }
    for (const x of t) {
      const hits = code.filter(f => hasTok(text(f), x))
      if (!hits.length || hits.length > Math.max(3, code.length / 4)) continue
      for (const f of hits) bump(f, 3 * (1 - hits.length / code.length), 'mentions "' + x + '"')
    }
  }
  // 1-hop neighbours of the strongest files
  const top = [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([abs]) => abs)
  for (const abs of top) {
    for (const n of idx.imports.get(abs) || []) { const f = idx.byAbs.get(n); if (f) bump(f, 3, `imported by ${path.basename(abs)}`) }
    for (const n of (idx.importedBy.get(abs) || []).slice(0, 4)) { const f = idx.byAbs.get(n); if (f) bump(f, 2, `uses ${path.basename(abs)}`) }
  }
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, maxFiles)
  let used = 0; const files = []
  for (const [abs, s] of ranked) {
    let c = read(abs, perFile + 1)
    if (!c) continue
    if (c.length > perFile) c = c.slice(0, perFile) + '\n/* …truncated… */'
    if (used + c.length > budget) continue
    used += c.length
    files.push({ rel: toPosix(idx.rel(abs)), abs, score: s, why: why.get(abs), content: c })
  }
  return files
}

const renderContext = (files) => files.map(f => `--- ${f.rel} (${f.why}) ---\n${f.content}`).join('\n\n')

// ── suggestions (deterministic) ──────────────────────────────────
const suggest = async (idx) => {
  const out = []
  const add = (s) => out.push(s)
  const rel = (f) => toPosix(idx.rel(f.abs))
  const eps = await learn.endpointsOf(idx)

  // 1. frontend calls to endpoints that do not exist
  const missing = []
  for (const f of idx.files) for (const c of f.apiCalls || []) {
    if (!/\.(jsx?|tsx?)$/.test(f.abs) || !isFront(f)) continue
    if (/^https?:\/\//i.test(c.url) && !/localhost/.test(c.url)) continue
    if (!eps.some(e => e.method === (c.method || e.method) && learn.urlMatches(e.path, c.url))) missing.push({ f, c })
  }
  if (missing.length) {
    const m = missing[0]
    add({ id: 'missing-endpoint', severity: 'high', title: `Frontend calls ${m.c.method || 'GET'} ${m.c.url} but no backend route matches`,
      why: `${missing.length} call(s) have no matching Express route — these fail at runtime.`,
      prompt: `${rel(m.f)} calls ${(m.c.method || 'GET')} ${m.c.url} but the backend has no matching route. Add the route, controller and model changes needed (following the existing patterns), or fix the URL if it is a typo.`, files: [...new Set(missing.slice(0, 5).map(x => rel(x.f)))] })
  }
  // 2. write endpoints without auth
  const unprotected = []
  for (const f of idx.files.filter(f => f.type === 'route' && !isFront(f))) {
    const s = read(f.abs, 8000)
    const writes = (f.routes || []).filter(r => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method) && !/login|register|signup|webhook|forgot|reset/i.test(r.path))
    if (writes.length && !/\b(protect|auth|authenticate|verifyToken|requireAuth|isAuthenticated|passport\.authenticate)\b/.test(s)) unprotected.push({ f, n: writes.length })
  }
  if (unprotected.length) add({ id: 'no-auth', severity: 'high', title: `${unprotected.length} route file(s) change data without any auth middleware`,
    why: 'POST/PUT/PATCH/DELETE routes with no protect/auth middleware can be called by anyone.',
    prompt: `These route files have write endpoints with no authentication middleware: ${unprotected.slice(0, 5).map(x => rel(x.f)).join(', ')}. Add the project's existing auth middleware to them (public endpoints like login/register stay open) and make sure the controllers scope queries to the logged-in user where the model has an owner/user field.`, files: unprotected.slice(0, 5).map(x => rel(x.f)) })
  // 3. async controllers with no try/catch
  const raw = idx.files.filter(f => f.type === 'controller' && !isFront(f)).filter(f => { const s = read(f.abs, 20000); return /async\s*(\(|function|\w+\s*=)/.test(s) && !/\btry\s*{/.test(s) && !/asyncHandler|catchAsync/.test(s) })
  if (raw.length) add({ id: 'no-try', severity: 'medium', title: `${raw.length} controller(s) have async handlers with no error handling`,
    why: 'A rejected promise in an Express 4 handler hangs the request.',
    prompt: `Add error handling to the async handlers in ${raw.slice(0, 4).map(rel).join(', ')}, using the same style as the other controllers in this project. Do not change behaviour otherwise.`, files: raw.slice(0, 4).map(rel) })
  // 4. no tests
  const hasTests = idx.files.some(f => /(\.|\/)(test|spec)\.[jt]sx?$|__tests__/.test(toPosix(f.abs)))
  if (!hasTests) {
    const ctrl = idx.files.filter(f => f.type === 'controller')[0]
    add({ id: 'no-tests', severity: 'medium', title: 'No automated tests found', why: 'Without tests, AI changes and refactors cannot be verified automatically.',
      prompt: ctrl ? `Set up a test runner suitable for this project and write tests for ${rel(ctrl)} (success path, validation error, not-found).` : 'Set up a test runner suitable for this project and add a first test for the most important endpoint.', files: ctrl ? [rel(ctrl)] : [] })
  }
  // 5. env
  const usesEnv = idx.files.some(f => /process\.env\./.test(read(f.abs, 6000)))
  const hasExample = ['.env.example', 'backend/.env.example', 'server/.env.example'].some(p => fs.existsSync(path.join(idx.root, p)))
  if (usesEnv && !hasExample) add({ id: 'env-example', severity: 'low', title: 'No .env.example for the environment variables the code reads', why: 'New developers cannot tell which variables are required.',
    prompt: 'Create a .env.example listing every environment variable the backend reads (process.env.*), with safe placeholder values and a one-line comment each. Do not include real secrets.', files: [] })
  // 6. readme
  if (!['README.md', 'readme.md', 'Readme.md'].some(n => fs.existsSync(path.join(idx.root, n)))) add({ id: 'readme', severity: 'low', title: 'No README', why: 'Juniors and teammates have no starting point.',
    prompt: 'Write a README.md: what the app does, how to install and run it (real scripts from package.json), env variables, folder structure, main API endpoints.', files: [] })
  // 7. giant components
  const big = idx.files.filter(isFront).map(f => ({ f, n: read(f.abs, 400000).split('\n').length })).filter(x => x.n > 450).sort((a, b) => b.n - a.n)
  if (big.length) add({ id: 'big-component', severity: 'low', title: `${rel(big[0].f)} is ${big[0].n} lines long`, why: 'Very large components are hard to read and to change safely.',
    prompt: `Split ${rel(big[0].f)} into smaller components/hooks without changing behaviour or styling. Keep the public props the same.`, files: [rel(big[0].f)] })
  const order = { high: 0, medium: 1, low: 2 }
  return out.sort((a, b) => order[a.severity] - order[b.severity])
}

module.exports = { conventions, contextFor, renderContext, resolveMentions, suggest }
