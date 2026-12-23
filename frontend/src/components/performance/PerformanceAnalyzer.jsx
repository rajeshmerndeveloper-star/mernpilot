import { Gauge } from 'lucide-react'
import { useState } from 'react'
import FindingFix from '../common/FindingFix'
import api from '../../services/api'
import toast from 'react-hot-toast'
import { useProject } from '../../context/ProjectContext'
import './PerformanceAnalyzer.css'

const SEVERITY_COLOR = { high: '#f43f5e', medium: '#f59e0b', low: '#64748b' }

export default function PerformanceAnalyzer({ projectId, onOpenFile }) {
  const { getPerformanceReport, setPerformanceReport } = useProject()
  const report = getPerformanceReport(projectId)
  const [loading, setLoading] = useState(false)

  const scan = async () => {
    setLoading(true)
    try {
      const { data } = await api.get(`/pro/performance/${projectId}`)
      setPerformanceReport(projectId, data.data)
    } catch (e) { toast.error(e.response?.data?.message || 'Performance scan failed') }
    finally { setLoading(false) }
  }

  return (
    <div className="perf-panel">
      <div className="perf-header">
        <div className="perf-avatar"><Gauge size={20} /></div>
        <div>
          <div className="perf-title">Performance Analyzer</div>
          <div className="perf-sub">N+1 queries, missing indexes, large unpaginated responses.</div>
        </div>
      </div>

      <button className="btn-perf-scan" onClick={scan} disabled={loading}>
        {loading ? 'Analyzing...' : 'Run performance scan'}
      </button>

      {report && (
        <>
          <div className="perf-scorecard">
            <div className="perf-score" style={{ '--score-color': report.score >= 80 ? 'var(--ok)' : report.score >= 50 ? 'var(--warn)' : 'var(--danger)' }}>
              {report.score}
            </div>
            <div className="perf-counts">
              {Object.entries(report.counts).map(([sev, n]) => n > 0 && (
                <span key={sev} className="perf-count-chip" style={{ color: SEVERITY_COLOR[sev], borderColor: SEVERITY_COLOR[sev] }}>
                  {sev}: {n}
                </span>
              ))}
              {report.findings.length === 0 && <span className="perf-count-chip clean">No issues found</span>}
            </div>
          </div>

          <div className="perf-findings">
            {report.findings.map((f, i) => (
              <div className="perf-finding" key={i} style={{ borderLeftColor: SEVERITY_COLOR[f.severity] }}>
                <div className="perf-finding-top">
                  <span className="perf-severity" style={{ color: SEVERITY_COLOR[f.severity] }}>{f.severity.toUpperCase()}</span>
                  <span className="perf-category">{f.category}</span>
                </div>
                <p className="perf-message">{f.message}</p>
                <p className="perf-suggestion">{f.suggestion}</p>
                <button className="perf-file-link" onClick={() => onOpenFile?.(f.file)}>
                  {f.file.split(/[\\/]/).pop()}
                </button>
                <FindingFix projectId={projectId} finding={f} />
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
