// services/scanner.js
// Babel AST parser — scans entire MERN project and builds dependency graph

const fs   = require('fs')
const path = require('path')

let babelParser, traverse
try {
  babelParser = require('@babel/parser')
  traverse    = require('@babel/traverse').default
} catch (e) {
  console.warn('⚠️  Babel not installed yet — scanner will use basic mode')
}

const IGNORED = ['node_modules','.git','dist','build','.next','coverage','.cache','.vscode','.idea']
const CODE_EXTS = ['.js','.jsx','.ts','.tsx','.mjs','.cjs']

// ── Collect all code files ───────────────────────────────────────────────────
const collectFiles = (dir, files = []) => {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) }
  catch { return files }

  for (const e of entries) {
    if (IGNORED.includes(e.name) || e.name.startsWith('.')) continue
    const full = path.join(dir, e.name)
    if (e.isDirectory()) collectFiles(full, files)
    else if (CODE_EXTS.includes(path.extname(e.name))) files.push(full)
  }
  return files
}

// ── Parse a single file with Babel AST ──────────────────────────────────────
const parseFile = (filePath, preloaded) => {
  const result = {
    path: filePath,
    name: path.basename(filePath),
    type: detectFileType(filePath),
    routes: [],       // Express routes found
    functions: [],    // Controller functions
    models: [],       // Mongoose models
    imports: [],      // What this file imports
    exports: [],      // What this file exports
    apiCalls: [],     // Axios/fetch calls in React
    components: [],   // React components
  }

  let code
  if (typeof preloaded === 'string') code = preloaded
  else {
    try { code = fs.readFileSync(filePath, 'utf-8') }
    catch { return result }
  }

  // Basic parsing — works even without Babel
  result.routes    = extractRoutes(code)
  result.functions = extractFunctions(code)
  result.models    = extractModels(code)
  result.imports   = extractImports(code)
  result.apiCalls  = extractApiCalls(code)
  result.components= extractComponents(code, filePath)

  // Enhanced Babel AST parsing if available
  if (babelParser && traverse) {
    try {
      const ast = babelParser.parse(code, {
        sourceType: 'module',
        plugins: ['jsx','typescript','decorators-legacy','classProperties'],
        errorRecovery: true,
      })
      result.exports = extractExports(ast)
    } catch {}
  }

  return result
}

// ── Detect file role in MERN structure ──────────────────────────────────────
const detectFileType = (filePath) => {
  const p = filePath.toLowerCase().replace(/\\/g, '/') // normalize Windows paths
  const n = path.basename(p)

  // Folder-based detection FIRST — this is what actually matters in real projects.
  // e.g. models/Student.js, models/Course.js have no "model" in the filename at all,
  // so filename-only matching (the old approach) silently misclassified them as 'util'
  // and they vanished from route→controller→model graph edges and the scan summary.
  if (/\/models?\//.test(p))       return 'model'
  if (/\/controllers?\//.test(p))  return 'controller'
  if (/\/routes?\//.test(p))       return 'route'
  if (/\/middlewares?\//.test(p))  return 'middleware'
  if (/\/services?\//.test(p))     return 'service'
  if (/\/context\//.test(p))       return 'context'
  if (/\/hooks?\//.test(p))        return 'hook'
  if (/\/pages?\//.test(p))        return 'page'
  if (/\/components?\//.test(p))   return 'component'
  if (/\/config\//.test(p))        return 'config'
  if (/\/utils?\//.test(p))        return 'util'

  // Fallback: filename hints, for flat/non-standard project layouts
  if (n.includes('route'))       return 'route'
  if (n.includes('controller'))  return 'controller'
  if (n.includes('model'))       return 'model'
  if (n.includes('middleware'))  return 'middleware'
  if (n.includes('service'))     return 'service'
  if (n.includes('context'))     return 'context'
  if (n.includes('hook') || n.startsWith('use')) return 'hook'
  if (n === 'app.js' || n === 'app.jsx') return 'app'
  if (n === 'server.js' || n === 'index.js') return 'server'
  return 'util'
}

// ── Extract Express routes ───────────────────────────────────────────────────
const extractRoutes = (code) => {
  const routes = []

  // ANY identifier calling .get/.post/.put/.delete/.patch/.use with a path
  // starting with '/' — not just literal "router." or "app.". This covers
  // router, app, or any custom-named Router instance (e.g. studentRouter, v1).
  const callRegex = /\b(\w+)\.(get|post|put|delete|patch|use)\s*\(\s*['"`](\/[^'"`]*)['"`]/gi
  let m
  while ((m = callRegex.exec(code)) !== null) {
    routes.push({ method: m[2].toUpperCase(), path: m[3] })
  }

  // Chained style: router.route('/path').get(fn).post(fn).put(fn)
  const routeChainRegex = /\.route\s*\(\s*['"`](\/[^'"`]*)['"`]\s*\)((?:\s*\.\s*(?:get|post|put|delete|patch)\s*\([^)]*\))+)/gi
  while ((m = routeChainRegex.exec(code)) !== null) {
    const rpath = m[1]
    const methodsChunk = m[2]
    const methodRegex = /\.\s*(get|post|put|delete|patch)\s*\(/gi
    let mm
    while ((mm = methodRegex.exec(methodsChunk)) !== null) {
      routes.push({ method: mm[1].toUpperCase(), path: rpath })
    }
  }

  // Deduplicate (the two regexes above can overlap in rare cases)
  const seen = new Set()
  return routes.filter(r => {
    const key = `${r.method} ${r.path}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// ── Extract function names ───────────────────────────────────────────────────
const extractFunctions = (code) => {
  const fns = new Set()
  const patterns = [
    /(?:const|let|var)\s+(\w+)\s*=\s*async\s*(?:\([^)]*\)|[^=]+)\s*=>/g,
    /(?:async\s+)?function\s+(\w+)\s*\(/g,
    /(?:const|let|var)\s+(\w+)\s*=\s*function/g,
    // exports.fnName = async (req, res) => {...}  — the most common controller export style
    /(?:module\.)?exports\.(\w+)\s*=\s*(?:async\s*)?(?:function)?\s*[\(\w]/g,
    // Object shorthand methods: { getStudents(req, res) {...}, async getCourses(req,res) {...} }
    /(?:^|[{,]\s*)(?:async\s+)?(\w+)\s*\([^)]*\)\s*\{/gm,
  ]
  for (const regex of patterns) {
    let m
    while ((m = regex.exec(code)) !== null) {
      if (m[1] && !['if','for','while','switch','catch','finally','function','constructor','then','forEach','map','filter','reduce','find'].includes(m[1])) fns.add(m[1])
    }
  }
  return [...fns]
}

// ── Extract Mongoose models ──────────────────────────────────────────────────
const extractModels = (code) => {
  const models = []
  // mongoose.model('ModelName', schema)
  const modelRegex = /mongoose\.model\s*\(\s*['"`](\w+)['"`]/gi
  let m
  while ((m = modelRegex.exec(code)) !== null) models.push(m[1])

  // Schema fields
  const schemaFields = []
  const fieldRegex = /(\w+)\s*:\s*\{?\s*type\s*:\s*(\w+)/gi
  while ((m = fieldRegex.exec(code)) !== null) {
    if (!['module','require'].includes(m[1])) {
      schemaFields.push({ name: m[1], type: m[2] })
    }
  }
  return models.map(name => ({ name, fields: schemaFields.slice(0, 10) }))
}

// ── Extract imports ──────────────────────────────────────────────────────────
const extractImports = (code) => {
  const imports = []
  // ES6 imports
  const esRegex = /import\s+(?:[\w\s{},*]+\s+from\s+)?['"`]([^'"`]+)['"`]/g
  let m
  while ((m = esRegex.exec(code)) !== null) imports.push(m[1])
  // CommonJS require
  const cjsRegex = /require\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g
  while ((m = cjsRegex.exec(code)) !== null) imports.push(m[1])
  return [...new Set(imports)]
}

// ── Extract API calls (Axios / fetch in React) ───────────────────────────────
const extractApiCalls = (code) => {
  const calls = []
  // axios.get/post etc
  const axiosRegex = /axios\.(get|post|put|delete|patch)\s*\(\s*[`'"]([^`'"]+)[`'"]/gi
  let m
  while ((m = axiosRegex.exec(code)) !== null) calls.push({ method: m[1].toUpperCase(), url: m[2] })
  // api.get/post etc (custom instance)
  const apiRegex = /(?:api|http)\.(get|post|put|delete|patch)\s*\(\s*[`'"]([^`'"]+)[`'"]/gi
  while ((m = apiRegex.exec(code)) !== null) calls.push({ method: m[1].toUpperCase(), url: m[2] })
  // fetch calls
  const fetchRegex = /fetch\s*\(\s*[`'"]([^`'"]+)[`'"]/gi
  while ((m = fetchRegex.exec(code)) !== null) calls.push({ method: 'GET', url: m[1] })
  return calls
}

// ── Extract React components ─────────────────────────────────────────────────
const extractComponents = (code, filePath) => {
  if (!['.jsx','.tsx'].includes(path.extname(filePath))) return []
  const comps = []
  const regex = /(?:export\s+(?:default\s+)?function|const)\s+([A-Z]\w+)/g
  let m
  while ((m = regex.exec(code)) !== null) comps.push(m[1])
  return comps
}

// ── Extract exports (Babel AST) ──────────────────────────────────────────────
const extractExports = (ast) => {
  const exports = []
  if (!traverse) return exports
  traverse(ast, {
    ExportDefaultDeclaration(p) {
      const decl = p.node.declaration
      if (decl.id?.name) exports.push({ type: 'default', name: decl.id.name })
      else exports.push({ type: 'default', name: 'anonymous' })
    },
    ExportNamedDeclaration(p) {
      if (p.node.declaration?.declarations) {
        p.node.declaration.declarations.forEach(d => {
          if (d.id?.name) exports.push({ type: 'named', name: d.id.name })
        })
      }
    },
  })
  return exports
}

// ── Build dependency graph ───────────────────────────────────────────────────
const buildDependencyGraph = (parsedFiles, projectPath) => {
  const nodes = []
  const edges = []

  // Create nodes
  parsedFiles.forEach((f, i) => {
    nodes.push({
      id: `node-${i}`,
      filePath: f.path,
      name: f.name,
      type: f.type,
      routes: f.routes,
      functions: f.functions,
      models: f.models,
      components: f.components,
      apiCalls: f.apiCalls,
    })
  })

  // Create edges based on imports
  nodes.forEach(node => {
    const fileData = parsedFiles.find(f => f.path === node.filePath)
    if (!fileData) return

    fileData.imports.forEach(imp => {
      // Resolve relative imports
      if (!imp.startsWith('.')) return
      const resolved = path.resolve(path.dirname(node.filePath), imp)

      // Try to find matching node
      const target = nodes.find(n => {
        const base = n.filePath.replace(/\.(js|jsx|ts|tsx)$/, '')
        return base === resolved || n.filePath === resolved ||
               base === resolved + '/index'
      })

      if (target && target.id !== node.id) {
        edges.push({
          id:     `edge-${node.id}-${target.id}`,
          source: node.id,
          target: target.id,
          type:   'import',
        })
      }
    })
  })

  // Add route→controller edges — prefer REAL imports first, filename guess as fallback
  const routeNodes      = nodes.filter(n => n.type === 'route')
  const controllerNodes = nodes.filter(n => n.type === 'controller')
  const modelNodes      = nodes.filter(n => n.type === 'model')

  const hasImportEdge = (sourceId, targetId) => edges.some(e => e.source === sourceId && e.target === targetId && e.type === 'import')

  routeNodes.forEach(r => {
    // 1. Does this route file actually import a controller? (ground truth)
    const importedCtrl = controllerNodes.find(c => hasImportEdge(r.id, c.id))
    if (importedCtrl) {
      edges.push({ id: `re-${r.id}-${importedCtrl.id}`, source: r.id, target: importedCtrl.id, type: 'calls' })
      return
    }
    // 2. Fallback: filename similarity (e.g. studentRoutes.js ~ studentController.js)
    const baseName = r.name.replace(/routes?\.(js|jsx|ts|tsx)$/i, '').toLowerCase()
    const ctrl = controllerNodes.find(c =>
      c.name.toLowerCase().includes(baseName) ||
      baseName.includes(c.name.toLowerCase().replace(/controller\.(js|jsx|ts|tsx)$/i, ''))
    )
    if (ctrl) {
      edges.push({ id: `re-${r.id}-${ctrl.id}`, source: r.id, target: ctrl.id, type: 'calls' })
    }
  })

  controllerNodes.forEach(c => {
    // 1. Real import ground truth
    const importedModel = modelNodes.find(m => hasImportEdge(c.id, m.id))
    if (importedModel) {
      edges.push({ id: `ce-${c.id}-${importedModel.id}`, source: c.id, target: importedModel.id, type: 'uses' })
      return
    }
    // 2. Fallback: filename similarity (e.g. studentController.js ~ Student.js)
    const baseName = c.name.replace(/controller\.(js|jsx|ts|tsx)$/i, '').toLowerCase()
    const model = modelNodes.find(m =>
      m.name.toLowerCase().replace(/\.(js|jsx|ts|tsx)$/i, '') === baseName ||
      m.name.toLowerCase().includes(baseName) ||
      baseName.includes(m.name.toLowerCase().replace(/\.(js|jsx|ts|tsx)$/i, ''))
    )
    if (model) {
      edges.push({ id: `ce-${c.id}-${model.id}`, source: c.id, target: model.id, type: 'uses' })
    }
  })

  return { nodes, edges }
}

// ── Main scan function ───────────────────────────────────────────────────────
const scanProject = (projectPath) => {
  const startTime = Date.now()
  const files     = collectFiles(projectPath)
  const parsed    = files.map(f => parseFile(f))
  const graph     = buildDependencyGraph(parsed, projectPath)

  const summary = {
    totalFiles:   files.length,
    routes:       parsed.filter(f => f.type === 'route').length,
    controllers:  parsed.filter(f => f.type === 'controller').length,
    models:       parsed.filter(f => f.type === 'model').length,
    components:   parsed.filter(f => f.type === 'component' || f.type === 'page').length,
    scanTime:     Date.now() - startTime,
  }

  return { files: parsed, graph, summary }
}

// ── Async scan: same result, but never blocks the event loop ─────────────────
const MAX_FILE_BYTES = 512 * 1024
const collectFilesAsync = async (dir, files = []) => {
  let entries
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }) }
  catch { return files }
  for (const e of entries) {
    if (IGNORED.includes(e.name) || e.name.startsWith('.')) continue
    const full = path.join(dir, e.name)
    if (e.isDirectory()) await collectFilesAsync(full, files)
    else if (CODE_EXTS.includes(path.extname(e.name))) files.push(full)
  }
  return files
}

const scanProjectAsync = async (projectPath) => {
  const startTime = Date.now()
  const files = await collectFilesAsync(projectPath)
  const parsed = []
  for (let i = 0; i < files.length; i += 20) {
    const batch = files.slice(i, i + 20)
    const codes = await Promise.all(batch.map(async f => {
      try {
        const st = await fs.promises.stat(f)
        if (st.size > MAX_FILE_BYTES) return ''
        return await fs.promises.readFile(f, 'utf-8')
      } catch { return '' }
    }))
    batch.forEach((f, j) => parsed.push(parseFile(f, codes[j])))
    await new Promise(r => setImmediate(r)) // yield so other requests keep flowing
  }
  const graph = buildDependencyGraph(parsed, projectPath)
  const summary = {
    totalFiles:  files.length,
    routes:      parsed.filter(f => f.type === 'route').length,
    controllers: parsed.filter(f => f.type === 'controller').length,
    models:      parsed.filter(f => f.type === 'model').length,
    components:  parsed.filter(f => f.type === 'component' || f.type === 'page').length,
    scanTime:    Date.now() - startTime,
  }
  return { files: parsed, graph, summary }
}

module.exports = { scanProject, scanProjectAsync, parseFile, detectFileType }
