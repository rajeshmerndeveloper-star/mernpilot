import { createElement } from 'react'
// LearnMode.jsx — understand an unfamiliar codebase/domain fast (Phase 3)
import { Map as MapIcon, Lightbulb, Route, GraduationCap, Monitor, Circle, Signpost, Shield, Cog, Wrench, Database } from 'lucide-react'
import { useState, useEffect, useCallback, useMemo } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import Md from '../common/Md'
import '../taskmode/TaskMode.css'
import './LearnMode.css'

const TABS = [
  { id: 'brief',   icon: MapIcon, label: 'Briefing' },
  { id: 'explain', icon: Lightbulb, label: 'Explain' },
  { id: 'trace',   icon: Route, label: 'Trace a flow' },
  { id: 'quiz',    icon: GraduationCap, label: 'Quiz me' },
]
const ROLE_ICON = { ui: Monitor, route: Signpost, middleware: Shield, controller: Cog, service: Wrench, model: Database }
const LONG = { timeout: 180000 }

function FileLink({ rel, onOpen, root }) {
  return <button className="lm-file" onClick={() => onOpen(rel)} title="Open in editor">{rel}</button>
}

export default function LearnMode({ projectId, projectPath, activeFilePath, onOpenFile }) {
  const [tab, setTab] = useState('brief')
  const [facts, setFacts] = useState(null)
  const [factsErr, setFactsErr] = useState('')
  // facts.files carries the scanner's own absolute paths, so tabs match the explorer on Windows and Linux alike
  const open = useCallback((rel) => { const f = facts?.files.find(x => x.rel === rel); onOpenFile?.(f?.path || rel) }, [onOpenFile, facts])

  useEffect(() => {
    setFacts(null); setFactsErr('')
    api.get(`/learn/facts/${projectId}`).then(r => setFacts(r.data.data)).catch(e => setFactsErr(e.response?.data?.message || 'Could not scan the project'))
  }, [projectId])

  return (
    <div className="lm">
      <nav className="lm-tabs">
        {TABS.map(t => <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}><t.icon size={14} />{t.label}</button>)}
        <span className="lm-tip">Answers are grounded in your scanned code. If the code doesn't show it, it says so.</span>
      </nav>
      <div className="lm-body">
        {factsErr && <div className="tm-error">{factsErr}</div>}
        {!facts && !factsErr && <div className="tm-working"><span className="tm-spin" />Scanning the project…</div>}
        {facts && tab === 'brief' && <Briefing projectId={projectId} facts={facts} open={open} />}
        {facts && tab === 'explain' && <Explain projectId={projectId} facts={facts} activeFilePath={activeFilePath} open={open} />}
        {facts && tab === 'trace' && <Trace projectId={projectId} facts={facts} open={open} />}
        {facts && tab === 'quiz' && <Quiz projectId={projectId} />}
      </div>
    </div>
  )
}

// ── Briefing ─────────────────────────────────────────────────────
function Briefing({ projectId, facts, open }) {
  const [doc, setDoc] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.get(`/learn/briefing/${projectId}`).then(r => setDoc(r.data.data)).catch(() => {}) }, [projectId])
  const generate = async () => {
    setBusy(true)
    try { const r = await api.post('/learn/briefing', { projectId }, LONG); setDoc(r.data.data) }
    catch (e) { toast.error(e.response?.data?.message || 'Could not generate the briefing') }
    setBusy(false)
  }
  const c = facts.counts
  return (
    <div className="lm-grid">
      <div className="lm-col">
        <div className="lm-card">
          <div className="lm-card-h">Stack</div>
          <div className="lm-chips">{facts.stack.length ? facts.stack.map(s => <span key={s}>{s}</span>) : <em>not detected</em>}</div>
          <div className="lm-stats">
            {[['files', c.files], ['routes', c.routes], ['controllers', c.controllers], ['models', c.models], ['pages', c.pages]].map(([k, v]) => <div key={k}><b>{v}</b><small>{k}</small></div>)}
          </div>
          {facts.scripts.map(s => <div key={s.dir} className="lm-scripts"><b>{s.dir}</b>{s.scripts.map(x => <code key={x}>{x}</code>)}</div>)}
        </div>

        <div className="lm-card">
          <div className="lm-card-h">Read in this order</div>
          <ol className="lm-order">{facts.readingOrder.map(o => (
            <li key={o.file}><FileLink rel={o.file} onOpen={open} /><small>{o.why}</small></li>))}
          </ol>
        </div>

        <div className="lm-card">
          <div className="lm-card-h">Data model ({facts.models.length})</div>
          {facts.models.length === 0 && <em className="lm-dim">No Mongoose models detected.</em>}
          {facts.models.map(m => <div key={m.name} className="lm-model"><b>{m.name}</b><small>{m.fields.join('  ·  ') || 'fields not detected'}</small></div>)}
        </div>
      </div>

      <div className="lm-col wide">
        <div className="lm-card">
          <div className="lm-card-h">
            New-joiner briefing
            <button className="tm-primary sm" onClick={generate} disabled={busy}>{busy ? 'Writing…' : doc?.markdown ? 'Regenerate' : 'Generate'}</button>
          </div>
          {busy && <div className="tm-working"><span className="tm-spin" />Reading entry points, endpoints and models… this takes up to a minute.</div>}
          {doc?.markdown ? <><Md text={doc.markdown} /><p className="lm-dim">Generated {new Date(doc.generatedAt).toLocaleString()} from {doc.filesCount} files. The AI may misread the business purpose — verify with your team.</p></>
            : !busy && <p className="lm-dim">Generates: what the app does, main flows, data model in business words, how to run it, and the questions you should ask your team on day one.</p>}
        </div>
        <div className="lm-card">
          <div className="lm-card-h">Endpoints ({facts.endpoints.length})</div>
          <div className="lm-eps">
            {facts.endpoints.map((e, i) => (
              <div key={i} className="lm-ep">
                <span className={`m m-${e.method}`}>{e.method}</span><code>{e.path}</code>
                <FileLink rel={e.file} onOpen={open} />
                {e.callers.length > 0 && <small>← {e.callers.map(x => x.split('/').pop()).join(', ')}</small>}
              </div>))}
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Explain ──────────────────────────────────────────────────────
function Explain({ projectId, facts, activeFilePath, open }) {
  const [q, setQ] = useState('')
  const [file, setFile] = useState(null)       // {path, rel}
  const [snippet, setSnippet] = useState('')
  const [level, setLevel] = useState('simple')
  const [out, setOut] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!activeFilePath || file) return
    const hit = facts.files.find(f => f.path === activeFilePath)
    if (hit) setFile(hit)
  }, [activeFilePath, facts, file])

  const list = useMemo(() => facts.files.filter(f => !q || f.rel.toLowerCase().includes(q.toLowerCase())).slice(0, 60), [facts, q])
  const run = async () => {
    if (!file && !snippet.trim()) return toast.error('Pick a file or paste code')
    setBusy(true); setOut('')
    try { const r = await api.post('/learn/explain', { projectId, filePath: file?.path, snippet: snippet.trim() || undefined, level }, LONG); setOut(r.data.data.markdown) }
    catch (e) { toast.error(e.response?.data?.message || 'Could not explain') }
    setBusy(false)
  }
  return (
    <div className="lm-grid">
      <div className="lm-col">
        <div className="lm-card">
          <div className="lm-card-h">1 · Pick a file</div>
          <input className="lm-input" placeholder="Search files…" value={q} onChange={e => setQ(e.target.value)} />
          <div className="lm-files">{list.map(f => (
            <button key={f.path} className={file?.path === f.path ? 'on' : ''} onClick={() => setFile(f)}><i>{f.type}</i>{f.rel}</button>))}</div>
        </div>
      </div>
      <div className="lm-col wide">
        <div className="lm-card">
          <div className="lm-card-h">2 · How deep?</div>
          <div className="lm-seg">{[['simple', 'Simple', 'new to the domain'], ['standard', 'Standard', 'normal walkthrough'], ['deep', 'Deep', 'edge cases & risks']].map(([k, l, d]) =>
            <button key={k} className={level === k ? 'on' : ''} onClick={() => setLevel(k)}><b>{l}</b><small>{d}</small></button>)}</div>
          <div className="lm-picked">{file ? <>Explaining <FileLink rel={file.rel} onOpen={open} /></> : <em className="lm-dim">No file picked</em>}</div>
          <textarea className="lm-input" rows={3} value={snippet} onChange={e => setSnippet(e.target.value)} placeholder="Optional: paste just the part you don't understand (overrides the whole file)" />
          <button className="tm-primary" onClick={run} disabled={busy}>{busy ? 'Thinking…' : 'Explain it'}</button>
        </div>
        {busy && <div className="tm-working"><span className="tm-spin" />Reading the file and what it connects to…</div>}
        {out && <div className="lm-card"><Md text={out} /></div>}
      </div>
    </div>
  )
}

// ── Trace ────────────────────────────────────────────────────────
function Trace({ projectId, facts, open }) {
  const [query, setQuery] = useState('')
  const [res, setRes] = useState(null)
  const [busy, setBusy] = useState(false)
  const run = async (text) => {
    const qq = text ?? query
    if (qq.trim().length < 3) return toast.error('Ask e.g. "what happens when a user logs in?"')
    setQuery(qq); setBusy(true); setRes(null)
    try { const r = await api.post('/learn/trace', { projectId, query: qq }, LONG); setRes(r.data.data) }
    catch (e) { toast.error(e.response?.data?.message || 'Trace failed') }
    setBusy(false)
  }
  const ideas = facts.endpoints.slice(0, 6).map(e => `${e.method} ${e.path}`)
  return (
    <div className="lm-single">
      <div className="lm-card">
        <div className="lm-card-h">Ask how something works</div>
        <div className="lm-row">
          <input className="lm-input" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => e.key === 'Enter' && run()}
            placeholder='e.g. "what happens when a user logs in?" or "POST /api/orders"' />
          <button className="tm-primary" onClick={() => run()} disabled={busy}>{busy ? '…' : 'Trace'}</button>
        </div>
        {ideas.length > 0 && <div className="lm-chips click">{ideas.map(i => <button key={i} onClick={() => run(`what happens on ${i}`)}>{i}</button>)}</div>}
      </div>
      {busy && <div className="tm-working"><span className="tm-spin" />Following the code from UI to database…</div>}
      {res && !res.found && <div className="tm-error">No endpoint or file matched that. Try a feature word that appears in file names or URLs (e.g. “login”, “student”, “payment”).</div>}
      {res?.chains?.map((c, i) => (
        <div key={i} className="lm-card">
          <div className="lm-card-h"><code>{c.endpoint}</code></div>
          <div className="lm-chain">{c.steps.map((s, j) => (
            <div key={j} className={`lm-step r-${s.role}`}>
              <span className="lm-ic">{createElement(ROLE_ICON[s.role] || Circle, { size: 14 })}</span>
              <div><small>{s.role}</small><FileLink rel={s.file} onOpen={open} />{s.detail && <em>{s.detail}</em>}</div>
            </div>))}
          </div>
        </div>))}
      {res?.narrative && <div className="lm-card"><Md text={res.narrative} /></div>}
    </div>
  )
}

// ── Quiz ─────────────────────────────────────────────────────────
function Quiz({ projectId }) {
  const [topic, setTopic] = useState('')
  const [qs, setQs] = useState(null)
  const [i, setI] = useState(0)
  const [picked, setPicked] = useState(null)
  const [score, setScore] = useState(0)
  const [busy, setBusy] = useState(false)

  const start = async () => {
    setBusy(true); setQs(null); setI(0); setPicked(null); setScore(0)
    try { const r = await api.post('/learn/quiz', { projectId, topic, count: 6 }, LONG); setQs(r.data.data.questions) }
    catch (e) { toast.error(e.response?.data?.message || 'Could not make a quiz') }
    setBusy(false)
  }
  const choose = (id) => { if (picked) return; setPicked(id); if (id === qs[i].answer) setScore(s => s + 1) }
  const done = qs && i >= qs.length
  const q = qs && qs[i]
  return (
    <div className="lm-single">
      <div className="lm-card">
        <div className="lm-card-h">Check that you really understand it</div>
        <div className="lm-row">
          <input className="lm-input" value={topic} onChange={e => setTopic(e.target.value)} placeholder='Topic (optional) — e.g. "login", "orders", or leave empty for the whole project' />
          <button className="tm-primary" onClick={start} disabled={busy}>{busy ? 'Writing questions…' : qs ? 'New quiz' : 'Start'}</button>
        </div>
      </div>
      {q && !done && (
        <div className="lm-card">
          <div className="lm-card-h">Question {i + 1} / {qs.length}<small>score {score}</small></div>
          <p className="lm-q">{q.question}</p>
          <div className="lm-opts">{q.options.map(o => (
            <button key={o.id} disabled={!!picked}
              className={picked ? (o.id === q.answer ? 'right' : o.id === picked ? 'wrong' : '') : ''} onClick={() => choose(o.id)}>
              <b>{o.id}</b>{o.text}</button>))}
          </div>
          {picked && <div className="lm-why"><b>{picked === q.answer ? 'Correct.' : `The answer is ${q.answer}.`}</b> {q.why}
            <div><button className="tm-primary sm" onClick={() => { setI(i + 1); setPicked(null) }}>{i + 1 < qs.length ? 'Next →' : 'See result'}</button></div></div>}
        </div>
      )}
      {done && <div className="lm-card lm-result"><h3>{score} / {qs.length}</h3>
        <p>{score === qs.length ? 'You know this code. Go take the task.' : score >= qs.length / 2 ? 'Good start. Re-read the files in the explanations you missed, then retry.' : 'Use Briefing → Trace a flow first, then try again.'}</p></div>}
    </div>
  )
}
