// services/copilot/feedback.js — learn from rejected work. When the user discards (or only partly applies) a change set,
// we remember WHAT was asked, WHICH files, and optionally WHY. The next runs see the last few rejections in their prompt
// ("don't repeat this"). Plain JSON lines under <home>/feedback — no database, never contains file contents or secrets.
const fs = require('fs')
const path = require('path')
const { looksSecret } = require('./tools')
const memory = require('./memory')

const safe = (s) => String(s || '').replace(/[^\w-]/g, '').slice(0, 64) || 'x'
const file = (projectId) => path.join(memory.home(), 'feedback', `${safe(projectId)}.jsonl`)
const MAX = 40

const record = (projectId, { task, paths = [], reason = '', kind = 'discarded' }) => {
  const why = String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 240)
  const entry = { at: new Date().toISOString(), kind: kind === 'partial' ? 'partial' : 'discarded', task: String(task || '').replace(/\s+/g, ' ').slice(0, 200), paths: paths.slice(0, 8).map(String), reason: looksSecret(why) ? '' : why }
  if (!entry.task && !entry.reason) return null
  let lines = []; try { lines = fs.readFileSync(file(projectId), 'utf-8').split('\n').filter(Boolean) } catch { /* first entry */ }
  lines.push(JSON.stringify(entry))
  fs.mkdirSync(path.dirname(file(projectId)), { recursive: true })
  fs.writeFileSync(file(projectId), lines.slice(-MAX).join('\n') + '\n', 'utf-8')
  return entry
}
const recent = (projectId, n = 3) => {
  try { return fs.readFileSync(file(projectId), 'utf-8').split('\n').filter(Boolean).slice(-n).map(l => JSON.parse(l)).reverse() } catch { return [] }
}
// text for the system prompt; reasons matter most, a bare discard is only a weak signal
const promptBlock = (projectId, n = 3) => {
  const r = recent(projectId, n); if (!r.length) return ''
  return `\nRECENTLY REJECTED BY THE USER (do not repeat the same approach; if a reason is given, follow it):\n${r.map(e => `- ${e.kind === 'partial' ? 'partly rejected' : 'rejected'}: "${e.task}"${e.paths.length ? ` (files: ${e.paths.join(', ')})` : ''}${e.reason ? ` — reason: ${e.reason}` : ''}`).join('\n')}\n`
}
module.exports = { record, recent, promptBlock }
