// controllers/gitController.js — Phase 4.3 Git Integration (+ one-click GitHub repo + plain-language commands)
const gitService  = require('../services/git')
const Project     = require('../models/Project')
const { ok, err } = require('../utils/response')

const getProject = async (req, res, projectId) => {
  const project = await Project.findOne({ _id: projectId, owner: req.user._id })
  if (!project) { err(res, 404, 'Project not found.'); return null }
  return project
}

// Errors raised by runCommand / publish carry the steps already completed so the UI can show them.
const sendError = (res, e) => {
  if (!res.headersSent) res.status(400).json({ success: false, message: e.message, ...(e.steps ? { steps: e.steps } : {}) })
}

const authorOf = (req) => ({
  name: req.user?.name || gitService.AUTHOR_FALLBACK.name,
  email: req.user?.email || gitService.AUTHOR_FALLBACK.email,
})

// ── GET /api/git/log/:projectId ───────────────────────────────────────────────
const getLog = async (req, res) => {
  try {
    const project = await getProject(req, res, req.params.projectId)
    if (!project) return
    const commits = await gitService.log(project.path)
    return ok(res, 200, 'Log fetched.', commits)
  } catch (e) { return err(res, 400, e.message) }
}

// ── GET /api/git/status/:projectId ────────────────────────────────────────────
const getStatus = async (req, res) => {
  try {
    const project = await getProject(req, res, req.params.projectId)
    if (!project) return
    const [status, branches] = await Promise.all([
      gitService.status(project.path),
      gitService.branches(project.path),
    ])
    return ok(res, 200, 'Status fetched.', { status, branches })
  } catch (e) { return err(res, 400, e.message) }
}

// ── GET /api/git/diff/:projectId?filepath=... ─────────────────────────────────
const getDiff = async (req, res) => {
  try {
    const project = await getProject(req, res, req.params.projectId)
    if (!project) return
    if (!req.query.filepath) return err(res, 400, 'filepath query param is required.')
    const diff = await gitService.diffFile(project.path, req.query.filepath)
    return ok(res, 200, 'Diff fetched.', diff)
  } catch (e) { return err(res, 400, e.message) }
}

// ── POST /api/git/init ────────────────────────────────────────────────────────
const initRepo = async (req, res) => {
  try {
    const project = await getProject(req, res, req.body.projectId)
    if (!project) return
    const result = await gitService.init(project.path)
    return ok(res, 200, result.created ? 'Git repository created.' : 'Git repository already exists.', result)
  } catch (e) { return sendError(res, e) }
}

// ── POST /api/git/stage ────────────────────────────────────────────────────────
const stageFiles = async (req, res) => {
  try {
    const project = await getProject(req, res, req.body.projectId)
    if (!project) return
    if (!req.body.filepaths?.length) return err(res, 400, 'filepaths array is required.')
    const result = await gitService.stage(project.path, req.body.filepaths)
    return ok(res, 200, 'Staged.', result)
  } catch (e) { return err(res, 400, e.message) }
}

// ── POST /api/git/commit ───────────────────────────────────────────────────────
const commitFiles = async (req, res) => {
  try {
    const project = await getProject(req, res, req.body.projectId)
    if (!project) return
    const result = await gitService.commit(project.path, req.body.message, authorOf(req))
    return ok(res, 200, 'Committed.', result)
  } catch (e) { return err(res, 400, e.message) }
}

// ── GET /api/git/suggest-message/:projectId ───────────────────────────────────
// AI-generated commit message from the current working tree diff
const suggestMessage = async (req, res) => {
  try {
    const project = await getProject(req, res, req.params.projectId)
    if (!project) return
    const message = await gitService.generateCommitMessage(project.path)
    return ok(res, 200, 'Message generated.', { message })
  } catch (e) { return err(res, 400, e.message) }
}

// ── GET /api/git/remotes/:projectId ───────────────────────────────────────────
const getRemotes = async (req, res) => {
  try {
    const project = await getProject(req, res, req.params.projectId)
    if (!project) return
    const remotes = await gitService.listRemotes(project.path)
    return ok(res, 200, 'Remotes fetched.', remotes)
  } catch (e) { return err(res, 400, e.message) }
}

// ── POST /api/git/remote ──────────────────────────────────────────────────────
// Body: { projectId, url, name? } — attach an existing GitHub repo as a remote
const setRemote = async (req, res) => {
  try {
    const project = await getProject(req, res, req.body.projectId)
    if (!project) return
    const result = await gitService.addRemote(project.path, { name: req.body.name || 'origin', url: req.body.url })
    return ok(res, 200, `Remote "${result.remote}" set.`, result)
  } catch (e) { return sendError(res, e) }
}

// ── POST /api/git/push ────────────────────────────────────────────────────────
// username/token are used for this one request only — never persisted.
const pushRepo = async (req, res) => {
  try {
    const project = await getProject(req, res, req.body.projectId)
    if (!project) return
    const { remote, ref, username, token } = req.body
    const result = await gitService.push(project.path, { remote, ref, username, token })
    return ok(res, 200, `Pushed to ${result.remote}/${result.branch}.`, result)
  } catch (e) { return sendError(res, e) }
}

// ── POST /api/git/pull ────────────────────────────────────────────────────────
const pullRepo = async (req, res) => {
  try {
    const project = await getProject(req, res, req.body.projectId)
    if (!project) return
    const { remote, ref, username, token } = req.body
    const a = authorOf(req)
    const result = await gitService.pull(project.path, {
      remote, ref, username, token,
      authorName: a.name, authorEmail: a.email,
    })
    return ok(res, 200, `Pulled from ${result.remote}/${result.branch}.`, result)
  } catch (e) { return sendError(res, e) }
}

// ── POST /api/git/branch ──────────────────────────────────────────────────────
// Body: { projectId, action: 'create' | 'switch' | 'delete', name }
const branchAction = async (req, res) => {
  try {
    const project = await getProject(req, res, req.body.projectId)
    if (!project) return
    const { action, name } = req.body
    if (!name || !String(name).trim()) return err(res, 400, 'Branch name is required.')
    if (action === 'create') {
      const r = await gitService.createBranch(project.path, name)
      return ok(res, 200, `Branch "${r.name}" created.`, r)
    }
    if (action === 'switch') {
      const r = await gitService.checkoutBranch(project.path, name)
      return ok(res, 200, r.alreadyOn ? `Already on "${r.name}".` : `Switched to "${r.name}".`, r)
    }
    if (action === 'delete') {
      const r = await gitService.deleteBranch(project.path, name)
      return ok(res, 200, `Branch "${r.name}" deleted.`, r)
    }
    return err(res, 400, 'action must be create, switch or delete.')
  } catch (e) { return sendError(res, e) }
}

// ── POST /api/git/merge ───────────────────────────────────────────────────────
// Body: { projectId, branch (source), into?, message? } — merges `branch` into the current (or `into`) branch
const mergeBranch = async (req, res) => {
  try {
    const project = await getProject(req, res, req.body.projectId)
    if (!project) return
    const { branch, into, message } = req.body
    if (!branch || !String(branch).trim()) return err(res, 400, 'Which branch should be merged?')
    let usedCheckout = false
    if (into && String(into).trim()) {
      const info = await gitService.branches(project.path)
      if (into !== info.current) { await gitService.checkoutBranch(project.path, into); usedCheckout = true }
    }
    const result = await gitService.merge(project.path, { branch, message, author: authorOf(req) })
    const msg = result.alreadyMerged ? `"${result.branch}" is already merged into "${result.into}".`
      : result.fastForward ? `Fast-forward merged "${result.branch}" into "${result.into}".`
      : `Merged "${result.branch}" into "${result.into}".`
    return ok(res, 200, msg, { ...result, switched: usedCheckout })
  } catch (e) { return sendError(res, e) }
}

// ── POST /api/git/create-repo ─────────────────────────────────────────────────
// One click: verify token → git init (if needed) → commit → create GitHub repo → origin → push
// Body: { projectId, username?, token, name?, description?, isPrivate? }
const createRepo = async (req, res) => {
  try {
    const project = await getProject(req, res, req.body.projectId)
    if (!project) return
    const { username, token, name, description, isPrivate } = req.body
    const result = await gitService.publishToGitHub(project.path, {
      username, token, name: name || project.name, description: description ?? project.description ?? '',
      isPrivate: isPrivate !== false, author: authorOf(req),
    })
    return ok(res, 200, `GitHub repo ${result.repo.fullName} created and pushed.`, result)
  } catch (e) { return sendError(res, e) }
}

// ── POST /api/git/command ─────────────────────────────────────────────────────
// Plain-language command bar: "push pannu", "merge main", "new branch login fix", "commit pannitu push pannu"…
// Body: { projectId, text, username?, token?, repoName?, isPrivate?, description? }
const runCommand = async (req, res) => {
  try {
    const project = await getProject(req, res, req.body.projectId)
    if (!project) return
    const { text, username, token, repoName, isPrivate, description } = req.body
    if (!text || !String(text).trim()) return err(res, 400, 'Type a command, e.g. "push pannu".')
    const result = await gitService.runCommand(project.path, text, {
      username, token, author: authorOf(req),
      repoName: repoName || project.name, description: description ?? project.description ?? '', isPrivate: isPrivate !== false,
    })
    return ok(res, 200, result.message, result)
  } catch (e) { return sendError(res, e) }
}

module.exports = {
  getLog, getStatus, getDiff, initRepo, stageFiles, commitFiles, suggestMessage, getRemotes,
  setRemote, pushRepo, pullRepo, branchAction, mergeBranch, createRepo, runCommand,
}
