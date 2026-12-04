import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from '../Icon'
import './ContextMenu.css'

export interface ContextMenuItem {
  id: string
  label: string
  icon?: IconName
  shortcut?: string
  destructive?: boolean
  disabled?: boolean
  run: () => void
}

export function ContextMenu({
  open,
  x,
  y,
  items,
  onClose,
  header,
}: {
  open: boolean
  x: number
  y: number
  items: (ContextMenuItem | 'separator')[]
  onClose: () => void
  header?: ReactNode
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ x, y })

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!open || !menu) return
    const { width, height } = menu.getBoundingClientRect()
    setPosition({
      x: Math.min(Math.max(8, x), Math.max(8, window.innerWidth - width - 8)),
      y: Math.min(Math.max(8, y), Math.max(8, window.innerHeight - height - 8)),
    })
  }, [open, x, y])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  if (!open) return null

  return createPortal((
    <div
      ref={menuRef}
      className="ds-context-menu material-surface"
      data-material-surface="contextMenu"
      style={{ left: `${position.x}px`, top: `${position.y}px` }}
      role="menu"
      aria-label="Context Menu"
    >
      {header && <div className="ds-context-header">{header}</div>}
      <div className="ds-context-list">
        {items.map((item, idx) => {
          if (item === 'separator') {
            return <div key={`sep-${idx}`} className="ds-context-sep" role="separator" />
          }
          return (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              className={`ds-context-item ${item.destructive ? 'is-destructive' : ''}`}
              onClick={() => {
                item.run()
                onClose()
              }}
            >
              {item.icon && <Icon name={item.icon} size={16} className="ds-context-icon" />}
              <span className="ds-context-label">{item.label}</span>
              {item.shortcut && <span className="ds-context-shortcut">{item.shortcut}</span>}
            </button>
          )
        })}
      </div>
    </div>
  ), document.body)
}
