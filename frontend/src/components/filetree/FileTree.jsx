import { useState } from 'react'
import './FileTree.css'

const FILE_ICONS = {
  js: { icon: 'JS', color: '#f59e0b' },
  jsx: { icon: 'R', color: '#61dafb' },
  ts: { icon: 'TS', color: '#3178c6' },
  tsx: { icon: 'TX', color: '#3178c6' },
  css: { icon: 'C', color: '#38bdf8' },
  json: { icon: '{}', color: '#a3e635' },
  md: { icon: 'M', color: '#94a3b8' },
  env: { icon: 'E', color: '#10b981' },
  html: { icon: 'H', color: '#f97316' },
  default: { icon: '·', color: '#647a9a' },
}

function getFileIcon(name) {
  const ext = name.split('.').pop()?.toLowerCase()
  return FILE_ICONS[ext] || FILE_ICONS.default
}

// Same letters + colors git itself uses, so it reads the same everywhere in the app.
const GIT_BADGE = {
  M: { label: 'M', color: '#f59e0b', title: 'Modified' },
  A: { label: 'A', color: '#10b981', title: 'Added / untracked' },
  D: { label: 'D', color: '#f43f5e', title: 'Deleted' },
  '?': { label: 'U', color: '#94a3b8', title: 'Unmerged / unknown' },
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
  const icon = isDir ? null : getFileIcon(node.name)
  const gitStatus = !isDir && gitStatusMap?.[node.path]
  const badge = gitStatus && GIT_BADGE[gitStatus]

  if (isDir) {
    const dirty = folderHasChanges(node, gitStatusMap)
    return (
      <div className="tree-dir">
        <div className={`tree-node dir-node`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          onClick={() => setOpen(v => !v)}>
          <span className="dir-arrow">{open ? '▾' : '▸'}</span>
          <span className="dir-icon">📁</span>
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
      <span className="file-lang-badge"
        style={{ background: icon.color + '20', color: icon.color, borderColor: icon.color + '40' }}>
        {icon.icon}
      </span>
      <span className="node-name">{node.name}</span>
      {badge && (
        <span className="git-status-badge" title={badge.title} style={{ color: badge.color, borderColor: badge.color + '55' }}>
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
