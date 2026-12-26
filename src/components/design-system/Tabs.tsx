import { useCallback, useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import type { InputAction, InputSourceKind } from '../../lib/inputManager'
import { getTopOverlay } from '../../lib/overlayFocus'
import { focusAndReveal } from '../../lib/remoteNav'
import { Icon, type IconName } from '../Icon'
import './design-system.css'

export interface TabItem {
  id: string
  label: ReactNode
  icon?: IconName
  count?: number | string
  disabled?: boolean
}

export type TabsVariant = 'line' | 'pills' | 'segmented'
export type TabsSize = 'small' | 'medium' | 'large'

export interface TabsProps {
  items: TabItem[]
  activeId: string
  onChange: (id: string) => void
  variant?: TabsVariant
  size?: TabsSize
  ariaLabel?: string
  className?: string
  /** Route-selected tabs retain the app's dense header styling and stable panel links. */
  route?: { idPrefix: string; panelId: string; mappedHorizontal?: boolean }
}

// Left and Right describe physical movement through this horizontal list.
// Resolve the list's current computed direction, including inherited direction
// and local CSS overrides, on each input rather than caching locale or order.
function horizontalCommand(list: HTMLDivElement | null, direction: 'left' | 'right'): 'previous' | 'next' {
  const rtl = list !== null && list.ownerDocument.defaultView?.getComputedStyle(list).direction === 'rtl'
  return (direction === 'right') !== rtl ? 'next' : 'previous'
}

export function Tabs({
  items,
  activeId,
  onChange,
  variant = 'line',
  size = 'medium',
  ariaLabel = 'Navigation tabs',
  className = '',
  route,
}: TabsProps) {
  const id = useId()
  const tabListRef = useRef<HTMLDivElement>(null)

  const isRouted = Boolean(route)
  const mappedHorizontal = route?.mappedHorizontal === true
  const move = useCallback((currentId: string | undefined, command: 'previous' | 'next' | 'first' | 'last', source?: InputSourceKind) => {
    const enabled = items.filter(item => !item.disabled)
    const index = enabled.findIndex(item => item.id === currentId)
    if (index < 0) return false
    const next = command === 'first' ? 0 : command === 'last' ? enabled.length - 1
      : (index + enabled.length + (command === 'next' ? 1 : -1)) % enabled.length
    const target = enabled[next]
    if (!target) return false
    if (isRouted && next === index) return true
    const targetElement = Array.from(tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])
      .find(el => el.dataset.tabId === target.id)
    if (isRouted && !targetElement) return false
    if (isRouted && targetElement) {
      if (source) focusAndReveal(targetElement, true, source)
      else targetElement.focus()
      onChange(target.id)
    } else {
      onChange(target.id)
      targetElement?.focus()
    }
    return true
  }, [items, isRouted, onChange])

  useEffect(() => {
    if (!mappedHorizontal) return
    const onInputAction = (event: Event) => {
      const focused = document.activeElement
      if (event.defaultPrevented || !(focused instanceof HTMLButtonElement) ||
          !tabListRef.current?.contains(focused) || getTopOverlay()) return
      const detail = (event as CustomEvent<{ action: InputAction; source: InputSourceKind }>).detail
      if (!detail || (detail.source !== 'remote' && detail.source !== 'gamepad')) return
      const command = detail.action === 'left' || detail.action === 'right'
        ? horizontalCommand(tabListRef.current, detail.action) : null
      if (command && move(focused.dataset.tabId, command, detail.source)) event.preventDefault()
    }
    window.addEventListener('kinora:input-action', onInputAction)
    return () => window.removeEventListener('kinora:input-action', onInputAction)
  }, [mappedHorizontal, move])

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentId: string) => {
    if (isRouted && (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)) return
    const key = event.key
    const command = key === 'ArrowRight' || key === 'ArrowLeft'
      ? horizontalCommand(tabListRef.current, key === 'ArrowRight' ? 'right' : 'left')
      : !isRouted && key === 'ArrowDown' ? 'next'
      : !isRouted && key === 'ArrowUp' ? 'previous'
      : key === 'Home' ? 'first' : key === 'End' ? 'last' : null
    if (command && move(currentId, command)) event.preventDefault()
  }

  return (
    <div
      ref={tabListRef}
      role="tablist"
      aria-label={ariaLabel}
      className={route ? `tabs ${className}` : `ds-tabs ds-tabs-${variant} ds-tabs-${size} ${className}`}
    >
      {items.map((item) => {
        const isActive = item.id === activeId
        return (
          <button
            key={item.id}
            role="tab"
            type="button"
            data-tab-id={item.id}
            id={`${route?.idPrefix ?? id}-${item.id}`}
            aria-controls={route?.panelId}
            data-preserve-route-focus={route ? true : undefined}
            value={route ? item.id : undefined}
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            disabled={item.disabled}
            onClick={() => !item.disabled && onChange(item.id)}
            onKeyDown={(e) => handleKeyDown(e, item.id)}
            className={route ? "tab" : `ds-tab ${isActive ? 'is-active' : ''} ${item.disabled ? 'is-disabled' : ''}`}
          >
            {item.icon && <Icon name={item.icon} size={size === 'small' ? 14 : size === 'large' ? 18 : 16} />}
            {route ? item.label : <span className="ds-tab-label">{item.label}</span>}
            {item.count !== undefined && item.count !== null && (
              <span className="ds-tab-count tnum">{item.count}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
