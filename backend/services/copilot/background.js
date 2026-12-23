// services/copilot/background.js — background commands started by the Copilot (run_background / check_background).
// One in-memory registry per backend process: jobs are tied to a projectId, so one project can never read
// another project's job. Finished jobs stay for 15 minutes (max 25 kept). Everything is killed on reset/exit.
const path = require('path')
const { spawn } = require('child_process')

const MAX_JOBS = 25
const KEEP_MS = 15 * 60 * 1000
const MAX_OUTPUT = 200000
const MAX_WAIT_MS = 30 * 1000
const jobs = new Map()          // id -> job (internal shape, includes child/waiters)
let seq = 0

// secrets never reach child processes (same filter as run_command)
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/KEY|SECRET|TOKEN|PASSWORD|MONGO|URI|CREDENTIAL/i.test(k) && !/^GIT_CONFIG_(COUNT|VALUE_\d+)$/.test(k)))

const tailOf = (out, n = 4000) => (out.length > n ? '…' + out.slice(-n) : out)

const view = (j) => ({
  id: j.id, projectId: j.projectId, command: j.command, cwd: j.cwd, label: j.label,
  status: j.status, exitCode: j.exitCode, startedAt: j.startedAt, endedAt: j.endedAt,
  ms: (j.endedAt || Date.now()) - j.startedAt, output: tailOf(j.out), truncated: j.truncated,
})

const prune = () => {
  const now = Date.now()
  for (const [id, j] of jobs) if (j.status !== 'running' && now - j.endedAt > KEEP_MS) jobs.delete(id)
  if (jobs.size >= MAX_JOBS) {
    const finished = [...jobs.values()].filter(j => j.status !== 'running').sort((a, b) => a.startedAt - b.startedAt)
    while (jobs.size >= MAX_JOBS && finished.length) jobs.delete(finished.shift().id)
  }
}

const stopChild = (child) => {
  if (!child) return
  try {
    if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else child.kill('SIGKILL')
  } catch { try { child.kill() } catch { /* already gone */ } }
}

// Start a command in the background. cwd is relative to root (the caller validates it).
const startCommand = ({ projectId, root, command, cwd, label, timeoutMs = 5 * 60 * 1000 } = {}) => {
  prune()
  const base = path.resolve(root)
  const dir = cwd ? path.resolve(base, cwd) : base
  if (dir !== base && !dir.startsWith(base + path.sep)) throw new Error('cwd is outside the project folder')
  const id = `bg${++seq}-${Date.now().toString(36)}`
  const job = {
    id, projectId: String(projectId || ''), command: String(command || ''), label: label || String(command || ''),
    cwd: path.relative(base, dir).split(path.sep).join('/') || '.', status: 'running', exitCode: null,
    startedAt: Date.now(), endedAt: null, out: '', tail: '', truncated: false, child: null, timer: null, waiters: new Set(),
  }
  jobs.set(id, job)
  let child
  try {
    child = spawn(job.command, { cwd: dir, shell: true, env: { ...cleanEnv(), CI: 'true', FORCE_COLOR: '0', NODE_ENV: 'test' }, windowsHide: true })
  } catch (e) {
    job.status = 'failed'; job.endedAt = Date.now(); job.out = `Failed to start: ${e.message}`; job.tail = job.out
    return view(job)
  }
  job.child = child
  const append = (d) => { job.out += d; if (job.out.length > MAX_OUTPUT) { job.out = job.out.slice(-MAX_OUTPUT); job.truncated = true } }
  child.stdout?.on('data', (d) => append(String(d)))
  child.stderr?.on('data', (d) => append(String(d)))
  const finish = (code, note = '', stopped = false) => {
    if (job.status !== 'running') return
    clearTimeout(job.timer); job.child = null
    if (note) append(note)
    job.exitCode = stopped ? null : (code == null ? 1 : code)
    job.status = stopped ? 'stopped' : job.exitCode === 0 ? 'done' : 'failed'
    job.endedAt = Date.now(); job.tail = tailOf(job.out)
    for (const w of [...job.waiters]) w()
  }
  child.on('error', (e) => finish(1, `\n${e.message}`))
  child.on('close', (c) => finish(c == null ? 1 : c))
  job.timer = setTimeout(() => { stopChild(job.child); finish(124, `\n[stopped: took longer than ${Math.round(timeoutMs / 1000)}s]`) }, timeoutMs)
  if (job.timer.unref) job.timer.unref()
  // keep the job object + view in sync for immediate (non-waiting) reads
  job._finish = finish
  return view(job)
}

const get = (id, { projectId } = {}) => {
  const j = jobs.get(String(id || ''))
  if (!j || String(j.projectId) !== String(projectId ?? '')) return null
  return j
}

// Wait up to waitMs for the job to finish, then return its current view (null when unknown/other project).
const waitFor = (id, waitMs = 0, { projectId } = {}) => {
  const job = get(id, { projectId })
  if (!job) return Promise.resolve(null)
  const ms = Math.max(0, Math.min(+waitMs || 0, MAX_WAIT_MS))
  if (job.status !== 'running' || ms === 0) { job.tail = tailOf(job.out); return Promise.resolve(view(job)) }
  return new Promise((resolve) => {
    let done = false
    const wake = () => {
      if (done) return; done = true
      clearTimeout(timer); job.waiters.delete(wake)
      resolve(view(job))
    }
    job.waiters.add(wake)
    const timer = setTimeout(wake, ms)
  })
}

const list = (projectId) => [...jobs.values()].filter(j => String(j.projectId) === String(projectId)).sort((a, b) => b.startedAt - a.startedAt).map(view)

const stop = (id, { projectId } = {}) => {
  const job = get(id, { projectId })
  if (!job) return null
  if (job.status === 'running' && job._finish) { stopChild(job.child); job._finish(null, '\n[stopped by the Copilot]', true) }
  return view(job)
}

// tests only: kill every running child and forget all jobs
const _reset = () => {
  for (const j of jobs.values()) { if (j.status === 'running') { clearTimeout(j.timer); stopChild(j.child); j.status = 'stopped'; for (const w of [...j.waiters]) w() } }
  jobs.clear(); seq = 0
}

module.exports = { startCommand, waitFor, get, list, stop, _reset, MAX_JOBS, MAX_WAIT_MS }
