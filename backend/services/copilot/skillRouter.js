// services/copilot/skillRouter.js — embedding skill router: only the most relevant skills get a description in the prompt.
// Local MiniLM embeddings (services/rag.js, no API key) + trigger/keyword overlap. Skill vectors are cached on disk by
// a hash of the skill's name + description + triggers, so unchanged skills are embedded once.
// Result: the system prompt carries ~4 skills instead of all 30+, and relevant skills are chosen by meaning too.
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const rag = require('../rag')
const { keywordScores, toks, match } = require('./skills')

const MIN_COS = 0.2           // minimum cosine similarity for a meaning-only match
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex')
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }
const round = (v) => v.map(x => Math.round(x * 1e4) / 1e4)
const home = () => process.env.MERNPILOT_HOME || path.join(os.homedir(), '.mernpilot')
const cacheFile = () => path.join(home(), 'cache', 'skill-vectors.json')
const cardOf = (s) => `${s.name}\n${s.description}\n${(s.triggers || []).join(', ')}`.replace(/\s+/g, ' ').trim().slice(0, 800)

// home -> { vectors: Map<cardHash, number[]>, loaded }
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

// Ensure every skill has a cached vector; returns { vectors: Map<name, vec>, disk, error }
const ensureVectors = async (skills) => {
  const disk = loadDisk()
  const cards = skills.map(cardOf), hashes = cards.map(hash)
  const missingIdx = []
  hashes.forEach((h, i) => { if (!disk.vectors.has(h)) missingIdx.push(i) })
  if (missingIdx.length) {
    const vecs = await rag.embedBatch(missingIdx.map(i => cards[i]))
    missingIdx.forEach((i, j) => disk.vectors.set(hashes[i], round(vecs[j])))
    // keep the cache bounded (local + online libraries share it; a few hundred skills is tiny)
    while (disk.vectors.size > 2500) disk.vectors.delete(disk.vectors.keys().next().value)
  }
  if (missingIdx.length) saveDisk(disk)
  const byName = new Map()
  skills.forEach((s, i) => byName.set(s.name, disk.vectors.get(hashes[i])))
  return { byName, disk }
}

// Rank skills by meaning + keyword overlap. Returns [{ ...skill, cos, kw, score }] sorted best first.
// If the embedding model is unavailable, falls back to keyword-only scores (cos: null).
const rank = async (skills, query, { k = 4, minCos = MIN_COS, minKw = 3, lexicalOnly = false } = {}) => {
  const q = String(query || '').trim()
  if (!skills.length || !q) return []
  const kw = keywordScores(skills, q)
  const maxKw = Math.max(0, ...kw.map(x => x.score)) || 1
  let vectors = null, qVec = null
  if (!lexicalOnly) {
    try {
      const v = await ensureVectors(skills)
      vectors = v.byName
      qVec = await rag.embedText(q.slice(0, 1200))
    } catch { vectors = null; qVec = null }
  }
  const scored = skills.map((s, i) => {
    const vec = vectors?.get(s.name)
    const cos = qVec && vec ? dot(qVec, vec) : null
    const lex = kw[i].score / maxKw
    const score = cos != null ? 0.68 * cos + 0.32 * lex : lex
    return { ...s, cos, kw: kw[i].score, score }
  })
  const useEmbed = scored.some(x => x.cos != null)
  const picked = scored.filter(x => useEmbed ? (x.cos >= minCos || x.kw >= minKw) : x.kw >= minKw)
  picked.sort((a, b) => b.score - a.score || b.kw - a.kw || a.name.localeCompare(b.name))
  return picked.slice(0, k)
}

// Route a request to the few skills worth showing. Returns { relevant, all } or null when disabled/unavailable.
const route = async (skills, message, { k = 4 } = {}) => {
  if (process.env.COPILOT_SKILL_ROUTER === 'off' || !Array.isArray(skills) || !skills.length) return null
  const q = String(message || '').trim()
  if (!q || toks(q).length < 1) return { relevant: [], all: skills }
  try {
    let picked = await rank(skills, q, { k })
    // Strong keyword match is always kept even if the embedding similarity is borderline.
    for (const winner of match(skills, q, 2)) {
      if (!picked.some(p => p.name === winner.name) && picked.length < k) {
        const s = skills.find(x => x.name === winner.name)
        if (s) picked.push({ ...s, cos: null, kw: 3, score: 0.2 })
      }
    }
    picked = picked.slice(0, k).sort((a, b) => (b.score || 0) - (a.score || 0))
    return { relevant: picked, all: skills }
  } catch { return null }
}

module.exports = { route, rank, ensureVectors, cardOf, MIN_COS }
