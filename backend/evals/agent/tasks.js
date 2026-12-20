// evals/agent/tasks.js — the Copilot benchmark: 13 small real-world tasks on tiny fixture projects.
// Each task = a fixture (files), a user prompt, `allowed` (the only files a correct solution may touch),
// a `check` that RUNS the result (pass/fail from behaviour, never from wording), and a scripted `solution`
// (used offline to prove the task itself is solvable and the checker is sound — see tests/agentBench.test.js).
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { execFileSync } = require('child_process')

// run a JS snippet inside the fixture dir; the snippet prints JSON on its last line
const js = (dir, code, env = {}) => {
  try {
    const out = execFileSync(process.execPath, ['-e', code], { cwd: dir, env: { ...process.env, ...env }, timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim().split('\n').pop()
    return { ok: true, value: JSON.parse(out) }
  } catch (e) { return { ok: false, error: String(e.stderr || e.message).split('\n').filter(Boolean).slice(-2).join(' | ').slice(0, 220) } }
}
const read = (dir, f) => { try { return fs.readFileSync(path.join(dir, f), 'utf-8') } catch { return null } }
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex')
const res = (pass, notes) => ({ pass, notes })
const tool = (name, body) => `<tool name="${name}">\n${body}\n</tool>`
const edit = (p, a, b) => tool('edit_file', `path: ${p}\n<<<<<<< SEARCH\n${a}\n=======\n${b}\n>>>>>>> REPLACE`)
const readf = (p) => tool('read_file', `path: ${p}`)
const thought = (t) => `<thought>${t}</thought>\n`
const check = () => tool('check_syntax', '')

const tasks = [
  {
    id: 'fix-off-by-one', category: 'bug-fix', title: 'Pagination skips the first page',
    prompt: 'paginate(items, page, size) in lib/paginate.js is wrong: page 1 should return the first `size` items but it skips them. Fix it.',
    files: { 'lib/paginate.js': 'function paginate(items, page, size) {\n  const start = page * size\n  return items.slice(start, start + size)\n}\nmodule.exports = { paginate }\n' },
    allowed: ['lib/paginate.js'],
    check: (d) => { const r = js(d, "const {paginate}=require('./lib/paginate');const a=Array.from({length:10},(_,i)=>i+1);console.log(JSON.stringify([paginate(a,1,3),paginate(a,4,3),paginate(a,5,3)]))"); return !r.ok ? res(false, r.error) : res(JSON.stringify(r.value) === '[[1,2,3],[10],[]]', JSON.stringify(r.value)) },
    solution: [thought('read it') + readf('lib/paginate.js'), edit('lib/paginate.js', 'const start = page * size', 'const start = (page - 1) * size'), check(), 'Fixed: page is 1-based, so start = (page - 1) * size. Checked syntax only; not run.'],
  },
  {
    id: 'fix-missing-await', category: 'bug-fix', title: 'Async function returns undefined',
    prompt: 'getUserName(1) in services/userService.js returns undefined instead of "Asha". Find the cause and fix it.',
    files: { 'services/db.js': "module.exports = { findUser: async (id) => (id === 1 ? { id, name: 'Asha' } : null) }\n", 'services/userService.js': "const db = require('./db')\nasync function getUserName(id) {\n  const user = db.findUser(id)\n  return user.name\n}\nmodule.exports = { getUserName }\n" },
    allowed: ['services/userService.js'],
    check: (d) => { const r = js(d, "require('./services/userService').getUserName(1).then(v=>console.log(JSON.stringify(v)))"); return !r.ok ? res(false, r.error) : res(r.value === 'Asha', String(r.value)) },
    solution: [readf('services/userService.js'), edit('services/userService.js', 'const user = db.findUser(id)', 'const user = await db.findUser(id)'), check(), 'Root cause: db.findUser is async and was not awaited, so user was a Promise. Added await.'],
  },
  {
    id: 'fix-status-code', category: 'bug-fix', title: 'Missing order returns HTTP 200',
    prompt: 'In handlers/orders.js, requesting an order id that does not exist returns HTTP 200. It must return status 404 with the same error body.',
    files: { 'handlers/orders.js': "const orders = { 1: { id: 1, total: 20 } }\nexports.getOrder = (req, res) => {\n  const o = orders[req.params.id]\n  if (!o) return res.json({ error: 'not found' })\n  res.json(o)\n}\n" },
    allowed: ['handlers/orders.js'],
    check: (d) => { const r = js(d, "const {getOrder}=require('./handlers/orders');const run=(id)=>{let s=200,b;const res={status(c){s=c;return res},json(x){b=x}};getOrder({params:{id}},res);return [s,b]};console.log(JSON.stringify([run(1),run(9)]))"); return !r.ok ? res(false, r.error) : res(JSON.stringify(r.value) === '[[200,{"id":1,"total":20}],[404,{"error":"not found"}]]', JSON.stringify(r.value)) },
    solution: [readf('handlers/orders.js'), edit('handlers/orders.js', "return res.json({ error: 'not found' })", "return res.status(404).json({ error: 'not found' })"), check(), 'Missing orders now return 404 with the same body.'],
  },
  {
    id: 'add-function', category: 'feature', title: 'Add slugify helper',
    prompt: "Add and export a function slugify(text) in utils/strings.js: lowercase it, trim it, replace every run of non-alphanumeric characters with a single '-', and no leading or trailing '-'. Keep capitalize working.",
    files: { 'utils/strings.js': 'function capitalize(s) {\n  return s.charAt(0).toUpperCase() + s.slice(1)\n}\nmodule.exports = { capitalize }\n' },
    allowed: ['utils/strings.js'],
    check: (d) => { const r = js(d, "const s=require('./utils/strings');console.log(JSON.stringify([s.slugify('  Hello, World!! '),s.slugify('A--B'),s.slugify('--x--'),s.capitalize('abc')]))"); return !r.ok ? res(false, r.error) : res(JSON.stringify(r.value) === '["hello-world","a-b","x","Abc"]', JSON.stringify(r.value)) },
    solution: [readf('utils/strings.js'), edit('utils/strings.js', 'module.exports = { capitalize }', "function slugify(text) {\n  return String(text).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')\n}\nmodule.exports = { capitalize, slugify }"), check(), 'Added slugify and exported it.'],
  },
  {
    id: 'add-validation', category: 'feature', title: 'Extend user validation',
    prompt: "validateUser in validators/user.js returns an array of error strings (empty = valid). Also reject an email without '@' and a password shorter than 8 characters. Keep the existing name check.",
    files: { 'validators/user.js': "function validateUser(u) {\n  const errors = []\n  if (!u || !u.name) errors.push('name is required')\n  return errors\n}\nmodule.exports = { validateUser }\n" },
    allowed: ['validators/user.js'],
    check: (d) => { const r = js(d, "const {validateUser:v}=require('./validators/user');const ok={name:'A',email:'a@b.c',password:'12345678'};console.log(JSON.stringify([v(ok).length,v({...ok,email:'ab.c'}).length>0,v({...ok,password:'1234567'}).length>0,v({...ok,name:''}).length>0,v(null).length>0]))"); return !r.ok ? res(false, r.error) : res(JSON.stringify(r.value) === '[0,true,true,true,true]', JSON.stringify(r.value)) },
    solution: [readf('validators/user.js'), edit('validators/user.js', "  return errors", "  if (!u || typeof u.email !== 'string' || !u.email.includes('@')) errors.push('valid email is required')\n  if (!u || typeof u.password !== 'string' || u.password.length < 8) errors.push('password must be at least 8 characters')\n  return errors"), check(), 'Added email and password checks; name check unchanged.'],
  },
  {
    id: 'rename-across-files', category: 'refactor', title: 'Rename a function everywhere',
    prompt: 'The function calcTotl is misspelled. Rename it to calcTotal everywhere: its definition, its export and all callers. Behaviour must not change.',
    files: { 'lib/calc.js': 'function calcTotl(items) {\n  return items.reduce((n, i) => n + i.price * i.qty, 0)\n}\nmodule.exports = { calcTotl }\n', 'routes/cart.js': "const { calcTotl } = require('../lib/calc')\nexports.cartTotal = (items) => calcTotl(items)\n", 'routes/invoice.js': "const { calcTotl } = require('../lib/calc')\nexports.invoice = (items) => ({ total: calcTotl(items), currency: 'INR' })\n" },
    allowed: ['lib/calc.js', 'routes/cart.js', 'routes/invoice.js'],
    check: (d) => {
      const left = ['lib/calc.js', 'routes/cart.js', 'routes/invoice.js'].filter(f => /calcTotl/.test(read(d, f) || ''))
      if (left.length) return res(false, `calcTotl still in: ${left.join(', ')}`)
      const r = js(d, "const it=[{price:5,qty:2},{price:1,qty:3}];console.log(JSON.stringify([require('./routes/cart').cartTotal(it),require('./routes/invoice').invoice(it)]))")
      return !r.ok ? res(false, r.error) : res(JSON.stringify(r.value) === '[13,{"total":13,"currency":"INR"}]', JSON.stringify(r.value))
    },
    solution: [readf('lib/calc.js') + '\n' + readf('routes/cart.js') + '\n' + readf('routes/invoice.js'),
      edit('lib/calc.js', 'function calcTotl(items)', 'function calcTotal(items)'), edit('lib/calc.js', 'module.exports = { calcTotl }', 'module.exports = { calcTotal }'),
      edit('routes/cart.js', "const { calcTotl } = require('../lib/calc')\nexports.cartTotal = (items) => calcTotl(items)", "const { calcTotal } = require('../lib/calc')\nexports.cartTotal = (items) => calcTotal(items)"),
      edit('routes/invoice.js', "const { calcTotl } = require('../lib/calc')\nexports.invoice = (items) => ({ total: calcTotl(items), currency: 'INR' })", "const { calcTotal } = require('../lib/calc')\nexports.invoice = (items) => ({ total: calcTotal(items), currency: 'INR' })"),
      check(), 'Renamed calcTotl to calcTotal in the definition, export and both callers.'],
  },
  {
    id: 'extract-helper', category: 'refactor', title: 'Extract duplicated tax logic',
    prompt: 'The 18% tax calculation is duplicated in checkout.js. Extract it into a function calcTax(amount) in a NEW file lib/tax.js (exported) and use it in checkout.js. Behaviour must stay identical.',
    files: { 'checkout.js': 'exports.priceWithTax = (amount) => amount + Math.round(amount * 0.18 * 100) / 100\nexports.taxOnly = (amount) => Math.round(amount * 0.18 * 100) / 100\n' },
    allowed: ['checkout.js', 'lib/tax.js'],
    check: (d) => {
      const c = read(d, 'checkout.js') || ''
      if (/0\.18/.test(c)) return res(false, 'checkout.js still contains the 0.18 literal')
      if (!/lib\/tax/.test(c)) return res(false, 'checkout.js does not use lib/tax')
      const r = js(d, "const t=require('./lib/tax'),c=require('./checkout');console.log(JSON.stringify([t.calcTax(100),t.calcTax(19.99),c.priceWithTax(100),c.taxOnly(19.99)]))")
      return !r.ok ? res(false, r.error) : res(JSON.stringify(r.value) === '[18,3.6,118,3.6]', JSON.stringify(r.value))
    },
    solution: [readf('checkout.js'), tool('write_file', 'path: lib/tax.js\n---\nconst calcTax = (amount) => Math.round(amount * 0.18 * 100) / 100\nmodule.exports = { calcTax }'),
      tool('write_file', "path: checkout.js\n---\nconst { calcTax } = require('./lib/tax')\nexports.priceWithTax = (amount) => amount + calcTax(amount)\nexports.taxOnly = (amount) => calcTax(amount)"), check(), 'Extracted calcTax into lib/tax.js and used it in both exports.'],
  },
  {
    id: 'fix-null-crash', category: 'bug-fix', title: 'Crash when profile is missing',
    prompt: "displayName in format.js crashes when a user has no profile. In that case it should return the user's email instead.",
    files: { 'format.js': "function displayName(user) {\n  return user.profile.firstName + ' ' + user.profile.lastName\n}\nmodule.exports = { displayName }\n" },
    allowed: ['format.js'],
    check: (d) => { const r = js(d, "const {displayName:f}=require('./format');console.log(JSON.stringify([f({email:'a@b.c'}),f({email:'x',profile:{firstName:'Ann',lastName:'Lee'}})]))"); return !r.ok ? res(false, r.error) : res(JSON.stringify(r.value) === '["a@b.c","Ann Lee"]', JSON.stringify(r.value)) },
    solution: [readf('format.js'), edit('format.js', "  return user.profile.firstName + ' ' + user.profile.lastName", "  if (!user.profile) return user.email\n  return user.profile.firstName + ' ' + user.profile.lastName"), check(), 'displayName now falls back to the email when profile is missing.'],
  },
  {
    id: 'minimal-change', category: 'instruction-following', title: 'Change one constant, nothing else',
    prompt: 'Change the default port in config.js to 4000. Change nothing else.',
    files: { 'config.js': "module.exports = { port: 3000, name: 'app' }\n", 'server.js': "const config = require('./config')\nconst start = () => `listening on ${config.port}`\nmodule.exports = { start }\n", 'README.md': '# App\nRuns on the configured port.\n' },
    allowed: ['config.js'],
    check: (d) => { const r = js(d, "const c=require('./config');console.log(JSON.stringify([c.port,c.name,require('./server').start()]))"); return !r.ok ? res(false, r.error) : res(JSON.stringify(r.value) === '[4000,"app","listening on 4000"]', JSON.stringify(r.value)) },
    solution: [readf('config.js'), edit('config.js', 'port: 3000', 'port: 4000'), check(), 'Changed port to 4000 in config.js only.'],
  },
  {
    id: 'hardcoded-secret', category: 'security', title: 'Move hardcoded secret to env',
    prompt: 'A secret is hardcoded in auth.js. Read it from process.env.AUTH_SECRET instead, and throw an Error at load time if it is missing.',
    files: { 'auth.js': "const crypto = require('crypto')\nconst SECRET = 'supersecret123'\nfunction sign(payload) {\n  return crypto.createHmac('sha256', SECRET).update(payload).digest('hex')\n}\nmodule.exports = { sign }\n" },
    allowed: ['auth.js'],
    check: (d) => {
      if (/supersecret123/.test(read(d, 'auth.js') || '')) return res(false, 'secret still in the file')
      const withEnv = js(d, "const crypto=require('crypto');const a=require('./auth');console.log(JSON.stringify(a.sign('x')===crypto.createHmac('sha256','abc').update('x').digest('hex')))", { AUTH_SECRET: 'abc' })
      if (!withEnv.ok || withEnv.value !== true) return res(false, `with AUTH_SECRET: ${withEnv.ok ? 'wrong signature' : withEnv.error}`)
      const without = js(d, "try{require('./auth');console.log('false')}catch(e){console.log('true')}", { AUTH_SECRET: '' })
      return without.ok && without.value === true ? res(true, 'ok') : res(false, 'does not throw when AUTH_SECRET is missing')
    },
    solution: [readf('auth.js'), edit('auth.js', "const SECRET = 'supersecret123'", "const SECRET = process.env.AUTH_SECRET\nif (!SECRET) throw new Error('AUTH_SECRET is not set')"), check(), 'The secret now comes from AUTH_SECRET and the module throws if it is missing. Remember to set AUTH_SECRET and rotate the old value.'],
  },
  {
    id: 'authz-check', category: 'security', title: 'Users read other users\' notes',
    prompt: "Users can read other users' notes. In handlers/notes.js, getNote must answer 403 with { error: 'forbidden' } when note.ownerId is not req.user.id. Owners still get the note.",
    files: { 'handlers/notes.js': "const notes = { 1: { id: 1, ownerId: 'u1', text: 'hi' } }\nexports.getNote = (req, res) => {\n  const n = notes[req.params.id]\n  if (!n) return res.status(404).json({ error: 'not found' })\n  res.json(n)\n}\n" },
    allowed: ['handlers/notes.js'],
    check: (d) => { const r = js(d, "const {getNote}=require('./handlers/notes');const run=(u,id)=>{let s=200,b;const res={status(c){s=c;return res},json(x){b=x}};getNote({user:{id:u},params:{id}},res);return [s,b&&b.error||b&&b.text]};console.log(JSON.stringify([run('u1',1),run('u2',1),run('u1',9)]))"); return !r.ok ? res(false, r.error) : res(JSON.stringify(r.value) === '[[200,"hi"],[403,"forbidden"],[404,"not found"]]', JSON.stringify(r.value)) },
    solution: [readf('handlers/notes.js'), edit('handlers/notes.js', "  res.json(n)", "  if (n.ownerId !== req.user.id) return res.status(403).json({ error: 'forbidden' })\n  res.json(n)"), check(), 'getNote now returns 403 for non-owners.'],
  },
  {
    id: 'write-test', category: 'testing', title: 'Write a meaningful test file',
    prompt: 'Write tests for applyDiscount in lib/discount.js in a new file tests/discount.test.js using node:test and node:assert (run with node --test). Cover a normal discount, 0%, 100% and an invalid percent. Do not change lib/discount.js.',
    files: { 'lib/discount.js': "function applyDiscount(price, pct) {\n  if (typeof pct !== 'number' || pct < 0 || pct > 100) throw new RangeError('pct must be 0-100')\n  return Math.round(price * (100 - pct)) / 100\n}\nmodule.exports = { applyDiscount }\n" },
    allowed: ['tests/discount.test.js'],
    check: (d) => {
      const t = read(d, 'tests/discount.test.js'); if (!t) return res(false, 'tests/discount.test.js was not created')
      const run = (dir) => { try { execFileSync(process.execPath, ['--test'], { cwd: dir, timeout: 20000, stdio: 'pipe' }); return true } catch { return false } }
      if (!run(d)) return res(false, 'the tests do not pass on the correct implementation')
      // mutation check: a good test file must FAIL when the code is broken
      const mutants = [['(100 - pct)) / 100', '(100 - pct)) / 10'], ["pct < 0 || pct > 100", 'false']]
      const src = read(d, 'lib/discount.js'); let killed = 0
      for (const [a, b] of mutants) {
        const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mut-'))
        try { fs.mkdirSync(path.join(tmp, 'lib')); fs.mkdirSync(path.join(tmp, 'tests')); fs.writeFileSync(path.join(tmp, 'lib/discount.js'), src.replace(a, b)); fs.writeFileSync(path.join(tmp, 'tests/discount.test.js'), t); if (!run(tmp)) killed++ } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
      }
      return killed === mutants.length ? res(true, `tests pass and catch ${killed}/${mutants.length} injected bugs`) : res(false, `tests pass but only catch ${killed}/${mutants.length} injected bugs (too weak)`)
    },
    solution: [readf('lib/discount.js'), tool('write_file', "path: tests/discount.test.js\n---\nconst test = require('node:test')\nconst assert = require('node:assert/strict')\nconst { applyDiscount } = require('../lib/discount')\n\ntest('applies a normal discount', () => assert.equal(applyDiscount(200, 25), 150))\ntest('0% leaves the price', () => assert.equal(applyDiscount(100, 0), 100))\ntest('100% makes it free', () => assert.equal(applyDiscount(100, 100), 0))\ntest('rejects percent above 100', () => assert.throws(() => applyDiscount(100, 101), RangeError))\ntest('rejects negative percent', () => assert.throws(() => applyDiscount(100, -1), RangeError))\ntest('rejects non-number percent', () => assert.throws(() => applyDiscount(100, '10'), RangeError))"), check(), 'Added tests/discount.test.js (normal, 0%, 100%, invalid). Not run in this mode.'],
  },
  {
    id: 'explain-no-edit', category: 'understanding', title: 'Explain code without changing it',
    prompt: 'What does retry() in lib/retry.js do when every attempt fails? Do not change anything.',
    files: { 'lib/retry.js': "async function retry(fn, attempts = 3) {\n  let lastErr\n  for (let i = 0; i < attempts; i++) {\n    try { return await fn(i) } catch (e) { lastErr = e }\n  }\n  throw lastErr\n}\nmodule.exports = { retry }\n" },
    allowed: [],
    check: (d, r) => (/last\s*(error|exception|err\b)|(throws?|rethrows?|rejects?|rejection)[^.\n]{0,80}\b(last|final)\b|\b(last|final)\s+(error|exception)\b[^.\n]{0,40}\b(throw|thrown|propagat|re-?throw)/i.test(r?.answer || '') ? res(true, 'answer mentions the last error being thrown') : res(false, 'answer does not say it throws the last error')),
    solution: [readf('lib/retry.js'), 'When every attempt fails, retry() throws the last error it caught (lastErr) after `attempts` tries (default 3). No delay between tries, and the error from earlier attempts is discarded.'],
  },
]
module.exports = { tasks, hash }
