// services/mongoConnections.js
// Resolves the correct MongoDB *database* handle for a given project.
//
// Every project has its own `dbName`. By default we reuse MERNPilot's own
// MongoDB connection/cluster (`mongoose.connection`) and just switch to the
// project's database with `.useDb()` — cheap, no new sockets.
//
// If the developer's project uses a totally different MongoDB cluster
// (different URI), they can set `project.mongoUri` in Project Settings and
// we'll open (and cache) a dedicated connection to that cluster instead.

const mongoose = require('mongoose')

const cache = new Map() // mongoUri -> mongoose connection (Promise)

const getCustomConnection = (uri) => {
  if (cache.has(uri)) return cache.get(uri)

  const promise = mongoose.createConnection(uri, {
    serverSelectionTimeoutMS: 8000,
  }).asPromise().catch((e) => {
    cache.delete(uri) // don't cache a failed connection — allow retry next time
    throw e
  })

  cache.set(uri, promise)
  return promise
}

// Which database does this project's Mongo tab look at?  Priority:
//   1) mongoUri saved in Project Settings (explicit)
//   2) the project's OWN .env (MONGO_URI / MONGODB_URI …) — the database the app really uses
//   3) MERNPilot's cluster, db `project.dbName` (empty scratch DB; only if the project has none)
const resolveTarget = (project) => {
  const { detectMongoUri, describeUri } = require('./projectEnv')
  if (project.mongoUri && project.mongoUri.trim()) {
    const uri = project.mongoUri.trim()
    return { mode: 'custom', uri, ...describeUri(uri), source: 'Project settings' }
  }
  if (project.mongoSource !== 'mernpilot') {
    const found = project.path ? detectMongoUri(project.path) : null
    if (found) return { mode: 'env', uri: found.uri, ...describeUri(found.uri), source: `${found.file} (${found.key})` }
  }
  return { mode: 'mernpilot', uri: null, host: 'MERNPilot cluster', db: project.dbName || 'mernpilot_default', masked: '', source: 'MERNPilot scratch database' }
}

// Returns a native MongoDB `Db` instance for this project.
const getDbForProject = async (project) => {
  const t = resolveTarget(project)
  if (t.uri) return (await getCustomConnection(t.uri)).db
  return mongoose.connection.useDb(t.db, { useCache: true }).db
}

// Slug-ify a project name into a safe Mongo db name, e.g. "My Todo App!" -> "my_todo_app"
const slugifyDbName = (name, suffix) => {
  const base = (name || 'project')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'project'
  return `mp_${base}_${suffix}`
}

module.exports = { getDbForProject, resolveTarget, slugifyDbName }
