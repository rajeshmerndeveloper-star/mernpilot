// InlineEdit — Cursor-style Ctrl+K: describe a change, review the diff, accept (undoable with Ctrl+Z) or reject.
import { X } from 'lucide-react'
import { useState, useEffect, useRef, useMemo } from 'react'
import api from '../../services/api'
import { lineDiff } from '../common/lineDiff'
import './InlineEdit.css'

export default function InlineEdit({ editor, file, projectId, onClose }) {
  const [text, setText] = useState('')
  const [phase, setPhase] = useState('input')       // input | loading | review
  const [res, setRes] = useState(null)
  const [error, setError] = useState('')
  const input = useRef(null)
  const snap = useRef(null)                          // the lines this request is about

  useEffect(() => {
    const sel = editor.getSelection(), model = editor.getModel()
    let start = sel.startLineNumber, end = sel.endLineNumber
    if (!sel.isEmpty() && sel.endColumn === 1 && end > start) end -= 1   // selection ended at the start of the next line
    snap.current = { start, end, text: model.getValueInRange({ startLineNumber: start, startColumn: 1, endLineNumber: end, endColumn: model.getLineMaxColumn(end) }), hadSelection: !sel.isEmpty() }
    input.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const diff = useMemo(() => (res ? lineDiff(res.original, res.replacement) : []), [res])
  const submit = async () => {
    if (!text.trim() || phase === 'loading') return
    setPhase('loading'); setError('')
    try {
      const { data } = await api.post('/ai/inline-edit', {
        projectId, filePath: file.path, fileContent: editor.getValue(),
        startLine: snap.current.start, endLine: snap.current.end, instruction: text.trim(),
      }, { timeout: 120000 })
      setRes(data.data); setPhase('review')
    } catch (e) { setError(e.response?.data?.message || 'The AI could not do that.'); setPhase('input') }
  }
  const accept = () => {
    const model = editor.getModel(), { start, end, text: was } = snap.current
    const range = { startLineNumber: start, startColumn: 1, endLineNumber: end, endColumn: model.getLineMaxColumn(end) }
    if (model.getValueInRange(range) !== was) { setError('The code changed while the AI was working. Run it again.'); setPhase('input'); return }
    editor.pushUndoStop()
    editor.executeEdits('mernpilot-inline', [{ range, text: res.replacement }])
    editor.pushUndoStop()
    onClose()
  }
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose() }
    else if (e.key === 'Enter' && !e.shiftKey && phase === 'input') { e.preventDefault(); submit() }
    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && phase === 'review') { e.preventDefault(); accept() }
  }

  return (
    <div className="ie" role="dialog" aria-label="AI edit" onKeyDown={onKey}>
      <div className="ie-row">
        <span className="ie-tag">AI edit</span>
        <input ref={input} className="ie-input" value={text} disabled={phase !== 'input'} onChange={e => setText(e.target.value)}
          placeholder={snap.current?.hadSelection ? 'What should change in the selection?' : 'What should change on this line?'} aria-label="Instruction" />
        {phase === 'input' && <button className="ie-btn primary" disabled={!text.trim()} onClick={submit}>Generate</button>}
        {phase === 'loading' && <span className="ie-wait"><i />Thinking…</span>}
        <button className="ie-x" onClick={onClose} aria-label="Close"><X size={14} /></button>
      </div>
      {error && <p className="ie-error">{error}</p>}
      {phase === 'review' && res && <>
        <pre className="ie-diff">{diff.map((d, i) => <div key={i} className={`ln ${d.type}`}>{d.type === 'add' ? '+ ' : d.type === 'del' ? '− ' : '  '}{d.text || ' '}</div>)}</pre>
        {res.explanation && <p className="ie-note">{res.explanation}</p>}
        {res.warning && <p className="ie-warn">{res.warning}</p>}
        {res.repaired && <p className="ie-note">The first attempt had a syntax error; it was fixed automatically.</p>}
        <div className="ie-row end">
          <span className="ie-hint"><kbd>Ctrl</kbd>+<kbd>Enter</kbd> accept · <kbd>Esc</kbd> reject · Ctrl+Z undoes</span>
          <button className="ie-btn" onClick={onClose}>Reject</button>
          <button className="ie-btn primary" onClick={accept}>Accept</button>
        </div>
      </>}
    </div>
  )
}
