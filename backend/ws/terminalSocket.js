// ws/terminalSocket.js
// Wires a WebSocketServer at /ws/terminal into the existing HTTP server.
// Auth: the browser can't send an Authorization header on a WS handshake,
// so the JWT is passed as a query param (?token=) — same JWT used everywhere
// else in the app, just verified manually here instead of via the `protect`
// Express middleware.

const { WebSocketServer } = require('ws')
const jwt  = require('jsonwebtoken')
const fs   = require('fs')
const url  = require('url')
const User = require('../models/User')
const Project = require('../models/Project')
const terminal = require('../services/terminalManager')
const { wrap, newNonce, MarkerFilter } = require('../services/termMarker')

const MAX_PER_USER = 8
const MAX_LINE = 8000
const open = new Map() // userId -> number of live terminals

const attachTerminalSocket = (server) => {
  const wss = new WebSocketServer({ noServer: true })

  server.on('upgrade', (req, socket, head) => {
    const { pathname } = url.parse(req.url)
    if (pathname !== '/ws/terminal') return // let other upgrade handlers (if any) deal with it

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req)
    })
  })

  wss.on('connection', async (ws, req) => {
    const { query } = url.parse(req.url, true)
    const { token, projectId } = query
    const sessionId = `${Date.now()}-${Math.random().toString(36).slice(2)}`

    const fail = (msg) => { ws.send(JSON.stringify({ type: 'error', data: msg })); ws.close() }

    if (!token) return fail('No auth token provided.')

    let userId
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET)
      userId = decoded.id
      const user = await User.findById(userId)
      if (!user) return fail('User not found.')
    } catch {
      return fail('Invalid or expired token. Please log in again.')
    }

    const project = await Project.findOne({ _id: projectId, owner: userId })
    if (!project) return fail('Project not found.')
    if (!fs.existsSync(project.path)) return fail(`Project path not found on this machine: ${project.path}`)

    const count = open.get(String(userId)) || 0
    if (count >= MAX_PER_USER) return fail(`Too many open terminals (max ${MAX_PER_USER}). Close one first.`)
    open.set(String(userId), count + 1)
    let released = false
    const release = () => { if (released) return; released = true; open.set(String(userId), Math.max(0, (open.get(String(userId)) || 1) - 1)) }

    const send = (o) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o)) }
    ws.send(JSON.stringify({ type: 'ready', data: '', root: project.path, platform: process.platform, name: project.name }))

    const nonce = newNonce()
    const filter = new MarkerFilter(nonce, (text) => send({ type: 'data', data: text }), ({ code, cwd }) => send({ type: 'done', code, cwd }))

    terminal.createSession({
      id: sessionId,
      cwd: project.path,
      onData: (chunk) => filter.push(chunk),
      onExit: (code) => send({ type: 'exit', code, data: `\r\n[shell exited with code ${code}]\r\n` }),
    })

    ws.on('message', (raw) => {
      let msg
      try { msg = JSON.parse(raw.toString()) } catch { return }
      const text = typeof msg.data === 'string' ? msg.data : ''
      if (text.length > MAX_LINE) return send({ type: 'data', data: '\r\n[line too long — not sent]\r\n' })
      if (msg.type === 'run') {
        // a command typed at the prompt: append the hidden "I'm done" marker when it is safe to
        const line = text.replace(/[\r\n]+/g, ' ')
        const wrapped = wrap(line, nonce)
        terminal.write(sessionId, (wrapped || line) + '\n')
        if (!wrapped) send({ type: 'untracked' })      // cannot know when it ends (background job, heredoc...): UI returns to the prompt
      } else if (msg.type === 'input') {
        terminal.write(sessionId, text)               // raw keystrokes/answers for a program that is already running
      } else if (msg.type === 'interrupt') {
        terminal.interrupt(sessionId).then(() => { filter.reset(); send({ type: 'interrupted' }) })
      }
    })

    const cleanup = () => { release(); terminal.kill(sessionId) }
    ws.on('close', cleanup)
    ws.on('error', cleanup)
  })

  return wss
}

module.exports = { attachTerminalSocket }
