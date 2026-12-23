import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyLines, writingNow, fmtElapsed } from './liveLines.js'

const stream = `=== EDIT: backend/routes/aiRoutes.js ===
<<<<<<< SEARCH
router.get('/a', a)
=======
router.get('/a', a)
router.post('/b', b)
>>>>>>> REPLACE
=== END ===
=== FILE: backend/new.js ===
const x = 1`

test('SEARCH lines are red, REPLACE and new-file lines green, markers and headers are labelled', () => {
  const { lines } = classifyLines(stream)
  assert.deepEqual(lines.map(l => l.cls), ['head', 'mark', 'del', 'mark', 'add', 'add', 'mark', 'mark', 'head', 'add'])
})
test('writingNow follows the open block and is null once the block is closed', () => {
  assert.equal(writingNow('=== EDIT: a.js ===\n<<<<<<< SEARCH\nfoo'), 'a.js')
  assert.equal(writingNow('=== EDIT: a.js ===\n<<<<<<< SEARCH\nfoo\n=======\nbar\n>>>>>>> REPLACE\n=== END ==='), null)
  assert.equal(writingNow('## Understanding\nplain markdown text'), null)
})
test('half-streamed markers do not crash and plain markdown stays plain', () => {
  assert.equal(classifyLines('<<<<<<< SEA').lines[0].cls, 'plain')
  assert.equal(classifyLines('## Heading\n- a').lines.every(l => l.cls === 'plain'), true)
  assert.equal(classifyLines('').lines.length, 1)
})
test('elapsed time is mm:ss', () => { assert.equal(fmtElapsed(83000), '01:23'); assert.equal(fmtElapsed(-5), '00:00') })
