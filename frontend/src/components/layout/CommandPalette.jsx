import { useEffect, useMemo, useRef, useState } from 'react'
import { Search, File, CornerDownLeft } from 'lucide-react'
import './CommandPalette.css'

// every typed character must appear in order; earlier and tighter matches rank higher
export function fuzzyScore(query, text) {
  const q = query.toLowerCase(), t = text.toLowerCase()
  const direct = t.indexOf(q)
  if (direct >= 0) return direct
  let i = 0, start = -1, last = 0
  for (let j = 0; j < t.length && i < q.length; j++) if (t[j] === q[i]) { if (start < 0) start = j; last = j; i++ }
  return i === q.length ? 1000 + (last - start) + start : -1
}

export default function CommandPalette({ commands, files, onClose }) {
  const [q, setQ] = useState('')
  const [index, setIndex] = useState(0)
  const listRef = useRef(null)

  const results = useMemo(() => {
    const rank = (list) => list.map(c => ({ c, s: q ? fuzzyScore(q, c.label) : 0 })).filter(x => x.s >= 0).sort((a, b) => a.s - b.s).map(x => x.c)
    return q ? [...rank(commands), ...rank(files).slice(0, 30)] : commands
  }, [q, commands, files])

  useEffect(() => { setIndex(0) }, [q])
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [index])

  const run = (c) => { if (!c) return; onClose(); c.run() }
  const onKey = (e) => {
    if (e.key === 'Escape') onClose()
    else if (e.key === 'ArrowDown') { e.preventDefault(); setIndex(i => Math.min(i + 1, results.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); run(results[index]) }
  }

  return (
    <div className="pal-overlay" onMouseDown={onClose}>
      <div className="pal" role="dialog" aria-modal="true" aria-label="Command palette" onMouseDown={e => e.stopPropagation()}>
        <div className="pal-input">
          <Search size={17} />
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKey} placeholder="Jump to a screen, open a file, run an action" aria-label="Search commands and files" />
          <kbd>Esc</kbd>
        </div>
        <div className="pal-list" role="listbox" ref={listRef}>
          {results.length === 0 && <p className="pal-none">No screen or file matches “{q}”.</p>}
          {results.map((c, i) => {
            const Icon = c.icon || File
            return (
              <button key={c.key} role="option" aria-selected={i === index} className="pal-item" onMouseMove={() => setIndex(i)} onClick={() => run(c)}>
                <Icon size={15} />
                <span className="pal-label">{c.label}</span>
                <span className="pal-hint">{c.hint}</span>
                {i === index && <CornerDownLeft size={13} />}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
