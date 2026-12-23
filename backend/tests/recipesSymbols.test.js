const fs = require('fs'), path = require('path')
const scanner = require('../services/scanner'), learn = require('../services/learn')
const symbols = require('../services/symbols'), recipes = require('../services/recipes')
const { build } = require('../evals/fixture')
let root, idx
beforeAll(async () => { root = build(); const r = await scanner.scanProjectAsync(root); idx = learn.indexScan({ files: r.files }, root) })
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

describe('@ picker', () => {
  test('finds files, functions, routes and models by what you type; every item inserts a real project path', async () => {
    const r = await symbols.search(idx, 'order')
    const types = r.map(x => x.type)
    expect(types).toEqual(expect.arrayContaining(['file', 'model', 'function', 'route']))
    expect(r.find(x => x.type === 'route').label).toMatch(/\/api\/orders/)
    for (const x of r) expect(fs.existsSync(path.join(root, x.insert))).toBe(true)
    expect(r[0].type).toBe('file')
  })
  test('empty query lists files; no match gives nothing; limit is respected', async () => {
    expect((await symbols.search(idx, '', 5))).toHaveLength(5)
    expect(await symbols.search(idx, 'zzzzqq')).toEqual([])
  })
})

describe('feature recipes', () => {
  test('list offers recipes with the project\'s real models / routes / controllers as options', async () => {
    const l = await recipes.list(idx)
    expect(l.map(r => r.id)).toEqual(expect.arrayContaining(['crud', 'endpoint', 'protect', 'pagination', 'validation', 'tests', 'page']))
    const crud = l.find(r => r.id === 'crud').params[0].options
    expect(crud).toEqual(expect.arrayContaining(['User', 'Order', 'Product']))
    expect(l.find(r => r.id === 'protect').params[0].options).toContain('backend/routes/productRoutes.js')
  })
  test('crud for an existing model reuses it; for a new one asks for a new model; both carry conventions', async () => {
    const a = await recipes.build(idx, 'crud', { resource: 'Product' })
    expect(a.title).toBe('Add full CRUD for Product')
    expect(a.description).toMatch(/already exists in backend\/models\/Product\.js/)
    expect(a.description).toMatch(/\/api\/products/)
    expect(a.description).toMatch(/response helpers like `ok\(res/)
    expect(a.description).toMatch(/frontend\/src\/services\/api\.js/)
    const b = await recipes.build(idx, 'crud', { resource: 'Invoice', fields: 'amount:number, status:string' })
    expect(b.description).toMatch(/Create model Invoice with fields: amount:number, status:string/)
    expect(b.description).toMatch(/no test framework exists yet/)
    expect(b.description).toMatch(/\/api\/invoices/)
  })
  test('required fields are enforced and unknown ids rejected; weird characters are stripped', async () => {
    await expect(recipes.build(idx, 'protect', {})).rejects.toThrow(/Please fill/)
    await expect(recipes.build(idx, 'nope', {})).rejects.toThrow(/Unknown/)
    const t = await recipes.build(idx, 'endpoint', { method: 'POST', path: '/api/x/${evil}`', purpose: 'do <script>' })
    expect(t.title).not.toMatch(/[`${}]/)
    expect(t.description).not.toMatch(/<script>/)
  })
})
