const fs = require('fs'), os = require('os'), path = require('path'), http = require('http')
const scanner = require('../services/scanner')
const learn = require('../services/learn')
const dataflow = require('../services/dataflow')
const { detectMongoUri, describeUri } = require('../services/projectEnv')
const { resolveTarget } = require('../services/mongoConnections')

const w = (root, rel, txt) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt) }

test('Data Flow: real mounted paths, caller → route → controller → model chain, unknown route errors', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-'))
  w(root, 'backend/server.js', `const express = require('express')\nconst app = express()\napp.use('/api/users', require('./routes/userRoutes'))\n`)
  w(root, 'backend/models/User.js', `const mongoose = require('mongoose')\nmodule.exports = mongoose.model('User', new mongoose.Schema({ name: String }))\n`)
  w(root, 'backend/controllers/userController.js', `const User = require('../models/User')\nexports.getUser = async (req, res) => res.json(await User.findById(req.params.id))\n`)
  w(root, 'backend/routes/userRoutes.js', `const router = require('express').Router()\nconst c = require('../controllers/userController')\nrouter.get('/:id', c.getUser)\nmodule.exports = router\n`)
  w(root, 'frontend/src/pages/Profile.jsx', `import api from '../services/api'\nexport default function Profile({ id }) { api.get(\`/users/\${id}\`); return null }\n`)
  const scan = await scanner.scanProjectAsync(root)
  const idx = learn.indexScan({ files: scan.files }, root)

  const routes = await dataflow.listRoutes(idx)
  expect(routes).toEqual([expect.objectContaining({ method: 'GET', path: '/api/users/:id' })])
  const t = await dataflow.buildTrace(idx, 'get', '/api/users/:id')
  expect(t.steps.map(s => s.role)).toEqual(['ui', 'route', 'controller', 'model', 'response'])
  expect(t.steps[0].files[0].name).toBe('Profile.jsx')
  expect(t.steps[3].files[0].name).toBe('User.js')
  await expect(dataflow.buildTrace(idx, 'GET', '/api/nope')).rejects.toThrow(/not in the scan/)
})

test('live timing: loopback only, real round trip, clear error when nothing listens', async () => {
  await expect(dataflow.timeRequest('http://example.com/x')).rejects.toThrow(/localhost/)
  await expect(dataflow.timeRequest('file:///etc/passwd')).rejects.toThrow(/http/)
  const srv = http.createServer((q, r) => { r.statusCode = 201; r.end('x') }).listen(0)
  const r = await dataflow.timeRequest(`http://127.0.0.1:${srv.address().port}/a`, 'GET')
  expect(r.status).toBe(201); expect(r.ms).toBeGreaterThanOrEqual(0)
  srv.close()
  await expect(dataflow.timeRequest('http://127.0.0.1:1/')).rejects.toThrow(/Nothing is listening/)
})

test('Mongo: uses the project\'s own .env, masks secrets, honours overrides', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mongo-'))
  w(root, 'backend/.env', `PORT=5000\n# MONGO_URI=old\nMONGO_URI="mongodb+srv://rajesh:S3cr3t!@cluster0.abc.mongodb.net/shopdb?retryWrites=true"\nJWT=x\n`)
  const found = detectMongoUri(root)
  expect(found).toMatchObject({ key: 'MONGO_URI', file: 'backend/.env' })
  const d = describeUri(found.uri)
  expect(d).toEqual({ host: 'cluster0.abc.mongodb.net', db: 'shopdb', masked: 'mongodb+srv://rajesh:***@cluster0.abc.mongodb.net/shopdb' })
  expect(JSON.stringify(d)).not.toMatch(/S3cr3t/)

  const t = resolveTarget({ path: root, dbName: 'mp_x', mongoUri: '' })
  expect(t).toMatchObject({ mode: 'env', db: 'shopdb', host: 'cluster0.abc.mongodb.net' })
  expect(resolveTarget({ path: root, dbName: 'mp_x', mongoSource: 'mernpilot' })).toMatchObject({ mode: 'mernpilot', db: 'mp_x' })
  expect(resolveTarget({ path: root, dbName: 'mp_x', mongoUri: 'mongodb://localhost:27017/custom' })).toMatchObject({ mode: 'custom', db: 'custom' })
  expect(resolveTarget({ path: fs.mkdtempSync(path.join(os.tmpdir(), 'empty-')), dbName: 'mp_x' })).toMatchObject({ mode: 'mernpilot' })
})
