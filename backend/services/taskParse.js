// services/taskParse.js — pure helpers for Task Mode (no DB, no AI): parsing model output,
// applying SEARCH/REPLACE edits safely, path safety, syntax checks.

const fs = require('fs')
const path = require('path')
const { createTwoFilesPatch } = require('diff')

const BLOCK_RE = /^=== (EDIT|FILE): (.+?) ===[ \t]*\r?\n([\s\S]*?)\r?\n=== END ===/gm
const EDIT_RE = /<<<<<<< SEARCH\r?\n([\s\S]*?)(?:\r?\n)?=======\r?\n([\s\S]*?)(?:\r?\n)?>>>>>>> REPLACE/g
const stripFence = (s) => { const m = s.match(/^```[\w-]*\r?\n([\s\S]*?)\r?\n```\s*$/); return m ? m[1] : s }

const parseDeveloperOutput = (text) => {
  const blocks = []
  let m
  BLOCK_RE.lastIndex = 0
  while ((m = BLOCK_RE.exec(text || ''))) {
    const kind = m[1], rel = m[2].trim().replace(/^`+|`+$/g, ''), body = m[3]
    if (kind === 'FILE') { blocks.push({ kind, rel, content: stripFence(body) }); continue }
    const edits = []
    let e
    EDIT_RE.lastIndex = 0
    while ((e = EDIT_RE.exec(body))) edits.push({ search: e[1], replace: e[2] })
    blocks.push({ kind, rel, edits })
  }
  return blocks
}

// ── path safety ──────────────────────────────────────────────────
const BLOCKED = /(^|[\\/])(node_modules|\.git)([\\/]|$)|(^|[\\/])\.env(\.[^\\/]*)?$/i
const toPosix = (p) => p.replace(/\\/g, '/')

const resolveInProject = (root, rel, knownAbs = []) => {
  const r = toPosix(rel).replace(/^\.?\/+/, '').replace(/^\.\//, '')
  if (BLOCKED.test(r) && !/\.env\.example$/i.test(r)) throw new Error(`Refusing to touch protected path: ${rel}`)
  const rootR = path.resolve(root)
  let abs = path.resolve(rootR, r)
  if (abs !== rootR && !abs.startsWith(rootR + path.sep)) throw new Error(`Path escapes the project: ${rel}`)
  if (!fs.existsSync(abs)) { // the model may have dropped a parent folder
    const hit = knownAbs.filter(k => toPosix(k).endsWith('/' + r))
    if (hit.length === 1) abs = hit[0]
  }
  return abs
}
const relOf = (root, abs) => toPosix(path.relative(path.resolve(root), abs))

// ── SEARCH/REPLACE ───────────────────────────────────────────────
const applyEdits = (original, edits) => {
  const crlf = original.includes('\r\n')
  let content = original.replace(/\r\n/g, '\n')
  const errors = []
  edits.forEach((ed, i) => {
    const search = ed.search.replace(/\r\n/g, '\n'), replace = ed.replace.replace(/\r\n/g, '\n')
    if (!search.trim()) { errors.push(`edit ${i + 1}: empty SEARCH block`); return }
    const n = content.split(search).length - 1
    if (n === 1) { content = content.replace(search, () => replace); return }
    if (n > 1) { errors.push(`edit ${i + 1}: SEARCH text matches ${n} places — add more surrounding lines so it is unique`); return }
    // fallback: ignore trailing whitespace differences, line by line
    const cl = content.split('\n'), sl = search.split('\n').map(l => l.trimEnd())
    const hits = []
    for (let s = 0; s + sl.length <= cl.length; s++) {
      let same = true
      for (let k = 0; k < sl.length; k++) if (cl[s + k].trimEnd() !== sl[k]) { same = false; break }
      if (same) hits.push(s)
    }
    if (hits.length === 1) { cl.splice(hits[0], sl.length, ...replace.split('\n')); content = cl.join('\n'); return }
    errors.push(`edit ${i + 1}: SEARCH text not found exactly in the file (first line: "${search.split('\n')[0].slice(0, 70)}")`)
  })
  if (crlf) content = content.replace(/\n/g, '\r\n')
  return { content, errors }
}

const BIG_FILE = 3000
const PLACEHOLDER = /^\s*(\/\/|#|\/\*|\{\/\*)\s*\.{3}|\.\.\.\s*(existing|rest|unchanged|remaining)|(rest|remainder) of (the )?(file|code)/im

// Turn parsed blocks into concrete per-file changes. Returns { changes, errors }.
const buildChanges = (blocks, root, knownAbs = []) => {
  const byAbs = new Map()
  const errors = []
  for (const b of blocks) {
    let abs
    try { abs = resolveInProject(root, b.rel, knownAbs) } catch (e) { errors.push(e.message); continue }
    const cur = byAbs.get(abs) || { abs, rel: relOf(root, abs), isNew: !fs.existsSync(abs), original: fs.existsSync(abs) ? fs.readFileSync(abs, 'utf-8') : '' }
    cur.proposed ??= cur.original
    if (b.kind === 'FILE') {
      if (PLACEHOLDER.test(b.content)) { errors.push(`${cur.rel}: full-file output contains a placeholder like "... existing code". Use EDIT blocks, or output the COMPLETE file`); continue }
      if (!cur.isNew && cur.original.length > 400 && b.content.length < cur.original.length * 0.5) {
        errors.push(`${cur.rel}: FILE output is less than half the size of the original — looks truncated. Use EDIT blocks instead`); continue
      }
      // a big existing file must never be replaced by a "mostly complete" answer: the missing part would be deleted silently
      if (!cur.isNew && cur.original.length > BIG_FILE && b.content.length < cur.original.length * 0.85) {
        errors.push(`${cur.rel}: this file is large (${cur.original.split('\n').length} lines) — do NOT output it with FILE. Output small EDIT blocks (SEARCH/REPLACE) for only the lines that change`); continue
      }
      cur.proposed = b.content
    } else {
      if (cur.isNew) { errors.push(`${cur.rel}: EDIT on a file that does not exist. Use FILE for new files`); continue }
      const r = applyEdits(cur.proposed, b.edits)
      r.errors.forEach(e => errors.push(`${cur.rel}: ${e}`))
      if (r.errors.length === 0) cur.proposed = r.content
    }
    byAbs.set(abs, cur)
  }
  const changes = [...byAbs.values()].filter(c => c.proposed !== c.original || c.isNew).map(c => ({
    ...c, patch: createTwoFilesPatch(c.isNew ? '/dev/null' : c.rel, c.rel, c.original, c.proposed, '', '', { context: 3 }),
  }))
  return { changes, errors }
}

// ── syntax check without running anything ────────────────────────
let babel
try { babel = require('@babel/parser') } catch {}
const syntaxCheck = (rel, code) => {
  const ext = path.extname(rel).toLowerCase()
  try {
    if (ext === '.json') { JSON.parse(code); return null }
    if (['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx'].includes(ext) && babel) {
      babel.parse(code, { sourceType: 'unambiguous', plugins: ['jsx', ...(ext.startsWith('.ts') ? ['typescript'] : [])] })
    }
    return null
  } catch (e) { return `${rel}: ${e.message}` }
}

const tail = (s, n = 6000) => (s.length > n ? '…' + s.slice(-n) : s)

module.exports = { BIG_FILE, parseDeveloperOutput, applyEdits, buildChanges, resolveInProject, relOf, syntaxCheck, tail, toPosix }
