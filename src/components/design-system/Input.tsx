import { forwardRef, useCallback, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { Icon, type IconName } from '../Icon'
import './design-system.css'

export type InputSize = 'small' | 'medium' | 'large'

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label?: string
  error?: string
  helperText?: string
  size?: InputSize
  startIcon?: IconName
  endIcon?: IconName
  clearable?: boolean
  /** Caller-localized accessible name for the icon-only Clear action. */
  clearLabel?: string
  onClear?: () => void
  startAdornment?: ReactNode
  endAdornment?: ReactNode
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    label,
    error,
    helperText,
    size = 'medium',
    startIcon,
    endIcon,
    clearable = false,
    clearLabel,
    onClear,
    startAdornment,
    endAdornment,
    className = '',
    id: externalId,
    'aria-describedby': describedBy,
    disabled = false,
    readOnly = false,
    type = 'text',
    value,
    onInput,
    onChange,
    ...rest
  },
  ref,
) {
  const generatedId = useId()
  const inputId = externalId || `input-${generatedId}`
  const errorId = `${inputId}-error`
  const helperId = `${inputId}-helper`
  const messageId = error ? errorId : helperText ? helperId : undefined
  const [showPassword, setShowPassword] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const clearAuthority = useRef<object | null>(null)
  const [nativeHasValue, setNativeHasValue] = useState(false)
  const controlled = value !== undefined && value !== null

  // Preserve React 19's callback-ref cleanup contract while sharing the
  // actual native element with the clear control.
  const attachInput = useCallback((node: HTMLInputElement | null) => {
    inputRef.current = node
    if (!node) {
      if (typeof ref === 'function') ref(null)
      else if (ref) ref.current = null
      return
    }
    // ForwardedRef still declares void, unlike React 19's RefCallback.
    // Inspect the actual returned value before invoking a cleanup.
    const cleanup: unknown = typeof ref === 'function' ? ref(node) : undefined
    if (ref && typeof ref !== 'function') ref.current = node
    return () => {
      if (inputRef.current === node) inputRef.current = null
      if (typeof cleanup === 'function') cleanup()
      else if (typeof ref === 'function') ref(null)
      else if (ref && ref.current === node) ref.current = null
    }
  }, [ref])

  const syncNativeValue = (node: HTMLInputElement) => {
    if (!controlled && inputRef.current === node) setNativeHasValue(node.value.length > 0)
  }

  // defaultValue remains native and can be changed by the caller without
  // coercing the current uncontrolled value back to the new default.
  useLayoutEffect(() => {
    if (!controlled && inputRef.current) setNativeHasValue(inputRef.current.value.length > 0)
  })

  useLayoutEffect(() => {
    const node = inputRef.current
    if (!node || controlled || !clearable) return
    const ownerDocument = node.ownerDocument
    let timer: ReturnType<typeof setTimeout> | undefined
    const afterReset = (event: Event) => {
      // Resolve the live form owner, including an external form attribute,
      // never an unrelated ancestor. The reset event precedes default reset.
      if (!node.form || event.target !== node.form) return
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        if (inputRef.current === node) setNativeHasValue(node.value.length > 0)
      }, 0)
    }
    ownerDocument.addEventListener('reset', afterReset, true)
    return () => {
      ownerDocument.removeEventListener('reset', afterReset, true)
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [controlled, clearable, attachInput])

  const isPassword = type === 'password'
  const effectiveType = isPassword ? (showPassword ? 'text' : 'password') : type
  const hasValue = controlled ? String(value).length > 0 : nativeHasValue
  const supportsClear = ['text', 'search', 'email', 'tel', 'url', 'password', 'number'].includes(type)
  const hasClearControl = clearable && supportsClear && (!controlled || Boolean(onClear))
  const canClear = hasClearControl && hasValue && !disabled && !readOnly
  useLayoutEffect(() => {
    const authority = {}
    clearAuthority.current = authority
    return () => { if (clearAuthority.current === authority) clearAuthority.current = null }
  }, [canClear, controlled, onClear, value, effectiveType, rest.form, rest.name, rest.defaultValue, attachInput])

  return (
    <div className={`ds-field-wrapper ds-field-${size} ${hasClearControl ? 'has-clear-control' : ''} ${error ? 'has-error' : ''} ${disabled ? 'is-disabled' : ''} ${className}`}>
      {label && (
        <label htmlFor={inputId} className="ds-field-label">
          {label}
        </label>
      )}
      <div className="ds-input-container">
        {startIcon && <Icon name={startIcon} size={size === 'small' ? 14 : size === 'large' ? 18 : 16} className="ds-input-icon ds-input-start-icon" />}
        {startAdornment && <span className="ds-input-adornment ds-input-adornment-start">{startAdornment}</span>}
        <input
          ref={attachInput}
          id={inputId}
          type={effectiveType}
          disabled={disabled}
          readOnly={readOnly}
          value={value}
          onInput={(event) => {
            const node = event.currentTarget
            onInput?.(event)
            syncNativeValue(node)
          }}
          onChange={controlled && !onChange ? undefined : (event) => {
            const node = event.currentTarget
            onChange?.(event)
            syncNativeValue(node)
          }}
          aria-invalid={Boolean(error)}
          aria-describedby={[messageId, describedBy].filter(Boolean).join(' ') || undefined}
          className="ds-input"
          {...rest}
        />
        {hasClearControl && !canClear && <span className="ds-input-clear-target" aria-hidden="true" />}
        {canClear && (
          <button
            type="button"
            className="ds-input-btn ds-input-clear-target"
            aria-label={clearLabel?.trim() || 'Clear input'}
            onClick={(e) => {
              e.preventDefault()
              const node = inputRef.current
              if (!node || node.matches(':disabled') || node.readOnly || !node.value) return
              const authority = clearAuthority.current
              const admitted = { value: node.value, form: node.form, name: node.name, type: node.type }
              const current = (expectedValue: string) => Boolean(authority && clearAuthority.current === authority &&
                inputRef.current === node && node.isConnected && !node.matches(':disabled') && !node.readOnly &&
                node.form === admitted.form && node.name === admitted.name && node.type === admitted.type &&
                node.value === expectedValue)
              if (!current(admitted.value)) return
              node.focus()
              // Focus may synchronously commit a different field owner or
              // change the very same uncontrolled DOM value. Never clear
              // that successor using this earlier clear action.
              if (!current(admitted.value)) return
              // A controlled value belongs to its caller; the callback alone
              // may commit it. Uncontrolled fields own their native value.
              // Clearing is a distinct action, not an invented input event.
              if (!controlled) {
                node.value = ''
                if (!current('')) return
                syncNativeValue(node)
              }
              if (current(controlled ? admitted.value : '')) onClear?.()
            }}
          >
            <Icon name="close" size={14} />
          </button>
        )}
        {isPassword && !disabled && (
          <button
            type="button"
            className="ds-input-btn"
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            onClick={() => setShowPassword(!showPassword)}
          >
            <Icon name={showPassword ? 'close' : 'info'} size={14} />
          </button>
        )}
        {endIcon && !clearable && !isPassword && (
          <Icon name={endIcon} size={size === 'small' ? 14 : size === 'large' ? 18 : 16} className="ds-input-icon ds-input-end-icon" />
        )}
        {endAdornment && <span className="ds-input-adornment ds-input-adornment-end">{endAdornment}</span>}
      </div>
      {error && (
        <p id={errorId} className="ds-field-message ds-field-error" role="alert">
          {error}
        </p>
      )}
      {!error && helperText && (
        <p id={helperId} className="ds-field-message ds-field-helper">
          {helperText}
        </p>
      )}
    </div>
  )
})
