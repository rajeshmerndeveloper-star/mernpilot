// Project memory reaches every Task Mode role, and a finished task is recorded.
const fs = require('fs'), os = require('os'), path = require('path')
const pipeline = require('../services/taskPipeline')
const memory = require('../services/projectMemory')

test('memory is in the Analyst/Architect/Developer/Reviewer prompts; a unreadable memory never breaks the task; done task is remembered', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'projm-'))
  fs.mkdirSync(path.join(root, 'backend/utils'), { recursive: true }); fs.mkdirSync(path.join(root, 'backend/node_modules'))
  fs.writeFileSync(path.join(root, 'backend/package.json'), JSON.stringify({ scripts: { test: 'node test.js' } }))
  fs.writeFileSync(path.join(root, 'backend/utils/math.js'), 'exports.add = (a, b) => a - b\n')
  fs.writeFileSync(path.join(root, 'backend/test.js'), "const {add}=require('./utils/math'); if(add(2,3)!==5){process.exit(1)}\n")
  memory.add(root, { kind: 'rule', text: 'Math helpers must stay pure functions' })
  const project = { _id: 'p1', path: root }
  const seen = {}
  const deps = {
    getScan: async () => ({ files: [{ path: path.join(root, 'backend/utils/math.js'), type: 'service', routes: [], models: [] }] }),
    retrieve: async () => [], snapshot: async () => {}, officeMode: () => false,
    memory: (p, q) => memory.block(p.path, q),
    remember: (p, t) => memory.recordTask(p.path, t),
    ai: async ({ messages }) => {
      const sys = messages[0].content, usr = messages[1].content
      const role = ['Business Analyst', 'Principal Software Architect', 'Senior Full-Stack Developer', 'Code Reviewer', 'Tech Lead'].find(r => sys.includes(r))
      seen[role] = usr
      if (role === 'Business Analyst') return '## Understanding\nx\n## Questions\nNone\n## Acceptance criteria\n- ok'
      if (role === 'Principal Software Architect') return '## Approach\nfix\n## FILES TO TOUCH\n- backend/utils/math.js (edit): op\n## Risks\nlow'
      if (role === 'Code Reviewer') return '## Verdict\nAPPROVE\n## Issues\nNone'
      if (role === 'Tech Lead') return '## What was done\nfixed'
      return '=== EDIT: backend/utils/math.js ===\n<<<<<<< SEARCH\nexports.add = (a, b) => a - b\n=======\nexports.add = (a, b) => a + b\n>>>>>>> REPLACE\n=== END ==='
    },
  }
  const task = { _id: 't', project: 'p1', title: 'Fix add', description: 'Fix the add function so it adds numbers.', status: 'running', stage: 'analyst', stages: {}, feedback: {}, filesPlan: [], changes: [], applied: false, rolledBack: false, testRuns: [], testsPassed: null, summary: '', error: '', log: [], writeTests: false, save: async () => {}, markModified: () => {} }
  await pipeline.start(task, project, deps)
  await pipeline.act(task, project, 'approve', '', deps)   // gate 1
  await pipeline.act(task, project, 'approve', '', deps)   // gate 2 -> developer + reviewer
  await pipeline.act(task, project, 'approve', '', deps)   // gate 3 -> apply, tests, lead
  expect(task.status).toBe('done')
  for (const r of ['Business Analyst', 'Principal Software Architect', 'Senior Full-Stack Developer', 'Code Reviewer'])
    expect(seen[r]).toMatch(/PROJECT MEMORY[\s\S]*Math helpers must stay pure functions/)
  const done = memory.list(root).find(e => e.kind === 'done')
  expect(done.text).toMatch(/Fix add — changed backend\/utils\/math\.js; checks passed/)

  // a broken memory source must not fail a task
  const t2 = { ...task, stage: 'analyst', status: 'running', stages: {}, log: [], applied: false, changes: [], testRuns: [] }
  await pipeline.start(t2, project, { ...deps, memory: () => { throw new Error('disk gone') } })
  expect(t2.status).toBe('awaiting_approval')
  fs.rmSync(root, { recursive: true, force: true })
}, 60000)

test('AI chat gets the team memory in its system prompt', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chatm-'))
  memory.add(root, { kind: 'decision', text: 'Payments go through Razorpay only' })
  const { messages } = require('../services/gemini').buildChatMessages({ message: 'how do payments work', history: [], projectContext: { projectName: 'shop', projectPath: root }, scanResult: null, currentFile: null })
  expect(messages[0].content).toMatch(/PROJECT MEMORY[\s\S]*Razorpay/)
  fs.rmSync(root, { recursive: true, force: true })
})
