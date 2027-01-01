import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import './design-system.css'

export type TooltipPosition = 'top' | 'bottom' | 'left' | 'right'

export interface TooltipProps {
  content: ReactNode
  title?: string
  shortcut?: string
  position?: TooltipPosition
  children: ReactElement
  className?: string
  disabled?: boolean
  /** Suppress a hint without replacing or remounting its focusable trigger. */
  suppress?: boolean
}

export function Tooltip({
  content,
  title,
  shortcut,
  position = 'top',
  children,
  className = '',
  disabled = false,
  suppress = false,
}: TooltipProps) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open || suppress || disabled) return
    const dismissFocusedHint = (event: Event) => {
      const { action, source } = (event as CustomEvent<{ action?: string; source?: string }>).detail ?? {}
      if (event.defaultPrevented || action !== 'back' || (source !== 'remote' && source !== 'gamepad') ||
          !triggerRef.current?.contains(document.activeElement)) return
      event.preventDefault()
      setOpen(false)
    }
    window.addEventListener('kinora:input-action', dismissFocusedHint)
    return () => window.removeEventListener('kinora:input-action', dismissFocusedHint)
  }, [open, suppress, disabled])

  useEffect(() => {
    if (suppress) setOpen(false)
  }, [suppress])
  if (disabled || (!content && !title)) return children
  const isRich = Boolean(title || shortcut)
  return (
    <TooltipPrimitive.Provider delayDuration={320} skipDelayDuration={150}>
      <TooltipPrimitive.Root open={open && !suppress} onOpenChange={(next) => setOpen(next && !suppress)}>
        <TooltipPrimitive.Trigger ref={triggerRef} asChild>{children}</TooltipPrimitive.Trigger>
        {open && !suppress && (
          <TooltipPrimitive.Portal>
            <TooltipPrimitive.Content
              className={`ds-tooltip ds-tooltip-floating ${isRich ? 'ds-tooltip-rich' : ''} material-surface ${className}`.trim()}
              data-material-surface="popover"
              side={position}
              sideOffset={8}
              collisionPadding={10}
            >
              {isRich ? (
                <div className="ds-tooltip-rich-inner">
                  {title && (
                    <div className="ds-tooltip-rich-head">
                      <strong>{title}</strong>
                      {shortcut && <kbd className="ds-tooltip-kbd">{shortcut}</kbd>}
                    </div>
                  )}
                  {content && <div className="ds-tooltip-rich-body">{content}</div>}
                  {!title && shortcut && <kbd className="ds-tooltip-kbd">{shortcut}</kbd>}
                </div>
              ) : (
                content
              )}
            </TooltipPrimitive.Content>
          </TooltipPrimitive.Portal>
        )}
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  )
}
