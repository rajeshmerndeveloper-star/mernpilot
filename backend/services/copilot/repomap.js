// services/copilot/repomap.js — compact "repo map" for the Copilot agent: every source file in one line
// (exported/top-level functions & classes, API routes, local imports). Lets the model find the right files
// in ONE cheap read-only call instead of many list_dir / search_code guesses.
const fs = require('fs')
const path = require('path')
const { walkSource } = require('./semantic')

const toPosix = (p) => String(p).split(path.sep).join('/')
const uniq = (arr) => [...new Set(arr.filter(Boolean))]
const cap = (arr, n) => (arr.length > n ? arr.slice(0, n).concat(`+${arr.length - n}`) : arr)

const JS_EXT = /\.(js|jsx|ts|tsx|mjs|cjs|vue|svelte)$/i
const PY_EXT = /\.py$/i

const parseFile = (rel, text) => {
  if (!text) return null
  const body = text.replace(/\r\n/g, '\n')
  const syms = [], routes = [], deps = []

  // local imports: require('./x'), import ... from './x', import('./x')
  for (const m of body.matchAll(/(?:require\(\s*|from\s+|import\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
    deps.push(m[1].replace(/^\.\//, '').replace(/\.(js|jsx|ts|tsx|mjs|cjs)$/, ''))
  }
  // express-style routes
  for (const m of body.matchAll(/\b(?:router|app|server)\.(get|post|put|patch|delete|all)\(\s*['"`]([^'"`]+)['"`]/gi)) {
    routes.push(`${m[1].toUpperCase()} ${m[2]}`)
  }

  if (JS_EXT.test(rel)) {
    lines(body, (l) => {
      let m
      if ((m = l.match(/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/))) syms.push(m[1])
      else if ((m = l.match(/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/))) syms.push(m[1])
      else if ((m = l.match(/^\s*exports\.([A-Za-z_$][\w$]*)\s*=/))) syms.push(m[1])
      else if ((m = l.match(/^\s*module\.exports\.([A-Za-z_$][\w$]*)\s*=/))) syms.push(m[1])
      else if ((m = l.match(/^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/))) syms.push(m[1])
      else if ((m = l.match(/^\s*module\.exports\s*=\s*([A-Za-z_$][\w$]*)\s*;?\s*$/))) syms.push(m[1])
      else if ((m = l.match(/^\s*module\.exports\s*=\s*\{([^}]*)\}/))) {
        for (const part of m[1].split(',')) { const name = part.split(':')[0].trim().replace(/^\.\.\./, ''); if (/^[A-Za-z_$][\w$]*$/.test(name)) syms.push(name) }
      } else if ((m = l.match(/^\s*export\s*\{([^}]*)\}/))) {
        for (const part of m[1].split(',')) { const name = part.split(/\s+as\s+/).pop().trim(); if (/^[A-Za-z_$][\w$]*$/.test(name)) syms.push(name) }
      } else if ((m = l.match(/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/))) syms.push(m[1])
      else if ((m = l.match(/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\b/))) syms.push(m[1])
    })
  } else if (PY_EXT.test(rel)) {
    for (const l of body.split('\n')) {
      const m = l.match(/^\s*(?:async\s+)?(?:def|class)\s+([A-Za-z_]\w*)/) || l.match(/^([A-Z][A-Z0-9_]{2,})\s*=/)
      if (m) syms.push(m[1])
    }
  } else if (/\.(java|cs)$/i.test(rel)) {
    for (const l of body.split('\n')) {
      const m = l.match(/^\s*(?:public|private|protected)?\s*(?:static\s+)?(?:async\s+)?(?:class|interface|enum|record)\s+([A-Za-z_]\w*)/)
      if (m) syms.push(m[1])
    }
  }
  return { rel, syms: uniq(syms).slice(0, 12), routes: uniq(routes).slice(0, 10), deps: uniq(deps).slice(0, 10) }
}

const lines = (text, fn) => { for (const l of text.split('\n')) fn(l) }

const build = (env, { startAbs, query = '', maxFiles = 140, maxChars = 5400 } = {}) => {
  const root = path.resolve(env.root)
  const q = String(query || '').toLowerCase().trim()
  const rows = []
  let scanned = 0
  for (const abs of walkSource(env, startAbs || root)) {
    scanned++
    const rel = toPosix(path.relative(root, abs))
    const text = env?.overlay?.has(abs) ? env.overlay.get(abs) : (() => { try { return fs.readFileSync(abs, 'utf-8') } catch { return null } })()
    const row = parseFile(rel, text)
    if (!row) continue
    row.score = 0
    if (q) {
      const hay = `${row.rel} ${row.syms.join(' ')} ${row.routes.join(' ')}`.toLowerCase()
      if (!hay.includes(q)) continue
      row.score = row.syms.concat(row.routes).filter(s => s.toLowerCase().includes(q)).length
    }
    rows.push(row)
  }
  rows.sort((a, b) => b.score - a.score || a.rel.localeCompare(b.rel))
  const shown = rows.slice(0, maxFiles)
  const out = []
  let chars = 0, cut = false
  for (const r of shown) {
    const parts = []
    if (r.syms.length) parts.push(`fns: ${cap(r.syms, 8).join(', ')}`)
    if (r.routes.length) parts.push(`api: ${cap(r.routes, 8).join(', ')}`)
    if (r.deps.length) parts.push(`uses: ${cap(r.deps, 6).join(', ')}`)
    const line = `${r.rel} | ${parts.join(' | ') || '(no fns)'}`
    if (chars + line.length > maxChars) { cut = true; break }
    out.push(line); chars += line.length + 1
  }
  const hidden = rows.length - out.length
  const note = hidden > 0 || cut ? `\n… ${hidden} more file(s) not shown${q ? ` for query "${query}"` : ''} — narrow with query/path or use search_code.` : ''
  return { total: scanned, matched: rows.length, map: out.join('\n') + note }
}

module.exports = { build, parseFile }
