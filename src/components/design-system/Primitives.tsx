import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { getTopOverlay } from '../../lib/overlayFocus'
import { Icon, type IconName } from '../Icon'
import './design-system.css'

export interface RadioOption {
  value: string
  label: ReactNode
  description?: ReactNode
  disabled?: boolean
}

export function RadioGroup({
  name,
  value,
  options,
  onChange,
  ariaLabel,
  orientation = 'vertical',
  className = '',
}: {
  name?: string
  value: string
  options: RadioOption[]
  onChange: (value: string) => void
  ariaLabel?: string
  orientation?: 'vertical' | 'horizontal'
  className?: string
}) {
  const autoName = useId()
  const groupName = name || `ds-radio-${autoName}`

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`ds-radio-group ds-radio-${orientation} ${className}`.trim()}
    >
      {options.map((opt) => {
        const checked = opt.value === value
        return (
          <label
            key={opt.value}
            className={`ds-radio-option${checked ? ' is-checked' : ''}${opt.disabled ? ' is-disabled' : ''}`}
          >
            <input
              type="radio"
              name={groupName}
              value={opt.value}
              checked={checked}
              disabled={opt.disabled}
              onChange={() => !opt.disabled && onChange(opt.value)}
              className="ds-radio-input"
            />
            <span className="ds-radio-circle" aria-hidden="true">
              <span className="ds-radio-dot" />
            </span>
            <span className="ds-radio-text">
              <span className="ds-radio-label">{opt.label}</span>
              {opt.description && <span className="ds-radio-desc">{opt.description}</span>}
            </span>
          </label>
        )
      })}
    </div>
  )
}

export function SwitchControl({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  className = '',
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label?: ReactNode
  description?: ReactNode
  disabled?: boolean
  className?: string
}) {
  const id = useId()
  return (
    <div className={`ds-switch-row ${disabled ? 'is-disabled' : ''} ${className}`.trim()}>
      {(label || description) && (
        <div className="ds-switch-text">
          {label && <label htmlFor={id} className="ds-switch-label">{label}</label>}
          {description && <span className="ds-switch-desc">{description}</span>}
        </div>
      )}
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        className="switch ds-switch-btn"
        onClick={() => !disabled && onChange(!checked)}
      />
    </div>
  )
}

export function SliderControl({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  onChange,
  disabled = false,
  className = '',
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  onChange: (value: number) => void
  disabled?: boolean
  className?: string
}) {
  const id = useId()
  return (
    <div className={`ds-slider-field ${disabled ? 'is-disabled' : ''} ${className}`.trim()}>
      <div className="ds-slider-head">
        <label htmlFor={id} className="ds-slider-label">{label}</label>
        <output htmlFor={id} className="ds-slider-value tnum">{value}{unit}</output>
      </div>
      <input
        id={id}
        type="range"
        className="range ds-slider-input"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  )
}

export function SectionHeading({
  icon,
  title,
  subtitle,
  action,
  className = '',
}: {
  icon?: IconName
  title: ReactNode
  subtitle?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={`ds-section-head ${className}`.trim()}>
      <div className="ds-section-head-main">
        <h2 className="ds-section-title">
          {icon && <Icon name={icon} size={18} className="ds-section-icon" />}
          <span>{title}</span>
        </h2>
        {subtitle && <p className="ds-section-sub">{subtitle}</p>}
      </div>
      {action && <div className="ds-section-action">{action}</div>}
    </div>
  )
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  side = 'right',
  children,
  footer,
  className = '',
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  subtitle?: ReactNode
  side?: 'right' | 'bottom'
  children: ReactNode
  footer?: ReactNode
  className?: string
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef=useRef(onClose)
  useLayoutEffect(()=>{onCloseRef.current=onClose},[onClose])

  useEffect(() => {
    if (!open) return
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const panel=panelRef.current
    panel?.querySelector<HTMLElement>('button:not([disabled]), [href], input:not([disabled])')?.focus()

    const onKeyDown = (e: KeyboardEvent) => {
      if (getTopOverlay() !== panelRef.current) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
      } else if (e.key === 'Tab' && panelRef.current) {
        const focusable = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        )
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (!first || !last) return
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      const active=document.activeElement
      if (returnFocusRef.current?.isConnected&&(active===document.body||panel?.contains(active))) returnFocusRef.current.focus({ preventScroll: true })
    }
  }, [open])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div className={`ds-drawer-backdrop is-${side}`} onClick={onClose} role="presentation">
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : 'Panel'}
        className={`${side === 'bottom' ? 'ds-bottom-sheet' : 'ds-drawer-panel'} material-surface ${className}`.trim()}
        data-material-surface={side === 'bottom' ? 'bottomSheet' : 'drawer'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ds-drawer-head">
          <div className="ds-drawer-titles">
            <h3>{title}</h3>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" aria-label="Close panel" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="ds-drawer-body">{children}</div>
        {footer && <div className="ds-drawer-foot">{footer}</div>}
      </aside>
    </div>,
    document.body,
  )
}

export function BulkActionBar({
  selectedCount,
  onClear,
  actions,
  className = '',
}: {
  selectedCount: number
  onClear: () => void
  actions: ReactNode
  className?: string
}) {
  if (selectedCount <= 0) return null
  return (
    <div className={`ds-bulk-bar material-surface ${className}`.trim()} data-material-surface="floating" role="region" aria-label="Bulk selection actions">
      <div className="ds-bulk-count tnum">
        <strong>{selectedCount}</strong>
        <span>selected</span>
      </div>
      <div className="ds-bulk-actions">{actions}</div>
      <button type="button" className="ds-btn ds-btn-ghost ds-btn-small" onClick={onClear}>
        Clear
      </button>
    </div>
  )
}

export function Pagination({
  page,
  totalPages,
  onChange,
  className = '',
}: {
  page: number
  totalPages: number
  onChange: (page: number) => void
  className?: string
}) {
  if (totalPages <= 1) return null
  return (
    <nav className={`ds-pagination ${className}`.trim()} aria-label="Pagination">
      <button
        type="button"
        className="ds-btn ds-btn-secondary ds-btn-small"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        <Icon name="left" size={14} />
        <span>Previous</span>
      </button>
      <span className="ds-pagination-info tnum">
        Page {page} of {totalPages}
      </span>
      <button
        type="button"
        className="ds-btn ds-btn-secondary ds-btn-small"
        disabled={page >= totalPages}
        onClick={() => onChange(page + 1)}
      >
        <span>Next</span>
        <Icon name="right" size={14} />
      </button>
    </nav>
  )
}
