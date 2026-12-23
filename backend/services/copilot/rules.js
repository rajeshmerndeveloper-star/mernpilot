// services/copilot/rules.js — read the project's own rule files, like Cursor / Claude Code do:
//   AGENTS.md, CLAUDE.md, GEMINI.md, .cursorrules, .cursor/rules/**/*.mdc,
//   .github/copilot-instructions.md, .mernpilot/rules.md
// These are standing instructions written by the user for the repository, so they are added to the
// Copilot system prompt and to Task Mode (Architect / Developer / Reviewer).
const fs = require('fs')
const path = require('path')

const ROOT_FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.cursorrules', '.mernpilot/rules.md', '.github/copilot-instructions.md']
const DIRS = ['.cursor/rules', '.mernpilot/rules']
const MAX_FILE = 16 * 1024          // one rule file is never read beyond 16 KB
const MAX_TOTAL = 8000              // total characters given to the model (default)
const MAX_DIR_FILES = 20
const TEXT_EXT = /\.(md|mdc|txt|markdown)$/i

// ".cursor/rules/react.mdc" frontmatter is metadata for Cursor — drop it so only the actual rules stay
const stripFrontmatter = (s) => s.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim()

const walkRules = (dir, out, depth = 0) => {
  if (out.length >= MAX_DIR_FILES || depth > 2) return
  let items = []
  try { items = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  items.sort((a, b) => a.name.localeCompare(b.name))
  for (const it of items) {
    if (out.length >= MAX_DIR_FILES || it.isSymbolicLink()) continue
    const p = path.join(dir, it.name)
    if (it.isDirectory()) walkRules(p, out, depth + 1)
    else if (TEXT_EXT.test(it.name) && !/readme/i.test(it.name)) out.push(p)
  }
}

// Find the rule files that exist in this project folder (case-insensitive match for the fixed names on Windows/Linux).
const find = (root) => {
  const out = [], seen = new Set()
  const add = (p) => {
    const key = p.toLowerCase()
    if (seen.has(key)) return
    try { if (fs.statSync(p).isFile()) { seen.add(key); out.push(p) } } catch { /* missing */ }
  }
  let top = []
  try { top = fs.readdirSync(root) } catch { return [] }
  const lower = new Map(top.map(n => [n.toLowerCase(), n]))
  for (const name of ROOT_FILES) {
    const hit = lower.get(name.toLowerCase())
    if (hit) { add(path.join(root, hit)); continue }
    if (name.includes('/')) {     // fixed nested path: match each segment case-insensitively
      let cur = [root]
      for (const seg of name.split('/')) {
        const next = []
        for (const dir of cur) { try { const h = fs.readdirSync(dir).find(n => n.toLowerCase() === seg.toLowerCase()); if (h) next.push(path.join(dir, h)) } catch { /* missing */ } }
        cur = next
      }
      cur.forEach(add)
    }
  }
  for (const d of DIRS) {
    const hit = top.find(n => n.toLowerCase() === d.split('/')[0].toLowerCase())
    if (!hit) continue
    let cur = path.join(root, hit)
    for (const seg of d.split('/').slice(1)) {
      const h = (() => { try { return fs.readdirSync(cur).find(n => n.toLowerCase() === seg.toLowerCase()) } catch { return null } })()
      if (!h) { cur = null; break }
      cur = path.join(cur, h)
    }
    if (cur) { const list = []; walkRules(cur, list); list.forEach(add) }
  }
  return out
}

// Read all rule files for a project. Returns { text, block, sources }. Never throws.
const read = (root, { max = MAX_TOTAL } = {}) => {
  const empty = { text: '', block: '', sources: [] }
  try {
    if (!root) return empty
    const files = find(path.resolve(root))
    if (!files.length) return empty
    const parts = [], sources = []
    let used = 0
    for (const abs of files) {
      let raw
      try {
        const st = fs.statSync(abs); if (!st.isFile() || st.size === 0) continue
        raw = fs.readFileSync(abs, 'utf-8').slice(0, MAX_FILE)
      } catch { continue }
      const body = /\.(mdc|md|markdown)$/i.test(abs) ? stripFrontmatter(raw) : raw.trim()
      if (!body || /^\s*$/.test(body)) continue
      const label = path.relative(root, abs).split(path.sep).join('/')
      const room = max - used - (parts.length ? 2 : 0)
      if (room < 120) break
      const chunk = body.length > room ? body.slice(0, room) + '\n…[truncated]' : body
      parts.push(`--- ${label} ---\n${chunk}`)
      sources.push({ path: label, chars: chunk.length })
      used += chunk.length + 2
    }
    if (!parts.length) return empty
    const text = parts.join('\n\n')
    const names = sources.map(s => s.path).join(', ')
    const block = `\nPROJECT RULES (from ${names} — standing instructions the user wrote for this repository. Follow them. If one conflicts with the current request or with safety rules (secrets, destructive actions, file guards), follow the request/safety rule and say so):\n${text}\n`
    return { text, block, sources }
  } catch { return empty }
}

module.exports = { read, find, stripFrontmatter, ROOT_FILES, DIRS, MAX_TOTAL }
