import { getTopOverlay } from '../../lib/overlayFocus'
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
    const positionMenu = () => {
      const { width, height } = menu.getBoundingClientRect()
      setPosition({
        x: Math.min(Math.max(8, x), Math.max(8, window.innerWidth - width - 8)),
        y: Math.min(Math.max(8, y), Math.max(8, window.innerHeight - height - 8)),
      })
    }
    positionMenu()
    window.addEventListener('resize', positionMenu)
    return () => window.removeEventListener('resize', positionMenu)
  }, [open, x, y])

  useEffect(() => {
    if (!open) return
    const trigger = document.activeElement as HTMLElement | null
    const menu = menuRef.current
    menu?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus({ preventScroll: true })
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (!menu || getTopOverlay() !== menu) return
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
        return
      }
      const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')]
      const current = items.indexOf(document.activeElement as HTMLElement)
      let next: number
      switch (e.key) {
        case 'ArrowDown': next = (current + 1) % items.length; break
        case 'ArrowUp': next = (current <= 0 ? items.length : current) - 1; break
        case 'Home': next = 0; break
        case 'End': next = items.length - 1; break
        default: return
      }
      e.preventDefault()
      e.stopPropagation()
      items[next]?.focus()
    }
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Node) || !menu?.contains(e.target)) onClose()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      if (menu?.contains(document.activeElement) || document.activeElement === document.body) trigger?.focus({ preventScroll: true })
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
