// services/projectMemory.js — what this project's team has already decided and learned, kept in git.
//   <project>/.mernpilot/memory.md   one line per entry:  - [2026-10-12] decision: use zod for validation
// Kinds:  decision / rule / gotcha  (written by people)   ·   done  (written automatically when a Task Mode task is applied)
// The AI gets the human entries on every task and chat, so it stops re-asking and stops breaking agreed rules.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const KINDS = ['decision', 'rule', 'gotcha', 'done']
const LINE = /^- \[(\d{4}-\d{2}-\d{2})\] (decision|rule|gotcha|done): (.+)$/
const MAX_TEXT = 300, MAX_ENTRIES = 150
const HEADER = `# Project memory\n\n> Decisions, rules and gotchas for this project. MERNPilot gives them to the AI on every task and chat. Edit freely; commit it with your code.\n\n`
const file = (root) => path.join(path.resolve(root), '.mernpilot', 'memory.md')
const idOf = (line) => crypto.createHash('sha1').update(line).digest('hex').slice(0, 10)
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT)
const today = () => new Date().toISOString().slice(0, 10)

const readLines = (root) => { try { return fs.readFileSync(file(root), 'utf-8').split(/\r?\n/) } catch { return null } }
const parse = (lines) => (lines || []).map(l => { const m = l.match(LINE); return m ? { id: idOf(l), date: m[1], kind: m[2], text: m[3], auto: m[2] === 'done', line: l } : null }).filter(Boolean)
const list = (root) => parse(readLines(root)).map(({ line, ...e }) => e).reverse()    // newest first

const write = (root, lines) => { fs.mkdirSync(path.dirname(file(root)), { recursive: true }); fs.writeFileSync(file(root), lines.join('\n').replace(/\n*$/, '\n'), 'utf-8') }

const add = (root, { kind, text }) => {
  if (!KINDS.includes(kind)) throw new Error('Kind must be decision, rule, gotcha or done')
  const t = oneLine(text); if (t.length < 3) throw new Error('Write a short sentence.')
  let lines = readLines(root) || HEADER.split('\n')
  const entry = `- [${today()}] ${kind}: ${t}`
  if (parse(lines).some(e => e.kind === kind && e.text.toLowerCase() === t.toLowerCase())) return { id: idOf(entry), duplicate: true }
  lines = [...lines.filter((l, i) => !(i === lines.length - 1 && l === '')), entry]
  // keep the file small: drop the oldest automatic "done" lines first, then the oldest of anything
  const entries = parse(lines)
  if (entries.length > MAX_ENTRIES) {
    const drop = new Set()
    for (const e of entries) { if (entries.length - drop.size <= MAX_ENTRIES) break; if (e.kind === 'done') drop.add(e.line) }
    for (const e of entries) { if (entries.length - drop.size <= MAX_ENTRIES) break; drop.add(e.line) }
    lines = lines.filter(l => !drop.has(l))
  }
  write(root, lines)
  return { id: idOf(entry), duplicate: false }
}
const remove = (root, id) => {
  const lines = readLines(root); if (!lines) return false
  const hit = parse(lines).find(e => e.id === id); if (!hit) return false
  write(root, lines.filter(l => l !== hit.line)); return true
}

const toks = (q) => new Set((String(q || '').toLowerCase().match(/[a-z][a-z0-9]{3,}/g) || []))
// Text for AI prompts. People's entries always go in; automatic "done" lines only when they relate to the request.
const block = (root, query = '', { budget = 1800, maxDone = 4 } = {}) => {
  const all = list(root); if (!all.length) return ''
  const human = all.filter(e => !e.auto).slice(0, 20)
  const q = toks(query)
  const done = all.filter(e => e.auto).map(e => ({ e, s: [...toks(e.text)].filter(w => q.has(w)).length })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, maxDone).map(x => x.e)
  let out = '', used = 0
  const line = (e) => `- (${e.kind}) ${e.text}\n`
  for (const e of [...human, ...done]) { const l = line(e); if (used + l.length > budget) break; out += l; used += l.length }
  return out ? `\nPROJECT MEMORY (decisions and lessons this team already recorded — respect them, do not re-ask them):\n${out}` : ''
}

// Called after a Task Mode task has been applied: one factual line, no AI.
const recordTask = (root, task) => {
  if (!task?.applied) return null
  const files = (task.changes || task.appliedFiles || []).map(c => (typeof c === 'string' ? c : c.rel)).filter(Boolean)
  const runs = task.testRuns || []
  const fixes = Math.max(0, runs.length - 1)
  const parts = [`${oneLine(task.title) || 'Task'} — ${files.length ? `changed ${files.slice(0, 4).join(', ')}${files.length > 4 ? ` +${files.length - 4} more` : ''}` : 'applied'}`]
  parts.push(task.testsPassed ? 'checks passed' : runs.length ? 'checks STILL FAILING' : 'no automatic checks ran')
  if (fixes) parts.push(`needed ${fixes} auto-fix round${fixes > 1 ? 's' : ''}`)
  return add(root, { kind: 'done', text: parts.join('; ') })
}
module.exports = { KINDS, list, add, remove, block, recordTask, file }
