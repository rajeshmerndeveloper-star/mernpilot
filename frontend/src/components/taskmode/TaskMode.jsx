// TaskMode.jsx — office task → 6-role pipeline with approval gates (Phase 2)
import { Compass, DraftingCompass, Code2, Search, FlaskConical, Target, Check, X, Download, Save, Play, Lock, GraduationCap, RotateCcw, Wrench, Undo2 } from 'lucide-react'
import { useState, useEffect, useRef, useCallback } from 'react'
import api from '../../services/api'
import Recipes from './Recipes'
import LivePanel from './LivePanel'
import toast from 'react-hot-toast'
import Md from '../common/Md'
import './TaskMode.css'
import Diff from '../common/Diff'

const STAGES = [
  { key: 'analyst',   icon: Compass, label: 'Analyst',   hint: 'Understands the task, asks what is unclear' },
  { key: 'architect', icon: DraftingCompass, label: 'Architect', hint: 'Plans which files change and why' },
  { key: 'developer', icon: Code2, label: 'Developer', hint: 'Writes the change (nothing saved yet)' },
  { key: 'reviewer',  icon: Search, label: 'Reviewer',  hint: 'Reviews the diff — your approval gate' },
  { key: 'tester',    icon: FlaskConical, label: 'Tester',    hint: 'Applies, runs checks, auto-fixes failures' },
  { key: 'lead',      icon: Target, label: 'Tech Lead', hint: 'Summary, manager update, what to learn' },
]
const WORKING = {
  analyst: 'Analyst is reading the task…', architect: 'Architect is planning the change…',
  developer: 'Developer is writing the change…', reviewer: 'Reviewer is checking the diff…',
  tester: 'Tester is applying the change and running checks…', lead: 'Tech Lead is writing the summary…',
}

// Junior mode: prove you understand the diff before it can be applied
function CheckCard({ check, busy, onSubmit }) {
  const [ans, setAns] = useState({})
  const res = check.lastResult
  const all = check.questions.every((_, i) => ans[i])
  return (
    <div className={`tm-check-card ${check.passed ? 'pass' : ''}`}>
      <h4>Understand it before you apply it {check.passed && <span className="ok">· passed {check.score}/{check.questions.length}</span>}</h4>
      {!check.passed && <p className="tm-hint">Answer from the diff above. You need {Math.ceil(check.questions.length * 2 / 3)} of {check.questions.length} to unlock “Approve & apply”.</p>}
      {check.questions.map((q, i) => (
        <div key={i} className="tm-q">
          <p><b>{i + 1}.</b> {q.question}</p>
          <div className="tm-opts">{q.options.map(o => {
            const r = res?.[i]
            const cls = r ? (o.id === r.answer ? 'right' : o.id === r.picked ? 'wrong' : '') : ''
            return <button key={o.id} disabled={check.passed || busy} className={`${ans[i] === o.id ? 'sel' : ''} ${cls}`} onClick={() => setAns(a => ({ ...a, [i]: o.id }))}><b>{o.id}</b>{o.text}</button>
          })}</div>
          {res?.[i] && <p className={`tm-why ${res[i].correct ? 'ok' : 'bad'}`}>{res[i].correct ? <Check size={13} /> : <X size={13} />} {res[i].why}</p>}
        </div>
      ))}
      {!check.passed && <button className="tm-primary sm" disabled={busy || !all} onClick={() => onSubmit(check.questions.map((_, i) => ans[i]))}>
        {check.attempts ? 'Check again' : 'Check my answers'}</button>}
      {check.attempts > 0 && !check.passed && <span className="tm-hint"> Attempt {check.attempts}: {check.score}/{check.questions.length} — read the explanations, re-read the diff, try again.</span>}
    </div>
  )
}

function TestRuns({ runs }) {
  if (!runs?.length) return null
  return (
    <div className="tm-section">
      <h4>Verification {runs.length > 1 && <small>({runs.length} runs — failures were auto-fixed)</small>}</h4>
      {runs.map(r => (
        <div key={r.attempt} className={`tm-run ${r.passed ? 'ok' : 'bad'}`}>
          <div className="tm-run-head">Run #{r.attempt} · {r.passed ? 'PASSED' : 'FAILED'} · {(r.ms / 1000).toFixed(1)}s</div>
          {r.checks.map((c, i) => (
            <details key={i} open={!c.passed}>
              <summary><span className={c.passed ? 'ok' : 'bad'}>{c.skipped ? '–' : c.passed ? <Check size={13} /> : <X size={13} />}</span> {c.name}</summary>
              <pre>{c.output}</pre>
            </details>
          ))}
        </div>
      ))}
    </div>
  )
}

export default function TaskMode({ projectId, onFilesChanged }) {
  const [tasks, setTasks] = useState([])
  const [sel, setSel] = useState(null)       // selected task id
  const [task, setTask] = useState(null)
  const [view, setView] = useState('analyst')
  const [desc, setDesc] = useState('')
  const [withTests, setWithTests] = useState(false)
  const [junior, setJunior] = useState(() => { try { return localStorage.getItem('mp.junior') === '1' } catch { return false } })
  const [fb, setFb] = useState('')
  const [busy, setBusy] = useState(false)
  const [sugg, setSugg] = useState(null)         // null = loading, [] = nothing found
  const [refining, setRefining] = useState(false)
  const [refinedFiles, setRefinedFiles] = useState([])
  const descRef = useRef(null)

  useEffect(() => {
    let live = true
    api.get(`/ai/suggest/${projectId}`).then(r => live && setSugg(r.data.data.suggestions || [])).catch(() => live && setSugg([]))
    return () => { live = false }
  }, [projectId])

  const useSuggestion = (s) => { setDesc(s.prompt); setRefinedFiles(s.files || []); descRef.current?.focus() }
  // "I don't know what to type": turn a vague request into a precise task that names the real files
  const refine = async () => {
    if (desc.trim().length < 3 || refining) return
    setRefining(true)
    try {
      const { data } = await api.post('/ai/refine-task', { projectId, text: desc }, { timeout: 120000 })
      setDesc(`${data.data.title}\n\n${data.data.description}`); setRefinedFiles(data.data.files || [])
    } catch (e) { toast.error(e.response?.data?.message || 'Could not refine the request') }
    finally { setRefining(false) }
  }
  const lastStage = useRef(null)

  const loadList = useCallback(async () => {
    try { const r = await api.get('/tasks', { params: { projectId } }); setTasks(r.data.data) } catch {}
  }, [projectId])
  const loadTask = useCallback(async (id) => {
    try { const r = await api.get(`/tasks/${id}`); setTask(r.data.data); return r.data.data } catch { return null }
  }, [])

  useEffect(() => { loadList() }, [loadList])
  useEffect(() => { setTask(null); lastStage.current = null; if (sel) loadTask(sel) }, [sel, loadTask])

  // poll while the pipeline is working
  useEffect(() => {
    if (!sel || !task) return
    if (task.status !== 'running' && !task.working) return
    const t = setInterval(async () => {
      const d = await loadTask(sel)
      if (d && d.status !== 'running') { loadList(); if (d.applied) onFilesChanged?.((d.changes || []).map(c => c.abs)) }
    }, 1500)
    return () => clearInterval(t)
  }, [sel, task?.status, task?.working, loadTask, loadList, onFilesChanged])

  // follow the active stage automatically
  useEffect(() => {
    if (!task) return
    const cur = task.stage === 'done' ? 'lead' : task.stage
    if (lastStage.current !== cur) { lastStage.current = cur; setView(cur === 'developer' ? 'reviewer' : cur) }
  }, [task?.stage])

  const create = async () => {
    if (desc.trim().length < 10) return toast.error('Describe the task in a sentence or two')
    setBusy(true)
    try {
      const r = await api.post('/tasks', { projectId, description: desc, writeTests: withTests, junior })
      setDesc(''); await loadList(); setSel(r.data.data._id)
    } catch (e) { toast.error(e.response?.data?.message || 'Could not start task') }
    setBusy(false)
  }

  const act = async (action, feedback, answers) => {
    setBusy(true)
    try {
      await api.post(`/tasks/${sel}/action`, { action, feedback, answers })
      setFb(''); await loadTask(sel); loadList()
    } catch (e) { toast.error(e.response?.data?.message || 'Action failed') }
    setBusy(false)
  }

  const downloadReport = async () => {
    try {
      const r = await api.get(`/tasks/${sel}/report`)
      const { markdown, filename } = r.data.data
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown' })); a.download = filename; a.click(); URL.revokeObjectURL(a.href)
    } catch (e) { toast.error(e.response?.data?.message || 'Could not build the report') }
  }
  const saveReport = async () => {
    try { const r = await api.post(`/tasks/${sel}/report/save`); toast.success(`Saved ${r.data.data.rel} — commit it so your lead can review`) }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save the report') }
  }
  const working = task && (task.status === 'running' || task.working)
  const gate = task?.status === 'awaiting_approval' ? task.stage : null
  const stageData = (k) => task?.stages?.[k]
  const stageState = (k) => {
    const s = stageData(k)?.status
    if (task?.stage === k && working) return 'running'
    if (task?.stage === k && task?.status === 'failed') return 'failed'
    if (s === 'done') return 'done'
    return task?.stage === k ? 'current' : 'idle'
  }
  const reportBtns = task?.changes?.length ? <>
    <button className="tm-ghost" onClick={downloadReport}><Download size={13} /> Report (.md)</button>
    <button className="tm-ghost" onClick={saveReport} title="Writes .mernpilot/reports/ in your project — commit it for lead review"><Save size={13} /> Save for lead review</button>
  </> : null
  const hasIssues = /\[(HIGH|MEDIUM)\]/i.test(task?.stages?.reviewer?.output || '')

  return (
    <div className="tm">
      {/* ── left: new task + history ── */}
      <aside className="tm-side">
        <div className="tm-new">
          <div className="tm-side-title">New task</div>
          <textarea ref={descRef} value={desc} onChange={e => setDesc(e.target.value)} rows={6}
            placeholder={'Paste the task exactly as your manager gave it.\n\ne.g. "Add pagination to the students list API and show page controls in the UI."'} />
          <button className="tm-ghost wide" onClick={refine} disabled={refining || desc.trim().length < 3}
            title="Rewrites your request into a precise task that names the real files, endpoints and acceptance criteria — edit it before starting">
            {refining ? 'Reading your project…' : 'Make my request precise'}</button>
          {refinedFiles.length > 0 && <p className="tm-hint">It will look at: {refinedFiles.slice(0, 6).map(f => <code key={f}>{f.split('/').pop()}</code>)}</p>}
          <label className="tm-check"><input type="checkbox" checked={withTests} onChange={e => setWithTests(e.target.checked)} />
            <span>Also write tests <small>(needs Jest in backend/)</small></span></label>
          <label className="tm-check"><input type="checkbox" checked={junior} onChange={e => { setJunior(e.target.checked); try { localStorage.setItem('mp.junior', e.target.checked ? '1' : '0') } catch {} }} />
            <span>Junior mode <small>(explains the change + quiz before apply)</small></span></label>
          <button className="tm-primary" onClick={create} disabled={busy}><Play size={13} /> Start task</button>
        </div>
        <div className="tm-side-title">Tasks</div>
        <div className="tm-list">
          {tasks.length === 0 && <p className="tm-empty">No tasks yet.</p>}
          {tasks.map(t => (
            <button key={t._id} className={`tm-item ${sel === t._id ? 'active' : ''}`} onClick={() => setSel(t._id)}>
              <span className={`tm-dot s-${t.status}`} />
              <span className="tm-item-main"><b>{t.title}</b><small>{t.status.replace('_', ' ')} · {t.stage}</small></span>
              {t.officeMode && <span title="Office Mode"><Lock size={11} /></span>}
            </button>
          ))}
        </div>
      </aside>

      {/* ── right: pipeline ── */}
      <section className="tm-main">
        {!task && <div className="tm-hero">
          <h2>Task Mode</h2>
          <p>Give it the task. It goes through <b>Analyst → Architect → Developer → Reviewer → Tester → Tech Lead</b>.<br />
            Nothing is written to your files until <b>you approve the diff</b>. Then it applies, runs checks, and fixes failures (up to 3 times).</p>
          <Recipes projectId={projectId} onBuilt={(text) => { setDesc(text); setRefinedFiles([]); descRef.current?.focus() }} />
          <div className="tm-sugg">
            <h4>Not sure what to ask? Found in your project</h4>
            {sugg === null && <p className="tm-hint">Checking your code…</p>}
            {sugg?.length === 0 && <p className="tm-hint">No obvious problems found. Describe a feature on the left and use “Make my request precise”.</p>}
            {sugg?.map(s => (
              <button key={s.id} className="tm-sugg-item" onClick={() => useSuggestion(s)}>
                <span className={`tm-sev ${s.severity}`}>{s.severity}</span>
                <span className="tm-sugg-main"><b>{s.title}</b><small>{s.why}</small></span>
                <span className="tm-sugg-go">Use →</span>
              </button>
            ))}
          </div>
        </div>}

        {task && <>
          <header className="tm-head">
            <div><h3>{task.title}</h3><p>{task.description}</p></div>
            <div className="tm-badges">
              {task.junior && <span className="tm-badge junior"><GraduationCap size={11} /> Junior mode</span>}
              {task.officeMode && <span className="tm-badge office"><Lock size={11} /> Office Mode</span>}
              <span className={`tm-badge st-${task.status}`}>{task.status.replace('_', ' ')}</span>
            </div>
          </header>

          <div className="tm-steps">
            {STAGES.map((s, i) => (
              <button key={s.key} title={s.hint}
                className={`tm-step ${stageState(s.key)} ${view === s.key ? 'view' : ''}`}
                onClick={() => setView(s.key)}>
                <span className="tm-step-ic">{stageState(s.key) === 'done' ? <Check size={14} /> : <s.icon size={14} />}</span>
                <span>{s.label}</span>
                {i < STAGES.length - 1 && <i className="tm-line" />}
              </button>
            ))}
          </div>

          <LivePanel taskId={task._id} working={!!working} failed={task.status === 'failed'} />
          {task.status === 'failed' && (
            <div className="tm-error">
              <b>Stopped:</b> {task.error}
              <div><button className="tm-primary sm" disabled={busy} onClick={() => act('retry')}><RotateCcw size={12} /> Retry this stage</button></div>
            </div>
          )}

          <div className="tm-body">
            {view === 'analyst' && <Md text={stageData('analyst')?.output} />}
            {view === 'architect' && <Md text={stageData('architect')?.output} />}
            {view === 'developer' && <>
              <Md text={stageData('developer')?.output} />
              {task.changes?.map(c => <Diff key={c.rel} change={{ ...c, path: c.rel }} />)}
            </>}
            {view === 'reviewer' && <>
              {task.changes?.length > 0 && <div className="tm-section"><h4>Proposed changes ({task.changes.length} file{task.changes.length > 1 ? 's' : ''}) {task.applied ? '· applied' : '· not saved yet'}</h4>
                {task.changes.map(c => <Diff key={c.rel} change={{ ...c, path: c.rel }} />)}</div>}
              <Md text={stageData('reviewer')?.output} />
              {task.junior && task.check && <CheckCard key={task.check.attempts} check={task.check} busy={busy || working} onSubmit={(a) => act('check', undefined, a)} />}
            </>}
            {view === 'tester' && <>
              <Md text={stageData('tester')?.output} />
              <TestRuns runs={task.testRuns} />
            </>}
            {view === 'lead' && <>
              <Md text={task.summary} />
              {task.status === 'done' && <TestRuns runs={task.testRuns} />}
            </>}
            {!stageData(view)?.output && !working && !(view === 'reviewer' && task.changes?.length) && <p className="tm-empty">Nothing here yet.</p>}
            {task.log?.length > 0 && <details className="tm-log"><summary>Activity log</summary>
              {task.log.slice(-15).map((l, i) => <div key={i}>{new Date(l.t).toLocaleTimeString()} — {l.msg}</div>)}</details>}
          </div>

          {/* ── approval gate ── */}
          {gate && !working && (
            <footer className="tm-gate">
              <div className="tm-gate-title">
                {gate === 'analyst' && 'Gate 1 — Is the task understood correctly? Answer any questions below.'}
                {gate === 'architect' && 'Gate 2 — Do you agree with the plan?'}
                {gate === 'reviewer' && 'Gate 3 — Approve the diff. Files are written only after this.'}
              </div>
              <textarea rows={2} value={fb} onChange={e => setFb(e.target.value)}
                placeholder={gate === 'analyst' ? 'Your answers / extra context (optional to approve)…' : 'What should change? (only needed to request changes)'} />
              <div className="tm-actions">
                <button className="tm-primary" disabled={busy || (gate === 'reviewer' && task.junior && task.check && !task.check.passed)}
                  title={gate === 'reviewer' && task.junior && task.check && !task.check.passed ? 'Pass the comprehension check first' : ''} onClick={() => act('approve')}>
                  {gate === 'reviewer' ? 'Approve and apply' : 'Approve and continue'}</button>
                <button className="tm-ghost" disabled={busy || !fb.trim()} onClick={() => act('revise', fb)}>
                  {gate === 'analyst' ? 'Send answers & re-analyse' : 'Request changes'}</button>
                {gate === 'reviewer' && hasIssues && <button className="tm-ghost amber" disabled={busy} onClick={() => act('fix_review')}><Wrench size={13} /> Fix review issues</button>}
                <button className="tm-ghost danger" disabled={busy} onClick={() => act('cancel')}>Cancel task</button>
                {reportBtns}
              </div>
            </footer>
          )}

          {task.status === 'done' && (
            <footer className="tm-gate done">
              <div className="tm-gate-title">{task.testsPassed ? 'Done — all checks passed.' : 'Done — checks are still failing. Review before using.'}</div>
              <div className="tm-actions">
                {reportBtns}
                {task.applied && <button className="tm-ghost danger" disabled={busy}
                  onClick={() => confirm('Restore all changed files to their original content?') && act('rollback')}><Undo2 size={13} /> Roll back all changes</button>}
              </div>
            </footer>
          )}
          {task.rolledBack && <div className="tm-note">All files were restored to their original content.</div>}
        </>}
      </section>
    </div>
  )
}
