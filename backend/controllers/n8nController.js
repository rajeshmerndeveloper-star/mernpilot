// controllers/n8nController.js — n8n integration endpoints.
//   Logged-in user:  GET /status · GET /templates · GET /workflows · POST /templates/:id/import · POST /trigger
//   From n8n:        POST /inbound/run   (header X-MernPilot-Secret = N8N_WEBHOOK_SECRET; no login cookie needed)
// Inbound runs are REVIEW mode by default: edits are staged for the user to apply in the UI. Auto mode needs N8N_ALLOW_AUTO=true.
const fs = require('fs')
const Project = require('../models/Project')
const { ok, err } = require('../utils/response')
const n8n = require('../services/n8n')
const templates = require('../services/n8nTemplates')

const status = async (req, res) => ok(res, 200, 'n8n status', await n8n.status())
const listTemplates = (req, res) => ok(res, 200, 'Templates', templates.list())
const workflows = async (req, res) => { try { return ok(res, 200, 'Workflows', await n8n.listWorkflows()) } catch (e) { return err(res, 502, e.message) } }
const importTemplate = async (req, res) => {
  const wf = templates.build(req.params.id); if (!wf) return err(res, 404, 'Unknown template')
  try { return ok(res, 201, 'Imported into n8n (inactive — open it, set the project id, then activate)', await n8n.importWorkflow(wf, { activate: false })) } catch (e) { return err(res, 502, e.message) }
}
const trigger = async (req, res) => {
  try { return ok(res, 200, 'Triggered', await n8n.trigger(req.body?.path, req.body?.payload || {}, { test: !!req.body?.test })) } catch (e) { return err(res, 400, e.message) }
}

const inboundRun = async (req, res) => {
  if (!n8n.secretOk(req.get('X-MernPilot-Secret'))) return err(res, 401, 'Bad or missing X-MernPilot-Secret (and N8N_WEBHOOK_SECRET must be set in backend/.env)')
  const { projectId, message, callbackPath } = req.body || {}
  if (!String(message || '').trim()) return err(res, 400, 'message is required')
  if (callbackPath && !n8n.validPath(callbackPath)) return err(res, 400, 'Bad callbackPath')
  let project; try { project = await Project.findById(projectId) } catch { project = null }
  if (!project) return err(res, 404, 'Project not found')
  if (!fs.existsSync(project.path)) return err(res, 400, 'Project folder not found on this machine')
  const mode = req.body.mode === 'auto' && process.env.N8N_ALLOW_AUTO === 'true' ? 'auto' : 'review'
  const work = async () => {
    const copilot = require('../services/copilot')
    const result = await copilot.runTurn({ project, user: { _id: project.owner }, message: String(message).trim(), mode })
    const runId = require('./copilotController').stageChanges(project, result, message)
    return { answer: result.answer, files: result.changedFiles, mode: result.mode, runId, verified: result.verified, error: result.error || null, steps: result.usage?.steps }
  }
  if (callbackPath) {            // long task: answer now, post the result to n8n when done
    res.status(202).json({ success: true, message: 'Accepted — the result will be posted to your callback webhook' })
    work().then(r => n8n.trigger(callbackPath, r)).catch(e => n8n.trigger(callbackPath, { error: e.message }).catch(() => {}))
    return
  }
  try { return ok(res, 200, 'Done', await work()) } catch (e) { return err(res, 500, e.message) }
}
module.exports = { status, listTemplates, workflows, importTemplate, trigger, inboundRun }
