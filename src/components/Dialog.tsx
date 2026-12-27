import { useEffect, useId, useRef, type ReactNode, type CSSProperties, type RefObject } from 'react'
import { useBackdropDismiss } from '../lib/useBackdropDismiss'
import { Icon } from './Icon'

/** Native <dialog> gives focus trapping, Escape-to-close and inert background for free. */
export function Dialog({ open, onClose, title, children, notice, footer, variant = 'dialog', wide = false, describedBy, inputScope, closeDisabled = false, className, style, dialogRef }: {
  open: boolean
  onClose: () => void
  title: ReactNode
  children: ReactNode
  notice?: ReactNode
  footer?: ReactNode
  variant?: 'dialog' | 'sheet'
  wide?: boolean
  describedBy?: string
  inputScope?: 'live-guide-programme' | 'live-guide-channel-context'
  closeDisabled?: boolean
  className?: string
  style?: CSSProperties
  dialogRef?: RefObject<HTMLDialogElement | null>
}) {
  const internalRef = useRef<HTMLDialogElement>(null)
  const ref = dialogRef ?? internalRef
  const { handlers: backdrop, reset: resetBackdrop } = useBackdropDismiss<HTMLDialogElement>({ onDismiss: onClose, enabled: open && !closeDisabled, nativeDialog: true })
  const titleId = useId()

  useEffect(() => {
    resetBackdrop()
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      d.showModal()
      // React may try to focus an input while the native dialog is still inert.
      d.querySelector<HTMLElement>('[data-dialog-initial-focus]:not(:disabled)')?.focus({ preventScroll: true })
    }
    if (!open && d.open) d.close()
  }, [open, ref])

  return (
    <dialog
      ref={ref}
      className={`${variant} material-surface${wide ? ' dialog-wide' : ''}${className ? ` ${className}` : ''}`}
      style={style}
      data-material-surface={variant === 'sheet' ? 'drawer' : 'dialog'}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      data-input-scope={inputScope}
      onClose={(event) => {
        // Native close is queued. If a new open already owns this element,
        // the old event must not dismiss it or restore stale focus.
        if (open && !event.currentTarget.open) onClose()
      }}
      onCancel={(event) => {
        resetBackdrop()
        if (closeDisabled) event.preventDefault()
      }}
      {...backdrop}
    >
      {open && (
        <>
          <div className="dialog-head">
            <h2 id={titleId}>{title}</h2>
            <button type="button" className="icon-btn" onClick={onClose} disabled={closeDisabled} aria-label="Close">
              <Icon name="close" />
            </button>
          </div>
          {notice}
          <div className="dialog-body">{children}</div>
          {footer && <div className="dialog-foot">{footer}</div>}
        </>
      )}
    </dialog>
  )
}
