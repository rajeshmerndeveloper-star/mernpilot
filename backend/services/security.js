// services/security.js — Phase 4.1
// Pure static analysis over the already-scanned files. No live server/DB needed,
// so this runs instantly and never touches the target project's runtime.

const fs = require('fs')

const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 }

const readSafe = (filePath) => {
  try { return fs.readFileSync(filePath, 'utf-8') } catch { return '' }
}

// Turn a regex match's character index into a 1-based line number + the
// actual source line, so a finding says "line 42: SECRET = '...'" instead of
// just "somewhere in this file" — this is what makes a finding actionable.
const locate = (code, matchIndex) => {
  const upTo = code.slice(0, matchIndex)
  const line = (upTo.match(/\n/g)?.length || 0) + 1
  const lines = code.split('\n')
  const snippet = (lines[line - 1] || '').trim().slice(0, 140)
  return { line, snippet }
}

// ── 1. Hardcoded secrets ──────────────────────────────────────────────────────
const SECRET_PATTERNS = [
  { re: /(?:api[_-]?key|apikey)\s*[:=]\s*['"`][A-Za-z0-9_\-]{16,}['"`]/gi, label: 'Hardcoded API key' },
  { re: /(?:secret|password|passwd|pwd)\s*[:=]\s*['"`][^'"`\s]{6,}['"`]/gi, label: 'Hardcoded password/secret' },
  { re: /AKIA[0-9A-Z]{16}/g, label: 'AWS Access Key ID' },
  { re: /-----BEGIN (RSA|EC|DSA|OPENSSH) PRIVATE KEY-----/g, label: 'Private key committed to source' },
  { re: /mongodb(\+srv)?:\/\/[^:]+:[^@]{4,}@/gi, label: 'MongoDB connection string with embedded credentials' },
]

const scanHardcodedSecrets = (files) => {
  const findings = []
  for (const f of files) {
    if (f.name === '.env' || f.name.endsWith('.env.example')) continue // expected to hold config, not flagged here
    const code = readSafe(f.path)
    for (const { re, label } of SECRET_PATTERNS) {
      for (const m of code.matchAll(re)) {
        const { line, snippet } = locate(code, m.index)
        findings.push({
          severity: 'critical',
          category: 'Hardcoded Secrets',
          file: f.path, line, snippet,
          message: `${label} found in ${f.name}:${line}`,
          suggestion: 'Move this value into .env and read it via process.env — never commit real secrets to source code.',
        })
      }
    }
  }
  return findings
}

// ── 2. JWT strength & expiry ──────────────────────────────────────────────────
const scanJwt = (files) => {
  const findings = []
  for (const f of files) {
    const code = readSafe(f.path)
    if (!/jwt\.sign/.test(code)) continue

    const weakSecretMatch = code.match(/jwt\.sign\([^)]*?,\s*['"`]([^'"`]{1,24})['"`]/i)
    if (weakSecretMatch && /secret|123456|password|changeme|test|weak/i.test(weakSecretMatch[1])) {
      findings.push({
        severity: 'critical', category: 'Authentication',
        file: f.path, message: 'jwt.sign() uses an obviously weak inline secret.',
        suggestion: 'Use a long random secret from process.env.JWT_SECRET (32+ random chars), never a literal string.',
      })
    }
    if (!/expiresIn/i.test(code)) {
      findings.push({
        severity: 'medium', category: 'Authentication',
        file: f.path, message: 'jwt.sign() call has no visible expiresIn option — tokens may never expire.',
        suggestion: "Add { expiresIn: process.env.JWT_EXPIRE || '7d' } so stolen tokens don't stay valid forever.",
      })
    }
  }
  return findings
}

// ── 3. Missing rate limiting on auth-sensitive routes ─────────────────────────
const scanRateLimiting = (files) => {
  const findings = []
  const hasRateLimitPkg = files.some(f => readSafe(f.path).includes('express-rate-limit'))

  const authFiles = files.filter(f => f.type === 'route' && /auth|login|register/i.test(f.name))
  for (const f of authFiles) {
    const code = readSafe(f.path)
    const usesLimiter = /rateLimit|rate-limit|limiter/i.test(code)
    if (!usesLimiter) {
      findings.push({
        severity: 'high', category: 'Rate Limiting',
        file: f.path,
        message: `${f.name} has no rate limiting — vulnerable to brute-force login/registration attempts.`,
        suggestion: hasRateLimitPkg
          ? 'You already have express-rate-limit installed — apply it to this router.'
          : "Install express-rate-limit and apply it to login/register routes, e.g. 10 requests / 15 min per IP.",
      })
    }
  }
  return findings
}

// ── 4. XSS risk — sending unsanitized input back, or dangerouslySetInnerHTML ──
const scanXss = (files) => {
  const findings = []
  for (const f of files) {
    const code = readSafe(f.path)

    if (f.type !== 'component' && f.type !== 'page') {
      // Backend: res.send(req.body...) or res.send(`<html>${req...}`) style reflection
      if (/res\.send\(\s*(?:`[^`]*\$\{[^}]*req\.(body|query|params)[^}]*\}|req\.(body|query|params))/i.test(code)) {
        findings.push({
          severity: 'high', category: 'XSS',
          file: f.path,
          message: 'Request input appears to be reflected directly in a response without sanitization.',
          suggestion: 'Sanitize/escape user input before sending it back, or always respond with res.json() instead of building HTML strings manually.',
        })
      }
      if (!files.some(x => /helmet/i.test(readSafe(x.path))) && f.type === 'app') {
        findings.push({
          severity: 'medium', category: 'XSS',
          file: f.path,
          message: 'No helmet middleware detected — missing default security headers (CSP, X-Frame-Options, etc).',
          suggestion: 'npm install helmet, then app.use(helmet()) near the top of app.js.',
        })
      }
    } else {
      // Frontend: dangerouslySetInnerHTML
      if (/dangerouslySetInnerHTML/.test(code)) {
        findings.push({
          severity: 'high', category: 'XSS',
          file: f.path,
          message: 'dangerouslySetInnerHTML is used — raw HTML is being injected into the DOM.',
          suggestion: 'Sanitize the HTML with a library like DOMPurify before rendering, or avoid raw HTML injection entirely.',
        })
      }
    }
  }
  return findings
}

// ── 5. NoSQL injection — user input passed straight into a Mongo query ────────
const scanNoSqlInjection = (files) => {
  const findings = []
  const dangerousQuery = /\.(find|findOne|findOneAndUpdate|update|updateOne|deleteOne|deleteMany)\(\s*(?:req\.(body|query|params)|\{\s*\.\.\.\s*req\.(body|query|params))/gi
  const whereOperator = /\$where\s*:/gi

  for (const f of files) {
    const code = readSafe(f.path)
    for (const m of code.matchAll(dangerousQuery)) {
      const { line, snippet } = locate(code, m.index)
      findings.push({
        severity: 'high', category: 'NoSQL Injection',
        file: f.path, line, snippet,
        message: `${f.name}:${line} — a Mongoose query passes req.body/req.query/req.params straight in as the filter.`,
        suggestion: 'Explicitly pick only the expected fields (e.g. { email: req.body.email }) instead of spreading the whole request object into a query.',
      })
    }
    for (const m of code.matchAll(whereOperator)) {
      const { line, snippet } = locate(code, m.index)
      findings.push({
        severity: 'critical', category: 'NoSQL Injection',
        file: f.path, line, snippet,
        message: `${f.name}:${line} — $where operator found, allows arbitrary JS execution against MongoDB if user input reaches it.`,
        suggestion: 'Avoid $where entirely; use standard query operators instead.',
      })
    }
  }
  return findings
}

// ── 6. Sensitive data leakage in API responses ─────────────────────────────────
const scanDataLeakage = (files) => {
  const findings = []
  for (const f of files) {
    if (f.type !== 'controller') continue
    const code = readSafe(f.path)

    // Model.findOne/find(...) without .select('-password') when a password field likely exists
    const queryNoSelect = /\w+\.(findOne|find|findById)\([^)]*\)(?![\s\S]{0,80}\.select)/g
    if (queryNoSelect.test(code) && /password/i.test(code) === false && /User\.(findOne|find|findById)/.test(code)) {
      findings.push({
        severity: 'high', category: 'Data Leakage',
        file: f.path,
        message: `${f.name} queries a User-like model without visibly excluding the password field.`,
        suggestion: "Add .select('-password') to any query whose result gets sent back in a response.",
      })
    }

    // console.log of sensitive variable names — can end up in server logs / crash reports
    if (/console\.log\([^)]*(password|token|secret|apikey|api_key)/i.test(code)) {
      findings.push({
        severity: 'medium', category: 'Data Leakage',
        file: f.path,
        message: `${f.name} logs a variable that looks sensitive (password/token/secret) to the console.`,
        suggestion: 'Remove sensitive values from console.log — server logs are often stored or shipped elsewhere.',
      })
    }

    // Sending raw error objects / stack traces back to the client
    if (/res\.(json|send)\(\s*\{[^}]*\berr(or)?\.stack\b/i.test(code) || /res\.(json|send)\(\s*err\s*\)/.test(code)) {
      findings.push({
        severity: 'high', category: 'Data Leakage',
        file: f.path,
        message: `${f.name} appears to send a raw error object or stack trace back to the client.`,
        suggestion: 'Send a generic error message to the client and log the full error server-side only.',
      })
    }
  }
  return findings
}

// ── 7. CORS misconfiguration ────────────────────────────────────────────────────
const scanCors = (files) => {
  const findings = []
  for (const f of files) {
    const code = readSafe(f.path)
    if (!/cors\(/.test(code)) continue
    if (/origin\s*:\s*['"`]\*['"`][\s\S]{0,150}credentials\s*:\s*true/.test(code) ||
        /credentials\s*:\s*true[\s\S]{0,150}origin\s*:\s*['"`]\*['"`]/.test(code)) {
      findings.push({
        severity: 'critical', category: 'CORS Misconfiguration',
        file: f.path,
        message: `${f.name} allows CORS from any origin ("*") while also allowing credentials — browsers usually block this, but if it's working it means cookies/auth headers can be read by any website.`,
        suggestion: 'List explicit allowed origins instead of "*" when credentials: true is set.',
      })
    }
  }
  return findings
}

// ── 8. Weak bcrypt salt rounds ───────────────────────────────────────────────────
const scanBcrypt = (files) => {
  const findings = []
  for (const f of files) {
    const code = readSafe(f.path)
    const m = code.match(/bcrypt\.(?:hash|genSalt)\w*\(\s*[^,]*,\s*(\d+)/)
    if (m && parseInt(m[1], 10) < 10) {
      findings.push({
        severity: 'medium', category: 'Weak Hashing',
        file: f.path,
        message: `${f.name} hashes passwords with bcrypt salt rounds = ${m[1]}, which is on the low side.`,
        suggestion: 'Use at least 10-12 salt rounds for bcrypt in production.',
      })
    }
  }
  return findings
}

// ── 9. .env not in .gitignore — secrets could get committed ────────────────────
const scanEnvGitignore = (files, projectPath) => {
  const findings = []
  if (!projectPath) return findings // no project path known — don't guess relative to the server's own cwd
  const gitignorePath = path_join_safe(projectPath, '.gitignore')
  const hasEnvFile = files.some(f => f.name === '.env') || fs.existsSync(path_join_safe(projectPath, '.env'))
  if (!hasEnvFile) return findings

  let gitignoreContent = ''
  try { gitignoreContent = fs.readFileSync(gitignorePath, 'utf-8') } catch { /* no .gitignore at all */ }

  if (!/(^|\n)\s*\.env/.test(gitignoreContent)) {
    findings.push({
      severity: 'critical', category: 'Secret Exposure',
      file: gitignorePath,
      message: '.env exists in this project but is not listed in .gitignore — real secrets could get committed to git.',
      suggestion: 'Add ".env" to .gitignore right away, and rotate any secret that may have already been committed.',
    })
  }
  return findings
}
const path_join_safe = (dir, file) => require('path').join(dir, file)

// ── 10. IDOR heuristic — direct DB access by req.params.id with no ownership check ─
const scanIdor = (files) => {
  const findings = []
  for (const f of files) {
    if (f.type !== 'controller') continue
    const code = readSafe(f.path)
    const mutators = /\.(findByIdAndUpdate|findByIdAndDelete|findOneAndUpdate|findOneAndDelete)\(\s*req\.params\.\w+/g
    for (const m of code.matchAll(mutators)) {
      if (/req\.user/.test(code)) continue // some form of ownership check exists somewhere in the file
      const { line, snippet } = locate(code, m.index)
      findings.push({
        severity: 'high', category: 'IDOR (Broken Access Control)',
        file: f.path, line, snippet,
        message: `${f.name}:${line} — updates/deletes a document by ID from the URL, but never checks req.user — any logged-in user could edit or delete another user's data by guessing/changing the ID.`,
        suggestion: 'Verify the document belongs to req.user (e.g. { _id: req.params.id, owner: req.user._id }) before updating or deleting.',
      })
    }
  }
  return findings
}

// ── 11. JWT stored in localStorage — readable by any injected/XSS script ──────
const scanTokenStorage = (files) => {
  const findings = []
  const re = /localStorage\.setItem\(\s*['"`]token['"`]/gi
  for (const f of files) {
    const code = readSafe(f.path)
    for (const m of code.matchAll(re)) {
      const { line, snippet } = locate(code, m.index)
      findings.push({
        severity: 'medium', category: 'Token Storage',
        file: f.path, line, snippet,
        message: `${f.name}:${line} — JWT is stored in localStorage, which any injected script (XSS) can read and steal.`,
        suggestion: 'For higher-security apps, store the token in an httpOnly cookie set by the server instead. If localStorage is a deliberate tradeoff for this project, at least keep dangerouslySetInnerHTML/unsanitized-HTML usage to zero to reduce the XSS surface.',
      })
    }
  }
  return findings
}

// ── 12. Full error/stack sent to client regardless of environment ─────────────
const scanErrorLeakage = (files) => {
  const findings = []
  const re = /res\.(json|send)\(\s*\{[^}]*\berror\s*:\s*e(rr)?\.(message|stack)/gi
  for (const f of files) {
    const code = readSafe(f.path)
    if (/process\.env\.NODE_ENV/.test(code)) continue // already environment-gated somewhere in the file
    for (const m of code.matchAll(re)) {
      const { line, snippet } = locate(code, m.index)
      findings.push({
        severity: 'low', category: 'Data Leakage',
        file: f.path, line, snippet,
        message: `${f.name}:${line} — sends the raw error message to the client in every environment, including production.`,
        suggestion: "Gate detail behind NODE_ENV, e.g. error: process.env.NODE_ENV==='production' ? 'Something went wrong' : e.message.",
      })
    }
  }
  return findings
}

// ── 13. Write routes (POST/PUT/PATCH) with no visible validation ──────────────
const scanMissingValidation = (files) => {
  const findings = []
  const hasValidatorPkg = files.some(f => /express-validator|joi|zod/i.test(readSafe(f.path)))
  for (const f of files) {
    if (f.type !== 'controller') continue
    const code = readSafe(f.path)
    // A controller that destructures req.body but never checks presence/type before using it
    const destructures = /const\s*\{[^}]+\}\s*=\s*req\.body/.test(code)
    const hasGuard = /if\s*\(\s*!/.test(code) || /required/i.test(code) || hasValidatorPkg
    if (destructures && !hasGuard) {
      findings.push({
        severity: 'medium', category: 'Input Validation',
        file: f.path,
        message: `${f.name} reads req.body fields but has no visible validation before using them.`,
        suggestion: 'Add explicit checks (or express-validator/zod) so missing/malformed fields fail with a clean 400 instead of an unhandled error deeper in the code.',
      })
    }
  }
  return findings
}

// ── Run everything and build a priority-ordered report ────────────────────────
const runScan = (scanResult, projectPath) => {
  const files = scanResult.files || []
  const findings = [
    ...scanHardcodedSecrets(files),
    ...scanJwt(files),
    ...scanRateLimiting(files),
    ...scanXss(files),
    ...scanNoSqlInjection(files),
    ...scanDataLeakage(files),
    ...scanCors(files),
    ...scanBcrypt(files),
    ...scanEnvGitignore(files, projectPath || ''),
    ...scanIdor(files),
    ...scanTokenStorage(files),
    ...scanErrorLeakage(files),
    ...scanMissingValidation(files),
  ].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])

  const counts = { critical: 0, high: 0, medium: 0, low: 0 }
  findings.forEach(f => counts[f.severity]++)

  // Simple 0-100 score: start at 100, deduct by severity
  const deductions = { critical: 20, high: 10, medium: 5, low: 2 }
  let score = 100
  findings.forEach(f => { score -= deductions[f.severity] })
  score = Math.max(0, score)

  return { score, counts, findings, scannedFiles: files.length }
}

module.exports = { runScan }
