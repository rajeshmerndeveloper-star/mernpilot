import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../../services/api'

// "Feature recipes": pick a common job, answer one or two questions, get a precise task text (no AI call, instant).
export default function Recipes({ projectId, onBuilt }) {
  const [list, setList] = useState(null)
  const [open, setOpen] = useState(null)          // recipe id
  const [vals, setVals] = useState({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    api.get(`/ai/recipes/${projectId}`).then(r => live && setList(r.data.data.recipes || [])).catch(() => live && setList([]))
    return () => { live = false }
  }, [projectId])

  const pick = (r) => { setOpen(open === r.id ? null : r.id); setVals(Object.fromEntries(r.params.map(p => [p.key, p.type === 'select' ? (p.options?.[0] || '') : '']))) }
  const build = async (r) => {
    setBusy(true)
    try {
      const { data } = await api.post('/ai/recipes/build', { projectId, recipeId: r.id, values: vals })
      onBuilt(`${data.data.title}\n\n${data.data.description}`)
      setOpen(null); toast.success('Task text is on the left — edit it, then Start')
    } catch (e) { toast.error(e.response?.data?.message || 'Could not build the task') }
    finally { setBusy(false) }
  }
  if (!list?.length) return null
  return (
    <div className="tm-recipes">
      <h4>Common jobs — one click</h4>
      <div className="tm-rc-grid">
        {list.map(r => (
          <div key={r.id} className={`tm-rc ${open === r.id ? 'open' : ''}`}>
            <button className="tm-rc-head" onClick={() => pick(r)} aria-expanded={open === r.id}>
              <b>{r.title}</b><small>{r.desc}</small>
            </button>
            {open === r.id && (
              <div className="tm-rc-form">
                {r.params.map(p => (
                  <label key={p.key}><span>{p.label}</span>
                    {p.type === 'select' ? (
                      <select value={vals[p.key] || ''} onChange={e => setVals(v => ({ ...v, [p.key]: e.target.value }))}>
                        {(p.options || []).length === 0 && <option value="">(none found in this project)</option>}
                        {(p.options || []).map(o => <option key={o} value={o}>{o}</option>)}
                      </select>
                    ) : (
                      <>
                        <input value={vals[p.key] || ''} list={p.type === 'combo' ? `rc-${r.id}-${p.key}` : undefined} placeholder={p.placeholder || ''}
                          onChange={e => setVals(v => ({ ...v, [p.key]: e.target.value }))} />
                        {p.type === 'combo' && <datalist id={`rc-${r.id}-${p.key}`}>{(p.options || []).map(o => <option key={o} value={o} />)}</datalist>}
                      </>
                    )}
                  </label>
                ))}
                <button className="tm-primary" disabled={busy} onClick={() => build(r)}>{busy ? 'Building…' : 'Build the task'}</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
