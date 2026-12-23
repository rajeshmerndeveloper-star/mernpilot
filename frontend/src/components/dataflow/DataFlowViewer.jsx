import { Workflow } from 'lucide-react'
import { useState, useEffect } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import './DataFlowViewer.css'

export default function DataFlowViewer({ projectId, onOpenFile }) {
  const [routes,   setRoutes]   = useState([])
  const [selected, setSelected] = useState('')
  const [trace,    setTrace]    = useState(null)
  const [loading,  setLoading]  = useState(false)
  const [loadingRoutes, setLoadingRoutes] = useState(true)
  const [liveTime, setLiveTime] = useState(null)
  const [running,  setRunning]  = useState(false)
  const [explaining, setExplaining] = useState(false)

  useEffect(() => {
    api.get(`/ai/dataflow/${projectId}/routes`)
      .then(({ data }) => setRoutes(data.data || []))
      .catch(() => toast.error('Could not load routes — run a scan first'))
      .finally(() => setLoadingRoutes(false))
  }, [projectId])

  const runTrace = async (val) => {
    setSelected(val)
    setTrace(null)
    setLiveTime(null)
    if (!val) return
    const [method, path] = val.split('::')
    setLoading(true)
    try {
      const { data } = await api.get(`/ai/dataflow/${projectId}/trace`, { params: { method, path } })
      setTrace(data.data)
    } catch (e) {
      toast.error(e.response?.data?.message || 'Trace failed')
    } finally { setLoading(false) }
  }

  // The SERVER fires the request (localhost only) and times it — the browser never sends your MERNPilot token to another origin.
  const runLive = async () => {
    if (!trace) return
    const saved = (() => { try { return localStorage.getItem('mp.dataflow.base') } catch { return null } })()
    const base = window.prompt('Base URL of your running backend', saved || 'http://localhost:5000')
    if (!base) return
    try { localStorage.setItem('mp.dataflow.base', base) } catch {}
    setRunning(true)
    try {
      const { data } = await api.post('/ai/dataflow/live', { url: base.replace(/\/$/, '') + trace.path.replace(/:[^/]+/g, '1'), method: trace.method })
      setLiveTime(`${data.data.ms}ms · HTTP ${data.data.status}`)
    } catch (e) { toast.error(e.response?.data?.message || 'Request failed') }
    finally { setRunning(false) }
  }

  const explain = async () => {
    setExplaining(true)
    try {
      const { data } = await api.post('/ai/dataflow/explain', { projectId, method: trace.method, path: trace.path }, { timeout: 120000 })
      setTrace(t => ({ ...t, laymanExplanation: data.data.text }))
    } catch (e) { toast.error(e.response?.data?.message || 'Explain failed') }
    finally { setExplaining(false) }
  }

  return (
    <div className="dataflow-viewer">
      <div className="df-header">
        <div className="df-avatar"><Workflow size={20} /></div>
        <div>
          <div className="df-title">Data Flow Viewer</div>
          <div className="df-sub">Pick an endpoint to trace it from click to database and back.</div>
        </div>
      </div>

      <select
        className="df-select"
        value={selected}
        disabled={loadingRoutes}
        onChange={e => runTrace(e.target.value)}
      >
        <option value="">{loadingRoutes ? 'Loading routes...' : 'Select an API endpoint...'}</option>
        {routes.map((r, i) => (
          <option key={i} value={`${r.method}::${r.path}`}>{r.method} {r.path}</option>
        ))}
      </select>

      {loading && <div className="spinner-wrap"><div className="spinner"/></div>}

      {trace && (
        <div className="df-trace">
          {trace.laymanExplanation && (
            <div className="df-layman">
              <div className="df-layman-label">In plain words</div>
              <p>{trace.laymanExplanation}</p>
            </div>
          )}

          <div className="df-actions">
            <button className="btn-run-live" onClick={runLive} disabled={running}>
              {running ? 'Running...' : 'Run and time it'}
            </button>
            <button className="btn-run-live" onClick={explain} disabled={explaining}>{explaining ? 'Thinking...' : 'Explain in plain words'}</button>
            {liveTime != null && <span className="df-live-time">Round trip: {liveTime}</span>}
          </div>

          <div className="df-chain">
            {trace.steps.map((step, i) => (
              <div className="df-step" key={i}>
                <div className="df-step-card">
                  <div className="df-step-stage">{step.stage}</div>
                  <div className="df-step-detail">{step.detail}</div>
                  {step.files?.map((f, fi) => (
                    <button key={fi} className="df-file-chip" onClick={() => onOpenFile?.(f.path, f.name)} title={f.rel || f.path}>
                      {f.name}
                    </button>
                  ))}
                </div>
                {i < trace.steps.length - 1 && <div className="df-arrow">↓</div>}
              </div>
            ))}
          </div>

          <p className="df-note">
            Chain is built from static analysis of your project (routes → controllers → models).
            Timing is measured by the MERNPilot server against your own running backend (localhost only).
          </p>
        </div>
      )}
    </div>
  )
}
