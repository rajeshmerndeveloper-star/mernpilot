// ChangeReview — the diff gate: pick files, apply, undo. Nothing touches disk before "Apply".
import { useState, useMemo } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import Diff from '../common/Diff'
import Icon from './Icon'

export default function ChangeReview({ projectId, changes = [], rejected = [], applied, onApplied, onUndone, onFilesChanged }) {
  const [picked, setPicked] = useState(() => new Set(changes.filter(c => !c.unchanged).map(c => c.path)))
  const [busy, setBusy] = useState(false)
  const toggle = (p) => setPicked(s => { const n = new Set(s); n.has(p) ? n.delete(p) : n.add(p); return n })
  const chosen = useMemo(() => changes.filter(c => picked.has(c.path)), [changes, picked])
  const totals = useMemo(() => chosen.reduce((a, c) => ({ add: a.add + c.added, del: a.del + c.removed }), { add: 0, del: 0 }), [chosen])

  const apply = async () => {
    if (!chosen.length || busy) return
    setBusy(true)
    try {
      const { data } = await api.post('/ai/agent/apply', { projectId, fixes: chosen.map(c => ({ filePath: c.path, content: c.content })) })
      const { applied: ok, failed } = data.data
      failed.forEach(f => toast.error(`${f.path}: ${f.reason}`))
      if (ok.length) { toast.success(`Applied ${ok.length} file${ok.length > 1 ? 's' : ''} — backups saved`); onApplied(ok); onFilesChanged?.(ok.map(a => a.path)) }
    } catch (e) { toast.error(e.response?.data?.message || 'Apply failed') }
    finally { setBusy(false) }
  }
  const undo = async () => {
    if (busy || !window.confirm(`Undo ${applied.items.length} file change${applied.items.length > 1 ? 's' : ''}? Files return to their previous content.`)) return
    setBusy(true)
    try {
      const { data } = await api.post('/ai/agent/rollback', { projectId, items: applied.items })
      data.data.failed.forEach(f => toast.error(`${f.path}: ${f.reason}`))
      if (data.data.restored.length) { toast.success('Rolled back'); onUndone(); onFilesChanged?.(data.data.restored.map(r => r.path)) }
    } catch (e) { toast.error(e.response?.data?.message || 'Rollback failed') }
    finally { setBusy(false) }
  }

  if (!changes.length && !rejected.length) return null
  return (
    <section className="ag-review" aria-label="Proposed changes">
      <header className="ag-review-h">
        <h4>{applied ? (applied.undone ? 'Changes undone' : 'Changes applied') : `Proposed changes · ${changes.length} file${changes.length === 1 ? '' : 's'}`}</h4>
        {!applied && changes.length > 1 && <button className="ag-link" onClick={() => setPicked(picked.size === changes.length ? new Set() : new Set(changes.map(c => c.path)))}>{picked.size === changes.length ? 'Select none' : 'Select all'}</button>}
      </header>

      {applied
        ? <ul className="ag-applied">{applied.items.map(i => <li key={i.path}><Icon name={applied.undone ? 'undo' : 'check'} size={12} /><code>{i.path}</code>{i.isNew && <em>new</em>}</li>)}</ul>
        : changes.map(c => <Diff key={c.path} change={c} selected={picked.has(c.path)} onToggle={toggle} defaultOpen={changes.length <= 2} />)}

      {rejected.length > 0 && (
        <details className="ag-rejected"><summary>{rejected.length} proposed file{rejected.length > 1 ? 's were' : ' was'} blocked</summary>
          <ul>{rejected.map((r, i) => <li key={i}><code>{r.path}</code> — {r.reason}</li>)}</ul></details>
      )}

      <footer className="ag-review-f">
        {!applied && <>
          <button className="ag-btn primary" disabled={!chosen.length || busy} onClick={apply}>{busy ? 'Applying…' : `Apply ${chosen.length} file${chosen.length === 1 ? '' : 's'}`}</button>
          <span className="ag-note"><b className="add">+{totals.add}</b> <b className="del">−{totals.del}</b> · a backup is saved first</span>
        </>}
        {applied && !applied.undone && <button className="ag-btn" disabled={busy} onClick={undo}><Icon name="undo" size={12} />{busy ? 'Undoing…' : 'Undo'}</button>}
      </footer>
    </section>
  )
}
