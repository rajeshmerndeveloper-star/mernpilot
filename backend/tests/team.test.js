const fs = require('fs'), os = require('os'), path = require('path')
const team = require('../services/team')
const pipeline = require('../services/taskPipeline')

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'team-'))

describe('team playbook & reports', () => {
  test('playbook round-trip + prompt block', () => {
    const r = tmp()
    expect(team.readPlaybook(r)).toBe('')
    expect(team.playbookBlock('')).toBe('')
    team.writePlaybook(r, '# Team playbook\n- use 409 for conflicts')
    expect(fs.existsSync(path.join(r, '.mernpilot/playbook.md'))).toBe(true)
    expect(team.playbookBlock(team.readPlaybook(r))).toMatch(/TEAM PLAYBOOK[\s\S]*409/)
  })

  test('reports: save (no overwrite), list, lead review appended, path traversal blocked', () => {
    const r = tmp()
    const a = team.saveReport(r, '2026-10-06-fix-add.md', '# Fix add\nbody')
    const b = team.saveReport(r, '2026-10-06-fix-add.md', '# Fix add again\nbody')
    expect(a.name).toBe('2026-10-06-fix-add.md'); expect(b.name).toBe('2026-10-06-fix-add-2.md')
    expect(team.listReports(r).map(x => x.verdict)).toEqual([null, null])
    team.appendReview(r, a.name, { verdict: 'Changes requested', comment: 'Add a test', reviewer: 'Priya #1' })
    const rep = team.listReports(r).find(x => x.name === a.name)
    expect(rep.verdict).toBe('Changes requested'); expect(rep.title).toBe('Fix add')
    expect(team.readReport(r, a.name)).toMatch(/Add a test/)
    expect(() => team.readReport(r, '../../etc/passwd')).toThrow(/Invalid report name/)
    expect(() => team.saveReport(r, 'x.sh', 'x')).toThrow(/Invalid/)
    expect(() => team.appendReview(r, a.name, { verdict: 'LGTM' })).toThrow(/Verdict/)
  })

  test('buildReport contains diff, review, verification, check result', () => {
    const task = { title: 'Fix add', description: 'Fix add()', createdAt: '2026-10-06T10:00:00Z', status: 'done', applied: true, junior: true, officeMode: true, testsPassed: true,
      check: { passed: true, score: 3, attempts: 2, questions: [1, 2, 3] },
      changes: [{ rel: 'a/b.js', isNew: false, patch: 'Index: x\n===\n--- a\n+++ b\n@@ -1 +1 @@\n-a - b\n+a + b\n' }],
      stages: { reviewer: { output: '## Verdict\nAPPROVE' } }, testRuns: [{ checks: [{ name: 'npm test', passed: true }] }], summary: '## What was done\nfixed' }
    const { markdown, filename } = team.buildReport(task, { name: 'Shop' })
    expect(filename).toBe('2026-10-06-fix-add.md')
    expect(markdown).toMatch(/```diff\n@@ -1 \+1 @@\n-a - b\n\+a \+ b/)
    expect(markdown).toMatch(/Comprehension check:\*\* PASSED — 3\/3, 2 attempt/)
    expect(markdown).toMatch(/Junior mode · Office Mode/); expect(markdown).toMatch(/\[pass\] npm test/)
  })
})

// ── Junior mode inside the real pipeline ──
const mkTask = () => ({ _id: 't', project: 'p', title: 'Fix add', description: 'Fix the add function so it adds correctly.', status: 'running', stage: 'analyst', stages: {}, feedback: {},
  filesPlan: [], changes: [], applied: false, rolledBack: false, testRuns: [], testsPassed: null, summary: '', error: '', log: [], writeTests: false, junior: true, check: null, save: async () => {}, markModified: () => {} })

test('Junior mode: playbook reaches prompts; diff cannot be approved until the check is passed; writes nothing before', async () => {
  const root = tmp()
  fs.mkdirSync(path.join(root, 'backend/utils'), { recursive: true })
  fs.writeFileSync(path.join(root, 'backend/utils/math.js'), 'exports.add = (a, b) => a - b\n')
  const project = { _id: 'p', path: root, name: 'Shop' }
  const seen = { dev: '', rev: '', arch: '' }
  const quiz = '### Q1\nWhat was wrong?\nA) wrong operator\nB) missing import\nC) typo in name\nD) async bug\nANSWER: A\nWHY: minus instead of plus\n### Q2\nWhich file changed?\nA) app.js\nB) math.js\nC) db.js\nD) none\nANSWER: B\nWHY: utils/math.js\n### Q3\nWhat does add(2,3) return now?\nA) -1\nB) 6\nC) 5\nD) 23\nANSWER: C\nWHY: 2+3\n'
  const deps = {
    getScan: async () => ({ files: [{ path: path.join(root, 'backend/utils/math.js'), type: 'service' }] }), retrieve: async () => [], snapshot: async () => {}, officeMode: () => false,
    playbook: async () => '\nTEAM PLAYBOOK (rules):\n- always use a + b style spacing\n',
    ai: async ({ messages }) => {
      const sys = messages[0].content, usr = messages[1].content
      if (sys.includes('Business Analyst')) return '## Understanding\nx\n## Questions\nNone\n## Acceptance criteria\n- ok'
      if (sys.includes('Principal Software Architect')) { seen.arch = usr; return '## Approach\nx\n## FILES TO TOUCH\n- backend/utils/math.js (edit): fix' }
      if (sys.includes('Senior Full-Stack Developer')) { seen.dev = usr; return '=== EDIT: backend/utils/math.js ===\n<<<<<<< SEARCH\na - b\n=======\na + b\n>>>>>>> REPLACE\n=== END ===' }
      if (sys.includes('Code Reviewer')) { seen.rev = usr; return '## Verdict\nAPPROVE\n## Change walkthrough (for a junior developer)\nmath.js: operator fixed' }
      if (sys.includes('comprehension check')) return quiz
      if (sys.includes('Tech Lead')) return '## What was done\nok'
      throw new Error('unexpected ' + sys.slice(0, 40))
    },
  }
  const task = mkTask()
  await pipeline.start(task, project, deps); await pipeline.act(task, project, 'approve', '', deps); await pipeline.act(task, project, 'approve', '', deps)
  expect(task.stage).toBe('reviewer'); expect(task.status).toBe('awaiting_approval')
  expect(seen.arch + seen.dev + seen.rev).toContain('always use a + b style spacing')   // playbook in architect, developer AND reviewer
  expect(seen.rev).toContain('Change walkthrough (for a junior developer)')
  expect(task.check.questions).toHaveLength(3)
  expect(fs.readFileSync(path.join(root, 'backend/utils/math.js'), 'utf-8')).toContain('a - b')

  await expect(pipeline.act(task, project, 'approve', '', deps)).rejects.toThrow(/comprehension check/)       // blocked
  const q = task.check.questions
  const wrong = q.map(x => x.options.find(o => o.id !== x.answer).id)
  await pipeline.act(task, project, 'check', wrong, deps)
  expect(task.check.passed).toBe(false); expect(task.check.attempts).toBe(1)
  await expect(pipeline.act(task, project, 'approve', '', deps)).rejects.toThrow(/comprehension check/)       // still blocked
  await pipeline.act(task, project, 'check', q.map(x => x.answer), deps)
  expect(task.check.passed).toBe(true); expect(task.check.score).toBe(3); expect(task.check.attempts).toBe(2)

  await pipeline.act(task, project, 'approve', '', deps)                                                       // now allowed → applies
  expect(task.status).toBe('done')
  expect(fs.readFileSync(path.join(root, 'backend/utils/math.js'), 'utf-8')).toContain('a + b')
})

test('non-junior task is never blocked by a check', async () => {
  const t = mkTask(); t.junior = false; t.status = 'awaiting_approval'; t.stage = 'reviewer'; t.check = { passed: false, questions: [] }
  // approve path must not throw the junior error (it proceeds into advance, which fails later for lack of deps — we only assert the gate)
  await expect(pipeline.act(t, { _id: 'p', path: tmp() }, 'approve', '', { officeMode: () => false, getScan: async () => ({ files: [] }), retrieve: async () => [], snapshot: async () => {}, ai: async () => '' })).resolves.not.toThrow()
})
