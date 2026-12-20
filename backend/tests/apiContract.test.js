// Contract test: every API URL the frontend calls must exist as an Express route.
// This is the class of bug behind "Route not found: /api/ai/explain-snippet" and the broken Data Flow viewer.
const fs = require('fs'), path = require('path')

const BACKEND = path.join(__dirname, '..')
const FRONT = path.join(BACKEND, '..', 'frontend', 'src')

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)])

// app.use('/api/x', require('./routes/xRoutes'))  → { '/api/x': 'routes/xRoutes.js' }
const mounts = () => {
  const src = fs.readFileSync(path.join(BACKEND, 'app.js'), 'utf-8')
  return [...src.matchAll(/app\.use\(\s*'(\/api[^']*)'\s*,\s*require\('(\.\/routes\/[^']+)'\)/g)].map(m => ({ prefix: m[1], file: path.join(BACKEND, m[2] + '.js') }))
}
const serverRoutes = () => {
  const out = []
  for (const { prefix, file } of mounts()) {
    const src = fs.readFileSync(file, 'utf-8')
    for (const m of src.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']*)'/g)) out.push({ method: m[1].toUpperCase(), path: (prefix + (m[2] === '/' ? '' : m[2])).replace(/\/+/g, '/') })
  }
  return out
}

const normalize = (u) => '/' + u.split('?')[0].replace(/\$\{[^}]*\}/g, ':p').split('/').filter(Boolean).join('/')
const matches = (route, url) => {
  const a = route.split('/').filter(Boolean), b = url.split('/').filter(Boolean)
  return a.length === b.length && a.every((s, i) => s.startsWith(':') || b[i].startsWith(':') || s === b[i])
}

const clientCalls = () => {
  const calls = []
  for (const f of walk(FRONT).filter(f => /\.(jsx?|mjs)$/.test(f) && !/\.test\./.test(f))) {
    const src = fs.readFileSync(f, 'utf-8')
    for (const m of src.matchAll(/\bapi\.(get|post|put|patch|delete)\(\s*([`'"])(\/[^`'"]*)\2/g)) calls.push({ method: m[1].toUpperCase(), url: '/api' + normalize(m[3]), file: path.relative(FRONT, f) })
    for (const m of src.matchAll(/fetch\(\s*([`'"])(\/api\/[^`'"]*)\1\s*,\s*\{[^}]*method:\s*'(\w+)'/g)) calls.push({ method: m[3].toUpperCase(), url: normalize(m[2]), file: path.relative(FRONT, f) })
  }
  return calls
}

const hasFront = fs.existsSync(FRONT)
;(hasFront ? test : test.skip)('every frontend API call has a matching backend route', () => {
  const routes = serverRoutes()
  expect(routes.length).toBeGreaterThan(40)
  const calls = clientCalls()
  expect(calls.length).toBeGreaterThan(40)
  const missing = calls.filter(c => !routes.some(r => r.method === c.method && matches(r.path, c.url)))
  expect(missing.map(m => `${m.method} ${m.url}  (${m.file})`)).toEqual([])
})
