import { useState, useEffect, useMemo } from 'react'
import { Plus, Search, LogOut, Trash2, Star, Sun, Moon, FolderOpen, Sparkles, X, Folder } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import api from '../services/api'
import { useAuth } from '../context/AuthContext'
import Logo from '../components/layout/Logo'
import { useAppTheme } from '../utils/appTheme'
import './Dashboard.css'

const readPins = () => { try { return JSON.parse(localStorage.getItem('mp.pins')) || [] } catch { return [] } }

export default function Dashboard() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [modal, setModal] = useState(false)
  const [mode, setMode] = useState('blank') // 'blank' | 'ai'
  const [form, setForm] = useState({ name: '', path: '', description: '' })
  const [aiForm, setAiForm] = useState({ name: '', path: '', prompt: '' })
  const [creating, setCreating] = useState(false)
  const [theme, toggleTheme] = useAppTheme()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('recent')
  const [pins, setPins] = useState(readPins)

  const togglePin = (id) => setPins(prev => {
    const next = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    try { localStorage.setItem('mp.pins', JSON.stringify(next)) } catch { /* private mode */ }
    return next
  })

  // pinned first, then the chosen order
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return projects
      .filter(p => !q || `${p.name} ${p.path} ${p.description || ''}`.toLowerCase().includes(q))
      .sort((a, b) => (pins.includes(b._id) - pins.includes(a._id)) ||
        (sort === 'name' ? a.name.localeCompare(b.name) : new Date(b.createdAt) - new Date(a.createdAt)))
  }, [projects, query, sort, pins])

  useEffect(() => {
    api.get('/projects')
      .then(({ data }) => setProjects(data.data || []))
      .catch(() => toast.error('Failed to load projects'))
      .finally(() => setLoading(false))
  }, [])

  const resetModal = () => {
    setModal(false)
    setMode('blank')
    setForm({ name: '', path: '', description: '' })
    setAiForm({ name: '', path: '', prompt: '' })
  }

  const createProject = async (e) => {
    e.preventDefault()
    if (!form.name || !form.path) return toast.error('Name and path are required')
    setCreating(true)
    try {
      const { data } = await api.post('/projects', form)
      setProjects(prev => [data.data, ...prev])
      resetModal()
      toast.success('Project created!')
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create project')
    } finally { setCreating(false) }
  }

  const generateProject = async (e) => {
    e.preventDefault()
    if (!aiForm.name || !aiForm.path || !aiForm.prompt) {
      return toast.error('Name, folder path, and a short description are all required')
    }
    setCreating(true)
    const toastId = toast.loading('AI is scaffolding your project — this can take up to a minute...')
    try {
      const { data } = await api.post('/projects/generate', aiForm)
      setProjects(prev => [data.data.project, ...prev])
      resetModal()
      toast.success(data.message, { id: toastId, duration: 7000 })
    } catch (err) {
      toast.error(err.response?.data?.message || 'AI generation failed', { id: toastId })
    } finally { setCreating(false) }
  }

  const deleteProject = async (id) => {
    if (!window.confirm('Remove this project from MERNPilot? Files on disk stay where they are.')) return
    try {
      await api.delete(`/projects/${id}`)
      setProjects(prev => prev.filter(p => p._id !== id))
      toast.success('Project deleted')
    } catch { toast.error('Failed to delete') }
  }

  const handleLogout = async () => {
    try { await api.post('/auth/logout') } catch {}
    logout()
    navigate('/login')
    toast.success('Logged out')
  }

  const timeAgo = (date) => {
    const s = Math.floor((Date.now() - new Date(date)) / 1000)
    if (s < 60) return 'just now'
    if (s < 3600) return `${Math.floor(s/60)}m ago`
    if (s < 86400) return `${Math.floor(s/3600)}h ago`
    return `${Math.floor(s/86400)}d ago`
  }

  return (
    <div className="dash-shell">
      <header className="dash-topbar">
        <div className="dash-logo"><Logo /><span>MERNPilot</span></div>
        <div className="dash-topbar-right">
          <button className="dash-icon-btn" onClick={toggleTheme} aria-label="Switch theme" title="Switch theme">{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button>
          <div className="user-chip"><div className="user-avatar">{user?.name?.[0]?.toUpperCase()}</div><span>{user?.name}</span></div>
          <button className="btn-logout" onClick={handleLogout}><LogOut size={14} /> Sign out</button>
        </div>
      </header>

      <main className="dash-main">
        <div className="dash-main-header">
          <div>
            <h1 className="page-h1">Projects</h1>
            <p className="page-sub">{projects.length} workspace{projects.length !== 1 ? 's' : ''} on this machine</p>
          </div>
          <button className="btn-new" onClick={() => setModal(true)}><Plus size={16} /> New project</button>
        </div>

        {projects.length > 0 && (
          <div className="dash-tools">
            <div className="dash-search"><Search size={15} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Filter by name or path" aria-label="Filter projects" /></div>
            <select value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort projects">
              <option value="recent">Newest first</option>
              <option value="name">Name A to Z</option>
            </select>
          </div>
        )}

        {loading ? (
          <div className="spinner-wrap"><div className="spinner" /></div>
        ) : projects.length === 0 ? (
          <div className="empty-projects">
            <FolderOpen size={36} />
            <h3>No projects yet</h3>
            <p>Point MERNPilot at a MERN folder on this machine, or have AI generate a starter.</p>
            <button className="btn-new" onClick={() => setModal(true)}><Plus size={16} /> New project</button>
          </div>
        ) : visible.length === 0 ? (
          <div className="empty-projects"><p>No project matches “{query}”.</p></div>
        ) : (
          <ul className="project-list">
            {visible.map(p => (
              <li key={p._id} className="project-row">
                <button className={`project-pin ${pins.includes(p._id) ? 'on' : ''}`} onClick={() => togglePin(p._id)}
                  aria-label={pins.includes(p._id) ? `Unpin ${p.name}` : `Pin ${p.name}`} aria-pressed={pins.includes(p._id)}>
                  <Star size={15} fill={pins.includes(p._id) ? 'currentColor' : 'none'} />
                </button>
                <button className="project-open" onClick={() => navigate(`/workspace/${p._id}`)}>
                  <span className="project-name">{p.name}{p.generatedByAI && <span className="ai-badge" title="Scaffolded by AI"><Sparkles size={11} /> AI</span>}</span>
                  {p.description && <span className="project-desc">{p.description}</span>}
                  <span className="project-path">{p.path}</span>
                </button>
                <span className="project-age">{timeAgo(p.createdAt)}</span>
                <button className="project-del" onClick={() => deleteProject(p._id)} aria-label={`Remove ${p.name}`} title="Remove project"><Trash2 size={15} /></button>
              </li>
            ))}
          </ul>
        )}
      </main>

      {/* Modal */}
      {modal && (
        <div className="modal-overlay" onClick={resetModal}>
          <div className="modal-box" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>New project</h2>
              <button className="modal-close" onClick={resetModal} aria-label="Close"><X size={16} /></button>
            </div>

            {/* Mode switch */}
            <div className="mode-switch">
              <button type="button" className={mode==='blank' ? 'active' : ''} onClick={() => setMode('blank')}>
                <Folder size={14} /> Existing folder
              </button>
              <button type="button" className={mode==='ai' ? 'active' : ''} onClick={() => setMode('ai')}>
                <Sparkles size={14} /> Generate with AI
              </button>
            </div>

            {mode === 'blank' ? (
              <form onSubmit={createProject} className="modal-form">
                <div className="field-group">
                  <label>Project name</label>
                  <input type="text" placeholder="my-mern-app"
                    value={form.name}
                    onChange={e => setForm({ ...form, name: e.target.value })}
                    required autoFocus />
                </div>
                <div className="field-group">
                  <label>Project path <span className="hint">absolute path on your machine</span></label>
                  <input type="text" placeholder="C:/projects/my-mern-app  or  /home/user/projects/app"
                    value={form.path}
                    onChange={e => setForm({ ...form, path: e.target.value })}
                    required />
                </div>
                <div className="field-group">
                  <label>Description <span className="hint">optional</span></label>
                  <input type="text" placeholder="Short description"
                    value={form.description}
                    onChange={e => setForm({ ...form, description: e.target.value })} />
                </div>
                <div className="modal-actions">
                  <button type="button" className="btn-cancel" onClick={resetModal}>Cancel</button>
                  <button type="submit" className="btn-primary" disabled={creating}>
                    {creating ? <span className="btn-loader" /> : 'Create project'}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={generateProject} className="modal-form">
                <div className="field-group">
                  <label>Project name</label>
                  <input type="text" placeholder="todo-app"
                    value={aiForm.name}
                    onChange={e => setAiForm({ ...aiForm, name: e.target.value })}
                    required autoFocus />
                </div>
                <div className="field-group">
                  <label>Project path <span className="hint">an EMPTY folder — AI writes the starter files here</span></label>
                  <input type="text" placeholder="C:/projects/todo-app  or  /home/user/projects/todo-app"
                    value={aiForm.path}
                    onChange={e => setAiForm({ ...aiForm, path: e.target.value })}
                    required />
                </div>
                <div className="field-group">
                  <label>Describe what you want to build <span className="hint">basic level is fine</span></label>
                  <textarea rows={4} placeholder="e.g. A todo app with login, categories, and due dates. Or: Blog with posts, comments, and an admin panel."
                    value={aiForm.prompt}
                    onChange={e => setAiForm({ ...aiForm, prompt: e.target.value })}
                    required />
                </div>
                <p className="ai-note">
                  AI will generate a working backend (Express + MongoDB) and frontend (React + Vite) scaffold.
                  This project gets its own isolated MongoDB database, shown automatically in its MongoDB tab.
                </p>
                <div className="modal-actions">
                  <button type="button" className="btn-cancel" onClick={resetModal}>Cancel</button>
                  <button type="submit" className="btn-primary" disabled={creating}>
                    {creating ? <span className="btn-loader" /> : 'Generate project'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
