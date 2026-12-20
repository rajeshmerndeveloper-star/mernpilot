// services/copilot/memorySearch.js — hybrid recall ranking for memory entries and past sessions.
// BM25 finds exact words; local MiniLM embeddings (services/rag.js, no API key) find the same idea in different words.
// Vectors are cached on disk by a hash of each document's text, so unchanged memories/sessions are embedded once.
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const rag = require('../rag')
const bm25 = require('./search')

const MIN_COS = 0.22          // a meaning-only match must be at least this similar
const MAX_VECTORS = 4000      // bounded cache (oldest hashes are dropped first)
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex')
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }
const round = (v) => v.map(x => Math.round(x * 1e4) / 1e4)
const home = () => process.env.MERNPILOT_HOME || path.join(os.homedir(), '.mernpilot')
const cacheFile = () => path.join(home(), 'cache', 'memory-vectors.json')
const cardOf = (d) => `${d.where || ''}\n${d.text || ''}`.replace(/\s+/g, ' ').trim().slice(0, 1200)

// home -> { vectors: Map<cardHash, number[]> }
const DISK = new Map()
const loadDisk = () => {
  const file = cacheFile()
  if (DISK.has(file)) return DISK.get(file)
  const rec = { vectors: new Map() }
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf-8'))
    if (j && j.v === 1 && j.vectors) for (const [k, arr] of Object.entries(j.vectors)) if (Array.isArray(arr) && arr.length === 384) rec.vectors.set(k, arr)
  } catch { /* first run */ }
  DISK.set(file, rec)
  return rec
}
const saveDisk = (rec) => {
  try {
    const file = cacheFile()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ v: 1, vectors: Object.fromEntries(rec.vectors) }))
  } catch { /* cache is best-effort */ }
}

// Ensure every document has a cached vector; returns Map<doc.id, number[]>
// Serialised per cache file so a background warm() and an immediate recall() never embed the same documents twice.
const CHAIN = new Map()
const ensureVectors = (docs) => {
  const file = cacheFile()
  const run = (CHAIN.get(file) || Promise.resolve()).catch(() => {}).then(() => ensureVectorsNow(docs))
  CHAIN.set(file, run.catch(() => {}))
  return run
}
const ensureVectorsNow = async (docs) => {
  const disk = loadDisk()
  const cards = docs.map(cardOf), hashes = cards.map(hash)
  const missingIdx = []
  hashes.forEach((h, i) => { if (!disk.vectors.has(h)) missingIdx.push(i) })
  if (missingIdx.length) {
    const vecs = await rag.embedBatch(missingIdx.map(i => cards[i]))
    missingIdx.forEach((i, j) => disk.vectors.set(hashes[i], round(vecs[j])))
    while (disk.vectors.size > MAX_VECTORS) disk.vectors.delete(disk.vectors.keys().next().value)
    saveDisk(disk)
  }
  const byId = new Map()
  docs.forEach((d, i) => byId.set(d.id, disk.vectors.get(hashes[i])))
  return byId
}

// Hybrid rank: combined cosine (meaning) + normalised BM25 (words). Falls back to BM25 alone if embeddings fail.
const hybrid = async (docs, query, { k = 6, minCos = MIN_COS, cosWeight = 0.65 } = {}) => {
  const q = String(query || '').trim()
  if (!docs.length || !q) return []
  const lexical = bm25.rank(docs, q, { k: docs.length })
  const lexScore = new Map(lexical.map(d => [d.id, d.score]))
  const maxLex = Math.max(0, ...lexical.map(d => d.score)) || 1
  let byId = null, qVec = null
  try {
    byId = await ensureVectors(docs)
    qVec = await rag.embedText(q.slice(0, 1200))
  } catch { byId = null; qVec = null }
  if (!byId || !qVec) return bm25.rank(docs, q, { k })
  const lexWeight = 1 - cosWeight
  const scored = docs.map(d => {
    const vec = byId.get(d.id)
    const cos = vec ? dot(qVec, vec) : 0
    const lex = (lexScore.get(d.id) || 0) / maxLex
    return { ...d, cos, score: cosWeight * cos + lexWeight * lex }
  }).filter(d => d.cos >= minCos || lexScore.has(d.id))
  scored.sort((a, b) => b.score - a.score || b.cos - a.cos || String(a.id).localeCompare(String(b.id)))
  return scored.slice(0, k)
}

module.exports = { hybrid, ensureVectors, cardOf, home, cacheFile, MIN_COS }
