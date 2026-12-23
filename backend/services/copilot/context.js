// services/copilot/context.js — keep long runs inside the model's context window.
// 1) cheap pass: old tool results are shortened (the agent can always read the file again)
// 2) if still too big: the oldest part of the conversation is summarised by the AI into one note.
const estimate = (messages) => Math.ceil(messages.reduce((n, m) => n + String(m.content).length, 0) / 3.6)

const shrinkObservations = (messages, keepRecent) => messages.map((m, i) => {
  if (i === 0 || i >= messages.length - keepRecent || m.role !== 'user' || !m.content.includes('<observation')) return m
  return { ...m, content: m.content.replace(/<observation tool="([^"]+)" ok="([^"]+)">\n([\s\S]*?)\n<\/observation>/g, (_, t, o, body) => `<observation tool="${t}" ok="${o}">\n${body.length > 300 ? body.slice(0, 300) + `\n…[older result shortened — ${body.length} chars; re-read if needed]` : body}\n</observation>`) }
})

const SUMMARY_SYS = `You compress the middle of an AI coding session so work can continue. Write a tight note (max 220 words) with these headings:
GOAL — what the user wants
DONE — files read (paths), files changed and how, decisions made
FINDINGS — facts about the code that matter (paths, function names, conventions)
OPEN — what is left, errors still unresolved
Only facts from the transcript. No filler.`

const compact = async ({ messages, ai, budget, keepRecent = 6, emit = () => {} }) => {
  if (estimate(messages) <= budget) return { messages, compacted: false }
  let next = shrinkObservations(messages, keepRecent)
  if (estimate(next) <= budget) { emit({ type: 'status', text: 'Shortened older tool results to save context.' }); return { messages: next, compacted: true } }
  const head = next[0], tail = next.slice(-keepRecent), middle = next.slice(1, next.length - keepRecent)
  if (!middle.length) return { messages: next, compacted: true }
  const transcript = middle.map(m => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n').slice(-14000)
  let note
  try {
    const out = await ai({ messages: [{ role: 'system', content: SUMMARY_SYS }, { role: 'user', content: transcript }], maxTokens: 600, temperature: 0, quality: 'fast' })
    note = (typeof out === 'string' ? out : out.text).trim()
  } catch { note = `(earlier steps were dropped to save context; the user's goal: ${String(middle.find(m => m.role === 'user')?.content || '').slice(0, 300)})` }
  emit({ type: 'status', text: 'Context was getting long — summarised the earlier steps.' })
  // tail must start with an assistant turn pair boundary; keep roles alternating
  let rest = tail; while (rest.length && rest[0].role === 'assistant') rest = rest.slice(1)
  return { messages: [head, { role: 'user', content: `<session_summary>\n${note}\n</session_summary>\nContinue from this summary. Files you read earlier must be read again before you edit them.` }, ...(rest.length && rest[0].role === 'user' ? [{ role: 'assistant', content: 'Understood. Continuing.' }] : []), ...rest], compacted: true, summary: note }
}

module.exports = { estimate, compact, shrinkObservations }
