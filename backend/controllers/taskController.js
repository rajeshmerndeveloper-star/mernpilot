// controllers/taskController.js — Task Mode API
const Task = require('../models/Task')
const Project = require('../models/Project')
const pipeline = require('../services/taskPipeline')
const { ok, err } = require('../utils/response')

const busy = new Set() // task ids currently executing a stage

const team = require('../services/team')

// never send correct answers to the browser before the user has submitted
const slim = (t) => {
  const o = t.toObject ? t.toObject() : { ...t }
  if (o.check) o.check = { ...o.check, questions: o.check.questions.map(({ question, options }) => ({ question, options })), lastResult: o.check.lastResult }
  return o
}
const listItem = (t) => ({ _id: t._id, title: t.title, description: t.description.slice(0, 140), status: t.status, stage: t.stage, officeMode: t.officeMode, testsPassed: t.testsPassed, createdAt: t.createdAt, updatedAt: t.updatedAt })

const loadOwned = async (req) => {
  const task = await Task.findOne({ _id: req.params.id, owner: req.user._id })
  if (!task) return {}
  const project = await Project.findOne({ _id: task.project, owner: req.user._id })
  return { task, project }
}

const runBg = (task, project, fn) => {
  const id = String(task._id)
  busy.add(id)
  Promise.resolve().then(fn).catch(async (e) => {
    task.status = 'failed'; task.error = e.message
    try { await task.save() } catch {}
  }).finally(() => busy.delete(id))
}

// GET /api/tasks/:id/live?since=&sn=&off=  — what the pipeline is doing right now (steps + streamed AI output)
const liveTask = async (req, res) => {
  try {
    const { task } = await loadOwned(req)
    if (!task) return err(res, 404, 'Task not found')
    const n = (v) => Math.max(0, parseInt(v, 10) || 0)
    return ok(res, 200, 'Live', require('../services/liveBus').snapshot(task._id, { since: n(req.query.since), sn: n(req.query.sn), off: n(req.query.off) }))
  } catch (e) { return err(res, 500, e.message) }
}

// POST /api/tasks
const createTask = async (req, res) => {
  try {
    const { projectId, title = '', description, writeTests = false, junior = false } = req.body
    if (!description || description.trim().length < 10) return err(res, 400, 'Describe the task in at least a sentence.')
    const project = await Project.findOne({ _id: projectId, owner: req.user._id })
    if (!project) return err(res, 404, 'Project not found')
    const task = await Task.create({
      owner: req.user._id, project: project._id, description: description.trim().slice(0, 8000),
      title: (title || description).trim().slice(0, 80), writeTests: !!writeTests, junior: !!junior,
    })
    runBg(task, project, () => pipeline.start(task, project))
    return ok(res, 201, 'Task started', slim(task))
  } catch (e) { return err(res, 500, e.message) }
}

// GET /api/tasks?projectId=
const listTasks = async (req, res) => {
  try {
    const q = { owner: req.user._id }
    if (req.query.projectId) q.project = req.query.projectId
    const tasks = await Task.find(q).sort({ createdAt: -1 }).limit(50).select('title description status stage officeMode testsPassed createdAt updatedAt')
    return ok(res, 200, 'Tasks', tasks.map(listItem))
  } catch (e) { return err(res, 500, e.message) }
}

// GET /api/tasks/:id
const getTask = async (req, res) => {
  try {
    const { task } = await loadOwned(req)
    if (!task) return err(res, 404, 'Task not found')
    // a task stuck in "running" with no live worker (server restarted) is shown as failed so it can be retried
    if (task.status === 'running' && !busy.has(String(task._id)) && Date.now() - new Date(task.updatedAt).getTime() > 15000) {
      task.status = 'failed'; task.error = task.error || 'The server restarted while this stage was running. Press Retry.'
      await task.save()
    }
    return ok(res, 200, 'Task', { ...slim(task), working: busy.has(String(task._id)) })
  } catch (e) { return err(res, 500, e.message) }
}

// POST /api/tasks/:id/action  { action, feedback }
const taskAction = async (req, res) => {
  try {
    const { task, project } = await loadOwned(req)
    if (!task || !project) return err(res, 404, 'Task not found')
    const id = String(task._id)
    if (busy.has(id)) return err(res, 409, 'This task is still working. Wait a moment.')
    const { action } = req.body
    const feedback = action === 'check' ? req.body.answers : req.body.feedback
    if (!['approve', 'revise', 'retry', 'fix_review', 'cancel', 'rollback', 'check'].includes(action)) return err(res, 400, 'Unknown action')
    busy.add(id)
    try {
      const p = pipeline.act(task, project, action, feedback)
      // act() validates synchronously-ish; the long part continues in the background
      await Promise.race([p.catch(e => { throw e }), new Promise(r => setTimeout(r, 250))])
      p.catch(async (e) => { task.status = 'failed'; task.error = e.message; try { await task.save() } catch {} }).finally(() => busy.delete(id))
    } catch (e) { busy.delete(id); return err(res, 400, e.message) }
    return ok(res, 200, 'Done', { status: task.status, stage: task.stage })
  } catch (e) { return err(res, 500, e.message) }
}

// DELETE /api/tasks/:id
const deleteTask = async (req, res) => {
  try {
    const { task } = await loadOwned(req)
    if (!task) return err(res, 404, 'Task not found')
    if (busy.has(String(task._id))) return err(res, 409, 'Task is still working.')
    await task.deleteOne()
    return ok(res, 200, 'Deleted')
  } catch (e) { return err(res, 500, e.message) }
}

// GET /api/tasks/:id/report  → markdown for download
const getReport = async (req, res) => {
  try {
    const { task, project } = await loadOwned(req)
    if (!task || !project) return err(res, 404, 'Task not found')
    if (!task.changes?.length) return err(res, 400, 'Nothing to report yet — the developer has not produced a change.')
    return ok(res, 200, 'Report', team.buildReport(task, project))
  } catch (e) { return err(res, 500, e.message) }
}

// POST /api/tasks/:id/report/save → writes .mernpilot/reports/<name>.md inside the project (commit it to share)
const saveReport = async (req, res) => {
  try {
    const { task, project } = await loadOwned(req)
    if (!task || !project) return err(res, 404, 'Task not found')
    if (!task.changes?.length) return err(res, 400, 'Nothing to report yet.')
    const { markdown, filename } = team.buildReport(task, project)
    return ok(res, 200, 'Saved', team.saveReport(project.path, filename, markdown))
  } catch (e) { return err(res, 500, e.message) }
}

module.exports = { liveTask, createTask, listTasks, getTask, taskAction, deleteTask, getReport, saveReport }
