// services/scaffold.js
// Turns a short, plain-English project description into a real starter MERN
// project on disk: package.json files, an Express backend (server, one model,
// one route, one controller), a Vite+React frontend shell, and a root README.
//
// This is intentionally a *starter scaffold*, not a finished app — the point
// is the developer gets a working `npm install && npm run dev` skeleton that
// is wired to MongoDB (with the MERNPilot-managed per-project database) and
// can then keep building it inside the editor with AI Chat's help.
//
// IMPORTANT: this does NOT ask the AI for JSON. Getting an LLM to correctly
// escape real code (quotes, backticks, regexes, newlines) inside a JSON
// string is unreliable in practice — free models regularly produce JSON
// that fails to parse. Instead we use simple text delimiters, which LLMs
// are extremely good at following consistently (it's effectively the same
// shape as a markdown code fence, which they've seen constantly).

const fs   = require('fs')
const path = require('path')
const net  = require('net')
const { completeWithFallback } = require('./gemini')

// ── Dependency audit — the "blank white page" bug fix ───────────────────────
// The single most common scaffold failure: the AI writes `import x from 'pkg'`
// somewhere but forgets to list `pkg` in that folder's package.json. npm
// install then silently succeeds (nothing to install for it) and the app
// fails at runtime — often as a totally blank page with no visible error
// unless you check the terminal/console. This audit deterministically scans
// every generated file for real (non-relative, non-core) imports and adds
// any missing package to the right package.json — independent of whether
// the AI remembered to.
const NODE_CORE_MODULES = new Set([
  'fs', 'path', 'http', 'https', 'url', 'crypto', 'os', 'util', 'stream',
  'events', 'buffer', 'child_process', 'net', 'assert', 'querystring',
  'zlib', 'readline', 'process', 'dns', 'tls', 'cluster', 'worker_threads',
])

// Reasonable current versions for the packages that show up constantly in
// generated MERN scaffolds. Anything not listed here falls back to "*"
// (npm installs whatever the current latest is) rather than guessing wrong.
const KNOWN_VERSIONS = {
  'express': '^4.18.2', 'mongoose': '^7.6.3', 'cors': '^2.8.5', 'dotenv': '^16.3.1',
  'bcryptjs': '^2.4.3', 'bcrypt': '^5.1.1', 'jsonwebtoken': '^9.0.2', 'nodemon': '^3.0.1',
  'multer': '^1.4.5-lts.1', 'morgan': '^1.10.0', 'express-validator': '^7.0.1',
  'socket.io': '^4.7.2', 'axios': '^1.6.2', 'cookie-parser': '^1.4.6',
  'react': '^18.2.0', 'react-dom': '^18.2.0', 'react-router-dom': '^6.20.0',
  'vite': '^5.0.8', '@vitejs/plugin-react': '^4.2.1', 'lucide-react': '^0.294.0',
  'tailwindcss': '^3.3.6', 'postcss': '^8.4.32', 'autoprefixer': '^10.4.16',
  'react-hot-toast': '^2.4.1', 'zustand': '^4.4.7', 'redux': '^4.2.1',
  'react-redux': '^8.1.3', '@reduxjs/toolkit': '^1.9.7', 'framer-motion': '^10.16.16',
  'recharts': '^2.10.3', 'date-fns': '^2.30.0', 'clsx': '^2.0.0', 'socket.io-client': '^4.7.2',
  'concurrently': '^8.2.2',
}

// Extract the installable package name from an import specifier —
// '@vitejs/plugin-react' -> '@vitejs/plugin-react' (scoped, keep 2 segments)
// 'react-dom/client'     -> 'react-dom'             (subpath, keep 1 segment)
// './cartSlice'          -> null                     (relative, not a package)
const packageNameFromSpecifier = (spec) => {
  if (!spec || spec.startsWith('.') || spec.startsWith('/')) return null
  const parts = spec.split('/')
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
  if (NODE_CORE_MODULES.has(name) || name === 'node') return null
  return name
}

const extractImportedPackages = (content) => {
  const found = new Set()
  const importRe = /\bimport\s+(?:[\s\S]*?\bfrom\s+)?['"]([^'"]+)['"]/g
  const requireRe = /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g
  let m
  while ((m = importRe.exec(content)) !== null) {
    const pkg = packageNameFromSpecifier(m[1])
    if (pkg) found.add(pkg)
  }
  while ((m = requireRe.exec(content)) !== null) {
    const pkg = packageNameFromSpecifier(m[1])
    if (pkg) found.add(pkg)
  }
  return found
}

// Scans manifest.files for a subtree (e.g. "backend/" or "frontend/"),
// finds that subtree's package.json among the generated files, and adds any
// package that's imported somewhere but missing from its dependencies.
const auditDependenciesForSubtree = (files, prefix) => {
  const pkgFile = files.find(f => f.path === `${prefix}package.json`)
  if (!pkgFile) return

  let pkgJson
  try { pkgJson = JSON.parse(pkgFile.content) } catch { return } // malformed — leave alone, not our job to fix here

  const known = new Set([
    ...Object.keys(pkgJson.dependencies || {}),
    ...Object.keys(pkgJson.devDependencies || {}),
  ])

  const used = new Set()
  files
    .filter(f => f.path.startsWith(prefix) && /\.(js|jsx|ts|tsx)$/.test(f.path))
    .forEach(f => extractImportedPackages(f.content).forEach(p => used.add(p)))

  const missing = [...used].filter(p => !known.has(p))
  if (!missing.length) return

  pkgJson.dependencies = pkgJson.dependencies || {}
  missing.forEach(p => { pkgJson.dependencies[p] = KNOWN_VERSIONS[p] || '*' })
  pkgFile.content = JSON.stringify(pkgJson, null, 2) + '\n'
  return missing
}

// Runs the audit across every top-level folder that has its own package.json
// (backend/, frontend/, or a root one) — mutates manifest.files in place.
const auditDependencies = (manifest) => {
  const prefixes = new Set(
    manifest.files
      .filter(f => f.path.endsWith('package.json') && f.path !== 'package.json') // skip root — it's not meant to list backend/frontend's own deps
      .map(f => f.path.slice(0, f.path.length - 'package.json'.length))
  )
  const fixes = {}
  prefixes.forEach(prefix => {
    const missing = auditDependenciesForSubtree(manifest.files, prefix)
    if (missing?.length) fixes[prefix || '(root)'] = missing
  })
  return fixes
}

// ── Root package.json — the "npm install at the wrong folder" bug fix ───────
// Generated projects are split into backend/ and frontend/, each with their
// own package.json — but a dev's first instinct is `npm install` at the
// project ROOT, which fails with ENOENT (no package.json there). This adds
// a root package.json deterministically (not reliant on the AI remembering)
// with `install:all` and `dev` scripts that actually work, based on
// whatever script names the generated backend/frontend package.json really
// have (not assumed).
const addRootHelperFiles = (manifest, projectName) => {
  const backendPkg  = manifest.files.find(f => f.path === 'backend/package.json')
  const frontendPkg = manifest.files.find(f => f.path === 'frontend/package.json')
  if (!backendPkg && !frontendPkg) return // not the usual backend/frontend split — leave it alone
  if (manifest.files.some(f => f.path === 'package.json')) return // AI already made one — don't clobber it

  const getScript = (pkgFile) => {
    if (!pkgFile) return null
    try {
      const pkg = JSON.parse(pkgFile.content)
      if (pkg.scripts?.dev) return 'dev'
      if (pkg.scripts?.start) return 'start'
    } catch { /* malformed — skip, not this function's job to fix */ }
    return null
  }

  const backendScript  = getScript(backendPkg)
  const frontendScript = getScript(frontendPkg)

  const installParts = []
  if (backendPkg)  installParts.push('npm install --prefix backend')
  if (frontendPkg) installParts.push('npm install --prefix frontend')

  const devParts = []
  if (backendPkg && backendScript)   devParts.push(`npm run ${backendScript} --prefix backend`)
  if (frontendPkg && frontendScript) devParts.push(`npm run ${frontendScript} --prefix frontend`)

  const scripts = { 'install:all': installParts.join(' && ') }
  const devDependencies = {}

  if (devParts.length === 2) {
    scripts.dev = `concurrently ${devParts.map(p => `"${p}"`).join(' ')}`
    devDependencies.concurrently = KNOWN_VERSIONS.concurrently
  } else if (devParts.length === 1) {
    scripts.dev = devParts[0]
  }

  const slug = (projectName || 'project').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'project'
  const rootPkg = {
    name: slug,
    private: true,
    version: '1.0.0',
    description: 'Run "npm run install:all" once, then "npm run dev" to start backend and frontend together.',
    scripts,
    ...(Object.keys(devDependencies).length ? { devDependencies } : {}),
  }

  manifest.files.push({ path: 'package.json', content: JSON.stringify(rootPkg, null, 2) + '\n' })

  // Make the quick-start impossible to miss at the top of the README, since
  // this is exactly the step that trips people up.
  const readme = manifest.files.find(f => f.path === 'README.md')
  const quickStart = `## Quick start\n\n\`\`\`bash\nnpm run install:all   # installs backend + frontend dependencies\nnpm run dev            # runs backend + frontend together\n\`\`\`\n\n`
  if (readme) readme.content = quickStart + readme.content
  else manifest.files.push({ path: 'README.md', content: `# ${projectName || 'Project'}\n\n${quickStart}` })
}

// ── Find a free port for the generated project's backend ────────────────────
// Generated projects used to default to PORT=5000, which regularly collided
// with MERNPilot's OWN backend (also commonly on 5000) — the dev couldn't
// run their new project without EADDRINUSE. Instead we check for an actually
// free port at generation time and tell the AI to use that as the default.
const isPortFree = (port) => new Promise((resolve) => {
  const server = net.createServer()
  server.once('error', () => resolve(false))
  server.once('listening', () => server.close(() => resolve(true)))
  server.listen(port, '127.0.0.1')
})

const findFreePort = async (startFrom = 4000, attempts = 100) => {
  for (let port = startFrom; port < startFrom + attempts; port++) {
    if (await isPortFree(port)) return port
  }
  return startFrom // fall back to the start value rather than failing generation entirely
}

const FILE_START = '===FILE:'
const FILE_END   = '===ENDFILE==='
const SUMMARY_START = '===SUMMARY==='
const FILES_START   = '===FILES==='

const SYSTEM_PROMPT = `You are MERNPilot AI's project scaffolder. A developer will describe an app idea in plain English (sometimes short/rough, sometimes Tanglish/Hinglish-style English). Generate a minimal but REAL, RUNNABLE starter MERN (MongoDB, Express, React, Node) project for it.

Reply in EXACTLY this plain-text format — no JSON, no markdown code fences around the whole thing:

${SUMMARY_START}
One short sentence describing the generated app.
${FILES_START}
${FILE_START} backend/package.json
<the raw file content, nothing else>
${FILE_END}
${FILE_START} backend/server.js
<the raw file content, nothing else>
${FILE_END}

Rules:
- Every file starts with a line "${FILE_START} <path>" and ends with a line "${FILE_END}" on its own.
- Between those two lines is ONLY the raw file content — no markdown code fences (no \`\`\`), no extra commentary. Write the code exactly as it should appear in the file, including its own real quotes/backticks/newlines.
- Always include AT LEAST these files, adapted to the idea:
  backend/package.json, backend/server.js, backend/.env.example,
  backend/config/db.js, backend/models/<Something>.js,
  backend/routes/<something>Routes.js, backend/controllers/<something>Controller.js,
  frontend/package.json, frontend/index.html, frontend/vite.config.js,
  frontend/src/main.jsx, frontend/src/App.jsx, frontend/src/index.css,
  README.md
- backend/server.js must: load dotenv, connect to MongoDB with mongoose using process.env.MONGO_URI, mount cors + express.json, mount the generated routes under /api/<resource>, and app.listen(process.env.PORT || 5000).
- backend/.env.example must include PORT, MONGO_URI, and any other vars used, WITHOUT real secrets.
- frontend must be a Vite + React app (functional components, hooks) that calls the backend API and renders something real and useful for the idea (a working list/form UI, not a placeholder div).
- Keep each file focused and correct — runnable code, not pseudocode. Prefer fewer, working files over many broken ones.
- CRITICAL: every package you import/require in ANY file (including build tools like @vitejs/plugin-react, tailwindcss, postcss, autoprefixer) MUST be listed in that folder's package.json dependencies. A blank white page at runtime is almost always a forgotten dependency — double check backend/package.json lists everything backend/*.js imports, and frontend/package.json lists everything frontend/src/*.jsx imports, before finishing.
- Do not include node_modules, package-lock.json, or any binary/image files.
- Do not wrap any file's content in \`\`\` code fences — the raw code goes directly between ${FILE_START} and ${FILE_END}.`

// ── Parse the delimiter-based response into { summary, files[] } ────────────
const parseManifest = (raw) => {
  const text = raw.trim()

  const summaryMatch = text.match(new RegExp(`${escapeRe(SUMMARY_START)}\\s*([\\s\\S]*?)\\s*${escapeRe(FILES_START)}`))
  const summary = summaryMatch ? summaryMatch[1].trim() : ''

  const files = []
  const fileRe = new RegExp(`${escapeRe(FILE_START)}\\s*(.+?)\\s*\\n([\\s\\S]*?)${escapeRe(FILE_END)}`, 'g')
  let match
  while ((match = fileRe.exec(text)) !== null) {
    const filePath = match[1].trim()
    let content = match[2]
    // Safety net: if the model wrapped this file's content in a code fence
    // anyway, strip just the outer fence rather than failing the whole file.
    const fenced = content.match(/^```[a-zA-Z]*\n([\s\S]*?)\n?```\s*$/)
    if (fenced) content = fenced[1]
    files.push({ path: filePath, content })
  }

  if (files.length === 0) {
    throw new Error('AI did not return any files in the expected format. Try rephrasing the description or generate again.')
  }

  return { summary, files }
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Safety: every generated file path must stay inside the project root
const safeJoin = (root, relPath) => {
  const cleanRel = String(relPath).replace(/^[/\\]+/, '')
  const resolved = path.resolve(root, cleanRel)
  if (!resolved.startsWith(path.resolve(root))) {
    throw new Error(`Blocked unsafe file path from AI: ${relPath}`)
  }
  return resolved
}

// ── Generate a manifest of files from a plain-English idea ──────────────────
const generateManifest = async ({ projectName, description, dbName, suggestedPort }) => {
  // MERNPilot itself commonly runs on 5000 — pick a free port so the
  // generated project can run alongside it without a port collision.
  const port = suggestedPort || await findFreePort(4000)

  const userPrompt = `Project name: ${projectName}
Database name to use in the example MONGO_URI (same MongoDB cluster as the dev's other tools, just a different database): ${dbName}
Backend port: use PORT=${port} as the default in backend/.env.example, and process.env.PORT || ${port} as the fallback in server.js. Do NOT use port 5000 — MERNPilot itself commonly runs there already, and the generated project needs to run alongside it without a port conflict.

Developer's description of what to build:
"""${description}"""

Generate the response now, in the exact delimiter format described.`

  const raw = await completeWithFallback({
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userPrompt },
    ],
    maxTokens: 7000,
    temperature: 0.4,
  })

  return parseManifest(raw)
}

// ── Write the manifest's files to disk under projectPath ────────────────────
// Also guarantees no PORT=5000 sneaks through even if the AI ignored the
// instruction — deterministic safety net on top of the prompt instruction.
const writeManifestToDisk = (projectPath, manifest, suggestedPort) => {
  fs.mkdirSync(projectPath, { recursive: true })
  const written = []
  for (const f of manifest.files) {
    if (!f || typeof f.path !== 'string' || typeof f.content !== 'string') continue
    const fullPath = safeJoin(projectPath, f.path)
    fs.mkdirSync(path.dirname(fullPath), { recursive: true })

    let content = f.content
    if (suggestedPort && /\.env|server\.js$/i.test(f.path)) {
      content = content
        .replace(/(PORT\s*=\s*)5000\b/g, `$1${suggestedPort}`)
        .replace(/(process\.env\.PORT\s*\|\|\s*)5000\b/g, `$1${suggestedPort}`)
    }

    fs.writeFileSync(fullPath, content, 'utf-8')
    written.push(f.path)
  }
  return written
}

// ── Full pipeline: idea -> manifest -> files on disk ─────────────────────────
const generateProjectOnDisk = async ({ projectName, projectPath, description, dbName }) => {
  const suggestedPort = await findFreePort(4000)
  const manifest = await generateManifest({ projectName, description, dbName, suggestedPort })

  addRootHelperFiles(manifest, projectName)
  const dependencyFixes = auditDependencies(manifest)
  const fixedPackages = Object.values(dependencyFixes).flat()

  const written = writeManifestToDisk(projectPath, manifest, suggestedPort)
  return {
    summary: manifest.summary || '',
    files: written,
    port: suggestedPort,
    dependencyFixes: fixedPackages, // packages the AI imported but forgot to list — auto-added
  }
}

module.exports = {
  generateManifest, writeManifestToDisk, generateProjectOnDisk, parseManifest,
  auditDependencies, extractImportedPackages, packageNameFromSpecifier, addRootHelperFiles,
}
