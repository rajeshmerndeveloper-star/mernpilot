import { useState, useRef, useEffect } from 'react'
import './PanelGroupDropdown.css'

export default function PanelGroupDropdown({ group, activePanel, onSelect }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const isActiveGroup = group.items.some(i => i.id === activePanel)

  useEffect(() => {
    if (!open) return
    const onClickOutside = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [open])

  const activeItem = group.items.find(i => i.id === activePanel)

  return (
    <div className="panel-group" ref={ref}>
      <button
        className={`panel-group-btn ${isActiveGroup ? 'active' : ''}`}
        onClick={() => setOpen(v => !v)}
      >
        <span>{group.icon}</span>
        <span className="tab-label">{isActiveGroup ? activeItem?.label : group.label}</span>
        <span className="panel-group-chevron">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="panel-group-menu">
          {group.items.map(item => (
            <button
              key={item.id}
              className={`panel-group-item ${activePanel === item.id ? 'active' : ''}`}
              onClick={() => { onSelect(item.id); setOpen(false) }}
            >
              <span>{item.icon}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
