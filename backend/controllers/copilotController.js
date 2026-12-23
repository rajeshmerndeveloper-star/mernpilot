// controllers/copilotController.js — MERNPilot Copilot: agent runs (SSE), staged changes, skills, memory, sessions.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const Project = require('../models/Project')
const { ok, err } = require('../utils/response')
const copilot = require('../services/copilot')
const skills = require('../services/copilot/skills')
const memory = require('../services/copilot/memory')
const vision = require('../services/copilot/vision')
const agentFixes = require('../services/agentFixes')

const own = async (req, projectId) => (projectId ? Project.findOne({ _id: projectId, owner: req.user._id }) : null)
const mctx = (req, project) => ({ projectRoot: project.path, userId: req.user._id })

// ── staged changes (review mode) live on disk so a server restart does not lose them ──
const pendingDir = () => path.join(memory.home(), 'pending')
const pendingFile = (id) => path.join(pendingDir(), `${String(id).replace(/[^\w-]/g, '')}.json`)
const savePending = (runId, data) => { fs.mkdirSync(pendingDir(), { recursive: true }); fs.writeFileSync(pendingFile(runId), JSON.stringify(data), 'utf-8') }
const loadPending = (runId) => { try { return JSON.parse(fs.readFileSync(pendingFile(runId), 'utf-8')) } catch { return null } }
const dropPending = (runId) => { try { fs.rmSync(pendingFile(runId)) } catch {} }

// stage a review-mode result so the user can apply it later; returns the runId (or null when nothing is pending)
const stageChanges = (project, result, task) => {
  const pending = result.mode === 'review' ? result.changes : []
  if (!pending.length) return null
  const runId = crypto.randomBytes(8).toString('hex')
  savePending(runId, { projectId: String(project._id), at: Date.now(), task: String(task || '').slice(0, 300), changes: pending.map(c => ({ path: c.path, content: c.content, isNew: c.isNew, baseHash: c.baseHash })) })
  return runId
}

// POST /api/copilot/run { projectId, message, sessionId?, mode?, currentFile?, images? }  → Server-Sent Events
// images: up to 3 pasted screenshots as data URLs ({ name?, dataUrl }) — PNG/JPEG/WebP/GIF, max 2 MB each.
const run = async (req, res) => {
  const { projectId, message, sessionId, mode, currentFile, images } = req.body || {}
  let imgs = []
  try { imgs = vision.normalize(images) } catch (e) { return err(res, e.status || 400, e.message) }
  const text = String(message || '').trim()
  if (!text && !imgs.length) return err(res, 400, 'message is required (or attach a screenshot)')
  let project; try { project = await own(req, projectId) } catch { project = null }
  if (!project) return err(res, 404, 'Project not found')
  if (!fs.existsSync(project.path)) return err(res, 400, `Project folder not found on this machine: ${project.path}`)

  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
  const ctrl = new AbortController()
  res.on('close', () => ctrl.abort())
  const send = (event, data) => { try { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) } catch {} }
  const beat = setInterval(() => { try { res.write(': keep-alive\n\n') } catch {} }, 15000)
  try {
    const result = await copilot.runTurn({
      project, user: req.user, message: text, sessionId, currentFile,
      images: imgs.length ? imgs : undefined,
      mode: mode === 'auto' ? 'auto' : 'review', signal: ctrl.signal, emit: (e) => send('progress', e),
    })
    const runId = stageChanges(project, result, text || 'Screenshot question')
    require('../services/n8n').emitEvent('copilot.run', { project: project.name, mode: result.mode, files: result.changedFiles, answer: String(result.answer || '').slice(0, 500), error: result.error || null })
    send('result', { ...result, runId })
  } catch (e) { send('error', { message: e.message || 'Copilot failed' }) }
  finally { clearInterval(beat); res.end() }
}

// POST /api/copilot/apply { projectId, runId, paths? } — write staged changes (snapshot first; skip files that changed meanwhile)
const apply = async (req, res) => {
  try {
    const { projectId, runId, paths } = req.body || {}
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    const pending = loadPending(runId)
    if (!pending || pending.projectId !== String(project._id)) return err(res, 404, 'These changes are no longer available. Ask the Copilot again.')
    const pick = Array.isArray(paths) && paths.length ? new Set(paths) : null
    const chosen = pending.changes.filter(c => !pick || pick.has(c.path))
    const toWrite = [], skipped = []
    for (const c of chosen) {
      // if the file was edited by someone else after the agent read it, do not overwrite it silently
      if (!c.isNew && c.baseHash) {
        let now = null; try { now = crypto.createHash('sha1').update(fs.readFileSync(path.resolve(project.path, c.path), 'utf-8')).digest('hex') } catch { /* deleted */ }
        if (now !== c.baseHash) { skipped.push({ path: c.path, reason: 'The file changed after the Copilot read it. Ask again so it works from the current version.' }); continue }
      }
      toWrite.push(c)
    }
    const fixes = toWrite.map(c => ({ filePath: c.path, content: c.content }))
    const result = await agentFixes.apply(fixes, project.path, project._id, 'copilot')
    const left = pending.changes.filter(c => !(result.applied || []).some(a => a.path === c.path))
    if (pick && left.length && (result.applied || []).length) require('../services/copilot/feedback').record(project._id, { task: pending.task, paths: left.map(c => c.path), reason: req.body.reason, kind: 'partial' })
    if (left.length && (result.applied || []).length) savePending(runId, { ...pending, changes: left }); else if (!left.length) dropPending(runId)
    return ok(res, 200, 'Changes applied', { ...result, skipped })
  } catch (e) { return err(res, 500, e.message) }
}

// POST /api/copilot/undo { projectId, items:[{path,isNew,versionId}] } — undo an apply
const undo = async (req, res) => {
  try {
    const project = await own(req, req.body?.projectId); if (!project) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Undone', await agentFixes.rollback(req.body.items, project.path, project._id))
  } catch (e) { return err(res, 500, e.message) }
}

// POST /api/copilot/discard { projectId, runId }
const discard = async (req, res) => {
  const project = await own(req, req.body?.projectId).catch(() => null); if (!project) return err(res, 404, 'Project not found')
  const pend = loadPending(req.body.runId)
  if (pend && pend.projectId === String(project._id)) require('../services/copilot/feedback').record(project._id, { task: pend.task, paths: pend.changes.map(c => c.path), reason: req.body.reason, kind: 'discarded' })
  dropPending(req.body.runId); return ok(res, 200, 'Discarded')
}

// ── skills ──
const listSkills = async (req, res) => { const p = await own(req, req.params.projectId).catch(() => null); if (!p) return err(res, 404, 'Project not found'); return ok(res, 200, 'Skills', skills.list(p.path)) }
const getSkill = async (req, res) => { const p = await own(req, req.params.projectId).catch(() => null); if (!p) return err(res, 404, 'Project not found'); const s = skills.load(p.path, req.params.name); return s ? ok(res, 200, 'Skill', s) : err(res, 404, 'Skill not found') }
const createSkill = async (req, res) => {
  const p = await own(req, req.body?.projectId).catch(() => null); if (!p) return err(res, 404, 'Project not found')
  try { return ok(res, 201, 'Skill saved', skills.create(p.path, req.body)) } catch (e) { return err(res, 400, e.message) }
}
const deleteSkill = async (req, res) => {
  const p = await own(req, req.params.projectId).catch(() => null); if (!p) return err(res, 404, 'Project not found')
  return skills.remove(p.path, req.params.name) ? ok(res, 200, 'Skill deleted') : err(res, 404, 'Only your own project skills can be deleted')
}
// POST /api/copilot/skills/generate { projectId, goal } — AI drafts a SKILL.md; the user edits it and saves
const generateSkill = async (req, res) => {
  const p = await own(req, req.body?.projectId).catch(() => null); if (!p) return err(res, 404, 'Project not found')
  const goal = String(req.body?.goal || '').trim(); if (goal.length < 10) return err(res, 400, 'Describe the job this skill should teach (10+ characters).')
  try {
    const sample = skills.load(p.path, 'add-crud-resource')
    const out = await require('../services/providers').complete({ maxTokens: 1200, temperature: 0.3, quality: 'smart', messages: [
      { role: 'system', content: 'You write SKILL.md files: short checklists that teach an AI coding agent how to do one kind of job in THIS kind of project. Output ONLY this format:\nNAME: lowercase-with-dashes\nDESCRIPTION: one sentence saying WHEN to use it\nTRIGGERS: 5-8 comma-separated words\nBODY:\n<numbered steps, 15-35 lines: what to read first, what must not change, how to verify, what to report>' },
      { role: 'user', content: `Example skill body for style:\n${(sample?.body || '').slice(0, 900)}\n\nWrite a skill for: ${goal}` }] })
    const t = out.text, g = (k) => (t.match(new RegExp(`^${k}:\\s*(.+)$`, 'mi')) || [])[1]?.trim() || ''
    return ok(res, 200, 'Draft ready', { name: g('NAME').toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 48), description: g('DESCRIPTION'), triggers: g('TRIGGERS'), body: (t.split(/^BODY:\s*$/mi)[1] || t.split(/^BODY:/mi)[1] || '').trim() })
  } catch (e) { return err(res, 500, e.message) }
}

// ── memory ──
const getMemory = async (req, res) => {
  const p = await own(req, req.params.projectId).catch(() => null); if (!p) return err(res, 404, 'Project not found')
  const c = mctx(req, p); return ok(res, 200, 'Memory', { project: memory.list('project', c), user: memory.list('user', c) })
}
const addMemory = async (req, res) => {
  const p = await own(req, req.body?.projectId).catch(() => null); if (!p) return err(res, 404, 'Project not found')
  try { const scope = req.body.scope === 'user' ? 'user' : 'project'; return ok(res, 201, 'Saved', memory.add(scope, mctx(req, p), { kind: req.body.kind || 'rule', text: req.body.text })) } catch (e) { return err(res, 400, e.message) }
}
const deleteMemory = async (req, res) => {
  const p = await own(req, req.params.projectId).catch(() => null); if (!p) return err(res, 404, 'Project not found')
  return memory.remove(req.params.scope === 'user' ? 'user' : 'project', mctx(req, p), req.params.id) ? ok(res, 200, 'Deleted') : err(res, 404, 'Not found')
}

// ── sessions ──
const listSessions = async (req, res) => { const p = await own(req, req.params.projectId).catch(() => null); if (!p) return err(res, 404, 'Project not found'); return ok(res, 200, 'Sessions', memory.listSessions(p._id)) }
const getSession = async (req, res) => {
  const p = await own(req, req.params.projectId).catch(() => null); if (!p) return err(res, 404, 'Project not found')
  try { const s = memory.loadSession(p._id, req.params.id); return ok(res, 200, 'Session', { id: s.id, title: s.title, messages: s.messages }) } catch (e) { return err(res, 400, e.message) }
}
const deleteSession = async (req, res) => { const p = await own(req, req.params.projectId).catch(() => null); if (!p) return err(res, 404, 'Project not found'); return memory.removeSession(p._id, req.params.id) ? ok(res, 200, 'Deleted') : err(res, 404, 'Not found') }

// GET /api/copilot/recall/:projectId?q=…  — search memory + past sessions
const recall = async (req, res) => {
  const p = await own(req, req.params.projectId).catch(() => null); if (!p) return err(res, 404, 'Project not found')
  return ok(res, 200, 'Recall', await memory.searchAsync(mctx(req, p), p._id, String(req.query.q || ''), 8))
}

module.exports = { recall, stageChanges, run, apply, undo, discard, listSkills, getSkill, createSkill, deleteSkill, generateSkill, getMemory, addMemory, deleteMemory, listSessions, getSession, deleteSession }
