// AgentPanel.jsx — v7: live pipeline progress (SSE), diff review before anything is written, real undo.
import { useState, useRef, useEffect, useCallback } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import RunCard from './RunCard'
import Icon from './Icon'
import { runAgentStream } from './agentStream'
import { AGENTS, QUICK } from './agents'
import './AgentPanel.css'

const newRun = (message, url) => ({ id: Date.now() + Math.random(), message, url, status: 'running', plan: null, steps: {}, retries: [], result: null, error: '', applied: null })

export default function AgentPanel({ projectId, projectName, onFileChanged }) {
  const [tab, setTab] = useState('chat')           // chat | tools | changes
  const [runs, setRuns] = useState([])
  const [input, setInput] = useState('')
  const [url, setUrl] = useState('')
  const [kpi, setKpi] = useState(null)
  const [showKpi, setShowKpi] = useState(false)
  const abortRef = useRef(null)
  const endRef = useRef(null)
  const running = runs.some(r => r.status === 'running')

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }) }, [runs.length, runs[runs.length - 1]?.status, runs[runs.length - 1]?.plan])
  useEffect(() => () => abortRef.current?.abort(), [])

  const patch = useCallback((id, fn) => setRuns(rs => rs.map(r => r.id === id ? fn(r) : r)), [])

  const onProgress = useCallback((id, ev) => patch(id, r => {
    if (ev.type === 'plan') return { ...r, plan: { intent: ev.intent, agents: ev.agents, stack: ev.stack } }
    if (ev.type === 'agent_start') return { ...r, steps: { ...r.steps, [ev.agent]: { state: 'running' } } }
    if (ev.type === 'agent_done') return { ...r, steps: { ...r.steps, [ev.agent]: { state: ev.ok ? 'done' : 'fail', ms: ev.ms } } }
    if (ev.type === 'retry') return { ...r, retries: [...r.retries, ev] }
    return r
  }), [patch])

  const send = useCallback(async (msgOverride, urlOverride) => {
    const message = (msgOverride ?? input).trim()
    const target = (urlOverride ?? url).trim() || null
    if (!message || running) return
    setInput(''); setTab('chat')
    const run = newRun(message, target)
    setRuns(rs => [...rs, run])
    const ctrl = new AbortController(); abortRef.current = ctrl
    let token = null; try { token = localStorage.getItem('mp_token') } catch {}
    const history = runs.slice(-4).flatMap(r => r.result ? [{ role: 'user', content: r.message }, { role: 'assistant', content: (r.result.response || '').slice(0, 1500) }] : [])
    try {
      const result = await runAgentStream({ body: { projectId, message, targetUrl: target, history }, token, signal: ctrl.signal, onProgress: (ev) => onProgress(run.id, ev) })
      patch(run.id, r => ({ ...r, status: 'done', result }))
      if (result.metrics) setKpi(result.metrics)
    } catch (e) {
      if (e.name === 'AbortError') patch(run.id, r => ({ ...r, status: 'cancelled' }))
      else {
        if (e.status === 401) { window.location.href = '/login'; return }
        patch(run.id, r => ({ ...r, status: 'error', error: e.message || 'Agent failed' }))
      }
    }
  }, [input, url, running, runs, projectId, patch, onProgress])

  const rate = async (score) => { try { await api.post('/ai/agent/feedback', { score }); toast.success('Thanks — rating saved') } catch { toast.error('Could not save rating') } }
  const toggleKpi = () => {
    setShowKpi(v => !v)
    api.get('/ai/agent/metrics').then(r => setKpi(r.data.data)).catch(() => {})
  }
  const onKey = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }
  const appliedBatches = runs.filter(r => r.applied)

  return (
    <div className="ag">
      <header className="ag-top">
        <div className="ag-title"><strong>Agents</strong><span>{projectName}</span></div>
        <div className="ag-top-r">
          <button className="ag-icon" title="Metrics" aria-label="Show metrics" aria-pressed={showKpi} onClick={toggleKpi}><Icon name="chart" /></button>
          <button className="ag-icon" title="Clear conversation" aria-label="Clear conversation" disabled={running || !runs.length}
            onClick={() => { if (!appliedBatches.some(r => !r.applied.undone) || window.confirm('Clearing hides these runs and their Undo buttons. Applied changes stay on disk. Continue?')) setRuns([]) }}><Icon name="trash" /></button>
        </div>
      </header>

      {showKpi && (
        <div className="ag-kpi">
          {[['Avg response', kpi?.avgResponseMs != null ? `${kpi.avgResponseMs}ms` : '—'], ['Success', kpi?.successRate ?? '—'],
            ['Satisfaction', kpi?.avgSatisfaction ? `${kpi.avgSatisfaction}/10` : '—'], ['Tasks', kpi?.totalTasks ?? '—']].map(([k, v]) => <div key={k}><b>{v}</b><span>{k}</span></div>)}
        </div>
      )}

      <nav className="ag-tabs" role="tablist">
        {[['chat', 'Chat'], ['tools', 'Tools'], ['changes', 'Changes']].map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
            {label}{id === 'changes' && appliedBatches.length > 0 && <i>{appliedBatches.length}</i>}
          </button>))}
      </nav>

      {tab === 'chat' && <>
        <div className="ag-scroll">
          {runs.length === 0 ? (
            <div className="ag-empty">
              <h3>What should the agents do?</h3>
              <p>They read your scanned project, then propose changes as diffs. Nothing is written until you apply.</p>
              <div className="ag-chips">{QUICK.map(q => <button key={q.label} onClick={() => send(q.msg)}>{q.label}</button>)}</div>
            </div>
          ) : runs.map((r, i) => (
            <RunCard key={r.id} run={r} projectId={projectId} isLast={i === runs.length - 1}
              onApplied={(items) => patch(r.id, x => ({ ...x, applied: { items, undone: false } }))}
              onUndone={() => patch(r.id, x => ({ ...x, applied: { ...x.applied, undone: true } }))}
              onFilesChanged={onFileChanged} onRate={rate} onCancel={() => abortRef.current?.abort()} />
          ))}
          <div ref={endRef} />
        </div>
        <div className="ag-compose">
          <label className="ag-url"><Icon name="globe" size={12} /><input value={url} onChange={e => setUrl(e.target.value)} placeholder="Optional live URL to test — http://localhost:3000" aria-label="Live URL to test" /></label>
          <div className="ag-compose-row">
            <textarea rows={2} value={input} disabled={running} onChange={e => setInput(e.target.value)} onKeyDown={onKey}
              placeholder="Ask for analysis, a fix, tests…  Enter to send, Shift+Enter for a new line" aria-label="Message the agents" />
            <button className="ag-send" disabled={running || !input.trim()} onClick={() => send()} aria-label="Run"><Icon name="play" size={12} fill />Run</button>
          </div>
        </div>
      </>}

      {tab === 'tools' && (
        <div className="ag-scroll ag-tools">
          <section><h4>Live URL tester</h4>
            <p>Probes any running HTTP app: health, auth endpoints, injection, path traversal, rate limits, CORS.</p>
            <div className="ag-compose-row"><input className="ag-field" value={url} onChange={e => setUrl(e.target.value)} placeholder="http://localhost:3000" aria-label="URL" />
              <button className="ag-btn primary" disabled={!url.trim() || running}
                onClick={() => send(`Test this application thoroughly — endpoints, security, performance: ${url.trim()}`, url)}>Run test</button></div></section>
          <section><h4>Quick actions</h4><div className="ag-chips">{QUICK.map(q => <button key={q.label} disabled={running} onClick={() => send(q.msg)}>{q.label}</button>)}</div></section>
          <section><h4>The pipeline</h4>
            <dl className="ag-agents">{Object.entries(AGENTS).map(([k, a]) => <div key={k}><dt>{a.label}</dt><dd>{a.desc}</dd></div>)}</dl></section>
        </div>
      )}

      {tab === 'changes' && (
        <div className="ag-scroll">
          {appliedBatches.length === 0 ? <div className="ag-empty"><h3>No applied changes yet</h3><p>Changes you apply from a run show up here, with their backups, until you clear the conversation.</p></div>
            : appliedBatches.slice().reverse().map(r => (
              <div key={r.id} className="ag-batch">
                <div className="ag-batch-h"><span>{r.message}</span><em className={r.applied.undone ? 'undone' : ''}>{r.applied.undone ? 'undone' : 'applied'}</em></div>
                <ul className="ag-applied">{r.applied.items.map(i => <li key={i.path}><code>{i.path}</code>{i.isNew && <em>new</em>}</li>)}</ul>
              </div>))}
          <p className="ag-note">Open a run in Chat to undo it. Older file versions are also in each file's history.</p>
        </div>
      )}
    </div>
  )
}
