// services/performance.js — Phase 4.2
// Static heuristics over scanned files. True query timing/explain() needs a live
// DB connection to the TARGET project (not MERNPilot's own DB), so this focuses
// on catching patterns that are almost always slow, regardless of data size.

const fs = require('fs')
const readSafe = (filePath) => { try { return fs.readFileSync(filePath, 'utf-8') } catch { return '' } }

// ── 1. N+1 queries — a DB call sitting inside a loop ──────────────────────────
const scanN1 = (files) => {
  const findings = []
  const loopWithQuery = /(?:for\s*\([^)]*\)|\.forEach\(|\.map\(|for\s*\(\s*const[^)]*of[^)]*\))\s*(?:async\s*)?[\w\s(),]*=>?\s*\{[^}]*?(?:await\s+)?\w+\.(find|findOne|findById|save|update|updateOne)\(/gs

  for (const f of files) {
    if (f.type !== 'controller' && f.type !== 'service') continue
    const code = readSafe(f.path)
    if (loopWithQuery.test(code)) {
      findings.push({
        severity: 'high', category: 'N+1 Query',
        file: f.path,
        message: `A database call appears inside a loop in ${f.name} — this fires one query per iteration instead of one batched query.`,
        suggestion: 'Replace the per-item query with a single query using $in, or use .populate() for related documents fetched together.',
      })
    }
  }
  return findings
}

// ── 2. Missing indexes — frequent lookups on non-indexed / non-unique fields ──
const scanIndexes = (files) => {
  const findings = []
  const models = files.filter(f => f.type === 'model')
  const controllers = files.filter(f => f.type === 'controller')

  for (const m of models) {
    const code = readSafe(m.path)
    const modelName = m.models?.[0]?.name
    if (!modelName) continue

    // Fields this model queries frequently, from controllers referencing it
    const lookupFields = new Set()
    for (const c of controllers) {
      const ccode = readSafe(c.path)
      const regex = new RegExp(`${modelName}\\.(?:findOne|find)\\(\\s*\\{\\s*(\\w+)\\s*:`, 'g')
      let mt
      while ((mt = regex.exec(ccode)) !== null) lookupFields.add(mt[1])
    }

    for (const field of lookupFields) {
      if (field === '_id') continue
      const alreadyIndexed = new RegExp(`${field}\\s*:\\s*\\{[^}]*(index\\s*:\\s*true|unique\\s*:\\s*true)`, 'i').test(code)
        || new RegExp(`\\.index\\(\\s*\\{[^}]*${field}`, 'i').test(code)
      if (!alreadyIndexed) {
        findings.push({
          severity: 'medium', category: 'Missing Index',
          file: m.path,
          message: `${modelName} is frequently queried by "${field}" but that field doesn't look indexed.`,
          suggestion: `Add { ${field}: { type: ..., index: true } } to the schema, or schema.index({ ${field}: 1 }).`,
        })
      }
    }
  }
  return findings
}

// ── 3. Large payloads — find({}) with no select/limit/pagination ──────────────
const scanLargePayloads = (files) => {
  const findings = []
  const controllers = files.filter(f => f.type === 'controller')

  for (const c of controllers) {
    const code = readSafe(c.path)
    // Model.find({}) or Model.find() with no .select(/.limit(/.skip( chained nearby
    const bareFindRegex = /(\w+)\.find\(\s*\{?\s*\}?\s*\)(?![\s\S]{0,120}\.(select|limit|skip|lean))/g
    let m
    while ((m = bareFindRegex.exec(code)) !== null) {
      findings.push({
        severity: 'medium', category: 'Large Payload',
        file: c.path,
        message: `${m[1]}.find() in ${c.name} returns every document and every field, with no .select()/.limit() nearby.`,
        suggestion: 'Add pagination (.limit().skip()) and .select() only the fields the frontend actually needs.',
      })
    }
  }
  return findings
}

// ── Run everything, return findings + a score card ─────────────────────────────
const runScan = (scanResult) => {
  const files = scanResult.files || []
  const findings = [
    ...scanN1(files),
    ...scanIndexes(files),
    ...scanLargePayloads(files),
  ]

  const counts = { high: 0, medium: 0, low: 0 }
  findings.forEach(f => counts[f.severity] = (counts[f.severity] || 0) + 1)

  const deductions = { high: 12, medium: 6, low: 2 }
  let score = 100
  findings.forEach(f => { score -= (deductions[f.severity] || 0) })
  score = Math.max(0, score)

  return { score, counts, findings, scannedFiles: files.length }
}

module.exports = { runScan }
