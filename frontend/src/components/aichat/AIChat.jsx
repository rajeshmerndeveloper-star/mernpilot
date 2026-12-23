import { Sparkles, User, Wrench, X, Undo2 } from 'lucide-react'
import { useState, useEffect, useRef } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import { useProject } from '../../context/ProjectContext'
import { activeMention, applyMention } from './mentions'
import './AIChat.css'

const escHtml = (s) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')

const renderMarkdown = (text) => {
  return text
    .replace(/```(\w+)?\n?([\s\S]*?)```/g, (_,lang,code) =>
      `<pre class="code-block"><span class="lang-badge">${lang||'code'}</span><code>${escHtml(code.trim())}</code></pre>`)
    .replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/^### (.+)$/gm, '<h4>$1</h4>')
    .replace(/^## (.+)$/gm,  '<h3>$1</h3>')
    .replace(/^- (.+)$/gm,   '<li>$1</li>')
    .replace(/\n\n/g, '<br/><br/>')
}

const SUGGESTIONS = [
  'Explain the overall structure of this project',
  'What API endpoints does this project have?',
  'How does authentication work here?',
  'Which files handle database operations?',
  'Explain the main React components',
]

export default function AIChat({ projectId, projectName, scanSummary, onApplied, compact=false, activeFilePath=null }) {
  const { getChat, loadChatHistory, sendChatMessage, clearChatHistory } = useProject()
  const { messages, loading } = getChat(projectId)
  const [input,       setInput]       = useState('')
  const [loadingHist, setLoadingHist] = useState(messages.length === 0)
  const bottomRef   = useRef(null)
  const textareaRef = useRef(null)

  // "@" picker: files, functions, routes and models of this project
  const [mention, setMention] = useState(null)      // { start, end, query }
  const [picks, setPicks] = useState([])
  const [pickIdx, setPickIdx] = useState(0)
  useEffect(() => {
    if (!mention || !projectId) { setPicks([]); return }
    let live = true
    const t = setTimeout(() => {
      api.get(`/ai/symbols/${projectId}`, { params: { q: mention.query } })
        .then(r => { if (live) { setPicks(r.data.data.items || []); setPickIdx(0) } }).catch(() => live && setPicks([]))
    }, 120)
    return () => { live = false; clearTimeout(t) }
  }, [mention?.query, mention?.start, projectId])
  const track = (value, caret) => setMention(activeMention(value, caret))
  const choose = (item) => {
    if (!mention || !item) return
    const r = applyMention(input, mention, item.insert)
    setInput(r.text); setMention(null); setPicks([])
    requestAnimationFrame(() => { const el = textareaRef.current; if (el) { el.focus(); el.setSelectionRange(r.caret, r.caret) } })
  }

  // Chat -> file-edit flow: { msgId, filePath, loading, result, applying, applied }
  const [editBox, setEditBox] = useState(null)
  // Chat -> MULTI-file fix flow: { msgId, loading, result:{summary,changes[]}, applying, applied }
  const [multiBox, setMultiBox] = useState(null)

  useEffect(() => {
    if (!projectId) return
    loadChatHistory(projectId).finally(() => setLoadingHist(false))
  }, [projectId])

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages])

  const send = async () => {
    if (!input.trim() || loading) return
    const userMsg = input.trim()
    setInput('')
    // sendChatMessage lives in ProjectContext (always mounted), so switching
    // tabs or opening the Editor while this is in flight no longer loses it —
    // the reply lands in shared state and shows up wherever the chat is open.
    const result = await sendChatMessage(projectId, userMsg, activeFilePath)
    if (!result.ok) toast.error(result.error)
  }

  const clearChat = async () => {
    if (!window.confirm('Clear all chat history?')) return
    await clearChatHistory(projectId)
    toast.success('Chat cleared')
  }

  const handleKey = (e) => {
    if (mention && picks.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setPickIdx(i => (i + 1) % picks.length); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setPickIdx(i => (i - 1 + picks.length) % picks.length); return }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(picks[pickIdx]); return }
    }
    if (mention && e.key === 'Escape') { e.preventDefault(); setMention(null); return }
    if(e.key==='Enter' && !e.shiftKey){ e.preventDefault(); send() }
  }

  // Open the inline "turn this into a code change" box under a message
  const openEditBox = (msgId, files) => {
    setEditBox({ msgId, filePath: files[0]?.path || '', files, loading: false, result: null, applying: false, applied: false })
  }

  const proposeEdit = async (instruction) => {
    setEditBox(b => ({ ...b, loading: true, result: null, applied: false }))
    try {
      const { data } = await api.post('/ai/chat/propose-edit', {
        instruction, filePath: editBox.filePath, projectId,
      })
      setEditBox(b => ({ ...b, loading: false, result: data.data }))
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not propose edit')
      setEditBox(b => ({ ...b, loading: false }))
    }
  }

  const applyEdit = async () => {
    if (!editBox?.result?.canApply) return
    setEditBox(b => ({ ...b, applying: true }))
    try {
      await api.post('/ai/doctor/apply', {
        filePath: editBox.result.filePath,
        updatedContent: editBox.result.updatedContent,
        projectId,
        label: editBox.result.explanation?.slice(0, 120) || 'AI Chat code change',
      })
      toast.success(`Updated ${editBox.result.file}`)
      setEditBox(b => ({ ...b, applying: false, applied: true }))
      onApplied?.(editBox.result.filePath)
    } catch (e) {
      toast.error(e.response?.data?.message || 'Apply failed')
      setEditBox(b => ({ ...b, applying: false }))
    }
  }

  const undoEdit = async () => {
    try {
      await api.post('/ai/doctor/undo', { filePath: editBox.result.filePath, projectId })
      toast.success('Reverted to backup')
      setEditBox(b => ({ ...b, applied: false }))
    } catch (e) { toast.error(e.response?.data?.message || 'Undo failed') }
  }

  // ── Multi-file fix: expands to related files (via import graph) and
  // proposes a coordinated change across all of them in one shot ───────────
  const openMultiFix = async (msgId, instruction, files = []) => {
    const paths = files.map(f => f.path).filter(Boolean)
    const body = { instruction, projectId, files: paths, focus: activeFilePath || undefined }
    setMultiBox({ msgId, loading: true, plan: null, result: null, applying: false, applied: false })
    try {
      // 1) instant: which files will be used (and why) — shown before the AI starts writing
      const p = await api.post('/ai/multifix/plan', body)
      setMultiBox(b => (b?.msgId === msgId ? { ...b, plan: p.data.data.files } : b))
      // 2) the AI writes small edits; every file comes back with its own diff
      const { data } = await api.post('/ai/multifix/propose', body, { timeout: 180000 })
      setMultiBox(b => (b?.msgId === msgId ? { ...b, loading: false, result: data.data } : b))
    } catch (e) {
      toast.error(e.response?.data?.message || 'Multi-file fix failed')
      setMultiBox(b => (b?.msgId === msgId ? { ...b, loading: false, failed: e.response?.data?.message || 'Multi-file fix failed' } : b))
    }
  }

  const applyMultiFix = async () => {
    if (!multiBox?.result?.changes?.length) return
    setMultiBox(b => ({ ...b, applying: true }))
    try {
      const { data } = await api.post('/ai/multifix/apply', {
        projectId,
        changes: multiBox.result.changes.map(c => ({ path: c.path, updatedContent: c.updatedContent, explanation: c.explanation })),
      })
      const okCount = data.data.filter(r => r.ok).length
      toast.success(`Updated ${okCount}/${data.data.length} file(s)`)
      setMultiBox(b => ({ ...b, applying: false, applied: true }))
      onApplied?.(multiBox.result.changes[0]?.path)
    } catch (e) {
      toast.error(e.response?.data?.message || 'Apply failed')
      setMultiBox(b => ({ ...b, applying: false }))
    }
  }

  return (
    <div className={`ai-chat ${compact ? 'ai-chat-compact' : ''}`}>
      <div className="chat-header">
        <div className="chat-header-left">
          <div className="ai-avatar"><Sparkles size={18} /></div>
          <div>
            <div className="chat-title">MERNPilot AI</div>
            <div className="chat-sub">
              {scanSummary
                ? `${scanSummary.totalFiles} files · ${scanSummary.routes} routes · ${scanSummary.models} models`
                : 'Scan your project to enable full context'}
              {activeFilePath && (
                <span className="chat-grounded-file" title="This file's full content is sent with every message">
                  {' '}· {activeFilePath.split(/[\\/]/).pop()}
                </span>
              )}
            </div>
          </div>
        </div>
        {messages.length > 0 && (
          <button className="btn-clear-chat" onClick={clearChat}>Clear</button>
        )}
      </div>

      <div className="chat-messages">
        {loadingHist ? (
          <div className="spinner-wrap"><div className="spinner"/></div>
        ) : messages.length === 0 ? (
          <div className="chat-welcome">
            <div className="welcome-icon"><Sparkles size={30} /></div>
            <h3>Ask me anything about <span>{projectName}</span></h3>
            <p>I have context of your entire project. Try:</p>
            <div className="suggestions">
              {SUGGESTIONS.map((s,i) => (
                <button key={i} className="suggestion-chip"
                  onClick={() => { setInput(s); textareaRef.current?.focus() }}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : messages.map((msg, idx) => (
          <div key={msg._id || msg.createdAt} className={`message ${msg.role}`}>
            <div className="msg-avatar">{msg.role==='user' ? <User size={15} /> : <Sparkles size={15} />}</div>
            <div className="msg-body">
              {msg.role === 'assistant' ? (
                msg.streaming ? (
                  <div className="msg-content streaming-content">{msg.content}<span className="stream-cursor">▍</span></div>
                ) : (
                  <div className="msg-content ai-content"
                    dangerouslySetInnerHTML={{ __html: renderMarkdown(msg.content) }}/>
                )
              ) : (
                <div className="msg-content">{msg.content}</div>
              )}
              {msg.files?.length > 0 && (
                <div className="msg-files">
                  <span className="files-label">Context:</span>
                  {msg.files.map((f,i) => <span key={i} className="file-chip">{f.name}</span>)}
                </div>
              )}

              {msg.role === 'assistant' && msg.files?.length > 0 && (
                <div className="edit-trigger-row">
                  <button className="btn-turn-into-edit" onClick={() => openEditBox(msg._id, msg.files)}>
                    <Wrench size={13} /> Turn into code change
                  </button>
                  {msg.files.length > 1 && (
                    <button className="btn-multi-fix" onClick={() => openMultiFix(msg._id, messages[idx - 1]?.content || msg.content, msg.files)}>
                      <Wrench size={13} /> Fix across {msg.files.length} related files
                    </button>
                  )}
                </div>
              )}

              {editBox?.msgId === msg._id && (
                <div className="edit-box">
                  <div className="edit-box-row">
                    <select value={editBox.filePath} onChange={e => setEditBox(b => ({ ...b, filePath: e.target.value, result: null }))}>
                      {editBox.files.map((f,i) => <option key={i} value={f.path}>{f.name}</option>)}
                    </select>
                    <button
                      className="btn-propose"
                      disabled={editBox.loading}
                      onClick={() => proposeEdit(messages[idx - 1]?.content || msg.content)}
                    >
                      {editBox.loading ? 'Thinking...' : 'Propose Edit'}
                    </button>
                    <button className="btn-cancel-edit" onClick={() => setEditBox(null)}><X size={14} /></button>
                  </div>

                  {editBox.result && (
                    editBox.result.canApply ? (
                      <>
                        <p className="edit-explanation">{editBox.result.explanation}</p>
                        <div className="diff-view">
                          {editBox.result.diff.map((part, i) => (
                            <pre key={i} className={`diff-line ${part.added ? 'added' : part.removed ? 'removed' : 'unchanged'}`}>
                              {part.value}
                            </pre>
                          ))}
                        </div>
                        <div className="edit-box-row">
                          {!editBox.applied ? (
                            <button className="btn-apply-edit" onClick={applyEdit} disabled={editBox.applying}>
                              {editBox.applying ? 'Applying...' : `Confirm and write to ${editBox.result.file}`}
                            </button>
                          ) : (
                            <button className="btn-undo-edit" onClick={undoEdit}><Undo2 size={13} /> Undo</button>
                          )}
                        </div>
                      </>
                    ) : (
                      <p className="edit-explanation">{editBox.result.explanation}</p>
                    )
                  )}
                </div>
              )}

              {multiBox?.msgId === msg._id && (
                <div className="edit-box multi-fix-box">
                  <div className="edit-box-row multi-fix-header-row">
                    <span className="multi-fix-title"><Wrench size={13} /> Multi-file fix</span>
                    <button className="btn-cancel-edit" onClick={() => setMultiBox(null)}><X size={14} /></button>
                  </div>

                  {multiBox.plan && (
                    <div className="mf-plan">
                      <b>{multiBox.loading ? 'Looking at these files' : 'Files it looked at'}</b>
                      <ul>{multiBox.plan.map(f => <li key={f.rel}><code>{f.rel}</code><small>{f.why}</small></li>)}</ul>
                    </div>
                  )}
                  {multiBox.loading ? (
                    <div className="multi-fix-loading">
                      <span className="typing-indicator"><span/><span/><span/></span>
                      {multiBox.plan ? 'Writing small edits for these files…' : 'Choosing the files…'}
                    </div>
                  ) : multiBox.failed ? (
                    <p className="edit-explanation mf-failed">{multiBox.failed}</p>
                  ) : multiBox.result && (
                    <>
                      <p className="edit-explanation">{multiBox.result.summary || `Changes in ${multiBox.result.changes.length} file(s)`}</p>
                      {multiBox.result.changes.map((c) => (
                        <div key={c.path} className="multi-fix-file">
                          <div className="multi-fix-file-header">
                            <span className="multi-fix-file-name">{c.rel || c.name}{c.isNew ? ' (new)' : ''}</span>
                            <span className="multi-fix-file-explain">{c.explanation}</span>
                          </div>
                          <div className="diff-view diff-view-compact">
                            {c.diff.map((part, i) => (
                              <pre key={i} className={`diff-line ${part.added ? 'added' : part.removed ? 'removed' : 'unchanged'}`}>
                                {part.value}
                              </pre>
                            ))}
                          </div>
                        </div>
                      ))}
                      <div className="edit-box-row">
                        {!multiBox.applied ? (
                          <button className="btn-apply-edit" onClick={applyMultiFix} disabled={multiBox.applying}>
                            {multiBox.applying ? 'Applying...' : `Apply all (${multiBox.result.changes.length} file${multiBox.result.changes.length > 1 ? 's' : ''})`}
                          </button>
                        ) : (
                          <span className="multi-fix-applied-note">Applied. Use History on each file in the editor to undo individually if needed.</span>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
        {loading && !(messages[messages.length - 1]?.role === 'assistant' && messages[messages.length - 1]?.streaming) && (
          <div className="message assistant">
            <div className="msg-avatar"><Sparkles size={15} /></div>
            <div className="msg-body">
              <div className="typing-indicator"><span/><span/><span/></div>
            </div>
          </div>
        )}
        <div ref={bottomRef}/>
      </div>

      <div className="chat-input-area">
        {mention && picks.length > 0 && (
          <div className="mp-pick" role="listbox" aria-label="Mention a file, function, route or model">
            {picks.map((it, i) => (
              <button key={it.type + it.label + it.insert} role="option" aria-selected={i === pickIdx}
                className={`mp-item ${i === pickIdx ? 'on' : ''}`} onMouseDown={e => { e.preventDefault(); choose(it) }} onMouseEnter={() => setPickIdx(i)}>
                <span className={`mp-type t-${it.type}`}>{it.type}</span>
                <b>{it.label}</b><small>{it.detail}</small>
              </button>
            ))}
          </div>
        )}
        <textarea ref={textareaRef} className="chat-textarea"
          placeholder="Ask anything about your project…  Type @ to point at a file, function, route or model"
          value={input} onChange={e => { setInput(e.target.value); track(e.target.value, e.target.selectionStart) }}
          onClick={e => track(input, e.target.selectionStart)} onKeyUp={e => { if (/Arrow(Left|Right)|Home|End/.test(e.key)) track(input, e.target.selectionStart) }}
          onKeyDown={handleKey} onBlur={() => setTimeout(() => setMention(null), 150)} rows={2} disabled={loading}/>
        <button className="btn-send-chat" onClick={send} disabled={loading||!input.trim()}>
          {loading ? <span className="btn-loader"/> : '→'}
        </button>
      </div>
    </div>
  )
}
