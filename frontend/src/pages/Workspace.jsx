import { useState, useEffect, useCallback, lazy, Suspense } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import api from '../services/api'
import { useProject } from '../context/ProjectContext'
import FileTree        from '../components/filetree/FileTree'
// Monaco is large: load it only when a file is opened, so the workspace itself appears fast
const CodeEditor = lazy(() => import('../components/editor/CodeEditor'))
import APITester       from '../components/apitester/APITester'
import AIChat          from '../components/aichat/AIChat'
import AIDoctor        from '../components/aidoctor/AIDoctor'
import DataFlowViewer  from '../components/dataflow/DataFlowViewer'
import DocGenerator    from '../components/docgen/DocGenerator'
import SecurityScanner from '../components/security/SecurityScanner'
import PerformanceAnalyzer from '../components/performance/PerformanceAnalyzer'
import GitPanel         from '../components/git/GitPanel'
import ProjectScanner  from '../components/scanner/ProjectScanner'
import ArchitectureViewer from '../components/architecture/ArchitectureViewer'
import MongoViewer     from '../components/mongoviewer/MongoViewer'
import TerminalPanel    from '../components/terminal/TerminalPanel'
import PanelGroupDropdown from '../components/workspace/PanelGroupDropdown'
import AgentPanel from '../components/agentpanel/AgentPanel'
import CopilotPanel from '../components/copilot/CopilotPanel'
import TaskMode from '../components/taskmode/TaskMode'
import LearnMode from '../components/learn/LearnMode'
import TeamPanel from '../components/team/TeamPanel'
import { getStoredThemeId, setStoredThemeId } from '../utils/editorThemes'
import './Workspace.css'

// Pinned = always visible in the topbar. Everything else is grouped into a
// dropdown so the topbar doesn't turn into a wall of 12+ tabs.
const PINNED_PANELS = [
  { id:'editor',  label:'Editor',  icon:'⬜' },
  { id:'ai-chat', label:'AI Chat', icon:'⚡' },
  { id:'copilot', label:'Copilot',   icon:'✨' },
  { id:'task',    label:'Task Mode', icon:'🎯' },
  { id:'learn',   label:'Learn',     icon:'🎓' },
  { id:'mongo',   label:'MongoDB', icon:'🗄' },
]

const PANEL_GROUPS = [
  { id:'quality', label:'Check', icon:'🛡️', items: [
    { id:'agent',       label:'Agents',      icon:'🤖' },
    { id:'ai-doctor',   label:'AI Doctor',   icon:'🩺' },
    { id:'security',    label:'Security',    icon:'🛡️' },
    { id:'performance', label:'Performance', icon:'⚡' },
    { id:'scanner',     label:'Scanner',     icon:'◈'  },
  ]},
  { id:'source', label:'Project', icon:'⎇', items: [
    { id:'git',  label:'Git',  icon:'⎇'  },
    { id:'docs', label:'Docs', icon:'📝' },
    { id:'team', label:'Team playbook', icon:'👥' },
  ]},
  { id:'insights', label:'Insights', icon:'⬡', items: [
    { id:'dataflow',     label:'Data Flow',    icon:'⇢'  },
    { id:'architecture', label:'Architecture', icon:'⬡'  },
    { id:'api-tester',   label:'API Tester',   icon:'⊕'  },
  ]},
]

export default function Workspace() {
  const { id } = useParams()
  const navigate = useNavigate()
  const {
    currentProject, setCurrentProject,
    openFiles, activeFile, setActiveFile,
    openFile, closeFile, updateFileContent, markFileSaved
  } = useProject()

  const [tree,        setTree]        = useState([])
  const [treeLoading, setTreeLoading] = useState(true)
  const [activePanel, setActivePanel] = useState('editor')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [scanSummary, setScanSummary] = useState(null)
  const [explainPanel,setExplainPanel]= useState(null)
  const [explaining,  setExplaining]  = useState(false)
  const [askAiOpen,   setAskAiOpen]   = useState(false)   // "Ask AI" dock inside the Editor page
  const [gitStatusMap,setGitStatusMap]= useState({})       // filepath -> 'M' | 'A' | 'D' | '?' for the file-tree badges
  const [terminalOpen, setTerminalOpen] = useState(false)
  const [terminalMounted, setTerminalMounted] = useState(false) // spawn shell lazily, keep it alive once opened
  const [dockH, setDockH] = useState(() => { try { return Math.max(140, parseInt(localStorage.getItem('mp.dock.h'), 10) || 300) } catch { return 300 } })
  const [dockDrag, setDockDrag] = useState(false)

  // drag the top edge of the terminal dock to resize it (height is remembered)
  const startDockDrag = (e) => {
    e.preventDefault()
    const startY = e.clientY, startH = dockH
    let latest = startH
    setDockDrag(true)
    const move = (ev) => { latest = Math.max(140, Math.min(window.innerHeight * 0.8, startH + (startY - ev.clientY))); setDockH(latest) }
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setDockDrag(false)
      try { localStorage.setItem('mp.dock.h', String(Math.round(latest))) } catch {}
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  const [themeId, setThemeId] = useState(getStoredThemeId())
  const [pendingDoctorError, setPendingDoctorError] = useState(null) // error text from terminal -> AI Doctor
  const [pendingTerminalCommand, setPendingTerminalCommand] = useState(null) // command from AI Doctor -> terminal

  const sendTerminalErrorToDoctor = (errorText) => {
    setPendingDoctorError(errorText)
    setActivePanel('ai-doctor')
  }

  const runInTerminal = (cmd) => {
    setTerminalMounted(true)
    setTerminalOpen(true)
    setPendingTerminalCommand(cmd)
  }

  const toggleTerminal = () => {
    setTerminalOpen(v => !v)
    setTerminalMounted(true)
  }

  const handleThemeChange = (id) => {
    setThemeId(id)
    setStoredThemeId(id)
  }

  // Pull git status and turn it into a quick filepath -> badge letter map, so the
  // Explorer sidebar can show "what changed" without opening the Git tab at all.
  const refreshGitBadges = useCallback(async () => {
    try {
      const { data } = await api.get(`/git/status/${id}`)
      const map = {}
      for (const f of data.data?.status || []) {
        const s = (f.status || '').toLowerCase()
        map[f.filepath] = s.includes('delet') ? 'D' : s.includes('new') || s.includes('untrack') ? 'A' : s.includes('modif') ? 'M' : '?'
      }
      setGitStatusMap(map)
    } catch { /* not a git repo, or git tab never touched — fine, just no badges */ }
  }, [id])

  // Reload the explorer, git badges, and any OPEN editor tabs for files that AI/Task Mode just wrote
  // (otherwise the editor would show stale text and a later Ctrl+S could overwrite the new code).
  const refreshFileTree = useCallback(async (changedPaths = []) => {
    try {
      const { data } = await api.get(`/files/tree?projectId=${id}`)
      setTree(data.data || [])
    } catch {}
    for (const p of changedPaths) {
      if (!openFiles.some(f => f.path === p)) continue
      try {
        const { data } = await api.get(`/files/read?path=${encodeURIComponent(p)}&projectId=${id}`)
        updateFileContent(p, data.data.content)
        markFileSaved(p)
      } catch {}
    }
    refreshGitBadges()
  }, [id, openFiles, refreshGitBadges])

  useEffect(() => {
    api.get(`/projects/${id}`)
      .then(({ data }) => {
        setCurrentProject(data.data)
        return api.get(`/files/tree?projectId=${id}`)
      })
      .then(({ data }) => setTree(data.data || []))
      .catch(() => { toast.error('Failed to load workspace'); navigate('/dashboard') })
      .finally(() => setTreeLoading(false))
    refreshGitBadges()
  }, [id])

  const handleFileClick = async (file) => {
    if (file.type === 'dir') return
    const already = openFiles.find(f => f.path === file.path)
    if (already) { setActiveFile(file.path); setActivePanel('editor'); return }
    try {
      const { data } = await api.get(`/files/read?path=${encodeURIComponent(file.path)}&projectId=${id}`)
      openFile({ ...file, content: data.data.content })
      setActivePanel('editor')
    } catch { toast.error('Cannot read file') }
  }

  const handleExplainFile = async (file) => {
    if (!file || file.type === 'dir') return
    setExplaining(true)
    setExplainPanel(null)
    try {
      const { data } = await api.post('/ai/explain', { filePath: file.path, projectId: id })
      setExplainPanel({ file: file.name, explanation: data.data.explanation })
    } catch (e) {
      toast.error(e.response?.data?.message || 'Explain failed — check OPENROUTER_API_KEY')
    } finally { setExplaining(false) }
  }

  const handleSave = useCallback(async (path, content) => {
    try {
      await api.post('/files/save', { path, content, projectId: id })
      markFileSaved(path)
      toast.success('Saved', { duration: 1200 })
      refreshGitBadges()
    } catch { toast.error('Save failed') }
  }, [id])

  // Called by AI Doctor after it writes a fix to disk — jump straight to that file
  const handleFixApplied = useCallback(async (filePath) => {
    try {
      const { data } = await api.get(`/files/read?path=${encodeURIComponent(filePath)}&projectId=${id}`)
      const name = filePath.split(/[\\/]/).pop()
      openFile({ path: filePath, name, type: 'file', content: data.data.content })
      setActivePanel('editor')
      refreshGitBadges()
    } catch { toast.error('Fix applied, but could not auto-open the file') }
  }, [id])

  const handlePanelClick = (panelId) => {
    setActivePanel(panelId)
    if (panelId === 'git') refreshGitBadges()
  }

  const activeFileObj = openFiles.find(f => f.path === activeFile)

  return (
    <div className="ws-shell">
      {/* Topbar */}
      <header className="ws-topbar">
        <div className="ws-topbar-left">
          <button className="btn-back" onClick={() => navigate('/dashboard')}>← Dashboard</button>
          <div className="ws-divider"/>
          <div className="ws-logo">
            <span>⚡</span>
            <span className="ws-proj-name">{currentProject?.name || 'Loading...'}</span>
          </div>
          {scanSummary && (
            <div className="scan-badge">
              ◈ {scanSummary.totalFiles} files indexed
            </div>
          )}
        </div>

        {/* Panel tabs */}
        <div className="ws-panel-tabs">
          {PINNED_PANELS.map(p => (
            <button key={p.id}
              className={`panel-tab ${activePanel===p.id?'active':''}`}
              onClick={() => handlePanelClick(p.id)}>
              <span>{p.icon}</span>
              <span className="tab-label">{p.label}</span>
            </button>
          ))}
          <div className="ws-panel-tabs-divider" />
          {PANEL_GROUPS.map(g => (
            <PanelGroupDropdown key={g.id} group={g} activePanel={activePanel} onSelect={handlePanelClick} />
          ))}
        </div>

        <div className="ws-topbar-right">
          <button className={`btn-terminal-toggle ${terminalOpen ? 'active' : ''}`}
            onClick={toggleTerminal}
            title="Toggle project terminal">
            🖥 Terminal
          </button>
          <span className="ws-path">{currentProject?.path}</span>
        </div>
      </header>

      <div className="ws-body">
        {/* Sidebar toggle */}
        <button className="sidebar-toggle" onClick={() => setSidebarOpen(v=>!v)}>
          {sidebarOpen ? '◀' : '▶'}
        </button>

        {/* File explorer sidebar */}
        {sidebarOpen && (
          <aside className="ws-sidebar">
            <div className="sidebar-header">
              <span>Explorer</span>
              {activeFile && (
                <button className="btn-explain-file"
                  title="Explain current file with AI"
                  disabled={explaining}
                  onClick={() => {
                    const f = openFiles.find(f=>f.path===activeFile)
                    if(f) handleExplainFile(f)
                  }}>
                  {explaining ? '...' : '⚡ Explain'}
                </button>
              )}
              {activePanel === 'editor' && (
                <button className={`btn-explain-file ${askAiOpen ? 'active' : ''}`}
                  title="Ask AI without leaving the editor"
                  onClick={() => setAskAiOpen(v => !v)}>
                  🤖 Ask AI
                </button>
              )}
            </div>
            {treeLoading ? (
              <div className="spinner-wrap"><div className="spinner"/></div>
            ) : (
              <FileTree nodes={tree} onFileClick={handleFileClick} activeFile={activeFile} gitStatusMap={gitStatusMap}/>
            )}
          </aside>
        )}

        {/* Main panel */}
        <div className="ws-main">
          {/* File tabs — only in editor mode */}
          {activePanel === 'editor' && openFiles.length > 0 && (
            <div className="file-tabs">
              {openFiles.map(f => (
                <div key={f.path}
                  className={`file-tab ${f.path===activeFile?'active':''}`}
                  onClick={() => setActiveFile(f.path)}>
                  <span className="tab-name">{f.name}</span>
                  {!f.saved && <span className="tab-unsaved"/>}
                  <button className="tab-close"
                    onClick={e=>{ e.stopPropagation(); closeFile(f.path) }}>✕</button>
                </div>
              ))}
            </div>
          )}

          {/* Panel area */}
          <div className="ws-panel-area">
            {activePanel === 'editor' && (
              activeFileObj ? (
                <div className="editor-with-explain">
                  <Suspense fallback={<div className="spinner-wrap"><div className="spinner" /></div>}>
                  <CodeEditor
                    key={activeFileObj.path}
                    file={activeFileObj}
                    onChange={v => updateFileContent(activeFileObj.path, v)}
                    onSave={v => handleSave(activeFileObj.path, v)}
                    projectId={id}
                    themeId={themeId}
                    onThemeChange={handleThemeChange}
                    onRestored={handleFixApplied}
                  />
                  </Suspense>
                  {explainPanel && (
                    <div className="explain-sidebar">
                      <div className="explain-header">
                        <span>⚡ {explainPanel.file}</span>
                        <button onClick={() => setExplainPanel(null)}>✕</button>
                      </div>
                      <div className="explain-content">{explainPanel.explanation}</div>
                    </div>
                  )}
                  {askAiOpen && (
                    <div className="ask-ai-dock">
                      <AIChat
                        projectId={id}
                        projectName={currentProject?.name}
                        scanSummary={scanSummary}
                        onApplied={handleFixApplied}
                        activeFilePath={activeFileObj?.path}
                        compact
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="ws-empty">
                  <div className="ws-empty-icon">⬜</div>
                  <h3>No file open</h3>
                  <p>Click a file in the explorer to open it here</p>
                </div>
              )
            )}

            {activePanel === 'ai-chat' && (
              <AIChat
                projectId={id}
                projectName={currentProject?.name}
                scanSummary={scanSummary}
                onApplied={handleFixApplied}
                activeFilePath={activeFileObj?.path}
              />
            )}

            {activePanel === 'ai-doctor' && (
              <AIDoctor
                projectId={id}
                onApplied={handleFixApplied}
                initialErrorText={pendingDoctorError}
                onConsumedInitialError={() => setPendingDoctorError(null)}
                onRunInTerminal={runInTerminal}
              />
            )}

            {activePanel === 'dataflow' && (
              <DataFlowViewer projectId={id} onOpenFile={handleFixApplied} />
            )}

            {activePanel === 'docs' && (
              <DocGenerator projectId={id} fileTree={tree} onApplied={handleFixApplied} />
            )}

            {activePanel === 'security' && (
              <SecurityScanner projectId={id} onOpenFile={handleFixApplied} />
            )}

            {activePanel === 'performance' && (
              <PerformanceAnalyzer projectId={id} onOpenFile={handleFixApplied} />
            )}

            {activePanel === 'git' && (
              <GitPanel projectId={id} />
            )}

            {activePanel === 'scanner' && (
              <ProjectScanner
                projectId={id}
                onScanComplete={summary => setScanSummary(summary)}
              />
            )}

            {activePanel === 'architecture' && (
              <ArchitectureViewer projectId={id}/>
            )}

            {activePanel === 'api-tester' && (
              <APITester projectId={id}/>
            )}

            {activePanel === 'mongo' && (
              <MongoViewer projectId={id}/>
            )}
            {activePanel === 'team' && <TeamPanel projectId={id} />}
            {activePanel === 'learn' && (
              <LearnMode projectId={id} activeFilePath={activeFile}
                onOpenFile={(abs) => handleFileClick({ path: abs, name: abs.split(/[\\/]/).pop(), type: 'file' })} />
            )}
            {activePanel === 'task' && (
              <TaskMode projectId={id} onFilesChanged={(paths) => refreshFileTree(paths)} />
            )}
            {activePanel === 'copilot' && (
              <CopilotPanel
                projectId={id}
                projectName={currentProject?.name}
                activeFile={activeFile}
                onFilesChanged={() => refreshFileTree()}
              />
            )}
            {activePanel === 'agent' && (
              <AgentPanel
                projectId={id}
                projectName={currentProject?.name}
                onFileChanged={(changedFiles) => {
                  refreshFileTree()
                }}
              />
            )}
          </div>

          {/* Persistent bottom terminal dock — stays mounted (session alive) across tab switches */}
          {terminalMounted && (
            <div className={`ws-terminal-dock ${terminalOpen ? 'open' : 'closed'} ${dockDrag ? 'dragging' : ''}`} style={terminalOpen ? { height: dockH } : undefined}>
              {terminalOpen && <div className="ws-dock-handle" onPointerDown={startDockDrag} role="separator" aria-orientation="horizontal" aria-label="Resize terminal" />}
              <TerminalPanel
                projectId={id}
                projectName={currentProject?.name}
                themeId={themeId}
                visible={terminalOpen}
                onErrorDetected={sendTerminalErrorToDoctor}
                pendingCommand={pendingTerminalCommand}
                onConsumedPendingCommand={() => setPendingTerminalCommand(null)}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
