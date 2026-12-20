// services/copilot/plan.js — two extra "thinking" passes around the agent loop:
//   makePlan()  before work: a short plan with assumptions, steps, risks and how to verify (only for non-trivial requests)
//   review()    after work : an independent reviewer reads the diff and reports real bugs/risks (one fix round at most)
// Both are best-effort: if the AI call fails the agent simply continues without them. Switch off with COPILOT_PLAN=off / COPILOT_REVIEW=off.
const text = (r) => (typeof r === 'string' ? r : r?.text || '')

const shouldPlan = (message, setting = process.env.COPILOT_PLAN || 'auto') => {
  if (setting === 'off') return false
  if (setting === 'always') return true
  const m = String(message || ''), words = m.trim().split(/\s+/).length
  if (words < 12) return false
  return m.length > 240 || /\b(add|build|create|implement|refactor|migrate|integrate|convert|redesign|set ?up|introduce|replace|rewrite)\b/i.test(m)
}

const PLAN_SYS = `You are a staff engineer planning work for a coding agent that can read, search and edit the user's project. Do NOT write code.
Reply in under 180 words, exactly these sections:
Assumptions: (max 3 bullets; only where the request is ambiguous)
Steps: (3-7 numbered steps; each says what to read or change, naming the kind of file)
Risks: (max 3 bullets: what could break, what must not change)
Verify: (how to prove it works)
Prefer the smallest change that fully satisfies the request.`
const makePlan = async ({ ai, message, overview = '' }) => {
  try {
    const out = text(await ai({ messages: [{ role: 'system', content: PLAN_SYS }, { role: 'user', content: `${overview ? `Project map:\n${overview.slice(0, 2500)}\n\n` : ''}Request:\n${message.slice(0, 3000)}` }], maxTokens: 500, temperature: 0.2, quality: 'smart' })).trim()
    return out.length > 20 ? out.slice(0, 1800) : ''
  } catch { return '' }
}

const REVIEW_SYS = `You are a strict senior code reviewer. You see the user's request and the diff an AI agent produced. Report ONLY real problems you can point to in the diff:
- bug: wrong behaviour, crash, missing await/return, wrong import/export, broken existing callers, security hole (injection, missing auth, secret in code), ignoring part of the request, changes unrelated to the request.
- risk: works but fragile (no input validation, no error handling, no test).
Do not praise. Do not suggest style changes or new features. At most 5 items, most serious first.
Format, one per line:  - bug|risk: <file>: <what is wrong and the fix in one sentence>
If there are no real problems, reply exactly: LGTM`
const parseReview = (t) => {
  const out = []
  for (const l of String(t || '').split('\n')) { const m = l.match(/^\s*[-*]\s*(bug|risk)\s*:\s*(.{10,400})$/i); if (m) out.push({ severity: m[1].toLowerCase(), text: m[2].trim() }) }
  return out.slice(0, 5)
}
const review = async ({ ai, message, changes }) => {
  if (!changes.length || process.env.COPILOT_REVIEW === 'off') return []
  let budget = 9000
  const diff = changes.map(c => { const p = (c.patch || '').slice(0, Math.max(800, Math.min(3500, budget))); budget -= p.length; return p }).join('\n')
  try { return parseReview(text(await ai({ messages: [{ role: 'system', content: REVIEW_SYS }, { role: 'user', content: `REQUEST:\n${message.slice(0, 1500)}\n\nDIFF:\n${diff}` }], maxTokens: 500, temperature: 0, quality: 'smart' }))) } catch { return [] }
}
module.exports = { shouldPlan, makePlan, review, parseReview }
