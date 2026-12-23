import { Check, X, ExternalLink } from 'lucide-react'
import { useState, useEffect, useCallback, useRef } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import './GitPanel.css'

// ── Saved GitHub credentials (browser only — never sent anywhere except the git API call) ──
const CRED_KEY = 'mp_git_creds'
const loadSavedCreds = () => { try { return JSON.parse(localStorage.getItem(CRED_KEY) || '{}') } catch { return {} } }
const saveCreds = (url, username, token) => {
  const all = loadSavedCreds()
  const entry = { username, token }
  if (url) all[url] = entry
  all.__github = entry
  try { localStorage.setItem(CRED_KEY, JSON.stringify(all)) } catch { /* storage full / private mode */ }
}
const initialCreds = () => {
  const all = loadSavedCreds()
  const first = all.__github || Object.values(all)[0] || {}
  return { username: first.username || '', token: first.token || '', remember: true }
}

const slugify = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80) || 'mernpilot-project'
const timeAgo = (iso) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (!Number.isFinite(s) || s < 0) return ''
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`
  return new Date(iso).toLocaleDateString()
}
const clockOf = (iso) => { try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) } catch { return '' } }
const urlLabel = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\.git$/, '').replace(/^github\.com\//, '')
const htmlUrlOf = (u) => String(u || '').replace(/\.git$/, '')

// Commands that need a GitHub token before they can run
const needsToken = (text) => /push|pull|sync|upload|anupu|anuppu|vaangu|vangu|create.*(repo|repository)|(repo|repository).*create/i.test(text || '')

// ── Tiny inline icons ────────────────────────────────────────────────────────
const S = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' }
const IcoBranch = (p) => (<svg {...S} {...p}><circle cx="6" cy="5" r="2.2"/><circle cx="6" cy="19" r="2.2"/><circle cx="18" cy="8" r="2.2"/><path d="M6 7.2v9.6M18 10.2c0 3.6-4 3.8-8.4 4.6"/></svg>)
const IcoGithub = (p) => (<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" {...p}><path d="M12 .6a11.4 11.4 0 0 0-3.6 22.2c.6.1.8-.2.8-.6v-2c-3.2.7-3.9-1.5-3.9-1.5-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.7 1.3 3.4 1 .1-.8.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11 11 0 0 1 5.8 0c2.2-1.5 3.2-1.2 3.2-1.2.6 1.6.2 2.8.1 3.1.7.8 1.2 1.8 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.2v3.2c0 .4.2.7.8.6A11.4 11.4 0 0 0 12 .6z"/></svg>)
const IcoUp = (p) => (<svg {...S} {...p}><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/></svg>)
const IcoDown = (p) => (<svg {...S} {...p}><path d="M12 5v14M5.5 12.5 12 19l6.5-6.5"/></svg>)
const IcoSpark = (p) => (<svg {...S} {...p}><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z"/></svg>)
const IcoCheck = (p) => (<svg {...S} {...p}><path d="M4.5 12.5 9.5 17.5 19.5 6.5"/></svg>)
const IcoX = (p) => (<svg {...S} {...p}><path d="M6 6l12 12M18 6 6 18"/></svg>)
const IcoKey = (p) => (<svg {...S} {...p}><circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3M16 7l2.5 2.5M13.5 9.5 16 12"/></svg>)
const IcoLink = (p) => (<svg {...S} {...p}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"/></svg>)
const IcoTrash = (p) => (<svg {...S} {...p}><path d="M4 7h16M9 7V4.5h6V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5"/></svg>)
const IcoTerm = (p) => (<svg {...S} {...p}><path d="M4 6.5 9.5 12 4 17.5M11.5 17.5H20"/></svg>)
const IcoPlay = (p) => (<svg {...S} {...p}><path d="M7 5.5v13l11-6.5L7 5.5z" fill="currentColor" stroke="none"/></svg>)
const IcoLock = (p) => (<svg {...S} {...p}><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>)
const IcoGlobe = (p) => (<svg {...S} {...p}><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.4 3.8 5.3 3.8 8.5s-1.3 6.1-3.8 8.5c-2.5-2.4-3.8-5.3-3.8-8.5S9.5 5.9 12 3.5z"/></svg>)
const IcoPlus = (p) => (<svg {...S} {...p}><path d="M12 5v14M5 12h14"/></svg>)
const IcoRepo = (p) => (<svg {...S} {...p}><path d="M5 4.5h11.5A2.5 2.5 0 0 1 19 7v12.5H7A2 2 0 0 1 5 17.5v-13z"/><path d="M5 17.5A2 2 0 0 0 7 19.5h12M8.5 8.5h6"/></svg>)
const IcoChev = (p) => (<svg {...S} {...p}><path d="M6 9.5 12 15.5l6-6"/></svg>)

// Quick chips for the plain-language command bar
const CHIPS = [
  { label: 'Push', text: 'push pannu', run: true },
  { label: 'Pull', text: 'pull pannu', run: true },
  { label: 'Commit & Push', text: 'commit pannitu push pannu', run: true },
  { label: 'Sync', text: 'sync pannu', run: true },
  { label: 'New branch', text: 'new branch ' },
  { label: 'Merge', text: 'merge ' },
  { label: 'Status', text: 'status', run: true },
  { label: 'History', text: 'history', run: true },
  { label: 'Create GitHub repo', text: 'create github repo ' },
]

export default function GitPanel({ projectId }) {
  // ── repo state ──
  const [tab, setTab]                   = useState('changes')
  const [notARepo, setNotARepo]         = useState(false)
  const [checking, setChecking]         = useState(true)
  const [status, setStatus]             = useState(null)
  const [branches, setBranches]         = useState({ current: '', all: [] })
  const [remotes, setRemotes]           = useState([])
  const [log, setLog]                   = useState([])
  const [logLoading, setLogLoading]     = useState(false)
  // ── project meta ──
  const [projectName, setProjectName]   = useState('')
  const [projectDesc, setProjectDesc]   = useState('')
  // ── busy flags ──
  const [busy, setBusy]                 = useState(null)       // 'init' | 'push' | 'pull' | 'cmd' | 'create' | 'branch' | 'merge' | 'commit'
  // ── changes tab ──
  const [selectedFiles, setSelectedFiles] = useState([])
  const [message, setMessage]           = useState('')
  const [suggesting, setSugg]           = useState(false)
  const [diffFile, setDiffFile]         = useState(null)
  const [diffData, setDiffData]         = useState(null)
  const [diffLoading, setDiffLoading]   = useState(false)
  // ── command bar + activity ──
  const [cmdText, setCmdText]           = useState('')
  const [activity, setActivity]         = useState([])
  const [showLog, setShowLog]           = useState(true)
  const cmdRef = useRef(null)
  // ── credentials ──
  const [creds, setCreds]               = useState(initialCreds)
  const [credModal, setCredModal]       = useState(null)       // { pending: {kind, ...} }
  // ── setup modal (create repo / connect existing) ──
  const [setupModal, setSetupModal]     = useState(null)       // { mode: 'create' | 'connect' }
  const [repoName, setRepoName]         = useState('')
  const [repoDesc, setRepoDesc]         = useState('')
  const [repoPrivate, setRepoPrivate]   = useState(true)
  const [remoteUrl, setRemoteUrl]       = useState('')
  const [repoResult, setRepoResult]     = useState(null)
  const [setupError, setSetupError]     = useState('')
  const [setupSteps, setSetupSteps]     = useState([])
  // ── branches tab ──
  const [newBranch, setNewBranch]       = useState('')
  const [mergeSource, setMergeSource]   = useState('')

  // ── loaders ──────────────────────────────────────────────────────────────────
  const loadActivity = useCallback(() => {
    try { setActivity(JSON.parse(localStorage.getItem(`mp_git_activity_${projectId}`) || '[]')) } catch { setActivity([]) }
  }, [projectId])
  const pushActivity = useCallback((entry) => {
    setActivity(prev => {
      const next = [{ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at: new Date().toISOString(), ...entry }, ...prev].slice(0, 20)
      try { localStorage.setItem(`mp_git_activity_${projectId}`, JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }, [projectId])
  useEffect(() => { loadActivity() }, [loadActivity])

  const loadStatus = useCallback(async (silent = false) => {
    if (!silent) setChecking(true)
    try {
      const { data } = await api.get(`/git/status/${projectId}`)
      setStatus(data.data || { status: [] })
      if (data.data?.branches) setBranches(data.data.branches)
      setNotARepo(false)
      return true
    } catch (e) {
      if (/not a git repository/i.test(e.response?.data?.message || '')) { setNotARepo(true); setStatus(null) }
      else if (!silent) toast.error(e.response?.data?.message || 'Could not load git status')
      return false
    } finally { if (!silent) setChecking(false) }
  }, [projectId])

  const loadLog = useCallback(async () => {
    setLogLoading(true)
    try {
      const { data } = await api.get(`/git/log/${projectId}`)
      setLog(data.data || [])
    } catch (e) {
      if (!/not a git repository/i.test(e.response?.data?.message || '')) toast.error(e.response?.data?.message || 'Could not load history')
    } finally { setLogLoading(false) }
  }, [projectId])

  const loadRemotes = useCallback(async () => {
    try {
      const { data } = await api.get(`/git/remotes/${projectId}`)
      const list = data.data || []
      setRemotes(list)
      if (list[0]?.url) {
        const saved = loadSavedCreds()[list[0].url]
        if (saved?.token) setCreds(c => ({ ...c, username: saved.username || c.username, token: saved.token || c.token }))
      }
    } catch { setRemotes([]) }
  }, [projectId])

  const refreshRepo = useCallback(async () => {
    const ok = await loadStatus(true)
    if (ok) { loadRemotes(); loadLog() }
    return ok
  }, [loadStatus, loadRemotes, loadLog])

  useEffect(() => {
    let alive = true
    setChecking(true); setNotARepo(false); setStatus(null); setLog([]); setRemotes([]); setSelectedFiles([]); setMessage(''); setDiffFile(null); setDiffData(null)
    api.get(`/projects/${projectId}`).then(({ data }) => {
      if (!alive) return
      setProjectName(data.data?.name || '')
      setProjectDesc(data.data?.description || '')
    }).catch(() => {})
    loadStatus().then(ok => { if (ok && alive) { loadRemotes(); loadLog() } })
    return () => { alive = false }
  }, [projectId, loadStatus, loadRemotes, loadLog])

  // ── helpers ──────────────────────────────────────────────────────────────────
  const persistCreds = (c) => { if (c.remember) saveCreds(remotes[0]?.url, c.username.trim(), c.token.trim()) }
  const runActivity = (entry) => { pushActivity(entry) }
  const setCredsField = (patch) => setCreds(c => ({ ...c, ...patch }))

  // ── init ─────────────────────────────────────────────────────────────────────
  const handleInit = async () => {
    if (busy) return
    setBusy('init')
    try {
      const { data } = await api.post('/git/init', { projectId })
      const d = data.data || {}
      toast.success(data.message || 'Git repository created')
      runActivity({ ok: true, text: 'Initialize repository', message: data.message, steps: [
        { action: 'init', ok: true, detail: d.created ? 'Created .git (branch main)' : 'Repository already existed' },
        ...(d.gitignoreCreated ? [{ action: 'gitignore', ok: true, detail: 'Added .gitignore (node_modules, .env, build output)' }] : []),
      ] })
      setNotARepo(false)
      await refreshRepo()
    } catch (e) {
      const msg = e.response?.data?.message || 'Could not initialize repository'
      toast.error(msg); runActivity({ ok: false, text: 'Initialize repository', message: msg })
    } finally { setBusy(null) }
  }

  // ── setup modal (create GitHub repo / connect existing) ──────────────────────
  const openSetup = (mode) => {
    setRepoName(slugify(projectName || projectDesc || 'mernpilot-project'))
    setRepoDesc(projectDesc || '')
    setRepoPrivate(true)
    setRemoteUrl('')
    setRepoResult(null)
    setSetupError('')
    setSetupSteps([])
    setSetupModal({ mode })
  }

  const submitCreateRepo = async () => {
    setSetupError(''); setSetupSteps([])
    const c = { username: creds.username.trim(), token: creds.token.trim(), remember: creds.remember }
    if (!c.token) { setSetupError('A GitHub Personal Access Token is required.'); return }
    if (!repoName.trim()) { setSetupError('Repository name is required.'); return }
    setBusy('create')
    try {
      const { data } = await api.post('/git/create-repo', {
        projectId, username: c.username, token: c.token, name: repoName.trim(), description: repoDesc.trim(), isPrivate: repoPrivate,
      })
      const d = data.data || {}
      if (c.remember) saveCreds(null, c.username, c.token)
      setRepoResult(d.repo || { fullName: repoName })
      setSetupSteps(d.steps || [])
      setNotARepo(false)
      runActivity({ ok: true, text: 'Create GitHub repo & push', message: data.message, steps: d.steps || [], repo: d.repo })
      toast.success(`Created ${d.repo?.fullName || 'repository'} and pushed!`)
      await refreshRepo()
    } catch (e) {
      const d = e.response?.data || {}
      const msg = d.message || 'Could not create the repository'
      setSetupError(msg); setSetupSteps(d.steps || [])
      runActivity({ ok: false, text: 'Create GitHub repo & push', message: msg, steps: d.steps || [] })
      toast.error(msg)
    } finally { setBusy(null) }
  }

  const submitConnectRemote = async () => {
    if (busy) return
    const url = remoteUrl.trim()
    if (!/^(https:\/\/|git@)[^\s]+$/i.test(url)) { setSetupError('Enter a GitHub URL like https://github.com/you/repo.git'); return }
    setSetupError(''); setSetupSteps([])
    setBusy('create')
    const steps = []
    try {
      if (notARepo) {
        await api.post('/git/init', { projectId })
        steps.push({ action: 'init', ok: true, detail: 'Initialized a new git repository (main)' })
      }
      const { data } = await api.post('/git/remote', { projectId, url, name: 'origin' })
      steps.push({ action: 'remote', ok: true, detail: `origin → ${url}` })
      setSetupSteps(steps)
      setNotARepo(false)
      runActivity({ ok: true, text: 'Connect existing repo', message: `Remote "origin" connected`, steps })
      toast.success('Remote connected — commit your files, then Push')
      await refreshRepo()
      setSetupModal(null)
    } catch (e) {
      const d = e.response?.data || {}
      const msg = d.message || 'Could not connect the remote'
      setSetupError(msg); setSetupSteps(d.steps?.length ? d.steps : steps)
      runActivity({ ok: false, text: 'Connect existing repo', message: msg, steps: steps.concat(d.steps || []) })
      toast.error(msg)
    } finally { setBusy(null) }
  }

  // ── credentials modal flow ───────────────────────────────────────────────────
  const needCreds = (pending) => {
    if (creds.token.trim()) return false
    setCredModal({ pending })
    return true
  }

  const submitCreds = () => {
    const c = { username: creds.username.trim(), token: creds.token.trim(), remember: creds.remember }
    if (!c.username || !c.token) return toast.error('GitHub username and Personal Access Token are required')
    setCredsField({ username: c.username, token: c.token })
    if (c.remember) saveCreds(remotes[0]?.url, c.username, c.token)
    const pending = credModal?.pending || { kind: 'push' }
    setCredModal(null)
    if (pending.kind === 'push') runPush(c)
    else if (pending.kind === 'pull') runPull(c)
    else if (pending.kind === 'cmd') executeCommand(pending.text, c)
  }

  // ── push / pull ──────────────────────────────────────────────────────────────
  const openPush = () => {
    if (!remotes.length) { toast('Create a GitHub repo or connect a remote first'); openSetup('create'); return }
    if (needCreds({ kind: 'push' })) return
    runPush(creds)
  }
  const openPull = () => {
    if (!remotes.length) { toast('Create a GitHub repo or connect a remote first'); openSetup('create'); return }
    if (needCreds({ kind: 'pull' })) return
    runPull(creds)
  }

  const runPush = async (c) => {
    if (busy) return
    setBusy('push')
    try {
      if (c.remember) persistCreds(c)
      const { data } = await api.post('/git/push', { projectId, username: c.username, token: c.token })
      const msg = data.message || 'Pushed!'
      toast.success(msg)
      runActivity({ ok: true, text: 'Push', message: msg, steps: [{ action: 'push', ok: true, detail: msg }] })
    } catch (e) {
      const msg = e.response?.data?.message || 'Push failed'
      toast.error(msg)
      runActivity({ ok: false, text: 'Push', message: msg, steps: [{ action: 'push', ok: false, detail: msg }] })
      if (/401|402|403|token|credential/i.test(msg)) setCredModal({ pending: { kind: 'push' } })
    } finally { setBusy(null) }
  }

  const runPull = async (c) => {
    if (busy) return
    setBusy('pull')
    try {
      if (c.remember) persistCreds(c)
      const { data } = await api.post('/git/pull', { projectId, username: c.username, token: c.token })
      const msg = data.message || 'Pulled!'
      toast.success(msg)
      runActivity({ ok: true, text: 'Pull', message: msg, steps: [{ action: 'pull', ok: true, detail: msg }] })
      await refreshRepo()
    } catch (e) {
      const msg = e.response?.data?.message || 'Pull failed'
      toast.error(msg)
      runActivity({ ok: false, text: 'Pull', message: msg, steps: [{ action: 'pull', ok: false, detail: msg }] })
      if (/401|403|token|credential/i.test(msg)) setCredModal({ pending: { kind: 'pull' } })
    } finally { setBusy(null) }
  }

  // ── plain-language command bar ───────────────────────────────────────────────
  const executeCommand = async (rawText, c = creds) => {
    const text = String(rawText ?? cmdText).trim()
    if (!text || busy) return
    if (needsToken(text) && !c.token.trim()) {
      setCredModal({ pending: { kind: 'cmd', text } })
      return
    }
    setBusy('cmd')
    try {
      const { data } = await api.post('/git/command', {
        projectId, text, username: c.username, token: c.token,
        repoName: slugify(projectName || 'mernpilot-project'), description: projectDesc, isPrivate: true,
      })
      const d = data.data || {}
      toast.success(data.message || 'Done')
      runActivity({ ok: true, text, message: data.message, steps: d.steps || [], repo: d.repo })
      setCmdText('')
      if (d.repo) { setRepoResult(d.repo); setSetupSteps(d.steps || []); setSetupError(''); setSetupModal({ mode: 'create' }) }
      if (d.changed || d.intent) await refreshRepo()
    } catch (e) {
      const d = e.response?.data || {}
      const msg = d.message || 'Command failed'
      toast.error(msg)
      runActivity({ ok: false, text, message: msg, steps: d.steps || [] })
    } finally { setBusy(null) }
  }

  const onChip = (chip) => {
    if (chip.run) { executeCommand(chip.text) }
    else { setCmdText(chip.text); cmdRef.current?.focus() }
  }

  // ── changes tab actions ──────────────────────────────────────────────────────
  const toggleFile = (fp) => setSelectedFiles(s => s.includes(fp) ? s.filter(x => x !== fp) : [...s, fp])
  const selectAll  = () => setSelectedFiles((status?.status || []).map(f => f.filepath))
  const deselectAll = () => setSelectedFiles([])

  const viewDiff = async (filepath) => {
    if (diffFile === filepath) { setDiffFile(null); setDiffData(null); return }
    setDiffFile(filepath); setDiffLoading(true)
    try {
      const { data } = await api.get(`/git/diff/${projectId}?filepath=${encodeURIComponent(filepath)}`)
      setDiffData(data.data)
    } catch (e) { toast.error(e.response?.data?.message || 'Could not load diff') }
    finally { setDiffLoading(false) }
  }

  const suggestMessage = async () => {
    setSugg(true)
    try {
      const { data } = await api.get(`/git/suggest-message/${projectId}`)
      setMessage(data.data.message)
    } catch (e) { toast.error(e.response?.data?.message || 'Could not suggest a message') }
    finally { setSugg(false) }
  }

  const commit = async () => {
    if (busy) return
    if (!selectedFiles.length) return toast.error('Select files to stage')
    if (!message.trim()) return toast.error('Write a commit message')
    setBusy('commit')
    try {
      await api.post('/git/stage', { projectId, filepaths: selectedFiles })
      const { data } = await api.post('/git/commit', { projectId, message })
      toast.success(`Committed ${selectedFiles.length} file(s)`)
      runActivity({ ok: true, text: `Commit: ${message.trim()}`, message: `Committed ${selectedFiles.length} file(s) — ${String(data.data?.oid || '').slice(0, 7)}`, steps: [{ action: 'commit', ok: true, detail: message.trim() }] })
      setSelectedFiles([]); setMessage(''); setDiffFile(null); setDiffData(null)
      await refreshRepo()
    } catch (e) {
      const msg = e.response?.data?.message || 'Commit failed'
      toast.error(msg); runActivity({ ok: false, text: 'Commit', message: msg })
    } finally { setBusy(null) }
  }

  // ── branches tab actions ─────────────────────────────────────────────────────
  const branchAction = async (action, name) => {
    if (busy) return
    const n = String(name || '').trim()
    if (!n) return toast.error('Branch name is required')
    setBusy('branch')
    try {
      const { data } = await api.post('/git/branch', { projectId, action, name: n })
      toast.success(data.message)
      runActivity({ ok: true, text: `Branch ${action}: ${n}`, message: data.message, steps: [{ action: `branch_${action}`, ok: true, detail: data.message }] })
      if (action === 'create') setNewBranch('')
      await refreshRepo()
    } catch (e) {
      const msg = e.response?.data?.message || `Could not ${action} branch`
      toast.error(msg); runActivity({ ok: false, text: `Branch ${action}: ${n}`, message: msg })
    } finally { setBusy(null) }
  }

  const mergeBranch = async (source, into = '') => {
    if (busy) return
    const src = String(source || '').trim()
    if (!src) return toast.error('Choose a branch to merge')
    setBusy('merge')
    try {
      const { data } = await api.post('/git/merge', { projectId, branch: src, into })
      toast.success(data.message)
      runActivity({ ok: true, text: `Merge ${src}${into ? ` into ${into}` : ''}`, message: data.message, steps: [{ action: 'merge', ok: true, detail: data.message }] })
      setMergeSource('')
      await refreshRepo()
    } catch (e) {
      const msg = e.response?.data?.message || 'Merge failed'
      toast.error(msg); runActivity({ ok: false, text: `Merge ${src}`, message: msg })
    } finally { setBusy(null) }
  }

  // ── render: checking ─────────────────────────────────────────────────────────
  if (checking && !status && !notARepo) {
    return <div className="git-panel gp"><div className="gp-center"><div className="gp-spinner" /><span>Checking repository…</span></div></div>
  }

  const changes = status?.status || []
  const current = branches.current || 'main'
  const remote = remotes[0]
  const working = !!busy

  // ── render: empty state (not a git repo) ─────────────────────────────────────
  if (notARepo) return (
    <div className="git-panel gp">
      <div className="gp-hero">
        <div className="gp-hero-glow" />
        <div className="gp-hero-badge"><IcoBranch width={30} height={30} /></div>
        <div className="gp-kicker">VERSION CONTROL</div>
        <h2 className="gp-hero-title">Start tracking this project with Git</h2>
        <p className="gp-hero-sub">
          Let MERNPilot run git for you. Start locally in one click, or create a GitHub repository and push every file at once.
          Your <code>.env</code> and <code>node_modules</code> stay out automatically.
        </p>

        <div className="gp-hero-actions">
          <button className="gp-btn gp-btn-primary" onClick={() => openSetup('create')} disabled={working}>
            <IcoGithub /> Create GitHub repo &amp; push
          </button>
          <button className="gp-btn gp-btn-ghost" onClick={handleInit} disabled={working}>
            {busy === 'init' ? <span className="gp-spinner sm" /> : <IcoBranch />} Initialize repository
          </button>
        </div>
        <button className="gp-link-btn" onClick={() => openSetup('connect')} disabled={working}>
          I already have a GitHub repo — connect it <span aria-hidden>→</span>
        </button>

        <div className="gp-hero-steps">
          <div className="gp-hero-step"><span className="gp-step-n">1</span><div><b>git init</b><small>Creates the repo with a smart .gitignore</small></div></div>
          <div className="gp-hero-step"><span className="gp-step-n">2</span><div><b>First commit</b><small>Stages &amp; commits your project files</small></div></div>
          <div className="gp-hero-step"><span className="gp-step-n">3</span><div><b>Push to GitHub</b><small>Creates the repo, sets origin, pushes main</small></div></div>
        </div>

        <div className="gp-hero-tip">
          <IcoTerm width={14} height={14} />
          <span>After that just type what you want — <code>push pannu</code>, <code>merge main</code>, <code>new branch login fix</code></span>
        </div>
      </div>
      {renderSetupModal()}
    </div>
  )

  // ── render: repo ─────────────────────────────────────────────────────────────
  return (
    <div className="git-panel gp">
      {/* Header */}
      <div className="gp-header">
        <div className="gp-avatar"><IcoBranch width={19} height={19} /></div>
        <div className="gp-head-info">
          <div className="gp-title-row">
            <span className="gp-title">Git</span>
            <button className="gp-branch-pill" onClick={() => setTab('branches')} title="Switch branch">
              <IcoBranch width={12} height={12} /> {current}
            </button>
          </div>
          {remote ? (
            <a className="gp-remote" href={htmlUrlOf(remote.url)} target="_blank" rel="noreferrer" title={remote.url}>
              <IcoLink width={12} height={12} /><span>{urlLabel(remote.url)}</span>
            </a>
          ) : (
            <button className="gp-remote gp-remote-empty" onClick={() => openSetup('create')}>
              <IcoGithub width={12} height={12} /> No remote — create a GitHub repo
            </button>
          )}
        </div>
        <div className="gp-head-actions">
          <button className="gp-icon-btn" onClick={() => setCredModal({ pending: { kind: 'edit' } })} title="GitHub credentials (username + token)">
            <IcoKey />
          </button>
          <button className="gp-btn gp-btn-soft" onClick={openPull} disabled={working} title="Pull from GitHub">
            {busy === 'pull' ? <span className="gp-spinner sm" /> : <IcoDown width={14} height={14} />} Pull
          </button>
          <button className="gp-btn gp-btn-accent" onClick={openPush} disabled={working} title="Push to GitHub">
            {busy === 'push' ? <span className="gp-spinner sm" /> : <IcoUp width={14} height={14} />} Push
          </button>
        </div>
      </div>

      {/* Plain-language command bar */}
      <div className="gp-cmd-wrap">
        <form className="gp-cmd" onSubmit={e => { e.preventDefault(); executeCommand(cmdText) }}>
          <span className="gp-cmd-ico"><IcoTerm width={15} height={15} /></span>
          <input
            ref={cmdRef}
            className="gp-cmd-input"
            value={cmdText}
            onChange={e => setCmdText(e.target.value)}
            placeholder='Type what you want — "push pannu", "merge main", "new branch login fix"…'
            spellCheck="false"
            aria-label="Git command in plain language"
          />
          <button className="gp-cmd-run" type="submit" disabled={working || !cmdText.trim()}>
            {busy === 'cmd' ? <span className="gp-spinner sm" /> : <IcoPlay width={13} height={13} />} Run
          </button>
        </form>
        <div className="gp-chips">
          {CHIPS.map(c => (
            <button key={c.label} className="gp-chip" onClick={() => onChip(c)} disabled={working}>{c.label}</button>
          ))}
        </div>
      </div>

      {/* Activity log */}
      {activity.length > 0 && (
        <div className="gp-activity">
          <button className="gp-activity-head" onClick={() => setShowLog(v => !v)}>
            <span className={`gp-dot ${activity[0].ok ? 'ok' : 'fail'}`} />
            <span className="gp-activity-title">Activity</span>
            <span className="gp-activity-last">{activity[0].message || activity[0].text}</span>
            <IcoChev width={13} height={13} style={{ transform: showLog ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
          </button>
          {showLog && (
            <div className="gp-activity-list">
              {activity.slice(0, 6).map(a => (
                <div className={`gp-act ${a.ok ? 'ok' : 'fail'}`} key={a.id}>
                  <div className="gp-act-row">
                    <span className="gp-act-ico">{a.ok ? <IcoCheck width={12} height={12} /> : <IcoX width={12} height={12} />}</span>
                    <code className="gp-act-text">{a.text}</code>
                    <span className="gp-act-time">{clockOf(a.at)}</span>
                  </div>
                  {a.message && <div className="gp-act-msg">{a.message}</div>}
                  {a.steps?.length > 0 && (
                    <ul className="gp-act-steps">
                      {a.steps.map((s, i) => (
                        <li key={i}><span className={`gp-step-ico ${s.ok === false ? 'fail' : 'ok'}`}>{s.ok === false ? <X size={11} /> : <Check size={11} />}</span><b>{s.action}</b> — {s.detail}</li>
                      ))}
                    </ul>
                  )}
                  {a.repo?.htmlUrl && (
                    <a className="gp-act-link" href={a.repo.htmlUrl} target="_blank" rel="noreferrer"><IcoLink width={12} height={12} /> {a.repo.fullName}</a>
                  )}
                </div>
              ))}
              <button className="gp-link-btn sm" onClick={() => setActivity([])}>Clear activity</button>
            </div>
          )}
        </div>
      )}

      {/* Tabs */}
      <div className="gp-tabs">
        <button className={tab === 'changes' ? 'active' : ''} onClick={() => { setTab('changes'); loadStatus(true) }}>
          Changes {changes.length > 0 && <span className="gp-tab-count">{changes.length}</span>}
        </button>
        <button className={tab === 'history' ? 'active' : ''} onClick={() => { setTab('history'); loadLog() }}>
          History
        </button>
        <button className={tab === 'branches' ? 'active' : ''} onClick={() => { setTab('branches'); loadStatus(true) }}>
          Branches <span className="gp-tab-count dim">{branches.all.length}</span>
        </button>
      </div>

      {/* ── Changes tab ── */}
      {tab === 'changes' && (
        <div className="gp-tab-body">
          {changes.length === 0 ? (
            <div className="gp-clean">
              <div className="gp-clean-ico"><IcoCheck width={22} height={22} /></div>
              <b>Working tree clean</b>
              <span>Nothing to commit on <code>{current}</code>. Change a file and it shows up here.</span>
            </div>
          ) : (
            <>
              <div className="gp-toolbar">
                <button className="gp-mini" onClick={selectAll}>Select all</button>
                <button className="gp-mini" onClick={deselectAll}>None</button>
                <span className="gp-toolbar-count">{selectedFiles.length} / {changes.length} selected</span>
              </div>
              <div className="gp-files">
                {changes.map(f => {
                  const isChecked = selectedFiles.includes(f.filepath)
                  const s = (f.status || '').toLowerCase()
                  const kind = s.includes('delet') ? 'deleted' : s.includes('added') || s.includes('untrack') ? 'added' : 'modified'
                  const shortLabel = kind === 'deleted' ? 'D' : kind === 'added' ? 'A' : 'M'
                  const isDiffOpen = diffFile === f.filepath
                  return (
                    <div key={f.filepath} className={`gp-file-card ${isChecked ? 'checked' : ''}`}>
                      <div className="gp-file-row">
                        <label className="git-checkbox" title={kind}>
                          <input type="checkbox" checked={isChecked} onChange={() => toggleFile(f.filepath)} />
                          <span className="git-checkbox-box">{isChecked ? <Check size={11} strokeWidth={3} /> : ''}</span>
                        </label>
                        <span className={`gp-kind kind-${kind}`}>{shortLabel}</span>
                        <span className="gp-file-path" onClick={() => viewDiff(f.filepath)} title={f.filepath}>{f.filepath}</span>
                        <button className="gp-diff-btn" onClick={() => viewDiff(f.filepath)}>{isDiffOpen ? 'Hide' : 'Diff'}</button>
                      </div>
                      {isDiffOpen && (
                        <div className="gp-diff-view">
                          {diffLoading ? <div className="gp-center sm"><div className="gp-spinner sm" /></div>
                            : diffData?.diff?.length ? diffData.diff.map((p, i) => (
                              <pre key={i} className={`gp-diff-line ${p.added ? 'added' : p.removed ? 'removed' : 'ctx'}`}>{p.value}</pre>
                            )) : <p className="gp-muted">No diff available</p>}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              <div className="gp-commit-box">
                <textarea
                  className="gp-commit-input"
                  placeholder="Commit message — or leave it to AI…"
                  value={message}
                  onChange={e => setMessage(e.target.value)}
                  rows={2}
                />
                <div className="gp-commit-actions">
                  <button className="gp-btn gp-btn-soft" onClick={suggestMessage} disabled={suggesting || working}>
                    {suggesting ? <span className="gp-spinner sm" /> : <IcoSpark width={14} height={14} />} AI Suggest
                  </button>
                  <button className="gp-btn gp-btn-commit" onClick={commit} disabled={working || !selectedFiles.length || !message.trim()}>
                    {busy === 'commit' ? <span className="gp-spinner sm" /> : <IcoCheck width={14} height={14} />} Commit ({selectedFiles.length})
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ── History tab ── */}
      {tab === 'history' && (
        <div className="gp-tab-body">
          {logLoading && log.length === 0 ? <div className="gp-center"><div className="gp-spinner" /></div>
            : log.length === 0 ? (
              <div className="gp-clean">
                <div className="gp-clean-ico dim"><IcoRepo width={20} height={20} /></div>
                <b>No commits yet</b>
                <span>Stage files in <button className="gp-link-btn sm" onClick={() => setTab('changes')}>Changes</button> and make your first commit.</span>
              </div>
            ) : (
              <div className="gp-timeline">
                {log.map((c, idx) => (
                  <div className="gp-commit" key={c.oid}>
                    <div className="gp-commit-rail">
                      <span className={`gp-commit-node ${idx === 0 ? 'head' : ''}`} />
                      {idx < log.length - 1 && <span className="gp-commit-line" />}
                    </div>
                    <div className="gp-commit-card">
                      <div className="gp-commit-msg">{c.message}</div>
                      <div className="gp-commit-meta">
                        <span className="gp-avatar-xs">{String(c.author || '?').slice(0, 1).toUpperCase()}</span>
                        <span>{c.author}</span>
                        <span className="gp-dotsep">·</span>
                        <span title={new Date(c.date).toLocaleString()}>{timeAgo(c.date)}</span>
                        <code className="gp-sha">{c.oid.slice(0, 7)}</code>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
        </div>
      )}

      {/* ── Branches tab ── */}
      {tab === 'branches' && (
        <div className="gp-tab-body">
          <div className="gp-branch-list">
            {branches.all.map(b => {
              const isCurrent = b === current
              const canMerge = !isCurrent && busy !== 'merge' && busy !== 'branch'
              return (
                <div key={b} className={`gp-branch-row ${isCurrent ? 'current' : ''}`}>
                  <span className="gp-branch-name"><IcoBranch width={13} height={13} /> {b}{isCurrent && <em>current</em>}</span>
                  <span className="gp-branch-actions">
                    {canMerge && <button className="gp-mini" onClick={() => mergeBranch(b)} title={`Merge ${b} into ${current}`}>Merge in</button>}
                    {!isCurrent && <button className="gp-mini" disabled={busy === 'branch'} onClick={() => branchAction('switch', b)}>Switch</button>}
                    {!isCurrent && <button className="gp-mini danger" disabled={busy === 'branch'} onClick={() => branchAction('delete', b)} title="Delete branch"><IcoTrash width={12} height={12} /></button>}
                  </span>
                </div>
              )
            })}
          </div>

          <div className="gp-panel-card">
            <div className="gp-card-title"><IcoPlus width={14} height={14} /> New branch</div>
            <div className="gp-inline-form">
              <input
                placeholder="feature/login-fix"
                value={newBranch}
                onChange={e => setNewBranch(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && newBranch.trim()) branchAction('create', newBranch) }}
                spellCheck="false"
              />
              <button className="gp-btn gp-btn-accent" disabled={busy === 'branch' || !newBranch.trim()} onClick={() => branchAction('create', newBranch)}>
                {busy === 'branch' ? <span className="gp-spinner sm" /> : null} Create
              </button>
            </div>
            <small className="gp-hint">Creates the branch from <code>{current}</code> and switches to it.</small>
          </div>

          <div className="gp-panel-card">
            <div className="gp-card-title"><IcoBranch width={14} height={14} /> Merge into <code>{current}</code></div>
            {branches.all.filter(b => b !== current).length === 0 ? (
              <small className="gp-hint">Only one branch exists. Create another branch, add commits there, then merge it back.</small>
            ) : (
              <div className="gp-inline-form">
                <select value={mergeSource} onChange={e => setMergeSource(e.target.value)}>
                  <option value="">Choose a branch…</option>
                  {branches.all.filter(b => b !== current).map(b => <option key={b} value={b}>{b}</option>)}
                </select>
                <button className="gp-btn gp-btn-accent" disabled={busy === 'merge' || !mergeSource} onClick={() => mergeBranch(mergeSource)}>
                  {busy === 'merge' ? <span className="gp-spinner sm" /> : null} Merge
                </button>
              </div>
            )}
            <small className="gp-hint">Uncommitted changes block a merge — commit them first. Conflicts abort safely without touching files.</small>
          </div>

          <div className="gp-panel-card">
            <div className="gp-card-title"><IcoGithub width={14} height={14} /> Remotes &amp; GitHub</div>
            {remote ? (
              <div className="gp-remote-line"><IcoLink width={13} height={13} /><code>{remote.url}</code></div>
            ) : (
              <small className="gp-hint">No remote yet. Create a GitHub repository or connect an existing one.</small>
            )}
            <div className="gp-inline-form">
              <button className="gp-btn gp-btn-primary" onClick={() => openSetup('create')} disabled={working}><IcoGithub width={14} height={14} /> {remote ? 'Create another GitHub repo' : 'Create GitHub repo & push'}</button>
              <button className="gp-btn gp-btn-soft" onClick={() => openSetup('connect')} disabled={working}><IcoLink width={14} height={14} /> Add remote URL</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Credentials modal ── */}
      {credModal && (
        <div className="gp-modal-overlay" onClick={() => setCredModal(null)}>
          <div className="gp-modal" onClick={e => e.stopPropagation()}>
            <div className="gp-modal-head">
              <div className="gp-modal-title"><span className="gp-modal-ico"><IcoKey width={16} height={16} /></span>
                <div><h3>GitHub credentials</h3><small>Used for this push/pull only — never saved on the server</small></div>
              </div>
              <button className="gp-modal-x" onClick={() => setCredModal(null)}><IcoX width={16} height={16} /></button>
            </div>
            <p className="gp-modal-hint">
              Use your <b>GitHub username</b> and a <b>Personal Access Token</b> (not your password).
              <a href="https://github.com/settings/tokens/new?scopes=repo&description=MERNPilot" target="_blank" rel="noreferrer">Create a token <ExternalLink size={12} /></a>
              <span className="gp-modal-scope">Classic token → tick <code>repo</code>. Fine-grained → Contents: Read &amp; write.</span>
            </p>
            {remote?.url && <div className="gp-url-chip"><IcoLink width={12} height={12} /> {remote.url}</div>}
            <label className="gp-field"><span>GitHub username</span>
              <input type="text" value={creds.username} onChange={e => setCredsField({ username: e.target.value })} placeholder="your-github-username" autoFocus spellCheck="false" />
            </label>
            <label className="gp-field"><span>Personal access token</span>
              <input type="password" value={creds.token} onChange={e => setCredsField({ token: e.target.value })} placeholder="ghp_xxxxxxxxxxxx" spellCheck="false" />
            </label>
            <label className="gp-remember">
              <input type="checkbox" checked={creds.remember} onChange={e => setCredsField({ remember: e.target.checked })} />
              <span>Remember in this browser <small>(localStorage — not sent to MERNPilot's database)</small></span>
            </label>
            <div className="gp-modal-actions">
              <button className="gp-btn gp-btn-soft" onClick={() => setCredModal(null)}>Cancel</button>
              <button className="gp-btn gp-btn-primary" disabled={!!busy} onClick={submitCreds}>
                {credModal.pending?.kind === 'pull' ? 'Save & Pull' : credModal.pending?.kind === 'cmd' ? 'Save & Run' : credModal.pending?.kind === 'edit' ? 'Save' : 'Save & Push'}
              </button>
            </div>
          </div>
        </div>
      )}

      {renderSetupModal()}
    </div>
  )

  // ── Setup modal (create GitHub repo / connect existing) ─────────────────────
  function renderSetupModal() {
    if (!setupModal) return null
    const isCreate = setupModal.mode === 'create'
    const done = isCreate && repoResult
    const close = () => { if (busy === 'create') return; setSetupModal(null); setRepoResult(null) }
    return (
      <div className="gp-modal-overlay" onClick={close}>
        <div className="gp-modal gp-modal-wide" onClick={e => e.stopPropagation()}>
          <div className="gp-modal-head">
            <div className="gp-modal-title">
              <span className="gp-modal-ico"><IcoGithub width={16} height={16} /></span>
              <div>
                <h3>{isCreate ? (done ? 'Repository ready' : 'Create GitHub repo & push') : 'Connect an existing repo'}</h3>
                <small>{isCreate ? 'One click: init → commit → create repo → set origin → push' : 'Link this project to a GitHub repository you already created'}</small>
              </div>
            </div>
            <button className="gp-modal-x" onClick={close}><IcoX width={16} height={16} /></button>
          </div>

          {isCreate && !done && (
            <div className="gp-seg">
              <button className="on" onClick={() => { setSetupError(''); setSetupSteps([]) }}>New repository</button>
              <button onClick={() => { setSetupError(''); setSetupSteps([]); setSetupModal({ mode: 'connect' }) }}>Existing repository</button>
            </div>
          )}

          {/* Create form */}
          {isCreate && !done && (
            <>
              <div className="gp-form-grid">
                <label className="gp-field"><span>GitHub username</span>
                  <input type="text" value={creds.username} onChange={e => setCredsField({ username: e.target.value })} placeholder="your-github-username" spellCheck="false" />
                </label>
                <label className="gp-field"><span>Personal access token</span>
                  <input type="password" value={creds.token} onChange={e => setCredsField({ token: e.target.value })} placeholder="ghp_xxxxxxxxxxxx" spellCheck="false" />
                </label>
              </div>
              <a className="gp-token-link" href="https://github.com/settings/tokens/new?scopes=repo&description=MERNPilot" target="_blank" rel="noreferrer">
                Create a token with <code>repo</code> scope <ExternalLink size={12} />
              </a>
              <label className="gp-field"><span>Repository name</span>
                <input type="text" value={repoName} onChange={e => setRepoName(e.target.value)} placeholder="my-project" spellCheck="false" />
              </label>
              <label className="gp-field"><span>Description <em>optional</em></span>
                <input type="text" value={repoDesc} onChange={e => setRepoDesc(e.target.value)} placeholder="Built with MERNPilot" />
              </label>
              <div className="gp-visibility">
                <button type="button" className={repoPrivate ? 'on' : ''} onClick={() => setRepoPrivate(true)}><IcoLock width={13} height={13} /> Private</button>
                <button type="button" className={!repoPrivate ? 'on' : ''} onClick={() => setRepoPrivate(false)}><IcoGlobe width={13} height={13} /> Public</button>
              </div>
              <div className="gp-note-box">
                <b>What happens when you click create:</b> verify token → <code>git init</code> (adds a <code>.gitignore</code> so <code>.env</code> &amp; <code>node_modules</code> are never uploaded) → first commit → create <code>{slugify(repoName || projectName)}</code> on GitHub → <code>origin</code> → push <code>main</code>.
              </div>
              {setupError && <div className="gp-error"><IcoX width={14} height={14} /><span>{setupError}</span></div>}
              <StepList steps={setupSteps} />
              <div className="gp-modal-actions">
                <button className="gp-btn gp-btn-soft" onClick={close} disabled={busy === 'create'}>Cancel</button>
                <button className="gp-btn gp-btn-primary" onClick={submitCreateRepo} disabled={busy === 'create'}>
                  {busy === 'create' ? <span className="gp-spinner sm" /> : <IcoGithub width={15} height={15} />}
                  {busy === 'create' ? 'Creating…' : 'Create repo & push'}
                </button>
              </div>
            </>
          )}

          {/* Success */}
          {isCreate && done && (
            <>
              <div className="gp-success">
                <div className="gp-success-ico"><IcoCheck width={22} height={22} /></div>
                <div>
                  <b>{repoResult.fullName}</b>
                  <span>{repoResult.htmlUrl ? 'Your project is live on GitHub.' : 'Repository created.'}</span>
                </div>
              </div>
              {repoResult.htmlUrl && (
                <a className="gp-repo-link" href={repoResult.htmlUrl} target="_blank" rel="noreferrer"><IcoLink width={14} height={14} /> {repoResult.htmlUrl}</a>
              )}
              <StepList steps={setupSteps} />
              <div className="gp-modal-actions">
                <button className="gp-btn gp-btn-primary" onClick={close}>Done</button>
              </div>
            </>
          )}

          {/* Connect existing */}
          {!isCreate && (
            <>
              <label className="gp-field"><span>GitHub repository URL</span>
                <input type="text" value={remoteUrl} onChange={e => setRemoteUrl(e.target.value)} placeholder="https://github.com/you/your-repo.git" autoFocus spellCheck="false" />
              </label>
              <div className="gp-note-box">
                {notARepo ? <>We'll run <code>git init</code> and add this URL as <code>origin</code>. Then commit your files and press <b>Push</b>.</> : <>This replaces the current <code>origin</code> remote with the URL above.</>}
              </div>
              {setupError && <div className="gp-error"><IcoX width={14} height={14} /><span>{setupError}</span></div>}
              <StepList steps={setupSteps} />
              <div className="gp-modal-actions">
                <button className="gp-btn gp-btn-soft" onClick={close} disabled={busy === 'create'}>Cancel</button>
                {!notARepo && <button className="gp-btn gp-btn-soft" onClick={() => { setSetupError(''); setSetupSteps([]); setSetupModal({ mode: 'create' }) }} disabled={busy === 'create'}>Create new instead</button>}
                <button className="gp-btn gp-btn-primary" onClick={submitConnectRemote} disabled={busy === 'create'}>
                  {busy === 'create' ? <span className="gp-spinner sm" /> : <IcoLink width={14} height={14} />} Connect remote
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    )
  }
}

function StepList({ steps }) {
  if (!steps?.length) return null
  return (
    <ul className="gp-steps">
      {steps.map((s, i) => (
        <li key={i} className={s.ok === false ? 'fail' : 'ok'}>
          <span className="gp-step-ico">{s.ok === false ? <X size={11} /> : <Check size={11} />}</span>
          <b>{s.action}</b><span>{s.detail}</span>
        </li>
      ))}
    </ul>
  )
}
