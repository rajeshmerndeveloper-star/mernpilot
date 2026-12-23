// "Apply fix" for a Security / Performance finding — works inside the same card.
// 1) Ask AI for a fix (one file only)  2) review the diff  3) Apply (writes the file, backup kept)  4) Undo.
import { Wrench } from 'lucide-react'
import { useState } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import './FindingFix.css'

export default function FindingFix({ projectId, finding }) {
  const [state, setState] = useState('idle') // idle | working | review | applied | failed
  const [change, setChange] = useState(null)
  const [summary, setSummary] = useState('')
  const [error, setError] = useState('')

  const propose = async () => {
    setState('working'); setError('')
    try {
      const { data } = await api.post('/ai/fix-finding', { projectId, finding: {
        file: finding.file, line: finding.line, severity: finding.severity, category: finding.category,
        message: finding.message, suggestion: finding.suggestion, snippet: finding.snippet } }, { timeout: 180000 })
      setChange(data.data.change); setSummary(data.data.summary || data.data.change.explanation || ''); setState('review')
    } catch (e) { setError(e.response?.data?.message || e.message); setState('failed') }
  }
  
  const apply = async () => {
    try {
      const { data } = await api.post('/ai/multifix/apply', { projectId, changes: [{ path: change.path, updatedContent: change.updatedContent, explanation: `Fix: ${finding.message}`.slice(0, 120) }] })
      const r = data.data?.[0]
      if (r && !r.ok) throw new Error(r.error)
      setState('applied'); toast.success('Fix applied — scan again to confirm')
    } catch (e) { toast.error(e.response?.data?.message || e.message || 'Apply failed') }
  }

  const undo = async () => {
    try { await api.post('/ai/doctor/undo', { filePath: change.path, projectId }); toast.success('Reverted'); setState('review') }
    catch (e) { toast.error(e.response?.data?.message || 'Undo failed') }
  }

  // show only changed lines with 2 lines of context
  const rows = []
  if (change) change.diff.forEach(p => { String(p.value).replace(/\n$/, '').split('\n').forEach(t => rows.push({ t, k: p.added ? 'add' : p.removed ? 'del' : 'ctx' })) })
  const keep = rows.map((r, i) => r.k !== 'ctx' || rows.slice(Math.max(0, i - 2), i + 3).some(x => x.k !== 'ctx'))

  return (
    <div className="ff">
      {state === 'idle' && <button className="ff-btn" onClick={propose}><Wrench size={13} /> Apply fix</button>}
      {state === 'working' && <span className="ff-work">AI is writing the fix for {finding.file.split(/[\\/]/).pop()}…</span>}
      {state === 'failed' && <div className="ff-fail">{error} <button className="ff-link" onClick={propose}>Try again</button></div>}
      {(state === 'review' || state === 'applied') && change && (
        <div className="ff-box">
          {summary && <p className="ff-sum">{summary}</p>}
          <pre className="ff-diff">{rows.map((r, i) => keep[i] && <div key={i} className={`ff-${r.k}`}>{r.k === 'add' ? '+ ' : r.k === 'del' ? '− ' : '  '}{r.t}</div>)}</pre>
          <div className="ff-actions">
            {state === 'review' && <><button className="ff-btn" onClick={apply}>Apply to file</button><button className="ff-link" onClick={() => setState('idle')}>Discard</button></>}
            {state === 'applied' && <><span className="ff-ok">Applied to {change.rel}</span><button className="ff-link" onClick={undo}>Undo</button></>}
          </div>
        </div>
      )}
    </div>
  )
}
