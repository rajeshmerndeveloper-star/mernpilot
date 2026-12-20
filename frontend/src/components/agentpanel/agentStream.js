// agentStream.js — consume the POST /api/ai/agent/stream Server-Sent Events response with fetch().

// Split a text buffer into complete SSE frames. Returns { events:[{event,data}], rest }.
export function parseSSE(buffer) {
  const events = []
  const norm = buffer.replace(/\r\n/g, '\n')
  const frames = norm.split('\n\n')
  const rest = frames.pop()            // last piece may be incomplete
  for (const f of frames) {
    let event = 'message'; const data = []
    for (const line of f.split('\n')) {
      if (line.startsWith(':') || !line) continue
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
    }
    if (!data.length) continue
    try { events.push({ event, data: JSON.parse(data.join('\n')) }) } catch { /* ignore malformed frame */ }
  }
  return { events, rest }
}

// Runs the agent. onProgress(ev) for each progress event; resolves with the final result object.
export async function runAgentStream({ body, token, signal, onProgress }) {
  const res = await fetch('/api/ai/agent/stream', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
  if (!res.ok || !res.body) {
    let msg = `Request failed (${res.status})`
    try { msg = (await res.json()).message || msg } catch {}
    const e = new Error(msg); e.status = res.status; throw e
  }
  const reader = res.body.getReader(), dec = new TextDecoder()
  let buf = '', result = null, error = null
  const handle = ({ event, data }) => {
    if (event === 'progress') onProgress?.(data)
    else if (event === 'result') result = data
    else if (event === 'error') error = new Error(data.message || 'Agent failed')
  }
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    const p = parseSSE(buf); buf = p.rest
    p.events.forEach(handle)
  }
  if (buf.trim()) parseSSE(buf + '\n\n').events.forEach(handle)
  if (error) throw error
  if (!result) throw new Error('The connection closed before the agents finished. Try again.')
  return result
}
