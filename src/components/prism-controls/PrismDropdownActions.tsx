import { useEffect, useId, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ContextMenu, type ContextMenuItem } from '../design-system/ContextMenu'
import { Icon, type IconName } from '../Icon'
import { PrismDropdownOpticalFace } from './PrismDropdownOptics'
import type { PrismOpticalScene } from './PrismOpticalSurface'
import './PrismDropdownActions.css'

export type PrismDropdownAction = Omit<ContextMenuItem, 'children'> | 'separator'
type DropdownPlacement = 'stretch' | 'center' | 'edge'
type Box = { left: number; top: number; width: number; height: number }
interface Props {
  label: string
  actions: readonly PrismDropdownAction[]
  /** Without over, the action list opens adjacent to the persistent trigger. */
  over?: 'center' | 'edge'
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  disabled?: boolean
  children?: ReactNode
  iconRight?: IconName | false
  scene?: PrismOpticalScene | null
  /** A containing toolbar owns the trigger's single roving tab stop. */
  triggerTabIndex?: number
  triggerOwner?: string
}

const validBox = (box: Box) => [box.left, box.top, box.width, box.height, box.left + box.width, box.top + box.height].every(Number.isFinite) &&
  box.width > 0 && box.height > 0

/** Independently measured, actual trigger placement. Stretch is a separate
 * below/above list (12px gap); intentional morph settles over the anchor
 * without painting a duplicate trigger over its actionable rows. */
export function placePrismDropdown(anchor: Box, panel: Pick<Box, 'width' | 'height'>, placement: DropdownPlacement, viewport: Box) {
  if (!validBox(anchor) || !validBox(viewport) || !Number.isFinite(panel.width) || !Number.isFinite(panel.height) ||
      panel.width <= 0 || panel.height <= 0 || viewport.width <= 16 || viewport.height <= 16) return null
  const minX = viewport.left + 8, maxX = viewport.left + viewport.width - 8
  const minY = viewport.top + 8, maxY = viewport.top + viewport.height - 8
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)))
  const width = Math.min(panel.width, maxX - minX)
  const x = anchor.left + (anchor.width - width) / 2
  const gap = placement === 'stretch' ? 12 : 0
  const below = anchor.top + anchor.height + gap
  const belowSpace = maxY - below, aboveSpace = anchor.top - gap - minY
  const preferBelow = panel.height <= belowSpace || (panel.height > aboveSpace && belowSpace >= aboveSpace)
  const heightLimit = placement === 'stretch' ? Math.max(0, preferBelow ? belowSpace : aboveSpace) : maxY - minY
  if (heightLimit < 1) return null
  const height = Math.min(panel.height, heightLimit)
  const y = placement === 'center' ? anchor.top + (anchor.height - height) / 2
    : placement === 'edge' ? preferBelow ? anchor.top : anchor.top + anchor.height - height
      : preferBelow ? below : anchor.top - height - gap
  return { x: clamp(x, minX, maxX - width), y: clamp(y, minY, maxY - height), heightLimit }
}

function readDropdownViewport(): Box {
  const visual = window.visualViewport
  return { left: visual?.offsetLeft ?? 0, top: visual?.offsetTop ?? 0,
    width: visual?.width ?? (document.documentElement.clientWidth || window.innerWidth),
    height: visual?.height ?? window.innerHeight }
}

/** Keeps ContextMenu's real trigger as its focus/outside owner. Only this
 * family overrides measured panel placement via private CSS variables. */
function useDropdownPlacement(trigger: HTMLButtonElement | null, panel: HTMLDivElement | null, placement: DropdownPlacement, expanded: boolean) {
  const [positioned, setPositioned] = useState(false)
  useLayoutEffect(() => {
    if (!expanded || !trigger || !panel) { setPositioned(false); return }
    let live = true
    const update = () => {
      if (!live || !trigger.isConnected || !panel.isConnected) return
      const viewport = readDropdownViewport()
      const panelRect = panel.getBoundingClientRect()
      const next = placePrismDropdown(trigger.getBoundingClientRect(),
        { width: panelRect.width, height: Math.max(panelRect.height, panel.scrollHeight) }, placement, viewport)
      if (!next) {
        panel.removeAttribute('data-dropdown-positioned'); setPositioned(false); return
      }
      panel.style.setProperty('--kp-dropdown-x', `${next.x}px`)
      panel.style.setProperty('--kp-dropdown-y', `${next.y}px`)
      panel.style.setProperty('--kp-dropdown-max-height', `${next.heightLimit}px`)
      panel.setAttribute('data-dropdown-positioned', '')
      setPositioned(true)
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(trigger); observer?.observe(panel)
    const visual = window.visualViewport
    window.addEventListener('resize', update); window.addEventListener('scroll', update, true)
    visual?.addEventListener('resize', update); visual?.addEventListener('scroll', update)
    update()
    return () => {
      live = false; observer?.disconnect()
      window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true)
      visual?.removeEventListener('resize', update); visual?.removeEventListener('scroll', update)
      panel.removeAttribute('data-dropdown-positioned')
      panel.style.removeProperty('--kp-dropdown-x'); panel.style.removeProperty('--kp-dropdown-y'); panel.style.removeProperty('--kp-dropdown-max-height')
    }
  }, [trigger, panel, placement, expanded])
  return expanded && positioned
}

/** A flat native action menu, not a Select or nested context menu.
 * ContextMenu keeps exact keyboard/action/focus and outside-dismiss ownership. */
export function PrismDropdownActions({ label, actions, over, open, defaultOpen = false, onOpenChange,
  disabled = false, children, iconRight = false, scene, triggerTabIndex, triggerOwner }: Props) {
  const id = useId(), [trigger, setTrigger] = useState<HTMLButtonElement | null>(null)
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  const [local, setLocal] = useState(defaultOpen)
  const expanded = !disabled && (open ?? local)
  const change = (next: boolean) => { if (open === undefined) setLocal(next); onOpenChange?.(next) }
  useEffect(() => { if (disabled) setLocal(false) }, [disabled])
  // An all-disabled menu retains a real visible focus anchor, never morphs away the only target.
  const canMorph = actions.some(item => item !== 'separator' && !item.disabled)
  const placement: DropdownPlacement = canMorph ? over ?? 'stretch' : 'stretch'
  const anchor = useMemo(() => expanded && trigger ? { element: trigger, over: placement === 'center' ? 'center' as const : 'edge' as const } : undefined,
    [expanded, placement, trigger])
  const positioned = useDropdownPlacement(trigger, panel, placement, expanded)
  const actionItems = useMemo<(ContextMenuItem | 'separator')[]>(() => actions.map(item => item === 'separator' ? item : { ...item }), [actions])
  return <div className="kp-dropdown-actions" data-dropdown-placement={placement}
    data-dropdown-morph-hidden={expanded && positioned && placement !== 'stretch' || undefined}>
    <button type="button" ref={setTrigger} className="kp-dropdown-trigger" aria-label={label} aria-haspopup="menu"
      aria-expanded={expanded} aria-controls={expanded ? id : undefined} disabled={disabled} tabIndex={triggerTabIndex}
      data-grouped-dock-owner={triggerOwner}
      onKeyDown={event => {
        if (!expanded && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          event.preventDefault(); change(true)
        }
      }}
      onClick={event => { if (!expanded) event.currentTarget.focus({ preventScroll: true }); change(!expanded) }}>
      <PrismDropdownOpticalFace kind="trigger" scene={scene} />
      <span className="kp-dropdown-trigger-label">{children ?? label}{iconRight && <Icon name={iconRight} size={16} />}</span>
    </button>
    <ContextMenu open={expanded && !!anchor} x={0} y={0} {...(anchor ? { anchorPlacement: anchor } : {})}
      menuId={id} menuLabel={label} surface="menu" panelClassName={`kp-dropdown-action-panel kp-dropdown-${placement}`}
      panelElementRef={setPanel} items={actionItems} onClose={() => change(false)} />
    {expanded && panel?.isConnected && createPortal(<PrismDropdownOpticalFace kind="panel" scene={scene} />, panel)}
  </div>
}
