import { FileText, Undo2 } from 'lucide-react'
import { useState } from 'react'
import api from '../../services/api'
import toast from 'react-hot-toast'
import './DocGenerator.css'

export default function DocGenerator({ projectId, fileTree, onApplied }) {
  const [tab, setTab] = useState('readme') // readme | api | jsdoc
  const [readme, setReadme] = useState('')
  const [apiRef, setApiRef] = useState('')
  const [loading, setLoading] = useState(false)

  const [selectedFile, setSelectedFile] = useState('')
  const [jsdocResult, setJsdocResult] = useState(null)
  const [applying, setApplying] = useState(false)
  const [applied, setApplied] = useState(false)

  const flatFiles = flattenTree(fileTree)

  const genReadme = async () => {
    setLoading(true)
    try {
      const { data } = await api.get(`/ai/docs/readme/${projectId}`)
      setReadme(data.data.markdown)
    } catch (e) { toast.error(e.response?.data?.message || 'README generation failed') }
    finally { setLoading(false) }
  }

  const genApiRef = async () => {
    setLoading(true)
    try {
      const { data } = await api.get(`/ai/docs/api-reference/${projectId}`)
      setApiRef(data.data.markdown)
    } catch (e) { toast.error(e.response?.data?.message || 'API reference generation failed') }
    finally { setLoading(false) }
  }

  const download = (content, filename) => {
    const blob = new Blob([content], { type: 'text/markdown' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = filename; a.click()
    URL.revokeObjectURL(url)
  }

  const copy = (content) => {
    navigator.clipboard.writeText(content)
    toast.success('Copied to clipboard')
  }

  const genJsdoc = async () => {
    if (!selectedFile) return
    setLoading(true)
    setJsdocResult(null)
    setApplied(false)
    try {
      const { data } = await api.post('/ai/docs/jsdoc', { filePath: selectedFile, projectId })
      setJsdocResult(data.data)
    } catch (e) { toast.error(e.response?.data?.message || 'JSDoc generation failed') }
    finally { setLoading(false) }
  }

  const applyJsdoc = async () => {
    if (!jsdocResult?.canApply) return
    setApplying(true)
    try {
      await api.post('/ai/doctor/apply', {
        filePath: jsdocResult.filePath,
        updatedContent: jsdocResult.updatedContent,
        projectId,
      })
      toast.success(`JSDoc added to ${jsdocResult.file}`)
      setApplied(true)
      onApplied?.(jsdocResult.filePath)
    } catch (e) { toast.error(e.response?.data?.message || 'Apply failed') }
    finally { setApplying(false) }
  }

  const undoJsdoc = async () => {
    try {
      await api.post('/ai/doctor/undo', { filePath: jsdocResult.filePath, projectId })
      toast.success('Reverted to backup')
      setApplied(false)
    } catch (e) { toast.error(e.response?.data?.message || 'Undo failed') }
  }

  return (
    <div className="doc-generator">
      <div className="doc-header">
        <div className="doc-avatar"><FileText size={20} /></div>
        <div>
          <div className="doc-title">Documentation Generator</div>
          <div className="doc-sub">Auto-generate README, API docs, and JSDoc comments from your scan.</div>
        </div>
      </div>

      <div className="doc-tabs">
        <button className={tab==='readme' ? 'active':''} onClick={()=>setTab('readme')}>README.md</button>
        <button className={tab==='api' ? 'active':''} onClick={()=>setTab('api')}>API Reference</button>
        <button className={tab==='jsdoc' ? 'active':''} onClick={()=>setTab('jsdoc')}>JSDoc</button>
      </div>

      {tab === 'readme' && (
        <div className="doc-panel">
          <button className="btn-generate" onClick={genReadme} disabled={loading}>
            {loading ? 'Generating...' : 'Generate README.md'}
          </button>
          {readme && (
            <>
              <div className="doc-actions-row">
                <button onClick={() => copy(readme)}>Copy</button>
                <button onClick={() => download(readme, 'README.md')}>Download .md</button>
              </div>
              <pre className="doc-preview">{readme}</pre>
            </>
          )}
        </div>
      )}

      {tab === 'api' && (
        <div className="doc-panel">
          <button className="btn-generate" onClick={genApiRef} disabled={loading}>
            {loading ? 'Generating...' : 'Generate API reference'}
          </button>
          {apiRef && (
            <>
              <div className="doc-actions-row">
                <button onClick={() => copy(apiRef)}>Copy</button>
                <button onClick={() => download(apiRef, 'API_REFERENCE.md')}>Download .md</button>
              </div>
              <pre className="doc-preview">{apiRef}</pre>
            </>
          )}
        </div>
      )}

      {tab === 'jsdoc' && (
        <div className="doc-panel">
          <select className="doc-file-select" value={selectedFile} onChange={e => { setSelectedFile(e.target.value); setJsdocResult(null) }}>
            <option value="">Select a file to document...</option>
            {flatFiles.map((f, i) => <option key={i} value={f.path}>{f.path.replace(/\\/g,'/').split('/').slice(-3).join('/')}</option>)}
          </select>
          <button className="btn-generate" onClick={genJsdoc} disabled={loading || !selectedFile}>
            {loading ? 'Generating...' : 'Add JSDoc comments'}
          </button>

          {jsdocResult && (
            jsdocResult.canApply ? (
              <>
                <div className="diff-view">
                  {jsdocResult.diff.map((part, i) => (
                    <pre key={i} className={`diff-line ${part.added ? 'added' : part.removed ? 'removed' : 'unchanged'}`}>
                      {part.value}
                    </pre>
                  ))}
                </div>
                <div className="doc-actions-row">
                  {!applied ? (
                    <button className="btn-apply" onClick={applyJsdoc} disabled={applying}>
                      {applying ? 'Applying...' : 'Apply JSDoc'}
                    </button>
                  ) : (
                    <button className="btn-undo" onClick={undoJsdoc}><Undo2 size={13} /> Undo</button>
                  )}
                </div>
              </>
            ) : (
              <p className="doc-note">No undocumented functions found, or the file is already fully commented.</p>
            )
          )}
        </div>
      )}
    </div>
  )
}

// Flatten the file tree (array of {type, name, path, children}, same shape FileTree uses)
function flattenTree(nodes, acc = []) {
  if (!Array.isArray(nodes)) return acc
  for (const node of nodes) {
    if (node.type === 'file' && /\.(js|jsx|ts|tsx)$/.test(node.name)) acc.push({ path: node.path, name: node.name })
    if (node.type === 'dir' && node.children) flattenTree(node.children, acc)
  }
  return acc
}
