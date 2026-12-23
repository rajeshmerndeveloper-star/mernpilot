// RunCard — one request: live pipeline stepper, per-agent results, quality, diff review, rating.
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import Md from '../common/Md'
import ChangeReview from './ChangeReview'
import Icon from './Icon'
import { AGENTS } from './agents'

function Stepper({ agents, steps, running }) {
  return (
    <ol className="ag-steps" aria-label="Pipeline">
      {agents.map(a => {
        const st = steps[a]?.state || (running ? 'pending' : 'skipped')
        return (
          <li key={a} className={`ag-step ${st}`}>
            <span className="ag-step-dot" aria-hidden="true">{st === 'done' && <Icon name="check" size={9} />}{st === 'fail' && <Icon name="x" size={9} />}</span>
            <span className="ag-step-name">{AGENTS[a]?.label || a}</span>
            {steps[a]?.ms != null && <span className="ag-step-ms">{steps[a].ms >= 1000 ? `${(steps[a].ms / 1000).toFixed(1)}s` : `${steps[a].ms}ms`}</span>}
          </li>
        )
      })}
    </ol>
  )
}

function LiveTests({ summary }) {
  return (
    <div className="ag-live">
      <div className="ag-live-h">Live test · {summary.passed}/{summary.total} passed · avg {summary.avgMs}ms</div>
      <table><thead><tr><th>Test</th><th>Method</th><th>Status</th><th>Time</th><th /></tr></thead>
        <tbody>{summary.results?.map((r, i) => (
          <tr key={i} className={r.passed ? 'pass' : 'fail'}>
            <td title={r.url}>{r.name}</td><td>{r.method}</td><td>{r.status || 'ERR'}</td><td>{r.ms}ms</td>
            <td title={r.error || ''}>{r.passed ? 'pass' : 'fail'}</td>
          </tr>))}</tbody></table>
    </div>
  )
}

function AgentResult({ name, result, open, onToggle }) {
  const score = result.qualityScore ?? result.kpiScore?.qualityScore
  return (
    <div className={`ag-res ${result.success === false ? 'bad' : ''}`}>
      <button className="ag-res-h" onClick={onToggle} aria-expanded={open}>
        <span className="ag-caret">{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span>
        <span className="ag-res-name">{AGENTS[name]?.label || name}</span>
        {result.success === false && <span className="ag-pill bad">failed</span>}
        {score != null && <span className={`ag-pill ${score >= 90 ? 'good' : score >= 75 ? 'mid' : 'bad'}`}>{score}/100</span>}
        {result.ms != null && <span className="ag-res-ms">{result.ms}ms</span>}
      </button>
      {open && <div className="ag-res-b">
        {result.error ? <p className="ag-error-text">{result.error}</p> : <Md text={result.output || ''} />}
        {result.liveTestSummary && <LiveTests summary={result.liveTestSummary} />}
      </div>}
    </div>
  )
}

export default function RunCard({ run, projectId, isLast, onApplied, onUndone, onFilesChanged, onRate, onCancel }) {
  const r = run.result
  const agents = run.plan?.agents || Object.keys(run.steps)
  const names = r ? Object.keys(r.agentResults || {}) : []
  const [open, setOpen] = useState(() => ({}))
  const [rated, setRated] = useState(0)
  const multi = names.length > 1
  const lastName = names[names.length - 1]
  const isOpen = (n) => open[n] ?? (n === lastName)   // last agent's result open by default

  return (
    <article className="ag-run">
      <div className="ag-ask"><span>{run.message}</span>{run.url && <em><Icon name="globe" size={11} />{run.url}</em>}</div>

      <div className="ag-run-body">
        {run.status === 'running' && !run.plan && <p className="ag-wait">Planning…</p>}
        {agents.length > 0 && <Stepper agents={agents} steps={run.steps} running={run.status === 'running'} />}
        {run.retries.map((t, i) => <p key={i} className="ag-retry">Retry {t.attempt}: {t.reason}</p>)}
        {run.status === 'running' && <button className="ag-link" onClick={onCancel}>Stop waiting</button>}
        {run.status === 'cancelled' && <p className="ag-note">Stopped. The server may still finish in the background; nothing was written.</p>}
        {run.status === 'error' && <p className="ag-error-text">{run.error}</p>}

        {r && <>
          <div className="ag-meta">
            {r.task?.intent && <span>{r.task.intent}</span>}
            {r.stack && r.stack !== 'unknown' && <span>{String(r.stack).toUpperCase()}</span>}
            {r.performance?.totalMs != null && <span className={r.performance.meetsKPI ? '' : 'slow'}>{(r.performance.totalMs / 1000).toFixed(1)}s</span>}
            {r.quality?.score != null && <span className={r.quality.score >= 90 ? 'good' : r.quality.score >= 75 ? 'mid' : 'bad'}>quality {r.quality.score}/100</span>}
            {r.quality?.coverage != null && <span>coverage {r.quality.coverage}%</span>}
            {r.quality?.issues?.length > 0 && <span>{r.quality.issues.length} issues</span>}
          </div>

          {multi
            ? <div className="ag-results">{names.map(n => <AgentResult key={n} name={n} result={r.agentResults[n]} open={isOpen(n)} onToggle={() => setOpen(o => ({ ...o, [n]: !isOpen(n) }))} />)}</div>
            : <div className="ag-single"><Md text={r.response} /></div>}
          {!multi && r.liveTestSummary && <LiveTests summary={r.liveTestSummary} />}

          <ChangeReview projectId={projectId} changes={r.changes} rejected={r.rejected} applied={run.applied}
            onApplied={onApplied} onUndone={onUndone} onFilesChanged={onFilesChanged} />

          {isLast && !r.notScanned && (
            <div className="ag-rate" role="group" aria-label="Rate this answer">
              <span>Rate</span>
              {[1, 2, 3, 4, 5].map(n => (
                <button key={n} className={n <= rated ? 'on' : ''} aria-label={`${n} of 5`} disabled={rated > 0}
                  onClick={() => { setRated(n); onRate(n * 2) }}><Icon name="star" size={13} fill={n <= rated} /></button>))}
            </div>)}
        </>}
      </div>
    </article>
  )
}
