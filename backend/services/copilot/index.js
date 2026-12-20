// services/copilot/index.js — wires the agent loop to the real app (AI providers, scan index, memory, skills, file history).
const path = require('path')
const loop = require('./loop')
const skills = require('./skills')
const skillRouter = require('./skillRouter')
const onlineSkills = require('./onlineSkills')
const memory = require('./memory')
const planner = require('./plan')
const feedback = require('./feedback')
const mcp = require('./mcp')
const rules = require('./rules')
const vision = require('./vision')
const subagent = require('./subagent')
const background = require('./background')

// Agent steps carry big prompts, so they go first to providers with generous tokens-per-minute (Gemini, NVIDIA, OpenRouter);
// small helper calls (summaries, reflection) go to the fastest ones. Override with COPILOT_SMART_ORDER / COPILOT_FAST_ORDER.
const list = (v, d) => (v || d).split(',').map(x => x.trim()).filter(Boolean)
const defaultAi = (o) => require('../providers').complete({ ...o, prefer: o.prefer || (o.quality === 'fast'
  ? list(process.env.COPILOT_FAST_ORDER, 'groq,cerebras,gemini,sambanova')
  : list(process.env.COPILOT_SMART_ORDER, 'anthropic,gemini,nvidia,openrouter,sambanova,cloudflare,groq,cerebras')) })

// Everything the loop needs from the app, for one project + user.
const buildDeps = ({ project, user, ai = defaultAi }) => {
  const mctx = { projectRoot: project.path, userId: user?._id || 'local' }
  let cache = null
  const load = async () => {
    if (cache) return cache
    cache = { conventions: [], playbook: '', rulesBlock: '', ruleSources: [], knownAbs: [], structure: '' }
    try {
      const { scan, idx } = await require('../projectIndex').loadIndex(project)
      const files = scan?.files || []
      const rel = (p) => path.relative(project.path, p).split(path.sep).join('/')
      cache.knownAbs = files.map(f => f.path).filter(Boolean)
      cache.conventions = require('../brain').conventions(idx).slice(0, 12)
      cache.structure = `Conventions (detected from the code):\n${cache.conventions.map(l => `- ${l}`).join('\n')}\n\nFiles (${files.length}):\n` + files.slice(0, 150).map(f => {
        const bits = []
        if (f.routes?.length) bits.push(f.routes.slice(0, 4).map(r => `${(r.method || '').toUpperCase()} ${r.path}`).join(', '))
        if (f.models?.length) bits.push('models: ' + f.models.map(m => m.name).join(','))
        if (f.functions?.length && !f.routes?.length) bits.push('fn: ' + f.functions.slice(0, 5).join(','))
        return `${rel(f.path)} [${f.type}]${bits.length ? ' — ' + bits.join(' | ') : ''}`
      }).join('\n')
    } catch { /* no scan yet: the tools fall back to reading the folder */ }
    try { const team = require('../team'); cache.playbook = team.readPlaybook(project.path, 2500) } catch { /* optional */ }
    try { const ruleSet = rules.read(project.path); cache.rulesBlock = ruleSet.block; cache.ruleSources = ruleSet.sources } catch { /* optional */ }
    return cache
  }
  const onlineMs = () => onlineSkills.timeoutMs()
  const skillsDep = {
    list: () => skills.list(project.path),
    load: (n) => skills.load(project.path, n),
    match: skills.match,
    indexBlock: skills.indexBlock,
    promptBlock: skills.promptBlock,
    prewarm: () => { try { onlineSkills.prewarm(project.path) } catch { /* optional */ } },
    // load_skill fallback: if the name is not local, look it up in the online libraries and install it
    loadAny: async (n) => skills.load(project.path, n) || onlineSkills.loadByName(project.path, n, { timeoutMs: onlineMs() }).catch(() => null),
    find: (q) => onlineSkills.find(q, { root: project.path, timeoutMs: onlineMs() }).catch(() => []),
    // Hybrid skill router + online comparison: when the local skills look weak (or an online skill scores clearly
    // higher, e.g. "create a Word document" -> docx, "build an MCP server" -> mcp-builder), the online libraries win.
    // Returns null when routing is unavailable (embeddings failed / COPILOT_SKILL_ROUTER=off) -> old full-list behaviour.
    route: async (message) => {
      let all = skills.list(project.path)
      let r = null
      try { r = await skillRouter.route(all, message) } catch { r = null }
      if (!r) return null
      let relevant = r.relevant || [], online = []
      const localTop = relevant[0]?.score || 0
      if (onlineSkills.enabled()) {
        try {
          // local looks strong -> short budget (don't block on a cold online library); weak -> wait for it
          const budget = localTop >= 0.5 ? Math.min(onlineMs(), 2500) : onlineMs()
          const hits = await onlineSkills.match(message, { root: project.path, timeoutMs: budget, k: 3 })
          const top = hits[0]
          if (top && top.score >= 0.32 && top.score > localTop + 0.06) {
            const chosen = hits.filter(h => h.score >= 0.32 && h.score >= top.score - 0.28).slice(0, 2)
            const installed = []
            for (const h of chosen) {
              const inst = await onlineSkills.ensure(h, { root: project.path, timeoutMs: onlineMs() }).catch(() => null)
              if (inst && !installed.includes(inst.name)) installed.push(inst.name)
            }
            if (installed.length) {
              all = skills.list(project.path)
              online = installed
              // preserve the online ranking order
              relevant = installed.map(n => all.find(s => s.name === n)).filter(Boolean)
            }
          }
        } catch { /* online skills are best-effort */ }
      }
      if (!online.length) relevant = relevant.filter(s => all.some(a => a.name === s.name))
      return { relevant, all, online }
    },
  }
  const mcpDep = {
    load: () => mcp.toolsFor(project.path).catch(() => []),
    call: (server, tool, args) => mcp.callTool(project.path, server, tool, args),
  }
  const d = {
    ai,
    context: load,
    // project map text for the project_overview tool (loop.run reads deps.context for the full overview object)
    overview: async () => (await load()).structure || null,
    skills: skillsDep,
    mcp: mcpDep,
    // screenshots pasted into the chat -> one vision-model description added to the request text
    vision: (images) => vision.describeImages({ ai, images }),
    // read-only sub-agents (explore / research / review) with a fresh context; they cannot spawn more sub-agents
    subagent: null,
    // background jobs (commands started with run_background, or agent runs from the UI) for this project
    background: {
      start: ({ command, cwd }) => background.startCommand({ projectId: String(project._id), root: project.path, command, cwd }),
      wait: (id, waitMs) => background.waitFor(id, waitMs, { projectId: String(project._id) }),
      stop: (id) => background.stop(id, { projectId: String(project._id) }),
      list: () => background.list(String(project._id)),
    },
    memory: { add: (scope, e) => memory.add(scope, mctx, e) },
    memoryBlock: (q) => memory.promptBlock(mctx, q) + feedback.promptBlock(project._id),
    recall: (q) => memory.searchAsync(mctx, project._id, q, 6),
    memoryWarm: () => memory.warm(mctx, project._id),
    plan: ({ message, overview }) => planner.makePlan({ ai, message, overview }),
    review: ({ message, changes }) => planner.review({ ai, message, changes }),
    n8n: process.env.N8N_API_KEY || process.env.N8N_BASE_URL ? require('../n8n') : null,
    snapshot: (a) => require('../fileHistory').snapshotBeforeOverwrite({ projectId: project._id, ...a }),
    reflect: ({ task, answer, changed }) => memory.reflect({ ai, ctx: mctx, task, answer, changed }),
  }
  d.subagent = ({ kind, task, emit, signal }) => subagent.run({ project, kind, task, emit, signal, deps: { ...d, subagent: null, plan: null, reflect: null, review: null } })
  return d
}

// One user turn. Loads/saves the session; returns the loop result plus the sessionId.
const runTurn = async ({ project, user, message, sessionId, mode, currentFile, signal, emit, ai, deps, images }) => {
  const d = deps || buildDeps({ project, user, ai })
  const text = String(message || '').trim() || (images?.length ? 'Look at the attached screenshot and help me with what it shows.' : '')
  const session = memory.loadSession(project._id, sessionId)
  if (!session.title) session.title = text.replace(/\s+/g, ' ').slice(0, 60)
  const result = await loop.run({ project, message: text, session, mode, deps: d, emit, signal, currentFile, images })
  // history keeps the clean conversation (request → answer + files touched), not the whole tool trace or image data
  const note = result.changedFiles.length ? `\n\n(Files changed: ${result.changedFiles.slice(0, 8).join(', ')}${result.mode === 'review' ? ' — staged for review' : ''})` : ''
  const shotNote = images?.length ? `\n[📎 ${images.length} screenshot${images.length > 1 ? 's' : ''}: ${images.map(i => (i && i.name) || 'image').join(', ').slice(0, 80)}]` : ''
  session.messages.push({ role: 'user', content: text.slice(0, 4000) + shotNote }, { role: 'assistant', content: (result.answer + note).slice(0, 6000) })
  session.summary = result.summary || session.summary
  memory.saveSession(project._id, session)
  return { ...result, sessionId: session.id }
}

module.exports = { runTurn, buildDeps }
