// controllers/agentController.js — v6
// The agent never writes to disk on its own: /agent and /agent/stream return reviewable diffs;
// /agent/apply writes the files the user picked (with backups); /agent/rollback undoes that.

const { ok, err }    = require('../utils/response')
const { run, recordFeedback, metrics } = require('../services/agentOrchestrator')
const Project        = require('../models/Project')
const ScanResult     = require('../models/ScanResult')
const agentFixes     = require('../services/agentFixes')

// Shared setup for run + stream
const prepare = async (req) => {
  const { projectId, message, history, targetUrl } = req.body
  if (!message?.trim()) return { status: 400, error: 'message is required' }
  if (!projectId) return { status: 400, error: 'projectId is required' }
  const project = await Project.findOne({ _id: projectId, owner: req.user._id })
  if (!project) return { status: 404, error: 'Project not found' }
  let scanResult = null
  try { scanResult = await ScanResult.findOne({ project: projectId }).sort({ createdAt: -1 }) } catch {}
  return { project, scanResult, args: {
    message: message.trim(), projectId, projectName: project.name, projectPath: project.path,
    scanResult: scanResult ? scanResult.toObject() : null, history: (history || []).slice(-8), targetUrl: targetUrl || null } }
}
const NOT_SCANNED = () => ({
  task: { intent: 'chat', agents: ['nlp'] },
  response: '**Project not scanned yet!**\n\nOpen **Scanner** and press **Scan Project** first, so the agents can read your real files.',
  agentResults: {}, pipeline: ['nlp'], changes: [], rejected: [], stack: 'unknown', performance: { totalMs: 0, meetsKPI: true },
  quality: { score: null, issues: [], coverage: null }, metrics: metrics.summary(), notScanned: true,
})
// Attach reviewable changes (diffs) to a result. Nothing is written to disk here.
const withPreview = (result, project) => {
  const pv = agentFixes.preview(result.fixes || [], project.path)
  const { fixes, ...rest } = result
  return { ...rest, changes: pv.changes, rejected: pv.rejected, fixesAvailable: pv.changes.length }
}

// ── POST /api/ai/agent ────────────────────────────────────────────
const agentRun = async (req, res) => {
  try {
    const p = await prepare(req)
    if (p.error) return err(res, p.status, p.error)
    if (!p.scanResult) return ok(res, 200, 'Agent pipeline complete', NOT_SCANNED())
    const result = await run(p.args)
    return ok(res, 200, 'Agent pipeline complete', withPreview(result, p.project))
  } catch (e) {
    console.error('[agentController]', e.message)
    return err(res, 500, e.message || 'Agent pipeline failed')
  }
}

// ── POST /api/ai/agent/stream — same, as Server-Sent Events ───────
// events: progress {type:plan|agent_start|agent_done|retry} … then result {…} or error {message}
const agentStream = async (req, res) => {
  let p
  try { p = await prepare(req) } catch (e) { return err(res, 500, e.message) }
  if (p.error) return err(res, p.status, p.error)

  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
  let closed = false
  res.on('close', () => { closed = true })
  const send = (event, data) => { if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) }
  const beat = setInterval(() => { if (!closed) res.write(': ping\n\n') }, 15000)
  try {
    if (!p.scanResult) send('result', NOT_SCANNED())
    else {
      const result = await run({ ...p.args, onProgress: (ev) => send('progress', ev) })
      send('result', withPreview(result, p.project))
    }
  } catch (e) {
    console.error('[agentController/stream]', e.message)
    send('error', { message: e.message || 'Agent pipeline failed' })
  } finally { clearInterval(beat); if (!closed) res.end() }
}

// ── POST /api/ai/agent/apply ──────────────────────────────────────
const applyAgentFixes = async (req, res) => {
  try {
    const { projectId, fixes } = req.body
    if (!projectId || !Array.isArray(fixes) || !fixes.length) return err(res, 400, 'projectId and fixes required')
    if (fixes.length > 40) return err(res, 400, 'Too many files in one apply (max 40)')
    const project = await Project.findOne({ _id: projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Fixes applied', await agentFixes.apply(fixes, project.path, projectId))
  } catch (e) { return err(res, 500, e.message) }
}

// ── POST /api/ai/agent/rollback ───────────────────────────────────
const rollbackAgentFixes = async (req, res) => {
  try {
    const { projectId, items } = req.body
    if (!projectId || !Array.isArray(items) || !items.length) return err(res, 400, 'projectId and items required')
    const project = await Project.findOne({ _id: projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Rolled back', await agentFixes.rollback(items, project.path, projectId))
  } catch (e) { return err(res, 500, e.message) }
}

// ── POST /api/ai/agent/test-url — live test a URL ─────────────────
// User pastes a URL → agent tests it like a real QA engineer
const testUrl = async (req, res) => {
  try{
    const{projectId, url, message}=req.body
    if(!url) return err(res,400,'url is required')
    if(!projectId) return err(res,400,'projectId is required')

    const project=await Project.findOne({_id:projectId,owner:req.user._id})
    if(!project) return err(res,404,'Project not found')

    let scanResult=null
    try{ scanResult=await ScanResult.findOne({project:projectId}).sort({createdAt:-1}) }catch{}

    const result=await run({
      message: message||`Test this application thoroughly: ${url}`,
      projectId,
      projectName: project.name,
      projectPath:  project.path,
      scanResult:   scanResult?.toObject()||null,
      history:      [],
      targetUrl:    url,
    })

    return ok(res,200,'Live test complete',result)
  }catch(e){
    console.error('[agentController/testUrl]',e.message)
    return err(res,500,e.message)
  }
}

// ── POST /api/ai/agent/feedback ───────────────────────────────────
const agentFeedback = async (req, res) => {
  try{
    const{score}=req.body
    if(!score||score<1||score>10) return err(res,400,'score must be 1-10')
    recordFeedback(score)
    return ok(res,200,'Feedback recorded',{avgSatisfaction:metrics.avgSatisfaction()})
  }catch(e){return err(res,500,e.message)}
}

// ── GET /api/ai/agent/metrics ─────────────────────────────────────
const agentMetrics = async (req, res) => {
  try{
    const m=metrics.summary()
    return ok(res,200,'Metrics',{
      ...m,
      kpiStatus:{
        responseTime: m.avgResponseMs<5000?'pass':'fail',
        successRate:  parseInt(m.successRate)>=90?'pass':'fail',
        satisfaction: parseFloat(m.avgSatisfaction)>=9?'pass':'fail',
      }
    })
  }catch(e){return err(res,500,e.message)}
}

module.exports={agentRun,agentStream,applyAgentFixes,rollbackAgentFixes,testUrl,agentFeedback,agentMetrics}
