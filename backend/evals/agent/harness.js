// evals/agent/harness.js — runs ONE benchmark task through the real agent loop in a throw-away folder.
const fs = require('fs')
const os = require('os')
const path = require('path')
const loop = require('../../services/copilot/loop')

const materialize = (task) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `mpbench-${task.id}-`))
  for (const [f, c] of Object.entries(task.files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c) }
  return dir
}
// scripted "model" that replays the task's reference solution (offline proof that the task is solvable)
const oracleAi = (task) => { let i = 0; return async () => ({ text: task.solution[Math.min(i++, task.solution.length - 1)], provider: 'oracle', model: 'scripted' }) }

const runTask = async (task, { ai, mode = 'auto', maxSteps = 14, deps = {} } = {}) => {
  const dir = materialize(task), t0 = Date.now()
  try {
    const result = await loop.run({ project: { path: dir, name: task.id }, message: task.prompt, mode, maxSteps, deps: { ai, ...deps } })
    const changed = result.changedFiles || []
    const stray = changed.filter(f => !task.allowed.some(a => f === a))
    let verdict
    if (result.error && !result.answer) verdict = { pass: false, notes: `agent error: ${result.error}` }
    else if (stray.length) verdict = { pass: false, notes: `touched files it should not have: ${stray.join(', ')}` }
    else verdict = task.check(dir, result)
    return { id: task.id, category: task.category, pass: !!verdict.pass, notes: verdict.notes, steps: result.usage.steps, tools: result.usage.tools, ms: Date.now() - t0, changed, provider: result.usage.provider, model: result.usage.model }
  } catch (e) { return { id: task.id, category: task.category, pass: false, notes: `harness error: ${e.message}`, steps: 0, tools: 0, ms: Date.now() - t0, changed: [] } }
  finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
module.exports = { materialize, oracleAi, runTask }
