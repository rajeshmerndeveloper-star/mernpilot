const fs = require('fs'), os = require('os'), path = require('path')
const { detectTestTargets } = require('../services/taskPipeline')
const w = (root, rel, txt) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt) }

test('verify picks tests for backend changes and a temp-dir vite build for frontend changes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-'))
  w(root, 'backend/package.json', JSON.stringify({ scripts: { test: 'jest' } })); fs.mkdirSync(path.join(root, 'backend/node_modules'))
  w(root, 'frontend/package.json', JSON.stringify({ scripts: { build: 'vite build' } })); fs.mkdirSync(path.join(root, 'frontend/node_modules'))
  const ch = (rel) => ({ rel, abs: path.join(root, rel) })
  const { targets } = detectTestTargets(root, [ch('backend/a.js'), ch('frontend/src/App.jsx')])
  expect(targets.map(t => t.cmd.split(' -- ')[0])).toEqual(['npm test', 'npm run build'])
  const build = targets.find(t => /build/.test(t.cmd))
  expect(build.cmd).toMatch(/--outDir ".*mp-build-/)
  expect(build.timeout).toBeGreaterThan(120000)
  expect(build.dir).toBe(path.join(root, 'frontend'))
})

test('no node_modules → skipped with a note; css-only backend change → no build', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-'))
  w(root, 'frontend/package.json', JSON.stringify({ scripts: { build: 'vite build' } }))
  const r = detectTestTargets(root, [{ rel: 'frontend/src/a.css', abs: path.join(root, 'frontend/src/a.css') }])
  expect(r.targets).toEqual([]); expect(r.notes.join()).toMatch(/node_modules missing/)
  fs.mkdirSync(path.join(root, 'frontend/node_modules'))
  w(root, 'backend/package.json', JSON.stringify({ scripts: { build: 'vite build' } })); fs.mkdirSync(path.join(root, 'backend/node_modules'))
  expect(detectTestTargets(root, [{ rel: 'backend/x.js', abs: path.join(root, 'backend/x.js') }]).targets).toEqual([])
})
