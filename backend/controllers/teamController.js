// controllers/teamController.js — playbook + reports (git-shared via <project>/.mernpilot/)
const Project = require('../models/Project')
const team = require('../services/team')
const learn = require('../services/learn')
const pipeline = require('../services/taskPipeline')
const { ok, err } = require('../utils/response')

const own = (req, id) => Project.findOne({ _id: id, owner: req.user._id })
const bad = (res, e) => err(res, 400, e.message)

const memory = require('../services/projectMemory')
const getMemory = async (req, res) => {
  try {
    const p = await own(req, req.params.projectId); if (!p) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Memory', { entries: memory.list(p.path), kinds: memory.KINDS.filter(k => k !== 'done') })
  } catch (e) { return bad(res, e) }
}
const addMemory = async (req, res) => {
  try {
    const p = await own(req, req.body.projectId); if (!p) return err(res, 404, 'Project not found')
    const r = memory.add(p.path, { kind: req.body.kind === 'done' ? 'decision' : req.body.kind, text: req.body.text })
    return ok(res, 200, r.duplicate ? 'Already remembered' : 'Remembered — commit .mernpilot/memory.md so your team gets it', r)
  } catch (e) { return bad(res, e) }
}
const removeMemory = async (req, res) => {
  try {
    const p = await own(req, req.body.projectId); if (!p) return err(res, 404, 'Project not found')
    return memory.remove(p.path, String(req.body.id || '')) ? ok(res, 200, 'Removed') : err(res, 404, 'Entry not found')
  } catch (e) { return bad(res, e) }
}
const getPlaybook = async (req, res) => {
  try {
    const p = await own(req, req.params.projectId); if (!p) return err(res, 404, 'Project not found')
    const content = team.readPlaybook(p.path, 20000)
    return ok(res, 200, 'Playbook', { exists: !!content, content, starter: team.STARTER })
  } catch (e) { return bad(res, e) }
}
const putPlaybook = async (req, res) => {
  try {
    const p = await own(req, req.body.projectId); if (!p) return err(res, 404, 'Project not found')
    team.writePlaybook(p.path, req.body.content)
    return ok(res, 200, 'Saved to .mernpilot/playbook.md — commit it so your team gets it')
  } catch (e) { return bad(res, e) }
}
const draftPlaybook = async (req, res) => {
  try {
    const p = await own(req, req.body.projectId); if (!p) return err(res, 404, 'Project not found')
    const deps = pipeline._defaultDeps()
    const idx = learn.indexScan(await deps.getScan(p), p.path)
    return ok(res, 200, 'Draft', { markdown: await team.generatePlaybook({ idx, project: p, deps }) })
  } catch (e) { return err(res, 500, e.message) }
}
const listReports = async (req, res) => {
  try {
    const p = await own(req, req.params.projectId); if (!p) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Reports', team.listReports(p.path))
  } catch (e) { return bad(res, e) }
}
const getReport = async (req, res) => {
  try {
    const p = await own(req, req.params.projectId); if (!p) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Report', { name: req.params.name, markdown: team.readReport(p.path, req.params.name) })
  } catch (e) { return bad(res, e) }
}
const reviewReport = async (req, res) => {
  try {
    const p = await own(req, req.body.projectId); if (!p) return err(res, 404, 'Project not found')
    team.appendReview(p.path, req.body.name, { verdict: req.body.verdict, comment: req.body.comment, reviewer: req.body.reviewer || req.user.name })
    return ok(res, 200, 'Review added to the report file', { markdown: team.readReport(p.path, req.body.name) })
  } catch (e) { return bad(res, e) }
}
module.exports = { getMemory, addMemory, removeMemory, getPlaybook, putPlaybook, draftPlaybook, listReports, getReport, reviewReport }
