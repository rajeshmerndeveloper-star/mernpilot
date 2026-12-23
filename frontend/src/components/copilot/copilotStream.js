// copilotStream.js — POST /api/copilot/run as Server-Sent Events. Reuses the SSE frame parser of the Agents panel.
import { parseSSE } from '../agentpanel/agentStream.js'

export async function runCopilotStream({ body, token, signal, onEvent }) {
  const res = await fetch('/api/copilot/run', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
  if (!res.ok || !res.body) {
    let msg = `Request failed (${res.status})`
    try { msg = (await res.json()).message || msg } catch {}
    throw new Error(msg)
  }
  const reader = res.body.getReader(), dec = new TextDecoder()
  let buf = '', result = null, error = null
  const handle = ({ event, data }) => {
    if (event === 'progress') onEvent?.(data)
    else if (event === 'result') result = data
    else if (event === 'error') error = new Error(data.message || 'Copilot failed')
  }
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    const p = parseSSE(buf); buf = p.rest; p.events.forEach(handle)
  }
  if (buf.trim()) parseSSE(buf + '\n\n').events.forEach(handle)
  if (error) throw error
  if (!result) throw new Error('The connection closed before the Copilot finished. Try again.')
  return result
}

// Fold the raw event list into what the UI shows: steps (tool + its result), thoughts, todo list, chips.
export function foldEvents(events) {
  const items = []; const byId = new Map(); let todos = []
  for (const e of events) {
    if (e.type === 'thought') items.push({ kind: 'thought', text: e.text, step: e.step })
    else if (e.type === 'say') items.push({ kind: 'say', text: e.text })
    else if (e.type === 'tool') { const it = { kind: 'tool', id: e.id, name: e.name, summary: e.summary, state: 'run' }; byId.set(e.id, it); items.push(it) }
    else if (e.type === 'observation') { const it = byId.get(e.id); if (it) { it.state = e.ok ? 'ok' : 'fail'; it.preview = e.preview } }
    else if (e.type === 'todo') todos = e.todos
    else if (e.type === 'skill') items.push({ kind: 'chip', icon: 'skill', text: `Using skill: ${e.name}` })
    else if (e.type === 'status') items.push({ kind: 'status', text: e.text })
    else if (e.type === 'plan') items.push({ kind: 'plan', text: e.text })
    else if (e.type === 'review') items.push({ kind: 'review', issues: e.issues || [] })
    else if (e.type === 'rules') { const names = (e.sources || []).map(s => s.path || s).filter(Boolean); if (names.length) items.push({ kind: 'chip', icon: 'rules', text: `Project rules: ${names.join(', ')}` }) }
    else if (e.type === 'subagent' && e.state === 'start') items.push({ kind: 'chip', icon: 'agent', text: `${e.label || 'Sub-agent'}: ${e.task || ''}` })
    else if (e.type === 'subagent' && e.state === 'done') items.push({ kind: 'chip', icon: 'agent', text: `${e.label || 'Sub-agent'} ${e.ok ? 'finished' : 'stopped'}${e.steps ? ` (${e.steps} step${e.steps > 1 ? 's' : ''})` : ''}` })
    else if (e.type === 'subagent_event') {
      // the child agent's tools are shown under a namespaced id so they never collide with the main agent's steps
      const ev = e.event || {}
      if (ev.type === 'tool') { const it = { kind: 'tool', id: `${e.id}:${ev.id}`, name: ev.name, summary: ev.summary, state: 'run', sub: true }; byId.set(it.id, it); items.push(it) }
      else if (ev.type === 'observation') { const it = byId.get(`${e.id}:${ev.id}`); if (it) { it.state = ev.ok ? 'ok' : 'fail'; it.preview = ev.preview } }
    }
  }
  return { items, todos }
}
