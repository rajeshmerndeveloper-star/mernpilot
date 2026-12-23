// Full pipeline run with a scripted fake AI and a real temp project (real `npm test` execution)
const fs = require('fs'), os = require('os'), path = require('path')
const pipeline = require('../services/taskPipeline')

const makeTask = (root) => {
  const t = {
    _id: 't1', project: 'p1', title: 'Fix add', description: 'Fix the add function so it adds numbers correctly.',
    status: 'running', stage: 'analyst', stages: {}, feedback: {}, filesPlan: [], changes: [], applied: false, rolledBack: false,
    testRuns: [], testsPassed: null, summary: '', error: '', log: [], writeTests: false,
    save: async () => {}, markModified: () => {},
  }
  return t
}

test('Task Mode: gates, bad-edit retry, failed verification → auto-fix → done, rollback', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proj-'))
  fs.mkdirSync(path.join(root, 'backend/utils'), { recursive: true })
  fs.mkdirSync(path.join(root, 'backend/node_modules'))
  fs.writeFileSync(path.join(root, 'backend/package.json'), JSON.stringify({ scripts: { test: 'node test.js' } }))
  fs.writeFileSync(path.join(root, 'backend/utils/math.js'), 'exports.add = (a, b) => a - b\n')
  fs.writeFileSync(path.join(root, 'backend/test.js'), "const {add}=require('./utils/math'); if(add(2,3)!==5){console.error('add(2,3) expected 5');process.exit(1)}\n")
  const project = { _id: 'p1', path: root }

  let devCalls = 0
  const snaps = []
  const deps = {
    getScan: async () => ({ files: [{ path: path.join(root, 'backend/utils/math.js'), type: 'service', routes: [], models: [] }] }),
    retrieve: async () => [],
    snapshot: async (a) => { snaps.push(a.label) },
    officeMode: () => false,
    ai: async ({ messages }) => {
      const sys = messages[0].content, usr = messages[1].content
      if (sys.includes('Business Analyst')) return '## Understanding\nadd is broken\n## Questions\nNone\n## Acceptance criteria\n- add(2,3)=5'
      if (sys.includes('Principal Software Architect')) return '## Approach\nfix operator\n## FILES TO TOUCH\n- backend/utils/math.js (edit): wrong operator\n## Risks\nlow'
      if (sys.includes('Code Reviewer')) return '## Verdict\nAPPROVE\n## Issues\nNone'
      if (sys.includes('Tech Lead')) return '## What was done\nfixed add'
      if (sys.includes('Senior Full-Stack Developer')) {
        devCalls++
        const edit = (s, r) => `=== EDIT: backend/utils/math.js ===\n<<<<<<< SEARCH\n${s}\n=======\n${r}\n>>>>>>> REPLACE\n=== END ===`
        if (usr.includes('FAILURES:')) return edit('exports.add = (a, b) => a * b', 'exports.add = (a, b) => a + b')          // auto-fix
        if (usr.includes('PREVIOUS ANSWER HAD PROBLEMS')) return edit('exports.add = (a, b) => a - b', 'exports.add = (a, b) => a * b') // wrong but valid
        return edit('this text does not exist', 'x')                                                                           // bad SEARCH
      }
      throw new Error('unexpected prompt')
    },
  }

  const task = makeTask(root)
  await pipeline.start(task, project, deps)
  expect(task.status).toBe('awaiting_approval'); expect(task.stage).toBe('analyst')

  await pipeline.act(task, project, 'revise', 'Also handle strings', deps)       // revision keeps the gate
  expect(task.stage).toBe('analyst'); expect(task.feedback.analyst).toHaveLength(1)

  await pipeline.act(task, project, 'approve', '', deps)
  expect(task.stage).toBe('architect'); expect(task.filesPlan).toEqual(['backend/utils/math.js'])

  await pipeline.act(task, project, 'approve', '', deps)                          // developer + reviewer run
  expect(task.stage).toBe('reviewer'); expect(task.status).toBe('awaiting_approval')
  expect(fs.readFileSync(path.join(root, 'backend/utils/math.js'), 'utf-8')).toContain('a - b') // NOTHING written before approval
  expect(task.changes[0].patch).toContain('+exports.add = (a, b) => a * b')

  await pipeline.act(task, project, 'approve', '', deps)                          // apply → test fails → auto-fix → pass → lead
  expect(task.status).toBe('done')
  expect(task.testsPassed).toBe(true)
  expect(task.testRuns.map(r => r.passed)).toEqual([false, true])
  expect(fs.readFileSync(path.join(root, 'backend/utils/math.js'), 'utf-8')).toContain('a + b')
  expect(task.summary).toContain('fixed add')
  expect(snaps.length).toBeGreaterThanOrEqual(2)

  await pipeline.act(task, project, 'rollback', '', deps)
  expect(fs.readFileSync(path.join(root, 'backend/utils/math.js'), 'utf-8')).toContain('a - b')
}, 60000)

test('developer that never follows the format fails cleanly and can be retried', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proj-'))
  fs.writeFileSync(path.join(root, 'a.js'), 'x')
  const task = makeTask(root); task.stage = 'developer'; task.stages = { architect: { output: '## FILES TO TOUCH\n- a.js (edit): x' } }
  const deps = { getScan: async () => ({ files: [] }), retrieve: async () => [], snapshot: async () => {}, officeMode: () => false, ai: async () => 'sorry, here is some prose' }
  await pipeline.advance(task, { _id: 'p', path: root }, deps)
  expect(task.status).toBe('failed'); expect(task.error).toMatch(/could not produce a valid change/)
})
