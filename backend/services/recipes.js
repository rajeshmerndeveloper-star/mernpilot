// services/recipes.js — "Feature recipes": one click turns a common job into a precise task for Task Mode.
// Deterministic (no AI call): it reads the project's real conventions, models and files and writes the task text
// the way a senior developer would specify it. The Task Mode pipeline then does the actual work with approvals.
const path = require('path')
const brain = require('./brain')
const learn = require('./learn')
const toPosix = (p) => String(p).split(path.sep).join('/')
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s)
const lower1 = (s) => (s ? s[0].toLowerCase() + s.slice(1) : s)
const plural = (s) => (/(s|x|ch|sh)$/i.test(s) ? s + 'es' : /[^aeiou]y$/i.test(s) ? s.slice(0, -1) + 'ies' : s + 's')
const slug = (s) => String(s || '').trim().replace(/([a-z])([A-Z])/g, '$1-$2').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase().replace(/^-+|-+$/g, '')
const clean = (s) => String(s || '').replace(/[^\w ./:@,\-?=&]/g, '').trim().slice(0, 120)

const info = async (idx) => {
  const rel = (f) => toPosix(idx.rel(f.abs))
  const back = idx.files.filter(f => !/\.(jsx|tsx)$/.test(f.abs) && !/(^|[\\/])(frontend|client|web)[\\/]/i.test(toPosix(idx.rel(f.abs))))
  const models = idx.files.filter(f => f.type === 'model').flatMap(f => (f.models || []).map(m => ({ name: m.name, file: rel(f) })))
  const controllers = back.filter(f => f.type === 'controller').map(rel)
  const routes = back.filter(f => f.type === 'route').map(rel)
  const pages = idx.files.filter(f => /\.(jsx|tsx)$/.test(f.abs) && f.type === 'page').map(rel)
  const apiClient = idx.files.map(rel).find(p => /services?\/api\.[jt]sx?$|utils\/api\.[jt]sx?$/.test(p)) || null
  return { models, controllers, routes, pages, apiClient, conv: brain.conventions(idx) }
}

const styleBlock = (inf) => inf.conv.length ? `\nFollow the project's existing style (detected from the code):\n${inf.conv.slice(0, 9).map(l => `- ${l}`).join('\n')}\n` : ''
const exampleOf = (list) => list.find(p => !/auth|login|session/i.test(p)) || list[0]

const RECIPES = [
  { id: 'crud', title: 'Full CRUD for a resource', desc: 'Model, controller, routes, validation, auth, tests and a frontend page.',
    params: [{ key: 'resource', label: 'Resource (existing model or a new name)', type: 'combo', optionsFrom: 'models', placeholder: 'e.g. Invoice' }, { key: 'fields', label: 'Fields (optional)', type: 'text', placeholder: 'title:string, amount:number, status:string' }],
    build: (v, inf) => {
      const R = cap(clean(v.resource) || 'Item'), p = plural(slug(R)), exist = inf.models.find(m => m.name.toLowerCase() === R.toLowerCase())
      const exCtl = exampleOf(inf.controllers), exRoute = exampleOf(inf.routes)
      return { title: `Add full CRUD for ${R}`, description: `Add create / list / get / update / delete for ${R}.
${exist ? `- Model ${R} already exists in ${exist.file}; read it first and reuse its fields.` : `- Create model ${R}${v.fields ? ` with fields: ${clean(v.fields)}` : ' with sensible fields (ask me if unclear)'}.`}
- Controller ${lower1(R)}Controller with list, getOne, create, update, remove${exCtl ? ` — copy the structure of ${exCtl}` : ''}.
- Routes mounted at /api/${p}${exRoute ? ` — copy the structure of ${exRoute}` : ''}; register them in the server entry file.
- Use the project's auth middleware; scope queries to the logged-in user if the other models do.
- Validate input (create/update) with the validation library the project already uses; pick fields explicitly, never spread req.body into the database.
- Return 404 for a missing document and 400 for invalid ids/input.
- Frontend: the ${R} list page with loading, empty and error states, plus a create/edit form${inf.apiClient ? `, calling the API only through ${inf.apiClient}` : ''}; add the route and a navigation link.
- Add tests for the controller (success, validation error, not found)${inf.conv.some(l => /No test framework/.test(l)) ? ' — no test framework exists yet, so set up the lightest suitable one first and say so' : ''}.
${styleBlock(inf)}Acceptance: all five endpoints work for the logged-in user, invalid input is rejected, existing features still work.` }
    } },
  { id: 'endpoint', title: 'Add one API endpoint', desc: 'A single route + controller function in the existing style.',
    params: [{ key: 'method', label: 'Method', type: 'select', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }, { key: 'path', label: 'Path', type: 'text', placeholder: '/api/orders/:id/cancel' }, { key: 'purpose', label: 'What should it do?', type: 'text', placeholder: 'cancel an order if it is still pending' }],
    build: (v, inf) => ({ title: `Add ${v.method || 'GET'} ${clean(v.path) || '/api/…'}`, description: `Add the endpoint ${v.method || 'GET'} ${clean(v.path) || '/api/…'}: ${clean(v.purpose) || 'describe the behaviour'}.
- Put the handler in the controller that already owns this resource and the route in its route file; do not create parallel files.
- Auth, ownership checks, input validation and error responses exactly like the neighbouring endpoints.
- Add a test for the success path and one failure path.
${styleBlock(inf)}Acceptance: the endpoint behaves as described, unauthorised access is rejected, nothing else changes.` }) },
  { id: 'protect', title: 'Protect unprotected routes', desc: 'Add auth (and ownership checks) where write routes are open.',
    params: [{ key: 'file', label: 'Route file', type: 'select', optionsFrom: 'routes' }],
    build: (v, inf) => ({ title: `Protect write routes in ${path.basename(v.file || 'routes')}`, description: `In ${v.file || 'the route file'}, add the project's existing auth middleware to every POST/PUT/PATCH/DELETE route (login/register/webhooks stay public).
- In the matching controller, scope reads/writes to the logged-in user when the model has an owner/user field.
- Do not change response shapes. Add a test that an unauthenticated call returns 401.
${styleBlock(inf)}Acceptance: write routes return 401 without a valid token; normal logged-in use still works.` }) },
  { id: 'pagination', title: 'Pagination + filter + sort for a list endpoint', desc: 'page/limit/sort query params with a total count.',
    params: [{ key: 'controller', label: 'Controller file', type: 'select', optionsFrom: 'controllers' }, { key: 'fn', label: 'List function (optional)', type: 'text', placeholder: 'listProducts' }],
    build: (v, inf) => ({ title: `Add pagination to ${clean(v.fn) || path.basename(v.controller || 'list endpoint')}`, description: `In ${v.controller || 'the controller'}${v.fn ? ` (${clean(v.fn)})` : ''}, support ?page, ?limit (default 10, max 100), ?sort and simple field filters.
- Return the items plus { page, limit, total, pages } in the project's normal response shape.
- Keep old callers working when no query is given. Validate the query values.
- Update the frontend page that calls this endpoint with Previous/Next controls${inf.apiClient ? ` (through ${inf.apiClient})` : ''}.
${styleBlock(inf)}Acceptance: ?page=2&limit=5 returns the right slice and a correct total.` }) },
  { id: 'validation', title: 'Add input validation', desc: 'Validate and sanitise request bodies in a controller.',
    params: [{ key: 'controller', label: 'Controller file', type: 'select', optionsFrom: 'controllers' }],
    build: (v, inf) => ({ title: `Validate input in ${path.basename(v.controller || 'controller')}`, description: `Add request validation to every create/update handler in ${v.controller || 'the controller'}.
- Use the validation library the project already has${inf.conv.find(l => /Validation library/.test(l)) ? '' : ' (none detected: add zod, the lightest option, and say so)'}.
- Reject bad input with 400 and a clear message; only pick known fields from req.body.
- Add tests for one valid and two invalid payloads.
${styleBlock(inf)}Acceptance: invalid payloads never reach the database.` }) },
  { id: 'tests', title: 'Write tests for a file', desc: 'Success, validation and failure cases using the project\'s test setup.',
    params: [{ key: 'file', label: 'File to test', type: 'select', optionsFrom: 'controllers' }],
    build: (v, inf) => ({ title: `Write tests for ${path.basename(v.file || 'file')}`, description: `Write automated tests for ${v.file || 'the file'}: every exported function, the success path, validation errors and "not found" cases.
${inf.conv.some(l => /No test framework/.test(l)) ? '- No test framework exists: set up the lightest suitable one (jest or vitest), add an npm test script, and explain the choice.' : '- Use the existing test setup and naming.'}
- Mock the database/network instead of calling real services. Do not change production code unless a bug blocks testing (then report it).
${styleBlock(inf)}Acceptance: npm test passes and covers each function.` }) },
  { id: 'page', title: 'New frontend page for an API', desc: 'List/detail screen with loading, empty and error states.',
    params: [{ key: 'resource', label: 'Resource', type: 'combo', optionsFrom: 'models', placeholder: 'e.g. Product' }],
    build: (v, inf) => { const R = cap(clean(v.resource) || 'Item'); return { title: `Add ${R} page`, description: `Add a ${R} page that lists records from /api/${plural(slug(R))}.
- Loading, empty and error states; no console errors.
- Call the API only through ${inf.apiClient || 'the shared API client'}; add the route and a navigation link.
- Match the styling approach already used by the other pages${inf.pages[0] ? ` (see ${inf.pages[0]})` : ''}.
${styleBlock(inf)}Acceptance: the page renders real data and handles failure gracefully.` } } },
]

const list = async (idx) => {
  const inf = await info(idx)
  const opts = { models: inf.models.map(m => m.name), routes: inf.routes, controllers: inf.controllers }
  return RECIPES.map(r => ({ id: r.id, title: r.title, desc: r.desc, params: r.params.map(p => ({ ...p, options: p.optionsFrom ? opts[p.optionsFrom] : p.options })) }))
}
const build = async (idx, id, values = {}) => {
  const r = RECIPES.find(x => x.id === id); if (!r) throw new Error('Unknown recipe')
  const missing = r.params.filter(p => p.key !== 'fields' && p.key !== 'fn' && p.key !== 'purpose' && !String(values[p.key] || '').trim())
  if (missing.length) throw new Error(`Please fill: ${missing.map(m => m.label).join(', ')}`)
  return r.build(values, await info(idx))
}
module.exports = { list, build, RECIPES }
