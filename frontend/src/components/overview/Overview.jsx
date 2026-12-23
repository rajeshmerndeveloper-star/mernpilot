import { useState } from 'react'
import { ArrowUp, Bug, ShieldCheck, Gauge, ListChecks, BookOpen, Stethoscope, FileCode2, GitBranch } from 'lucide-react'
import './Overview.css'

const IDEAS = [
  'Explain how login works in this project',
  'Add pagination to the main list endpoint',
  'Find and fix a bug in the newest controller',
]
const ACTIONS = [
  { id: 'task',        icon: ListChecks,  title: 'Run an office task',   text: 'Analyst to Tech Lead, with your approval at each gate' },
  { id: 'ai-doctor',   icon: Stethoscope, title: 'Fix an error',         text: 'Paste the stack trace and review the fix' },
  { id: 'security',    icon: ShieldCheck, title: 'Check security',       text: 'Secrets, injection and auth problems' },
  { id: 'performance', icon: Gauge,       title: 'Check performance',    text: 'Slow queries and heavy renders' },
  { id: 'learn',       icon: BookOpen,    title: 'Learn this codebase',  text: 'A briefing, flow traces and a quiz' },
  { id: 'scanner',     icon: Bug,         title: 'Index the project',    text: 'Count routes, models and components' },
]

export default function Overview({ project, fileCount, git, recentFiles, onAsk, onOpen, onOpenFile }) {
  const [prompt, setPrompt] = useState('')
  const submit = (e) => { e?.preventDefault(); const text = prompt.trim(); if (text) onAsk(text) }

  return (
    <div className="ov">
      <div className="ov-inner">
        <h1>What should we build in {project?.name || 'this project'}?</h1>
        <p className="ov-sub">The Copilot reads your code first, shows its plan, and writes nothing until you approve the diff.</p>

        <form className="ov-composer" onSubmit={submit}>
          <textarea rows={3} autoFocus value={prompt} aria-label="Task for the Copilot"
            placeholder="Describe a feature, a bug or a question"
            onChange={e => setPrompt(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }} />
          <div className="ov-composer-row">
            <span><kbd>Enter</kbd> send to Copilot  <kbd>Shift+Enter</kbd> new line</span>
            <button type="submit" className="ov-send" disabled={!prompt.trim()} aria-label="Send to Copilot"><ArrowUp size={18} /></button>
          </div>
        </form>
        <div className="ov-ideas">{IDEAS.map(i => <button key={i} onClick={() => onAsk(i)}>{i}</button>)}</div>

        <div className="ov-stats">
          <div><FileCode2 size={15} /><b>{fileCount}</b> files</div>
          <button onClick={() => onOpen('git')}><GitBranch size={15} />
            {git ? <><b>{git.changes}</b> uncommitted on {git.branch || 'main'}</> : 'No git repository yet'}
          </button>
        </div>

        <div className="ov-actions">
          {ACTIONS.map(a => (
            <button key={a.id} onClick={() => onOpen(a.id)}>
              <a.icon size={18} />
              <span><b>{a.title}</b><em>{a.text}</em></span>
            </button>
          ))}
        </div>

        {recentFiles.length > 0 && <>
          <h2>Open files</h2>
          <div className="ov-files">{recentFiles.map(f => <button key={f.path} onClick={() => onOpenFile(f)}><FileCode2 size={14} />{f.name}</button>)}</div>
        </>}
      </div>
    </div>
  )
}
