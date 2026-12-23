import { Folder, Signpost, Cog, Database, Box, Timer, ScanSearch, Sparkles } from 'lucide-react'
import { useState, useEffect } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import './ProjectScanner.css'

export default function ProjectScanner({ projectId, onScanComplete }) {
  const [scanning,   setScanning]   = useState(false)
  const [scanResult, setScanResult] = useState(null)
  const [aiSummary,  setAiSummary]  = useState('')

  useEffect(() => {
    if (!projectId) return
    api.get(`/ai/scan/${projectId}`)
      .then(({ data }) => {
        setScanResult(data.data)
        onScanComplete?.(data.data.summary)
      })
      .catch(() => {})
  }, [projectId])

  const runScan = async () => {
    setScanning(true)
    try {
      const { data } = await api.post('/ai/scan', { projectId })
      setScanResult(data.data)
      setAiSummary(data.data.aiSummary || '')
      onScanComplete?.(data.data.summary)
      toast.success(`Scanned ${data.data.summary.totalFiles} files in ${data.data.summary.scanTime}ms`)
    } catch (e) {
      toast.error(e.response?.data?.message || 'Scan failed')
    } finally { setScanning(false) }
  }

  const statCards = scanResult ? [
    { label: 'Total Files',  value: scanResult.summary.totalFiles,  icon: Folder, color: 'var(--accent)' },
    { label: 'Routes',       value: scanResult.summary.routes,       icon: Signpost, color: 'var(--agent)' },
    { label: 'Controllers',  value: scanResult.summary.controllers,  icon: Cog, color: 'var(--ok)' },
    { label: 'Models',       value: scanResult.summary.models,       icon: Database, color: 'var(--warn)' },
    { label: 'Components',   value: scanResult.summary.components,   icon: Box, color: 'var(--agent)' },
    { label: 'Scan Time',    value: `${scanResult.summary.scanTime}ms`, icon: Timer, color: 'var(--danger)' },
  ] : []

  return (
    <div className="scanner-panel">
      <div className="scanner-header">
        <div className="scanner-title">
          <span className="scanner-icon"><ScanSearch size={20} /></span>
          <div>
            <h2>Project Scanner</h2>
            <p>Parses all files and builds a dependency graph</p>
          </div>
        </div>
        <button className={`btn-scan ${scanning ? 'scanning' : ''}`} onClick={runScan} disabled={scanning}>
          {scanning ? (
            <><span className="btn-loader"/> Scanning...</>
          ) : (
            <><ScanSearch size={14} /> {scanResult ? 'Re-scan' : 'Scan Project'}</>
          )}
        </button>
      </div>

      {scanning && (
        <div className="scan-progress">
          <div className="scan-progress-bar">
            <div className="scan-progress-fill"/>
          </div>
          <p>Parsing files with Babel AST... building dependency graph...</p>
        </div>
      )}

      {scanResult && !scanning && (
        <>
          {/* Stats */}
          <div className="scan-stats">
            {statCards.map((s, i) => (
              <div key={i} className="stat-card">
                <div className="stat-icon" style={{ background: `color-mix(in srgb, ${s.color} 12%, transparent)`, color: s.color }}><s.icon size={17} /></div>
                <div className="stat-info">
                  <div className="stat-value" style={{ color: s.color }}>{s.value}</div>
                  <div className="stat-label">{s.label}</div>
                </div>
              </div>
            ))}
          </div>

          {/* AI Summary */}
          {aiSummary && (
            <div className="ai-summary-box">
              <div className="ai-summary-header">
                <span className="ai-badge"><Sparkles size={12} /> AI summary</span>
                <span className="scan-time">
                  Last scanned: {scanResult.scannedAt
                    ? new Date(scanResult.scannedAt).toLocaleTimeString()
                    : 'just now'}
                </span>
              </div>
              <p className="ai-summary-text">{aiSummary}</p>
            </div>
          )}

          {/* Graph nodes preview */}
          {scanResult.graph?.nodes?.length > 0 && (
            <div className="graph-preview">
              <div className="graph-preview-title">Files found by type</div>
              <div className="file-type-chips">
                {['route','controller','model','component','page','middleware','hook','util'].map(type => {
                  const count = scanResult.graph.nodes.filter(n => n.type === type).length
                  if (!count) return null
                  const colors = {
                    route:'var(--agent)', controller:'var(--ok)', model:'var(--warn)',
                    component:'var(--accent)', page:'var(--agent)', middleware:'var(--danger)',
                    hook:'var(--accent)', util:'var(--t3)'
                  }
                  return (
                    <div key={type} className="type-chip"
                      style={{ borderColor: colors[type]+'50', background: colors[type]+'10' }}>
                      <span style={{ color: colors[type], fontWeight:700 }}>{count}</span>
                      <span style={{ color: 'var(--t3)' }}>{type}s</span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </>
      )}

      {!scanResult && !scanning && (
        <div className="scan-empty">
          <div className="scan-empty-icon"><ScanSearch size={34} /></div>
          <h3>No scan yet</h3>
          <p>Click Scan Project to parse your MERN project files,<br/>build the dependency graph and enable AI context.</p>
        </div>
      )}
    </div>
  )
}
