import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import api from '../services/api'
import { useAuth } from '../context/AuthContext'
import './Auth.css'

export default function Register() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'developer' })
  const [loading, setLoading] = useState(false)

  const handle = async (e) => {
    e.preventDefault()
    if (form.password.length < 6) return toast.error('Password must be at least 6 characters')
    setLoading(true)
    try {
      const { data } = await api.post('/auth/register', form)
      login(data.data)
      toast.success('Account created!')
      navigate('/dashboard')
    } catch (err) {
      toast.error(err.response?.data?.message || 'Registration failed')
    } finally { setLoading(false) }
  }

  return (
    <div className="auth-shell">
      <div className="auth-left">
        <div className="auth-brand">
          <div className="brand-icon">⚡</div>
          <span className="brand-name">MERNPilot</span>
          <span className="brand-tag">AI</span>
        </div>
        <div className="auth-headline">
          <h1>Build faster.<br />Debug smarter.<br />Ship confident.</h1>
          <p>The AI workspace that knows<br />your entire MERN project.</p>
        </div>
        <div className="auth-pills">
          <span className="pill">Project Scanner</span>
          <span className="pill">AI Doctor</span>
          <span className="pill">Learning Mode</span>
          <span className="pill">Real-time Sync</span>
        </div>
        <div className="auth-grid-bg" />
      </div>

      <div className="auth-right">
        <div className="auth-card">
          <div className="auth-card-header">
            <h2>Create account</h2>
            <p>Join MERNPilot for free</p>
          </div>

          <form onSubmit={handle} className="auth-form">
            <div className="field-group">
              <label>Full name</label>
              <input type="text" placeholder="Rajesh Kumar"
                value={form.name}
                onChange={e => setForm({ ...form, name: e.target.value })}
                required autoFocus />
            </div>
            <div className="field-group">
              <label>Email address</label>
              <input type="email" placeholder="you@example.com"
                value={form.email}
                onChange={e => setForm({ ...form, email: e.target.value })}
                required />
            </div>
            <div className="field-group">
              <label>Password <span className="hint">min 6 chars</span></label>
              <input type="password" placeholder="••••••••"
                value={form.password}
                onChange={e => setForm({ ...form, password: e.target.value })}
                required />
            </div>
            <div className="field-group">
              <label>Role</label>
              <select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}>
                <option value="developer">Developer</option>
                <option value="student">Student</option>
                <option value="freelancer">Freelancer</option>
              </select>
            </div>
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? <span className="btn-loader" /> : 'Create account →'}
            </button>
          </form>

          <p className="auth-switch">
            Already have an account? <Link to="/login">Sign in</Link>
          </p>
        </div>
      </div>
    </div>
  )
}
