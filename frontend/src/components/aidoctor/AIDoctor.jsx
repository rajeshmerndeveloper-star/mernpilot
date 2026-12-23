import { Stethoscope, Play, Undo2 } from 'lucide-react'
import { useState, useEffect } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import './AIDoctor.css'

// errorText, projectId in; onApplied(filePath) out — parent opens the file + switches to Editor tab
// initialErrorText — set when the terminal auto-detects an error and the developer clicks
// "Ask AI to fix" — pre-fills the box and runs diagnosis immediately.
// onRunInTerminal(cmd) — for "missing module" errors, offers to run `npm install <pkg>` directly.
export default function AIDoctor({ projectId, onApplied, initialErrorText, onConsumedInitialError, onRunInTerminal }) {
  const [errorText, setErrorText] = useState('')
  const [loading,   setLoading]   = useState(false)
  const [result,    setResult]    = useState(null)   // diagnosis response
  const [applying,  setApplying]  = useState(false)
  const [applied,   setApplied]   = useState(false)
  const [relatedApplying, setRelatedApplying] = useState({}) // { [path]: boolean }
  const [relatedApplied,  setRelatedApplied]  = useState({}) // { [path]: boolean }

  const diagnose = async (overrideText) => {
    const text = (overrideText ?? errorText).trim()
    if (!text) return
    setLoading(true)
    setResult(null)
    setApplied(false)
    setRelatedApplying({})
    setRelatedApplied({})
    try {
      const { data } = await api.post('/ai/doctor', { errorText: text, projectId })
      setResult(data.data)
    } catch (e) {
      toast.error(e.response?.data?.message || 'Diagnosis failed')
    } finally { setLoading(false) }
  }

  useEffect(() => {
    if (initialErrorText) {
      setErrorText(initialErrorText)
      diagnose(initialErrorText)
      onConsumedInitialError?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialErrorText])

  const apply = async () => {
    if (!result?.canApply) return
    setApplying(true)
    try {
      await api.post('/ai/doctor/apply', {
        filePath: result.filePath,
        updatedContent: result.updatedContent,
        projectId,
        label: result.explanation?.slice(0, 120) || 'AI Doctor fix',
      })
      toast.success(`Fix applied to ${result.file}`)
      setApplied(true)
      onApplied?.(result.filePath) // parent opens the file in the editor
    } catch (e) {
      toast.error(e.response?.data?.message || 'Apply failed')
    } finally { setApplying(false) }
  }

  const undo = async () => {
    try {
      await api.post('/ai/doctor/undo', { filePath: result.filePath, projectId })
      toast.success('Reverted to backup')
      setApplied(false)
    } catch (e) {
      toast.error(e.response?.data?.message || 'Undo failed')
    }
  }

  const applyRelated = async (change) => {
    setRelatedApplying(s => ({ ...s, [change.path]: true }))
    try {
      await api.post('/ai/doctor/apply', {
        filePath: change.path,
        updatedContent: change.updatedContent,
        projectId,
        label: change.explanation?.slice(0, 120) || 'AI Doctor related-file fix',
      })
      toast.success(`Fix applied to ${change.name}`)
      setRelatedApplied(s => ({ ...s, [change.path]: true }))
    } catch (e) {
      toast.error(e.response?.data?.message || 'Apply failed')
    } finally {
      setRelatedApplying(s => ({ ...s, [change.path]: false }))
    }
  }

  return (
    <div className="ai-doctor">
      <div className="doctor-header">
        <div className="doctor-avatar"><Stethoscope size={20} /></div>
        <div>
          <div className="doctor-title">AI Project Doctor</div>
          <div className="doctor-sub">Paste an error — I'll find the file, check what's connected to it, and fix it.</div>
        </div>
      </div>

      <div className="doctor-input-area">
        <textarea
          className="doctor-textarea"
          placeholder="Paste the full error / stack trace here..."
          value={errorText}
          onChange={e => setErrorText(e.target.value)}
          rows={6}
          disabled={loading}
        />
        <button className="btn-diagnose" onClick={() => diagnose()} disabled={loading || !errorText.trim()}>
          {loading ? <span className="btn-loader"/> : 'Diagnose'}
        </button>
      </div>

      {result && (
        <div className="doctor-result">
          {result.suggestedAction?.type === 'npm_install' && (
            <div className="doctor-suggested-action">
              <span>This looks like a missing dependency — the real fix is to install it, not edit code.</span>
              <button
                className="btn-run-install"
                onClick={() => onRunInTerminal?.(result.suggestedAction.command)}
              >
                <Play size={13} /> Run <code>{result.suggestedAction.command}</code>
              </button>
            </div>
          )}

          <div className="result-file-badge">{result.file}</div>

          <div className="result-explanation">
            <div className="result-label">Root Cause</div>
            <p>{result.explanation}</p>
          </div>

          {result.diff ? (
            <>
              <div className="result-label">Suggested Fix</div>
              <div className="diff-view">
                {result.diff.map((part, i) => (
                  <pre
                    key={i}
                    className={`diff-line ${part.added ? 'added' : part.removed ? 'removed' : 'unchanged'}`}
                  >
                    {part.value}
                  </pre>
                ))}
              </div>

              <div className="doctor-actions">
                {!applied ? (
                  <button className="btn-apply-fix" onClick={apply} disabled={applying || !result.canApply}>
                    {applying ? 'Applying...' : 'Apply fix'}
                  </button>
                ) : (
                  <button className="btn-undo-fix" onClick={undo}><Undo2 size={13} /> Undo fix</button>
                )}
              </div>
              <p className="doctor-note">
                A backup of the original file is saved as <code>{result.file}.mernpilot-bak</code> before any change.
              </p>
            </>
          ) : (
            <p className="doctor-note">Couldn't auto-generate a safe diff for this one — read the explanation above and fix it manually in the editor.</p>
          )}

          {result.relatedChanges?.length > 0 && (
            <div className="doctor-related-section">
              <div className="result-label">
                Also connected to this error ({result.relatedChanges.length} related file{result.relatedChanges.length > 1 ? 's' : ''})
              </div>
              {result.relatedChanges.map(change => (
                <div key={change.path} className="doctor-related-file">
                  <div className="related-file-header">
                    <span className="related-file-name">{change.name}</span>
                    <span className="related-file-explain">{change.explanation}</span>
                  </div>
                  <div className="diff-view diff-view-compact">
                    {change.diff.map((part, i) => (
                      <pre key={i} className={`diff-line ${part.added ? 'added' : part.removed ? 'removed' : 'unchanged'}`}>
                        {part.value}
                      </pre>
                    ))}
                  </div>
                  <div className="doctor-actions">
                    {!relatedApplied[change.path] ? (
                      <button
                        className="btn-apply-fix"
                        onClick={() => applyRelated(change)}
                        disabled={relatedApplying[change.path]}
                      >
                        {relatedApplying[change.path] ? 'Applying...' : `Apply fix to ${change.name}`}
                      </button>
                    ) : (
                      <span className="related-applied-note">Applied — use History on this file to undo if needed.</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
