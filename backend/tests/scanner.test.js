// Tests for services/scanner.js — the AST-based file parser that everything
// else (AI chat context, architecture viewer, security scanner) depends on.
// If this silently mis-detects a file type or misses a route, every downstream
// feature quietly gets worse — so it's worth pinning down with tests.

const fs = require('fs')
const os = require('os')
const path = require('path')
const { parseFile, detectFileType } = require('../services/scanner')

let tmpDir
beforeEach(() => { tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mernpilot-scan-')) })
afterEach(() => { fs.rmSync(tmpDir, { recursive: true, force: true }) })

function writeFile(relPath, content) {
  const full = path.join(tmpDir, relPath)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content)
  return full
}

test('detects an Express route file by folder + content', () => {
  const p = writeFile('routes/authRoutes.js', `
    const router = require('express').Router()
    router.post('/login', login)
    module.exports = router
  `)
  expect(detectFileType(p)).toBe('route')
})

test('detects a Mongoose model file', () => {
  const p = writeFile('models/User.js', `
    const mongoose = require('mongoose')
    module.exports = mongoose.model('User', new mongoose.Schema({}))
  `)
  expect(detectFileType(p)).toBe('model')
})

test('detects a controller file', () => {
  const p = writeFile('controllers/authController.js', `exports.login = async (req,res) => {}`)
  expect(detectFileType(p)).toBe('controller')
})

test('extracts Express routes with method + path from a route file', () => {
  const p = writeFile('routes/projectRoutes.js', `
    const router = require('express').Router()
    router.get('/', getAll)
    router.post('/', create)
    router.delete('/:id', remove)
    module.exports = router
  `)
  const result = parseFile(p)
  const methods = result.routes.map(r => r.method)
  expect(methods).toEqual(expect.arrayContaining(['GET', 'POST', 'DELETE']))
})

test('a file with no routes returns an empty routes array, not a crash', () => {
  const p = writeFile('utils/helpers.js', `const add = (a,b) => a+b\nmodule.exports = { add }`)
  const result = parseFile(p)
  expect(result.routes).toEqual([])
})

test('parseFile never throws on a syntactically broken file (errorRecovery)', () => {
  const p = writeFile('broken.js', `function broken( { this is not valid js at all !!!`)
  expect(() => parseFile(p)).not.toThrow()
})


