import { useCallback, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { PrismButton } from './PrismControls'
import { Icon } from '../Icon'
import './PrismPopover.css'

type Rect = { left: number; top: number; width: number; height: number }
type Side = 'top' | 'bottom'
type Align = 'start' | 'center' | 'end'
type Over = 'center' | 'edge'
interface Placement { left: number; top: number; maxWidth: number; maxHeight: number; side: 'center' | Side; originX: number; originY: number }
const clamp = (value: number, lower: number, upper: number) => Math.round(Math.max(lower, Math.min(upper, value)))

/** Compute only from the actual anchor, viewport and panel, with logical RTL alignment. */
export function placePrismPopover(anchor: Rect, size: { width: number; height: number }, viewport: Rect,
  over: Over = 'center', preferredSide: Side = 'bottom', align: Align = 'center', rtl = false): Placement {
  const inset = Math.min(12, Math.max(0, Math.min(viewport.width, viewport.height) / 4))
  const minX = viewport.left + inset, minY = viewport.top + inset
  const maxX = viewport.left + viewport.width - inset, maxY = viewport.top + viewport.height - inset
  const maxWidth = Math.max(0, Math.floor(maxX - minX))
  const width = Math.min(size.width, maxWidth)
  const viewportRoom = Math.max(0, maxY - minY)
  const roomAbove = Math.min(viewportRoom, Math.max(0, anchor.top - 8 - minY))
  const roomBelow = Math.min(viewportRoom, Math.max(0, maxY - anchor.top - anchor.height - 8))
  const room = preferredSide === 'top' ? roomAbove : roomBelow
  const otherRoom = preferredSide === 'top' ? roomBelow : roomAbove
  const side: Placement['side'] = over === 'center' || Math.max(room, otherRoom) < Math.min(44, size.height) ? 'center' : room >= size.height || room >= otherRoom ? preferredSide : preferredSide === 'top' ? 'bottom' : 'top'
  const maxHeight = Math.max(0, Math.floor(side === 'center' ? maxY - minY : side === 'top' ? roomAbove : roomBelow))
  const height = Math.min(size.height, maxHeight)
  const logicalStart = rtl ? anchor.left + anchor.width - width : anchor.left
  const logicalEnd = rtl ? anchor.left : anchor.left + anchor.width - width
  const centerX = anchor.left + anchor.width / 2, centerY = anchor.top + anchor.height / 2
  const left = clamp(align === 'start' ? logicalStart : align === 'end' ? logicalEnd : centerX - width / 2, minX, Math.max(minX, maxX - width))
  const top = clamp(side === 'center' ? centerY - height / 2 : side === 'top' ? anchor.top - height - 8 : anchor.top + anchor.height + 8, minY, Math.max(minY, maxY - height))
  return { left, top, maxWidth, maxHeight, side, originX: clamp(centerX - left, 0, width), originY: clamp(centerY - top, 0, height) }
}

export interface PrismPopoverAction { id: string; label: string; onSelect?: () => void; disabled?: boolean; variant?: 'quiet' | 'solid' }
interface PrismPopoverProps {
  triggerLabel: string; title: string; description?: string
  actions?: readonly PrismPopoverAction[]
  children?: ReactNode
  over?: Over; side?: Side; align?: Align
  open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void; disabled?: boolean
}
const focusable = 'button:not(:disabled),a[href],input:not(:disabled):not([type=hidden]),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])'
const visibleViewport = ():Rect => {
  const viewport = window.visualViewport
  return viewport ? {left:viewport.offsetLeft,top:viewport.offsetTop,width:viewport.width,height:viewport.height}
    : {left:0,top:0,width:window.innerWidth,height:window.innerHeight}
}

/** Nonmodal, local-only popover. Native manual top-layer where available; no dependency or global keyboard traps. */
export function PrismPopover({ triggerLabel, title, description, actions = [], children, over = 'center', side = 'bottom', align = 'center',
  open, defaultOpen = false, onOpenChange, disabled = false }: PrismPopoverProps) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null)
  const [uncontrolled, setUncontrolled] = useState(defaultOpen)
  const expanded = (open ?? uncontrolled) && !disabled
  const [retained, setRetained] = useState(expanded)
  const mounted = expanded || retained
  const [placement, setPlacement] = useState<Placement | null>(null)
  const restore = useRef(false), focused = useRef(false)
  const request = useCallback((next: boolean, returnFocus = false) => {
    if (next === expanded || next && disabled) return
    if (!next) restore.current = returnFocus
    if (open === undefined) setUncontrolled(next)
    onOpenChange?.(next)
  }, [expanded, disabled, open, onOpenChange])

  // Keep the visual shell for a short close animation, immediately retire all
  // interaction/accessibility during that animation. Focus returns on the actual close.
  useLayoutEffect(() => {
    if (expanded) { setRetained(true); return }
    focused.current = false
    if (restore.current) {
      restore.current = false
      if (trigger.current && !trigger.current.disabled && (document.activeElement === document.body || !document.activeElement || panel.current?.contains(document.activeElement))) trigger.current.focus({preventScroll:true})
    }
    if (!retained) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce') { setRetained(false); return }
    const timer = window.setTimeout(() => setRetained(false), 350)
    return () => window.clearTimeout(timer)
  }, [expanded, retained])

  // Top-layer placement is independent of page transforms/scroll clipping. On a
  // browser without this API, the same actual panel remains an anchored fixed div.
  useLayoutEffect(() => {
    if (!mounted || !panel.current || !trigger.current || !content.current) { setPlacement(null); return }
    const node = panel.current, anchor = trigger.current, inner = content.current
    let frame = 0
    try { if (typeof node.showPopover === 'function') node.showPopover() } catch { node.removeAttribute('popover') }
    const update = () => {
      frame = 0
      if (!node.isConnected || !anchor.isConnected) return
      const viewport = visibleViewport()
      // Set width limit before measuring content; inner scrollHeight remains its
      // real un-clipped height even when the panel has a maximum height.
      node.style.maxWidth = `${Math.max(0, viewport.width - 24)}px`
      const border = node.offsetHeight - node.clientHeight
      const next = placePrismPopover(anchor.getBoundingClientRect(), { width: node.offsetWidth, height: inner.scrollHeight + border }, viewport, over, side, align, getComputedStyle(anchor).direction === 'rtl')
      setPlacement(previous => previous && Object.keys(next).every(key => previous[key as keyof Placement] === next[key as keyof Placement]) ? previous : next)
    }
    const queue = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(queue) : null
    observer?.observe(anchor); observer?.observe(inner)
    window.addEventListener('resize', queue); document.addEventListener('scroll', queue, true)
    window.visualViewport?.addEventListener('resize', queue); window.visualViewport?.addEventListener('scroll', queue)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      observer?.disconnect(); window.removeEventListener('resize',queue); document.removeEventListener('scroll',queue,true)
      window.visualViewport?.removeEventListener('resize',queue); window.visualViewport?.removeEventListener('scroll',queue)
      try { if (typeof node.hidePopover === 'function') node.hidePopover() } catch { /* Already closed or unmounted. */ }
    }
  }, [mounted, over, side, align])

  useLayoutEffect(() => {
    if (!expanded || !placement || focused.current || !panel.current) return
    focused.current = true
    const available = [...panel.current.querySelectorAll<HTMLElement>(focusable)].filter(element => !element.closest('[hidden],[inert],[aria-hidden=true]'))
    const first = available.find(element => !element.classList.contains('kp-popover-close')) ?? available[0] ?? panel.current
    first.focus({preventScroll:true})
  }, [expanded, placement])
  useLayoutEffect(() => {
    if (!expanded) return
    const owns = (target: EventTarget | null) => target instanceof Node && (trigger.current?.contains(target) || panel.current?.contains(target))
    const outsidePointer = (event: PointerEvent) => { if (!event.composedPath().some(owns)) request(false) }
    const outsideFocus = (event: FocusEvent) => { if (!owns(event.target)) request(false) }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !owns(event.target)) return
      event.preventDefault(); event.stopPropagation(); request(false, true)
    }
    document.addEventListener('pointerdown', outsidePointer, true)
    document.addEventListener('focusin', outsideFocus)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown',outsidePointer,true); document.removeEventListener('focusin',outsideFocus); document.removeEventListener('keydown',escape) }
  }, [expanded, request])

  const style = placement ? { left: placement.left, top: placement.top, maxWidth: placement.maxWidth, maxHeight: placement.maxHeight,
    '--kp-popover-origin-x': `${placement.originX}px`, '--kp-popover-origin-y': `${placement.originY}px` } as CSSProperties : undefined
  return <div className="kp-popover-anchor">
    <PrismButton ref={trigger} className="kp-popover-trigger" disabled={disabled} aria-haspopup="dialog" aria-expanded={expanded}
      aria-controls={mounted ? id : undefined} onClick={() => request(!expanded, expanded)}>{triggerLabel}</PrismButton>
    {mounted && <div ref={panel} id={id} role="dialog" aria-labelledby={`${id}-title`} aria-describedby={description ? `${id}-description` : undefined}
      tabIndex={-1} popover="manual" aria-modal={false} aria-hidden={!expanded || undefined} inert={!expanded || undefined}
      className="kp-popover-panel material-surface" data-material-surface="popover" data-state={expanded ? 'open' : 'closing'}
      data-placement={placement?.side} data-positioned={Boolean(placement) || undefined} style={style}
      onAnimationEnd={event => { if (event.target === event.currentTarget && !expanded) setRetained(false) }}>
      <div ref={content} className="kp-popover-content">
        <header><h2 id={`${id}-title`}>{title}</h2><button className="kp-popover-close" type="button" aria-label="Close popover" onClick={() => request(false,true)}><Icon name="close" size={18}/></button></header>
        {description && <p id={`${id}-description`}>{description}</p>}
        {children}
        {actions.length > 0 && <div className="kp-popover-actions">{actions.map(action => <PrismButton key={action.id}
          className="kp-popover-action" variant={action.variant === 'solid' ? 'primary' : 'secondary'} disabled={action.disabled}
          onClick={() => { action.onSelect?.(); request(false,true) }}>{action.label}</PrismButton>)}</div>}
      </div>
    </div>}
  </div>
}
