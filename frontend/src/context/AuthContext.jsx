import { createContext, useContext, useState } from 'react'
const AuthContext = createContext(null)
export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('mp_user')) } catch { return null }
  })
  const login = (data) => {
    localStorage.setItem('mp_token', data.token)
    localStorage.setItem('mp_user', JSON.stringify(data))
    setUser(data)
  }
  const logout = () => {
    localStorage.removeItem('mp_token')
    localStorage.removeItem('mp_user')
    setUser(null)
  }
  return <AuthContext.Provider value={{ user, login, logout }}>{children}</AuthContext.Provider>
}
export const useAuth = () => useContext(AuthContext)
