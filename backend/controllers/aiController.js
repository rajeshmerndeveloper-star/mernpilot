// controllers/aiController.js — COMPLETE, ALL FUNCTIONS EXPORTED
const gemini      = require('../services/gemini')
const scanner     = require('../services/scanner')
const rag         = require('../services/rag')
const multiFix    = require('../services/multiFix')
const docgen      = require('../services/docgen')
const doctor      = require('../services/doctor')
const Project     = require('../models/Project')
const ScanResult  = require('../models/ScanResult')
const ChatMessage = require('../models/ChatMessage')
const { ok, err } = require('../utils/response')
const { getFreshScan } = require('../services/projectIndex')
const nodePath = require('path'), nodeFs = require('fs')

// ── POST /api/ai/chat ─────────────────────────────────────────────
const chat = async (req, res) => {
  try {
    const { projectId, message, history = [], currentFile } = req.body
    if (!message?.trim()) return err(res, 400, 'message is required')
    const project = await Project.findOne({ _id: projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found')
    let scanResult = null
    try { scanResult = await getFreshScan(project) } catch {}
    let relevantFiles = []
    try { relevantFiles = await rag.retrieveRelevantFiles(projectId, message, 4) } catch {}
    const projectContext = { projectName: project.name, projectPath: project.path, summary: scanResult?.summary }
    const { response } = await gemini.chat({ message, history: history.slice(-8), projectContext, scanResult, currentFile })
    try {
      await ChatMessage.create({ project: projectId, role: 'user', content: message })
      await ChatMessage.create({ project: projectId, role: 'assistant', content: response })
    } catch {}
    return ok(res, 200, 'Response generated', { response, relevantFiles })
  } catch (e) { console.error('[chat]', e.message); return err(res, 500, e.message || 'AI chat failed') }
}

// ── POST /api/ai/chat/stream ──────────────────────────────────────
const chatStream = async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  // Send only data: lines — no event: prefix — keeps frontend parsing simple
  const send = (event, data) => {
    try { res.write(`data: ${JSON.stringify({ type: event, ...data })}\n\n`) } catch {}
  }
  try {
    const { projectId, message, history = [], currentFile } = req.body
    if (!message?.trim()) { send('error', { message: 'message required' }); return res.end() }
    const project = await Project.findOne({ _id: projectId, owner: req.user._id })
    if (!project) { send('error', { message: 'Project not found' }); return res.end() }
    let scanResult = null
    try { scanResult = await getFreshScan(project) } catch {}
    const projectContext = { projectName: project.name, projectPath: project.path, summary: scanResult?.summary }
    let streamed = false
    try {
      for await (const chunk of gemini.streamChat({ message, history: history.slice(-8), projectContext, scanResult, currentFile })) {
        if (chunk.type === 'delta') { send('delta', { text: chunk.text }); streamed = true }
        else if (chunk.type === 'done') { send('done', { relevantFiles: chunk.relevantFiles || [] }); res.end(); return }
      }
    } catch (streamErr) {
      console.warn('[chatStream] stream failed, trying non-stream fallback:', streamErr.message)
    }
    if (!streamed) {
      const { response, relevantFiles } = await gemini.chat({ message, history: history.slice(-8), projectContext, scanResult, currentFile })
      send('delta', { text: response })
      send('done', { relevantFiles: relevantFiles || [] })
    }
    try { await ChatMessage.create({ project: projectId, role: 'user', content: message }) } catch {}
    res.end()
  } catch (e) { console.error('[chatStream]', e.message); send('error', { message: e.message }); res.end() }
}

// ── POST /api/ai/scan ─────────────────────────────────────────────
const scanProject = async (req, res) => {
  try {
    const { projectId } = req.body
    const project = await Project.findOne({ _id: projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found')
    const result = await scanner.scanProjectAsync(project.path)
    await ScanResult.findOneAndUpdate(
      { project: projectId },
      { project: projectId, files: result.files, graph: result.graph, summary: result.summary, scannedAt: new Date() },
      { upsert: true, new: true }
    )
    try { await rag.indexProject(projectId, result) } catch (e) { console.warn('[scan] RAG index failed:', e.message) }
    return ok(res, 200, 'Project scanned', { summary: result.summary, fileCount: result.files.length })
  } catch (e) { console.error('[scan]', e.message); return err(res, 500, e.message || 'Scan failed') }
}

// ── GET /api/ai/scan/:projectId ───────────────────────────────────
const getScan = async (req, res) => {
  try {
    const project = await Project.findOne({ _id: req.params.projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found')
    const scan = await ScanResult.findOne({ project: req.params.projectId }).sort({ createdAt: -1 })
    if (!scan) return err(res, 404, 'No scan found. Run a scan first.')
    return ok(res, 200, 'Scan result', scan)
  } catch (e) { return err(res, 500, e.message) }
}

// ── POST /api/ai/explain  { projectId, filePath, fileContent? } ───
// The file is read from disk (inside the project only), so Explain works even when the editor sends no content.
const explainFile = async (req, res) => {
  try {
    const { projectId, filePath, fileContent } = req.body
    const project = await Project.findOne({ _id: projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found')
    if (!filePath) return err(res, 400, 'filePath is required')
    const { resolveInProject } = require('../services/taskParse')
    let abs
    try { abs = resolveInProject(project.path, nodePath.isAbsolute(filePath) ? nodePath.relative(project.path, filePath) : filePath) } catch (e) { return err(res, 400, e.message) }
    let content = typeof fileContent === 'string' && fileContent.trim() ? fileContent : ''
    if (!content) { try { content = nodeFs.readFileSync(abs, 'utf-8').slice(0, 60000) } catch { return err(res, 404, 'File not found') } }
    let related = '', conventions = ''
    try {
      const brain = require('../services/brain'), learn = require('../services/learn')
      const idx = learn.indexScan(await getFreshScan(project), project.path)
      const sf = idx.byAbs.get(nodePath.resolve(abs)) || {}
      const picked = brain.contextFor({ idx, query: [nodePath.basename(abs, nodePath.extname(abs)), ...(sf.functions || []).slice(0, 8)].join(' '), focusAbs: abs, maxFiles: 5, budget: 7000, perFile: 1800 }).filter(f => nodePath.resolve(f.abs) !== nodePath.resolve(abs))
      related = brain.renderContext(picked)
      conventions = brain.conventions(idx).slice(0, 8).map(l => `- ${l}`).join('\n')
    } catch {}
    const result = await gemini.explainFile({ filePath: abs, fileContent: content, projectContext: { projectName: project.name, projectPath: project.path }, related, conventions })
    return ok(res, 200, 'Explanation ready', { explanation: result })
  } catch (e) { return err(res, 500, e.message) }
}

// ── GET /api/ai/chat/:projectId ───────────────────────────────────
const getChatHistory = async (req, res) => {
  try {
    const project = await Project.findOne({ _id: req.params.projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found')
    const messages = await ChatMessage.find({ project: req.params.projectId })
      .sort({ createdAt: 1 }).limit(100)
    return ok(res, 200, 'Chat history', messages)
  } catch (e) { return err(res, 500, e.message) }
}

// ── DELETE /api/ai/chat/:projectId ────────────────────────────────
const clearChatHistory = async (req, res) => {
  try {
    const project = await Project.findOne({ _id: req.params.projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found')
    await ChatMessage.deleteMany({ project: req.params.projectId })
    return ok(res, 200, 'Chat history cleared')
  } catch (e) { return err(res, 500, e.message) }
}

// ── ALL EXPORTS ───────────────────────────────────────────────────
module.exports = {
  chat,
  chatStream,
  scanProject,
  getScan,
  explainFile,
  getChatHistory,
  clearChatHistory,
}
