// TerminalSession.jsx — ONE shell session (xterm + websocket + line editor). TerminalPanel hosts several as tabs.
import { X } from 'lucide-react'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { SearchAddon } from '@xterm/addon-search'
import '@xterm/xterm/css/xterm.css'
import { THEMES } from '../../utils/editorThemes'
import { LineEditor } from './lineEditor'
import { stripAnsi, detectError, extractLocalUrls, relCwd, fmtMs, promptFor } from './termUtil'

const HIST_KEY = (id) => `mp.term.hist.${id}`
const loadHistory = (id) => { try { return JSON.parse(localStorage.getItem(HIST_KEY(id)) || '[]').filter(x => typeof x === 'string') } catch { return [] } }
const saveHistory = (id, h) => { try { localStorage.setItem(HIST_KEY(id), JSON.stringify(h.slice(-200))) } catch {} }
const dim = (s) => `\x1b[2m${s}\x1b[0m`

const TerminalSession = forwardRef(function TerminalSession(
  { id, projectId, themeId = 'mp-dark', active, visible, fontSize = 13, initialCommand, onStatus, onErrorDetected }, ref) {

  const hostRef = useRef(null)
  const termRef = useRef(null), fitRef = useRef(null), searchRef = useRef(null)
  const wsRef = useRef(null), edRef = useRef(null)
  const searchInput = useRef(null)
  // handlers are registered once at mount, so parent callbacks go through refs (never stale)
  const cb = useRef({}); cb.current = { onStatus, onErrorDetected }
  // everything the socket/keyboard handlers need lives in one ref so they never see stale state
  const S = useRef({ state: 'connecting', root: '', cwd: '', name: '', lastCode: null, startedAt: 0, queue: initialCommand ? [initialCommand] : [], rolling: '', lastError: '', urls: [], intentional: false })
  const [errorBanner, setErrorBanner] = useState(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')

  const publish = (patch = {}) => {
    Object.assign(S.current, patch)
    const s = S.current
    cb.current.onStatus?.(id, { state: s.state, lastCode: s.lastCode, urls: s.urls })
  }
  const write = (t) => termRef.current?.write(t)
  const send = (o) => { const ws = wsRef.current; if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o)); }

  const ensureNewline = () => { if (termRef.current && termRef.current.buffer.active.cursorX > 0) write('\r\n') }

  const showPrompt = () => {
    const s = S.current, ed = edRef.current, term = termRef.current
    if (!ed || !term) return
    ensureNewline()
    const p = promptFor({ label: relCwd(s.root, s.cwd, s.name || 'project'), failed: s.lastCode != null && s.lastCode !== 0 })
    ed.setPrompt(p.text, p.width, { mode: 'shell', record: true })
    ed.setCols(term.cols)
    write(ed.start())
  }

  const startRun = (line) => {
    const s = S.current, ed = edRef.current
    ed.setPrompt('', 0, { mode: 'stdin', record: false })
    ed.clearBuffer()
    publish({ state: 'running', startedAt: Date.now(), lastCode: null, lastError: '' })
    setErrorBanner(null)
    send({ type: 'run', data: line })
  }

  const flushQueue = () => {
    const s = S.current, ed = edRef.current
    if (s.state !== 'idle' || !s.queue.length || !ed) return
    const cmd = s.queue.shift()
    // programmatic command: show it on the prompt line exactly as if it had been typed
    ed.clearBuffer()
    write('\r\x1b[2K' + ed.promptText + cmd + '\r\n')
    if (!ed.history.includes(cmd)) { ed.history.push(cmd); saveHistory(projectId, ed.history) }
    startRun(cmd)
  }

  const finish = ({ code, cwd }) => {
    const s = S.current
    if (s.state !== 'running') return
    const ms = Date.now() - s.startedAt
    if (cwd) s.cwd = cwd
    ensureNewline()
    if (code != null && code !== 0) write(`\x1b[31m✗ exit ${code}\x1b[0m${dim(' · ' + fmtMs(ms))}\r\n`)
    else if (ms >= 3000) write(dim(`✓ ${fmtMs(ms)}`) + '\r\n')
    publish({ state: 'idle', lastCode: code })
    showPrompt()
    flushQueue()
  }

  const track = (data) => {
    const s = S.current
    s.rolling = (s.rolling + stripAnsi(data)).slice(-8000)
    const err = detectError(s.rolling)
    if (err && err !== s.lastError) { s.lastError = err; setErrorBanner({ text: err }) }
    const urls = extractLocalUrls(s.rolling).slice(-3)
    if (urls.join() !== s.urls.join()) publish({ urls })
  }

  const onMsg = (m) => {
    const s = S.current
    switch (m.type) {
      case 'ready':
        Object.assign(s, { root: m.root || '', cwd: m.root || '', name: m.name || '' })
        write(dim(`${m.name || 'project'} — ${m.root || ''}`) + '\r\n')
        publish({ state: 'idle' })
        showPrompt(); flushQueue(); break
      case 'data': write(m.data); track(m.data); break
      case 'done': finish(m); break
      case 'untracked':
        if (s.state === 'running') { publish({ state: 'idle', lastCode: null }); setTimeout(() => { if (S.current.state === 'idle') { showPrompt(); flushQueue() } }, 120) }
        break
      case 'interrupted':
        s.queue = []; s.cwd = s.root
        publish({ state: 'idle', lastCode: null }); showPrompt(); break
      case 'exit':
        write(`\x1b[33m${(m.data || '').trim()}\x1b[0m\r\n` + dim('Press Enter to start a new shell.') + '\r\n')
        publish({ state: 'closed' }); break
      case 'error':
        write(`\r\n\x1b[31m${m.data}\x1b[0m\r\n` + dim('Press Enter to retry.') + '\r\n')
        publish({ state: 'error' }); break
      default: break
    }
  }

  const connect = () => {
    const s = S.current
    s.intentional = false
    publish({ state: 'connecting' })
    const token = localStorage.getItem('mp_token')
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${proto}://${window.location.host}/ws/terminal?projectId=${projectId}&token=${encodeURIComponent(token || '')}`)
    wsRef.current = ws
    ws.onmessage = (evt) => { let m; try { m = JSON.parse(evt.data) } catch { return }; onMsg(m) }
    ws.onclose = () => {
      if (s.intentional || wsRef.current !== ws) return
      if (s.state !== 'error' && s.state !== 'closed') {
        write('\r\n' + dim('— connection closed. Press Enter to reconnect —') + '\r\n')
        publish({ state: 'closed' })
      }
    }
  }

  const stop = () => {
    const s = S.current
    if (s.state !== 'running') return
    s.queue = []
    send({ type: 'interrupt' })
  }

  const clearScreen = () => {
    write('\x1b[H\x1b[2J\x1b[3J')
    if (S.current.state === 'idle' && edRef.current) write(edRef.current.start())
  }

  const restart = () => {
    const s = S.current
    s.intentional = true
    try { wsRef.current?.close() } catch {}
    termRef.current?.reset()
    edRef.current?.clearBuffer()
    Object.assign(s, { queue: [], rolling: '', lastError: '', urls: [], lastCode: null, cwd: s.root })
    setErrorBanner(null)
    connect()
  }

  const submit = (line) => {
    const s = S.current
    if (s.state === 'running') { send({ type: 'input', data: line + '\n' }); return }
    if (!line.trim()) { showPrompt(); return }
    saveHistory(projectId, edRef.current.history)
    startRun(line)
  }

  const handleData = (data) => {
    const s = S.current, ed = edRef.current
    if (s.state === 'closed' || s.state === 'error') { if (data === '\r') restart(); return }
    if (s.state === 'connecting') return
    const { out, event } = ed.input(data)
    if (out) write(out)
    if (!event) return
    switch (event.type) {
      case 'submit': submit(event.line); break
      case 'interrupt':
        if (s.state === 'running') stop()
        else { write(ed.cancelLine()); showPrompt() }
        break
      case 'clear': clearScreen(); break
      case 'paste': {
        const n = event.lines.length
        if (!window.confirm(`Paste ${n} lines and run them one after another?\n\n${event.lines.slice(0, 6).join('\n')}${n > 6 ? '\n…' : ''}`)) break
        write(ed.insert(event.lines[0]))
        s.queue.push(...event.lines.slice(1))
        const r = ed.input('\r'); write(r.out)
        if (r.event) submit(r.event.line)
        break
      }
      default: break
    }
  }

  // ── mount xterm once ───────────────────────────────────────────
  useEffect(() => {
    const theme = THEMES[themeId] || THEMES['mp-dark']
    const term = new Terminal({
      fontFamily: "'JetBrains Mono Variable', 'Fira Code', Consolas, monospace",
      fontSize, lineHeight: 1.25, cursorBlink: true, cursorStyle: 'bar', cursorWidth: 2,
      theme: theme.xterm, scrollback: 5000, allowProposedApi: true, macOptionIsMeta: true,
    })
    const fit = new FitAddon(), search = new SearchAddon()
    term.loadAddon(fit); term.loadAddon(search); term.loadAddon(new WebLinksAddon())
    term.open(hostRef.current)
    termRef.current = term; fitRef.current = fit; searchRef.current = search
    edRef.current = new LineEditor({ cols: term.cols, history: loadHistory(projectId) })

    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true
      const mod = e.ctrlKey || e.metaKey
      if (mod && (e.key === 'c' || e.key === 'C') && (term.hasSelection() || e.shiftKey)) {   // copy instead of interrupt
        const t = term.getSelection(); if (t) navigator.clipboard?.writeText(t).catch(() => {}); term.clearSelection(); return false
      }
      if (mod && (e.key === 'f' || e.key === 'F') && !e.shiftKey) { setSearchOpen(true); setTimeout(() => searchInput.current?.focus(), 0); return false }
      return true
    })
    term.onData(handleData)
    connect()

    let raf = 0
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        if (!hostRef.current || hostRef.current.offsetWidth < 20) return
        try { fit.fit(); edRef.current?.setCols(term.cols) } catch {}
      })
    })
    ro.observe(hostRef.current)
    return () => {
      ro.disconnect(); cancelAnimationFrame(raf)
      S.current.intentional = true
      try { wsRef.current?.close() } catch {}
      term.dispose(); termRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])

  useEffect(() => { if (termRef.current) termRef.current.options.theme = (THEMES[themeId] || THEMES['mp-dark']).xterm }, [themeId])
  useEffect(() => { const t = termRef.current; if (t) { t.options.fontSize = fontSize; try { fitRef.current?.fit(); edRef.current?.setCols(t.cols) } catch {} } }, [fontSize])
  useEffect(() => {
    if (active && visible) setTimeout(() => { try { fitRef.current?.fit(); edRef.current?.setCols(termRef.current?.cols || 80); termRef.current?.focus() } catch {} }, 30)
  }, [active, visible])

  useImperativeHandle(ref, () => ({
    run: (cmd) => { const s = S.current; s.queue.push(cmd); flushQueue() },
    isIdle: () => S.current.state === 'idle' && !S.current.queue.length,
    isRunning: () => S.current.state === 'running',
    stop, clear: clearScreen, restart,
    focus: () => termRef.current?.focus(),
    openSearch: () => { setSearchOpen(true); setTimeout(() => searchInput.current?.focus(), 0) },
    copyAll: () => { const t = termRef.current; if (!t) return ''; t.selectAll(); const txt = t.getSelection(); t.clearSelection(); navigator.clipboard?.writeText(txt).catch(() => {}); return txt },
  }))

  const doSearch = (dir = 'next') => { if (!query) return; dir === 'next' ? searchRef.current?.findNext(query) : searchRef.current?.findPrevious(query) }

  return (
    <div className="trm-session" style={{ display: active ? 'flex' : 'none' }}>
      {errorBanner && (
        <div className="trm-error" role="alert">
          <span><b>Error detected</b> in the output</span>
          <span className="trm-error-actions">
            <button className="trm-btn-accent" onClick={() => { cb.current.onErrorDetected?.(errorBanner.text); setErrorBanner(null) }}>Ask AI to fix</button>
            <button className="trm-icon" aria-label="Dismiss" onClick={() => setErrorBanner(null)}><X size={13} /></button>
          </span>
        </div>
      )}
      <div className="trm-body-wrap">
        <div className="trm-body" ref={hostRef} style={{ background: (THEMES[themeId] || THEMES['mp-dark']).xterm.background }} />
        {searchOpen && (
          <div className="trm-search">
            <input ref={searchInput} value={query} placeholder="Find in output"
              onChange={e => { setQuery(e.target.value); if (e.target.value) searchRef.current?.findNext(e.target.value, { incremental: true }) }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); doSearch(e.shiftKey ? 'prev' : 'next') } if (e.key === 'Escape') { setSearchOpen(false); termRef.current?.focus() } }} />
            <button className="trm-icon" aria-label="Previous match" onClick={() => doSearch('prev')}>↑</button>
            <button className="trm-icon" aria-label="Next match" onClick={() => doSearch('next')}>↓</button>
            <button className="trm-icon" aria-label="Close search" onClick={() => { setSearchOpen(false); termRef.current?.focus() }}><X size={13} /></button>
          </div>
        )}
      </div>
    </div>
  )
})

export default TerminalSession
