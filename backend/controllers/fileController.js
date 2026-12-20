const fs      = require('fs')
const path    = require('path')
const Project = require('../models/Project')
const fileHistory = require('../services/fileHistory')
const { ok, err } = require('../utils/response')

// Safely resolve path inside project folder only (prevent path traversal)
const safeResolve = (projectPath, filePath) => {
  const resolved = path.resolve(projectPath, filePath)
  if (!resolved.startsWith(path.resolve(projectPath))) {
    throw new Error('Path traversal not allowed')
  }
  return resolved
}

// Build tree recursively
const buildTree = (dirPath, maxDepth = 5, depth = 0) => {
  if (depth > maxDepth) return []
  const IGNORED = ['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.cache']
  let items
  try { items = fs.readdirSync(dirPath, { withFileTypes: true }) }
  catch { return [] }

  return items
    .filter(item => {
      if (IGNORED.includes(item.name)) return false
      // Hide noisy dot-FOLDERS (.vscode, .idea, etc.) but SHOW dot-FILES —
      // .env, .env.example, .gitignore are exactly the files a developer
      // needs to find and edit (e.g. to fix a port or a missing env var),
      // so hiding every dotfile unconditionally was actively unhelpful.
      if (item.name.startsWith('.') && item.isDirectory()) return false
      return true
    })
    .sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1
      if (!a.isDirectory() && b.isDirectory()) return 1
      return a.name.localeCompare(b.name)
    })
    .map(item => {
      const itemPath = path.join(dirPath, item.name)
      const node = { name: item.name, path: itemPath, type: item.isDirectory() ? 'dir' : 'file' }
      if (item.isDirectory()) node.children = buildTree(itemPath, maxDepth, depth + 1)
      return node
    })
}

// GET /api/files/tree?projectId=
const getTree = async (req, res) => {
  try {
    const project = await Project.findOne({ _id: req.query.projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found.')

    if (!fs.existsSync(project.path)) return err(res, 400, `Project path does not exist on this machine: ${project.path}`)

    const tree = buildTree(project.path)
    return ok(res, 200, 'File tree loaded.', tree)
  } catch (e) {
    console.error(e)
    return err(res, 500, 'Failed to read file tree.')
  }
}

// GET /api/files/read?path=&projectId=
const readFile = async (req, res) => {
  try {
    const project = await Project.findOne({ _id: req.query.projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found.')

    const filePath = decodeURIComponent(req.query.path)
    safeResolve(project.path, filePath)  // security check

    if (!fs.existsSync(filePath)) return err(res, 404, 'File not found.')

    const stat = fs.statSync(filePath)
    if (stat.size > 2 * 1024 * 1024) return err(res, 400, 'File too large (max 2MB).')

    const content = fs.readFileSync(filePath, 'utf-8')
    return ok(res, 200, 'File read.', { content, path: filePath, size: stat.size })
  } catch (e) {
    return err(res, 500, e.message || 'Failed to read file.')
  }
}

// POST /api/files/save
// Snapshots the PREVIOUS content into file history before overwriting, so
// every save — not just AI fixes — is undoable later via the History panel.
const saveFile = async (req, res) => {
  try {
    const { path: filePath, content, projectId } = req.body
    const project = await Project.findOne({ _id: projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found.')

    safeResolve(project.path, filePath)  // security check

    await fileHistory.snapshotBeforeOverwrite({ projectId, filePath, source: 'manual' })
    fs.writeFileSync(filePath, content, 'utf-8')
    return ok(res, 200, 'File saved.')
  } catch (e) {
    return err(res, 500, e.message || 'Failed to save file.')
  }
}

// GET /api/files/history?projectId=&filePath=
const getHistory = async (req, res) => {
  try {
    const { projectId } = req.query
    const filePath = decodeURIComponent(req.query.filePath || '')
    const project = await Project.findOne({ _id: projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found.')
    safeResolve(project.path, filePath)

    const versions = await fileHistory.listVersions({ projectId, filePath })
    return ok(res, 200, `${versions.length} version(s) found.`, versions)
  } catch (e) {
    return err(res, 500, e.message || 'Failed to load file history.')
  }
}

// POST /api/files/restore  { projectId, filePath, versionId }
const restoreVersion = async (req, res) => {
  try {
    const { projectId, filePath, versionId } = req.body
    const project = await Project.findOne({ _id: projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found.')
    safeResolve(project.path, filePath)

    const result = await fileHistory.restoreVersion({ projectId, filePath, versionId })
    return ok(res, 200, 'Version restored.', result)
  } catch (e) {
    return err(res, 500, e.message || 'Failed to restore version.')
  }
}

module.exports = { getTree, readFile, saveFile, getHistory, restoreVersion }
