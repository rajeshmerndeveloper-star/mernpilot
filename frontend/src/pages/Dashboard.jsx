import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import api from '../services/api'
import { useAuth } from '../context/AuthContext'
import './Dashboard.css'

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
    if (!window.confirm('Delete this project?')) return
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

  const langColor = (path) => {
    const langs = ['#7c6bff','#22d3ee','#10b981','#f59e0b','#f43f5e','#a78bfa']
    const hash = path.split('').reduce((a, c) => a + c.charCodeAt(0), 0)
    return langs[hash % langs.length]
  }

  return (
    <div className="dash-shell">
      {/* Topbar */}
      <header className="dash-topbar">
        <div className="dash-logo">
          <div className="logo-mark">⚡</div>
          <span className="logo-text">MERNPilot</span>
          <span className="logo-ai">AI</span>
        </div>
        <div className="dash-topbar-right">
          <div className="user-chip">
            <div className="user-avatar">{user?.name?.[0]?.toUpperCase()}</div>
            <span>{user?.name}</span>
          </div>
          <button className="btn-logout" onClick={handleLogout}>Sign out</button>
        </div>
      </header>

      {/* Body */}
      <div className="dash-body">
        {/* Sidebar */}
        <aside className="dash-sidebar">
          <nav className="sidebar-nav">
            <div className="nav-item active">
              <span className="nav-icon">⬡</span>
              <span>Projects</span>
            </div>
            <div className="nav-item">
              <span className="nav-icon">⚙</span>
              <span>Settings</span>
            </div>
          </nav>
        </aside>

        {/* Main */}
        <main className="dash-main">
          <div className="dash-main-header">
            <div>
              <h1 className="page-h1">Projects</h1>
              <p className="page-sub">{projects.length} workspace{projects.length !== 1 ? 's' : ''}</p>
            </div>
            <button className="btn-new" onClick={() => setModal(true)}>
              <span>+</span> New project
            </button>
          </div>

          {loading ? (
            <div className="spinner-wrap"><div className="spinner" /></div>
          ) : projects.length === 0 ? (
            <div className="empty-projects">
              <div className="empty-icon">◈</div>
              <h3>No projects yet</h3>
              <p>Create your first project to open a MERN workspace</p>
              <button className="btn-new" onClick={() => setModal(true)}>+ New project</button>
            </div>
          ) : (
            <div className="projects-grid">
              {projects.map(p => (
                <div key={p._id} className="project-card" onClick={() => navigate(`/workspace/${p._id}`)}>
                  <div className="project-card-top">
                    <div className="project-icon" style={{ background: langColor(p.path) + '20', borderColor: langColor(p.path) + '40' }}>
                      <span style={{ color: langColor(p.path) }}>◈</span>
                    </div>
                    <button className="project-del" onClick={e => { e.stopPropagation(); deleteProject(p._id) }}>✕</button>
                  </div>
                  <div className="project-card-body">
                    <h3>{p.name} {p.generatedByAI && <span className="ai-badge" title="Scaffolded by AI">✨ AI</span>}</h3>
                    {p.description && <p className="project-desc">{p.description}</p>}
                    <div className="project-path">
                      <span className="path-text">{p.path}</span>
                    </div>
                  </div>
                  <div className="project-card-foot">
                    <span className="project-age">{timeAgo(p.createdAt)}</span>
                    <span className="project-open">Open →</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </main>
      </div>

      {/* Modal */}
      {modal && (
        <div className="modal-overlay" onClick={resetModal}>
          <div className="modal-box" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>New project</h2>
              <button className="modal-close" onClick={resetModal}>✕</button>
            </div>

            {/* Mode switch */}
            <div className="mode-switch">
              <button type="button" className={mode==='blank' ? 'active' : ''} onClick={() => setMode('blank')}>
                📁 Blank / existing folder
              </button>
              <button type="button" className={mode==='ai' ? 'active' : ''} onClick={() => setMode('ai')}>
                ✨ Generate with AI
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
                    {creating ? <span className="btn-loader" /> : '✨ Generate project'}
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
