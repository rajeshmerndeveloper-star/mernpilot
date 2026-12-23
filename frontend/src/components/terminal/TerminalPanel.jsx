// TerminalPanel.jsx — tabbed terminal dock: several shells, script launcher, detected-server chips, search, font size.
import { useState, useRef, useEffect, useCallback } from 'react'
import api from '../../services/api'
import TerminalSession from './TerminalSession'
import { scriptCommand, installCommand } from './termUtil'
import './TerminalPanel.css'

const MAX_TABS = 6
const clamp = (n, a, b) => Math.max(a, Math.min(b, n))

const PATHS = {
  plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18', play: 'M8 5l11 7-11 7z', stop: 'M7 7h10v10H7z',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5', clear: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', refresh: 'M20 12a8 8 0 11-2.3-5.7M20 4v5h-5',
  copy: 'M9 9h10v10H9zM5 15V5h10', ext: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', chevron: 'M6 9l6 6 6-6', minus: 'M5 12h14',
}
const Icon = ({ name, size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
)

export default function TerminalPanel({ projectId, projectName, themeId = 'mp-dark', visible = true, onErrorDetected, pendingCommand, onConsumedPendingCommand }) {
  const [tabs, setTabs] = useState([{ id: 1, title: 'Terminal 1' }])
  const [activeId, setActiveId] = useState(1)
  const [status, setStatus] = useState({})
  const [fontSize, setFontSize] = useState(() => { try { return clamp(parseInt(localStorage.getItem('mp.term.font'), 10) || 13, 10, 20) } catch { return 13 } })
  const [menu, setMenu] = useState(false)
  const [scripts, setScripts] = useState(null)
  const nextId = useRef(2), nextNum = useRef(2)
  const refs = useRef({})
  const menuRef = useRef(null)

  const onStatus = useCallback((id, st) => setStatus(s => ({ ...s, [id]: st })), [])
  const active = status[activeId] || { state: 'connecting', urls: [] }

  const addTab = useCallback(({ title, cmd } = {}) => {
    let created = null
    setTabs(t => {
      if (t.length >= MAX_TABS) return t
      created = nextId.current++
      return [...t, { id: created, title: title || `Terminal ${nextNum.current++}`, cmd }]
    })
    if (created != null) setActiveId(created)
    return created
  }, [])

  const closeTab = (id) => {
    const st = status[id]
    if (st?.state === 'running' && !window.confirm('A command is still running in this tab. Close it and stop the command?')) return
    setTabs(t => {
      const rest = t.filter(x => x.id !== id)
      if (!rest.length) { const nid = nextId.current++; setActiveId(nid); return [{ id: nid, title: `Terminal ${nextNum.current++}` }] }
      if (id === activeId) setActiveId(rest[Math.max(0, t.findIndex(x => x.id === id) - 1)].id)
      return rest
    })
    delete refs.current[id]
    setStatus(s => { const n = { ...s }; delete n[id]; return n })
  }

  // run a command coming from elsewhere (AI Doctor "npm install x"): idle active tab, otherwise a new tab
  useEffect(() => {
    if (!pendingCommand) return
    const api_ = refs.current[activeId]
    if (api_?.isIdle()) api_.run(pendingCommand)
    else addTab({ title: 'Task', cmd: pendingCommand })
    onConsumedPendingCommand?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCommand])

  // scripts menu
  const toggleMenu = () => {
    setMenu(v => !v)
    api.get(`/projects/${projectId}/scripts`).then(r => setScripts(r.data.data)).catch(() => setScripts([]))
  }
  useEffect(() => {
    if (!menu) return
    const h = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenu(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [menu])

  const runInTab = (title, cmd) => {
    setMenu(false)
    const existing = tabs.find(t => t.title === title)
    if (existing) {
      setActiveId(existing.id)
      const a = refs.current[existing.id]
      if (a && !a.isRunning()) a.run(cmd)          // a dev server that is already running is only brought to front
      return
    }
    addTab({ title, cmd })
  }

  const changeFont = (d) => setFontSize(f => { const n = clamp(f + d, 10, 20); try { localStorage.setItem('mp.term.font', String(n)) } catch {} return n })
  const act = refs.current[activeId]
  const running = active.state === 'running'
  const dot = (st) => !st ? 'idle' : st.state === 'running' ? 'run' : st.state === 'closed' || st.state === 'error' ? 'dead' : st.lastCode > 0 ? 'fail' : 'idle'

  return (
    <div className="trm">
      <div className="trm-bar">
        <div className="trm-tabs" role="tablist">
          {tabs.map(t => (
            <div key={t.id} role="tab" aria-selected={t.id === activeId} className={`trm-tab ${t.id === activeId ? 'on' : ''}`} onClick={() => setActiveId(t.id)}
              onAuxClick={(e) => { if (e.button === 1) closeTab(t.id) }}>
              <span className={`trm-dot ${dot(status[t.id])}`} title={status[t.id]?.state || ''} />
              <span className="trm-tab-title">{t.title}</span>
              <button className="trm-tab-x" aria-label={`Close ${t.title}`} onClick={(e) => { e.stopPropagation(); closeTab(t.id) }}><Icon name="x" size={11} /></button>
            </div>
          ))}
          <button className="trm-icon" title={tabs.length >= MAX_TABS ? `Max ${MAX_TABS} terminals` : 'New terminal'} aria-label="New terminal" disabled={tabs.length >= MAX_TABS} onClick={() => addTab()}><Icon name="plus" /></button>
        </div>

        <div className="trm-tools">
          {active.urls?.slice(-2).map(u => (
            <a key={u} className="trm-url" href={u} target="_blank" rel="noopener noreferrer" title={`Open ${u}`}>{u.replace(/^https?:\/\//, '').replace(/\/$/, '')}<Icon name="ext" size={11} /></a>
          ))}
          {running && <button className="trm-stop" onClick={() => act?.stop()} title="Stop the running command (Ctrl+C)"><Icon name="stop" size={11} />Stop</button>}

          <div className="trm-menu-wrap" ref={menuRef}>
            <button className="trm-run" onClick={toggleMenu} aria-haspopup="menu" aria-expanded={menu}><Icon name="play" size={11} />Run<Icon name="chevron" size={11} /></button>
            {menu && (
              <div className="trm-menu" role="menu">
                {!scripts && <div className="trm-menu-note">Reading package.json…</div>}
                {scripts?.length === 0 && <div className="trm-menu-note">No package.json found in the project, backend/ or frontend/.</div>}
                {scripts?.map(g => (
                  <div key={g.dir || 'root'} className="trm-group">
                    <div className="trm-group-h"><span>{g.label}</span>{g.pkg && <em>{g.pkg}</em>}</div>
                    {!g.installed && <button className="trm-item warn" role="menuitem" onClick={() => runInTab(`${g.label}:install`, installCommand(g.dir))}>
                      <span>npm install</span><small>node_modules missing — run this first</small></button>}
                    {g.scripts.map(sc => {
                      const cmd = scriptCommand(g.dir, sc.name)
                      return cmd && <button key={sc.name} className="trm-item" role="menuitem" onClick={() => runInTab(`${g.label}:${sc.name}`, cmd)}><span>{sc.name}</span><small>{sc.cmd}</small></button>
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>

          <span className="trm-sep" />
          <button className="trm-icon" title="Find in output (Ctrl+F)" aria-label="Find" onClick={() => act?.openSearch()}><Icon name="search" /></button>
          <button className="trm-icon" title="Copy all output" aria-label="Copy all output" onClick={() => act?.copyAll()}><Icon name="copy" /></button>
          <button className="trm-icon" title="Clear (Ctrl+L)" aria-label="Clear" onClick={() => act?.clear()}><Icon name="clear" /></button>
          <button className="trm-icon" title="Restart this shell" aria-label="Restart" onClick={() => act?.restart()}><Icon name="refresh" /></button>
          <span className="trm-sep" />
          <button className="trm-icon txt" title="Smaller text" aria-label="Smaller text" onClick={() => changeFont(-1)}><Icon name="minus" size={11} />A</button>
          <button className="trm-icon txt" title="Larger text" aria-label="Larger text" onClick={() => changeFont(1)}><Icon name="plus" size={11} />A</button>
        </div>
      </div>

      <div className="trm-stack">
        {tabs.map(t => (
          <TerminalSession key={t.id} id={t.id} ref={el => { if (el) refs.current[t.id] = el }}
            projectId={projectId} themeId={themeId} fontSize={fontSize} active={t.id === activeId} visible={visible}
            initialCommand={t.cmd} onStatus={onStatus} onErrorDetected={onErrorDetected} />
        ))}
      </div>
    </div>
  )
}
