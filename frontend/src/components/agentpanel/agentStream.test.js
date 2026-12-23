import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSSE } from './agentStream.js'

test('parseSSE: complete frames, comments, split chunks, CRLF, malformed JSON', () => {
  const a = parseSSE('event: progress\ndata: {"type":"plan"}\n\n: ping\n\nevent: result\ndata: {"x":1}\n\nevent: progr')
  assert.deepEqual(a.events, [{ event: 'progress', data: { type: 'plan' } }, { event: 'result', data: { x: 1 } }])
  assert.equal(a.rest, 'event: progr')
  const b = parseSSE(a.rest + 'ess\ndata: {"type":"agent_start"}\n\n')
  assert.deepEqual(b.events, [{ event: 'progress', data: { type: 'agent_start' } }])
  assert.deepEqual(parseSSE('event: error\r\ndata: {"message":"boom"}\r\n\r\n').events, [{ event: 'error', data: { message: 'boom' } }])
  assert.deepEqual(parseSSE('event: result\ndata: {not json}\n\n').events, [])
})

test('parseSSE: multi-line data is joined', () => {
  assert.deepEqual(parseSSE('event: result\ndata: {"a":\ndata: 1}\n\n').events, [{ event: 'result', data: { a: 1 } }])
})
