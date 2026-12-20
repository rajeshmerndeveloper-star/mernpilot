// services/editorAI.js — Cursor-style helpers: Ctrl+K inline edit, Tab completion, "refine my request".
// All of them are grounded by services/brain (conventions + the files that matter), and every inline edit is
// syntax-checked before it is returned; one automatic repair attempt is made when the check fails.
const path = require('path')
const brain = require('./brain')
const { syntaxCheck } = require('./taskParse')

const FENCE = /```[\w+-]*\n([\s\S]*?)```/
const lang = (abs) => ({ '.js': 'javascript', '.jsx': 'javascript (React JSX)', '.ts': 'typescript', '.tsx': 'typescript (React TSX)', '.json': 'json', '.css': 'css', '.html': 'html' }[path.extname(abs).toLowerCase()] || 'code')

const block = (idx, abs, instruction, { maxFiles = 4, budget = 7000 } = {}) => {
  const conv = brain.conventions(idx).slice(0, 9).map(l => `- ${l}`).join('\n')
  const related = brain.contextFor({ idx, query: instruction, focusAbs: abs, maxFiles, budget, perFile: 2200 }).filter(f => path.resolve(f.abs) !== path.resolve(abs || ''))
  return { conv, related: brain.renderContext(related), relatedFiles: related.map(f => f.rel) }
}

// ── Ctrl+K ───────────────────────────────────────────────────────
const inlineEdit = async ({ idx, abs, rel, fileContent, startLine, endLine, instruction, deps }) => {
  const lines = String(fileContent).split('\n')
  if (!(startLine >= 1 && endLine >= startLine && endLine <= lines.length)) throw new Error('Select some lines first.')
  const selected = lines.slice(startLine - 1, endLine).join('\n')
  if (selected.length > 12000) throw new Error('Selection is too large — select a function or a smaller block.')
  const before = lines.slice(Math.max(0, startLine - 41), startLine - 1).join('\n')
  const after = lines.slice(endLine, endLine + 40).join('\n')
  const { conv, related, relatedFiles } = block(idx, abs, instruction)

  const system = `You are a precise code editor inside an IDE. You rewrite ONLY the selected lines.
Rules: output exactly one fenced code block containing the replacement for the selected lines (same indentation, no surrounding lines, no placeholders like "...").
Do not change code outside the selection. Follow the project conventions. If the request cannot be done on this selection, reply with a single line starting with "CANNOT:" and the reason.
After the code block you may add ONE short sentence explaining the change.`
  const base = `FILE: ${rel} (${lang(abs)})\n\nPROJECT CONVENTIONS:\n${conv}\n\n${related ? `RELATED FILES:\n${related}\n\n` : ''}CODE BEFORE SELECTION:\n${before}\n\n>>> SELECTED LINES ${startLine}-${endLine} (replace these) >>>\n${selected}\n<<< END SELECTION <<<\n\nCODE AFTER SELECTION:\n${after}\n\nINSTRUCTION: ${instruction}`

  const ask = async (extra = '') => deps.ai({ messages: [{ role: 'system', content: system }, { role: 'user', content: base + extra }], maxTokens: 2500, temperature: 0.15, quality: 'smart' })
  const parse = (raw) => {
    const cannot = String(raw).match(/^\s*CANNOT:\s*(.+)$/m)
    if (cannot && !FENCE.test(raw)) return { error: cannot[1].trim() }
    const m = String(raw).match(FENCE)
    if (!m) return { error: 'The AI did not return code in the expected format. Try rephrasing.' }
    return { replacement: m[1].replace(/\n$/, ''), explanation: String(raw).replace(FENCE, '').replace(/\s+/g, ' ').trim().slice(0, 300) }
  }
  const check = (rep) => syntaxCheck(rel, [...lines.slice(0, startLine - 1), rep, ...lines.slice(endLine)].join('\n'))

  let r = parse(await ask())
  if (r.error) return r
  let problem = check(r.replacement), repaired = false
  if (problem) { // one automatic repair round: show the model its own syntax error
    const r2 = parse(await ask(`\n\nYour previous answer produced this syntax error when inserted: ${problem}\nPrevious answer:\n\`\`\`\n${r.replacement}\n\`\`\`\nFix it and return the corrected replacement.`))
    if (!r2.error) { const p2 = check(r2.replacement); if (!p2) { r = r2; problem = null; repaired = true } else problem = p2 }
  }
  return { ...r, startLine, endLine, original: selected, repaired, warning: problem ? `The result may have a syntax error: ${problem}` : null, usedFiles: relatedFiles }
}

// ── bracket safety ───────────────────────────────────────────────
const PAIR = { ')': '(', ']': '[', '}': '{' }
// scan text -> { stack: unclosed openers, extra: closers with nothing to close inside this text, bad: type mismatch }
const scanBrackets = (text, stack = []) => {
  const st = [...stack]; let extra = 0, bad = false, q = null
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1]
    if (q) { if (c === '\\') i++; else if (c === q || (q !== '`' && c === '\n')) q = null; continue }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; continue }
    if (c === '/' && n === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? text.length : e + 1; continue }
    if (c === '"' || c === "'" || c === '`') { q = c; continue }
    if ('([{'.includes(c)) st.push(c)
    else if (PAIR[c]) { if (!st.length) extra++; else if (st[st.length - 1] === PAIR[c]) st.pop(); else { bad = true; st.pop() } }
  }
  return { stack: st, extra, bad, inString: !!q }
}
// Make a suggestion safe to drop in at the cursor: never closes a block that the file already closes (suffix),
// never leaves a block it opened unclosed. Trailing lines are trimmed until that holds; '' if nothing safe remains.
const fitCompletion = (prefix, out, suffix) => {
  let sfx = String(suffix || '').replace(/^[ \t]+/, '')
  // the model re-typed what is already after the cursor (e.g. the closing "})")
  while (out && /[)\]}'"`;,]$/.test(out) && sfx && out.slice(-1) === sfx[0]) { out = out.slice(0, -1); sfx = sfx.slice(1) }
  const pre = scanBrackets(prefix)
  if (pre.inString) return out
  const after = scanBrackets(suffix || '')
  const allow = Math.max(0, pre.stack.length - after.extra)       // closers we are allowed to add
  const lines = out.split('\n')
  for (let k = lines.length; k >= 1; k--) {
    const cand = lines.slice(0, k).join('\n')
    const r = scanBrackets(cand, [])
    const ok = !r.bad && !r.inString && r.stack.length === 0 && r.extra <= allow
    // the cut must also keep the code left of the cursor consistent
    if (ok) return cand.replace(/\s+$/, '')
    // single-line candidate that only lacks closers the file does not have yet: allow when prefix leaves them open
    if (k === 1 && !r.bad && r.extra <= allow && r.stack.length > 0 && r.stack.length <= Math.max(0, after.extra)) return cand.replace(/\s+$/, '')
  }
  return ''
}

// ── Tab completion ───────────────────────────────────────────────
const stripFences = (s) => String(s).replace(/^```[\w+-]*\n?/, '').replace(/\n?```\s*$/, '')

// the function/component the cursor is inside (nearest unclosed "{" line above that looks like a declaration)
const enclosing = (prefix) => {
  const lines = String(prefix).split('\n'); let depth = 0
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]
    for (const c of l.split('').reverse()) { if (c === '}') depth++; else if (c === '{') { if (depth > 0) depth--; else {
      const m = l.match(/(?:function\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function|\())|^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(.*\)\s*\{/)
      const nm = m && (m[1] || m[2] || m[3])
      if (nm && !/^(if|for|while|switch|catch|else|with|return)$/.test(nm)) return { name: nm, line: l.trim().slice(0, 140) }
    } } }
  }
  return null
}
const importsOf = (prefix) => [...String(prefix).matchAll(/^\s*(?:import\s+(.+?)\s+from\s+['"]([^'"]+)['"]|(?:const|let)\s+(.+?)\s*=\s*require\(['"]([^'"]+)['"]\))/gm)].slice(0, 25).map(m => `${(m[1] || m[3]).trim()} <- ${m[2] || m[4]}`)

const complete = async ({ idx, abs, rel, prefix, suffix, deps }) => {
  const pre = String(prefix).slice(-2800), suf = String(suffix).slice(0, 800)
  const conv = brain.conventions(idx).slice(0, 5).map(l => `- ${l}`).join('\n')
  const fn = enclosing(prefix)
  const imps = importsOf(prefix)
  // what this part of the code is about: enclosing function + the last few typed lines
  const recent = pre.split('\n').slice(-4).join(' ').replace(/[^\w\s.]/g, ' ')
  let related = ''
  try {
    const files = brain.contextFor({ idx, query: `${fn?.name || ''} ${recent}`.trim(), focusAbs: abs, maxFiles: 3, budget: 3500, perFile: 1200 }).filter(f => f.abs !== abs)
    related = brain.renderContext(files.slice(0, 2))
  } catch {}
  const raw = await deps.ai({
    messages: [
      { role: 'system', content: 'You are a code completion engine. Output ONLY the code to insert at <CURSOR>. No explanation, no markdown fences, no repetition of text before the cursor. At most 12 lines.\nRULES: (1) Use only names that exist: the file itself, its imports, or RELATED FILES — never invent helpers, models or fields. (2) The text AFTER the cursor already exists: never retype it, and never add a closing bracket/brace/paren that is already present after the cursor. (3) Never leave a bracket you open unclosed. (4) Finish only what the current statement/function needs; stop at the end of a statement. (5) Match the surrounding style exactly. If nothing sensible can be added, output nothing.' },
      { role: 'user', content: `FILE: ${rel} (${lang(abs)})\n${fn ? `CURSOR IS INSIDE: ${fn.line}\n` : ''}${imps.length ? `IMPORTS:\n${imps.map(i => '- ' + i).join('\n')}\n` : ''}CONVENTIONS:\n${conv}\n${related ? `\nRELATED FILES (for real names/signatures):\n${related}\n` : ''}\nCODE (cursor marked):\n${pre}<CURSOR>${suf}` },
    ], maxTokens: 260, temperature: 0.1, quality: 'fast',
  })
  let out = stripFences(raw).replace(/<CURSOR>/g, '')
  const lastLine = pre.split('\n').pop()
  if (lastLine.trim().length > 3 && out.startsWith(lastLine)) out = out.slice(lastLine.length)   // model repeated the typed text
  out = out.split('\n').slice(0, 12).join('\n').replace(/\s+$/, '')
  if (!out.trim() || /^(i |sure|here|this )/i.test(out.trim())) return ''
  return fitCompletion(pre, out, suf)
}

// ── "I don't know what to type" ──────────────────────────────────
const refineTask = async ({ idx, text, deps }) => {
  const files = brain.contextFor({ idx, query: text, maxFiles: 6, budget: 9000, perFile: 2500 })
  const conv = brain.conventions(idx).slice(0, 10).map(l => `- ${l}`).join('\n')
  const raw = await deps.ai({
    messages: [
      { role: 'system', content: 'You turn a vague developer request into a precise, buildable task for THIS codebase. Use only files, endpoints and models that appear in the context; never invent file names that are not shown unless they are clearly new files to create (mark those "(new)"). If something important is ambiguous, state your assumption explicitly instead of asking.' },
      { role: 'user', content: `REQUEST: ${text}\n\nPROJECT CONVENTIONS:\n${conv}\n\nRELEVANT FILES:\n${brain.renderContext(files)}\n\nReply in exactly this format:\nTITLE: <max 8 words>\nDESCRIPTION:\n<2-4 sentences: what to build and where, naming the real files>\nACCEPTANCE:\n- <3-5 checkable bullets>\nASSUMPTIONS:\n- <0-3 bullets>` },
    ], maxTokens: 900, temperature: 0.2, quality: 'smart',
  })
  const title = (raw.match(/^TITLE:\s*(.+)$/m) || [])[1]?.trim() || text.slice(0, 60)
  const body = raw.replace(/^TITLE:.*\n?/m, '').replace(/^DESCRIPTION:\s*\n?/m, '').trim()
  return { title, description: body, files: files.map(f => f.rel) }
}

module.exports = { inlineEdit, complete, refineTask, fitCompletion, enclosing }
