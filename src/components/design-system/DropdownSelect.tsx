import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { getTopOverlay } from '../../lib/overlayFocus'
import { Icon } from '../Icon'
import './design-system.css'

export interface DropdownSelectOption {
  value: string
  label: string
  disabled?: boolean
}

export interface DropdownSelectProps {
  id?: string
  value: string
  options: DropdownSelectOption[]
  onChange: (value: string) => void
  ariaLabel?: string
  'aria-label'?: string
  'aria-labelledby'?: string
  placeholder?: string
  disabled?: boolean
  variant?: 'default' | 'compact' | 'ghost'
  className?: string
  align?: 'left' | 'right'
}

/**
 * Accessible single-caret combobox dropdown replacing native <select> where consistent
 * cross-platform single-chevron presentation and floating Direction B popovers are required.
 */
export function DropdownSelect({
  id: externalId,
  value,
  options,
  onChange,
  ariaLabel,
  'aria-label': ariaLabelAttr,
  'aria-labelledby': ariaLabelledBy,
  placeholder = 'Select...',
  disabled = false,
  variant = 'default',
  className = '',
  align = 'left',
}: DropdownSelectProps) {
  const effectiveAriaLabel = ariaLabel ?? ariaLabelAttr
  const generatedId = useId()
  const triggerId = externalId || `ds-dropdown-${generatedId}`
  const listboxId = `${triggerId}-listbox`
  const [open, setOpen] = useState(false)
  const [openAbove, setOpenAbove] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [floatingStyle, setFloatingStyle] = useState<CSSProperties>()
  const [renderInline, setRenderInline] = useState(false)
  const useTopLayer = !renderInline && typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function'
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const selectedIndex = useMemo(
    () => options.findIndex((opt) => opt.value === value),
    [options, value],
  )
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!open || !menu || !triggerRef.current) return
    if (useTopLayer && !menu.matches(':popover-open')) {
      try {
        menu.showPopover()
      } catch {
        // Keep the inline combobox available in webviews without a usable top layer.
        setRenderInline(true)
        return
      }
    }
    const updatePosition = (event?: Event) => {
      if (event?.target === menu) return
      const rect = triggerRef.current?.getBoundingClientRect()
      if (!rect) return
      if (useTopLayer && (rect.bottom <= 0 || rect.top >= window.innerHeight)) {
        setOpen(false)
        return
      }
      const gap = 6
      const gutter = 8
      const spaceBelow = window.innerHeight - rect.bottom - gap - gutter
      const spaceAbove = rect.top - gap - gutter
      const above = spaceBelow < Math.min(280, menu.scrollHeight || 220) && spaceAbove > spaceBelow
      setOpenAbove(above)
      if (!useTopLayer) return
      const minWidth = Math.min(window.innerWidth - 2 * gutter, Math.max(rect.width, 172))
      const edge = Math.max(gutter, Math.min(window.innerWidth - minWidth - gutter,
        align === 'right' ? window.innerWidth - rect.right : rect.left))
      setFloatingStyle({
        [align]: edge,
        ...(above
          ? { bottom: window.innerHeight - rect.top + gap }
          : { top: rect.bottom + gap }),
        minWidth,
        maxWidth: window.innerWidth - edge - gutter,
        maxHeight: Math.min(280, Math.max(0, above ? spaceAbove : spaceBelow)),
      })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open, align, useTopLayer])

  useLayoutEffect(() => {
    const menu = menuRef.current
    const option = menu?.children[activeIndex] as HTMLElement | undefined
    if (!open || !menu || !option) return
    const optionRect = option.getBoundingClientRect()
    const menuRect = menu.getBoundingClientRect()
    if (optionRect.top < menuRect.top) menu.scrollTop += optionRect.top - menuRect.top
    else if (optionRect.bottom > menuRect.bottom) menu.scrollTop += optionRect.bottom - menuRect.bottom
  }, [open, activeIndex, floatingStyle])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onGlobalKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        const top = getTopOverlay()
        if (top && menuRef.current && top !== menuRef.current) return
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onGlobalKey)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onGlobalKey)
    }
  }, [open])

  const openMenu = () => {
    if (disabled || options.length === 0) return
    const selected = options[selectedIndex]
    const firstEnabled = options.findIndex((option) => !option.disabled)
    setActiveIndex(selected && !selected.disabled ? selectedIndex : firstEnabled)
    setOpen(true)
  }

  const commitIndex = (idx: number) => {
    const opt = options[idx]
    if (!opt || opt.disabled) return
    onChange(opt.value)
    setOpen(false)
    triggerRef.current?.focus()
  }

  const moveActive = (delta: number) => {
    if (options.length === 0) return
    let next = activeIndex < 0 ? (selectedIndex >= 0 ? selectedIndex : 0) : activeIndex
    for (let i = 0; i < options.length; i++) {
      next = (next + delta + options.length) % options.length
      if (!options[next]?.disabled) {
        setActiveIndex(next)
        return
      }
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) openMenu()
      else moveActive(1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) openMenu()
      else moveActive(-1)
    } else if (e.key === 'Home' && open) {
      e.preventDefault()
      const first = options.findIndex((o) => !o.disabled)
      if (first >= 0) setActiveIndex(first)
    } else if (e.key === 'End' && open) {
      e.preventDefault()
      for (let i = options.length - 1; i >= 0; i--) {
        if (!options[i]?.disabled) {
          setActiveIndex(i)
          break
        }
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (!open) {
        openMenu()
      } else if (activeIndex >= 0) {
        commitIndex(activeIndex)
      }
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
    } else if (e.key === 'Tab' && open) {
      setOpen(false)
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const ch = e.key.toLowerCase()
      const start = open && activeIndex >= 0 ? activeIndex + 1 : 0
      for (let offset = 0; offset < options.length; offset++) {
        const idx = (start + offset) % options.length
        const opt = options[idx]
        if (opt && !opt.disabled && opt.label.toLowerCase().startsWith(ch)) {
          e.preventDefault()
          if (!open) setOpen(true)
          setActiveIndex(idx)
          break
        }
      }
    }
  }

  return (
    <div
      ref={rootRef}
      className={`ds-dropdown ds-dropdown-${variant}${open ? ' is-open' : ''} ${className}`.trim()}
    >
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-label={effectiveAriaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-activedescendant={open && activeIndex >= 0 && options[activeIndex] && !options[activeIndex]?.disabled ? `${listboxId}-opt-${activeIndex}` : undefined}
        disabled={disabled}
        className="ds-dropdown-trigger"
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onKeyDown}
      >
        <span className="ds-dropdown-value">{selectedOption?.label ?? placeholder}</span>
        <Icon name="down" size={14} className="ds-dropdown-caret" aria-hidden="true" />
      </button>

      {open && (
        <div
          ref={menuRef}
          id={listboxId}
          role="listbox"
          aria-label={effectiveAriaLabel}
          aria-labelledby={ariaLabelledBy}
          popover={useTopLayer ? 'manual' : undefined}
          className={`ds-dropdown-menu material-surface is-align-${align}${openAbove ? ' is-open-above' : ''}${useTopLayer ? ' is-top-layer' : ''}`}
          style={useTopLayer ? floatingStyle : undefined}
          data-material-surface="menu"
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value
            const isActive = idx === activeIndex
            return (
              <button
                key={opt.value}
                id={`${listboxId}-opt-${idx}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                aria-disabled={opt.disabled || undefined}
                disabled={opt.disabled}
                className={`ds-dropdown-option${isSelected ? ' is-selected' : ''}${isActive ? ' is-active' : ''}`}
                onMouseEnter={() => { if (!opt.disabled) setActiveIndex(idx) }}
                onClick={() => commitIndex(idx)}
              >
                <span className="ds-dropdown-option-label">{opt.label}</span>
                {isSelected && <Icon name="check" size={14} className="ds-dropdown-check" aria-hidden="true" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
