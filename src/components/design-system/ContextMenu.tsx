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
  run?: () => void
  /** The action owns a follow-on surface and will close this menu through its state. */
  closeOnSelect?: boolean
  children?: (ContextMenuItem | 'separator')[]
}

export function ContextMenu({
  open,
  x,
  y,
  items,
  onClose,
  header,
  portalContainer,
  mediaCardLabel,
  inputScope,
}: {
  open: boolean
  x: number
  y: number
  items: (ContextMenuItem | 'separator')[]
  onClose: () => void
  header?: ReactNode
  portalContainer?: HTMLElement | null
  mediaCardLabel?: string
  inputScope?: 'live-guide-channel-context'
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  const submenuRef = useRef<HTMLDivElement>(null)
  const itemsRef = useRef(items)
  const onCloseRef = useRef(onClose)
  const openSubmenuIdRef = useRef<string | null>(null)
  const focusSubmenuOnOpenRef = useRef(false)
  const pendingParentFocusRef = useRef<string | null>(null)
  const mediaCard = Boolean(mediaCardLabel)
  const compactMedia = mediaCard && typeof window !== 'undefined' && window.innerWidth < 600
  const closeSubmenu = (id: string) => {
    if (mediaCard) pendingParentFocusRef.current = id
    setOpenSubmenuId(null)
    if (!mediaCard) menuRef.current?.querySelector<HTMLElement>(`[data-menu-item-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
  }
  const [position, setPosition] = useState({ x, y })
  const [openSubmenuId, setOpenSubmenuId] = useState<string | null>(null)
  const [submenuPos, setSubmenuPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  itemsRef.current = items
  onCloseRef.current = onClose
  openSubmenuIdRef.current = openSubmenuId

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

  useLayoutEffect(() => {
    if (openSubmenuId || !pendingParentFocusRef.current) return
    const id = pendingParentFocusRef.current
    pendingParentFocusRef.current = null
    menuRef.current?.querySelector<HTMLElement>(`[data-menu-item-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
  }, [openSubmenuId])

  useLayoutEffect(() => {
    if (!openSubmenuId || !menuRef.current || !submenuRef.current) return
    const menu = menuRef.current
    const submenu = submenuRef.current
    const positionSubmenu = () => {
      const parentBtn = menu.querySelector<HTMLElement>(`[data-menu-item-id="${CSS.escape(openSubmenuId)}"]`)
      if (!parentBtn) return
      const anchor = parentBtn.getBoundingClientRect()
      const subRect = submenu.getBoundingClientRect()
      const fitsRight = anchor.right + subRect.width + 10 <= window.innerWidth
      const nextX = compactMedia ? position.x : fitsRight ? anchor.right + 4 : Math.max(8, anchor.left - subRect.width - 4)
      const nextY = Math.min(Math.max(8, compactMedia ? position.y : anchor.top - 6), Math.max(8, window.innerHeight - subRect.height - 8))
      setSubmenuPos(prev => prev.x === nextX && prev.y === nextY ? prev : { x: nextX, y: nextY })
    }
    positionSubmenu()
    window.addEventListener('resize', positionSubmenu)
    if (focusSubmenuOnOpenRef.current) {
      focusSubmenuOnOpenRef.current = false
      submenu.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]):not(.ds-context-back)')?.focus({ preventScroll: true })
    }
    return () => window.removeEventListener('resize', positionSubmenu)
  }, [openSubmenuId, position.x, position.y, compactMedia])

  useEffect(() => {
    if (!open) {
      setOpenSubmenuId(null)
      return
    }
    const trigger = document.activeElement as HTMLElement | null
    const menu = menuRef.current
    menu?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus({ preventScroll: true })
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (!menuRef.current?.contains(target) && !submenuRef.current?.contains(target)) onCloseRef.current()
    }
    const onKey = (e: KeyboardEvent) => {
      const top = getTopOverlay()
      const activeSubmenu = submenuRef.current
      const activeRoot = menuRef.current
      if (!activeRoot || (top !== activeRoot && top !== activeSubmenu)) return

      const inSubmenu = Boolean(activeSubmenu && document.activeElement && activeSubmenu.contains(document.activeElement))
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        // A pointer-opened child can be topmost without owning keyboard focus.
        if (activeSubmenu && openSubmenuIdRef.current) {
          closeSubmenu(openSubmenuIdRef.current)
          return
        }
        onCloseRef.current()
        return
      }
      if (e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key === 'ArrowRight' && !inSubmenu) {
        const currentEl = document.activeElement as HTMLElement | null
        const id = currentEl?.getAttribute('data-menu-item-id')
        const entry = itemsRef.current.find((it): it is ContextMenuItem => it !== 'separator' && it.id === id)
        if (entry?.children?.length) {
          e.preventDefault()
          e.stopPropagation()
          focusSubmenuOnOpenRef.current = true
          setOpenSubmenuId(entry.id)
          return
        }
      }
      if (e.key === 'ArrowLeft' && inSubmenu && openSubmenuIdRef.current) {
        e.preventDefault()
        e.stopPropagation()
        closeSubmenu(openSubmenuIdRef.current)
        return
      }

      const scope = inSubmenu && activeSubmenu ? activeSubmenu : activeRoot
      const menuItems = [...scope.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')]
      if (menuItems.length === 0) return
      const current = menuItems.indexOf(document.activeElement as HTMLElement)
      let next: number
      switch (e.key) {
        case 'ArrowDown': next = (current + 1) % menuItems.length; break
        case 'ArrowUp': next = (current <= 0 ? menuItems.length : current) - 1; break
        case 'Home': next = 0; break
        case 'End': next = menuItems.length - 1; break
        default: return
      }
      e.preventDefault()
      e.stopPropagation()
      menuItems[next]?.focus()
    }
    const onScroll = (e: Event) => {
      const target = e.target as Node | null
      if (!target || (!menu?.contains(target) && !submenuRef.current?.contains(target))) onCloseRef.current()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      if (menu?.contains(document.activeElement) || submenuRef.current?.contains(document.activeElement) || document.activeElement === document.body) {
        trigger?.focus({ preventScroll: true })
      }
    }
  }, [open])

  if (!open || typeof document === 'undefined') return null
  const portalTarget = portalContainer?.isConnected ? portalContainer : document.body

  const activeSubmenuItem = openSubmenuId
    ? items.find((item): item is ContextMenuItem => item !== 'separator' && item.id === openSubmenuId && Boolean(item.children?.length))
    : undefined

  return createPortal((
    <>
      <div
        ref={menuRef}
        className={`ds-context-menu material-surface${mediaCard ? ' is-media-card-menu' : ''}`}
        data-material-surface="contextMenu"
        data-input-scope={inputScope}
        style={{ left: `${position.x}px`, top: `${position.y}px` }}
        role="menu"
        aria-label={mediaCardLabel ?? 'Context Menu'}
        aria-hidden={compactMedia && activeSubmenuItem ? true : undefined}
        inert={compactMedia && Boolean(activeSubmenuItem)}
      >
        {header && <div className="ds-context-header">{header}</div>}
        <div className="ds-context-list">
          {items.map((item, idx) => {
            if (item === 'separator') {
              return <div key={`sep-${idx}`} className="ds-context-sep" role="separator" />
            }
            const hasChildren = Boolean(item.children && item.children.length > 0)
            const isSubOpen = hasChildren && openSubmenuId === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                data-menu-item-id={item.id}
                aria-haspopup={hasChildren ? 'menu' : undefined}
                aria-expanded={hasChildren ? isSubOpen : undefined}
                disabled={item.disabled}
                className={`ds-context-item ${item.destructive ? 'is-destructive' : ''} ${isSubOpen ? 'is-submenu-open' : ''}`}
                onMouseEnter={() => {
                  if (compactMedia) return
                  if (hasChildren && !item.disabled) setOpenSubmenuId(item.id)
                  else if (openSubmenuId) setOpenSubmenuId(null)
                }}
                onClick={() => {
                  if (hasChildren) {
                    if (mediaCard && openSubmenuIdRef.current === item.id) {
                      submenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]):not(.ds-context-back)')?.focus({ preventScroll: true })
                    } else if (mediaCard) focusSubmenuOnOpenRef.current = true
                    setOpenSubmenuId(item.id)
                    return
                  }
                  item.run?.()
                  if (item.closeOnSelect !== false) onClose()
                }}
              >
                {item.icon && <Icon name={item.icon} size={16} className="ds-context-icon" />}
                <span className="ds-context-label">{item.label}</span>
                {item.shortcut && <span className="ds-context-shortcut">{item.shortcut}</span>}
                {hasChildren && <Icon name="chevronRight" size={14} className="ds-context-chevron" />}
              </button>
            )
          })}
        </div>
      </div>

      {activeSubmenuItem?.children && (
        <div
          ref={submenuRef}
          className={`ds-context-menu ds-context-submenu material-surface${mediaCard ? ' is-media-card-menu' : ''}`}
          data-material-surface="submenu"
          data-input-scope={inputScope}
          style={{ left: `${submenuPos.x}px`, top: `${submenuPos.y}px` }}
          role="menu"
          aria-label={`${activeSubmenuItem.label} submenu`}
        >
          <div className="ds-context-list">
            {compactMedia && (
              <button type="button" role="menuitem" className="ds-context-item ds-context-back" onClick={() => closeSubmenu(activeSubmenuItem.id)}>
                <Icon name="chevronLeft" size={14} className="ds-context-icon" />
                <span className="ds-context-label">Back to card options</span>
              </button>
            )}
            {activeSubmenuItem.children.map((sub, idx) => {
              if (sub === 'separator') {
                return <div key={`sub-sep-${idx}`} className="ds-context-sep" role="separator" />
              }
              return (
                <button
                  key={sub.id}
                  type="button"
                  role="menuitem"
                  disabled={sub.disabled}
                  className={`ds-context-item ${sub.destructive ? 'is-destructive' : ''}`}
                  onClick={() => {
                    sub.run?.()
                    if (sub.closeOnSelect !== false) onClose()
                  }}
                >
                  {sub.icon && <Icon name={sub.icon} size={15} className="ds-context-icon" />}
                  <span className="ds-context-label">{sub.label}</span>
                  {sub.shortcut && <span className="ds-context-shortcut">{sub.shortcut}</span>}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </>
  ), portalTarget)
}
