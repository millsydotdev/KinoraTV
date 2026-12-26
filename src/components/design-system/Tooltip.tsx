import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { useEffect, useRef, useState, type FocusEvent, type ReactElement, type ReactNode } from 'react'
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
  const pending=useRef<{target:HTMLElement;frame:number}|null>(null)
  const cancelFocus=()=>{if(pending.current)cancelAnimationFrame(pending.current.frame);pending.current=null}
  useEffect(() => {
    if (suppress||disabled){cancelFocus();setOpen(false)}
    return cancelFocus
  }, [suppress,disabled])
  const admitFocus=(event:FocusEvent<HTMLElement>)=>{
    const target=event.currentTarget
    if(!target.matches(':focus-visible'))return
    cancelFocus();setOpen(false)
    const request={target,frame:0};pending.current=request
    let prior:DOMRect|null=null,stable=0,frames=0
    const inspect=()=>{
      if(pending.current!==request)return
      if(!target.isConnected||document.activeElement!==target||!target.matches(':focus-visible')){cancelFocus();return}
      const rect=target.getBoundingClientRect(),vp=window.visualViewport
      const left=vp?.offsetLeft??0,top=vp?.offsetTop??0,right=left+(vp?.width??window.innerWidth),bottom=top+(vp?.height??window.innerHeight)
      const visible=rect.width>0&&rect.height>0&&rect.right>left&&rect.left<right&&rect.bottom>top&&rect.top<bottom
      if(visible&&prior&&['left','top','width','height'].every(key=>Math.abs(rect[key as 'left'|'top'|'width'|'height']-prior![key as 'left'|'top'|'width'|'height'])<.5))stable++
      else stable=0
      prior=rect
      // Native focus can scroll the page after the focus event. Radix closes
      // on that real scroll. Admit the tooltip only after the actual focused
      // trigger position is stable, not on a synthetic focus or timer.
      if(stable>=2){pending.current=null;setOpen(true);return}
      if(++frames>=30){cancelFocus();return}
      request.frame=requestAnimationFrame(inspect)
    }
    request.frame=requestAnimationFrame(inspect)
  }
  if (disabled || (!content && !title)) return children
  const isRich = Boolean(title || shortcut)
  return (
    <TooltipPrimitive.Provider delayDuration={320} skipDelayDuration={150}>
      <TooltipPrimitive.Root open={open && !suppress} onOpenChange={(next) => {if(next&&pending.current)return;setOpen(next && !suppress)}}>
        <TooltipPrimitive.Trigger asChild onFocus={admitFocus} onBlur={cancelFocus} onPointerDown={cancelFocus} onKeyDown={event=>{if(event.key==='Escape')cancelFocus()}}>{children}</TooltipPrimitive.Trigger>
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
