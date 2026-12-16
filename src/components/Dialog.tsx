import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Icon } from './Icon'

/** Native <dialog> gives focus trapping, Escape-to-close and inert background for free. */
export function Dialog({ open, onClose, title, children, footer, variant = 'dialog', wide = false, describedBy, inputScope }: {
  open: boolean
  onClose: () => void
  title: ReactNode
  children: ReactNode
  footer?: ReactNode
  variant?: 'dialog' | 'sheet'
  wide?: boolean
  describedBy?: string
  inputScope?: 'live-guide-programme' | 'live-guide-channel-context'
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      d.showModal()
      // React may try to focus an input while the native dialog is still inert.
      d.querySelector<HTMLElement>('[data-dialog-initial-focus]:not(:disabled)')?.focus({ preventScroll: true })
    }
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className={`${variant} material-surface${wide ? ' dialog-wide' : ''}`}
      data-material-surface={variant === 'sheet' ? 'drawer' : 'dialog'}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      data-input-scope={inputScope}
      onClose={(event) => {
        // Native close is queued. If a new open already owns this element,
        // the old event must not dismiss it or restore stale focus.
        if (open && !event.currentTarget.open) onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      {open && (
        <>
          <div className="dialog-head">
            <h2 id={titleId}>{title}</h2>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <Icon name="close" />
            </button>
          </div>
          <div className="dialog-body">{children}</div>
          {footer && <div className="dialog-foot">{footer}</div>}
        </>
      )}
    </dialog>
  )
}
