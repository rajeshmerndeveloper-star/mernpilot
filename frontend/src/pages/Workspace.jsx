import { useState, useEffect, useCallback, useMemo, lazy, Suspense } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft, Search, SquareTerminal, PanelLeft, Sun, Moon, X, FileSearch, Bot, GitBranch, FileCode2 } from 'lucide-react'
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
import AgentPanel from '../components/agentpanel/AgentPanel'
import CopilotPanel from '../components/copilot/CopilotPanel'
import TaskMode from '../components/taskmode/TaskMode'
import LearnMode from '../components/learn/LearnMode'
import TeamPanel from '../components/team/TeamPanel'
import CommandPalette from '../components/layout/CommandPalette'
import ProviderStatus from '../components/layout/ProviderStatus'
import Overview from '../components/overview/Overview'
import Logo from '../components/layout/Logo'
import ErrorBoundary from '../components/layout/ErrorBoundary'
import { SCREEN_GROUPS, SCREENS, getScreen } from '../config/screens'
import { useAppTheme } from '../utils/appTheme'
import { getStoredThemeId, setStoredThemeId } from '../utils/editorThemes'
import './Workspace.css'

// paths come back absolute from the file tree and relative from git, so compare on one shape
const slash = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '')
const flatten = (nodes, out = []) => { for (const n of nodes || []) n.type === 'dir' ? flatten(n.children, out) : out.push(n); return out }
const readPref = (key, fallback) => { try { return localStorage.getItem(key) ?? fallback } catch { return fallback } }
const writePref = (key, value) => { try { localStorage.setItem(key, value) } catch { /* private mode */ } }

export default function Workspace() {
  const { id } = useParams()
  const navigate = useNavigate()
  const {
    currentProject, setCurrentProject,
    openFiles, activeFile, setActiveFile,
    openFile, closeFile, updateFileContent, markFileSaved, resetFiles
  } = useProject()

  const [tree,        setTree]        = useState([])
  const [treeLoading, setTreeLoading] = useState(true)
  const [activePanel, setActivePanel] = useState(() => getScreen(readPref(`mp.panel.${id}`, 'home')).id)
  const [theme, toggleTheme] = useAppTheme()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [navOpen, setNavOpen] = useState(() => readPref('mp.nav', window.innerWidth > 1100 ? '1' : '0') === '1')
  const [copilotMounted, setCopilotMounted] = useState(false)
  const [copilotPrompt, setCopilotPrompt] = useState(null)
  const [git, setGit] = useState(null)
  const [scanSummary, setScanSummary] = useState(null)
  const [explainPanel,setExplainPanel]= useState(null)
  const [explaining,  setExplaining]  = useState(false)
  const [askAiOpen,   setAskAiOpen]   = useState(false)   // "Ask AI" dock inside the Editor page
  const [gitStatusMap,setGitStatusMap]= useState({})       // repo-relative path -> 'M' | 'A' | 'D' | '?'
  const [terminalOpen, setTerminalOpen] = useState(false)
  const [terminalMounted, setTerminalMounted] = useState(false) // spawn shell lazily, keep it alive once opened
  const [dockH, setDockH] = useState(() => Math.max(140, parseInt(readPref('mp.dock.h', '300'), 10) || 300))
  const [dockDrag, setDockDrag] = useState(false)
  const [themeId, setThemeId] = useState(getStoredThemeId())
  const [pendingDoctorError, setPendingDoctorError] = useState(null) // error text from terminal -> AI Doctor
  const [pendingTerminalCommand, setPendingTerminalCommand] = useState(null) // command from AI Doctor -> terminal

  // drag the top edge of the terminal dock to resize it (height is remembered)
  const startDockDrag = (e) => {
    e.preventDefault()
    const startY = e.clientY, startH = dockH
    let latest = startH
    setDockDrag(true)
    const move = (ev) => { latest = Math.max(140, Math.min(window.innerHeight * 0.8, startH + (startY - ev.clientY))); setDockH(latest) }
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setDockDrag(false)
      writePref('mp.dock.h', String(Math.round(latest)))
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }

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

  const handleThemeChange = (next) => {
    setThemeId(next)
    setStoredThemeId(next)
  }

  // Git status drives the file-tree badges, the nav counter and the status bar.
  const refreshGitBadges = useCallback(async () => {
    try {
      const { data } = await api.get(`/git/status/${id}`)
      const map = {}
      for (const f of data.data?.status || []) {
        const st = (f.status || '').toLowerCase()
        map[slash(f.filepath)] = st.includes('delet') ? 'D' : /new|untrack|added/.test(st) ? 'A' : st.includes('modif') ? 'M' : '?'
      }
      setGitStatusMap(map)
      setGit({ changes: Object.keys(map).length, branch: data.data?.branches?.current || '' })
    } catch { setGitStatusMap({}); setGit(null) /* not a git repo */ }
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

  useEffect(() => { resetFiles(id) }, [id, resetFiles])

  useEffect(() => {
    writePref(`mp.panel.${id}`, activePanel)
    if (activePanel === 'copilot') setCopilotMounted(true)
  }, [id, activePanel])

  // Ctrl/Cmd+K or P opens the palette. The code editor and terminal keep their own Ctrl+K.
  useEffect(() => {
    const onKey = (e) => {
      const key = e.key.toLowerCase()
      if (!(e.ctrlKey || e.metaKey) || (key !== 'k' && key !== 'p') || e.shiftKey || e.altKey) return
      if (key === 'k' && e.target.closest?.('.monaco-editor, .xterm')) return
      e.preventDefault()
      setPaletteOpen(v => !v)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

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
      toast.error(e.response?.data?.message || 'Explain failed. Check the AI provider keys in backend/.env.')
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
    if (panelId === 'git' || panelId === 'home') refreshGitBadges()
  }

  const activeFileObj = openFiles.find(f => f.path === activeFile)
  const screen = getScreen(activePanel)
  const root = slash(currentProject?.path)
  const rel = (p) => (root && slash(p).startsWith(root + '/') ? slash(p).slice(root.length + 1) : slash(p))
  const allFiles = useMemo(() => flatten(tree), [tree])
  const treeBadges = useMemo(() => Object.fromEntries(
    allFiles.map(f => [f.path, gitStatusMap[rel(f.path)]]).filter(([, s]) => s)
  ), [allFiles, gitStatusMap, root])

  const toggleNav = () => setNavOpen(v => { writePref('mp.nav', v ? '0' : '1'); return !v })
  const askCopilot = (text) => { setCopilotPrompt(text); setActivePanel('copilot') }

  const commands = [
    ...SCREENS.map(s => ({ key: s.id, label: s.label, hint: s.about, icon: s.icon, run: () => handlePanelClick(s.id) })),
    { key: 'a-term', label: 'Toggle terminal', hint: 'Show or hide the shell', icon: SquareTerminal, run: toggleTerminal },
    { key: 'a-theme', label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', hint: 'Appearance', icon: theme === 'dark' ? Sun : Moon, run: toggleTheme },
    { key: 'a-dash', label: 'All projects', hint: 'Back to the dashboard', icon: ArrowLeft, run: () => navigate('/dashboard') },
  ]
  const fileCommands = allFiles.map(f => ({ key: f.path, label: rel(f.path), hint: 'file', run: () => handleFileClick(f) }))

  return (
    <div className="ws-shell">
      <header className="ws-topbar">
        <button className="ws-home" onClick={() => navigate('/dashboard')} title="All projects" aria-label="All projects"><Logo size={26} /></button>
        <button className="ws-icon-btn" onClick={toggleNav} title="Show or hide labels" aria-label="Toggle navigation labels" aria-pressed={navOpen}><PanelLeft size={17} /></button>
        <div className="ws-crumbs">
          <span className="ws-proj-name" title={currentProject?.path}>{currentProject?.name || 'Loading'}</span>
          <span className="ws-sep">/</span>
          <span className="ws-screen"><screen.icon size={14} />{screen.label}</span>
        </div>
        <button className="ws-search" onClick={() => setPaletteOpen(true)}>
          <Search size={14} /><span>Search screens, files, actions</span><kbd>Ctrl K</kbd>
        </button>
        <div className="ws-topbar-right">
          <ProviderStatus />
          <button className="ws-icon-btn" onClick={toggleTheme} aria-label="Switch theme" title="Switch theme">{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button>
          <button className={`ws-icon-btn ${terminalOpen ? 'active' : ''}`} onClick={toggleTerminal} aria-label="Toggle terminal" title="Toggle terminal" aria-pressed={terminalOpen}><SquareTerminal size={17} /></button>
        </div>
      </header>

      <div className="ws-body">
        <nav className={`ws-nav ${navOpen ? 'open' : ''}`} aria-label="Workspace screens">
          {SCREEN_GROUPS.map(g => (
            <div key={g.label} className="ws-nav-group">
              <p>{g.label}</p>
              {g.items.map(s => (
                <button key={s.id} className={activePanel === s.id ? 'active' : ''} aria-current={activePanel === s.id ? 'page' : undefined}
                  title={`${s.label}: ${s.about}`} onClick={() => handlePanelClick(s.id)}>
                  <s.icon size={17} /><span>{s.label}</span>
                  {s.id === 'git' && git?.changes > 0 && <em>{git.changes}</em>}
                </button>
              ))}
            </div>
          ))}
        </nav>

        {activePanel === 'editor' && (
          <aside className="ws-sidebar">
            <div className="sidebar-header">
              <span>Files</span>
              <button className="btn-explain-file" title="Explain the current file" disabled={explaining || !activeFileObj}
                onClick={() => handleExplainFile(activeFileObj)}><FileSearch size={13} /> {explaining ? 'Reading' : 'Explain'}</button>
              <button className={`btn-explain-file ${askAiOpen ? 'active' : ''}`} title="Chat next to the editor"
                onClick={() => setAskAiOpen(v => !v)}><Bot size={13} /> Ask AI</button>
            </div>
            {treeLoading
              ? <div className="spinner-wrap"><div className="spinner"/></div>
              : <FileTree nodes={tree} onFileClick={handleFileClick} activeFile={activeFile} gitStatusMap={treeBadges}/>}
          </aside>
        )}

        <div className="ws-main">
          {activePanel === 'editor' && openFiles.length > 0 && (
            <div className="file-tabs">
              {openFiles.map(f => (
                <div key={f.path} className={`file-tab ${f.path===activeFile?'active':''}`} onClick={() => setActiveFile(f.path)} title={rel(f.path)}>
                  <span className="tab-name">{f.name}</span>
                  {!f.saved && <span className="tab-unsaved" title="Unsaved changes"/>}
                  <button className="tab-close" aria-label={`Close ${f.name}`} onClick={e=>{ e.stopPropagation(); closeFile(f.path) }}><X size={12} /></button>
                </div>
              ))}
            </div>
          )}

          <div className="ws-panel-area">
            <ErrorBoundary key={activePanel}>
            {activePanel === 'home' && (
              <Overview project={currentProject} fileCount={allFiles.length} git={git} recentFiles={openFiles.slice(-6)}
                onAsk={askCopilot} onOpen={handlePanelClick} onOpenFile={handleFileClick} />
            )}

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
                        <span>{explainPanel.file}</span>
                        <button aria-label="Close" onClick={() => setExplainPanel(null)}><X size={14} /></button>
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
                  <FileCode2 size={34} />
                  <h3>No file open</h3>
                  <p>Pick a file on the left, or press <kbd>Ctrl P</kbd> to search by name.</p>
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

            {activePanel === 'dataflow' && <DataFlowViewer projectId={id} onOpenFile={handleFixApplied} />}
            {activePanel === 'docs' && <DocGenerator projectId={id} fileTree={tree} onApplied={handleFixApplied} />}
            {activePanel === 'security' && <SecurityScanner projectId={id} onOpenFile={handleFixApplied} />}
            {activePanel === 'performance' && <PerformanceAnalyzer projectId={id} onOpenFile={handleFixApplied} />}
            {activePanel === 'git' && <GitPanel projectId={id} />}
            {activePanel === 'scanner' && <ProjectScanner projectId={id} onScanComplete={summary => setScanSummary(summary)} />}
            {activePanel === 'architecture' && <ArchitectureViewer projectId={id}/>}
            {activePanel === 'api-tester' && <APITester projectId={id}/>}
            {activePanel === 'mongo' && <MongoViewer projectId={id}/>}
            {activePanel === 'team' && <TeamPanel projectId={id} />}
            {activePanel === 'learn' && (
              <LearnMode projectId={id} activeFilePath={activeFile}
                onOpenFile={(abs) => handleFileClick({ path: abs, name: abs.split(/[\\/]/).pop(), type: 'file' })} />
            )}
            {activePanel === 'task' && <TaskMode projectId={id} onFilesChanged={(paths) => refreshFileTree(paths)} />}
            {activePanel === 'agent' && (
              <AgentPanel projectId={id} projectName={currentProject?.name} onFileChanged={() => refreshFileTree()} />
            )}
            </ErrorBoundary>
            {/* stays mounted so the conversation and a running task survive screen switches */}
            {(copilotMounted || activePanel === 'copilot') && (
              <div className="ws-keep" hidden={activePanel !== 'copilot'}>
                <ErrorBoundary>
                <CopilotPanel
                  projectId={id}
                  projectName={currentProject?.name}
                  activeFile={activeFile}
                  initialPrompt={copilotPrompt}
                  onConsumedPrompt={() => setCopilotPrompt(null)}
                  onFilesChanged={(paths) => refreshFileTree(paths)}
                />
                </ErrorBoundary>
              </div>
            )}
          </div>

          {/* Persistent bottom terminal dock — stays mounted (session alive) across screen switches */}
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

      <footer className="ws-status">
        <button onClick={() => handlePanelClick('git')}><GitBranch size={12} />{git ? `${git.branch || 'main'}, ${git.changes} changed` : 'no repository'}</button>
        {scanSummary && <span>{scanSummary.totalFiles} files indexed</span>}
        <span className="ws-status-file">{activeFileObj ? rel(activeFileObj.path) : ''}</span>
        <span className="ws-path">{currentProject?.path}</span>
      </footer>

      {paletteOpen && <CommandPalette commands={commands} files={fileCommands} onClose={() => setPaletteOpen(false)} />}
    </div>
  )
}
