import { GraduationCap, Sparkles, PencilLine, X } from 'lucide-react'
import { useRef, useEffect, useState } from 'react'
import '../../utils/monacoSetup'
import Editor from '@monaco-editor/react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import { THEMES, registerMonacoThemes, monacoThemeName } from '../../utils/editorThemes'
import FileHistory from './FileHistory'
import InlineEdit from './InlineEdit'
import { registerCompletions } from './completions'
import './CodeEditor.css'

const LANG_MAP = {
  js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
  css: 'css', html: 'html', json: 'json', md: 'markdown',
  env: 'plaintext', txt: 'plaintext', yaml: 'yaml', yml: 'yaml',
}

function getLang(filename) {
  const ext = filename?.split('.').pop()?.toLowerCase()
  return LANG_MAP[ext] || 'plaintext'
}

export default function CodeEditor({ file, onChange, onSave, projectId, themeId = 'mp-dark', onThemeChange, onRestored }) {
  const editorRef = useRef(null)
  const lang = getLang(file.name)

  // ── Learning Mode (Phase 3.4) — select any code, get a plain-English popup ──
  const [learningMode, setLearningMode] = useState(false)
  const [popup, setPopup] = useState(null) // { top, left, snippet, explanation, loading }

  // ── Cursor-style AI: Ctrl+K inline edit + Tab ghost-text completion ──
  const [inlineOpen, setInlineOpen] = useState(false)
  const [autoComplete, setAutoComplete] = useState(() => { try { return localStorage.getItem('mp.ai.complete') !== 'off' } catch { return true } })
  const aiRef = useRef({})
  aiRef.current = { enabled: autoComplete, projectId, filePath: file.path, getSelection: () => editorRef.current?.getSelection(),
    onPause: () => { setAutoComplete(false); toast('Autocomplete paused — the AI provider is not responding. Re-enable it from the toolbar.', { duration: 5000 }) } }
  const completionsRef = useRef(null)
  useEffect(() => () => completionsRef.current?.dispose(), [])
  const toggleAutoComplete = () => setAutoComplete(v => { const n = !v; try { localStorage.setItem('mp.ai.complete', n ? 'on' : 'off') } catch {} return n })
  const popupTimer = useRef(null)

  const explainSelection = async (snippet, top, left) => {
    setPopup({ top, left, snippet, explanation: '', loading: true })
    try {
      const { data } = await api.post('/ai/explain-snippet', {
        snippet, filePath: file.path, projectId,
      })
      setPopup(p => p && { ...p, explanation: data.data.explanation, loading: false })
    } catch (e) {
      toast.error(e.response?.data?.message || 'Explain failed')
      setPopup(null)
    }
  }

  const handleMount = (editor, monacoInstance) => {
    editorRef.current = editor
    registerMonacoThemes(monacoInstance)
    monacoInstance.editor.setTheme(monacoThemeName(themeId))
    // Ctrl+S / Cmd+S to save
    editor.addCommand(
      monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS,
      () => { onSave(editor.getValue()) }
    )

    editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyK, () => setInlineOpen(true))
    completionsRef.current?.dispose()
    completionsRef.current = registerCompletions(monacoInstance, aiRef)

    editor.onDidChangeCursorSelection((e) => {
      if (!learningModeRef.current) return
      const selection = editor.getSelection()
      const text = editor.getModel().getValueInRange(selection)
      if (!text || text.trim().length < 6) { setPopup(null); return }

      const endPos = { lineNumber: e.selection.endLineNumber, column: e.selection.endColumn }
      const coords = editor.getScrolledVisiblePosition(endPos)
      const container = editor.getDomNode()
      const rect = container.getBoundingClientRect()

      // wait until the selection stops changing — dragging would otherwise fire an AI call per mouse move
      clearTimeout(popupTimer.current)
      popupTimer.current = setTimeout(() => explainSelection(text.trim(), (coords?.top || 0) + rect.top + 20, (coords?.left || 0) + rect.left), 700)
    })
  }

  // Ref so the Monaco callback (registered once on mount) always sees the latest toggle state
  const learningModeRef = useRef(learningMode)
  useEffect(() => { learningModeRef.current = learningMode }, [learningMode])
  useEffect(() => { if (!learningMode) setPopup(null) }, [learningMode])

  return (
    <div className="code-editor-wrap">
      <div className="editor-info-bar">
        <span className="editor-filename">{file.name}</span>
        <span className="editor-path">{file.path}</span>
        <span className="editor-lang">{lang}</span>
        {onThemeChange && (
          <select
            className="editor-theme-select"
            title="Editor & terminal colour theme"
            value={themeId}
            onChange={e => onThemeChange(e.target.value)}
          >
            {Object.entries(THEMES).map(([id, t]) => (
              <option key={id} value={id}>{t.label}</option>
            ))}
          </select>
        )}
        <button
          className={`editor-learning-btn ${learningMode ? 'active' : ''}`}
          title="Learning Mode — select any code to get a plain-English explanation"
          onClick={() => setLearningMode(v => !v)}
        >
          <GraduationCap size={13} /> Learning mode {learningMode ? 'ON' : 'OFF'}
        </button>
        <button className={`editor-ai-btn ${autoComplete ? 'active' : ''}`} onClick={toggleAutoComplete}
          title="Tab-completion: AI suggests the next lines as you type (grey text, press Tab to accept)"><Sparkles size={13} /> Autocomplete {autoComplete ? 'ON' : 'OFF'}</button>
        <button className="editor-ai-btn" onClick={() => editorRef.current && setInlineOpen(true)} title="Edit the selection with AI (Ctrl+K)"><PencilLine size={13} /> Edit <kbd>Ctrl+K</kbd></button>
        <FileHistory projectId={projectId} filePath={file.path} onRestored={onRestored} />
        <button className="editor-save-btn"
          onClick={() => onSave(editorRef.current?.getValue())}>
          Save  <kbd>Ctrl+S</kbd>
        </button>
      </div>
      <Editor
        height="calc(100% - 36px)"
        language={lang}
        value={file.content || ''}
        onChange={onChange}
        onMount={handleMount}
        theme={monacoThemeName(themeId)}
        options={{
          fontSize: 14,
          fontFamily: "'JetBrains Mono Variable', 'Fira Code', monospace",
          fontLigatures: true,
          minimap: { enabled: true, scale: 1 },
          lineNumbers: 'on',
          scrollBeyondLastLine: false,
          wordWrap: 'on',
          tabSize: 2,
          renderWhitespace: 'selection',
          bracketPairColorization: { enabled: true },
          smoothScrolling: true,
          cursorBlinking: 'smooth',
          cursorSmoothCaretAnimation: 'on',
          padding: { top: 12 },
          inlineSuggest: { enabled: true },
        }}
      />

      {inlineOpen && editorRef.current && (
        <InlineEdit editor={editorRef.current} file={file} projectId={projectId}
          onClose={() => { setInlineOpen(false); editorRef.current?.focus() }} />
      )}

      {popup && (
        <div className="learning-popup" style={{ top: popup.top, left: popup.left }}>
          <div className="learning-popup-header">
            <span><GraduationCap size={14} /> Learning mode</span>
            <button onClick={() => setPopup(null)} aria-label="Close"><X size={14} /></button>
          </div>
          {popup.loading ? (
            <div className="learning-popup-loading">Thinking...</div>
          ) : (
            <div className="learning-popup-body">{popup.explanation}</div>
          )}
        </div>
      )}
    </div>
  )
}
