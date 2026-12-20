// services/projectIndex.js — one place that turns "a project" into a ready-to-use code index.
// Re-scans automatically when the stored scan is missing, empty, or belongs to another folder (moved project).
const path = require('path')
const ScanResult = require('../models/ScanResult')
const scanner = require('./scanner')
const learn = require('./learn')

const underRoot = (p, root) => { const a = path.resolve(p); return a === root || a.startsWith(root + path.sep) }

const getFreshScan = async (project, { force = false } = {}) => {
  const root = path.resolve(project.path)
  let scan = force ? null : await ScanResult.findOne({ project: project._id })
  const stale = !scan || !(scan.files || []).length || !underRoot(scan.files[0].path || '', root)
  if (stale) {
    const result = await scanner.scanProjectAsync(project.path)
    scan = await ScanResult.findOneAndUpdate({ project: project._id },
      { project: project._id, files: result.files, graph: result.graph, summary: result.summary, scannedAt: new Date() },
      { upsert: true, new: true })
  }
  return scan
}

const loadIndex = async (project, opts) => {
  const scan = await getFreshScan(project, opts)
  return { scan, idx: learn.indexScan(scan, project.path) }
}

module.exports = { getFreshScan, loadIndex, underRoot }
