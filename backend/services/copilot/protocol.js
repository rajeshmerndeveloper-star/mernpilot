// services/copilot/protocol.js — the text protocol between the model and the harness.
// Free / small models are unreliable at native function-calling and at escaping code inside JSON,
// so tools are plain text blocks (same idea as the SEARCH/REPLACE format Task Mode already uses):
//
//   <thought> short reasoning </thought>
//   <tool name="read_file">
//   path: backend/app.js
//   </tool>
//
// A reply with no <tool> block is the final answer.

const EDIT_RE = /<<<<<<< SEARCH\r?\n([\s\S]*?)(?:\r?\n)?=======\r?\n([\s\S]*?)(?:\r?\n)?>>>>>>> REPLACE/g
const TOOL_OPEN = /<tool\s+name\s*=\s*["']?([a-zA-Z0-9_][a-zA-Z0-9_-]*)["']?\s*>/g

const stripFence = (s) => { const m = s.match(/^\s*```[\w-]*\r?\n([\s\S]*?)\r?\n```\s*$/); return m ? m[1] : s }

// <thought>…</thought>; an unclosed <thought> before a tool call is still a thought,
// an unclosed one with no tool after it is treated as plain answer text.
const extractThought = (text) => {
  const thoughts = []
  let rest = text.replace(/<thought>([\s\S]*?)<\/thought>/gi, (_, t) => { thoughts.push(t.trim()); return '' })
  const open = rest.search(/<thought>/i)
  if (open >= 0) {
    const after = rest.slice(open + '<thought>'.length)
    const toolAt = after.search(/<tool\s/i)
    if (toolAt >= 0) { thoughts.push(after.slice(0, toolAt).trim()); rest = rest.slice(0, open) + after.slice(toolAt) }
    else rest = rest.slice(0, open) + after
  }
  return { thought: thoughts.filter(Boolean).join('\n'), rest }
}

// "key: value" lines, then optionally SEARCH/REPLACE blocks or a "---" content separator.
const parseBody = (body) => {
  const args = {}, textLines = []
  let edits = [], content = null
  const lines = body.replace(/\r\n/g, '\n').split('\n')
  let i = 0
  for (; i < lines.length; i++) {
    const l = lines[i]
    if (!l.trim() && !textLines.length) continue   // blank lines before/between the "key: value" lines
    if (/^<<<<<<< SEARCH\s*$/.test(l)) break
    if (/^---\s*$/.test(l) && args.path && !textLines.length) { content = lines.slice(i + 1).join('\n'); i = lines.length; break }
    const m = l.match(/^([a-zA-Z_][a-zA-Z0-9_-]*):[ \t]*(.*)$/)
    if (m && !textLines.length && !/^https?$/i.test(m[1])) args[m[1].toLowerCase()] = m[2].trim()
    else textLines.push(l)
  }
  if (i < lines.length) {
    const block = lines.slice(i).join('\n'); let e; EDIT_RE.lastIndex = 0
    while ((e = EDIT_RE.exec(block))) edits.push({ search: e[1], replace: e[2] })
  }
  if (content != null) content = stripFence(content.replace(/\s+$/, '')) + '\n'
  const text = textLines.join('\n').trim()
  return { args, text: args.text || text, edits, content }
}

const parse = (raw) => {
  const text = String(raw || '')
  const { thought, rest } = extractThought(text)
  const opens = [...rest.matchAll(TOOL_OPEN)]
  const calls = opens.map((m, i) => {
    let body = rest.slice(m.index + m[0].length, i + 1 < opens.length ? opens[i + 1].index : rest.length)
    const close = body.search(/<\/tool>/i)
    if (close >= 0) body = body.slice(0, close)
    return { name: m[1].toLowerCase(), ...parseBody(body) }
  })
  const before = rest.slice(0, opens.length ? opens[0].index : rest.length)
  const answer = before.replace(/<\/?(thought|tool|observation)[^>]*>/gi, '').trim()
  // a half-written tool tag (e.g. "<tool" with no name) is a format error the loop can explain to the model
  const malformed = !calls.length && /<tool\b/i.test(rest)
  return { thought, text: answer, calls, malformed }
}

const observation = (results) => results
  .map(r => `<observation tool="${r.name}" ok="${r.ok}">\n${r.output}\n</observation>`).join('\n')

module.exports = { parse, observation, parseBody, extractThought }
