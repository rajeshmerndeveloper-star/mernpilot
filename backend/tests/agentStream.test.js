// SSE endpoint + orchestrator progress events with scripted agents (no AI calls)
const http = require('http')
jest.mock('../models/Project', () => ({ findOne: async () => ({ _id: 'p1', name: 'Demo', path: require('os').tmpdir() }) }))
jest.mock('../models/ScanResult', () => ({ findOne: () => ({ sort: async () => ({ toObject: () => ({ files: [] }) }) }) }))
jest.mock('../services/agentOrchestrator', () => ({
  metrics: { summary: () => ({}) }, recordFeedback: () => {},
  run: async ({ onProgress = () => {} }) => {
    onProgress({ type: 'plan', intent: 'edit', agents: ['dev'] })
    onProgress({ type: 'agent_start', agent: 'dev' })
    onProgress({ type: 'agent_done', agent: 'dev', ms: 5, ok: true })
    return { task: { intent: 'edit' }, response: 'ok', fixes: [{ filePath: '.env', content: 'x' }, { filePath: 'src/z.js', content: 'z\n' }], agentResults: {} }
  },
}))
const express = require('express')
const { agentStream, agentRun } = require('../controllers/agentController')

test('stream emits progress then a result whose changes are previewed and filtered', async () => {
  const app = express(); app.use(express.json())
  app.use((req, _r, n) => { req.user = { _id: 'u1' }; n() })
  app.post('/s', agentStream); app.post('/r', agentRun)
  const server = app.listen(0); const port = server.address().port
  const post = (p) => new Promise((resolve) => {
    const body = JSON.stringify({ projectId: 'p1', message: 'fix it' })
    const rq = http.request({ port, path: p, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (r) => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => resolve({ type: r.headers['content-type'], body: d }))
    }); rq.end(body)
  })
  const s = await post('/s')
  expect(s.type).toMatch(/text\/event-stream/)
  const events = [...s.body.matchAll(/event: (\w+)\ndata: (.*)\n/g)].map(m => [m[1], JSON.parse(m[2])])
  expect(events.map(e => e[0])).toEqual(['progress', 'progress', 'progress', 'result'])
  const result = events[3][1]
  expect(result.changes.map(c => c.path)).toEqual(['src/z.js'])
  expect(result.rejected[0].path).toBe('.env')
  expect(result.fixes).toBeUndefined()

  const r = await post("/r")   // plain endpoint also never writes and returns diffs
  expect(JSON.parse(r.body).data.changes).toHaveLength(1)
  server.close()
})
