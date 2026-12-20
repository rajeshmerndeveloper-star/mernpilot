// services/symbols.js — what the @ picker in chat offers: files, functions, API routes and models of THIS project.
// Every item "inserts" a project-relative file path, because that is what brain.resolveMentions understands.
const path = require('path')
const learn = require('./learn')
const toPosix = (p) => String(p).split(path.sep).join('/')

const search = async (idx, q = '', limit = 12) => {
  const needle = String(q || '').toLowerCase().replace(/^@/, '').trim()
  const eps = await learn.endpointsOf(idx).catch(() => [])
  const items = []
  const add = (type, label, detail, abs, hay) => {
    const h = String(hay).toLowerCase()
    let score = 0
    if (!needle) score = type === 'file' ? 1 : 0.5
    else if (h.startsWith(needle) || path.basename(h).startsWith(needle)) score = 10
    else if (h.includes(needle)) score = 5
    else return
    items.push({ type, label, detail, insert: toPosix(idx.rel(abs)), score })
  }
  for (const f of idx.files) {
    if (/node_modules|\.min\.|\.(lock|map)$/.test(f.abs)) continue
    const rel = toPosix(idx.rel(f.abs))
    add('file', path.basename(f.abs), rel, f.abs, rel)
    for (const fn of (f.functions || []).slice(0, 30)) add('function', fn, rel, f.abs, fn)
    for (const m of f.models || []) add('model', m.name, rel, f.abs, m.name)
  }
  for (const e of eps) add('route', `${e.method} ${e.path}`, toPosix(idx.rel(e.routeFile)), e.routeFile, `${e.method} ${e.path}`)
  // files first, then others; stable by score
  const rank = { file: 0, route: 1, model: 2, function: 3 }
  items.sort((a, b) => b.score - a.score || rank[a.type] - rank[b.type] || a.label.localeCompare(b.label))
  const seen = new Set(), out = []
  for (const it of items) { const k = it.type + it.label + it.insert; if (seen.has(k)) continue; seen.add(k); out.push({ type: it.type, label: it.label, detail: it.detail, insert: it.insert }); if (out.length >= limit) break }
  return out
}
module.exports = { search }
