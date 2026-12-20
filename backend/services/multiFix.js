// services/multiFix.js — "Fix across related files".
// Plan = which files will be looked at (chosen by the project brain: the files the chat used, the open file, import-graph neighbours).
// Propose = the AI answers with small SEARCH/REPLACE edits (never whole files), applied in memory and syntax-checked;
// one automatic retry shows the model its own problems. Nothing is written here — the UI shows a diff per file first.
const fs = require('fs')
const path = require('path')
const { diffLines } = require('diff')
const brain = require('./brain')
const P = require('./taskParse')

const MAX_FILES = 6
const EDIT_FORMAT = `OUTPUT FORMAT (strict):
First a line "SUMMARY: <one or two sentences: what changes and why, across the files>".
Then, for each file that really needs a change, one or more small edits:
=== EDIT: relative/path/file.js ===
<<<<<<< SEARCH
exact existing lines (must match the file text and be unique)
=======
new lines
>>>>>>> REPLACE
=== END ===
Before each file's block add one line "WHY: <what changes in this file>".
To create a NEW file use "=== FILE: relative/path/new.js ===" with the complete content. NEVER output a whole existing file; only EDIT blocks for existing files.
Do not touch files that need no change. Do not change .env files.`

// Used by AI Doctor: files directly connected to one file in the scanner's import graph
const findRelatedFiles = (scanResult, targetFilePath, maxRelated = 3) => {
  const graph = scanResult?.graph
  if (!graph) return []
  const targetNode = graph.nodes.find(n => n.filePath === targetFilePath)
  if (!targetNode) return []
  const ids = new Set()
  graph.edges.forEach(e => { if (e.source === targetNode.id) ids.add(e.target); if (e.target === targetNode.id) ids.add(e.source) })
  return graph.nodes.filter(n => ids.has(n.id)).slice(0, maxRelated).map(n => ({ path: n.filePath, name: n.name }))
}

// Which files will be used? (fast, no AI — so the UI can show it immediately)
const plan = ({ idx, instruction, files = [], focus = null }) => {
  const rel = (abs) => path.relative(idx.root, abs).split(path.sep).join('/')
  const out = [], seen = new Set()
  const add = (abs, why) => { const a = path.resolve(abs); if (seen.has(a) || !fs.existsSync(a) || !fs.statSync(a).isFile()) return; seen.add(a); out.push({ path: a, rel: rel(a), name: path.basename(a), why }) }
  for (const f of files) { try { add(path.isAbsolute(f) ? f : path.join(idx.root, f), 'used by the chat answer') } catch {} }
  if (focus) add(path.isAbsolute(focus) ? focus : path.join(idx.root, focus), 'the file you have open')
  for (const f of brain.contextFor({ idx, query: instruction, maxFiles: MAX_FILES, budget: 40000, perFile: 3000 })) add(f.abs, f.why)
  return out.slice(0, MAX_FILES)
}

const readFull = (abs, max = 14000) => { const s = fs.readFileSync(abs, 'utf-8'); return s.length > max ? s.slice(0, max) + '\n/* …file continues; only edit the part you can see… */' : s }

const parseSummary = (raw) => (String(raw).match(/^\s*SUMMARY:\s*(.+)$/im) || [, ''])[1].trim()
const whyOf = (raw, rel) => {
  const i = raw.indexOf(`=== EDIT: ${rel} ===`), j = i >= 0 ? i : raw.indexOf(`=== FILE: ${rel} ===`)
  if (j < 0) return ''
  const m = raw.slice(Math.max(0, j - 300), j).match(/WHY:\s*(.+)\s*$/im)
  return m ? m[1].trim() : ''
}

// only: true => strict single-file mode (used by "Apply fix" on a finding): just the given file is shown and only it may change
const propose = async ({ idx, instruction, files, focus, deps, only = false }) => {
  let planned = plan({ idx, instruction, files, focus })
  if (only) planned = planned.filter(f => (files || []).some(x => path.resolve(path.isAbsolute(x) ? x : path.join(idx.root, x)) === f.path)).slice(0, 1)
  if (!planned.length) throw new Error('Could not tell which files this is about. Open the file in the editor, or @mention it in the chat (type @ and pick it), then try again.')
  const conv = brain.conventions(idx).slice(0, 9).map(l => `- ${l}`).join('\n')
  const filesBlock = planned.map(f => `--- ${f.rel} (${f.why}) ---\n${readFull(f.path)}`).join('\n\n')
  const knownAbs = planned.map(f => f.path)
  const ask = (extra = '') => deps.ai({
    messages: [
      { role: 'system', content: `You are a senior MERN developer changing several connected files together. ${EDIT_FORMAT}` },
      { role: 'user', content: `INSTRUCTION:\n${instruction}\n\nPROJECT CONVENTIONS:\n${conv}\n\nFILES (exact text):\n${filesBlock}\n${extra}` },
    ], maxTokens: 6000, temperature: 0.15, quality: 'smart',
  })
  let raw = '', built = { changes: [], errors: ['no output'] }, problems = []
  for (let attempt = 1; attempt <= 2; attempt++) {
    raw = await ask(problems.length ? `\nYOUR PREVIOUS ANSWER HAD PROBLEMS. Fix them, use small EDIT blocks only:\n${problems.map(p => '- ' + p).join('\n')}\n` : '')
    const blocks = P.parseDeveloperOutput(raw)
    if (!blocks.length) { problems = ['No valid === EDIT: blocks found. Follow the output format exactly.']; continue }
    built = P.buildChanges(blocks, idx.root, knownAbs)
    if (only) built.changes = built.changes.filter(c => !c.isNew && c.abs === planned[0].path)
    const syn = built.changes.map(c => P.syntaxCheck(c.rel, c.proposed)).filter(Boolean)
    problems = [...built.errors, ...syn.map(s => `syntax error: ${s}`)]
    if (!problems.length && built.changes.length) break
  }
  if (!built.changes.length) throw new Error(`The AI could not produce a safe change${problems.length ? ': ' + problems.slice(0, 2).join('; ') : ''}. Try describing the change more specifically (which function, which behaviour).`)
  const changes = built.changes.map(c => ({
    path: c.abs, name: path.basename(c.abs), rel: c.rel, isNew: c.isNew,
    explanation: whyOf(raw, c.rel),
    originalContent: c.original, updatedContent: c.proposed,
    diff: diffLines(c.original, c.proposed).map(p => ({ added: !!p.added, removed: !!p.removed, value: p.value })),
    canApply: c.original !== c.proposed,
  }))
  return { summary: parseSummary(raw), changes, looked: planned.map(f => ({ rel: f.rel, why: f.why })), warnings: problems }
}

module.exports = { plan, propose, findRelatedFiles }
