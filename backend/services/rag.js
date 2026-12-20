// services/rag.js
// RAG pipeline — runs 100% locally, no API key, no MongoDB Atlas needed.
// Uses @xenova/transformers (all-MiniLM-L6-v2) to generate embeddings on your
// own machine, stores them as plain arrays in Mongo, and does cosine-similarity
// search in Node. First run downloads the model once (~90MB) then it's cached.

const fs = require('fs')
const Embedding = require('../models/Embedding')

let extractor = null, extractorPromise = null, inferChain = Promise.resolve()

// Lazy-load the embedding model once, reuse for every call (concurrent callers share the same load)
const getExtractor = async () => {
  if (extractor) return extractor
  if (!extractorPromise) {
    extractorPromise = (async () => {
      const { pipeline } = await import('@xenova/transformers')
      extractor = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2')
      return extractor
    })().catch((e) => { extractorPromise = null; throw e })
  }
  return extractorPromise
}
// serialise inference: one model call at a time (two features searching at once no longer fight over the runtime)
const infer = (fn) => { const p = inferChain.then(fn, fn); inferChain = p.catch(() => {}); return p }

// Turn any text into a fixed-length vector (384 dims for MiniLM-L6-v2)
const embedText = async (text) => {
  const model = await getExtractor()
  return infer(async () => {
    const output = await model(String(text || '').slice(0, 4000), { pooling: 'mean', normalize: true })
    return Array.from(output.data)
  })
}

const cosineSimilarity = (a, b) => {
  let dot = 0
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i]
  // vectors are already normalized above, so dot product == cosine similarity
  return dot
}

// Build a short text summary of a scanned file — this is what gets embedded,
// not the raw code, so it stays fast and captures "what this file is about"
const fileToEmbeddingText = (f) => {
  const parts = [`File: ${f.name}`, `Type: ${f.type}`]
  if (f.routes?.length)     parts.push(`Routes: ${f.routes.map(r => `${r.method} ${r.path}`).join(', ')}`)
  if (f.functions?.length)  parts.push(`Functions: ${f.functions.join(', ')}`)
  if (f.models?.length)     parts.push(`Models: ${f.models.map(m => m.name).join(', ')}`)
  if (f.components?.length) parts.push(`Components: ${f.components.join(', ')}`)
  return parts.join('\n')
}

// ── Embed many texts in one model call (much faster than one-by-one) ─────────
const embedBatch = async (texts) => {
  const model = await getExtractor()
  const out = []
  for (let i = 0; i < texts.length; i += 16) {
    const chunk = texts.slice(i, i + 16).map(t => String(t || '').slice(0, 4000))
    const data = await infer(async () => {
      const res = await model(chunk, { pooling: 'mean', normalize: true })
      return { dim: res.dims[res.dims.length - 1], arr: Array.from(res.data) }
    })
    for (let r = 0; r < chunk.length; r++) out.push(data.arr.slice(r * data.dim, (r + 1) * data.dim))
    await new Promise(r => setImmediate(r)) // let the server breathe between batches
  }
  return out
}

const hashText = (t) => require('crypto').createHash('md5').update(t).digest('hex')

// tiny per-project cache so every chat question doesn't re-read all vectors from Mongo
const vecCache = new Map() // projectId -> { at, items }
const CACHE_MS = 5 * 60 * 1000

// ── Index (or re-index) a project — only files whose summary CHANGED are embedded ──
const indexProject = async (projectId, scanResult) => {
  const files = scanResult.files || []
  const existing = await Embedding.find({ project: projectId }).select('filePath textHash').lean()
  const known = new Map(existing.map(e => [e.filePath, e.textHash]))
  const todo = []
  for (const f of files) {
    const text = fileToEmbeddingText(f)
    const h = hashText(text)
    if (known.get(f.path) !== h) todo.push({ f, text, h })
  }
  let indexed = 0, failed = 0
  try {
    const vectors = todo.length ? await embedBatch(todo.map(t => t.text)) : []
    const ops = todo.map((t, i) => ({
      updateOne: {
        filter: { project: projectId, filePath: t.f.path },
        update: { $set: { fileName: t.f.name, fileType: t.f.type, vector: vectors[i], textHash: t.h, indexedAt: new Date() } },
        upsert: true,
      }
    }))
    if (ops.length) await Embedding.bulkWrite(ops)
    indexed = todo.length
  } catch (e) {
    console.warn('[RAG] batch embedding failed:', e.message)
    failed = todo.length
  }
  // drop vectors for files that no longer exist
  const live = new Set(files.map(f => f.path))
  const gone = existing.filter(e => !live.has(e.filePath)).map(e => e.filePath)
  if (gone.length) await Embedding.deleteMany({ project: projectId, filePath: { $in: gone } })
  vecCache.delete(String(projectId))
  return { indexed, failed, skipped: files.length - todo.length, total: files.length }
}

// ── Re-index a single file (call this when a file gets saved) ────────────────
const indexSingleFile = async (projectId, file) => {
  const vector = await embedText(fileToEmbeddingText(file))
  await Embedding.findOneAndUpdate(
    { project: projectId, filePath: file.path },
    { fileName: file.name, fileType: file.type, vector, textHash: hashText(fileToEmbeddingText(file)), indexedAt: new Date() },
    { upsert: true }
  )
  vecCache.delete(String(projectId))
}

// ── Retrieve top-K most relevant files for a question ─────────────────────────
const retrieveRelevantFiles = async (projectId, question, topK = 5) => {
  const key = String(projectId)
  let hit = vecCache.get(key)
  if (!hit || Date.now() - hit.at > CACHE_MS) {
    const rows = await Embedding.find({ project: projectId }).select('filePath fileName fileType vector').lean()
    hit = { at: Date.now(), items: rows }
    vecCache.set(key, hit)
  }
  const embeddings = hit.items
  if (!embeddings.length) return [] // not indexed yet — caller should fall back

  const queryVector = await embedText(question)

  const scored = embeddings.map(e => ({
    filePath: e.filePath,
    fileName: e.fileName,
    fileType: e.fileType,
    score: cosineSimilarity(queryVector, e.vector),
  }))

  return scored.sort((a, b) => b.score - a.score).slice(0, topK)
}

module.exports = { indexProject, indexSingleFile, retrieveRelevantFiles, embedText, embedBatch, fileToEmbeddingText }
