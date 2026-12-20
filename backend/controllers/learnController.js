// controllers/learnController.js — Explain / Learn mode API
const path = require('path')
const Project = require('../models/Project')
const Briefing = require('../models/Briefing')
const learn = require('../services/learn')
const pipeline = require('../services/taskPipeline')
const { ok, err } = require('../utils/response')

const load = async (req, projectId) => {
  const project = await Project.findOne({ _id: projectId, owner: req.user._id })
  if (!project) return {}
  const { idx } = await require('../services/projectIndex').loadIndex(project)   // re-scans if the stored scan is missing/stale
  return { project, deps: pipeline._defaultDeps(), idx }
}
const fail = (res, e) => err(res, 500, e.message || 'Something went wrong')

// GET /api/learn/facts/:projectId — deterministic, no AI call
const getFacts = async (req, res) => {
  try {
    const { idx } = await load(req, req.params.projectId)
    if (!idx) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Facts', await learn.factsFor(idx))
  } catch (e) { return fail(res, e) }
}

// GET /api/learn/briefing/:projectId
const getBriefing = async (req, res) => {
  try {
    const p = await Project.findOne({ _id: req.params.projectId, owner: req.user._id })
    if (!p) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Briefing', await Briefing.findOne({ project: p._id }))
  } catch (e) { return fail(res, e) }
}

// POST /api/learn/briefing { projectId }
const createBriefing = async (req, res) => {
  try {
    const { project, deps, idx } = await load(req, req.body.projectId)
    if (!project) return err(res, 404, 'Project not found')
    const markdown = await learn.makeBriefing({ idx, project, deps })
    const doc = await Briefing.findOneAndUpdate({ project: project._id },
      { project: project._id, markdown, filesCount: idx.files.length, generatedAt: new Date() }, { upsert: true, new: true })
    return ok(res, 200, 'Briefing ready', doc)
  } catch (e) { return fail(res, e) }
}

// POST /api/learn/explain { projectId, filePath?, snippet?, level }
const explain = async (req, res) => {
  try {
    const { projectId, filePath, snippet, level } = req.body
    const { project, deps, idx } = await load(req, projectId)
    if (!project) return err(res, 404, 'Project not found')
    let abs = null
    if (filePath) {
      abs = path.resolve(filePath)
      const root = path.resolve(project.path)
      if (abs !== root && !abs.startsWith(root + path.sep)) return err(res, 400, 'File is outside the project')
    }
    const markdown = await learn.explainCode({ idx, abs, snippet: snippet?.slice(0, 12000), level, deps })
    return ok(res, 200, 'Explained', { markdown })
  } catch (e) { return fail(res, e) }
}

// POST /api/learn/trace { projectId, query }
const trace = async (req, res) => {
  try {
    const { projectId, query } = req.body
    if (!query || query.trim().length < 3) return err(res, 400, 'Ask something like "what happens when a user logs in?"')
    const { project, deps, idx } = await load(req, projectId)
    if (!project) return err(res, 404, 'Project not found')
    const r = await learn.traceFlow({ idx, query: query.slice(0, 300), deps })
    return ok(res, 200, r.found ? 'Traced' : 'No match', r)
  } catch (e) { return fail(res, e) }
}

// POST /api/learn/quiz { projectId, topic?, count? }
const quiz = async (req, res) => {
  try {
    const { projectId, topic, count } = req.body
    const { project, deps, idx } = await load(req, projectId)
    if (!project) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Quiz', { questions: await learn.makeQuiz({ idx, topic: topic?.slice(0, 200), count, deps }) })
  } catch (e) { return fail(res, e) }
}

module.exports = { getFacts, getBriefing, createBriefing, explain, trace, quiz }
