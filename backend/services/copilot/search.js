// services/copilot/search.js — small BM25 search (no embeddings, no downloads, works offline on an 8 GB laptop).
// Used to recall the RIGHT memories and past sessions for a request instead of dumping everything into the prompt.
const STOP = new Set('the and for with that this from into when how what where which should would could please want need make use using can will have has are was were you your our not but all any also just then than them they been being does did done get got out off over under more most some such only own same too very one two via per'.split(' '))
const tokens = (s) => (String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9][a-z0-9_]{1,}/g) || []).filter(w => !STOP.has(w))

// docs: [{ id, text, ...anything }] → ranked top k with score > 0
const rank = (docs, query, { k = 5, k1 = 1.4, b = 0.7 } = {}) => {
  const q = [...new Set(tokens(query))]
  if (!q.length || !docs.length) return []
  const toks = docs.map(d => tokens(d.text))
  const avg = toks.reduce((n, t) => n + t.length, 0) / docs.length || 1
  const df = new Map()
  for (const t of toks) for (const w of new Set(t)) df.set(w, (df.get(w) || 0) + 1)
  const N = docs.length
  return docs.map((d, i) => {
    const tf = new Map(); for (const w of toks[i]) tf.set(w, (tf.get(w) || 0) + 1)
    let score = 0
    for (const w of q) {
      const f = tf.get(w); if (!f) continue
      const idf = Math.log(1 + (N - (df.get(w) || 0) + 0.5) / ((df.get(w) || 0) + 0.5))
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * toks[i].length) / avg)))
    }
    return { ...d, score }
  }).filter(d => d.score > 0).sort((a, b2) => b2.score - a.score).slice(0, k)
}

module.exports = { tokens, rank }
