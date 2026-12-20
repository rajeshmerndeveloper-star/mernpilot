#!/usr/bin/env node
// evals/agent/run.js — Copilot agent benchmark (Eval 2.0: pass@k, latency percentiles, regression gate).
//   node evals/agent/run.js                       offline self-test with the scripted reference solutions (no keys, ~10 s)
//   node evals/agent/run.js --live --provider nvidia [--model ...] [--tasks a,b] [--mode auto] [--runs 3] [--pass-k 3]
//   node evals/agent/run.js --live --provider auto  uses the app's full fallback order (COPILOT_SMART_ORDER) and records who answered
//   node evals/agent/run.js --report              rebuild results/LEADERBOARD.md and print a suggested COPILOT_SMART_ORDER
//   Add --gate [baseline.json] to compare this run with the previous run of the same label and fail on regressions:
//     [--max-drop 0]  allowed pass-rate drop in percentage points
//     [--max-steps-increase 0] / [--max-latency-increase 0]  optional % speed-regression thresholds (off by default)
// A live run uses your real keys from backend/.env, ONE provider at a time (or auto), and saves results/<time>-<label>.json.
const fs = require('fs')
const path = require('path')
try { require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') }) } catch { /* optional */ }
const { tasks } = require('./tasks')
const { runTask, oracleAi } = require('./harness')

const RESULTS = path.join(__dirname, 'results')
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true) }
const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0)
const round1 = (n) => Math.round(n * 10) / 10

// ── metrics ──────────────────────────────────────────────────────
const comb = (n, k) => {
  if (k < 0 || k > n) return 0
  k = Math.min(k, n - k)
  let r = 1
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i
  return r
}
// Unbiased pass@k estimator for one task: 1 - C(n-c, k) / C(n, k)
const passAtKValue = (n, c, k) => {
  if (!n || k < 1) return 0
  if (n - c < k) return 1
  return 1 - comb(n - c, k) / comb(n, k)
}
const byTask = (rows) => {
  const map = new Map()
  for (const r of rows) {
    const t = map.get(r.id) || { id: r.id, runs: 0, passed: 0, steps: 0, ms: 0 }
    t.runs++; if (r.pass) t.passed++; t.steps += r.steps || 0; t.ms += r.ms || 0
    map.set(r.id, t)
  }
  for (const t of map.values()) { t.passRate = t.runs ? t.passed / t.runs : 0; t.avgSteps = t.steps / (t.runs || 1); t.avgMs = t.ms / (t.runs || 1) }
  return map
}
const percentile = (sorted, p) => {
  if (!sorted.length) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

const summarize = (label, rows, meta = {}) => {
  const perTask = byTask(rows)
  const maxRuns = Math.max(1, ...[...perTask.values()].map(t => t.runs))
  const passK = Math.min(maxRuns, Math.max(1, +meta.passK || Math.min(3, maxRuns)))
  const passAtK = perTask.size ? round1(([...perTask.values()].reduce((s, t) => s + passAtKValue(t.runs, t.passed, passK), 0) / perTask.size) * 100) : 0
  const msSorted = rows.map(r => r.ms || 0).sort((a, b) => a - b)
  const avgMs = rows.length ? rows.reduce((n, r) => n + (r.ms || 0), 0) / rows.length : 0
  const byProvider = {}
  for (const r of rows) {
    const p = r.provider || 'oracle'
    const b = byProvider[p] || (byProvider[p] = { total: 0, passed: 0, ms: 0 })
    b.total++; if (r.pass) b.passed++; b.ms += r.ms || 0
  }
  for (const b of Object.values(byProvider)) b.avgMs = Math.round(b.ms / (b.total || 1))
  const passed = rows.filter(r => r.pass).length
  return {
    label, at: new Date().toISOString(), ...meta, total: rows.length, passed, passRate: pct(passed, rows.length),
    runs: maxRuns, passK, passAtK,
    avgSteps: round1(rows.reduce((n, r) => n + (r.steps || 0), 0) / (rows.length || 1)),
    avgSeconds: round1(avgMs / 1000),
    latency: { avgMs: Math.round(avgMs), p50Ms: Math.round(percentile(msSorted, 50)), p95Ms: Math.round(percentile(msSorted, 95)), maxMs: Math.round(msSorted[msSorted.length - 1] || 0) },
    byCategory: Object.fromEntries([...new Set(rows.map(r => r.category))].map(c => [c, `${rows.filter(r => r.category === c && r.pass).length}/${rows.filter(r => r.category === c).length}`])),
    byProvider, rows,
  }
}

// ── regression gate ──────────────────────────────────────────────
const evaluateGate = (sum, baseline, opts = {}) => {
  const out = { pass: true, reasons: [], warnings: [], details: {} }
  if (!baseline || !Array.isArray(baseline.rows)) { out.note = 'no previous baseline for this label — recorded as the baseline'; return out }
  const maxDrop = Math.max(0, +opts.maxDrop || 0)
  const bm = byTask(baseline.rows), cm = byTask(sum.rows)
  const ids = [...cm.keys()].filter(id => bm.has(id))
  if (!ids.length) { out.note = 'baseline has no overlapping tasks — gate skipped'; return out }
  const mean = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0
  const baseRate = mean(ids.map(id => bm.get(id).passRate)) * 100
  const curRate = mean(ids.map(id => cm.get(id).passRate)) * 100
  const drop = baseRate - curRate
  const regressed = ids.filter(id => (bm.get(id).passRate - cm.get(id).passRate) * 100 > maxDrop + 1e-9)
  out.details = {
    baseline: { label: baseline.label, at: baseline.at, tasks: ids.length },
    passRate: { before: round1(baseRate), after: round1(curRate), delta: round1(curRate - baseRate) },
    regressedTasks: regressed.map(id => ({ id, before: Math.round(bm.get(id).passRate * 100), after: Math.round(cm.get(id).passRate * 100) })),
  }
  if (drop > maxDrop + 1e-9) {
    out.pass = false
    out.reasons.push(`pass rate dropped ${round1(drop)}pp (allowed ${maxDrop}pp)`)
    if (regressed.length) out.reasons.push(`regressed tasks: ${out.details.regressedTasks.map(t => `${t.id} (${t.before}% -> ${t.after}%)`).join(', ')}`)
  }
  const baseSteps = mean(ids.map(id => bm.get(id).avgSteps)), curSteps = mean(ids.map(id => cm.get(id).avgSteps))
  const baseMs = mean(ids.map(id => bm.get(id).avgMs)), curMs = mean(ids.map(id => cm.get(id).avgMs))
  const stepPct = baseSteps ? ((curSteps - baseSteps) / baseSteps) * 100 : 0
  const msPct = baseMs ? ((curMs - baseMs) / baseMs) * 100 : 0
  out.details.steps = { before: round1(baseSteps), after: round1(curSteps), deltaPct: round1(stepPct) }
  out.details.latency = { before: Math.round(baseMs), after: Math.round(curMs), deltaPct: round1(msPct) }
  if (opts.maxStepsIncrease != null && stepPct > +opts.maxStepsIncrease + 1e-9) { out.pass = false; out.reasons.push(`avg steps increased ${round1(stepPct)}% (allowed ${opts.maxStepsIncrease}%)`) }
  if (opts.maxLatencyIncrease != null && msPct > +opts.maxLatencyIncrease + 1e-9) { out.pass = false; out.reasons.push(`avg latency increased ${round1(msPct)}% (allowed ${opts.maxLatencyIncrease}%)`) }
  if (stepPct > 25) out.warnings.push(`avg steps +${round1(stepPct)}% vs baseline`)
  if (msPct > 50) out.warnings.push(`avg latency +${round1(msPct)}% vs baseline (provider throttling also affects this)`)
  return out
}
const formatGate = (gate) => {
  const lines = [`Regression gate: ${gate.pass ? 'PASS' : 'FAIL'}${gate.note ? ` (${gate.note})` : ''}`]
  if (gate.details?.passRate) {
    const d = gate.details
    lines.push(`  pass rate: ${d.passRate.before}% -> ${d.passRate.after}% (${d.passRate.delta >= 0 ? '+' : ''}${d.passRate.delta}pp) over ${d.baseline.tasks} task(s) vs ${d.baseline.label} @ ${String(d.baseline.at || '').slice(0, 10)}`)
    lines.push(`  avg steps: ${d.steps.before} -> ${d.steps.after} (${d.steps.deltaPct >= 0 ? '+' : ''}${d.steps.deltaPct}%) · avg latency: ${(d.latency.before / 1000).toFixed(1)}s -> ${(d.latency.after / 1000).toFixed(1)}s (${d.latency.deltaPct >= 0 ? '+' : ''}${d.latency.deltaPct}%)`)
    if (d.regressedTasks.length) lines.push(`  regressed tasks: ${d.regressedTasks.map(t => `${t.id} (${t.before}% -> ${t.after}%)`).join(', ')}`)
  }
  for (const r of gate.reasons || []) lines.push(`  ✗ ${r}`)
  for (const w of gate.warnings || []) lines.push(`  ! ${w}`)
  return lines.join('\n')
}

const listResultFiles = () => (fs.existsSync(RESULTS) ? fs.readdirSync(RESULTS).filter(f => f.endsWith('.json')).sort() : [])
const readResult = (f) => { try { return JSON.parse(fs.readFileSync(path.join(RESULTS, f), 'utf-8')) } catch { return null } }
const latestForLabel = (label, live) => {
  const files = listResultFiles()
  for (let i = files.length - 1; i >= 0; i--) {
    const r = readResult(files[i])
    if (r && r.label === label && !!r.live === !!live) return r
  }
  return null
}

const report = () => {
  const files = listResultFiles()
  const latest = new Map()
  for (const f of files) { const r = readResult(f); if (r && r.live) latest.set(r.label, r) }
  const list = [...latest.values()].sort((a, b) => b.passRate - a.passRate || a.avgSeconds - b.avgSeconds)
  const cats = [...new Set(list.flatMap(r => Object.keys(r.byCategory || {})))]
  let md = `# Copilot agent leaderboard\n\nLatest live run per provider/model. ${tasks.length} tasks, pass/fail decided by running the result. Higher pass rate first, then speed.\n\n`
  md += list.length
    ? `| Model | Pass | Pass@k | Avg steps | Avg sec | P95 sec | ${cats.join(' | ')} | Run |\n|---|---|---|---|---|---|${cats.map(() => '---').join('|')}|---|\n${list.map(r => `| ${r.label} | **${r.passRate}%** (${r.passed}/${r.total}) | ${r.passAtK != null ? `${r.passAtK}% (k=${r.passK || 1})` : '-'} | ${r.avgSteps} | ${r.avgSeconds} | ${r.latency?.p95Ms != null ? (r.latency.p95Ms / 1000).toFixed(1) : '-'} | ${cats.map(c => r.byCategory?.[c] || '-').join(' | ')} | ${r.at.slice(0, 10)} |`).join('\n')}\n`
    : `_No live runs yet. Run \`npm run eval:agent:live -- --provider nvidia\`._\n`
  fs.writeFileSync(path.join(RESULTS, 'LEADERBOARD.md'), md)
  const order = [...new Map(list.filter(r => r.provider && r.provider !== 'auto' && !/^auto/.test(r.label)).map(r => [r.provider, r])).keys()]
  console.log(md)
  if (order.length) console.log(`Suggested for backend/.env (best measured first):\nCOPILOT_SMART_ORDER=${order.join(',')}`)
  const auto = list.find(r => r.provider === 'auto' || /^auto/.test(r.label))
  if (auto?.byProvider) {
    const parts = Object.entries(auto.byProvider).map(([p, v]) => `${p}: ${v.passed}/${v.total} pass, avg ${(v.avgMs / 1000).toFixed(1)}s`).join('; ')
    if (parts) console.log(`Providers that answered in the auto-order run: ${parts}`)
  }
}

const main = async () => {
  if (process.argv.includes('--report')) return report()
  const live = process.argv.includes('--live')
  const pick = String(arg('tasks', '')).split(',').filter(Boolean)
  const chosen = pick.length ? tasks.filter(t => pick.includes(t.id)) : tasks
  if (!chosen.length) { console.error('No matching tasks. Ids:', tasks.map(t => t.id).join(', ')); process.exit(2) }
  const runs = Math.min(20, Math.max(1, +arg('runs', 1) || 1)), mode = arg('mode', 'auto') === 'review' ? 'review' : 'auto'
  const passKArg = arg('pass-k', null)
  const passK = Math.min(runs, Math.max(1, +(passKArg === null || passKArg === true ? Math.min(3, runs) : passKArg) || 1))
  let makeAi, label, meta = { live }
  if (live) {
    const provider = String(arg('provider', '')); if (!provider || provider === 'true') { console.error('--live needs --provider <name> (groq, gemini, nvidia, openrouter, … or auto for the app fallback order)'); process.exit(2) }
    const model = arg('model', null)
    if (provider === 'auto') {
      label = 'auto-order'
      const providers = require('../../services/providers')
      makeAi = () => (o) => providers.complete(o)   // real app order + fallback; provider/model recorded per task
      meta = { live, provider: 'auto', model: null }
      console.log(`Live benchmark: ${label} (app's real provider order with fallback), ${chosen.length} task(s) × ${runs} run(s), ${mode} mode. This uses your free-tier quota.`)
    } else {
      process.env.AI_PROVIDER_ORDER = provider
      if (model && model !== true) process.env[`${provider.toUpperCase()}_MODELS`] = String(model)
      const providers = require('../../services/providers')
      makeAi = () => (o) => providers.complete({ ...o, prefer: [provider] })
      label = `${provider}${model && model !== true ? `:${model}` : ''}`
      meta = { live, provider, model: model === true ? null : model }
      console.log(`Live benchmark: ${label}, ${chosen.length} task(s) × ${runs} run(s), ${mode} mode. This uses your free-tier quota.`)
    }
  } else { label = 'oracle (scripted reference solutions)'; console.log('Offline self-test: replaying the reference solution of each task through the real agent loop.') }

  const rows = []
  for (const task of chosen) {
    for (let k = 0; k < runs; k++) {
      const r = await runTask(task, { ai: live ? makeAi() : oracleAi(task), mode, maxSteps: live ? 14 : 8 })
      rows.push(r)
      const tag = runs > 1 ? ` [${k + 1}/${runs}]` : ''
      console.log(`${r.pass ? '✅' : '❌'} ${task.id.padEnd(22)}${tag} ${String(r.steps).padStart(2)} steps ${(r.ms / 1000).toFixed(1).padStart(5)}s  ${r.pass ? '' : r.notes}`)
    }
  }
  const sum = summarize(label, rows, { ...meta, passK })
  const passLine = sum.runs > 1 ? ` · pass@${sum.passK} ${sum.passAtK}%` : ''
  console.log(`\n${sum.passed}/${sum.total} passed (${sum.passRate}%)${passLine} · avg ${sum.avgSteps} steps · ${sum.avgSeconds}s per task · p50 ${(sum.latency.p50Ms / 1000).toFixed(1)}s · p95 ${(sum.latency.p95Ms / 1000).toFixed(1)}s`)
  if (live) {
    const mix = Object.entries(sum.byProvider).filter(([p]) => p !== 'oracle').map(([p, v]) => `${p}: ${v.passed}/${v.total} pass, avg ${(v.avgMs / 1000).toFixed(1)}s`)
    if (mix.length) console.log(`Answered by: ${mix.join('; ')}`)
  }

  // Regression gate (baseline is read BEFORE this run is written)
  const gateArg = arg('gate', null)
  let gate = null, baselineError = null
  if (gateArg !== null) {
    let baseline = null
    try {
      if (typeof gateArg === 'string' && gateArg !== 'true') baseline = JSON.parse(fs.readFileSync(path.resolve(gateArg), 'utf-8'))
      else baseline = latestForLabel(label, live)
    } catch (e) { baselineError = `could not read baseline: ${e.message}` }
    if (baselineError) { gate = { pass: false, reasons: [baselineError], warnings: [], details: {} } }
    else {
      const num = (n) => { const v = arg(n, null); return v === null || v === true ? null : +v }
      gate = evaluateGate(sum, baseline, { maxDrop: num('max-drop') ?? 0, maxStepsIncrease: num('max-steps-increase'), maxLatencyIncrease: num('max-latency-increase') })
    }
    sum.gate = gate
    console.log('\n' + formatGate(gate))
  }

  if (live) {
    fs.mkdirSync(RESULTS, { recursive: true })
    fs.writeFileSync(path.join(RESULTS, `${sum.at.replace(/[:.]/g, '-')}-${label.replace(/[^\w.-]+/g, '_')}.json`), JSON.stringify(sum, null, 2))
    report()
  }
  process.exit((sum.passed === sum.total || live) && (!gate || gate.pass) ? 0 : 1)
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1) })

module.exports = { summarize, evaluateGate, formatGate, passAtKValue, comb, byTask, percentile, latestForLabel }
