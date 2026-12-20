// services/copilot/loop.js — the agent loop: think → act (tools) → observe → repeat → verify → answer.
// Dependencies are injected (ai, skills, memory, …) so the whole loop is testable without AI keys or a database.
const fs = require('fs')
const path = require('path')
const protocol = require('./protocol')
const T = require('./tools')
const ctxMgr = require('./context')
const prompt = require('./prompt')
const planner = require('./plan')
const P = require('../taskParse')

const MAX_STEPS = +process.env.COPILOT_MAX_STEPS || 25
const MAX_MS = +process.env.COPILOT_MAX_MINUTES * 60000 || 10 * 60000
const CONTEXT_BUDGET = +process.env.COPILOT_CONTEXT_TOKENS || 24000
const MAX_CALLS_PER_TURN = 3

const FORMAT_HELP = 'Your last reply contained a malformed <tool> block. Use exactly:\n<tool name="read_file">\npath: some/file.js\n</tool>\n(for edits add a SEARCH/REPLACE block; for new files add a line with --- then the content). Try again.'
const VERIFY_NUDGE = 'You changed files but have not verified them yet. Call check_syntax (and run_command with the project\'s tests/lint if this mode allows it), fix anything that fails, then give your final answer. If verification is impossible, say so plainly in the answer.'
const EMPTY_NUDGE = 'Your reply was empty. Either call a tool, or give your final answer to the user.'
const WRAP_UP = 'You have run out of steps. Do NOT call tools. In your reply: say what is done, what is not finished, and what the user should do next. Be honest about anything unverified.'

const text = (r) => (typeof r === 'string' ? r : r?.text || '')

// @file mentions and the open file are loaded for the model up front (saves steps, and counts as "read")
const preload = (env, message, currentFile) => {
  const picks = []
  for (const m of (message.match(/@[\w./\\-]+/g) || []).slice(0, 4)) picks.push(m.slice(1))
  if (currentFile) picks.unshift(currentFile)
  const out = [], seen = new Set()
  for (const p of picks) {
    try {
      const rel = path.isAbsolute(p) ? path.relative(env.root, p) : p
      const a = P.resolveInProject(env.root, rel, env.knownAbs)
      if (seen.has(a) || !fs.existsSync(a) || !fs.statSync(a).isFile() || fs.statSync(a).size > 200000) continue
      seen.add(a); env.seen.add(a)
      const lines = fs.readFileSync(a, 'utf-8').split('\n')
      out.push(`--- ${P.relOf(env.root, a)} (${lines.length} lines${lines.length > 250 ? ', first 250 shown' : ''}) ---\n${lines.slice(0, 250).join('\n')}`)
    } catch { /* not a readable project file */ }
  }
  return out
}

const run = async ({ project, message, session, mode = 'review', deps, emit = () => {}, signal, currentFile = null, maxSteps = MAX_STEPS, memoryCtx = null, images = null, allow = null, rolePrompt = '' }) => {
  const t0 = Date.now()
  let overview = null; try { overview = await deps.context?.(message) } catch { /* optional */ }
  const env = T.createEnv({ root: project.path, mode, deps, emit, knownAbs: overview?.knownAbs || [], allow })
  env.signal = signal || null
  if (overview?.ruleSources?.length) { try { emit({ type: 'rules', sources: overview.ruleSources }) } catch { /* optional */ } }
  // Build the semantic code-search index in the background while the model thinks (first search is then instant).
  try { require('./semantic').warm(project.path) } catch { /* optional */ }
  // Refresh the online skill libraries in the background (cheap disk-cache check; first cold fetch happens once).
  try { deps.skills?.prewarm?.() } catch { /* optional */ }
  // Embed memory/session documents in the background so a later hybrid recall is instant.
  try { deps.memoryWarm?.() } catch { /* optional */ }
  // MCP tools (configured in .mernpilot/mcp.json / .mcp.json / ~/.mernpilot/mcp.json) become tools for this run.
  let mcpDefs = []
  try { if (deps.mcp?.load) mcpDefs = await deps.mcp.load() } catch { mcpDefs = [] }
  if (mcpDefs.length && deps.mcp?.call && !env.allow) { try { T.attachMcp(env, mcpDefs, deps.mcp.call) } catch { /* mcp is optional */ } }
  const send = (e) => { try { emit(e) } catch { /* a closed client must not stop the run */ } }
  const usage = { steps: 0, tools: 0, ms: 0, provider: null, model: null }
  const history = []
  let answer = '', error = null, summary = session?.summary || ''

  // ── prompt ──
  let skillList = deps.skills?.list?.() || []
  let routed = null, skillBlock = ''
  if (deps.skills?.route) {
    try { routed = await deps.skills.route(message) } catch { routed = null }
  }
  if (routed) {
    skillList = routed.all || skillList
    const relevant = routed.relevant || []
    skillBlock = deps.skills.promptBlock ? deps.skills.promptBlock(relevant, skillList) : deps.skills.indexBlock?.(relevant.length ? relevant : skillList) || ''
    if (routed.online?.length) send({ type: 'skill_online', names: routed.online.slice() })
  } else {
    skillBlock = deps.skills?.indexBlock?.(skillList) || ''
  }
  const system = prompt.build({
    projectName: project.name || path.basename(project.path), mode: env.mode, tools: T.docs(env),
    conventions: overview?.conventions || [], playbook: overview?.playbook || '', memory: deps.memoryBlock?.(message) || '',
    skills: skillBlock, rules: overview?.rulesBlock || '', rolePrompt,
  })
  const hints = []
  // Screenshots the user pasted: read them once with a vision model and add its description to the request text.
  let imageNotes = ''
  if (Array.isArray(images) && images.length) {
    const id = 'vision'
    send({ type: 'tool', id, name: 'read_screenshot', summary: `${images.length} image${images.length > 1 ? 's' : ''}: ${images.map(i => (i && i.name) || 'screenshot').join(', ').slice(0, 80)}` })
    try {
      if (!deps.vision) throw new Error('no vision model is configured')
      imageNotes = String(await deps.vision(images) || '').trim()
      if (!imageNotes) throw new Error('the vision model returned an empty description')
      send({ type: 'observation', id, name: 'read_screenshot', ok: true, preview: imageNotes.slice(0, 1200) })
    } catch (e) {
      imageNotes = `(A screenshot was attached but could not be read: ${e.message}. Ask the user to type the error text or describe the screen.)`
      send({ type: 'observation', id, name: 'read_screenshot', ok: false, preview: e.message })
    }
  }
  const fullAsk = imageNotes ? `${message}\n\n[Attached screenshots — described by a vision model]\n${imageNotes}` : message
  const matched = routed ? (routed.relevant || []) : (deps.skills?.match?.(skillList, message) || [])
  if (matched.length) { hints.push(`Skills that look relevant: ${matched.map(s => s.name).join(', ')} — load_skill the best match before you start.`); send({ type: 'skill_hint', names: matched.map(s => s.name) }) }
  if (currentFile) hints.push(`The user has this file open in the editor: ${path.isAbsolute(currentFile) ? P.relOf(env.root, currentFile) : currentFile}`)
  const pre = preload(env, fullAsk, currentFile)
  let plan = ''
  if (deps.plan && planner.shouldPlan(fullAsk)) {
    send({ type: 'status', text: 'Planning…' })
    plan = await deps.plan({ message: fullAsk, overview: overview?.structure || '' }) || ''
    if (plan) send({ type: 'plan', text: plan })
  }
  const userContent = [hints.join('\n'), plan ? `PLAN (from a planning pass — follow it unless the code proves it wrong):\n${plan}` : '', pre.length ? `Files already loaded for you (you may edit them without reading again):\n${pre.join('\n\n')}` : '', `USER REQUEST:\n${fullAsk}`].filter(Boolean).join('\n\n')

  let messages = [
    { role: 'system', content: system },
    ...(summary ? [{ role: 'user', content: `<conversation_summary>\n${summary}\n</conversation_summary>` }, { role: 'assistant', content: 'Noted.' }] : []),
    ...(session?.messages || []).map(m => ({ role: m.role, content: m.content })),
    { role: 'user', content: userContent },
  ]

  const guard = { verify: false, todo: false, review: false, autoTest: 0, empty: 0, format: 0, sig: new Map() }
  let reviewIssues = []
  send({ type: 'start', mode: env.mode, skills: skillList.length })

  try {
    for (let step = 1; step <= maxSteps + 1; step++) {
      if (signal?.aborted) { error = 'Stopped by you.'; break }
      if (Date.now() - t0 > MAX_MS) { error = 'Time limit reached.'; break }
      const wrapUp = step === maxSteps + 1
      if (wrapUp) messages = [...messages, { role: 'user', content: WRAP_UP }]

      const c = await ctxMgr.compact({ messages, ai: deps.ai, budget: CONTEXT_BUDGET, emit: send })
      messages = c.messages; if (c.summary) summary = c.summary

      const t1 = Date.now()
      send({ type: 'thinking', step })
      let raw
      try { raw = await deps.ai({ messages, maxTokens: 3200, temperature: 0.2, quality: 'smart' }) }
      catch (e) { error = e.message; break }
      usage.steps = step; if (raw?.provider) { usage.provider = raw.provider; usage.model = raw.model }
      const out = protocol.parse(text(raw))
      if (out.thought) send({ type: 'thought', step, text: out.thought.slice(0, 1500) })

      // ── final answer? ──
      if (!out.calls.length || wrapUp) {
        if (out.malformed && !wrapUp && guard.format++ < 2) { messages.push({ role: 'assistant', content: text(raw) }, { role: 'user', content: FORMAT_HELP }); continue }
        if (!out.text.trim() && !wrapUp && guard.empty++ < 2) { messages.push({ role: 'assistant', content: text(raw) || '(empty)' }, { role: 'user', content: EMPTY_NUDGE }); continue }
        if (!wrapUp && env.mode === 'auto' && env.changedRel.size && !env.verified && guard.autoTest < 3 && !env.asked) {
          const tc = T.detectTestCommand(env.root)
          if (tc) {
            guard.autoTest++; const id = `auto.${guard.autoTest}`
            send({ type: 'tool', id, name: 'run_command', summary: `${tc.command}${tc.cwd ? ` (in ${tc.cwd}/)` : ''} — automatic check` })
            const r = await T.execute(env, { name: 'run_command', args: { command: tc.command, cwd: tc.cwd }, text: '' })
            usage.tools++; send({ type: 'observation', id, name: 'run_command', ok: r.ok, preview: r.output.slice(0, 1200) })
            messages.push({ role: 'assistant', content: text(raw) }, { role: 'user', content: `${protocol.observation([r])}\nThe system ran the project's tests automatically after your changes. ${r.ok ? 'They passed. If you are done, give your final answer.' : 'They FAILED. Find out whether your change caused it, fix it, and continue. Do not claim success.'}` })
            continue
          }
        }
        if (!wrapUp && env.changedRel.size && !env.verified && !guard.verify && !env.asked) { guard.verify = true; send({ type: 'status', text: 'Checking the work before answering…' }); messages.push({ role: 'assistant', content: text(raw) }, { role: 'user', content: VERIFY_NUDGE }); continue }
        if (!wrapUp && !guard.review && env.changedRel.size && deps.review && !env.asked) {
          guard.review = true; send({ type: 'status', text: 'Independent review of the diff…' })
          reviewIssues = await deps.review({ message, changes: T.changeSet(env) }) || []
          send({ type: 'review', issues: reviewIssues })
          const bugs = reviewIssues.filter(i => i.severity === 'bug')
          if (bugs.length) { messages.push({ role: 'assistant', content: text(raw) }, { role: 'user', content: `An independent reviewer read your diff and reports possible bugs:\n${bugs.map(b => `- ${b.text}`).join('\n')}\nCheck each one against the code. Fix the real problems (then verify again). If one is wrong, say why in your final answer.` }); continue }
        }
        const open = env.todos.filter(t => t.status !== 'done')
        if (!wrapUp && open.length && !guard.todo && env.changedRel.size) { guard.todo = true; messages.push({ role: 'assistant', content: text(raw) }, { role: 'user', content: `Your todo list still has open items:\n${open.map(t => `- ${t.text}`).join('\n')}\nFinish them, or say in your answer why each was skipped, then answer.` }); continue }
        answer = out.text.trim() || (wrapUp ? 'I ran out of steps before finishing — see the staged changes and the todo list.' : '')
        break
      }

      // ── run tool calls ──
      if (out.text) send({ type: 'say', text: out.text.slice(0, 600) })
      const calls = out.calls.slice(0, MAX_CALLS_PER_TURN)
      const results = []
      for (let i = 0; i < calls.length; i++) {
        const call = calls[i], tool = T.getTool(env, call.name)
        if (i > 0 && tool && !tool.readOnly) { results.push({ name: call.name, ok: false, output: 'Skipped: only one edit/command per turn. Send it again on its own.' }); continue }
        if (i > 0 && !T.getTool(env, calls[0].name)?.readOnly) { results.push({ name: call.name, ok: false, output: 'Skipped: send one action per turn after an edit/command.' }); continue }
        const sig = `${call.name}|${JSON.stringify(call.args)}|${(call.edits || []).length}|${(call.content || call.text || '').length}`
        const n = (guard.sig.get(sig) || 0) + 1; guard.sig.set(sig, n)
        const id = `${step}.${i + 1}`
        send({ type: 'tool', id, name: call.name, summary: T.summarize(call) })
        let r
        if (n >= 4) r = { name: call.name, ok: false, output: 'You have made this exact call several times with the same result. Change your approach (a different search, read another file) or give your final answer.' }
        else r = await T.execute(env, call)
        usage.tools++
        results.push(r)
        send({ type: 'observation', id, name: call.name, ok: r.ok, preview: r.output.slice(0, 1200) })
        if (env.asked) break
      }
      messages.push({ role: 'assistant', content: text(raw) }, { role: 'user', content: protocol.observation(results) })
      if (env.asked) { answer = env.asked; break }
      if ([...guard.sig.values()].some(n => n >= 6)) { error = 'The agent kept repeating the same step and was stopped.'; break }
    }
  } catch (e) { error = e.message }
  usage.ms = Date.now() - t0

  const changes = T.changeSet(env)
  if (error && !answer) answer = changes.length ? `I was stopped before finishing (${error}) — the changes made so far are listed for review.` : `Stopped: ${error}`

  // ── remember durable lessons (best effort, shown to the user) ──
  let memorySaved = []
  if (!error && !env.asked && deps.reflect && (changes.length || usage.steps >= 6)) {
    try { memorySaved = await deps.reflect({ task: message, answer, changed: changes.map(c => c.path) }) || [] } catch { /* optional */ }
    if (memorySaved.length) send({ type: 'memory', saved: memorySaved })
  }
  return { plan, review: reviewIssues, answer, changes, todos: env.todos, asked: env.asked, error, usage, summary, memorySaved, verified: env.verified, mode: env.mode, changedFiles: [...env.changedRel] }
}

module.exports = { run, preload }
