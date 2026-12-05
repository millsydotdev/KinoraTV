import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import type { ReactElement, ReactNode } from 'react'
import './design-system.css'

export type TooltipPosition = 'top' | 'bottom' | 'left' | 'right'

export interface TooltipProps {
  content: ReactNode
  position?: TooltipPosition
  children: ReactElement
  className?: string
  disabled?: boolean
}

export function Tooltip({ content, position = 'top', children, className = '', disabled = false }: TooltipProps) {
  if (disabled || !content) return children
  return (
    <TooltipPrimitive.Provider delayDuration={350} skipDelayDuration={180}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            className={`ds-tooltip ds-tooltip-floating material-surface ${className}`}
            data-material-surface="popover"
            side={position}
            sideOffset={8}
            collisionPadding={8}
          >
            {content}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  )
}
