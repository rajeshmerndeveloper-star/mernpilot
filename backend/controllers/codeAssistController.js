// controllers/codeAssistController.js — AI Doctor, chat "turn into a code change", multi-file fix, docs.
// Every file the AI proposes to touch is validated against the project root (taskParse.resolveInProject:
// no path escapes, no .env*, node_modules or .git) BEFORE anything is written.
const Project = require('../models/Project')
const ScanResult = require('../models/ScanResult')
const { ok, err } = require('../utils/response')
const { resolveInProject } = require('../services/taskParse')
const doctor = require('../services/doctor')
const chatEdit = require('../services/chatEdit')
const multiFix = require('../services/multiFix')
const docgen = require('../services/docgen')

const own = (req, id) => Project.findOne({ _id: id, owner: req.user._id })
const latestScan = async (projectId) => { try { return await ScanResult.findOne({ project: projectId }).sort({ createdAt: -1 }) } catch { return null } }
const ctxOf = (p) => ({ projectName: p.name, projectPath: p.path })
const safe = (project, filePath) => resolveInProject(project.path, require('path').isAbsolute(filePath) ? require('path').relative(project.path, filePath) : filePath)
const fail = (res, e) => err(res, /protected|escapes/.test(e.message) ? 400 : 500, e.message || 'Something went wrong')

const diagnose = async (req, res) => {
  try {
    const { projectId, errorText } = req.body
    if (!errorText?.trim()) return err(res, 400, 'errorText is required')
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Diagnosis complete', await doctor.diagnose({ projectId, errorText, scanResult: await latestScan(projectId), projectContext: ctxOf(project) }))
  } catch (e) { return fail(res, e) }
}

const applyOne = async (project, projectId, { filePath, updatedContent, label }) => {
  const abs = safe(project, filePath)
  return doctor.applyFix({ filePath: abs, updatedContent, projectId, label })
}

const applyFix = async (req, res) => {
  try {
    const { projectId, filePath, updatedContent, label } = req.body
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Fix applied', await applyOne(project, projectId, { filePath, updatedContent, label }))
  } catch (e) { return fail(res, e) }
}

const undoFix = async (req, res) => {
  try {
    const { projectId, filePath } = req.body
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Fix undone', await doctor.undoFix({ filePath: safe(project, filePath), projectId }))
  } catch (e) { return fail(res, e) }
}

const proposeEdit = async (req, res) => {
  try {
    const { projectId, instruction, filePath } = req.body
    if (!instruction?.trim()) return err(res, 400, 'instruction is required')
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    return ok(res, 200, 'Edit proposed', await chatEdit.proposeEdit({ instruction, filePath: safe(project, filePath), projectContext: ctxOf(project) }))
  } catch (e) { return fail(res, e) }
}

// POST /api/ai/multifix/plan  { projectId, instruction, files?, focus? }  — instant, no AI: which files will be used
const multiPlan = async (req, res) => {
  try {
    const { projectId, instruction, files, focus } = req.body
    if (!instruction?.trim()) return err(res, 400, 'instruction is required')
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    const { idx } = await require('../services/projectIndex').loadIndex(project)
    const list = multiFix.plan({ idx, instruction, files: Array.isArray(files) ? files.slice(0, 8) : [], focus })
    return ok(res, 200, 'Plan', { files: list.map(f => ({ rel: f.rel, name: f.name, why: f.why })) })
  } catch (e) { return fail(res, e) }
}
// POST /api/ai/multifix/propose { projectId, instruction, files?, focus? }
const multiPropose = async (req, res) => {
  try {
    const { projectId, instruction, files, focus } = req.body
    if (!instruction?.trim()) return err(res, 400, 'instruction is required')
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    const { idx } = await require('../services/projectIndex').loadIndex(project)
    const r = await multiFix.propose({ idx, instruction: instruction.slice(0, 3000), files: Array.isArray(files) ? files.slice(0, 8) : [], focus, deps: require('../services/taskPipeline')._defaultDeps() })
    // drop anything the AI wants to touch that we would refuse to write anyway
    r.changes = r.changes.filter(c => { try { safe(project, c.path); return true } catch { return false } })
    if (!r.changes.length) return err(res, 422, 'The proposed change touched only protected files.')
    return ok(res, 200, 'Multi-fix proposed', r)
  } catch (e) { return fail(res, e) }
}

// POST /api/ai/fix-finding { projectId, finding:{file,line,severity,category,message,suggestion,snippet} }
// Security / Performance "Apply fix": one file only, returns a diff to review (nothing written until multifix/apply).
const fixFinding = async (req, res) => {
  try {
    const { projectId, finding } = req.body
    if (!finding?.file || !finding?.message) return err(res, 400, 'finding.file and finding.message are required')
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    const abs = safe(project, finding.file)
    const { idx } = await require('../services/projectIndex').loadIndex(project)
    const rel = require('path').relative(idx.root, abs).split(require('path').sep).join('/')
    const instruction = `Fix this ${String(finding.category || finding.severity || 'code').slice(0, 40)} issue in ${rel}${finding.line ? ` at line ${Number(finding.line)}` : ''}.\nProblem: ${String(finding.message).slice(0, 600)}\n${finding.suggestion ? `Recommended: ${String(finding.suggestion).slice(0, 600)}\n` : ''}${finding.snippet ? `Offending code: ${String(finding.snippet).slice(0, 400)}\n` : ''}Change only what is needed to remove this issue; keep behaviour and style otherwise identical. Do not touch other files.`
    const r = await multiFix.propose({ idx, instruction, files: [abs], focus: abs, only: true, deps: require('../services/taskPipeline')._defaultDeps() })
    const c = r.changes[0]
    if (!c) return err(res, 422, 'The AI could not produce a safe fix for this one. Open the file and fix it manually or use the chat.')
    return ok(res, 200, 'Fix proposed', { summary: r.summary, change: c })
  } catch (e) { return fail(res, e) }
}

const multiApply = async (req, res) => {
  try {
    const { projectId, changes } = req.body
    if (!Array.isArray(changes) || !changes.length || changes.length > 30) return err(res, 400, 'changes (1-30) required')
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    const out = []
    for (const c of changes) {
      try { await applyOne(project, projectId, { filePath: c.path, updatedContent: c.updatedContent, label: c.explanation?.slice(0, 120) || 'AI multi-file fix' }); out.push({ path: c.path, ok: true }) }
      catch (e) { out.push({ path: c.path, ok: false, error: e.message }) }
    }
    return ok(res, 200, 'Multi-fix applied', out)
  } catch (e) { return fail(res, e) }
}

const readme = async (req, res) => {
  try {
    const project = await own(req, req.params.projectId); if (!project) return err(res, 404, 'Project not found')
    const scanResult = await latestScan(project._id)
    if (!scanResult) return err(res, 400, 'Run a scan first')
    return ok(res, 200, 'README generated', { markdown: await docgen.generateReadme({ project, scanResult }) })
  } catch (e) { return fail(res, e) }
}

const apiReference = async (req, res) => {
  try {
    const project = await own(req, req.params.projectId); if (!project) return err(res, 404, 'Project not found')
    const scanResult = await latestScan(project._id)
    if (!scanResult) return err(res, 400, 'Run a scan first')
    return ok(res, 200, 'API reference generated', { markdown: docgen.generateApiReference(scanResult) })
  } catch (e) { return fail(res, e) }
}

const jsdoc = async (req, res) => {
  try {
    const { projectId, filePath } = req.body
    const project = await own(req, projectId); if (!project) return err(res, 404, 'Project not found')
    return ok(res, 200, 'JSDoc generated', await docgen.generateJSDoc({ filePath: safe(project, filePath) }))
  } catch (e) { return fail(res, e) }
}

module.exports = { diagnose, applyFix, undoFix, proposeEdit, multiPlan, multiPropose, fixFinding, multiApply, readme, apiReference, jsdoc }
