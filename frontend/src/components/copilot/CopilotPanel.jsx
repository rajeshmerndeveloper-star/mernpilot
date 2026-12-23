// CopilotPanel — Claude-style agent: it thinks, reads your code, plans, edits, checks, then reports.
// Review mode stages every edit as a diff you approve; Auto mode writes right away (with undo).
import { createElement } from 'react'
import toast from 'react-hot-toast'
import { FileText, Folder, Search, Map as MapIcon, PencilLine, FilePlus2, CircleCheck, Circle, Terminal, ListChecks, Brain, Puzzle, CircleHelp, BookOpen, Stethoscope, GitCommitHorizontal, Zap, Image as Image2, Globe, Bot, Hourglass, ScrollText, LoaderCircle, Wrench, Check, X, Paperclip, Copy, Download } from 'lucide-react'
import { useEffect, useRef, useState, useCallback } from 'react'
import api from '../../services/api'
import Md from '../common/Md'
import Diff from '../common/Diff'
import { runCopilotStream, foldEvents } from './copilotStream'
import './CopilotPanel.css'

const TOOL_ICON = { read_file: FileText, list_dir: Folder, search_code: Search, find_files: Search, project_overview: MapIcon, edit_file: PencilLine, write_file: FilePlus2, check_syntax: CircleCheck, run_command: Terminal, todo: ListChecks, remember: Brain, load_skill: Puzzle, ask_user: CircleHelp, recall: Brain, fetch_docs: BookOpen, diagnostics: Stethoscope, git_commit: GitCommitHorizontal, n8n_list: Zap, n8n_trigger: Zap, read_screenshot: Image2, web_search: Globe, web_fetch: Globe, subagent: Bot, run_background: Hourglass, check_background: Hourglass, repo_map: MapIcon, find_skill: Puzzle }
const CHIP_ICON = { skill: Puzzle, rules: ScrollText, agent: Bot }
const STARTERS = ['Explain how login works in this project', 'Find and fix any bug in the newest controller', 'Add pagination to the main list endpoint', 'Review my code for security problems']
const MAX_SHOTS = 3, SHOT_BYTES = 2 * 1024 * 1024
const IMG_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const data = (r) => r.data?.data
const errMsg = (e) => e.response?.data?.message || e.message
const readAsDataUrl = (file) => new Promise((resolve, reject) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result || '')); fr.onerror = () => reject(new Error('Could not read that image.')); fr.readAsDataURL(file) })
const shotBytes = (dataUrl) => Math.floor(((String(dataUrl).split(',')[1] || '').length) * 3 / 4)
// large screenshots are scaled down (longest side 1600px) so they stay under the 2 MB limit and upload fast
const shrinkShot = (dataUrl) => new Promise((resolve) => {
  if (typeof Image === 'undefined' || typeof document === 'undefined') return resolve(dataUrl)
  const img = new Image()
  img.onload = () => {
    try {
      const long = Math.max(img.width, img.height), scale = Math.min(1, 1600 / long)
      if (scale === 1 && shotBytes(dataUrl) <= 1.5 * 1024 * 1024) return resolve(dataUrl)
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale))
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
      resolve(c.toDataURL('image/jpeg', 0.86))
    } catch { resolve(dataUrl) }
  }
  img.onerror = () => resolve(dataUrl)
  img.src = dataUrl
})

function Steps({ events, live }) {
  const { items, todos } = foldEvents(events)
  const [open, setOpen] = useState({})
  return (
    <div className="cp-steps">
      {todos.length > 0 && <ul className="cp-todo">{todos.map((t, i) => <li key={i} className={t.status}><i>{t.status === 'done' ? <CircleCheck size={13} /> : t.status === 'doing' ? <LoaderCircle size={13} className="cp-spin" /> : <Circle size={13} />}</i>{t.text}</li>)}</ul>}
      {items.map((it, i) => {
        if (it.kind === 'thought') return <details key={i} className="cp-thought" open={live && i === items.length - 1}><summary>Thinking</summary><pre>{it.text}</pre></details>
        if (it.kind === 'say') return <p key={i} className="cp-say">{it.text}</p>
        if (it.kind === 'chip') return <span key={i} className="cp-chip">{createElement(CHIP_ICON[it.icon] || Puzzle, { size: 12 })} {it.text}</span>
        if (it.kind === 'plan') return <details key={i} className="cp-thought" open><summary>Plan</summary><pre>{it.text}</pre></details>
        if (it.kind === 'review') return <p key={i} className={`cp-status ${it.issues.length ? 'cp-warn' : 'cp-ok'}`}>{it.issues.length ? `Reviewer: ${it.issues.map(x => `${x.severity}: ${x.text}`).join(' · ')}` : 'Independent review: no problems found'}</p>
        if (it.kind === 'status') return <p key={i} className="cp-status">{it.text}</p>
        return (
          <div key={i} className={`cp-tool ${it.state}${it.sub ? ' sub' : ''}`}>
            <button onClick={() => setOpen(o => ({ ...o, [i]: !o[i] }))} aria-expanded={!!open[i]}>
              {createElement(TOOL_ICON[it.name] || Wrench, { size: 14 })}<b>{it.name.replace(/_/g, ' ')}</b><code>{it.summary}</code>
              <em>{it.state === 'run' ? <LoaderCircle size={13} className="cp-spin" /> : it.state === 'ok' ? <Check size={13} /> : <X size={13} />}</em>
            </button>
            {open[i] && it.preview && <pre>{it.preview}</pre>}
          </div>
        )
      })}
      {live && <p className="cp-wait"><span className="cp-dot" /> working…</p>}
    </div>
  )
}

function Changes({ turn, projectId, onApplied }) {
  const r = turn.result
  const [sel, setSel] = useState(() => new Set(r.changes.map(c => c.path)))
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null), [why, setWhy] = useState(null)
  const toggle = (p) => setSel(s => { const n = new Set(s); n.has(p) ? n.delete(p) : n.add(p); return n })
  const apply = async () => {
    setBusy(true)
    try {
      const out = data(await api.post('/copilot/apply', { projectId, runId: r.runId, paths: [...sel] }))
      setDone(out); onApplied?.(out.applied.map(a => a.path))
    } catch (e) { setDone({ applied: [], failed: [{ path: '', reason: errMsg(e) }] }) } finally { setBusy(false) }
  }
  const undo = async () => {
    setBusy(true)
    try { await api.post('/copilot/undo', { projectId, items: done.applied }); onApplied?.(done.applied.map(a => a.path)); setDone({ applied: [], failed: [], undone: true }) } catch (e) { setDone(d => ({ ...d, failed: [{ path: '', reason: errMsg(e) }] })) } finally { setBusy(false) }
  }
  const auto = r.mode === 'auto'
  return (
    <div className="cp-changes">
      <div className="cp-changes-h"><b>{r.changes.length} file{r.changes.length > 1 ? 's' : ''} {auto ? 'changed on disk' : 'ready for your review'}</b>{r.verified ? <span className="cp-ok">checked</span> : <span className="cp-warn">not fully verified</span>}</div>
      {r.changes.map(c => <Diff key={c.path} change={c} defaultOpen={r.changes.length < 3} selected={auto ? undefined : sel.has(c.path)} onToggle={auto || done ? undefined : toggle} />)}
      {!auto && !done && r.runId && (
        <div className="cp-actions">
          <button className="cp-primary" disabled={busy || !sel.size} onClick={apply}>Apply {sel.size} file{sel.size === 1 ? '' : 's'}</button>
          {why === null ? <button disabled={busy} onClick={() => setWhy('')}>Discard…</button> : (
            <span className="cp-why"><input autoFocus placeholder="Why? (optional — the Copilot learns from it)" value={why} onChange={e => setWhy(e.target.value)} />
              <button disabled={busy} onClick={async () => { await api.post('/copilot/discard', { projectId, runId: r.runId, reason: why }).catch(() => {}); setDone({ applied: [], failed: [], discarded: true }) }}>Discard</button>
              <button onClick={() => setWhy(null)}>Keep</button></span>
          )}
        </div>
      )}
      {done && <div className="cp-actions">
        {done.applied.length > 0 && <><span className="cp-ok">Applied {done.applied.length} file(s).</span><button disabled={busy} onClick={undo}>Undo</button></>}
        {done.undone && <span className="cp-note">Undone.</span>}{done.discarded && <span className="cp-note">Discarded.</span>}
        {done.skipped?.map(s => <span key={s.path} className="cp-warn">{s.path}: {s.reason}</span>)}
        {done.failed?.map((f, i) => <span key={i} className="cp-warn">{f.path} {f.reason}</span>)}
      </div>}
    </div>
  )
}

function N8nDrawer({ onClose }) {
  const [st, setSt] = useState(null), [tpl, setTpl] = useState([]), [wf, setWf] = useState([]), [msg, setMsg] = useState(''), [busy, setBusy] = useState('')
  const load = useCallback(async () => {
    try { setSt(data(await api.get('/n8n/status'))); setTpl(data(await api.get('/n8n/templates'))) } catch (e) { setMsg(errMsg(e)) }
    try { setWf(data(await api.get('/n8n/workflows'))) } catch { setWf([]) }
  }, [])
  useEffect(() => { load() }, [load])
  const imp = async (id) => { setBusy(id); setMsg(''); try { await api.post(`/n8n/templates/${id}/import`); setMsg('Imported (inactive). Open it in n8n, set the project id, then activate.'); await load() } catch (e) { setMsg(errMsg(e)) } finally { setBusy('') } }
  return (
    <aside className="cp-drawer"><header><b>Automations (n8n)</b><button onClick={onClose} aria-label="Close"><X size={13} /></button></header>
      <p className="cp-note">n8n runs your automations for free on your own PC. Let it call the Copilot, or let the Copilot trigger it.</p>
      {st && <div className="cp-n8n-status">
        <span className={st.reachable ? 'cp-ok' : 'cp-warn'}>{st.reachable ? 'n8n reachable' : 'n8n not reachable'}</span>
        <span className={st.apiKey ? 'cp-ok' : 'cp-warn'}>{st.apiKey ? 'API key set' : 'N8N_API_KEY missing'}</span>
        <span className={st.secret ? 'cp-ok' : 'cp-warn'}>{st.secret ? 'secret set' : 'N8N_WEBHOOK_SECRET missing'}</span>
        <code>{st.baseUrl}</code></div>}
      <h4>Ready-made workflows</h4>
      {tpl.map(t => <div key={t.id} className="cp-row"><div><b>{t.title}</b><span>{t.about}</span></div><button disabled={!!busy || !st?.apiKey} onClick={() => imp(t.id)}>{busy === t.id ? '…' : 'Import'}</button></div>)}
      <h4>Your workflows</h4>
      {!wf.length && <p className="cp-note">None found (or the API key is not set).</p>}
      {wf.map(w => <div key={w.id} className="cp-row"><div><b>{w.name}</b><span>{w.active ? 'active' : 'inactive'}</span></div></div>)}
      {msg && <p className="cp-warn">{msg}</p>}
      <p className="cp-note">Setup steps are in the README (section “n8n automations”).</p>
    </aside>
  )
}

function Drawer({ kind, projectId, onClose }) {
  if (kind === 'n8n') return <N8nDrawer onClose={onClose} />
  const [skills, setSkills] = useState([]), [mem, setMem] = useState({ project: [], user: [] })
  const [view, setView] = useState(null), [msg, setMsg] = useState('')
  const [form, setForm] = useState({ name: '', description: '', triggers: '', body: '' }), [goal, setGoal] = useState(''), [busy, setBusy] = useState(false)
  const [m, setM] = useState({ scope: 'project', kind: 'rule', text: '' })
  const load = useCallback(async () => {
    try { if (kind === 'skills') setSkills(data(await api.get(`/copilot/skills/${projectId}`))); else setMem(data(await api.get(`/copilot/memory/${projectId}`))) } catch (e) { setMsg(errMsg(e)) }
  }, [kind, projectId])
  useEffect(() => { load() }, [load])
  const wrap = async (fn) => { setBusy(true); setMsg(''); try { await fn(); await load() } catch (e) { setMsg(errMsg(e)) } finally { setBusy(false) } }
  if (kind === 'skills') return (
    <aside className="cp-drawer"><header><b>Skills</b><button onClick={onClose} aria-label="Close"><X size={13} /></button></header>
      <p className="cp-note">Skills are saved playbooks. The Copilot loads one when your request matches. Project skills live in <code>.mernpilot/skills/</code> and go to git with your code.</p>
      {skills.map(s => <div key={s.name} className="cp-row"><button onClick={async () => setView(data(await api.get(`/copilot/skills/${projectId}/${s.name}`)))}><b>{s.name}</b><span>{s.description}</span></button><em>{s.source}</em>{s.source === 'project' && <button className="x" onClick={() => wrap(() => api.delete(`/copilot/skills/${projectId}/${s.name}`))} aria-label={`Delete ${s.name}`}><X size={13} /></button>}</div>)}
      {view && <div className="cp-view"><b>{view.name}</b><pre>{view.body}</pre></div>}
      <h4>New skill</h4>
      <div className="cp-gen"><input placeholder="Describe the job (AI drafts the steps)" value={goal} onChange={e => setGoal(e.target.value)} /><button disabled={busy || goal.length < 10} onClick={() => wrap(async () => setForm({ triggers: '', ...data(await api.post('/copilot/skills/generate', { projectId, goal })) }))}>Draft with AI</button></div>
      <input placeholder="name-with-dashes" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
      <input placeholder="When should it be used? (one sentence)" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
      <input placeholder="trigger words, comma separated" value={form.triggers} onChange={e => setForm({ ...form, triggers: e.target.value })} />
      <textarea rows={7} placeholder={'1. Read …\n2. Change …\n3. Verify …'} value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} />
      <button className="cp-primary" disabled={busy} onClick={() => wrap(async () => { await api.post('/copilot/skills', { projectId, ...form }); setForm({ name: '', description: '', triggers: '', body: '' }) })}>Save skill</button>
      {msg && <p className="cp-warn">{msg}</p>}
    </aside>
  )
  const Group = ({ scope, title, items }) => (<><h4>{title}</h4>{!items.length && <p className="cp-note">Nothing yet.</p>}{items.map(e => <div key={e.id} className="cp-row"><div><b>{e.kind}</b><span>{e.text}</span></div><button className="x" onClick={() => wrap(() => api.delete(`/copilot/memory/${projectId}/${scope}/${e.id}`))} aria-label="Delete"><X size={13} /></button></div>)}</>)
  return (
    <aside className="cp-drawer"><header><b>Memory</b><button onClick={onClose} aria-label="Close"><X size={13} /></button></header>
      <p className="cp-note">What the Copilot remembers between sessions. It is added to every run. Delete anything that is wrong.</p>
      <Group scope="user" title="About me (all projects)" items={mem.user} /><Group scope="project" title="This project (in git)" items={mem.project.filter(e => !e.auto)} />
      <h4>Add</h4>
      <div className="cp-gen"><select value={m.scope} onChange={e => setM({ ...m, scope: e.target.value })}><option value="project">This project</option><option value="user">Me</option></select>
        <select value={m.kind} disabled={m.scope === 'user'} onChange={e => setM({ ...m, kind: e.target.value })}><option>rule</option><option>decision</option><option>gotcha</option></select></div>
      <textarea rows={3} placeholder="e.g. Always use zod for validation / Reply in Tanglish" value={m.text} onChange={e => setM({ ...m, text: e.target.value })} />
      <button className="cp-primary" disabled={busy || m.text.length < 3} onClick={() => wrap(async () => { await api.post('/copilot/memory', { projectId, ...m }); setM({ ...m, text: '' }) })}>Remember</button>
      {msg && <p className="cp-warn">{msg}</p>}
    </aside>
  )
}

export default function CopilotPanel({ projectId, projectName, activeFile, onFilesChanged, initialPrompt, onConsumedPrompt }) {
  const [turns, setTurns] = useState([]), [input, setInput] = useState(''), [running, setRunning] = useState(false)
  const [mode, setMode] = useState('review'), [sessionId, setSessionId] = useState(null), [sessions, setSessions] = useState([]), [drawer, setDrawer] = useState(null)
  const [shots, setShots] = useState([]), [shotErr, setShotErr] = useState('')
  const ctrl = useRef(null), end = useRef(null), fileRef = useRef(null)

  const loadSessions = useCallback(async () => { try { setSessions(data(await api.get(`/copilot/sessions/${projectId}`))) } catch { /* optional */ } }, [projectId])
  useEffect(() => { loadSessions() }, [loadSessions])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [turns])

  const patch = (id, fn) => setTurns(ts => ts.map(t => (t.id === id ? fn(t) : t)))
  const openSession = async (id) => {
    if (!id) { setSessionId(null); setTurns([]); return }
    try {
      const s = data(await api.get(`/copilot/sessions/${projectId}/${id}`)); setSessionId(s.id)
      const out = []; for (let i = 0; i < s.messages.length; i += 2) out.push({ id: `h${i}`, user: s.messages[i]?.content, events: [], result: { answer: s.messages[i + 1]?.content || '', changes: [] }, running: false })
      setTurns(out)
    } catch { /* ignore */ }
  }
  const addFiles = async (fileList) => {
    const files = [...(fileList || [])].filter(f => f && /^image\//i.test(f.type || ''))
    if (!files.length) return
    setShotErr('')
    const next = shots.slice()
    for (const f of files) {
      if (next.length >= MAX_SHOTS) { setShotErr(`Max ${MAX_SHOTS} screenshots per message.`); break }
      if (!IMG_TYPES.includes(f.type)) { setShotErr('Only PNG, JPEG, WebP or GIF images are supported.'); continue }
      try {
        const dataUrl = await shrinkShot(await readAsDataUrl(f))
        if (shotBytes(dataUrl) > SHOT_BYTES) { setShotErr(`${f.name || 'That image'} is too large (max 2 MB). Try a smaller screenshot.`); continue }
        next.push({ name: (f.name || `screenshot-${next.length + 1}.png`).slice(0, 60), dataUrl })
      } catch (e) { setShotErr(e.message) }
    }
    setShots(next)
  }
  const onPaste = (e) => {
    const files = [...(e.clipboardData?.items || [])].filter(it => it.kind === 'file' && /^image\//i.test(it.type)).map(it => it.getAsFile()).filter(Boolean)
    if (files.length) { e.preventDefault(); addFiles(files) }
  }
  const send = async (text) => {
    const message = (text ?? input).trim()
    const attached = text === undefined ? shots : []       // starter buttons ignore attached screenshots
    if ((!message && !attached.length) || running) return
    const id = `t${Date.now()}`
    setInput(''); setShots([]); setShotErr(''); setRunning(true)
    setTurns(ts => [...ts, { id, user: message || 'Look at the attached screenshot', shots: attached.map(s => ({ name: s.name, dataUrl: s.dataUrl })), events: [], result: null, running: true, mode }])
    ctrl.current = new AbortController()
    let token = null; try { token = localStorage.getItem('mp_token') } catch {}
    try {
      const body = { projectId, message, sessionId, mode, currentFile: activeFile || undefined, ...(attached.length ? { images: attached.map(s => ({ name: s.name, dataUrl: s.dataUrl })) } : {}) }
      const result = await runCopilotStream({ body, token, signal: ctrl.current.signal, onEvent: (e) => patch(id, t => ({ ...t, events: [...t.events, e] })) })
      setSessionId(result.sessionId); patch(id, t => ({ ...t, result, running: false }))
      if (result.mode === 'auto' && result.changes.length) onFilesChanged?.(result.changes.map(c => c.path))
      loadSessions()
    } catch (e) { patch(id, t => ({ ...t, running: false, result: { answer: ctrl.current?.signal.aborted ? 'Stopped.' : `Something went wrong: ${e.message}`, changes: [] } })) } finally { setRunning(false) }
  }
  // a task typed on the Home screen: send it, or keep it in the box if a run is already going
  useEffect(() => {
    if (!initialPrompt) return
    onConsumedPrompt?.()
    if (running) setInput(initialPrompt)
    else send(initialPrompt)
  }, [initialPrompt])

  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); toast.success('Copied') } catch { toast.error('Could not copy') }
  }
  const exportChat = () => {
    const md = turns.map(t => `## You\n\n${t.user}\n\n## Copilot\n\n${t.result?.answer || ''}\n`).join('\n')
    const url = URL.createObjectURL(new Blob([`# ${projectName || 'Project'} - Copilot conversation\n\n${md}`], { type: 'text/markdown' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: 'copilot-conversation.md' })
    a.click()
    URL.revokeObjectURL(url)
  }

  const undoMemory = async (m) => { try { await api.delete(`/copilot/memory/${projectId}/${m.scope}/${m.id}`) ; patch(m.turn, t => ({ ...t, events: t.events.filter(e => !(e.type === 'memory' && e.saved?.some(s => s.id === m.id))) })) } catch { /* ignore */ } }

  return (
    <div className="cp">
      <div className="cp-top">
        <div className="cp-title"><strong>Copilot</strong><span>{projectName}</span></div>
        <div className="cp-top-r">
          <select value={sessionId || ''} onChange={e => openSession(e.target.value)} aria-label="Conversation"><option value="">New conversation</option>{sessions.map(s => <option key={s.id} value={s.id}>{s.title || s.id} ({s.turns})</option>)}</select>
          <div className="cp-mode" role="group" aria-label="Mode"><button className={mode === 'review' ? 'on' : ''} onClick={() => setMode('review')} title="Edits are staged as diffs you approve">Review</button><button className={mode === 'auto' ? 'on' : ''} onClick={() => setMode('auto')} title="Edits are written to disk and tests may run (with undo)">Auto</button></div>
          <button className="cp-ib" onClick={exportChat} disabled={!turns.length} title="Download this conversation as Markdown"><Download size={13} /> Export</button>
          <button className="cp-ib" onClick={() => setDrawer(d => d === 'skills' ? null : 'skills')} aria-pressed={drawer === 'skills'}><Puzzle size={13} /> Skills</button>
          <button className="cp-ib" onClick={() => setDrawer(d => d === 'memory' ? null : 'memory')} aria-pressed={drawer === 'memory'}><Brain size={13} /> Memory</button>
          <button className="cp-ib" onClick={() => setDrawer(d => d === 'n8n' ? null : 'n8n')} aria-pressed={drawer === 'n8n'}><Zap size={13} /> Automations</button>
        </div>
      </div>
      <div className="cp-body">
        <div className="cp-main">
          <div className="cp-scroll">
            {!turns.length && <div className="cp-empty"><h3>What should we work on?</h3><p>I read your real files, think it through, make small edits, check them and tell you honestly what I verified. {mode === 'review' ? 'In Review mode nothing is written until you approve the diff.' : 'In Auto mode edits are written right away and can run your tests (undo available).'}</p>
              <div className="cp-starters">{STARTERS.map(s => <button key={s} onClick={() => send(s)}>{s}</button>)}</div></div>}
            {turns.map(t => (
              <div key={t.id} className="cp-turn">
                <div className="cp-user">{t.user}{t.shots?.length > 0 && <span className="cp-user-shots">{t.shots.map((s, i) => <img key={i} src={s.dataUrl} alt={s.name} title={s.name} />)}</span>}</div>
                {(t.events.length > 0 || t.running) && <Steps events={t.events} live={t.running} />}
                {t.events.filter(e => e.type === 'memory').flatMap(e => e.saved).map(m => <span key={m.id} className="cp-chip"><Brain size={12} /> Remembered: {m.text} <button onClick={() => undoMemory({ ...m, turn: t.id })} aria-label="Forget this"><X size={13} /></button></span>)}
                {t.result && <div className="cp-answer"><Md text={t.result.answer} /><button type="button" className="cp-copy" onClick={() => copy(t.result.answer)}><Copy size={12} /> Copy answer</button>{t.result.asked && <p className="cp-note">Reply below to continue.</p>}</div>}
                {t.result?.changes?.length > 0 && <Changes turn={t} projectId={projectId} onApplied={onFilesChanged} />}
                {t.result?.usage && <p className="cp-meta">{t.result.usage.steps} step{t.result.usage.steps === 1 ? '' : 's'} · {t.result.usage.tools} tool call{t.result.usage.tools === 1 ? '' : 's'} · {Math.round(t.result.usage.ms / 1000)}s{t.result.usage.model ? ` · ${t.result.usage.model}` : ''}</p>}
              </div>
            ))}
            <div ref={end} />
          </div>
          <form className="cp-input" onSubmit={e => { e.preventDefault(); send() }} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files) }}>
            {shots.length > 0 && <div className="cp-shots" aria-label="Attached screenshots">{shots.map((s, i) => <span key={i} className="cp-shot"><img src={s.dataUrl} alt={s.name} title={s.name} /><button type="button" onClick={() => setShots(list => list.filter((_, j) => j !== i))} aria-label={`Remove ${s.name}`}><X size={13} /></button></span>)}</div>}
            {shotErr && <p className="cp-warn cp-shot-err">{shotErr}</p>}
            {activeFile && <span className="cp-file" title={activeFile}><FileText size={12} /> {activeFile.split(/[\\/]/).pop()}</span>}
            <button type="button" className="cp-attach" onClick={() => fileRef.current?.click()} title="Attach a screenshot — or just paste it with Ctrl+V. A vision model reads it." aria-label="Attach screenshot"><Paperclip size={16} /></button>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onChange={e => { addFiles(e.target.files); e.target.value = '' }} />
            <textarea value={input} rows={2} placeholder="Ask, or describe a change. Paste a screenshot with Ctrl+V. Use @file to point at a file. Enter to send, Shift+Enter for a new line." onChange={e => setInput(e.target.value)} onPaste={onPaste} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} />
            {running ? <button type="button" className="cp-stop" onClick={() => ctrl.current?.abort()}>Stop</button> : <button className="cp-primary" disabled={!input.trim() && !shots.length}>Send</button>}
          </form>
        </div>
        {drawer && <Drawer key={drawer} kind={drawer} projectId={projectId} onClose={() => setDrawer(null)} />}
      </div>
    </div>
  )
}
