import { Send } from 'lucide-react'
import { useState } from 'react'
import api from '../../services/api'
import './APITester.css'

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
const METHOD_COLORS = { GET: '#10b981', POST: '#7c6bff', PUT: '#f59e0b', PATCH: '#22d3ee', DELETE: '#f43f5e' }

export default function APITester({ projectId }) {
  const [method, setMethod] = useState('GET')
  const [url, setUrl] = useState('http://localhost:5000/api/')
  const [headers, setHeaders] = useState('{\n  "Content-Type": "application/json"\n}')
  const [body, setBody] = useState('{\n  \n}')
  const [response, setResponse] = useState(null)
  const [loading, setLoading] = useState(false)
  const [activeTab, setActiveTab] = useState('body')
  const [history, setHistory] = useState([])

  const sendRequest = async () => {
    setLoading(true)
    const start = Date.now()
    try {
      let parsedHeaders = {}
      try { parsedHeaders = JSON.parse(headers) } catch {}

      const token = localStorage.getItem('mp_token')
      if (token) parsedHeaders['Authorization'] = `Bearer ${token}`

      const config = { method, url, headers: parsedHeaders }
      if (['POST', 'PUT', 'PATCH'].includes(method)) {
        try { config.data = JSON.parse(body) } catch { config.data = body }
      }

      const { data: resData, status, headers: resHeaders } = await api.request(config)
      const time = Date.now() - start

      const result = {
        status, time,
        data: resData,
        headers: resHeaders,
        ok: status < 400,
        method, url,
        timestamp: new Date().toLocaleTimeString(),
      }
      setResponse(result)
      setHistory(prev => [{ method, url, status, time, timestamp: result.timestamp }, ...prev.slice(0, 9)])
    } catch (err) {
      const time = Date.now() - start
      const result = {
        status: err.response?.status || 0,
        time,
        data: err.response?.data || { error: err.message },
        headers: err.response?.headers || {},
        ok: false, method, url,
        timestamp: new Date().toLocaleTimeString(),
      }
      setResponse(result)
      setHistory(prev => [{ method, url, status: result.status, time, timestamp: result.timestamp }, ...prev.slice(0, 9)])
    } finally { setLoading(false) }
  }

  const statusColor = (s) => {
    if (!s) return '#647a9a'
    if (s < 300) return '#10b981'
    if (s < 400) return '#f59e0b'
    return '#f43f5e'
  }

  const formatJSON = (data) => {
    try { return JSON.stringify(data, null, 2) }
    catch { return String(data) }
  }

  return (
    <div className="api-tester">
      {/* Request builder */}
      <div className="api-request-area">
        <div className="api-url-bar">
          <select className="method-select" value={method}
            onChange={e => setMethod(e.target.value)}
            style={{ color: METHOD_COLORS[method] }}>
            {METHODS.map(m => (
              <option key={m} value={m} style={{ color: METHOD_COLORS[m] }}>{m}</option>
            ))}
          </select>
          <input className="url-input" type="text" value={url}
            onChange={e => setUrl(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && sendRequest()}
            placeholder="https://your-api.com/endpoint" />
          <button className="btn-send" onClick={sendRequest} disabled={loading}>
            {loading ? <span className="btn-loader" /> : 'Send →'}
          </button>
        </div>

        <div className="api-tabs">
          {['body', 'headers', 'history'].map(tab => (
            <button key={tab} className={`api-tab ${activeTab === tab ? 'active' : ''}`}
              onClick={() => setActiveTab(tab)}>
              {tab.charAt(0).toUpperCase() + tab.slice(1)}
              {tab === 'history' && history.length > 0 && (
                <span className="tab-count">{history.length}</span>
              )}
            </button>
          ))}
        </div>

        <div className="api-tab-content">
          {activeTab === 'body' && (
            <div className="api-body-area">
              <div className="textarea-label">Request Body <span className="hint">JSON</span></div>
              <textarea className="code-textarea" rows={8} value={body}
                onChange={e => setBody(e.target.value)}
                disabled={method === 'GET' || method === 'DELETE'}
                placeholder={method === 'GET' ? 'GET requests have no body' : '{\n  "key": "value"\n}'} />
            </div>
          )}
          {activeTab === 'headers' && (
            <div className="api-body-area">
              <div className="textarea-label">Request Headers <span className="hint">JSON format</span></div>
              <textarea className="code-textarea" rows={8} value={headers}
                onChange={e => setHeaders(e.target.value)} />
            </div>
          )}
          {activeTab === 'history' && (
            <div className="api-history">
              {history.length === 0 ? (
                <div className="history-empty">No requests yet</div>
              ) : history.map((h, i) => (
                <div key={i} className="history-item"
                  onClick={() => { setMethod(h.method); setUrl(h.url) }}>
                  <span className="history-method" style={{ color: METHOD_COLORS[h.method] }}>{h.method}</span>
                  <span className="history-url">{h.url}</span>
                  <span className="history-status" style={{ color: statusColor(h.status) }}>{h.status}</span>
                  <span className="history-time">{h.time}ms</span>
                  <span className="history-ts">{h.timestamp}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Response area */}
      <div className="api-response-area">
        {!response ? (
          <div className="response-empty">
            <div className="response-empty-icon"><Send size={22} /></div>
            <p>Send a request to see the response here</p>
          </div>
        ) : (
          <>
            <div className="response-meta-bar">
              <div className="response-status-chip"
                style={{ background: statusColor(response.status) + '20',
                         color: statusColor(response.status),
                         borderColor: statusColor(response.status) + '40' }}>
                {response.status || 'ERR'}
              </div>
              <span className="response-time">{response.time}ms</span>
              <span className="response-method" style={{ color: METHOD_COLORS[response.method] }}>
                {response.method}
              </span>
              <span className="response-url-label">{response.url}</span>
            </div>
            <div className="response-body">
              <pre className="response-pre">{formatJSON(response.data)}</pre>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
