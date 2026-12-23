// termUtil.js — small pure helpers for the terminal UI

export const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '')

// Narrow on purpose: words like "error" appear in normal logs. These are real crash signatures.
const ERROR_PATTERNS = [
  /\b(TypeError|ReferenceError|SyntaxError|RangeError):/,
  /^Error:/m,
  /npm ERR!/,
  /UnhandledPromiseRejection/i,
  /Cannot find module/,
  /MODULE_NOT_FOUND/,
  /EADDRINUSE/,
  /Failed to compile/i,
  /\[vite\]\s*(Internal server error|error)/i,
  /Error: listen E\w+/,
]
export const detectError = (plainText) => {
  if (!ERROR_PATTERNS.some(p => p.test(plainText))) return null
  const snippet = plainText.split('\n').slice(-40).join('\n').trim()
  return snippet || null
}

const URL_RE = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d{2,5}(?:\/[^\s'"<>)\]]*)?/g
export const extractLocalUrls = (plainText) => {
  const out = []
  for (const m of plainText.matchAll(URL_RE)) {
    const u = m[0].replace('0.0.0.0', 'localhost').replace(/[.,;:]+$/, '')
    if (!out.includes(u)) out.push(u)
  }
  return out
}

const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '')
export const relCwd = (root, cwd, fallback = '') => {
  if (!cwd) return fallback
  const r = norm(root), c = norm(cwd)
  const win = /^[a-z]:/i.test(r)
  const R = win ? r.toLowerCase() : r, C = win ? c.toLowerCase() : c
  if (C === R) return fallback || r.split('/').pop()
  if (C.startsWith(R + '/')) return c.slice(r.length + 1)
  const parts = c.split('/').filter(Boolean)
  return '…/' + parts.slice(-2).join('/')
}

export const fmtMs = (ms) => ms < 1000 ? `${Math.round(ms)}ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`

export const promptFor = ({ label, failed = false }) => {
  let l = String(label || '~')
  if (l.length > 26) l = '…' + l.slice(-25)
  return { text: `\x1b[2m${l}\x1b[0m \x1b[${failed ? '31' : '36'}m❯\x1b[0m `, width: l.length + 3 }
}

export const scriptCommand = (dir, name) => /^[\w:.\-]+$/.test(name) ? `${dir ? `cd "${dir}" && ` : ''}npm run ${name}` : null
export const installCommand = (dir) => `${dir ? `cd "${dir}" && ` : ''}npm install`
