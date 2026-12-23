// controllers/mongoController.js
const Project    = require('../models/Project')
const { getDbForProject, resolveTarget, slugifyDbName } = require('../services/mongoConnections')
const { ok, err } = require('../utils/response')

// Loads the project and backfills `dbName` for projects created before this
// feature existed, so the MongoDB tab always has somewhere valid to point.
// Server-side JS execution operators must never reach a user-supplied filter
const hasDangerousOperator = (v) => {
  if (Array.isArray(v)) return v.some(hasDangerousOperator)
  if (v && typeof v === 'object') return Object.entries(v).some(([k, x]) => /^\$(where|function|accumulator)$/.test(k) || hasDangerousOperator(x))
  return false
}
const writeBlocked = (project) => {
  const d = describe(project)
  return d.readOnly ? 'This is your project\'s real database and it is read-only. Turn on "Allow edits" in the Mongo tab settings first.' : null
}

const loadProject = async (req, projectId) => {
  const project = await Project.findOne({ _id: projectId, owner: req.user._id })
  if (project && !project.dbName) {
    project.dbName = slugifyDbName(project.name, project._id.toString().slice(-8))
    await project.save()
  }
  return project
}

// ── GET /api/mongo/info?projectId= ───────────────────────────────────────────
// Tells the frontend WHICH database it is looking at, so the MongoDB tab
// never shows a mystery/wrong database again.
const describe = (project) => {
  const t = resolveTarget(project)
  return {
    mode: t.mode,                       // env | custom | mernpilot
    dbName: t.db || project.dbName,
    host: t.host, masked: t.masked, source: t.source,
    usingCustomUri: t.mode === 'custom',
    realDatabase: t.mode !== 'mernpilot',
    // real databases are read-only until the user switches editing on
    readOnly: t.mode !== 'mernpilot' && !project.mongoAllowWrite,
  }
}
const getInfo = async (req, res) => {
  try {
    const project = await loadProject(req, req.query.projectId)
    if (!project) return err(res, 404, 'Project not found.')
    return ok(res, 200, 'DB info loaded.', describe(project))
  } catch (e) {
    return err(res, 500, 'Failed to load DB info.')
  }
}

// ── PUT /api/mongo/info ────────────────────────────────────────────────────
// Lets the developer point this project's MongoDB tab at a custom connection
// string (e.g. their own Atlas cluster) or rename the default database.
const updateInfo = async (req, res) => {
  try {
    const project = await loadProject(req, req.body.projectId)
    if (!project) return err(res, 404, 'Project not found.')

    const { dbName, mongoUri, source, allowWrite } = req.body
    if (dbName !== undefined) project.dbName = String(dbName).trim() || project.dbName
    if (mongoUri !== undefined) {
      const u = String(mongoUri).trim()
      if (u && !/^mongodb(\+srv)?:\/\//i.test(u)) return err(res, 400, 'Connection string must start with mongodb:// or mongodb+srv://')
      project.mongoUri = u
    }
    if (source === 'auto' || source === 'mernpilot') project.mongoSource = source
    if (typeof allowWrite === 'boolean') project.mongoAllowWrite = allowWrite
    await project.save()

    return ok(res, 200, 'DB settings updated.', describe(project))
  } catch (e) {
    return err(res, 500, 'Failed to update DB settings.')
  }
}

// ── GET /api/mongo/collections?projectId= ────────────────────────────────────
const getCollections = async (req, res) => {
  try {
    const project = await loadProject(req, req.query.projectId)
    if (!project) return err(res, 404, 'Project not found.')

    const db = await getDbForProject(project)
    const collections = await db.listCollections().toArray()

    const withCounts = await Promise.all(
      collections.map(async (col) => {
        const count = await db.collection(col.name).countDocuments()
        return { name: col.name, count, type: col.type }
      })
    )

    return ok(res, 200, `${withCounts.length} collection(s) found in "${describe(project).dbName}".`, withCounts)
  } catch (e) {
    console.error(e)
    return err(res, 500, 'Failed to list collections. Is MongoDB running / reachable for this project?')
  }
}

// ── GET /api/mongo/documents/:collection?projectId= ──────────────────────────
const getDocuments = async (req, res) => {
  try {
    const project = await loadProject(req, req.query.projectId)
    if (!project) return err(res, 404, 'Project not found.')

    const { collection } = req.params
    const page  = parseInt(req.query.page)  || 1
    const limit = parseInt(req.query.limit) || 20
    const search= req.query.search || ''

    const db  = await getDbForProject(project)
    const col = db.collection(collection)

    let query = {}
    if (search) {
      try { query = JSON.parse(search) }
      catch { query = {} }
      if (hasDangerousOperator(query)) return err(res, 400, 'Operators like $where / $function are not allowed in the filter.')
    }

    const total = await col.countDocuments(query)
    const docs  = await col.find(query)
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray()

    return ok(res, 200, `${docs.length} document(s) found.`, {
      documents: docs,
      total,
      page,
      pages: Math.ceil(total / limit),
      collection,
    })
  } catch (e) {
    console.error(e)
    return err(res, 500, 'Failed to get documents.')
  }
}

// ── PUT /api/mongo/documents/:collection/:id?projectId= ──────────────────────
const updateDocument = async (req, res) => {
  try {
    const project = await loadProject(req, req.query.projectId)
    if (!project) return err(res, 404, 'Project not found.')

    const blocked = writeBlocked(project)
    if (blocked) return err(res, 403, blocked)
    const { collection, id } = req.params
    const { ObjectId } = require('mongodb')
    const db  = await getDbForProject(project)
    const col = db.collection(collection)

    const { _id, ...updateData } = req.body // remove _id from update

    await col.updateOne({ _id: new ObjectId(id) }, { $set: updateData })
    return ok(res, 200, 'Document updated.')
  } catch (e) {
    return err(res, 500, 'Failed to update document.')
  }
}

// ── DELETE /api/mongo/documents/:collection/:id?projectId= ───────────────────
const deleteDocument = async (req, res) => {
  try {
    const project = await loadProject(req, req.query.projectId)
    if (!project) return err(res, 404, 'Project not found.')

    const blocked = writeBlocked(project)
    if (blocked) return err(res, 403, blocked)
    const { collection, id } = req.params
    const { ObjectId } = require('mongodb')
    const db  = await getDbForProject(project)
    const col = db.collection(collection)

    await col.deleteOne({ _id: new ObjectId(id) })
    return ok(res, 200, 'Document deleted.')
  } catch (e) {
    return err(res, 500, 'Failed to delete document.')
  }
}

module.exports = { getInfo, updateInfo, getCollections, getDocuments, updateDocument, deleteDocument }
