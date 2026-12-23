const fs      = require('fs')
const Project = require('../models/Project')
const { slugifyDbName } = require('../services/mongoConnections')
const scaffold = require('../services/scaffold')
const { ok, err } = require('../utils/response')

// GET /api/projects
const getAll = async (req, res) => {
  try {
    const projects = await Project.find({ owner: req.user._id }).sort({ createdAt: -1 })
    return ok(res, 200, `${projects.length} project(s) found.`, projects)
  } catch (e) { return err(res, 500, 'Failed to fetch projects.') }
}

// GET /api/projects/:id
const getOne = async (req, res) => {
  try {
    const p = await Project.findOne({ _id: req.params.id, owner: req.user._id })
    if (!p) return err(res, 404, 'Project not found.')
    if (!p.dbName) { // backfill for projects created before per-project DBs existed
      p.dbName = slugifyDbName(p.name, p._id.toString().slice(-8))
      await p.save()
    }
    return ok(res, 200, 'Project found.', p)
  } catch (e) { return err(res, 500, 'Failed to fetch project.') }
}

// POST /api/projects  — blank project, developer already has (or will create) the folder
const create = async (req, res) => {
  try {
    const { name, path, description } = req.body
    if (!name || !path) return err(res, 400, 'Name and path are required.')

    const dbName = slugifyDbName(name, Date.now().toString(36))
    const p = await Project.create({ name, path, description, owner: req.user._id, dbName })
    return ok(res, 201, 'Project created.', p)
  } catch (e) { return err(res, 500, 'Failed to create project.') }
}

// POST /api/projects/generate — describe the app in plain English, AI scaffolds
// real starter files onto disk at `path`, then a project record is created,
// already wired to its OWN MongoDB database (project.dbName).
const generate = async (req, res) => {
  try {
    const { name, path: projectPath, prompt } = req.body
    if (!name || !projectPath || !prompt) {
      return err(res, 400, 'Name, path and a project description are required.')
    }

    if (fs.existsSync(projectPath)) {
      const existing = fs.readdirSync(projectPath)
      if (existing.length > 0) {
        return err(res, 400, `That folder already has files in it (${existing.length} item(s)). Pick an empty or new folder path so AI generation doesn't overwrite anything.`)
      }
    }

    const dbName = slugifyDbName(name, Date.now().toString(36))

    let result
    try {
      result = await scaffold.generateProjectOnDisk({
        projectName: name,
        projectPath,
        description: prompt,
        dbName,
      })
    } catch (genErr) {
      console.error('Scaffold generation error:', genErr)
      return err(res, 500, genErr.message || 'AI project generation failed. Check OPENROUTER_API_KEY and try again.')
    }

    const p = await Project.create({
      name, path: projectPath,
      description: result.summary || prompt.slice(0, 200),
      owner: req.user._id,
      dbName,
      generatedByAI: true,
      generationPrompt: prompt,
    })

    const depNote = result.dependencyFixes?.length
      ? ` Auto-added ${result.dependencyFixes.length} missing dependenc${result.dependencyFixes.length > 1 ? 'ies' : 'y'} the AI forgot to list.`
      : ''
    return ok(res, 201, `Project generated — ${result.files.length} file(s) created. Backend will run on port ${result.port}.${depNote}`, {
      project: p,
      files: result.files,
      summary: result.summary,
      port: result.port,
      dependencyFixes: result.dependencyFixes,
    })
  } catch (e) {
    console.error('Generate project error:', e)
    return err(res, 500, 'Failed to generate project: ' + e.message)
  }
}

// PATCH /api/projects/:id — rename, change description, or repoint MongoDB
// (dbName / mongoUri) for the MongoDB tab
const update = async (req, res) => {
  try {
    const p = await Project.findOne({ _id: req.params.id, owner: req.user._id })
    if (!p) return err(res, 404, 'Project not found.')

    const { name, description, path: newPath, dbName, mongoUri } = req.body
    if (name !== undefined)        p.name = name
    if (description !== undefined) p.description = description
    if (newPath !== undefined)     p.path = newPath
    if (dbName !== undefined)      p.dbName = String(dbName).trim() || p.dbName
    if (mongoUri !== undefined)    p.mongoUri = String(mongoUri).trim()

    await p.save()
    return ok(res, 200, 'Project updated.', p)
  } catch (e) { return err(res, 500, 'Failed to update project.') }
}

// DELETE /api/projects/:id
const remove = async (req, res) => {
  try {
    const p = await Project.findOne({ _id: req.params.id, owner: req.user._id })
    if (!p) return err(res, 404, 'Project not found.')
    await p.deleteOne()
    return ok(res, 200, 'Project deleted.')
  } catch (e) { return err(res, 500, 'Failed to delete project.') }
}

module.exports = { getAll, getOne, create, generate, update, remove }
