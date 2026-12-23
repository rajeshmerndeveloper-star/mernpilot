// TeamPanel.jsx — team playbook + lead review of task reports (shared through git: <project>/.mernpilot/)
import { BookOpen, Brain, FileText, RefreshCw, X } from 'lucide-react'
import { useState, useEffect, useCallback } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import Md from '../common/Md'
import '../taskmode/TaskMode.css'
import '../learn/LearnMode.css'
import './TeamPanel.css'

const LONG = { timeout: 180000 }

export default function TeamPanel({ projectId }) {
  const [tab, setTab] = useState('playbook')
  return (
    <div className="lm">
      <nav className="lm-tabs">
        <button className={tab === 'playbook' ? 'on' : ''} onClick={() => setTab('playbook')}><BookOpen size={14} />Playbook</button>
        <button className={tab === 'memory' ? 'on' : ''} onClick={() => setTab('memory')}><Brain size={14} />Memory</button>
        <button className={tab === 'reports' ? 'on' : ''} onClick={() => setTab('reports')}><FileText size={14} />Reports & lead review</button>
        <span className="lm-tip">Shared with your team through git: commit the <code>.mernpilot/</code> folder.</span>
      </nav>
      <div className="lm-body">{tab === 'playbook' ? <Playbook projectId={projectId} /> : tab === 'memory' ? <Memory projectId={projectId} /> : <Reports projectId={projectId} />}</div>
    </div>
  )
}

function Playbook({ projectId }) {
  const [text, setText] = useState('')
  const [saved, setSaved] = useState('')
  const [starter, setStarter] = useState('')
  const [busy, setBusy] = useState(false)
  const [drafting, setDrafting] = useState(false)

  useEffect(() => {
    api.get(`/team/playbook/${projectId}`).then(r => { setText(r.data.data.content); setSaved(r.data.data.content); setStarter(r.data.data.starter) }).catch(() => {})
  }, [projectId])

  const save = async () => {
    setBusy(true)
    try { const r = await api.put('/team/playbook', { projectId, content: text }); setSaved(text); toast.success(r.data.message) }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save') }
    setBusy(false)
  }
  const draft = async () => {
    if (text.trim() && !confirm('Replace the editor content with an AI draft? (Nothing is saved until you press Save.)')) return
    setDrafting(true)
    try { const r = await api.post('/team/playbook/draft', { projectId }, LONG); setText(r.data.data.markdown) }
    catch (e) { toast.error(e.response?.data?.message || 'Could not draft') }
    setDrafting(false)
  }
  const dirty = text !== saved

  return (
    <div className="lm-grid tp-grid">
      <div className="lm-col wide">
        <div className="lm-card">
          <div className="lm-card-h">Team playbook {dirty && <small>· unsaved changes</small>}
            <span className="tp-btns">
              <button className="tm-ghost" onClick={() => setText(starter)} disabled={drafting}>Use starter</button>
              <button className="tm-ghost" onClick={draft} disabled={drafting}>{drafting ? 'Reading code…' : 'Draft from my code'}</button>
              <button className="tm-primary sm" onClick={save} disabled={busy || !dirty}>Save</button>
            </span>
          </div>
          <textarea className="tp-editor" value={text} onChange={e => setText(e.target.value)} spellCheck={false}
            placeholder={'Write the rules your team follows — short, one line each.\n\nOr press “Draft from my code” and edit what the AI found.'} />
        </div>
      </div>
      <div className="lm-col">
        <div className="lm-card">
          <div className="lm-card-h">What it does</div>
          <p className="lm-dim">Every task gets this playbook. The <b>Architect</b> plans with it, the <b>Developer</b> writes code that follows it, and the <b>Reviewer</b> reports violations as issues.</p>
          <p className="lm-dim">It is saved to <code>.mernpilot/playbook.md</code>. Commit it and every teammate (and every junior) gets the same standards.</p>
          <p className="lm-dim">Rules marked <b>(observed)</b> came from your code; <b>(suggested)</b> are good practice it did not find. Delete what your team doesn't agree with.</p>
        </div>
      </div>
    </div>
  )
}

function Reports({ projectId }) {
  const [list, setList] = useState([])
  const [sel, setSel] = useState(null)
  const [doc, setDoc] = useState('')
  const [verdict, setVerdict] = useState('Approved')
  const [comment, setComment] = useState('')
  const [reviewer, setReviewer] = useState(() => { try { return localStorage.getItem('mp.reviewer') || '' } catch { return '' } })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try { const r = await api.get(`/team/reports/${projectId}`); setList(r.data.data) } catch {}
  }, [projectId])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!sel) return setDoc('')
    api.get(`/team/reports/${projectId}/${encodeURIComponent(sel)}`).then(r => setDoc(r.data.data.markdown)).catch(() => setDoc('Could not read this report.'))
  }, [sel, projectId])

  const submit = async () => {
    if (!comment.trim() && verdict !== 'Approved') return toast.error('Say what should change')
    setBusy(true)
    try {
      try { localStorage.setItem('mp.reviewer', reviewer) } catch {}
      const r = await api.post('/team/reports/review', { projectId, name: sel, verdict, comment, reviewer })
      setDoc(r.data.data.markdown); setComment(''); load(); toast.success('Review written into the report file — commit it')
    } catch (e) { toast.error(e.response?.data?.message || 'Could not add the review') }
    setBusy(false)
  }

  return (
    <div className="lm-grid">
      <div className="lm-col">
        <div className="lm-card">
          <div className="lm-card-h">Reports ({list.length})<button className="tm-ghost" onClick={load} aria-label="Refresh"><RefreshCw size={13} /></button></div>
          {list.length === 0 && <p className="lm-dim">None yet. In Task Mode press <b>Save for lead review</b>, commit and push; your lead pulls and reviews here.</p>}
          <div className="lm-files">{list.map(r => (
            <button key={r.name} className={sel === r.name ? 'on' : ''} onClick={() => setSel(r.name)}>
              <i className={`tp-v ${r.verdict ? r.verdict.split(' ')[0].toLowerCase() : 'none'}`}>{r.verdict || 'to review'}</i>{r.title}</button>))}
          </div>
        </div>
      </div>
      <div className="lm-col wide">
        {!sel && <div className="lm-card"><p className="lm-dim">Pick a report to read the task, the diff, the AI review, test results and the junior's comprehension-check score.</p></div>}
        {sel && <>
          <div className="lm-card tp-doc"><Md text={doc} /></div>
          <div className="lm-card">
            <div className="lm-card-h">Your review</div>
            <div className="lm-seg">{['Approved', 'Changes requested', 'Rejected'].map(v => <button key={v} className={verdict === v ? 'on' : ''} onClick={() => setVerdict(v)}><b>{v}</b></button>)}</div>
            <input className="lm-input" value={reviewer} onChange={e => setReviewer(e.target.value)} placeholder="Your name" />
            <textarea className="lm-input" rows={3} value={comment} onChange={e => setComment(e.target.value)} placeholder="What should the developer know or change?" />
            <button className="tm-primary" onClick={submit} disabled={busy}>Add review to report</button>
          </div>
        </>}
      </div>
    </div>
  )
}

// ── Project memory: what the team decided / learned. The AI reads it on every task and chat. ──
const KIND_HELP = { decision: 'We chose X', rule: 'Always / never do X', gotcha: 'Careful: X breaks if…' }
function Memory({ projectId }) {
  const [entries, setEntries] = useState(null)
  const [kind, setKind] = useState('decision')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [showAuto, setShowAuto] = useState(false)

  const load = useCallback(() => api.get(`/team/memory/${projectId}`).then(r => setEntries(r.data.data.entries)).catch(() => setEntries([])), [projectId])
  useEffect(() => { load() }, [load])

  const add = async () => {
    if (text.trim().length < 3) return
    setBusy(true)
    try { const r = await api.post('/team/memory', { projectId, kind, text }); toast.success(r.data.message); setText(''); load() }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save') }
    setBusy(false)
  }
  const remove = async (id) => {
    try { await api.post('/team/memory/remove', { projectId, id }); setEntries(es => es.filter(e => e.id !== id)) }
    catch (e) { toast.error(e.response?.data?.message || 'Could not remove') }
  }
  const people = (entries || []).filter(e => !e.auto), auto = (entries || []).filter(e => e.auto)

  return (
    <div className="lm-grid tp-grid">
      <div className="lm-col wide">
        <div className="lm-card">
          <div className="lm-card-h">Project memory <small>· the AI reads this on every task and chat</small></div>
          <p className="lm-hint">Write what you do not want to explain twice: decisions, rules and traps of this project. Short sentences. Commit <code>.mernpilot/memory.md</code> to share it.</p>
          <div className="mem-add">
            <select value={kind} onChange={e => setKind(e.target.value)} aria-label="Kind of note">
              {Object.keys(KIND_HELP).map(k => <option key={k} value={k}>{k}</option>)}
            </select>
            <input value={text} maxLength={300} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()}
              placeholder={`e.g. ${kind === 'decision' ? 'We store money in paise as integers' : kind === 'rule' ? 'Never return the password hash from any API' : 'The orders collection has a unique index on invoiceNo'}`} />
            <button className="tm-primary sm" onClick={add} disabled={busy || text.trim().length < 3}>Remember</button>
          </div>
          {entries === null && <p className="lm-hint">Loading…</p>}
          {entries && people.length === 0 && <p className="lm-hint">Nothing yet. After your first Task Mode task, a one-line record appears below automatically.</p>}
          <ul className="mem-list">
            {people.map(e => (
              <li key={e.id}><span className={`mem-kind k-${e.kind}`}>{e.kind}</span><span className="mem-text">{e.text}</span><time>{e.date}</time>
                <button className="mem-x" aria-label={`Remove: ${e.text}`} onClick={() => remove(e.id)}><X size={13} /></button></li>
            ))}
          </ul>
          {auto.length > 0 && <>
            <button className="tm-ghost" onClick={() => setShowAuto(v => !v)}>{showAuto ? 'Hide' : 'Show'} {auto.length} finished-task record{auto.length > 1 ? 's' : ''}</button>
            {showAuto && <ul className="mem-list auto">{auto.map(e => (
              <li key={e.id}><span className="mem-kind k-done">task</span><span className="mem-text">{e.text}</span><time>{e.date}</time>
                <button className="mem-x" aria-label="Remove record" onClick={() => remove(e.id)}><X size={13} /></button></li>))}</ul>}
          </>}
        </div>
      </div>
    </div>
  )
}
