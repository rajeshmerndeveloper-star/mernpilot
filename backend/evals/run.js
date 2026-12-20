#!/usr/bin/env node
// evals/run.js — measures how good the AI scaffolding is, with numbers.
//   node evals/run.js                 offline checks (no AI, no keys, ~2s): retrieval, conventions, suggestions
//   node evals/run.js --live          also runs real AI edits (needs provider keys in .env)
//   node evals/run.js --update-baseline   accept the current scores as the new floor
// Exit code 1 when any score drops below the saved baseline (use it in CI / before merging prompt changes).
const fs = require('fs'), path = require('path')
const scanner = require('../services/scanner'), learn = require('../services/learn'), brain = require('../services/brain')
const { build } = require('./fixture'), cases = require('./cases')

const BASELINE = path.join(__dirname, 'baseline.json'), LAST = path.join(__dirname, 'last-run.json')
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 100)
const rel = (idx, f) => f.rel || idx.rel(f.abs)

const runOffline = async () => {
  const root = build()
  const result = await scanner.scanProjectAsync(root)
  const idx = learn.indexScan({ files: result.files }, root)
  const details = []

  // retrieval — recall of the files a developer would open, plus "was the pinned file first"
  let got = 0, want = 0, firstOk = 0, firstN = 0
  for (const c of cases.retrieval) {
    const files = brain.contextFor({ idx, query: c.query, focusAbs: c.focus && path.join(root, c.focus), mentions: c.mentions || [], maxFiles: 6, budget: 14000, perFile: 3500 })
    const paths = files.map(f => f.rel)
    const hit = c.expect.filter(e => paths.includes(e)), miss = c.expect.filter(e => !paths.includes(e))
    got += hit.length; want += c.expect.length
    if (c.first) { firstN++; if (paths[0] === c.first) firstOk++ }
    details.push({ group: 'retrieval', id: c.id, pass: !miss.length && (!c.first || paths[0] === c.first), note: miss.length ? `missing: ${miss.join(', ')}` : `ok (${paths.length} files)` })
  }
  const conv = brain.conventions(idx).join('\n')
  let convOk = 0
  for (const c of cases.conventions) { const ok = c.re.test(conv); if (ok) convOk++; details.push({ group: 'conventions', id: c.id, pass: ok, note: ok ? 'detected' : 'NOT detected' }) }
  const sug = (await brain.suggest(idx)).map(s => s.id)
  let sugOk = 0, sugN = 0
  for (const id of cases.suggestions.mustFind) { sugN++; const ok = sug.includes(id); if (ok) sugOk++; details.push({ group: 'suggestions', id: 'find:' + id, pass: ok, note: ok ? 'found' : 'MISSED' }) }
  for (const id of cases.suggestions.mustNotFind) { sugN++; const ok = !sug.includes(id); if (ok) sugOk++; details.push({ group: 'suggestions', id: 'avoid:' + id, pass: ok, note: ok ? 'not raised' : 'FALSE ALARM' }) }
  fs.rmSync(root, { recursive: true, force: true })
  return { scores: { retrievalRecall: pct(got, want), pinnedFirst: pct(firstOk, firstN), conventions: pct(convOk, cases.conventions.length), suggestions: pct(sugOk, sugN) }, details }
}

const runLive = async () => {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') })
  const editorAI = require('../services/editorAI'), deps = require('../services/taskPipeline')._defaultDeps()
  const { syntaxCheck } = require('../services/taskParse')
  const root = build()
  const result = await scanner.scanProjectAsync(root)
  const idx = learn.indexScan({ files: result.files }, root)
  const details = []; let ok = 0, syntaxOk = 0
  for (const c of cases.live) {
    const abs = path.join(root, c.file), content = fs.readFileSync(abs, 'utf-8'), lines = content.split('\n')
    const start = lines.findIndex(l => l.includes(c.match)) + 1
    let end = start; for (let i = start - 1; i < lines.length; i++) { end = i + 1; if (/^\}|^\)\s*$|^module\.exports/.test(lines[i + 1] || '') || (i > start && /^}\s*$/.test(lines[i]))) break }
    try {
      const r = await editorAI.inlineEdit({ idx, abs, rel: c.file, fileContent: content, startLine: start, endLine: end, instruction: c.instruction, deps })
      if (r.error) { details.push({ group: 'live', id: c.id, pass: false, note: 'AI: ' + r.error }); continue }
      const bad = [...c.must.filter(re => !re.test(r.replacement)).map(re => 'missing ' + re), ...(c.mustNot || []).filter(re => re.test(r.replacement)).map(re => 'has ' + re)]
      const syn = !r.warning; if (syn) syntaxOk++
      const pass = !bad.length && syn; if (pass) ok++
      details.push({ group: 'live', id: c.id, pass, note: pass ? 'ok' + (r.repaired ? ' (after repair)' : '') : [...bad, r.warning].filter(Boolean).join('; ') })
    } catch (e) { details.push({ group: 'live', id: c.id, pass: false, note: 'error: ' + e.message }) }
  }
  fs.rmSync(root, { recursive: true, force: true })
  return { scores: { liveEditPass: pct(ok, cases.live.length), liveSyntaxValid: pct(syntaxOk, cases.live.length) }, details }
}

const compare = (scores, baseline) => {
  const worse = []
  for (const [k, v] of Object.entries(scores)) if (baseline && typeof baseline[k] === 'number' && v < baseline[k]) worse.push({ k, now: v, was: baseline[k] })
  return worse
}

const main = async () => {
  const args = process.argv.slice(2)
  const off = await runOffline()
  let all = off
  if (args.includes('--live')) { const l = await runLive(); all = { scores: { ...off.scores, ...l.scores }, details: [...off.details, ...l.details] } }
  const baseline = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf-8')) : null
  const worse = compare(all.scores, baseline)
  console.log('\nMERNPilot eval\n' + '─'.repeat(52))
  for (const d of all.details) console.log(`${d.pass ? ' PASS' : ' FAIL'}  ${d.group.padEnd(12)} ${d.id.padEnd(22)} ${d.note}`)
  console.log('─'.repeat(52))
  for (const [k, v] of Object.entries(all.scores)) { const b = baseline?.[k]; console.log(`${k.padEnd(18)} ${String(v).padStart(5)}%${typeof b === 'number' ? `   (baseline ${b}%${v > b ? ', improved' : v < b ? ', WORSE' : ''})` : ''}`) }
  fs.writeFileSync(LAST, JSON.stringify({ at: new Date().toISOString(), ...all }, null, 2))
  if (args.includes('--update-baseline')) { fs.writeFileSync(BASELINE, JSON.stringify({ ...(baseline || {}), ...all.scores }, null, 2)); console.log('\nBaseline updated.') }
  if (worse.length) { console.log('\nREGRESSION:', worse.map(w => `${w.k} ${w.was}% -> ${w.now}%`).join(', ')); process.exit(1) }
}
if (require.main === module) main().catch(e => { console.error(e); process.exit(2) })
module.exports = { runOffline, runLive, compare }
