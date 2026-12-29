import { useLayoutEffect, useRef, useState } from 'react'
import type { PrismOpticalScene } from './PrismOpticalSurface'
import type { OpticalColor, OpticalSettings } from './prismOpticalSurfaceMath'

export type AnchoredMenuSurface = 'menu' | 'submenu'
export type MenuRoleLease = { settings: OpticalSettings; signal: AbortSignal; current: () => boolean; revision: number }
const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n))
const hex = (value: string): OpticalColor | null => {
  const m = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(value.trim())
  if (!m?.[1]) return null
  const digits = m[1].length === 3 ? Array.from(m[1], char => char + char).join('') : m[1]
  return [parseInt(digits.slice(0,2),16), parseInt(digits.slice(2,4),16), parseInt(digits.slice(4,6),16)]
}
export function readAnchoredMenuRole(root: HTMLElement, surface: AnchoredMenuSurface): { settings: OpticalSettings; signature: string } | null {
  const data = root.dataset
  const value = (key: string) => root.style.getPropertyValue('--material-' + surface + '-' + key + '-effective').trim()
  const tier = value('tier'), filter = value('filter')
  if (data.materialStyle !== 'optical' || data.materialCapability !== 'backdrop' ||
    data.materialAccessibilityFallback !== 'inactive' || data.transparency !== 'full' ||
    data.motion === 'reduce' || data.mode === 'tv' ||
    !['full', 'balanced', 'lightweight', 'solid'].includes(data.materialTier ?? '') ||
    (data.theme !== 'dark' && data.theme !== 'light') ||
    tier !== 'full' || !filter || filter === 'none') return null
  const opacityToken = value('opacity'), blurToken = value('blur'), edgeToken = value('edge')
  if (!/^\d+(?:\.\d+)?%$/.test(opacityToken) || !/^\d+(?:\.\d+)?px$/.test(blurToken) || !/^\d+(?:\.\d+)?$/.test(edgeToken)) return null
  const opacity = parseFloat(opacityToken) / 100, blur = parseFloat(blurToken), edge = parseFloat(edgeToken)
  if (!(opacity >= 0 && opacity <= 1 && blur > 0 && blur <= 32 && edge >= 0 && edge <= 1)) return null
  const base = hex(root.style.getPropertyValue('--surface-popover')), ink = hex(root.style.getPropertyValue('--text-primary'))
  if (!base || !ink) return null
  // Neutral current-role pigment, not a hard-coded reference accent or a
  // red selected-action role. A mild directional surface tone is supplied
  // by the actual first-party matte renderer, never a pretend canvas.
  const amount = data.theme === 'dark' ? .15 : .03
  const tint = base.map((channel, index) => Math.round(channel + ((ink[index] ?? channel) - channel) * amount)) as unknown as OpticalColor
  const settings: OpticalSettings = { material: 'frosted', light: data.theme, tint,
    strength: clamp(.35 + edge * .65), frost: clamp(blur * 10.25 / 22, 0, 10), tintAmount: clamp(opacity * .88, 0, .8) }
  return { settings, signature: JSON.stringify([data.theme, data.materialTier, data.materialStyle, data.materialCapability,
    data.materialAccessibilityFallback, data.transparency, data.motion, data.mode, tier, filter, opacityToken, blurToken, edgeToken, base, ink]) }
}

/** Explicit effective role authority. Any same-turn root publication ABA
 * retires this occurrence before another frame, even if values return. */
export function useAnchoredMenuRole(surface: AnchoredMenuSurface, enabled: boolean) {
  const [lease, setLease] = useState<MenuRoleLease | null>(null)
  const serial = useRef(0)
  useLayoutEffect(() => {
    if (!enabled || typeof matchMedia !== 'function') { setLease(null); return }
    const root = document.documentElement
    const media = matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (hover: none), (pointer: coarse)')
    let live = true, controller: AbortController | null = null, queued = false
    const refresh = () => {
      if (!live) return
      controller?.abort()
      const resolved = !media.matches ? readAnchoredMenuRole(root, surface) : null
      if (!resolved) { controller = null; setLease(null); return }
      const owner = new AbortController(), revision = ++serial.current
      controller = owner
      const current = () => {
        if (!live || owner.signal.aborted || controller !== owner) return false
        if (media.matches) { owner.abort(); return false }
        // A mutation observer callback has not necessarily run yet.
        if (observer.takeRecords().length || readAnchoredMenuRole(root, surface)?.signature !== resolved.signature) {
          owner.abort()
          if (!queued) { queued = true; queueMicrotask(() => { queued = false; refresh() }) }
          return false
        }
        return true
      }
      setLease({ settings: resolved.settings, signal: owner.signal, current, revision })
    }
    const observer = new MutationObserver(refresh)
    observer.observe(root, { attributes: true, attributeOldValue: true, attributeFilter: ['style','class','data-theme',
      'data-material-tier','data-material-style','data-material-capability','data-material-accessibility-fallback',
      'data-transparency','data-motion','data-mode'] })
    media.addEventListener('change', refresh)
    refresh()
    return () => { live = false; controller?.abort(); observer.disconnect(); media.removeEventListener('change', refresh) }
  }, [surface, enabled])
  return enabled ? lease : null
}

export function resolveAnchoredMenuBackdrop(trigger: HTMLElement): HTMLElement | null {
  const owner = trigger.closest<HTMLElement>('[data-kp-menu-backdrop]')
  return trigger.isConnected && owner?.isConnected && owner.ownerDocument === trigger.ownerDocument && owner !== trigger &&
    owner.contains(trigger) ? owner : null
}
export const anchoredMenuAncestry = (...elements: HTMLElement[]) => {
  const ancestry = new Set<Node>()
  for (const element of elements) for (let node: Node | null = element; node; node = node.parentNode) ancestry.add(node)
  return ancestry
}
export function anchoredMenuNodesRetired(records: MutationRecord[], ancestry: Set<Node>) {
  return records.some(record => record.type === 'childList'
    ? Array.from(record.removedNodes).some(node => ancestry.has(node))
    : record.attributeName === 'data-kp-menu-backdrop' && ancestry.has(record.target))
}

/** The portal and trigger admit only an explicit current scene belonging to
 * the exact same marked DOM ancestor. No ambient DOM or vendor snapshot. */
export function useAnchoredMenuScene(trigger: HTMLElement | null, source: PrismOpticalScene | null | undefined,
  role: MenuRoleLease | null) {
  const [lease, setLease] = useState<PrismOpticalScene | null>(null)
  const retiredSignals = useRef(new WeakSet<AbortSignal>())
  useLayoutEffect(() => {
    const owner = trigger && resolveAnchoredMenuBackdrop(trigger)
    const canvas = source?.source
    if (!trigger || !source || !role || !owner || !(canvas instanceof HTMLCanvasElement) ||
      canvas.closest('[data-kp-menu-backdrop]') !== owner || !canvas.isConnected || !owner.contains(canvas) ||
      !(source.signal instanceof AbortSignal) || source.signal.aborted || retiredSignals.current.has(source.signal) || !role.current()) { setLease(null); return }
    const controller = new AbortController()
    const ancestry = anchoredMenuAncestry(owner, trigger, canvas)
    let live = true
    const retire = (sceneRetired = false) => {
      if (sceneRetired) retiredSignals.current.add(source.signal)
      controller.abort()
      if (live) setLease(null)
      return false
    }
    const current = () => {
      if (!live || controller.signal.aborted || !role.current()) return false
      if (anchoredMenuNodesRetired(observer.takeRecords(), ancestry) ||
        resolveAnchoredMenuBackdrop(trigger) !== owner || canvas.closest('[data-kp-menu-backdrop]') !== owner ||
        !canvas.isConnected || !owner.contains(canvas) || source.signal.aborted) return retire(true)
      try { if (source.isCurrent() !== true) return retire(true) } catch { return retire(true) }
      return true
    }
    const observer = new MutationObserver(records => {
      if (anchoredMenuNodesRetired(records, ancestry)) retire(true)
      else current()
    })
    observer.observe(owner.ownerDocument, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['data-kp-menu-backdrop'] })
    const roleLost = () => { retire() }, sourceLost = () => { retire(true) }
    role.signal.addEventListener('abort', roleLost)
    source.signal.addEventListener('abort', sourceLost)
    const next: PrismOpticalScene = { source: canvas, bounds: source.bounds, revision: source.revision,
      getBounds: source.getBounds, signal: controller.signal, isCurrent: current }
    setLease(current() ? next : null)
    return () => {
      live = false
      if (anchoredMenuNodesRetired(observer.takeRecords(), ancestry)) retiredSignals.current.add(source.signal)
      controller.abort(); observer.disconnect()
      role.signal.removeEventListener('abort', roleLost)
      source.signal.removeEventListener('abort', sourceLost)
    }
  }, [trigger, source, role])
  return trigger && source && role ? lease : null
}
