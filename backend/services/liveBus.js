// services/liveBus.js — what a running Task Mode task is doing RIGHT NOW (in memory, never saved).
// The pipeline writes small "steps" ("Reading 6 files…") and streams the AI's raw output into it;
// the browser polls GET /api/tasks/:id/live every ~600ms and shows it like a terminal.
const MAX_STEPS = 300, MAX_TEXT = 80000, KEEP_MS = 10 * 60 * 1000
const runs = new Map()
const key = (id) => String(id)
const sweep = () => { const now = Date.now(); for (const [k, r] of runs) if (!r.active && now - r.endedAt > KEEP_MS) runs.delete(k) }
const get = (id) => { let r = runs.get(key(id)); if (!r) { r = { active: false, stage: '', label: '', startedAt: Date.now(), endedAt: 0, seq: 0, steps: [], stream: { n: 0, label: '', text: '', cut: 0 } }; runs.set(key(id), r) } return r }

const begin = (id, stage, label = '') => { sweep(); const r = get(id); r.active = true; r.stage = stage; r.label = label || stage; r.startedAt = Date.now(); r.endedAt = 0; return r }
const stage = (id, stage, label) => { const r = get(id); r.stage = stage; r.label = label || stage }
const step = (id, msg) => { const r = get(id); r.steps.push({ n: ++r.seq, t: Date.now(), stage: r.stage, msg: String(msg).slice(0, 400) }); if (r.steps.length > MAX_STEPS) r.steps.shift() }
const startStream = (id, label) => { const r = get(id); r.stream = { n: r.stream.n + 1, label, text: '', cut: 0 } }
const append = (id, chunk) => {
  const s = get(id).stream; s.text += chunk
  if (s.text.length > MAX_TEXT) { const over = s.text.length - MAX_TEXT; s.text = s.text.slice(over); s.cut += over }
}
const resetStream = (id) => { const r = get(id); r.stream = { n: r.stream.n + 1, label: r.stream.label, text: '', cut: 0 } }
const finish = (id) => { const r = get(id); r.active = false; r.endedAt = Date.now() }

// since: last step number the client has; sn/off: which stream and how many characters it already has
const snapshot = (id, { since = 0, sn = 0, off = 0 } = {}) => {
  const r = runs.get(key(id))
  if (!r) return { active: false, stage: '', label: '', elapsedMs: 0, steps: [], lastSeq: 0, stream: { n: 0, label: '', text: '', reset: false, len: 0 } }
  const s = r.stream, same = sn === s.n
  const start = same ? Math.max(0, off - s.cut) : 0
  return {
    active: r.active, stage: r.stage, label: r.label, elapsedMs: (r.active ? Date.now() : r.endedAt) - r.startedAt,
    steps: r.steps.filter(x => x.n > since), lastSeq: r.seq,
    stream: { n: s.n, label: s.label, text: s.text.slice(start), reset: !same, len: s.cut + s.text.length },
  }
}
module.exports = { begin, stage, step, startStream, append, resetStream, finish, snapshot }
