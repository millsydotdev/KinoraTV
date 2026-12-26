import { useEffect, useId, useRef, type ReactNode, type CSSProperties, type RefObject } from 'react'
import { Icon } from './Icon'

function isBackdropPoint(dialog: HTMLDialogElement, target: EventTarget, x: number, y: number): boolean {
  if (target !== dialog) return false
  const rect = dialog.getBoundingClientRect()
  return x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom
}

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
  const backdropPress = useRef<{ pointerId: number; released: boolean } | null>(null)
  const titleId = useId()

  const startBackdropPress = (pointerId: number, eligible: boolean) => {
    backdropPress.current = eligible ? { pointerId, released: false } : null
  }
  const finishBackdropPress = (pointerId: number, outside: boolean) => {
    const press = backdropPress.current
    backdropPress.current = press?.pointerId === pointerId && outside ? { pointerId, released: true } : null
  }

  useEffect(() => {
    backdropPress.current = null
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
        backdropPress.current = null
        if (closeDisabled) event.preventDefault()
      }}
      onPointerDown={(e) => {
        startBackdropPress(e.pointerId, !closeDisabled && e.isPrimary && e.button === 0 &&
          isBackdropPoint(e.currentTarget, e.target, e.clientX, e.clientY))
      }}
      onPointerUp={(e) => {
        finishBackdropPress(e.pointerId, e.isPrimary && isBackdropPoint(e.currentTarget, e.target, e.clientX, e.clientY))
      }}
      onPointerCancel={() => { backdropPress.current = null }}
      onMouseDown={(e) => {
        if (typeof window.PointerEvent !== 'function') {
          startBackdropPress(0, !closeDisabled && e.button === 0 && isBackdropPoint(e.currentTarget, e.target, e.clientX, e.clientY))
        }
      }}
      onMouseUp={(e) => {
        if (typeof window.PointerEvent !== 'function') {
          finishBackdropPress(0, isBackdropPoint(e.currentTarget, e.target, e.clientX, e.clientY))
        }
      }}
      onClick={(e) => {
        // Browsers may retarget a drag between two inner controls to their
        // common ancestor, the dialog. Only an outside-origin and outside-end
        // pointer gesture is a backdrop dismissal, never that retargeted click.
        const released = backdropPress.current?.released
        backdropPress.current = null
        if (!closeDisabled && released && e.detail > 0 &&
            isBackdropPoint(e.currentTarget, e.target, e.clientX, e.clientY)) onClose()
      }}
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
