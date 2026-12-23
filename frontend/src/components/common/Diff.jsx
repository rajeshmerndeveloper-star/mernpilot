// Shared unified-diff viewer (Task Mode + Agent panel). Pass a change: { path, isNew, patch }.
// Optional selection: pass `selected` + `onToggle` to render a checkbox.
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import './Diff.css'

export function diffBody(patch) {
  const lines = (patch || '').split('\n')
  const start = lines.findIndex(l => l.startsWith('@@'))
  return start < 0 ? [] : lines.slice(start)
}

export default function Diff({ change, selected, onToggle, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen)
  const body = diffBody(change.patch)
  const add = change.added ?? body.filter(l => l.startsWith('+')).length
  const del = change.removed ?? body.filter(l => l.startsWith('-')).length
  const path = change.path || change.rel
  return (
    <div className={`df ${onToggle && !selected ? 'off' : ''}`}>
      <div className="df-head">
        {onToggle && <input type="checkbox" className="df-check" checked={!!selected} onChange={() => onToggle(path)} aria-label={`Include ${path}`} />}
        <button className="df-toggle" onClick={() => setOpen(v => !v)} aria-expanded={open}>
          <span className="df-caret">{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span>
          <span className="df-file">{path}</span>
          {change.isNew && <span className="df-tag">new</span>}
          {change.unchanged && <span className="df-tag mute">no change</span>}
          <span className="df-add">+{add}</span><span className="df-del">−{del}</span>
        </button>
      </div>
      {open && <pre className="df-body">{body.length ? body.map((l, i) =>
        <div key={i} className={l.startsWith('+') ? 'ln add' : l.startsWith('-') ? 'ln del' : l.startsWith('@@') ? 'ln hunk' : 'ln'}>{l || ' '}</div>
      ) : <div className="ln">{change.unchanged ? 'Identical to the current file.' : 'No textual diff.'}</div>}</pre>}
    </div>
  )
}
