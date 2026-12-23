// services/team.js — Phase 4: team playbook, task reports, lead review.
// Team sharing works through GIT: everything lives in <project>/.mernpilot/ and is committed with the code.
//   .mernpilot/playbook.md            company/team standards, injected into Architect, Developer and Reviewer prompts
//   .mernpilot/reports/<name>.md      task reports a junior sends for lead review (lead appends a verdict)

const fs = require('fs')
const path = require('path')

const DIR = '.mernpilot'
const SAFE_NAME = /^[\w][\w\-.]{0,120}\.md$/
const clip = (s, n) => (s && s.length > n ? s.slice(0, n) + '\n…(truncated)' : s || '')

const STARTER = `# Team playbook

> Short, concrete rules. MERNPilot gives this to the Architect, Developer and Reviewer on every task.

## Structure
- routes → controllers → models; no business logic in routes
- one file per resource in each folder

## API conventions
- Success: \`{ success: true, data }\`; errors: \`{ success: false, message }\` with the right HTTP status (400 validation, 401/403 auth, 404 missing, 409 conflict)
- Validate every input before touching the database

## Security
- Never hard-code secrets; read from environment variables
- Check authentication AND ownership/role on every protected route

## Database
- Select only the fields you need; add indexes for fields you filter on
- Never trust \`req.body\` directly in \`create/update\`; pick fields

## Frontend
- API calls only through the shared api service
- Every screen handles loading, empty and error states

## Testing & done
- New logic gets a unit test; run \`npm test\` before approving
- Done = works, tested, no console errors, no leftover debug code
`

const root = (p) => path.resolve(p)
const playbookPath = (r) => path.join(root(r), DIR, 'playbook.md')
const reportsDir = (r) => path.join(root(r), DIR, 'reports')

const readPlaybook = (r, max = 3500) => { try { return clip(fs.readFileSync(playbookPath(r), 'utf-8'), max) } catch { return '' } }
const writePlaybook = (r, content) => {
  fs.mkdirSync(path.dirname(playbookPath(r)), { recursive: true })
  fs.writeFileSync(playbookPath(r), String(content || '').slice(0, 20000), 'utf-8')
}
const playbookBlock = (text) => (text && text.trim() ? `\nTEAM PLAYBOOK (rules this team requires — follow them, and flag any violation):\n${text}\n` : '')

// ── reports ──────────────────────────────────────────────────────
const slug = (s) => (s || 'task').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'task'
const safeName = (n) => { if (!SAFE_NAME.test(n || '')) throw new Error('Invalid report name'); return n }

const listReports = (r) => {
  let names = []
  try { names = fs.readdirSync(reportsDir(r)).filter(n => SAFE_NAME.test(n)) } catch { return [] }
  return names.map(name => {
    const p = path.join(reportsDir(r), name)
    const txt = fs.readFileSync(p, 'utf-8')
    const verdicts = [...txt.matchAll(/\*\*Verdict:\*\*\s*([^\n]+)/g)]
    return { name, title: (txt.match(/^#\s+(.+)$/m) || [, name])[1], mtime: fs.statSync(p).mtimeMs, verdict: verdicts.length ? verdicts.at(-1)[1].trim() : null }
  }).sort((a, b) => b.mtime - a.mtime)
}
const readReport = (r, name) => fs.readFileSync(path.join(reportsDir(r), safeName(name)), 'utf-8')
const saveReport = (r, name, md) => {
  safeName(name)
  fs.mkdirSync(reportsDir(r), { recursive: true })
  let n = name, i = 2
  while (fs.existsSync(path.join(reportsDir(r), n))) n = name.replace(/\.md$/, `-${i++}.md`)
  fs.writeFileSync(path.join(reportsDir(r), n), md, 'utf-8')
  return { name: n, rel: `${DIR}/reports/${n}` }
}
const VERDICTS = ['Approved', 'Changes requested', 'Rejected']
const appendReview = (r, name, { verdict, comment, reviewer }) => {
  if (!VERDICTS.includes(verdict)) throw new Error('Verdict must be one of: ' + VERDICTS.join(', '))
  const p = path.join(reportsDir(r), safeName(name))
  const block = `\n\n---\n\n## Lead review — ${new Date().toISOString().slice(0, 16).replace('T', ' ')}\n**Reviewer:** ${(reviewer || 'Lead').replace(/[\r\n#*]/g, ' ').slice(0, 60)}\n**Verdict:** ${verdict}\n\n${String(comment || '(no comment)').slice(0, 4000)}\n`
  fs.appendFileSync(p, block, 'utf-8')
}

const diffOnly = (patch) => { const l = (patch || '').split('\n'); const i = l.findIndex(x => x.startsWith('@@')); return (i >= 0 ? l.slice(i) : l).join('\n') }

const buildReport = (task, project) => {
  const date = new Date(task.createdAt || Date.now()).toISOString().slice(0, 16).replace('T', ' ')
  const chk = task.check
  const last = task.testRuns?.at?.(-1)
  const lines = [
    `# ${task.title || 'Task report'}`, '',
    `- **Project:** ${project.name || ''}`,
    `- **Created:** ${date}`,
    `- **Status:** ${task.status}${task.applied ? ' · changes applied' : ' · not applied'}${task.rolledBack ? ' · rolled back' : ''}`,
    `- **Verification:** ${task.testsPassed === true ? 'PASSED' : task.testsPassed === false ? 'FAILING' : 'not run yet'}${task.testRuns?.length ? ` (${task.testRuns.length} run${task.testRuns.length > 1 ? 's' : ''})` : ''}`,
    `- **Mode:** ${task.junior ? 'Junior mode' : 'Standard'}${task.officeMode ? ' · Office Mode (private AI only)' : ''}`,
    chk ? `- **Comprehension check:** ${chk.passed ? 'PASSED' : 'not passed'} — ${chk.score ?? 0}/${chk.questions?.length || 0}, ${chk.attempts || 0} attempt(s)` : null,
    '', '## Task', task.description, '',
    task.stages?.analyst?.output ? `## Analysis\n${task.stages.analyst.output}\n` : null,
    task.stages?.architect?.output ? `## Plan\n${task.stages.architect.output}\n` : null,
    `## Files changed (${task.changes?.length || 0})`,
    ...(task.changes || []).map(c => `- \`${c.rel}\`${c.isNew ? ' (new)' : ''}`), '',
    ...(task.changes || []).flatMap(c => [`### ${c.rel}`, '```diff', diffOnly(c.patch), '```', '']),
    task.stages?.reviewer?.output ? `## AI review\n${task.stages.reviewer.output}\n` : null,
    last ? `## Verification\n${last.checks.map(c => `- [${c.passed ? 'pass' : 'fail'}] ${c.name}${c.skipped ? ' (skipped)' : ''}`).join('\n')}\n` : null,
    task.summary ? `## Summary\n${task.summary}\n` : null,
    '---', '_Generated by MERNPilot Task Mode. Lead: append your verdict below via Team → Reports, or edit this file._', '',
  ]
  return { markdown: lines.filter(x => x !== null).join('\n'), filename: `${new Date(task.createdAt || Date.now()).toISOString().slice(0, 10)}-${slug(task.title)}.md` }
}

// ── generate a playbook draft from the real codebase ─────────────
const generatePlaybook = async ({ idx, project, deps }) => {
  const learn = require('./learn')
  const f = await learn.factsFor(idx)
  const sample = (type) => { const x = idx.files.find(y => y.type === type); if (!x) return ''; try { return `--- ${idx.rel(x.abs)} ---\n${clip(fs.readFileSync(x.abs, 'utf-8'), 2200)}\n` } catch { return '' } }
  const code = ['route', 'controller', 'model', 'component'].map(sample).join('\n')
  return deps.ai({
    messages: [
      { role: 'system', content: 'You are a staff engineer writing a SHORT team playbook from an existing codebase. Every rule must be one line. Prefix each rule with "(observed)" if the sample code shows it, or "(suggested)" if it is a good practice the code does not show. Never claim the team does something you cannot see.' },
      { role: 'user', content: `PROJECT: ${project.name}\nSTACK: ${f.stack.join(', ')}\nENDPOINT EXAMPLES:\n${f.endpoints.slice(0, 12).map(e => `${e.method} ${e.path}`).join('\n')}\n\nSAMPLE CODE:\n${code}\n
Write markdown starting with "# Team playbook" and these sections: ## Structure, ## Naming, ## API conventions (response shape, status codes), ## Validation & errors, ## Security, ## Database, ## Frontend, ## Testing & definition of done. Max 5 rules per section.` },
    ], maxTokens: 1800, temperature: 0.2, quality: 'smart',
  })
}

module.exports = { STARTER, readPlaybook, writePlaybook, playbookBlock, listReports, readReport, saveReport, appendReview, buildReport, generatePlaybook, VERDICTS, slug }
