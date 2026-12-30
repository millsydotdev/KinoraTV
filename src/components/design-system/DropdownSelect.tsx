import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { getTopOverlay } from '../../lib/overlayFocus'
import { Icon } from '../Icon'
import './design-system.css'
import './DropdownSelectReference.css'

// Some engines deliver a compatibility MouseEvent for a tap. Only use
// evidence on that event, never a prior touch or a device-wide media query.
function fromTouch(event: MouseEvent) {
  if ('pointerType' in event && event.pointerType === 'touch') return true
  const capabilities = (event as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } | null }).sourceCapabilities
  return capabilities?.firesTouchEvents === true
}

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
  /** Opt-in first-party parity face; production defaults and owners are unchanged. */
  reference?: { label: string; triggerDecoration?: ReactNode; menuDecoration?: ReactNode; showSelectionIndicator?: boolean }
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
  reference,
}: DropdownSelectProps) {
  const effectiveAriaLabel = ariaLabel ?? ariaLabelAttr
  const generatedId = useId()
  const triggerId = externalId || `ds-dropdown-${generatedId}`
  const listboxId = `${triggerId}-listbox`
  const visibleLabelId = `${triggerId}-label`
  const accessibleLabelledBy = ariaLabelledBy ?? (reference && !effectiveAriaLabel ? visibleLabelId : undefined)
  const referenceFace = !!reference
  const [requestedOpen, setOpen] = useState(false)
  const open = requestedOpen && !disabled && options.length > 0
  const [menuPresent, setMenuPresent] = useState(false)
  // A touch-open list has an accessible current option, but the finger
  // has not pointed at a row yet. Track presentation independently.
  const [touchOpened, setTouchOpened] = useState(false)
  const focusRows = useRef(false)
  const menuOwnedFocus = useRef(false)
  const previousOptions = useRef(options)
  useLayoutEffect(() => {
    if (!open && requestedOpen) {
      setOpen(false)
      setMenuPresent(false)
      // Emptying a live list removes its focused option. Keep focus with the
      // still-enabled combobox; don't steal it from a real external target.
      if (referenceFace && options.length === 0 && !disabled && menuOwnedFocus.current) {
        triggerRef.current?.focus({ preventScroll: true })
      }
    }
    if (!open) {
      menuOwnedFocus.current = false
      setTouchOpened(false)
    }
  }, [open, requestedOpen, referenceFace, options.length, disabled])
  const [openAbove, setOpenAbove] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [floatingStyle, setFloatingStyle] = useState<CSSProperties>()
  const [renderInline, setRenderInline] = useState(false)
  const useTopLayer = !renderInline && typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function'
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  function closeMenu(restoreFocus = false) {
    setOpen(false)
    if (!referenceFace || document.documentElement.dataset.motion === 'reduce' ||
        (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      setMenuPresent(false)
    }
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true })
  }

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
        closeMenu()
        return
      }
      const gap = referenceFace ? 12 : 6
      const gutter = 8
      const spaceBelow = window.innerHeight - rect.bottom - gap - gutter
      const spaceAbove = rect.top - gap - gutter
      const above = spaceBelow < Math.min(280, menu.scrollHeight || 220) && spaceAbove > spaceBelow
      setOpenAbove(above)
      if (!useTopLayer) return
      const minWidth = Math.max(0, Math.min(window.innerWidth - 2 * gutter, referenceFace ? rect.width : Math.max(rect.width, 172)))
      const edge = Math.max(gutter, Math.min(window.innerWidth - minWidth - gutter,
        align === 'right' ? window.innerWidth - rect.right : rect.left))
      // Align the optical menu to a physical pixel, even when its
      // trigger sits on a fractional text baseline. Keep the outer gutter.
      const offset = above ? window.innerHeight - rect.top + gap : rect.bottom + gap
      const ratio = window.devicePixelRatio || 1
      const anchor = referenceFace ? Math.round(offset * ratio) / ratio : offset
      setFloatingStyle({
        [align]: edge,
        ...(above ? { bottom: anchor } : { top: anchor }),
        minWidth,
        ...(referenceFace ? { width: minWidth } : {}),
        maxWidth: window.innerWidth - edge - gutter,
        maxHeight: Math.min(280, Math.max(0, window.innerHeight - anchor - gutter)),
      })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open, align, useTopLayer, referenceFace])

  useLayoutEffect(() => {
    const priorOptions = previousOptions.current
    const optionsChanged = priorOptions !== options
    previousOptions.current = options
    const menu = menuRef.current
    const scrollOwner = referenceFace ? menu?.querySelector<HTMLElement>('.ds-reference-select-scroll') : menu
    if (!open || !scrollOwner) return

    let index = activeIndex
    if (referenceFace && optionsChanged) {
      const priorActive = priorOptions[activeIndex]
      const preserved = priorActive
        ? options.findIndex(option => option.value === priorActive.value && !option.disabled)
        : -1
      if (preserved >= 0) index = preserved
      else if (index < 0 || index >= options.length || options[index]?.disabled) {
        index = -1
        if (options.length) {
          const start = Math.min(Math.max(activeIndex, 0), options.length - 1)
          for (let offset = 0; offset < options.length; offset++) {
            const candidate = (start + offset) % options.length
            if (!options[candidate]?.disabled) { index = candidate; break }
          }
        }
      }
      if (index !== activeIndex) setActiveIndex(index)
      if (menuOwnedFocus.current) {
        const changedOption = index >= 0 ? menu?.querySelectorAll<HTMLElement>('[role="option"]')[index] : undefined
        const target = focusRows.current && changedOption ? changedOption : menu
        if (target && document.activeElement !== target) target.focus({ preventScroll: true })
      }
    }

    const option = menu?.querySelectorAll<HTMLElement>('[role="option"]')[index]
    if (!option) return
    // The top layer owns scrolling. DOM focus follows keyboard navigation
    // without moving the trigger or allowing the page to pan on touch.
    if (referenceFace && (menuOwnedFocus.current || document.activeElement === triggerRef.current)) {
      const target = focusRows.current && !option.matches(':disabled') ? option : menu
      if (document.activeElement !== target) target?.focus({ preventScroll: true })
    }
    const optionRect = option.getBoundingClientRect()
    const menuRect = scrollOwner.getBoundingClientRect()
    if (optionRect.top < menuRect.top) scrollOwner.scrollTop += optionRect.top - menuRect.top
    else if (optionRect.bottom > menuRect.bottom) scrollOwner.scrollTop += optionRect.bottom - menuRect.bottom
  }, [open, activeIndex, floatingStyle, referenceFace, options, touchOpened])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        closeMenu()
      }
    }
    const onGlobalKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        const top = getTopOverlay()
        if (top && menuRef.current && top !== menuRef.current) return
        e.preventDefault()
        e.stopPropagation()
        closeMenu(true)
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
    setMenuPresent(true)
  }

  const commitIndex = (idx: number) => {
    const opt = options[idx]
    if (!open || !opt || opt.disabled) return
    onChange(opt.value)
    closeMenu(true)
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

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (disabled) return
    if (touchOpened) {
      const printable = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey
      if (!printable && !['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', 'Escape', 'Tab'].includes(e.key)) return
      setTouchOpened(false)
    }
    focusRows.current = true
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
      closeMenu(true)
    } else if (e.key === 'Tab' && open) {
      // Let native Tab/Shift+Tab continue from the persistent trigger
      // rather than the option that is about to leave the top layer.
      if (referenceFace) triggerRef.current?.focus({ preventScroll:true })
      closeMenu()
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const ch = e.key.toLowerCase()
      const start = open && activeIndex >= 0 ? activeIndex + 1 : 0
      for (let offset = 0; offset < options.length; offset++) {
        const idx = (start + offset) % options.length
        const opt = options[idx]
        if (opt && !opt.disabled && opt.label.toLowerCase().startsWith(ch)) {
          e.preventDefault()
          if (!open) { setOpen(true); setMenuPresent(true) }
          setActiveIndex(idx)
          break
        }
      }
    }
  }

  return (
    <div
      ref={rootRef}
      className={`ds-dropdown ds-dropdown-${variant}${open ? ' is-open' : ''}${referenceFace ? ' ds-reference-select' : ''} ${className}`.trim()}
    >
      {reference && <label id={visibleLabelId} htmlFor={triggerId} className="ds-reference-select-label">{reference.label}</label>}
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-label={effectiveAriaLabel}
        aria-labelledby={accessibleLabelledBy}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-activedescendant={open && activeIndex >= 0 && options[activeIndex] && !options[activeIndex]?.disabled ? `${listboxId}-opt-${activeIndex}` : undefined}
        disabled={disabled}
        className="ds-dropdown-trigger"
        onClick={event => {
          if (open) closeMenu()
          else {
            // Use this activation, never a pending pointerdown that might
            // have ended in pointercancel or an unrelated keyboard click.
            const touch = referenceFace && fromTouch(event.nativeEvent)
            focusRows.current = !touch && event.detail === 0
            setTouchOpened(touch)
            openMenu()
          }
        }}
        onKeyDown={onKeyDown}
      >
        {reference?.triggerDecoration && <span aria-hidden="true" className="ds-reference-select-decoration">{reference.triggerDecoration}</span>}
        <span className="ds-dropdown-value">{selectedOption?.label ?? placeholder}</span>
        {reference ? <svg className="ds-dropdown-caret" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg> : <Icon name="down" size={14} className="ds-dropdown-caret" aria-hidden="true" />}
      </button>

      {menuPresent && (
        <div
          ref={menuRef}
          id={listboxId}
          role="listbox"
          data-touch-open={(referenceFace && touchOpened) || undefined}
          aria-hidden={referenceFace && !open ? true : undefined}
          inert={referenceFace && !open ? true : undefined}
          data-ending-style={referenceFace && !open ? '' : undefined}
          aria-activedescendant={open && referenceFace && activeIndex >= 0 && options[activeIndex] && !options[activeIndex]?.disabled ? `${listboxId}-opt-${activeIndex}` : undefined}
          tabIndex={referenceFace ? -1 : undefined}
          onKeyDown={referenceFace ? onKeyDown : undefined}
          onFocusCapture={referenceFace ? () => { menuOwnedFocus.current = true } : undefined}
          onBlurCapture={referenceFace ? event => {
            const next = event.relatedTarget
            if (next instanceof Node && event.currentTarget.contains(next)) return
            // Explicit blur from a connected row ends this focus occurrence,
            // including null/BODY destinations. A detached row may still
            // need the options reconciliation that owns its removal.
            if ((event.target instanceof Node && event.target.isConnected) || (next instanceof Node && next !== document.body)) menuOwnedFocus.current = false
          } : undefined}
          onPointerDownCapture={referenceFace ? event => {
            // Tapping a disabled row must not drop focus onto the document.
            if (!(event.target instanceof Element) || !event.target.closest('[role="option"]:disabled')) return
            event.preventDefault()
            const current = menuRef.current?.querySelector<HTMLElement>('[role="option"].is-active:not(:disabled)')
            ;(current ?? menuRef.current)?.focus({ preventScroll: true })
          } : undefined}
          aria-label={effectiveAriaLabel}
          aria-labelledby={accessibleLabelledBy}
          popover={useTopLayer ? 'manual' : undefined}
          className={`ds-dropdown-menu material-surface${referenceFace ? ' ds-reference-select-menu' : ''} is-align-${align}${openAbove ? ' is-open-above' : ''}${useTopLayer ? ' is-top-layer' : ''}`}
          style={useTopLayer ? floatingStyle : undefined}
          data-material-surface="menu"
          onTransitionEnd={referenceFace ? event => {
            if (event.target === event.currentTarget && event.propertyName === 'opacity' && !open) setMenuPresent(false)
          } : undefined}
        >
          {reference?.menuDecoration && <span aria-hidden="true" className="ds-reference-select-decoration">{reference.menuDecoration}</span>}
          {(() => {
            const rows = options.map((opt, idx) => {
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
                tabIndex={referenceFace ? -1 : undefined}
                onMouseDown={referenceFace ? event => event.preventDefault() : undefined}
                className={`ds-dropdown-option${isSelected ? ' is-selected' : ''}${isActive ? ' is-active' : ''}`}
                onPointerMove={referenceFace && touchOpened ? event => {
                  if (opt.disabled || event.buttons !== 0 || fromTouch(event.nativeEvent) || (event.pointerType !== 'mouse' && event.pointerType !== 'pen')) return
                  focusRows.current = false
                  setTouchOpened(false)
                  setActiveIndex(idx)
                } : undefined}
                onMouseEnter={event => {
                  if (opt.disabled) return
                  if (referenceFace && touchOpened) {
                    if (typeof PointerEvent !== 'undefined' || fromTouch(event.nativeEvent) ||
                        typeof matchMedia !== 'function' || !matchMedia('(hover: hover)').matches) return
                    setTouchOpened(false)
                  }
                  focusRows.current = false
                  setActiveIndex(idx)
                }}
                onClick={() => commitIndex(idx)}
              >
                <span className="ds-dropdown-option-label">{opt.label}</span>
                {isSelected && (!reference || reference.showSelectionIndicator) && <Icon name="check" size={14} className="ds-dropdown-check" aria-hidden="true" />}
              </button>
            )
            })
            return referenceFace ? <div className="ds-reference-select-scroll" role="presentation">{rows}</div> : rows
          })()}
        </div>
      )}
    </div>
  )
}
