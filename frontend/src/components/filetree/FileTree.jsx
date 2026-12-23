import { useState } from 'react'
import { ChevronDown, ChevronRight, Folder, FolderOpen, FileCode2, FileJson, FileText, Palette, KeyRound, File } from 'lucide-react'
import './FileTree.css'

const FILE_ICONS = {
  js: [FileCode2, 'var(--accent)'], jsx: [FileCode2, 'var(--agent)'], ts: [FileCode2, 'var(--agent)'], tsx: [FileCode2, 'var(--agent)'],
  html: [FileCode2, 'var(--warn)'], css: [Palette, 'var(--agent)'], json: [FileJson, 'var(--ok)'], md: [FileText, 'var(--t3)'], env: [KeyRound, 'var(--ok)'],
}

function getFileIcon(name) {
  const ext = name.split('.').pop()?.toLowerCase()
  return FILE_ICONS[ext] || [File, 'var(--t4)']
}

// Same letters + colors git itself uses, so it reads the same everywhere in the app.
const GIT_BADGE = {
  M: { label: 'M', color: 'var(--warn)', title: 'Modified' },
  A: { label: 'A', color: 'var(--ok)', title: 'Added / untracked' },
  D: { label: 'D', color: 'var(--danger)', title: 'Deleted' },
  '?': { label: 'U', color: 'var(--t3)', title: 'Unmerged / unknown' },
}

// A folder shows a change dot if ANY file under it changed — so you spot
// "something changed in here" while it's still collapsed.
function folderHasChanges(node, gitStatusMap) {
  if (!node.children) return false
  return node.children.some(c =>
    c.type === 'dir' ? folderHasChanges(c, gitStatusMap) : !!gitStatusMap[c.path]
  )
}

function TreeNode({ node, depth = 0, onFileClick, activeFile, gitStatusMap }) {
  const [open, setOpen] = useState(depth < 2)
  const isDir = node.type === 'dir'
  const isActive = node.path === activeFile
  const [Icon, iconColor] = getFileIcon(node.name)
  const gitStatus = !isDir && gitStatusMap?.[node.path]
  const badge = gitStatus && GIT_BADGE[gitStatus]

  if (isDir) {
    const dirty = folderHasChanges(node, gitStatusMap)
    return (
      <div className="tree-dir">
        <div className={`tree-node dir-node`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          onClick={() => setOpen(v => !v)}>
          {open ? <ChevronDown size={13} className="dir-arrow" /> : <ChevronRight size={13} className="dir-arrow" />}
          {open ? <FolderOpen size={14} className="dir-icon" /> : <Folder size={14} className="dir-icon" />}
          <span className="node-name">{node.name}</span>
          {dirty && <span className="git-dirty-dot" title="Contains changed files" />}
        </div>
        {open && node.children?.map(child => (
          <TreeNode key={child.path} node={child} depth={depth + 1}
            onFileClick={onFileClick} activeFile={activeFile} gitStatusMap={gitStatusMap} />
        ))}
      </div>
    )
  }

  return (
    <div
      className={`tree-node file-node ${isActive ? 'active' : ''}`}
      style={{ paddingLeft: `${8 + depth * 14}px` }}
      onClick={() => onFileClick(node)}>
      <Icon size={14} style={{ color: iconColor }} />
      <span className="node-name">{node.name}</span>
      {badge && (
        <span className="git-status-badge" title={badge.title} style={{ color: badge.color, borderColor: 'currentColor' }}>
          {badge.label}
        </span>
      )}
    </div>
  )
}

export default function FileTree({ nodes, onFileClick, activeFile, gitStatusMap = {} }) {
  if (!nodes?.length) {
    return (
      <div className="tree-empty">
        <p>No files found</p>
      </div>
    )
  }
  return (
    <div className="file-tree">
      {nodes.map(node => (
        <TreeNode key={node.path} node={node}
          onFileClick={onFileClick} activeFile={activeFile} gitStatusMap={gitStatusMap} />
      ))}
    </div>
  )
}
