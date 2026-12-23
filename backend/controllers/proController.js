// controllers/proController.js — Phase 4.1 Security Scanner + 4.2 Performance Analyzer
const security    = require('../services/security')
const performance  = require('../services/performance')
const Project      = require('../models/Project')
const ScanResult   = require('../models/ScanResult')
const { ok, err }  = require('../utils/response')

const getProjectAndScan = async (req, res) => {
  const project = await Project.findOne({ _id: req.params.projectId, owner: req.user._id })
  if (!project) { err(res, 404, 'Project not found.'); return null }
  const scan = await ScanResult.findOne({ project: project._id })
  if (!scan) { err(res, 400, 'Run a project scan first.'); return null }
  return { project, scan }
}

// ── GET /api/pro/security/:projectId ──────────────────────────────────────────
const securityScan = async (req, res) => {
  try {
    const ctx = await getProjectAndScan(req, res)
    if (!ctx) return
    const report = security.runScan(ctx.scan, ctx.project.path)
    return ok(res, 200, 'Security scan complete.', report)
  } catch (e) { return err(res, 500, 'Security scan failed: ' + e.message) }
}

// ── GET /api/pro/performance/:projectId ───────────────────────────────────────
const performanceScan = async (req, res) => {
  try {
    const ctx = await getProjectAndScan(req, res)
    if (!ctx) return
    const report = performance.runScan(ctx.scan)
    return ok(res, 200, 'Performance scan complete.', report)
  } catch (e) { return err(res, 500, 'Performance scan failed: ' + e.message) }
}

module.exports = { securityScan, performanceScan }
