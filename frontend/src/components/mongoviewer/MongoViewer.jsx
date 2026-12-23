import { Database, Settings, ChevronRight, Pencil, Trash2, X } from 'lucide-react'
import { useState, useEffect } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import './MongoViewer.css'

export default function MongoViewer({ projectId }) {
  const [dbInfo,      setDbInfo]      = useState(null) // { dbName, usingCustomUri, suggestedEnvLine }
  const [collections, setCollections] = useState([])
  const [activeCol,   setActiveCol]   = useState(null)
  const [documents,   setDocuments]   = useState([])
  const [pagination,  setPagination]  = useState({ page:1, pages:1, total:0 })
  const [loading,     setLoading]     = useState(true)
  const [docsLoading, setDocsLoading] = useState(false)
  const [editModal,   setEditModal]   = useState(null)
  const [editJson,    setEditJson]    = useState('')
  const [search,      setSearch]      = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsForm, setSettingsForm] = useState({ dbName: '', mongoUri: '', source: 'auto', allowWrite: false })
  const [savingSettings, setSavingSettings] = useState(false)

  const loadEverything = () => {
    setLoading(true)
    Promise.all([
      api.get(`/mongo/info?projectId=${projectId}`),
      api.get(`/mongo/collections?projectId=${projectId}`),
    ])
      .then(([infoRes, colRes]) => {
        setDbInfo(infoRes.data.data)
        setSettingsForm({
          dbName: infoRes.data.data.dbName || '',
          mongoUri: infoRes.data.data.usingCustomUri ? '(saved — leave blank to keep)' : '',
          source: infoRes.data.data.mode === 'mernpilot' ? 'mernpilot' : 'auto',
          allowWrite: !infoRes.data.data.readOnly && infoRes.data.data.realDatabase,
        })
        setCollections(colRes.data.data || [])
        setActiveCol(null)
        setDocuments([])
        if (colRes.data.data?.length) selectCollection(colRes.data.data[0].name)
      })
      .catch(() => toast.error('Failed to load this project\'s database'))
      .finally(() => setLoading(false))
  }

  useEffect(() => { if (projectId) loadEverything() }, [projectId])

  const selectCollection = async (name, page=1) => {
    setActiveCol(name)
    setDocsLoading(true)
    try {
      const { data } = await api.get(`/mongo/documents/${name}?page=${page}&limit=20&projectId=${projectId}`)
      setDocuments(data.data.documents || [])
      setPagination({ page:data.data.page, pages:data.data.pages, total:data.data.total })
    } catch { toast.error('Failed to load documents') }
    finally { setDocsLoading(false) }
  }

  const deleteDoc = async (col, id) => {
    if (!window.confirm('Delete this document?')) return
    try {
      await api.delete(`/mongo/documents/${col}/${id}?projectId=${projectId}`)
      toast.success('Document deleted')
      selectCollection(col, pagination.page)
    } catch { toast.error('Delete failed') }
  }

  const openEdit = (doc) => {
    setEditModal(doc)
    setEditJson(JSON.stringify(doc, null, 2))
  }

  const saveEdit = async () => {
    try {
      const parsed = JSON.parse(editJson)
      await api.put(`/mongo/documents/${activeCol}/${editModal._id}?projectId=${projectId}`, parsed)
      toast.success('Document updated')
      setEditModal(null)
      selectCollection(activeCol, pagination.page)
    } catch(e) {
      toast.error(e.message === 'Unexpected token' ? 'Invalid JSON' : 'Update failed')
    }
  }

  const saveSettings = async () => {
    setSavingSettings(true)
    try {
      const payload = { projectId, dbName: settingsForm.dbName, source: settingsForm.source, allowWrite: settingsForm.allowWrite }
      if (settingsForm.mongoUri && !settingsForm.mongoUri.startsWith('(saved')) {
        payload.mongoUri = settingsForm.mongoUri
      }
      await api.put('/mongo/info', payload)
      toast.success('Database settings saved')
      setSettingsOpen(false)
      loadEverything()
    } catch (e) {
      toast.error(e.response?.data?.message || 'Failed to save settings')
    } finally { setSavingSettings(false) }
  }

  const formatValue = (val) => {
    if (val === null || val === undefined) return <span className="val-null">null</span>
    if (typeof val === 'boolean') return <span className="val-bool">{String(val)}</span>
    if (typeof val === 'number')  return <span className="val-num">{val}</span>
    if (typeof val === 'object')  return <span className="val-obj">{JSON.stringify(val).slice(0,60)}{JSON.stringify(val).length>60?'...':''}</span>
    const s = String(val)
    return <span className="val-str">{s.length>80 ? s.slice(0,80)+'...' : s}</span>
  }

  const getDocKeys = (docs) => {
    const keys = new Set()
    docs.slice(0,5).forEach(d => Object.keys(d).forEach(k => keys.add(k)))
    return [...keys].slice(0,8)
  }

  if (loading) return <div className="spinner-wrap"><div className="spinner"/></div>

  return (
    <div className="mongo-viewer">
      {/* Sidebar */}
      <div className="mongo-sidebar">
        <div className="mongo-sidebar-header">
          <span className="mongo-db-icon"><Database size={15} /></span>
          <span>MongoDB</span>
          <span className="mongo-count">{collections.length}</span>
        </div>
        {dbInfo && (
          <>
          <div className="mongo-db-badge" title={`Source: ${dbInfo.source}`}>
            <span className="mongo-db-name">{dbInfo.dbName || '(default db)'}</span>
            <button className="mongo-db-settings-btn" onClick={() => setSettingsOpen(true)} aria-label="Database settings"><Settings size={14} /></button>
          </div>
          <div className={`mongo-db-meta ${dbInfo.realDatabase ? 'real' : 'scratch'}`}>
            {dbInfo.realDatabase ? `Your project's database · ${dbInfo.host}` : 'Scratch database — no MONGO_URI found in your project .env'}
            <br /><small>{dbInfo.source}{dbInfo.readOnly ? ' · read-only' : ''}</small>
          </div>
          </>
        )}
        <div className="collections-list">
          {collections.map(col => (
            <div key={col.name}
              className={`collection-item ${activeCol===col.name?'active':''}`}
              onClick={() => selectCollection(col.name)}>
              <span className="col-icon"><ChevronRight size={12} /></span>
              <span className="col-name">{col.name}</span>
              <span className="col-count">{col.count}</span>
            </div>
          ))}
          {collections.length === 0 && (
            <div className="no-collections">
              {dbInfo?.realDatabase
                ? <>No collections in <strong>{dbInfo.dbName || 'this database'}</strong> yet. Run your backend, create some data, and reopen this tab.</>
                : <>Nothing here: no <code>MONGO_URI</code> was found in your project's <code>.env</code>, so this is only a scratch database. Add a <code>MONGO_URI</code> to <code>backend/.env</code> (or paste one in Database settings) to see your real data.</>}
            </div>
          )}
        </div>
      </div>

      {/* Main */}
      <div className="mongo-main">
        {activeCol ? (
          <>
            {/* Toolbar */}
            <div className="mongo-toolbar">
              <div className="mongo-toolbar-left">
                <span className="active-collection">{activeCol}</span>
                <span className="doc-count">{pagination.total} documents</span>
              </div>
              <input className="mongo-search" placeholder="Filter query (JSON)..."
                value={search} onChange={e=>setSearch(e.target.value)}
                onKeyDown={e => e.key==='Enter' && selectCollection(activeCol, 1)}/>
            </div>

            {/* Table */}
            {docsLoading ? (
              <div className="spinner-wrap"><div className="spinner"/></div>
            ) : documents.length === 0 ? (
              <div className="mongo-empty">
                <p>No documents in <strong>{activeCol}</strong></p>
              </div>
            ) : (
              <div className="mongo-table-wrap">
                <table className="mongo-table">
                  <thead>
                    <tr>
                      {getDocKeys(documents).map(k => <th key={k}>{k}</th>)}
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {documents.map(doc => (
                      <tr key={doc._id?.toString()}>
                        {getDocKeys(documents).map(k => (
                          <td key={k}>{formatValue(doc[k])}</td>
                        ))}
                        <td>
                          <div className="doc-actions">
                            <button className="btn-doc-edit" disabled={dbInfo?.readOnly} title={dbInfo?.readOnly ? 'Read-only — enable editing in Database settings' : 'Edit'} onClick={() => openEdit(doc)}><Pencil size={13} /></button>
                            <button className="btn-doc-del"  disabled={dbInfo?.readOnly} title={dbInfo?.readOnly ? 'Read-only — enable editing in Database settings' : 'Delete'} onClick={() => deleteDoc(activeCol, doc._id)}><Trash2 size={13} /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination */}
            {pagination.pages > 1 && (
              <div className="mongo-pagination">
                <button disabled={pagination.page<=1}
                  onClick={() => selectCollection(activeCol, pagination.page-1)}>← Prev</button>
                <span>Page {pagination.page} of {pagination.pages}</span>
                <button disabled={pagination.page>=pagination.pages}
                  onClick={() => selectCollection(activeCol, pagination.page+1)}>Next →</button>
              </div>
            )}
          </>
        ) : (
          <div className="mongo-empty">
            <p>Select a collection from the sidebar</p>
          </div>
        )}
      </div>

      {/* Edit Modal */}
      {editModal && (
        <div className="modal-overlay" onClick={() => setEditModal(null)}>
          <div className="modal-box" onClick={e=>e.stopPropagation()}>
            <div className="modal-header">
              <h2>Edit Document</h2>
              <button className="modal-close" onClick={() => setEditModal(null)}><X size={14} /></button>
            </div>
            <p className="modal-id">ID: {editModal._id?.toString()}</p>
            <textarea className="edit-json-area" value={editJson}
              onChange={e=>setEditJson(e.target.value)} rows={16} spellCheck={false}/>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setEditModal(null)}>Cancel</button>
              <button className="btn-primary" onClick={saveEdit}>Save changes</button>
            </div>
          </div>
        </div>
      )}

      {/* DB Settings Modal */}
      {settingsOpen && (
        <div className="modal-overlay" onClick={() => setSettingsOpen(false)}>
          <div className="modal-box" onClick={e=>e.stopPropagation()}>
            <div className="modal-header">
              <h2>Database settings</h2>
              <button className="modal-close" onClick={() => setSettingsOpen(false)}><X size={14} /></button>
            </div>
            <div className="field-group">
              <label>Which database?</label>
              <label className="mongo-radio"><input type="radio" name="src" checked={settingsForm.source === 'auto'} onChange={() => setSettingsForm(f => ({ ...f, source: 'auto' }))} />
                Use my project's own database <span className="hint">read from MONGO_URI in its .env (recommended)</span></label>
              <label className="mongo-radio"><input type="radio" name="src" checked={settingsForm.source === 'mernpilot'} onChange={() => setSettingsForm(f => ({ ...f, source: 'mernpilot' }))} />
                MERNPilot scratch database <span className="hint">empty sandbox, ignores the project's .env</span></label>
            </div>
            <div className="field-group">
              <label>Connection string override <span className="hint">optional — beats the .env; stored on the server, never shown back</span></label>
              <input type="text" placeholder="mongodb+srv://user:pass@cluster/dbname"
                value={settingsForm.mongoUri}
                onFocus={() => setSettingsForm(f => f.mongoUri.startsWith('(saved') ? { ...f, mongoUri: '' } : f)}
                onChange={e => setSettingsForm(f => ({ ...f, mongoUri: e.target.value }))} />
            </div>
            {settingsForm.source === 'mernpilot' && (
              <div className="field-group">
                <label>Scratch database name</label>
                <input type="text" value={settingsForm.dbName} onChange={e => setSettingsForm(f => ({ ...f, dbName: e.target.value }))} />
              </div>
            )}
            <label className="mongo-radio"><input type="checkbox" checked={settingsForm.allowWrite} onChange={e => setSettingsForm(f => ({ ...f, allowWrite: e.target.checked }))} />
              Allow editing and deleting documents <span className="hint">off by default for real databases — be careful with production data</span></label>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setSettingsOpen(false)}>Cancel</button>
              <button className="btn-primary" disabled={savingSettings} onClick={saveSettings}>
                {savingSettings ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
