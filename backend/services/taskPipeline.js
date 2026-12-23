// services/taskPipeline.js — Task Mode
// Analyst → Architect → Developer → Reviewer → Tester → Tech Lead
// Human approval gates after: Analyst, Architect, Reviewer(diff).  Nothing touches disk before the diff gate.
// After approval: apply (with file-history snapshots) → verify (syntax + project tests) → auto-fix loop (max 3).

const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')
const P = require('./taskParse')
const live = require('./liveBus')

const MAX_FIX = 3
const STAGES = ['analyst', 'architect', 'developer', 'reviewer', 'tester', 'lead']
const GATES = { analyst: 'architect', architect: 'developer', reviewer: 'tester' } // stage awaiting approval → next stage

// ── injectable dependencies (so the pipeline can be tested without DB/AI) ──
const defaultDeps = () => ({
  // onToken (optional): stream the answer so the UI can show the code as it is being written
  ai: async (o) => {
    const { onToken, ...rest } = o, g = require('./gemini')
    if (!onToken) return g.completeWithFallback(rest)
    try {
      let full = ''
      for await (const c of g.streamComplete(rest)) { if (c.type === 'delta') { full += c.text; onToken(c.text) } else if (c.type === 'done') full = c.full || full }
      if (full) return full
    } catch { /* streaming failed before/while answering: fall back to a normal call */ }
    onToken(null)
    return g.completeWithFallback(rest)
  },
  getScan: async (project) => {
    const ScanResult = require('../models/ScanResult')
    let scan = await ScanResult.findOne({ project: project._id })
    if (!scan) {
      const result = await require('./scanner').scanProjectAsync(project.path)
      scan = await ScanResult.findOneAndUpdate({ project: project._id },
        { project: project._id, files: result.files, graph: result.graph, summary: result.summary, scannedAt: new Date() }, { upsert: true, new: true })
    }
    return scan
  },
  retrieve: async (projectId, q, k) => { try { return await require('./rag').retrieveRelevantFiles(projectId, q, k) } catch { return [] } },
  snapshot: (a) => require('./fileHistory').snapshotBeforeOverwrite(a),
  officeMode: () => { try { return require('./gemini').getStatus().officeMode } catch { return false } },
  playbook: (project) => require('./team').playbookBlock(require('./team').readPlaybook(project.path)) + (require('./copilot/rules').read(project.path, { max: 4000 }).block || ''),
  memory: (project, query) => require('./projectMemory').block(project.path, query),
  remember: (project, task) => require('./projectMemory').recordTask(project.path, task),
})

// ── small helpers ────────────────────────────────────────────────
const STAGE_LABEL = { analyst: 'Analyst', architect: 'Architect', developer: 'Developer', reviewer: 'Reviewer', tester: 'Tester', lead: 'Tech Lead' }
const L = (task, msg) => { try { live.step(task._id, msg) } catch {} }
// every AI call of a task streams into the live view and leaves a step behind
const liveDeps = (task, deps) => ({
  ...deps,
  ai: async (o) => {
    const who = task.stage === 'tester' ? 'Developer (auto-fix)' : STAGE_LABEL[task.stage] || task.stage
    live.startStream(task._id, who); L(task, `Asking the AI — ${who}…`)
    const t0 = Date.now()
    const out = await deps.ai({ ...o, onToken: (d) => (d == null ? live.resetStream(task._id) : live.append(task._id, d)) })
    L(task, `${who}: answer received (${String(out).length} characters, ${Math.round((Date.now() - t0) / 1000)}s)`)
    return out
  },
})
const stamp = () => new Date().toISOString()
const log = (t, msg) => { t.log.push({ t: stamp(), msg }); if (t.log.length > 200) t.log.shift(); t.markModified('log') }
const setStage = (t, k, patch) => { t.stages[k] = { ...(t.stages[k] || {}), ...patch }; t.markModified('stages') }
const readCapped = (abs, n) => { try { const s = fs.readFileSync(abs, 'utf-8'); return s.length > n ? s.slice(0, n) + '\n/* …truncated… */' : s } catch { return null } }
const pbText = async (deps, project) => (deps.playbook ? await deps.playbook(project) : '') || ''
// what the team already decided/learned (.mernpilot/memory.md) — never allowed to break a task if unreadable
const memText = async (deps, project, task) => { try { return (deps.memory ? await deps.memory(project, `${task.title || ''} ${task.description || ''}`) : '') || '' } catch { return '' } }
const fbText = (t, k) => (t.feedback?.[k] || []).map((f, i) => `${i + 1}. ${f}`).join('\n')

const ROLE = {
  analyst: `You are a Senior Business Analyst + Tech Lead with 20+ years of MERN and enterprise experience. The developer receiving this task is NEW to this company's domain and code. Make the task clear, find the hidden requirements, explain domain words simply.`,
  architect: `You are a Principal Software Architect (MERN, 25+ years). Design the smallest correct change that fits THIS codebase's existing patterns. Think about data flow, validation, security, errors, backward compatibility.`,
  developer: `You are a Senior Full-Stack Developer (MERN, 20+ years). You write production-quality code that matches the existing style. Minimal diff. No unrelated refactors. Validate input, handle errors, never hard-code secrets, never touch .env.`,
  reviewer: `You are a strict Code Reviewer and Security Engineer. You review ONLY the diff you are given against the task and acceptance criteria. Be specific and short. Do not invent problems.`,
  tester: `You are a QA/Test Engineer. Write focused, deterministic tests with no network and no real database (mock them).`,
  lead: `You are a Tech Lead and Project Manager mentoring a developer who is new to this domain. Be plain, honest, and practical.`,
}

const DEV_FORMAT = `OUTPUT FORMAT (strict, nothing else outside these blocks except a one-line note):

To change an EXISTING file use SEARCH/REPLACE (SEARCH must match the file text exactly and be unique):
=== EDIT: relative/path/file.js ===
<<<<<<< SEARCH
exact existing lines
=======
new lines
>>>>>>> REPLACE
=== END ===

To create a NEW file (or fully rewrite a SMALL existing file under ~80 lines) output its COMPLETE content. NEVER use FILE for a big existing file: use several small EDIT blocks instead (output is limited, a long file gets cut off and the cut-off part would be deleted):
=== FILE: relative/path/new.js ===
complete file content
=== END ===

Paths are relative to the project root. Never use "... existing code ..." placeholders.`

// ── context ──────────────────────────────────────────────────────
const buildContext = async (task, project, deps, extraQuery = '') => {
  const scan = await deps.getScan(project)
  const files = scan?.files || []
  const root = project.path
  const rel = (p) => P.relOf(root, p)
  const structure = files.slice(0, 120).map(f => {
    const bits = []
    if (f.routes?.length) bits.push(f.routes.slice(0, 4).map(r => `${(r.method || '').toUpperCase()} ${r.path}`).join(', '))
    if (f.models?.length) bits.push('models: ' + f.models.map(m => m.name).join(','))
    return `${rel(f.path)} [${f.type}]${bits.length ? ' — ' + bits.join(' | ') : ''}`
  }).join('\n')
  const hits = await deps.retrieve(project._id, `${task.title} ${task.description} ${extraQuery}`.slice(0, 600), 6)
  let hitRel = (hits || []).map(h => rel(h.filePath)).filter(Boolean)
  // Project brain: the project's real conventions + files picked by name/function/import-graph
  // (adds models, services and callers that plain retrieval misses). An accuracy boost, never a blocker.
  let conventions = ''
  try {
    const brain = require('./brain'), idx = require('./learn').indexScan(scan, root)
    conventions = brain.conventions(idx).map(l => `- ${l}`).join('\n')
    const q = `${task.title} ${task.description} ${extraQuery}`.slice(0, 800)
    hitRel = [...new Set([...hitRel, ...brain.contextFor({ idx, query: q, maxFiles: 6, budget: 1e9, perFile: 10 }).map(f => f.rel)])]
  } catch { /* ignore */ }
  L(task, `Reading the project: ${files.length} files known; most relevant: ${hitRel.slice(0, 6).join(', ') || '(none matched)'}`)
  return { files, knownAbs: files.map(f => f.path), structure, hitRel, root, conventions }
}

const filesBlock = (root, relPaths, perFile = 6000, total = 16000) => {
  let used = 0, out = ''
  for (const r of relPaths) {
    let abs; try { abs = P.resolveInProject(root, r) } catch { continue }
    const c = readCapped(abs, perFile)
    if (c == null || used + c.length > total) continue
    used += c.length
    out += `\n--- ${P.toPosix(r)} ---\n${c}\n`
  }
  return out || '(no existing files shown)'
}

// ── stages: analyst / architect (text, with gate) ────────────────
const runAnalyst = async (task, project, deps) => {
  const ctx = await buildContext(task, project, deps)
  const fb = fbText(task, 'analyst')
  const memory = await memText(deps, project, task)
  const out = await deps.ai({
    messages: [
      { role: 'system', content: ROLE.analyst },
      { role: 'user', content: `TASK: ${task.title || ''}\n${task.description}\n\nPROJECT FILES:\n${ctx.structure.slice(0, 5000)}\n${ctx.conventions ? `\nPROJECT CONVENTIONS (detected from the code):\n${ctx.conventions}\n` : ''}${memory}${fb ? `\nDEVELOPER ANSWERS / FEEDBACK SO FAR:\n${fb}\n` : ''}
Respond in markdown with exactly these sections:
## Understanding
(2-4 lines, plain words)
## Domain terms
(explain any business/technical jargon in the task simply; "None" if nothing)
## Assumptions
## Questions
(ONLY questions that block the work; "None" if you can proceed)
## Acceptance criteria
(checklist of testable items)` },
    ], maxTokens: 1400, temperature: 0.3, quality: 'smart',
  })
  return out
}

const runArchitect = async (task, project, deps) => {
  const playbook = (await pbText(deps, project)) + (await memText(deps, project, task))
  const ctx = await buildContext(task, project, deps, task.stages.analyst?.output || '')
  const fb = fbText(task, 'architect')
  const out = await deps.ai({
    messages: [
      { role: 'system', content: ROLE.architect },
      { role: 'user', content: `TASK:\n${task.description}\n\nANALYST NOTES (approved):\n${(task.stages.analyst?.output || '').slice(0, 3000)}\n${fbText(task, 'analyst') ? `\nDEVELOPER ANSWERS:\n${fbText(task, 'analyst')}\n` : ''}
PROJECT STRUCTURE:\n${ctx.structure.slice(0, 5000)}

LIKELY RELEVANT FILES:\n${filesBlock(ctx.root, ctx.hitRel, 3500, 10000)}
${ctx.conventions ? `\nPROJECT CONVENTIONS (the plan must follow these):\n${ctx.conventions}\n` : ''}${playbook}${fb ? `\nFEEDBACK ON YOUR PREVIOUS PLAN:\n${fb}\n` : ''}
Respond in markdown with exactly these sections:
## Approach
(short, reference real files/functions)
## FILES TO TOUCH
(one per line, format: - relative/path.ext (edit|new): reason  — max 6 files)
## Risks
## How to verify
(commands/steps; mention existing tests if any)
## UI notes
(only if frontend is involved: layout/states/accessibility, follow the project's existing look; else "N/A")` },
    ], maxTokens: 1600, temperature: 0.2, quality: 'smart',
  })
  return out
}

const parseFilesPlan = (text) => {
  const sec = (text.match(/##\s*FILES TO TOUCH\s*\n([\s\S]*?)(?=\n##\s|$)/i) || [])[1] || ''
  const out = []
  for (const line of sec.split('\n')) {
    const m = line.match(/^\s*[-*]\s*`?([^\s`:()]+\.[A-Za-z0-9]+)`?/)
    if (m && !out.includes(m[1])) out.push(m[1])
  }
  return out.slice(0, 6)
}

// ── developer ────────────────────────────────────────────────────
const askDeveloper = async (task, project, deps, ctx, extra) => {
  const playbook = (await pbText(deps, project)) + (await memText(deps, project, task))
  const plan = task.stages.architect?.output || ''
  const planned = task.filesPlan.length ? task.filesPlan : ctx.hitRel.slice(0, 4)
  return deps.ai({
    messages: [
      { role: 'system', content: `${ROLE.developer}\n\n${DEV_FORMAT}` },
      { role: 'user', content: `TASK:\n${task.description}\n\nAPPROVED PLAN:\n${plan.slice(0, 3500)}\n${ctx.conventions ? `\nPROJECT CONVENTIONS (your code must follow these exactly):\n${ctx.conventions}\n` : ''}${playbook}${fbText(task, 'developer') ? `\nREVIEWER/USER FEEDBACK TO ADDRESS:\n${fbText(task, 'developer')}\n` : ''}
CURRENT FILES (exact text, use for SEARCH blocks):\n${filesBlock(ctx.root, planned, 14000, 30000)}
${extra || ''}` },
    ], maxTokens: 6000, temperature: 0.1, quality: 'smart',
  })
}

const runDeveloper = async (task, project, deps) => {
  const ctx = await buildContext(task, project, deps, task.stages.architect?.output || '')
  task.filesPlan = parseFilesPlan(task.stages.architect?.output || '')
  let extra = '', result = { changes: [], errors: ['no output'] }
  for (let attempt = 1; attempt <= 3; attempt++) {
    L(task, `Developer attempt ${attempt}/3`)
    const raw = await askDeveloper(task, project, deps, ctx, extra)
    const blocks = P.parseDeveloperOutput(raw)
    L(task, `Parsed ${blocks.length} code block(s): ${blocks.map(b => `${b.kind} ${b.rel}`).join(', ') || 'none'}`)
    if (!blocks.length) {
      extra = `\nYOUR PREVIOUS ANSWER HAD NO VALID BLOCKS. Output ONLY === EDIT: / === FILE: blocks exactly as specified.\n`
      result = { changes: [], errors: ['model did not follow the output format'] }
      log(task, `developer attempt ${attempt}: bad format, retrying`); continue
    }
    result = P.buildChanges(blocks, ctx.root, ctx.knownAbs)
    const syn = result.changes.map(c => P.syntaxCheck(c.rel, c.proposed)).filter(Boolean)
    const problems = [...result.errors, ...syn.map(s => `syntax error → ${s}`)]
    if (!problems.length && result.changes.length) { result.errors = []; break }
    result.errors = problems
    log(task, `developer attempt ${attempt}: ${problems.length} problem(s), retrying`)
    L(task, `Problems found, asking again: ${problems.slice(0, 2).join(' | ').slice(0, 300)}`)
    const big = [...new Set(problems.map(p => (p.match(/^([^:]+): (?:FILE output|this file is large)/) || [])[1]).filter(Boolean))]
    extra = `\nYOUR PREVIOUS ANSWER HAD PROBLEMS. Fix them and output the corrected blocks again:\n${problems.map(p => '- ' + p).join('\n')}\n${big.length ? `\nFor ${big.join(', ')}: do NOT use FILE. Use EDIT blocks only, each SEARCH block 2-6 exact lines from the CURRENT FILES text above, one edit per change.\n` : ''}`
  }
  if (!result.changes.length || result.errors.length) {
    throw new Error(`Developer could not produce a valid change after 3 attempts: ${result.errors.slice(0, 3).join('; ') || 'no change produced'}. Press Retry, or add feedback to guide it.`)
  }
  task.changes = result.changes
  task.markModified('changes')
  setStage(task, 'developer', { status: 'done', output: `${result.changes.length} file(s) changed: ${result.changes.map(c => c.rel).join(', ')}` })
}

// ── reviewer ─────────────────────────────────────────────────────
const runReviewer = async (task, project, deps) => {
  const playbook = (await pbText(deps, project)) + (await memText(deps, project, task))
  const diff = task.changes.map(c => c.patch).join('\n').slice(0, 14000)
  const junior = task.junior ? `
## Change walkthrough (for a junior developer)
(for EACH changed file: what changed, why it was needed, and ONE concept the developer must understand to own this change)` : ''
  return deps.ai({
    messages: [
      { role: 'system', content: ROLE.reviewer },
      { role: 'user', content: `TASK:\n${task.description}\n\nACCEPTANCE CRITERIA:\n${((task.stages.analyst?.output || '').match(/##\s*Acceptance criteria([\s\S]*)$/i) || [, 'not specified'])[1].slice(0, 1500)}\n${playbook}\nDIFF:\n${diff}

Respond in markdown:
## Verdict
(APPROVE or CHANGES NEEDED, one line)
## Issues
(each as "[HIGH|MEDIUM|LOW] file — problem — fix"; "None" if clean. Include playbook violations)
## Security & edge cases
## Matches acceptance criteria?
(one line per criterion, each starting with PASS or FAIL)${junior}` },
    ], maxTokens: task.junior ? 2000 : 1400, temperature: 0.1, quality: 'smart',
  })
}

// ── junior mode: comprehension check on THEIR OWN diff ───────────
const makeCheck = async (task, deps) => {
  const { parseQuiz } = require('./learn')
  const diff = task.changes.map(c => c.patch).join('\n').slice(0, 9000)
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await deps.ai({
      messages: [
        { role: 'system', content: 'You write a short comprehension check so a developer proves they understand a code change before it is applied. Questions must be answerable by reading the diff: what a line does, why it is needed, what breaks without it, what input it rejects. One correct option each; plausible wrong options. No trick questions.' },
        { role: 'user', content: `TASK: ${task.description}\n\nDIFF:\n${diff}\n\nWrite exactly 3 questions in this format and nothing else:\n### Q1\nQuestion\nA) option\nB) option\nC) option\nD) option\nANSWER: B\nWHY: one sentence` },
      ], maxTokens: 1400, temperature: 0.3, quality: 'smart',
    })
    const qs = parseQuiz(raw).slice(0, 3)
    if (qs.length >= 2) { task.check = { questions: qs, attempts: 0, score: null, passed: false, lastResult: null }; task.markModified('check'); log(task, `comprehension check ready (${qs.length} questions)`); return }
  }
  task.check = null; task.markModified('check'); log(task, 'could not generate a comprehension check — skipped')
}

const gradeCheck = (task, answers) => {
  const c = task.check
  if (!c) throw new Error('There is no comprehension check for this task.')
  const results = c.questions.map((q, i) => ({ picked: answers?.[i] || null, correct: answers?.[i] === q.answer, answer: q.answer, why: q.why }))
  c.attempts = (c.attempts || 0) + 1
  c.score = results.filter(r => r.correct).length
  c.passed = c.score >= Math.ceil(c.questions.length * 2 / 3)
  c.lastResult = results
  task.markModified('check')
  log(task, `comprehension check attempt ${c.attempts}: ${c.score}/${c.questions.length} ${c.passed ? 'passed' : 'not passed'}`)
}

// ── apply / rollback ─────────────────────────────────────────────
const writeChange = async (task, c, deps, label) => {
  await deps.snapshot({ projectId: task.project, filePath: c.abs, source: 'task', label })
  fs.mkdirSync(path.dirname(c.abs), { recursive: true })
  fs.writeFileSync(c.abs, c.proposed, 'utf-8')
}

const applyChanges = async (task, deps) => {
  live.stage(task._id, 'tester', 'Applying'); L(task, `Writing ${task.changes.length} file(s) to disk (each one saved to File History first): ${task.changes.map(c => c.rel).join(', ')}`)
  for (const c of task.changes) await writeChange(task, c, deps, `Task: ${task.title || task.description.slice(0, 40)}`)
  task.applied = true
  log(task, `applied ${task.changes.length} file(s) to disk`)
}

const rollback = async (task, deps) => {
  for (const c of task.changes) {
    if (c.isNew) { try { fs.unlinkSync(c.abs) } catch {} }
    else { await deps.snapshot({ projectId: task.project, filePath: c.abs, source: 'task-rollback', label: 'Before task rollback' }); fs.writeFileSync(c.abs, c.original, 'utf-8') }
  }
  task.applied = false; task.rolledBack = true
  log(task, 'rolled back all files to their original content')
}

// ── tester: verification ─────────────────────────────────────────
const runCommand = (cmd, cwd, timeoutMs = 120000) => new Promise((resolve) => {
  let out = '', done = false
  const child = spawn(cmd, { cwd, shell: true, env: { ...process.env, CI: 'true', FORCE_COLOR: '0', NO_COLOR: '1' } })
  const finish = (code, timedOut) => { if (done) return; done = true; clearTimeout(timer); resolve({ code, timedOut, output: P.tail(out) }) }
  const timer = setTimeout(() => { try { child.kill() } catch {} ; out += '\n[killed: timeout]'; finish(124, true) }, timeoutMs)
  child.stdout.on('data', d => { out += d; if (out.length > 60000) out = out.slice(-30000) })
  child.stderr.on('data', d => { out += d; if (out.length > 60000) out = out.slice(-30000) })
  child.on('error', e => { out += `\n${e.message}`; finish(1) })
  child.on('close', code => finish(code ?? 1))
})

const FRONT_FILE = /\.(jsx|tsx|ts|css|scss|html|vue|svelte)$/i
// Which checks to run for the changed files: the project's tests, and — for front-end changes — a real build
// (catches broken imports / JSX that a syntax check cannot). Vite builds go to a temp dir so the project is not polluted.
const detectTestTargets = (root, changed) => {
  const dirs = [path.join(root, 'backend'), path.join(root, 'frontend'), root]
  const picked = new Map(), notes = []
  const add = (dir, cmd, timeout) => { const l = picked.get(dir) || []; l.push({ dir, cmd, timeout }); picked.set(dir, l) }
  const seen = new Set()
  for (const dir of dirs) {
    const mine = changed.filter(c => dirs.filter(d => c.abs.startsWith(d + path.sep)).sort((x, y) => y.length - x.length)[0] === dir)
    if (!mine.length || seen.has(dir)) continue
    seen.add(dir)
    const label = P.relOf(root, dir) || '.'
    let scripts
    try { scripts = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8')).scripts || {} } catch { continue }
    if (!fs.existsSync(path.join(dir, 'node_modules'))) { notes.push(`${label}: node_modules missing (run npm install) — checks skipped`); continue }
    if (scripts.test && !/no test specified/i.test(scripts.test)) add(dir, 'npm test', 120000)
    else notes.push(`${label}: no test script`)
    if (scripts.build && /\bvite\s+build\b/.test(scripts.build) && mine.some(c => FRONT_FILE.test(c.rel))) {
      const out = path.join(require('os').tmpdir(), `mp-build-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
      add(dir, `npm run build -- --outDir "${out}" --emptyOutDir`, 240000)
    }
  }
  return { targets: [...picked.values()].flat(), notes }
}

const verify = async (task, project) => {
  live.stage(task._id, 'tester', 'Tester')
  const checks = []
  const syn = task.changes.map(c => P.syntaxCheck(c.rel, fs.existsSync(c.abs) ? fs.readFileSync(c.abs, 'utf-8') : '')).filter(Boolean)
  L(task, `Checking syntax of ${task.changes.length} changed file(s)`)
  checks.push({ name: 'Syntax check', passed: syn.length === 0, output: syn.join('\n') || `${task.changes.length} file(s) parse OK` })
  const { targets, notes } = detectTestTargets(project.path, task.changes)
  for (const t of targets) {
    L(task, `Running ${t.cmd.replace(/ -- --outDir.*$/, '')} in ${P.relOf(project.path, t.dir) || '.'}`)
    const r = await runCommand(t.cmd, t.dir, t.timeout || 120000)
    L(task, `${t.cmd.replace(/ -- --outDir.*$/, '')}: ${r.code === 0 ? 'passed' : 'FAILED'}`)
    checks.push({ name: `${t.cmd.replace(/ -- --outDir.*$/, '')} (${P.relOf(project.path, t.dir) || '.'})`, passed: r.code === 0, output: r.output })
  }
  if (!targets.length) checks.push({ name: 'Project tests', passed: true, skipped: true, output: notes.join('\n') || 'No runnable test script found for the changed files.' })
  return { passed: checks.every(c => c.passed), checks }
}

const maybeWriteTests = async (task, project, deps) => {
  const backend = path.join(project.path, 'backend')
  let hasJest = false
  try { const pj = JSON.parse(fs.readFileSync(path.join(backend, 'package.json'), 'utf-8')); hasJest = !!({ ...pj.dependencies, ...pj.devDependencies }).jest } catch {}
  const changedBackend = task.changes.filter(c => c.abs.startsWith(backend + path.sep) && /\.(js|cjs|mjs)$/.test(c.rel) && !/\.test\./.test(c.rel))
  if (!hasJest || !changedBackend.length) { log(task, 'write-tests skipped (needs jest in backend/ and a changed backend .js file)'); return }
  const raw = await deps.ai({
    messages: [
      { role: 'system', content: `${ROLE.tester}\n\nOutput ONE new test file using Jest, in this format only:\n=== FILE: backend/tests/<name>.task.test.js ===\ncomplete test file\n=== END ===` },
      { role: 'user', content: `Write tests for this change. Mock anything external.\nTASK: ${task.description}\n\nCHANGED CODE:\n${changedBackend.map(c => `--- ${c.rel} ---\n${c.proposed.slice(0, 5000)}`).join('\n')}` },
    ], maxTokens: 2500, temperature: 0.1, quality: 'smart',
  })
  const { changes, errors } = P.buildChanges(P.parseDeveloperOutput(raw), project.path, [])
  const ok = changes.filter(c => c.isNew && /\.test\.[cm]?js$/.test(c.rel) && !P.syntaxCheck(c.rel, c.proposed))
  if (!ok.length) { log(task, `test generation produced nothing usable ${errors[0] || ''}`); return }
  for (const c of ok) { await writeChange(task, c, deps, 'Task: generated test'); task.changes.push(c) }
  task.markModified('changes')
  log(task, `wrote ${ok.length} test file(s): ${ok.map(c => c.rel).join(', ')}`)
}

const fixFailures = async (task, project, deps, failureText) => {
  const allowed = new Set(task.changes.map(c => c.abs))
  const ctx = await buildContext(task, project, deps)
  const current = task.changes.map(c => `--- ${c.rel} ---\n${fs.existsSync(c.abs) ? fs.readFileSync(c.abs, 'utf-8').slice(0, 7000) : ''}`).join('\n')
  const raw = await deps.ai({
    messages: [
      { role: 'system', content: `${ROLE.developer}\n\n${DEV_FORMAT}\nYou may ONLY change these files: ${task.changes.map(c => c.rel).join(', ')}.` },
      { role: 'user', content: `The change fails verification. Fix the root cause (do not weaken or delete tests just to pass).\n\nTASK:\n${task.description}\n\nFAILURES:\n${failureText.slice(0, 5000)}\n\nCURRENT FILE CONTENT:\n${current}` },
    ], maxTokens: 5000, temperature: 0.1, quality: 'smart',
  })
  const blocks = P.parseDeveloperOutput(raw).filter(b => { try { return allowed.has(P.resolveInProject(project.path, b.rel, ctx.knownAbs)) } catch { return false } })
  const { changes, errors } = P.buildChanges(blocks, project.path, ctx.knownAbs)
  if (!changes.length) { log(task, `auto-fix produced no usable change ${errors[0] || ''}`); return false }
  for (const c of changes) {
    if (P.syntaxCheck(c.rel, c.proposed)) continue
    const orig = task.changes.find(x => x.abs === c.abs)
    await writeChange(task, c, deps, 'Task: auto-fix after failed verification')
    orig.proposed = c.proposed
    orig.patch = require('diff').createTwoFilesPatch(orig.isNew ? '/dev/null' : orig.rel, orig.rel, orig.original, orig.proposed, '', '', { context: 3 })
  }
  task.markModified('changes')
  log(task, `auto-fix applied to ${changes.map(c => c.rel).join(', ')}`)
  return true
}

const runTester = async (task, project, deps) => {
  if (!task.applied) {
    await applyChanges(task, deps)
    if (task.writeTests) await maybeWriteTests(task, project, deps)
    await task.save()
  }
  task.testRuns = []
  for (let attempt = 1; attempt <= MAX_FIX + 1; attempt++) {
    const t0 = Date.now()
    const v = await verify(task, project)
    task.testRuns.push({ attempt, passed: v.passed, checks: v.checks, ms: Date.now() - t0 })
    task.markModified('testRuns')
    log(task, `verification #${attempt}: ${v.passed ? 'PASSED' : 'FAILED'}`)
    await task.save()
    if (v.passed) { task.testsPassed = true; break }
    task.testsPassed = false
    if (attempt > MAX_FIX) break
    const failText = v.checks.filter(c => !c.passed).map(c => `[${c.name}]\n${c.output}`).join('\n\n')
    const changed = await fixFailures(task, project, deps, failText)
    await task.save()
    if (!changed) break
  }
  setStage(task, 'tester', { status: 'done', output: task.testsPassed ? `All checks passed (attempt ${task.testRuns.length})` : `Checks still failing after ${task.testRuns.length} run(s)` })
}

// ── tech lead summary ────────────────────────────────────────────
const runLead = async (task, deps) => {
  return deps.ai({
    messages: [
      { role: 'system', content: ROLE.lead },
      { role: 'user', content: `TASK:\n${task.description}\n\nFILES CHANGED:\n${task.changes.map(c => '- ' + c.rel + (c.isNew ? ' (new)' : '')).join('\n')}\n\nVERIFICATION: ${task.testsPassed ? 'passed' : 'NOT fully passing'} after ${task.testRuns.length} run(s)\n${task.testRuns.at(-1)?.checks.map(c => `- ${c.name}: ${c.passed ? 'pass' : 'FAIL'}${c.skipped ? ' (skipped)' : ''}`).join('\n') || ''}\n\nREVIEW NOTES:\n${(task.stages.reviewer?.output || '').slice(0, 1500)}

Write markdown with these sections:
## What was done
## Why this way
## How it was verified (be honest about what was NOT tested)
## Risks / follow-ups
## Say this to your manager
(3-4 sentence status update, plain words)
## Concepts worth learning
(3-5 bullets, only things in THIS change)
## Suggested commit message
(one conventional-commit line)` },
    ], maxTokens: 1300, temperature: 0.3, quality: 'smart',
  })
}

// ── orchestration ────────────────────────────────────────────────
const timed = async (task, key, fn) => {
  const t0 = Date.now()
  setStage(task, key, { status: 'running', startedAt: stamp() })
  live.stage(task._id, key, STAGE_LABEL[key]); L(task, `${STAGE_LABEL[key]} started`)
  await task.save()
  const out = await fn()
  setStage(task, key, { status: 'done', ms: Date.now() - t0, ...(typeof out === 'string' ? { output: out } : {}) })
  return out
}

// Runs from task.stage until the next gate (or the end). Never throws — failures land in task.error.
const advance = async (task, project, rawDeps = defaultDeps()) => {
  const deps = liveDeps(task, rawDeps)
  live.begin(task._id, task.stage, STAGE_LABEL[task.stage])
  try {
    task.status = 'running'; task.error = ''; await task.save()
    for (let guard = 0; guard < 12; guard++) {
      const k = task.stage
      if (k === 'analyst') { await timed(task, 'analyst', () => runAnalyst(task, project, deps)); task.status = 'awaiting_approval'; log(task, 'analyst done — waiting for approval'); await task.save(); return }
      if (k === 'architect') { await timed(task, 'architect', async () => { const o = await runArchitect(task, project, deps); task.filesPlan = parseFilesPlan(o); return o }); task.status = 'awaiting_approval'; log(task, 'architect done — waiting for approval'); await task.save(); return }
      if (k === 'developer') { await timed(task, 'developer', () => runDeveloper(task, project, deps)); task.stage = 'reviewer'; await task.save(); continue }
      if (k === 'reviewer') { await timed(task, 'reviewer', () => runReviewer(task, project, deps)); if (task.junior) await makeCheck(task, deps); task.status = 'awaiting_approval'; log(task, 'diff ready — waiting for your approval before touching any file'); await task.save(); return }
      if (k === 'tester') { await timed(task, 'tester', () => runTester(task, project, deps)); task.stage = 'lead'; await task.save(); continue }
      if (k === 'lead') {
        task.summary = await timed(task, 'lead', () => runLead(task, deps))
        task.stage = 'done'; task.status = 'done'; log(task, 'task complete')
        try { if (deps.remember) await deps.remember(project, task) } catch (e) { log(task, `could not write project memory: ${e.message}`) }
        await task.save(); return
      }
      break
    }
  } catch (e) {
    console.error('[task]', e.message)
    task.status = 'failed'; task.error = e.message; setStage(task, task.stage, { status: 'failed' }); log(task, `failed at ${task.stage}: ${e.message}`)
    try { await task.save() } catch {}
  } finally { live.finish(task._id) }
}

const start = (task, project, deps) => { task.officeMode = (deps || defaultDeps()).officeMode(); log(task, `task created${task.officeMode ? ' (Office Mode)' : ''}`); return advance(task, project, deps) }

// action: approve | revise | retry | fix_review | cancel | rollback
const act = async (task, project, action, feedback, deps = defaultDeps()) => {
  if (action === 'cancel') { task.status = 'cancelled'; log(task, 'cancelled by user'); await task.save(); return }
  if (action === 'rollback') {
    if (!task.applied) throw new Error('Nothing is applied to roll back.')
    await rollback(task, deps); task.status = 'cancelled'; await task.save(); return
  }
  if (action === 'retry') { if (task.status !== 'failed') throw new Error('Only a failed task can be retried.'); return advance(task, project, deps) }
  if (task.status !== 'awaiting_approval') throw new Error('Task is not waiting for approval.')
  const cur = task.stage
  if (action === 'check') {
    if (cur !== 'reviewer') throw new Error('The comprehension check belongs to the diff gate.')
    gradeCheck(task, feedback)
    await task.save(); return
  }
  if (action === 'approve') {
    if (!GATES[cur]) throw new Error('Nothing to approve at this stage.')
    if (cur === 'reviewer' && task.junior && task.check && !task.check.passed) throw new Error('Junior mode: pass the comprehension check before approving the diff.')
    setStage(task, cur, { approved: true }); task.stage = GATES[cur]; log(task, `${cur} approved`)
    return advance(task, project, deps)
  }
  if (action === 'revise' || action === 'fix_review') {
    const text = action === 'fix_review' ? `Fix the issues in this review:\n${task.stages.reviewer?.output || ''}` : (feedback || '').trim()
    if (!text) throw new Error('Write what you want changed.')
    const target = cur === 'reviewer' ? 'developer' : cur
    task.feedback[target] = [...(task.feedback[target] || []), text.slice(0, 2000)]; task.markModified('feedback')
    task.stage = target; log(task, `revision requested at ${cur}`)
    return advance(task, project, deps)
  }
  throw new Error(`Unknown action: ${action}`)
}

module.exports = { start, act, advance, parseFilesPlan, detectTestTargets, STAGES, _defaultDeps: defaultDeps }
