import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import type { ReactElement, ReactNode } from 'react'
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
}

export function Tooltip({
  content,
  title,
  shortcut,
  position = 'top',
  children,
  className = '',
  disabled = false,
}: TooltipProps) {
  if (disabled || (!content && !title)) return children
  const isRich = Boolean(title || shortcut)
  return (
    <TooltipPrimitive.Provider delayDuration={320} skipDelayDuration={150}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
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
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  )
}
