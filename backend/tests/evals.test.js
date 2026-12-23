// The offline eval is part of the normal test run: if a change makes the AI context worse, this fails.
const { runOffline, compare } = require('../evals/run')
const baseline = require('../evals/baseline.json')

test('offline eval does not fall below the saved baseline (and the floor is high)', async () => {
  const { scores, details } = await runOffline()
  expect(compare(scores, baseline)).toEqual([])
  expect(scores.retrievalRecall).toBeGreaterThanOrEqual(90)
  expect(scores.pinnedFirst).toBe(100)
  expect(scores.conventions).toBeGreaterThanOrEqual(90)
  expect(details.filter(d => !d.pass).map(d => d.id)).toEqual([])
}, 60000)
