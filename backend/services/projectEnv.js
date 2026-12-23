// services/projectEnv.js — find the MongoDB connection string a project itself uses (from ITS .env files).
// The raw URI stays on the server; only a masked description goes to the browser.
const fs = require('fs')
const path = require('path')

const DIRS = ['', 'backend', 'server', 'api', 'src', 'config']
const FILES = ['.env', '.env.local', '.env.development']
const KEYS = ['MONGO_URI', 'MONGODB_URI', 'MONGO_URL', 'MONGODB_URL', 'MONGO_URL_LOCAL', 'DATABASE_URL', 'DB_URI', 'DB_URL', 'MONGO_CONNECTION_STRING']

const parseEnv = (text) => {
  const out = {}
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
    if (!m) continue
    let v = m[2]
    if (/^(['"])/.test(v)) { const q = v[0]; const end = v.indexOf(q, 1); v = end > 0 ? v.slice(1, end) : v.slice(1) }
    else v = v.replace(/\s+#.*$/, '')
    out[m[1]] = v.trim()
  }
  return out
}

const isMongo = (v) => /^mongodb(\+srv)?:\/\//i.test(v || '')

// → { uri, key, file } | null   (first match wins: backend/.env before root .env.example etc.)
const detectMongoUri = (projectPath) => {
  if (!projectPath) return null
  const root = path.resolve(projectPath)
  for (const d of DIRS) for (const f of FILES) {
    const abs = path.join(root, d, f)
    let text; try { text = fs.readFileSync(abs, 'utf-8') } catch { continue }
    const env = parseEnv(text)
    for (const k of KEYS) if (isMongo(env[k])) return { uri: env[k], key: k, file: path.posix.join(d.replace(/\\/g, '/'), f) }
  }
  return null
}

// mongodb+srv://user:pass@host/db?x=1  →  { host, db, masked }
const describeUri = (uri) => {
  try {
    const m = uri.match(/^(mongodb(?:\+srv)?:\/\/)(?:([^:@/]+)(?::[^@/]*)?@)?([^/?]+)(?:\/([^?]*))?/i)
    if (!m) return { host: '', db: '', masked: '' }
    const [, scheme, user, host, db] = m
    return { host, db: db || '', masked: `${scheme}${user ? user + ':***@' : ''}${host}${db ? '/' + db : ''}` }
  } catch { return { host: '', db: '', masked: '' } }
}

module.exports = { detectMongoUri, describeUri, parseEnv, isMongo }
