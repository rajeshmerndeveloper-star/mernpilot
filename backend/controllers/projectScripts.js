// controllers/projectScripts.js — package.json scripts of a project (root, backend/, frontend/ ...) for the terminal launcher
const fs = require('fs')
const path = require('path')
const Project = require('../models/Project')
const { ok, err } = require('../utils/response')

const DIRS = ['', 'backend', 'server', 'api', 'frontend', 'client', 'web']
const PRIORITY = ['dev', 'start', 'build', 'test', 'preview', 'lint', 'seed']

const scan = async (root) => {
  const out = []
  for (const d of DIRS) {
    const dir = path.join(root, d)
    let pj
    try { pj = JSON.parse(await fs.promises.readFile(path.join(dir, 'package.json'), 'utf-8')) } catch { continue }
    const names = Object.keys(pj.scripts || {})
    const rank = (n) => { const i = PRIORITY.indexOf(n); return i === -1 ? 99 : i }
    const scripts = names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).slice(0, 10).map(n => ({ name: n, cmd: String(pj.scripts[n]).slice(0, 120) }))
    let installed = true
    try { await fs.promises.access(path.join(dir, 'node_modules')) } catch { installed = false }
    out.push({ dir: d, label: d || 'root', pkg: pj.name || '', installed, scripts })
  }
  return out
}

// GET /api/projects/:id/scripts
const getScripts = async (req, res) => {
  try {
    const p = await Project.findOne({ _id: req.params.id, owner: req.user._id })
    if (!p) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Scripts', await scan(p.path))
  } catch (e) { return err(res, 500, e.message) }
}

module.exports = { getScripts, scan }
