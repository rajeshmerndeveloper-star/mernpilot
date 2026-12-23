import { createElement } from 'react'
import { Anchor, AppWindow, Box, Cog, Database, FileText, Layers, Lock, Network, RefreshCw, Server, Signpost, Wrench, X } from 'lucide-react'
import { useEffect, useState, useCallback } from 'react'
import ReactFlow, {
  MiniMap, Controls, Background,
  useNodesState, useEdgesState,
  MarkerType, Panel,
} from 'reactflow'
import 'reactflow/dist/style.css'
import api from '../../services/api'
import toast from 'react-hot-toast'
import './ArchitectureViewer.css'

// ── Custom node types ────────────────────────────────────────────────────────
const NODE_STYLES = {
  route:      { bg:'#6366f115', border:'#6366f1', icon:Signpost, label:'Route' },
  controller: { bg:'#10b98115', border:'#10b981', icon:Cog, label:'Controller' },
  model:      { bg:'#f59e0b15', border:'#f59e0b', icon:Database, label:'Model' },
  component:  { bg:'#22d3ee15', border:'#22d3ee', icon:Box, label:'Component' },
  page:       { bg:'#2dd4bf15', border:'#2dd4bf', icon:FileText, label:'Page' },
  middleware: { bg:'#f43f5e15', border:'#f43f5e', icon:Lock, label:'Middleware' },
  hook:       { bg:'#a78bfa15', border:'#a78bfa', icon:Anchor, label:'Hook' },
  server:     { bg:'#7c6bff15', border:'#7c6bff', icon:Server, label:'Server' },
  app:        { bg:'#7c6bff15', border:'#7c6bff', icon:AppWindow, label:'App' },
  service:    { bg:'#06b6d415', border:'#06b6d4', icon:Layers, label:'Service' },
  util:       { bg:'#64748b15', border:'#64748b', icon:Wrench, label:'Util' },
  context:    { bg:'#8b5cf615', border:'#8b5cf6', icon:RefreshCw, label:'Context' },
}

const CustomNode = ({ data }) => {
  const style = NODE_STYLES[data.type] || NODE_STYLES.util
  return (
    <div className="arch-node" style={{ background:style.bg, borderColor:style.border }}>
      <div className="arch-node-icon" style={{ background:style.border+'25', color:style.border }}>
        {createElement(style.icon, { size: 13 })}
      </div>
      <div className="arch-node-body">
        <div className="arch-node-name">{data.label}</div>
        <div className="arch-node-type" style={{ color:style.border }}>{style.label}</div>
        {data.routes?.length > 0 && (
          <div className="arch-node-routes">
            {data.routes.slice(0,3).map((r,i) => (
              <span key={i} className={`route-badge method-${r.method?.toLowerCase()}`}>
                {r.method} {r.path}
              </span>
            ))}
            {data.routes.length > 3 && <span className="route-more">+{data.routes.length-3}</span>}
          </div>
        )}
        {data.functions?.length > 0 && (
          <div className="arch-node-fns">
            {data.functions.slice(0,3).join(', ')}
            {data.functions.length > 3 ? ` +${data.functions.length-3}` : ''}
          </div>
        )}
      </div>
    </div>
  )
}

const nodeTypes = { custom: CustomNode }

// ── Auto-layout with simple grid (no dagre needed) ───────────────────────────
const layoutNodes = (rawNodes, rawEdges) => {
  const TYPE_ORDER = ['server','app','middleware','route','controller','model','component','page','hook','context','service','util']
  const groups = {}
  TYPE_ORDER.forEach(t => { groups[t] = [] })

  rawNodes.forEach(n => {
    const t = n.type || 'util'
    if (!groups[t]) groups[t] = []
    groups[t].push(n)
  })

  const positioned = []
  let x = 0
  TYPE_ORDER.forEach(type => {
    if (!groups[type]?.length) return
    groups[type].forEach((n, i) => {
      positioned.push({
        id:       n.id,
        type:     'custom',
        position: { x: x * 240, y: i * 160 },
        data: {
          label:     n.name,
          type:      n.type,
          routes:    n.routes,
          functions: n.functions,
          models:    n.models,
          filePath:  n.filePath,
        },
      })
    })
    x++
  })
  return positioned
}

export default function ArchitectureViewer({ projectId }) {
  const [nodes, setNodes, onNodesChange] = useNodesState([])
  const [edges, setEdges, onEdgesChange] = useEdgesState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [filter, setFilter] = useState('all')

  useEffect(() => {
    if (!projectId) return
    loadGraph()
  }, [projectId])

  const loadGraph = async () => {
    setLoading(true)
    try {
      const { data } = await api.get(`/ai/scan/${projectId}`)
      buildGraph(data.data.graph)
    } catch {
      toast.error('No scan found. Run a project scan first.')
    } finally { setLoading(false) }
  }

  const buildGraph = (graph) => {
    if (!graph?.nodes?.length) return

    const positioned = layoutNodes(graph.nodes, graph.edges || [])
    setNodes(positioned)

    const styledEdges = (graph.edges || []).map(e => ({
      id:           e.id,
      source:       e.source,
      target:       e.target,
      type:         'smoothstep',
      animated:     e.type === 'calls',
      style: {
        stroke: e.type === 'calls' ? '#6c63ff'
               : e.type === 'uses' ? '#10b981'
               : '#2d3f58',
        strokeWidth: 1.5,
      },
      markerEnd: { type: MarkerType.ArrowClosed, color:'#2d3f58' },
      label:    e.type === 'calls' ? '' : '',
    }))
    setEdges(styledEdges)
  }

  const onNodeClick = useCallback((_, node) => { setSelected(node.data) }, [])

  const TYPE_COLORS = {
    route:'#6366f1', controller:'#10b981', model:'#f59e0b',
    component:'#22d3ee', page:'#2dd4bf', middleware:'#f43f5e',
    hook:'#a78bfa', util:'#64748b',
  }

  const filteredNodes = filter === 'all'
    ? nodes
    : nodes.filter(n => n.data.type === filter)

  if (loading) return (
    <div className="arch-loading">
      <div className="spinner"/>
      <p>Loading architecture graph...</p>
    </div>
  )

  if (!nodes.length) return (
    <div className="arch-empty">
      <div className="arch-empty-icon"><Network size={34} /></div>
      <h3>No architecture data</h3>
      <p>Run a Project Scan first to generate the architecture graph.</p>
    </div>
  )

  return (
    <div className="arch-viewer">
      {/* Filter bar */}
      <div className="arch-toolbar">
        <span className="arch-toolbar-label">Filter by type:</span>
        {['all','route','controller','model','component','page','middleware'].map(t => (
          <button key={t}
            className={`type-filter-btn ${filter===t?'active':''}`}
            style={filter===t ? { borderColor: TYPE_COLORS[t]||'var(--accent)', color: TYPE_COLORS[t]||'var(--accent)' } : {}}
            onClick={() => setFilter(t)}>
            {t}
          </button>
        ))}
        <span className="arch-count">{filteredNodes.length} nodes</span>
        <button className="btn-refresh-graph" onClick={loadGraph}><RefreshCw size={13} /> Refresh</button>
      </div>

      {/* React Flow */}
      <div className="arch-flow-wrap">
        <ReactFlow
          nodes={filteredNodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={onNodeClick}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: 0.3 }}
          minZoom={0.2}
          maxZoom={2}
          defaultEdgeOptions={{ type:'smoothstep' }}
        >
          <Background color="#2d3f58" gap={32} size={0.8} />
          <Controls style={{ background:'#1a2235', border:'1px solid #2d3f58' }}/>
          <MiniMap
            style={{ background:'#0c1220', border:'1px solid #2d3f58' }}
            nodeColor={n => TYPE_COLORS[n.data?.type] || '#3d5070'}
          />

          {/* Legend */}
          <Panel position="top-right">
            <div className="arch-legend">
              {Object.entries(NODE_STYLES).slice(0,6).map(([type, s]) => (
                <div key={type} className="legend-item">
                  <div className="legend-dot" style={{ background:s.border }}/>
                  <span>{type}</span>
                </div>
              ))}
            </div>
          </Panel>
        </ReactFlow>
      </div>

      {/* Selected node details */}
      {selected && (
        <div className="node-detail-panel">
          <div className="node-detail-header">
            <span className="node-detail-name">{selected.label}</span>
            <button className="node-detail-close" onClick={() => setSelected(null)}><X size={14} /></button>
          </div>
          <div className="node-detail-type">
            <span className="tag tag-violet">{selected.type}</span>
          </div>
          {selected.filePath && (
            <div className="node-detail-path">{selected.filePath}</div>
          )}
          {selected.routes?.length > 0 && (
            <div className="node-detail-section">
              <div className="nd-section-title">Routes</div>
              {selected.routes.map((r,i) => (
                <div key={i} className={`nd-route method-${r.method?.toLowerCase()}`}>
                  <span className="nd-method">{r.method}</span>
                  <span className="nd-path">{r.path}</span>
                </div>
              ))}
            </div>
          )}
          {selected.functions?.length > 0 && (
            <div className="node-detail-section">
              <div className="nd-section-title">Functions</div>
              <div className="nd-fns">
                {selected.functions.map((f,i) => (
                  <span key={i} className="nd-fn">{f}</span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
