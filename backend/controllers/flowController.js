// controllers/flowController.js — Data Flow Viewer + Learning-Mode snippet explain
const path = require('path')
const Project = require('../models/Project')
const { ok, err } = require('../utils/response')
const { loadIndex } = require('../services/projectIndex')
const dataflow = require('../services/dataflow')
const learn = require('../services/learn')
const deps = () => require('../services/taskPipeline')._defaultDeps()

const own = (req, id) => Project.findOne({ _id: id, owner: req.user._id })
const fail = (res, e) => err(res, 500, e.message || 'Something went wrong')

const routes = async (req, res) => {
  try {
    const project = await own(req, req.params.projectId); if (!project) return err(res, 404, 'Project not found')
    const { idx } = await loadIndex(project)
    return ok(res, 200, 'Routes', await dataflow.listRoutes(idx))
  } catch (e) { return fail(res, e) }
}

const trace = async (req, res) => {
  try {
    const project = await own(req, req.params.projectId); if (!project) return err(res, 404, 'Project not found')
    const { method, path: p } = req.query
    if (!method || !p) return err(res, 400, 'method and path are required')
    const { idx } = await loadIndex(project)
    return ok(res, 200, 'Trace', await dataflow.buildTrace(idx, method, p))
  } catch (e) { return err(res, /not in the scan/.test(e.message) ? 404 : 500, e.message) }
}

const explain = async (req, res) => {
  try {
    const { projectId, method, path: p } = req.body
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    const { idx } = await loadIndex(project)
    const t = await dataflow.buildTrace(idx, method, p)
    return ok(res, 200, 'Explained', { text: await dataflow.explainLayman(idx, t, deps()) })
  } catch (e) { return fail(res, e) }
}

const live = async (req, res) => {
  try {
    const { url, method } = req.body
    return ok(res, 200, 'Timed', await dataflow.timeRequest(url, method))
  } catch (e) { return err(res, 400, e.message) }
}

// POST /api/ai/explain-snippet { projectId, filePath, snippet }  — editor Learning Mode popup
const explainSnippet = async (req, res) => {
  try {
    const { projectId, filePath, snippet } = req.body
    if (!snippet?.trim()) return err(res, 400, 'Select some code first')
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    let abs = null
    if (filePath) {
      abs = path.resolve(filePath)
      const root = path.resolve(project.path)
      if (abs !== root && !abs.startsWith(root + path.sep)) return err(res, 400, 'File is outside the project')
    }
    const { idx } = await loadIndex(project)
    const explanation = await learn.explainSnippet({ idx, abs, snippet: snippet.slice(0, 6000), deps: deps() })
    return ok(res, 200, 'Explained', { explanation })
  } catch (e) { return fail(res, e) }
}

module.exports = { routes, trace, explain, live, explainSnippet }
