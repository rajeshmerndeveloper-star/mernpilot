import { useEffect, useRef, useState } from 'react'
import api from '../../services/api'
import { classifyLines, fmtElapsed } from './liveLines'

const SHOW_LINES = 400

// Live view of a running task: what it is doing now (steps) and the AI's output as it is written, line by line.
export default function LivePanel({ taskId, working, failed }) {
  const [steps, setSteps] = useState([])
  const [stream, setStream] = useState({ n: 0, label: '', text: '' })
  const [meta, setMeta] = useState({ stage: '', label: '', elapsedMs: 0, active: false })
  const cur = useRef({ since: 0, sn: 0, off: 0 })
  const codeRef = useRef(null), stepsRef = useRef(null), stick = useRef(true)

  useEffect(() => {
    cur.current = { since: 0, sn: 0, off: 0 }; setSteps([]); setStream({ n: 0, label: '', text: '' })
    if (!taskId || !(working || failed)) return
    let alive = true, timer
    const tick = async () => {
      try {
        const { since, sn, off } = cur.current
        const { data } = await api.get(`/tasks/${taskId}/live`, { params: { since, sn, off } })
        if (!alive) return
        const d = data.data
        if (d.steps.length) setSteps(s => [...s, ...d.steps].slice(-200))
        cur.current.since = d.lastSeq
        const base = d.stream.reset ? '' : null
        setStream(s => ({ n: d.stream.n, label: d.stream.label, text: (base === null ? s.text : '') + d.stream.text }))
        cur.current.sn = d.stream.n; cur.current.off = d.stream.len
        setMeta({ stage: d.stage, label: d.label, elapsedMs: d.elapsedMs, active: d.active })
      } catch { /* a missed poll is fine */ }
      if (alive && working) timer = setTimeout(tick, 700)
    }
    tick()
    return () => { alive = false; clearTimeout(timer) }
  }, [taskId, working, failed])

  const { lines, writing } = classifyLines(stream.text)
  const shown = lines.slice(-SHOW_LINES), hidden = lines.length - shown.length
  useEffect(() => { if (stick.current && codeRef.current) codeRef.current.scrollTop = codeRef.current.scrollHeight }, [stream.text])
  useEffect(() => { if (stepsRef.current) stepsRef.current.scrollTop = stepsRef.current.scrollHeight }, [steps.length])
  const last = steps[steps.length - 1]

  if (!working && !failed) return null
  if (!steps.length && !stream.text) return <div className="tm-working"><span className="tm-spin" />Starting…</div>
  return (
    <section className="lv" aria-live="polite">
      <header className="lv-head">
        {working ? <span className="tm-spin" /> : <span className="lv-stop">!</span>}
        <b>{working ? `${meta.label || 'Task'} is working` : 'What it did before it stopped'}</b>
        {working && <time>{fmtElapsed(meta.elapsedMs)}</time>}
        {working && last && <span className="lv-now" title={last.msg}>{last.msg}</span>}
      </header>
      <div className="lv-grid">
        <div className="lv-steps" ref={stepsRef}>
          {steps.map(s => <div key={s.n} className="lv-step"><time>{new Date(s.t).toLocaleTimeString([], { hour12: false })}</time><span>{s.msg}</span></div>)}
        </div>
        <div className="lv-code-wrap">
          <div className="lv-code-head"><span>{stream.label ? `${stream.label} — output` : 'Output'}</span>{writing && <b>writing {writing.file}</b>}<small>{lines.length} line{lines.length === 1 ? '' : 's'}</small></div>
          <div className="lv-code" ref={codeRef} onScroll={e => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 }}>
            {hidden > 0 && <div className="lv-line plain"><i /><code>… {hidden} earlier lines</code></div>}
            {shown.map(l => <div key={l.n} className={`lv-line ${l.cls}`}><i>{l.n}</i><code>{l.text || ' '}</code></div>)}
            {working && <div className="lv-line plain"><i /><code className="lv-cursor">▍</code></div>}
          </div>
        </div>
      </div>
    </section>
  )
}
