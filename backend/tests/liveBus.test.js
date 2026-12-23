const live = require('../services/liveBus')
const pipeline = require('../services/taskPipeline')
const fs = require('fs'), os = require('os'), path = require('path')

test('steps and streamed text are returned incrementally (since / stream offset), reset on a new stream', () => {
  const id = 'live-1'
  live.begin(id, 'developer', 'Developer')
  live.step(id, 'Reading 3 files'); live.startStream(id, 'Developer'); live.append(id, '=== EDIT: a.js ===\n')
  let a = live.snapshot(id, {})
  expect(a.active).toBe(true); expect(a.steps.map(s => s.msg)).toEqual(['Reading 3 files']); expect(a.stream.text).toMatch(/EDIT: a\.js/)
  live.append(id, '<<<<<<< SEARCH\n'); live.step(id, 'second')
  const b = live.snapshot(id, { since: a.lastSeq, sn: a.stream.n, off: a.stream.len })
  expect(b.steps.map(s => s.msg)).toEqual(['second']); expect(b.stream.text).toBe('<<<<<<< SEARCH\n'); expect(b.stream.reset).toBe(false)
  live.startStream(id, 'Reviewer')
  const c = live.snapshot(id, { since: b.lastSeq, sn: b.stream.n, off: b.stream.len })
  expect(c.stream.reset).toBe(true); expect(c.stream.label).toBe('Reviewer')
  live.finish(id); expect(live.snapshot(id).active).toBe(false)
  expect(live.snapshot('never-seen')).toMatchObject({ active: false, steps: [] })
})
test('very long output keeps only the tail but offsets stay consistent', () => {
  const id = 'live-2'; live.begin(id, 'developer'); live.startStream(id, 'D')
  for (let i = 0; i < 100; i++) live.append(id, 'x'.repeat(1000))
  const s = live.snapshot(id, {}); expect(s.stream.len).toBe(100000); expect(s.stream.text.length).toBeLessThanOrEqual(80000)
  live.append(id, 'END'); const t = live.snapshot(id, { sn: s.stream.n, off: s.stream.len }); expect(t.stream.text).toBe('END')
})
test('a real pipeline run leaves steps and streams the AI output (onToken is passed to the AI)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'livep-'))
  fs.writeFileSync(path.join(root, 'a.js'), 'exports.x = 1\n')
  const task = { _id: 'live-3', project: 'p', title: 'T', description: 'Describe what this does in detail please.', status: 'running', stage: 'analyst', stages: {}, feedback: {}, filesPlan: [], changes: [], applied: false, testRuns: [], log: [], save: async () => {}, markModified: () => {} }
  let sawOnToken = false
  const deps = { getScan: async () => ({ files: [{ path: path.join(root, 'a.js'), type: 'service', routes: [], models: [] }] }), retrieve: async () => [], officeMode: () => false,
    ai: async (o) => { sawOnToken = typeof o.onToken === 'function'; for (const c of '## Understanding\nok\n') o.onToken(c); return '## Understanding\nok\n## Questions\nNone\n## Acceptance criteria\n- ok' } }
  await pipeline.start(task, { _id: 'p', path: root }, deps)
  const s = live.snapshot('live-3', {})
  expect(sawOnToken).toBe(true)
  expect(s.active).toBe(false)
  expect(s.steps.map(x => x.msg).join('\n')).toMatch(/Analyst started[\s\S]*Reading the project[\s\S]*Asking the AI — Analyst[\s\S]*answer received/)
  expect(s.stream.text).toMatch(/## Understanding/)
  fs.rmSync(root, { recursive: true, force: true })
})
