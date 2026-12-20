// "Fix across related files": plan comes from the project brain, answer is small EDIT blocks, nothing is written
const fs = require('fs'), path = require('path')
const scanner = require('../services/scanner'), learn = require('../services/learn'), multiFix = require('../services/multiFix')
const { build } = require('../evals/fixture')
let root, idx
beforeAll(async () => { root = build(); const r = await scanner.scanProjectAsync(root); idx = learn.indexScan({ files: r.files }, root) })
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))
const ai = (...answers) => { const calls = []; return { calls, ai: async (o) => { calls.push(o); return answers[Math.min(calls.length - 1, answers.length - 1)] } } }

test('plan: chat files first, then the open file, then brain picks; tells why', () => {
  const p = multiFix.plan({ idx, instruction: 'products list needs pagination', files: ['backend/routes/productRoutes.js'], focus: 'frontend/src/pages/Products.jsx' })
  expect(p[0].rel).toBe('backend/routes/productRoutes.js'); expect(p[0].why).toMatch(/chat/)
  expect(p[1].rel).toBe('frontend/src/pages/Products.jsx'); expect(p[1].why).toMatch(/open/)
  expect(p.map(x => x.rel)).toContain('backend/controllers/productController.js')
  expect(p.length).toBeLessThanOrEqual(6)
})
test('works with no scan history at all (only the index) and with no hints', () => {
  const p = multiFix.plan({ idx, instruction: 'login fails with right password' })
  expect(p.map(x => x.rel)).toContain('backend/controllers/authController.js')
})
test('propose: EDIT blocks on two files -> diffs + per-file reason; originals untouched on disk', async () => {
  const before = fs.readFileSync(path.join(root, 'backend/controllers/productController.js'), 'utf-8')
  const d = ai(`SUMMARY: Add page/limit to the list endpoint and send them from the page.
WHY: read page and limit from the query
=== EDIT: backend/controllers/productController.js ===
<<<<<<< SEARCH
  try { return ok(res, 200, 'ok', await Product.find()) } catch (e) { return err(res, 500, e.message) }
=======
  try {
    const page = Math.max(1, +req.query.page || 1), limit = Math.min(100, +req.query.limit || 10)
    return ok(res, 200, 'ok', await Product.find().skip((page - 1) * limit).limit(limit))
  } catch (e) { return err(res, 500, e.message) }
>>>>>>> REPLACE
=== END ===
WHY: ask for page 1
=== EDIT: frontend/src/pages/Products.jsx ===
<<<<<<< SEARCH
api.get('/products')
=======
api.get('/products', { params: { page: 1, limit: 10 } })
>>>>>>> REPLACE
=== END ===`)
  const r = await multiFix.propose({ idx, instruction: 'add pagination to products', files: [], focus: null, deps: d })
  expect(r.summary).toMatch(/page\/limit/)
  expect(r.changes.map(c => c.rel).sort()).toEqual(['backend/controllers/productController.js', 'frontend/src/pages/Products.jsx'])
  expect(r.changes.find(c => c.rel.endsWith('Products.jsx')).explanation).toBe('ask for page 1')
  expect(r.changes[0].diff.some(x => x.added)).toBe(true)
  expect(r.looked.length).toBeGreaterThan(1)
  expect(fs.readFileSync(path.join(root, 'backend/controllers/productController.js'), 'utf-8')).toBe(before)
  expect(d.calls[0].messages[1].content).toMatch(/PROJECT CONVENTIONS/)
})
test('a whole-file rewrite of an existing file is refused, the retry is told why, and the 2nd answer is used', async () => {
  const d = ai(`=== FILE: backend/controllers/productController.js ===\nconst x = 1\n=== END ===`,
`SUMMARY: ok
=== EDIT: backend/controllers/productController.js ===
<<<<<<< SEARCH
const createProduct = async (req, res) => {
=======
// create a product
const createProduct = async (req, res) => {
>>>>>>> REPLACE
=== END ===`)
  const r = await multiFix.propose({ idx, instruction: 'comment createProduct', files: [], deps: d })
  expect(d.calls).toHaveLength(2)
  expect(d.calls[1].messages[1].content).toMatch(/PREVIOUS ANSWER HAD PROBLEMS/)
  expect(r.changes).toHaveLength(1)
})
test('nothing usable after the retry -> a clear error, not a broken file', async () => {
  await expect(multiFix.propose({ idx, instruction: 'fix products list', files: [], deps: ai('sorry I cannot') })).rejects.toThrow(/could not produce a safe change/)
})
test('an instruction with no recognisable words gives a helpful message', async () => {
  await expect(multiFix.propose({ idx, instruction: 'do it', files: [], deps: ai('') })).rejects.toThrow(/@mention/)
})

test('fixFinding mode (only:true): just the given file is shown, other files / new files in the answer are dropped', async () => {
  const d = ai(`SUMMARY: guard it
=== EDIT: backend/controllers/productController.js ===
<<<<<<< SEARCH
  try { return ok(res, 200, 'ok', await Product.find()) } catch (e) { return err(res, 500, e.message) }
=======
  try { return ok(res, 200, 'ok', await Product.find().limit(100)) } catch (e) { return err(res, 500, e.message) }
>>>>>>> REPLACE
=== END ===
=== FILE: backend/extra.js ===
module.exports = 1
=== END ===`)
  const r = await multiFix.propose({ idx, instruction: 'Fix unbounded query', files: [path.join(root, 'backend/controllers/productController.js')], focus: path.join(root, 'backend/controllers/productController.js'), only: true, deps: d })
  expect(r.changes.map(c => c.rel)).toEqual(['backend/controllers/productController.js'])
  expect(d.calls[0].messages[1].content).not.toMatch(/--- frontend\//)
})
