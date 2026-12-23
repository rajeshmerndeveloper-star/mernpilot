import { createContext, useContext, useState, useCallback, useRef } from 'react'
import api from '../services/api'
const ProjectContext = createContext(null)
export const ProjectProvider = ({ children }) => {
  const [currentProject, setCurrentProject] = useState(null)
  const [openFiles, setOpenFiles] = useState([])
  const [activeFile, setActiveFile] = useState(null)

  // ── AI Chat state lives HERE (not inside the AIChat component) ─────────────
  // Reason: the AI Chat tab used to unmount whenever the user switched tabs,
  // which killed the in-flight request's state and made replies "disappear".
  // Living in this always-mounted provider means the conversation and any
  // pending request survive tab switches, page changes, even the Editor page.
  const [chatByProject, setChatByProject] = useState({}) // { [projectId]: { messages, loading } }
  const chatLoadedRef = useRef({}) // tracks which projectIds already fetched history

  // ── Security / Performance scan results also live here for the same reason —
  // switching tabs used to throw away the report you just ran.
  const [securityByProject,    setSecurityByProject]    = useState({})
  const [performanceByProject, setPerformanceByProject]  = useState({})

  const getChat = (projectId) => chatByProject[projectId] || { messages: [], loading: false }

  const loadChatHistory = useCallback(async (projectId) => {
    if (!projectId || chatLoadedRef.current[projectId]) return
    chatLoadedRef.current[projectId] = true
    try {
      const { data } = await api.get(`/ai/chat/${projectId}`)
      setChatByProject(prev => ({
        ...prev,
        [projectId]: { ...(prev[projectId] || {}), messages: data.data || [], loading: false }
      }))
    } catch {
      chatLoadedRef.current[projectId] = false
    }
  }, [])

  const sendChatMessage = useCallback(async (projectId, message, currentFilePath) => {
    const userMsgId = Date.now()
    const assistantMsgId = userMsgId + 1
    let assistantAdded = false

    setChatByProject(prev => ({
      ...prev,
      [projectId]: {
        messages: [...(prev[projectId]?.messages || []), { role: 'user', content: message, _id: userMsgId }],
        loading: true,
      }
    }))

    // Streamed replies show up token-by-token instead of a long silent wait
    // followed by the whole answer landing at once.
    const appendDelta = (text) => {
      setChatByProject(prev => {
        const proj = prev[projectId] || { messages: [], loading: true }
        const messages = !assistantAdded
          ? [...proj.messages, { role: 'assistant', content: text, _id: assistantMsgId, streaming: true }]
          : proj.messages.map(m => m._id === assistantMsgId ? { ...m, content: m.content + text } : m)
        assistantAdded = true
        return { ...prev, [projectId]: { messages, loading: true } }
      })
    }

    const finalize = (relevantFiles, errorText) => {
      setChatByProject(prev => {
        const proj = prev[projectId] || { messages: [], loading: false }
        let messages
        if (assistantAdded) {
          messages = proj.messages.map(m => m._id === assistantMsgId
            ? { ...m, streaming: false, files: relevantFiles, content: errorText || m.content }
            : m)
        } else {
          messages = [...proj.messages, { role: 'assistant', content: errorText || 'No response.', _id: assistantMsgId }]
        }
        return { ...prev, [projectId]: { messages, loading: false } }
      })
    }

    try {
      const token = localStorage.getItem('mp_token')
      const res = await fetch('/api/ai/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ message, projectId, currentFilePath }),
      })

      if (!res.ok || !res.body) {
        const errJson = await res.json().catch(() => null)
        throw new Error(errJson?.message || `Request failed (${res.status})`)
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let relevantFiles = []
      let streamError = null

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() // keep the last (possibly incomplete) line for next chunk
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed || trimmed.startsWith('event:')) continue  // skip SSE event name lines
          // Handle both "data: {...}" format and plain JSON
          const jsonStr = trimmed.startsWith('data: ') ? trimmed.slice(6) : trimmed
          try {
            const evt = JSON.parse(jsonStr)
            if (evt.type === 'delta') appendDelta(evt.text)
            if (evt.type === 'done')  relevantFiles = evt.relevantFiles || []
            if (evt.type === 'error') streamError = evt.message || evt.text || 'AI Error'
          } catch { /* skip non-JSON lines */ }
        }
      }

      if (streamError) throw new Error(streamError)
      finalize(relevantFiles, null)
      return { ok: true }
    } catch (e) {
      finalize([], `AI Error: ${e.message || 'Request failed — check backend is running'}`)
      return { ok: false, error: e.message || 'AI chat failed' }
    }
  }, [])

  const clearChatHistory = useCallback(async (projectId) => {
    await api.delete(`/ai/chat/${projectId}`)
    setChatByProject(prev => ({ ...prev, [projectId]: { messages: [], loading: false } }))
  }, [])

  const getSecurityReport = (projectId) => securityByProject[projectId] || null
  const setSecurityReport = (projectId, report) => setSecurityByProject(prev => ({ ...prev, [projectId]: report }))

  const getPerformanceReport = (projectId) => performanceByProject[projectId] || null
  const setPerformanceReport = (projectId, report) => setPerformanceByProject(prev => ({ ...prev, [projectId]: report }))

  const openFile = (file) => {
    setOpenFiles(prev => {
      if (prev.find(f => f.path === file.path)) return prev
      return [...prev, { ...file, saved: true }]
    })
    setActiveFile(file.path)
  }

  // open tabs belong to one project; drop them when a different project is opened
  const filesOwner = useRef(null)
  const resetFiles = useCallback((projectId) => {
    if (filesOwner.current === projectId) return
    filesOwner.current = projectId
    setOpenFiles([])
    setActiveFile(null)
    setCurrentProject(null)
  }, [])

  const closeFile = (path) => {
    setOpenFiles(prev => prev.filter(f => f.path !== path))
    setActiveFile(prev => prev === path ? null : prev)
  }

  const updateFileContent = (path, content) => {
    setOpenFiles(prev => prev.map(f =>
      f.path === path ? { ...f, content, saved: false } : f
    ))
  }

  const markFileSaved = (path) => {
    setOpenFiles(prev => prev.map(f =>
      f.path === path ? { ...f, saved: true } : f
    ))
  }

  return (
    <ProjectContext.Provider value={{
      currentProject, setCurrentProject,
      openFiles, activeFile, setActiveFile,
      openFile, closeFile, updateFileContent, markFileSaved, resetFiles,
      getChat, loadChatHistory, sendChatMessage, clearChatHistory,
      getSecurityReport, setSecurityReport, getPerformanceReport, setPerformanceReport,
    }}>
      {children}
    </ProjectContext.Provider>
  )
}
export const useProject = () => useContext(ProjectContext)
