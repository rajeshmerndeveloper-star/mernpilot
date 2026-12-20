import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import { AuthProvider, useAuth } from './context/AuthContext'
import { ProjectProvider } from './context/ProjectContext'
import Login from './pages/Login'
import Register from './pages/Register'
import Dashboard from './pages/Dashboard'
import Workspace from './pages/Workspace'

const Guard = ({ children }) => {
  const { user } = useAuth()
  return user ? children : <Navigate to="/login" replace />
}

const AppRoutes = () => {
  const { user } = useAuth()
  return (
    <Routes>
      <Route path="/" element={<Navigate to={user ? '/dashboard' : '/login'} replace />} />
      <Route path="/login" element={!user ? <Login /> : <Navigate to="/dashboard" replace />} />
      <Route path="/register" element={!user ? <Register /> : <Navigate to="/dashboard" replace />} />
      <Route path="/dashboard" element={<Guard><Dashboard /></Guard>} />
      <Route path="/workspace/:id" element={<Guard><Workspace /></Guard>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <ProjectProvider>
        <BrowserRouter>
          <Toaster
            position="top-right"
            toastOptions={{
              style: {
                background: '#1a2235',
                color: '#f0f4ff',
                border: '1px solid #2d3f58',
                fontFamily: "'Space Grotesk', sans-serif",
                fontSize: '13px',
              },
              success: { iconTheme: { primary: '#10b981', secondary: '#1a2235' } },
              error:   { iconTheme: { primary: '#f43f5e', secondary: '#1a2235' } },
            }}
          />
          <AppRoutes />
        </BrowserRouter>
      </ProjectProvider>
    </AuthProvider>
  )
}
