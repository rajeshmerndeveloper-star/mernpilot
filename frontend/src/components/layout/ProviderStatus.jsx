// ProviderStatus.jsx — live AI provider health + Office Mode switch (Phase 1)
import { Lock } from 'lucide-react'
import { useEffect, useRef, useState, useCallback } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import './ProviderStatus.css'

export default function ProviderStatus() {
  const [open, setOpen] = useState(false)
  const [st, setSt] = useState(null)
  const [health, setHealth] = useState({})
  const [busy, setBusy] = useState(false)
  const box = useRef(null)

  const load = useCallback(async () => {
    try { const r = await api.get('/ai/status'); setSt(r.data.data) } catch {}
  }, [])

  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t) }, [load])
  useEffect(() => {
    const h = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])

  const toggleOffice = async () => {
    try {
      const r = await api.post('/ai/office-mode', { enabled: !st?.officeMode })
      setSt(r.data.data)
      toast.success(r.data.data.officeMode ? 'Office Mode is on: private and local AI only' : 'Office Mode OFF')
    } catch { toast.error('Could not switch mode') }
  }

  const testAll = async () => {
    setBusy(true)
    try { const r = await api.post('/ai/health'); setHealth(r.data.data); await load() }
    catch { toast.error('Health check failed') }
    setBusy(false)
  }

  const count = st?.count ?? 0
  const tone = !st ? 'idle' : st.officeMode ? 'office' : count === 0 ? 'bad' : 'ok'
  const label = !st ? 'AI …' : st.officeMode ? 'Office' : count === 0 ? 'No AI' : `AI · ${count}`

  return (
    <div className="ps-wrap" ref={box}>
      <button className={`ps-pill ps-t-${tone}`} onClick={() => setOpen(v => !v)} title="AI provider status">
        <span className="ps-dot" />{st?.officeMode && <Lock size={11} />}{label}
      </button>

      {open && st && (
        <div className="ps-panel">
          <div className="ps-head">
            <span className="ps-title">AI providers</span>
            <button className="ps-test" onClick={testAll} disabled={busy}>{busy ? 'Testing…' : 'Test all'}</button>
          </div>

          <label className="ps-office" onClick={toggleOffice}>
            <span className={`ps-switch ${st.officeMode ? 'on' : ''}`}><i /></span>
            <span>
              <b>Office Mode</b>
              <small>Company code goes only to Ollama / your private endpoint. Nothing online.</small>
            </span>
          </label>

          <div className="ps-list">
            {Object.entries(st.details).map(([name, d]) => {
              const h = health[name]
              const state = !d.hasKey ? 'off' : !d.allowed ? 'blocked' : d.coolingSec ? 'cool' : h ? (h.ok ? 'ok' : 'bad') : d.lastError ? 'warn' : 'ready'
              return (
                <div key={name} className="ps-row">
                  <span className={`ps-led ps-led-${state}`} />
                  <span className="ps-name">{name}{d.private ? ' ·private' : ''}</span>
                  <span className="ps-meta">
                    {!d.hasKey ? 'no key' : !d.allowed ? 'blocked (office)' : d.coolingSec ? `cooldown ${d.coolingSec}s`
                      : h ? (h.ok ? `${h.ms}ms · ${h.model}` : h.error)
                      : d.lastModel ? `${d.lastMs ?? '–'}ms · ${d.lastModel}` : 'ready'}
                  </span>
                </div>
              )
            })}
          </div>
          {count === 0 && <p className="ps-hint">Add a key in <code>backend/.env</code> (Groq / Gemini / OpenRouter are free) and restart.</p>}
        </div>
      )}
    </div>
  )
}
