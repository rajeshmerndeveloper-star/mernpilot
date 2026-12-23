import { ShieldCheck } from 'lucide-react'
import FindingFix from '../common/FindingFix'
import api from '../../services/api'
import toast from 'react-hot-toast'
import { useState } from 'react'
import { useProject } from '../../context/ProjectContext'
import './SecurityScanner.css'

const SEVERITY_COLOR = { critical: '#f43f5e', high: '#f59e0b', medium: '#22d3ee', low: '#64748b' }

export default function SecurityScanner({ projectId, onOpenFile }) {
  const { getSecurityReport, setSecurityReport } = useProject()
  const report = getSecurityReport(projectId)
  const [loading, setLoading] = useState(false)

  const scan = async () => {
    setLoading(true)
    try {
      const { data } = await api.get(`/pro/security/${projectId}`)
      setSecurityReport(projectId, data.data) // lives in ProjectContext — survives switching tabs
    } catch (e) { toast.error(e.response?.data?.message || 'Security scan failed') }
    finally { setLoading(false) }
  }

  return (
    <div className="sec-panel">
      <div className="sec-header">
        <div className="sec-avatar"><ShieldCheck size={20} /></div>
        <div>
          <div className="sec-title">Security Scanner</div>
          <div className="sec-sub">JWT strength, rate limiting, XSS, NoSQL injection, hardcoded secrets.</div>
        </div>
      </div>

      <button className="btn-scan" onClick={scan} disabled={loading}>
        {loading ? 'Scanning...' : 'Run security scan'}
      </button>

      {report && (
        <>
          <div className="sec-scorecard">
            <div className="sec-score" style={{ '--score-color': report.score >= 80 ? 'var(--ok)' : report.score >= 50 ? 'var(--warn)' : 'var(--danger)' }}>
              {report.score}
            </div>
            <div className="sec-counts">
              {Object.entries(report.counts).map(([sev, n]) => n > 0 && (
                <span key={sev} className="sec-count-chip" style={{ color: SEVERITY_COLOR[sev], borderColor: SEVERITY_COLOR[sev] }}>
                  {sev}: {n}
                </span>
              ))}
              {report.findings.length === 0 && <span className="sec-count-chip clean">No issues found</span>}
            </div>
          </div>

          <div className="sec-findings">
            {report.findings.map((f, i) => (
              <div className="sec-finding" key={i} style={{ borderLeftColor: SEVERITY_COLOR[f.severity] }}>
                <div className="sec-finding-top">
                  <span className="sec-severity" style={{ color: SEVERITY_COLOR[f.severity] }}>{f.severity.toUpperCase()}</span>
                  <span className="sec-category">{f.category}</span>
                </div>
                <p className="sec-message">{f.message}</p>
                {f.snippet && (
                  <pre className="sec-snippet"><span className="sec-snippet-line">{f.line}</span>{f.snippet}</pre>
                )}
                <p className="sec-suggestion">{f.suggestion}</p>
                <button className="sec-file-link" onClick={() => onOpenFile?.(f.file)}>
                  {f.file.split(/[\\/]/).pop()}{f.line ? `:${f.line}` : ''}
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
