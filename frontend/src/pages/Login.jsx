import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import api from '../services/api'
import { useAuth } from '../context/AuthContext'
import './Auth.css'

export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({ email: '', password: '' })
  const [loading, setLoading] = useState(false)

  const handle = async (e) => {
    e.preventDefault()
    setLoading(true)
    try {
      const { data } = await api.post('/auth/login', form)
      login(data.data)
      toast.success(`Welcome back, ${data.data.name}!`)
      navigate('/dashboard')
    } catch (err) {
      toast.error(err.response?.data?.message || 'Login failed')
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
          <h1>Your AI<br />co-pilot for<br />MERN dev.</h1>
          <p>One workspace. Every tool.<br />Your entire project — understood.</p>
        </div>
        <div className="auth-pills">
          <span className="pill">Monaco Editor</span>
          <span className="pill">AI Chat</span>
          <span className="pill">API Tester</span>
          <span className="pill">MongoDB Viewer</span>
          <span className="pill">Architecture Graph</span>
        </div>
        <div className="auth-grid-bg" />
      </div>

      <div className="auth-right">
        <div className="auth-card">
          <div className="auth-card-header">
            <h2>Sign in</h2>
            <p>Continue to your workspace</p>
          </div>

          <form onSubmit={handle} className="auth-form">
            <div className="field-group">
              <label>Email address</label>
              <input type="email" placeholder="you@example.com"
                value={form.email}
                onChange={e => setForm({ ...form, email: e.target.value })}
                required autoFocus />
            </div>
            <div className="field-group">
              <label>Password</label>
              <input type="password" placeholder="••••••••"
                value={form.password}
                onChange={e => setForm({ ...form, password: e.target.value })}
                required />
            </div>
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? <span className="btn-loader" /> : 'Sign in →'}
            </button>
          </form>

          <p className="auth-switch">
            No account? <Link to="/register">Create one</Link>
          </p>
        </div>
      </div>
    </div>
  )
}
