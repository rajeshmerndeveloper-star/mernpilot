// Turns the raw text the AI is streaming into display lines. Pure, no React.
// Developer output is "=== EDIT: file ===" blocks with SEARCH (old, red) and REPLACE (new, green) parts.
export const classifyLines = (text) => {
  const lines = String(text).split('\n')
  let state = 'plain', file = '', kind = ''
  const out = []
  lines.forEach((line, i) => {
    let cls = 'plain'
    const head = line.match(/^=== (EDIT|FILE): (.+?) ===\s*$/)
    if (head) { kind = head[1]; file = head[2]; state = kind === 'FILE' ? 'file' : 'edit'; cls = 'head' }
    else if (/^<<<<<<< SEARCH\s*$/.test(line)) { state = 'search'; cls = 'mark' }
    else if (/^=======\s*$/.test(line) && state === 'search') { state = 'replace'; cls = 'mark' }
    else if (/^>>>>>>> REPLACE\s*$/.test(line)) { state = 'edit'; cls = 'mark' }
    else if (/^=== END ===\s*$/.test(line)) { state = 'plain'; cls = 'mark' }
    else if (state === 'search') cls = 'del'
    else if (state === 'replace' || state === 'file') cls = 'add'
    out.push({ n: i + 1, text: line, cls })
  })
  return { lines: out, writing: state === 'plain' ? null : { file, kind, state } }
}
// "Writing backend/routes/aiRoutes.js" — only while a block is open
export const writingNow = (text) => { const w = classifyLines(text).writing; return w ? w.file : null }
export const fmtElapsed = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` }
