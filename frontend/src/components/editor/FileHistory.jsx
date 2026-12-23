import { History } from 'lucide-react'
import { useState, useRef, useEffect } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import './FileHistory.css'

const SOURCE_LABEL = {
  ai:      { text: 'AI', className: 'src-ai' },
  manual:  { text: 'Saved', className: 'src-manual' },
  restore: { text: 'Restore point', className: 'src-restore' },
}

const timeAgo = (date) => {
  const s = Math.floor((Date.now() - new Date(date)) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

// A persistent, always-available "go back to an earlier version of this
// file" panel — unlike the chat's inline Undo button, this doesn't
// disappear when you switch files, close the chat, or reload the page.
export default function FileHistory({ projectId, filePath, onRestored }) {
  const [open, setOpen]         = useState(false)
  const [loading, setLoading]   = useState(false)
  const [versions, setVersions] = useState([])
  const [restoringId, setRestoringId] = useState(null)
  const boxRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const onClickOutside = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [open])

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get(`/files/history?projectId=${projectId}&filePath=${encodeURIComponent(filePath)}`)
      setVersions(data.data || [])
    } catch { toast.error('Could not load file history') }
    finally { setLoading(false) }
  }

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (next) load()
  }

  const restore = async (version) => {
    if (!window.confirm(`Restore this file to the version from ${timeAgo(version.createdAt)}? Your current content will be saved as a new restore point first, so you can always come back.`)) return
    setRestoringId(version._id)
    try {
      await api.post('/files/restore', { projectId, filePath, versionId: version._id })
      toast.success('File restored')
      setOpen(false)
      onRestored?.(filePath)
    } catch (e) {
      toast.error(e.response?.data?.message || 'Restore failed')
    } finally { setRestoringId(null) }
  }

  return (
    <div className="file-history-wrap" ref={boxRef}>
      <button className="editor-history-btn" title="Version history for this file — restore any earlier version" onClick={toggle}>
        <History size={13} /> History
      </button>
      {open && (
        <div className="file-history-panel">
          <div className="fh-header">Version history</div>
          {loading ? (
            <div className="fh-empty">Loading...</div>
          ) : versions.length === 0 ? (
            <div className="fh-empty">No earlier versions yet — versions are saved every time this file is edited (by you or AI).</div>
          ) : (
            <div className="fh-list">
              {versions.map(v => (
                <div key={v._id} className="fh-row">
                  <div className="fh-row-main">
                    <span className={`fh-badge ${SOURCE_LABEL[v.source]?.className || 'src-manual'}`}>
                      {SOURCE_LABEL[v.source]?.text || v.source}
                    </span>
                    <span className="fh-time">{timeAgo(v.createdAt)}</span>
                  </div>
                  {v.label && <div className="fh-label">{v.label}</div>}
                  <button className="fh-restore-btn" disabled={restoringId === v._id} onClick={() => restore(v)}>
                    {restoringId === v._id ? 'Restoring...' : 'Restore this version'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
