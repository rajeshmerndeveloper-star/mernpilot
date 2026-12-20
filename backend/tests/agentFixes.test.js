// preview → apply → rollback with a fake FileVersion store (no Mongo) on a real temp project
const fs = require('fs'), os = require('os'), path = require('path')

const store = []
jest.mock('../models/FileVersion', () => {
  const q = (arr) => { const o = { sort: () => o, skip: () => o, limit: () => o, select: () => o, then: (r, j) => Promise.resolve(arr).then(r, j) }; return o }
  return {
    create: async (d) => { const doc = { ...d, _id: String(store.length + 1), createdAt: new Date() }; store.push(doc); return doc },
    find: () => q([]), deleteMany: async () => {},
    findOne: async ({ _id, filePath }) => store.find(v => v._id === _id && v.filePath === filePath) || null,
  }
})
const { preview, apply, rollback } = require('../services/agentFixes')

const mk = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'af-'))
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.writeFileSync(path.join(root, 'src/a.js'), 'const a = 1\nconst b = 2\n')
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=1')
  return root
}

test('preview: diffs, counts, new file, blocks .env / traversal / node_modules, nothing written', () => {
  const root = mk()
  const { changes, rejected } = preview([
    { filePath: 'src/a.js', content: 'const a = 1\nconst b = 3\nconst c = 4\n' },
    { filePath: 'src/new.js', content: 'x\n' },
    { filePath: '.env', content: 'SECRET=hacked' },
    { filePath: '../outside.js', content: 'x' },
    { filePath: 'node_modules/x/i.js', content: 'x' },
    { filePath: 'src/a.js', content: 'dup' },
  ], root)
  expect(changes.map(c => c.path)).toEqual(['src/a.js', 'src/new.js'])
  expect(changes[0]).toMatchObject({ isNew: false, added: 2, removed: 1 })
  expect(changes[0].patch).toMatch(/^\+const c = 4/m)
  expect(changes[1].isNew).toBe(true)
  expect(rejected).toHaveLength(3)
  expect(fs.readFileSync(path.join(root, 'src/a.js'), 'utf-8')).toBe('const a = 1\nconst b = 2\n')
  expect(fs.readFileSync(path.join(root, '.env'), 'utf-8')).toBe('SECRET=1')
})

test('apply then rollback restores edited files and removes created ones', async () => {
  const root = mk()
  const res = await apply([
    { filePath: 'src/a.js', content: 'changed\n' },
    { filePath: 'src/deep/new.js', content: 'fresh\n' },
    { filePath: '.env', content: 'SECRET=hacked' },
  ], root, 'p1')
  expect(res.applied).toHaveLength(2)
  expect(res.failed).toHaveLength(1)
  expect(fs.readFileSync(path.join(root, 'src/a.js'), 'utf-8')).toBe('changed\n')
  expect(fs.readFileSync(path.join(root, 'src/deep/new.js'), 'utf-8')).toBe('fresh\n')
  expect(fs.readFileSync(path.join(root, '.env'), 'utf-8')).toBe('SECRET=1')
  expect(res.applied[0].versionId).toBeTruthy()

  const rb = await rollback(res.applied, root, 'p1')
  expect(rb.failed).toEqual([])
  expect(fs.readFileSync(path.join(root, 'src/a.js'), 'utf-8')).toBe('const a = 1\nconst b = 2\n')
  expect(fs.existsSync(path.join(root, 'src/deep/new.js'))).toBe(false)
})

test('rollback refuses protected paths', async () => {
  const root = mk()
  const rb = await rollback([{ path: '.env', isNew: true }], root, 'p1')
  expect(rb.failed).toHaveLength(1)
  expect(fs.existsSync(path.join(root, '.env'))).toBe(true)
})
