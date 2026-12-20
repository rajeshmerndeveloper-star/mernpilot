// controllers/editorAIController.js — Ctrl+K, Tab completion, refine-task, suggestions
const path = require('path')
const crypto = require('crypto')
const Project = require('../models/Project')
const { ok, err } = require('../utils/response')
const { loadIndex } = require('../services/projectIndex')
const editorAI = require('../services/editorAI')
const brain = require('../services/brain')
const { resolveInProject, relOf } = require('../services/taskParse')
const deps = () => require('../services/taskPipeline')._defaultDeps()

const own = (req, id) => Project.findOne({ _id: id, owner: req.user._id })
const fail = (res, e) => err(res, /protected|escapes/.test(e.message) ? 400 : 500, e.message || 'Something went wrong')
const fileOf = (project, filePath) => {
  const rel = path.isAbsolute(filePath) ? path.relative(project.path, filePath) : filePath
  const abs = resolveInProject(project.path, rel)
  return { abs, rel: relOf(project.path, abs) }
}

// POST /api/ai/inline-edit { projectId, filePath, fileContent, startLine, endLine, instruction }
const inlineEdit = async (req, res) => {
  try {
    const { projectId, filePath, fileContent, startLine, endLine, instruction } = req.body
    if (!instruction?.trim()) return err(res, 400, 'Tell the AI what to change.')
    if (typeof fileContent !== 'string' || fileContent.length > 600000) return err(res, 400, 'File content missing or too large.')
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    const { abs, rel } = fileOf(project, filePath)
    const { idx } = await loadIndex(project)
    const r = await editorAI.inlineEdit({ idx, abs, rel, fileContent, startLine: +startLine, endLine: +endLine, instruction: instruction.slice(0, 1500), deps: deps() })
    return r.error ? err(res, 422, r.error) : ok(res, 200, 'Edit proposed', r)
  } catch (e) { return fail(res, e) }
}

// ── Tab completion: tiny per-user throttle + short cache (free AI providers have strict rate limits)
const last = new Map(), cache = new Map()
const complete = async (req, res) => {
  try {
    const { projectId, filePath, prefix, suffix = '' } = req.body
    if (typeof prefix !== 'string' || prefix.trim().length < 8) return ok(res, 200, 'Nothing', { completion: '' })
    const uid = String(req.user._id), now = Date.now()
    if (now - (last.get(uid) || 0) < 600) return err(res, 429, 'Slow down')
    last.set(uid, now)
    const key = crypto.createHash('sha1').update(`${projectId}|${filePath}|${prefix.slice(-700)}|${suffix.slice(0, 200)}`).digest('hex')
    const hit = cache.get(key)
    if (hit && now - hit.t < 60000) return ok(res, 200, 'Cached', { completion: hit.v })
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    const { abs, rel } = fileOf(project, filePath)
    const { idx } = await loadIndex(project)
    const completion = await editorAI.complete({ idx, abs, rel, prefix, suffix, deps: deps() })
    cache.set(key, { v: completion, t: now }); if (cache.size > 300) cache.delete(cache.keys().next().value)
    return ok(res, 200, 'Completed', { completion })
  } catch (e) { return fail(res, e) }
}

// POST /api/ai/refine-task { projectId, text }
const refine = async (req, res) => {
  try {
    const { projectId, text } = req.body
    if (!text || text.trim().length < 3) return err(res, 400, 'Type a few words first.')
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    const { idx } = await loadIndex(project)
    return ok(res, 200, 'Refined', await editorAI.refineTask({ idx, text: text.slice(0, 1500), deps: deps() }))
  } catch (e) { return fail(res, e) }
}

// GET /api/ai/suggest/:projectId — static checks, no AI call
const suggest = async (req, res) => {
  try {
    const project = await own(req, req.params.projectId); if (!project) return err(res, 404, 'Project not found')
    const { idx } = await loadIndex(project)
    return ok(res, 200, 'Suggestions', { suggestions: await brain.suggest(idx), conventions: brain.conventions(idx) })
  } catch (e) { return fail(res, e) }
}

// GET /api/ai/symbols/:projectId?q=  — items for the "@" picker in chat
const symbols = async (req, res) => {
  try {
    const project = await own(req, req.params.projectId); if (!project) return err(res, 404, 'Project not found')
    const { idx } = await loadIndex(project)
    return ok(res, 200, 'Symbols', { items: await require('../services/symbols').search(idx, String(req.query.q || '').slice(0, 60), 12) })
  } catch (e) { return fail(res, e) }
}
// GET /api/ai/recipes/:projectId · POST /api/ai/recipes/build { projectId, recipeId, values }
const recipes = async (req, res) => {
  try {
    const project = await own(req, req.params.projectId); if (!project) return err(res, 404, 'Project not found')
    const { idx } = await loadIndex(project)
    return ok(res, 200, 'Recipes', { recipes: await require('../services/recipes').list(idx) })
  } catch (e) { return fail(res, e) }
}
const buildRecipe = async (req, res) => {
  try {
    const { projectId, recipeId, values } = req.body
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    const { idx } = await loadIndex(project)
    return ok(res, 200, 'Task ready', await require('../services/recipes').build(idx, recipeId, values || {}))
  } catch (e) { return /fill|Unknown/.test(e.message) ? err(res, 400, e.message) : fail(res, e) }
}

module.exports = { inlineEdit, complete, refine, suggest, symbols, recipes, buildRecipe }
