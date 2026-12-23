// services/terminalManager.js
// A real, run-your-project terminal attached to the code editor.
//
// Uses plain child_process.spawn with shell access instead of node-pty on
// purpose: node-pty needs native build tools (Visual Studio Build Tools on
// Windows) just to `npm install`, which most MERN devs don't have set up.
// This works out of the box, and is enough to run `npm install`,
// `npm run dev`, `npm start`, `git ...`, etc. and see live output.
//
// Tradeoffs of no real PTY:
//  1. Full-screen interactive TUIs (vim, etc.) aren't supported.
//  2. The frontend does local echo of what you type (see TerminalPanel.jsx)
//     rather than relying on the shell to echo it back.
//  3. There's no real job control, so a plain SIGINT to the process group
//     would kill the shell itself along with whatever it's running (bash
//     without a TTY doesn't ignore SIGINT the way an interactive shell
//     does). So "interrupt" here means: stop everything currently running
//     and give you a fresh shell in the same folder — which is what most
//     people actually want a Ctrl+C/Stop button for anyway.

const { spawn, exec } = require('child_process')
const os = require('os')

// One shell process per browser terminal, keyed by a random session id.
const sessions = new Map() // id -> { child, cwd, onData, onExit }

const shellCommand = (cwd) => {
  if (os.platform() === 'win32') {
    return { cmd: 'cmd.exe', args: ['/Q', '/K', `cd /d "${cwd}"`] }
  }
  const shell = process.env.SHELL || '/bin/bash'
  // NOT -i (interactive): over a plain pipe (no real TTY), interactive
  // bash's own line-editing tries to redraw the prompt with ANSI cursor
  // codes and produces garbled, duplicated-looking output once combined
  // with the frontend's own local echo. Plain (non-interactive) bash
  // reading commands line-by-line from stdin still keeps state (cwd, env
  // vars) across commands within the session — exactly what "run npm
  // install then npm start" needs.
  return { cmd: shell, args: ['--norc', '--noprofile'] }
}

const spawnChild = (id, cwd, onData, onExit) => {
  const { cmd, args } = shellCommand(cwd)

  const child = spawn(cmd, args, {
    cwd,
    env: { ...process.env, FORCE_COLOR: '1' },
    windowsHide: true,
    detached: os.platform() !== 'win32', // lets us signal the whole process group on unix
  })

  child.stdout.on('data', (chunk) => onData(chunk.toString('utf-8')))
  child.stderr.on('data', (chunk) => onData(chunk.toString('utf-8')))
  child.on('exit', (code) => onExit(code))
  child.on('error', (e) => onData(`\r\n[terminal error] ${e.message}\r\n`))

  return child
}

const createSession = ({ id, cwd, onData, onExit }) => {
  const child = spawnChild(id, cwd, onData, (code) => {
    // Ignore a stale exit notification from a child that's already been
    // superseded (e.g. by an interrupt/respawn) under the same session id —
    // without this, the developer sees a confusing extra "[process exited
    // with code N]" message right after the "starting a fresh shell" one.
    if (sessions.get(id)?.child !== child) return
    onExit(code)
    sessions.delete(id)
  })
  sessions.set(id, { child, cwd, onData, onExit })
  return child
}

const write = (id, data) => {
  const s = sessions.get(id)
  if (s?.child?.stdin?.writable) s.child.stdin.write(data)
}

const forceKillChild = (child) => new Promise((resolve) => {
  if (os.platform() === 'win32') {
    exec(`taskkill /PID ${child.pid} /T /F`, () => resolve())
  } else {
    try { process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch {} }
    resolve()
  }
})

// Stops whatever is currently running (e.g. a stuck `npm run dev`) and opens
// a fresh shell in the same folder, transparently — this is the "Ctrl+C" /
// Stop button in the UI.
const interrupt = async (id) => {
  const s = sessions.get(id)
  if (!s) return
  const { cwd, onData, onExit } = s

  await forceKillChild(s.child)
  onData('\r\n\x1b[33m[stopped — starting a fresh shell in the same folder]\x1b[0m\r\n')

  const newChild = spawnChild(id, cwd, onData, (code) => {
    if (sessions.get(id)?.child !== newChild) return
    onExit(code)
    sessions.delete(id)
  })
  sessions.set(id, { child: newChild, cwd, onData, onExit })
}

const kill = async (id) => {
  const s = sessions.get(id)
  if (!s) return
  await forceKillChild(s.child)
  sessions.delete(id)
}

module.exports = { createSession, write, interrupt, kill }
