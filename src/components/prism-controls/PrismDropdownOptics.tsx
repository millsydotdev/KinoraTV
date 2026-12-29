import { stockOverlay } from './PrismNeutralOpticalProfile'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PrismOpticalSurface, type PrismOpticalScene } from './PrismOpticalSurface'

type MenuRole = { stock:boolean; opacity: number; blur: number; radius: number; light: 'light' | 'dark'; ink: string; pigment: string }
type RoleLease = MenuRole & { signal: AbortSignal; isCurrent: () => boolean }

/** Only the actual computed menu role may admit an optical layer. Missing
 * role/mode/capability authority always leaves the native material fallback. */
export function readDropdownSceneRole(owner: HTMLElement): MenuRole | null {
  if (!owner.isConnected || typeof CSS === 'undefined' || typeof CSS.supports !== 'function') return null
  const root = owner.ownerDocument.documentElement
  const css = getComputedStyle(owner)
  const tier = css.getPropertyValue('--material-menu-tier-effective').trim()
  const filter = css.getPropertyValue('--material-menu-filter-effective').trim()
  if (tier !== 'full' || root.dataset.mode !== 'desktop' ||
      root.dataset.materialStyle !== 'optical' || root.dataset.materialCapability !== 'backdrop' ||
      root.dataset.materialAccessibilityFallback !== 'inactive' || root.dataset.transparency !== 'full' ||
      !['full', 'refined', 'minimal'].includes(root.dataset.motion ?? '') ||
      !/^saturate\(\d+(?:\.\d+)?\)\s+blur\(\d+(?:\.\d+)?px\)$/.test(filter) ||
      !(CSS.supports('backdrop-filter', filter) || CSS.supports('-webkit-backdrop-filter', filter))) return null
  const opacityToken = css.getPropertyValue('--material-menu-opacity-effective').trim()
  const blurToken = css.getPropertyValue('--material-menu-blur-effective').trim()
  if (!/^\d+(?:\.\d+)?%$/.test(opacityToken) || !/^\d+(?:\.\d+)?px$/.test(blurToken)) return null
  const opacity = Number.parseFloat(opacityToken), blur = Number.parseFloat(blurToken)
  if (opacity < 0 || opacity > 100 || blur <= 0 || !Number.isFinite(blur)) return null
  const corners = [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomRightRadius, css.borderBottomLeftRadius]
  const ink = css.getPropertyValue('--text-primary').trim()
  const pigment = css.getPropertyValue('--surface-popover').trim()
  if (!corners.every(value => value === corners[0] && /^\d+(?:\.\d+)?px$/.test(value)) ||
      !ink || !pigment || !CSS.supports('color', ink) || !CSS.supports('color', pigment) ||
      (root.dataset.theme !== 'light' && root.dataset.theme !== 'dark')) return null
  return { stock:stockOverlay(owner), opacity, blur, radius: Number.parseFloat(corners[0]!), light: root.dataset.theme, ink, pigment }
}
const sameRole = (a: MenuRole | null | undefined, b: MenuRole | null | undefined) =>
  a?.stock === b?.stock && a?.opacity === b?.opacity && a?.blur === b?.blur && a?.light === b?.light && a?.radius === b?.radius && a?.ink === b?.ink && a?.pigment === b?.pigment

function useDropdownRoleLease(owner: HTMLElement | null, enabled: boolean) {
  const [lease, setLease] = useState<RoleLease | null>(null)
  const active = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    if (!owner || !enabled || typeof matchMedia !== 'function' || typeof MutationObserver === 'undefined') {
      active.current?.abort(); active.current = null; setLease(null); return
    }
    const blocked = matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (pointer: coarse), (hover: none)')
    if (typeof blocked.addEventListener !== 'function' || typeof blocked.removeEventListener !== 'function') {
      active.current?.abort(); active.current = null; setLease(null); return
    }
    const chain = new Set<Node>()
    for (let current: HTMLElement | null = owner; current; current = current.parentElement) chain.add(current)
    const exactOwner = () => {
      let count = 0
      for (let current: HTMLElement | null = owner; current; current = current.parentElement) {
        if (!chain.has(current)) return false
        count++
      }
      return owner.isConnected && count === chain.size
    }
    const policy = () => exactOwner() && !blocked.matches ? readDropdownSceneRole(owner) : null
    let currentRole: MenuRole | null = null, retired = false
    const revoke = () => { active.current?.abort(); active.current = null; currentRole = null }
    const update = (force = false) => {
      const next = !retired ? policy() : null
      if (!force && sameRole(currentRole, next)) return
      revoke()
      if (!next) { setLease(null); return }
      const controller = new AbortController()
      currentRole = next; active.current = controller
      setLease({ ...next, signal: controller.signal, isCurrent: () =>
        !retired && active.current === controller && !controller.signal.aborted && sameRole(policy(), next) })
    }
    const observer = new MutationObserver(records => {
      if (records.some(record => Array.from(record.removedNodes).some(node => chain.has(node)))) {
        retired = true; revoke(); setLease(null); return
      }
      // A same-batch authority ABA must not let a retired optical lease survive.
      // Placement variables are intentionally excluded: they are geometry, not authority.
      const authorityStyle = (value: string | null) => {
        const style = document.createElement('span').style
        style.cssText = value ?? ''
        return Array.from(style).filter(key => key.startsWith('--material-menu-') ||
          key === '--text-primary' || key === '--surface-popover' || key === '--geometry-radius-floating')
          .sort().map(key => key + ':' + style.getPropertyValue(key)).join(';')
      }
      const changed = records.some(record => {
        if (record.type !== 'attributes') return false
        if (record.attributeName !== 'style') return true
        return record.target instanceof HTMLElement &&
          authorityStyle(record.oldValue) !== authorityStyle(record.target.getAttribute('style'))
      })
      update(changed)
    })
    for (const node of chain) observer.observe(node, { childList: true, attributes: true, attributeOldValue: true, attributeFilter: [
      'style', 'class', 'data-theme', 'data-prism-appearance-choice', 'data-material-tier', 'data-material-style', 'data-material-capability',
      'data-material-accessibility-fallback', 'data-transparency', 'data-motion', 'data-mode',
    ] })
    const mediaChanged = () => update(true)
    blocked.addEventListener('change', mediaChanged)
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => update())
    resize?.observe(owner)
    update()
    return () => { retired = true; revoke(); observer.disconnect(); resize?.disconnect(); blocked.removeEventListener('change', mediaChanged) }
  }, [owner, enabled])
  return enabled && lease?.isCurrent() ? lease : null
}


function resolveDropdownTint(role: MenuRole): readonly [number, number, number] | null {
  // Convert actual published CSS colors, never page/scene pixels. This
  // detached one-pixel color parser honors My Looks role pigment.
  try {
    const surface = document.createElement('canvas')
    surface.width = 1; surface.height = 1
    const ctx = surface.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    const read = (token: string) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = 'rgba(0,0,0,0)'
      ctx.fillStyle = token
      ctx.fillRect(0, 0, 1, 1)
      const value = ctx.getImageData(0, 0, 1, 1).data
      return value[3] === 255 ? value : null
    }
    const ink = read(role.ink), pigment = read(role.pigment)
    if (!ink || !pigment) return null
    // Light mode pairs the light substrate with its dark foreground only
    // gently; dark mode pairs the neutral light ink with local menu pigment.
    const mix = (channel: number) => role.light === 'dark'
      ? ink[channel]! * .88 + pigment[channel]! * .12
      : pigment[channel]! * .92 + ink[channel]! * .08
    return [mix(0), mix(1), mix(2)]
  } catch { return null }
}

/** Explicit owner-scene aperture, never captures ambient DOM. A fallback is
 * still painted beneath it until the first-party renderer actually draws. */
export function PrismDropdownOpticalFace({ scene, kind }: { scene?: PrismOpticalScene | null; kind: 'trigger' | 'panel' }) {
  const [owner, setOwner] = useState<HTMLSpanElement | null>(null)
  const role = useDropdownRoleLease(owner, !!scene)
  const publication = useMemo(() => {
    if (!scene || !role || typeof AbortSignal.any !== 'function') return null
    const signal = AbortSignal.any([scene.signal, role.signal])
    return { ...scene, signal, isCurrent: () => !signal.aborted && scene.isCurrent() && role.isCurrent() }
  }, [scene, role])
  const tint = useMemo(() => role ? resolveDropdownTint(role) : null, [role])
  const smoke = role?.stock && kind==='panel'
  return <span data-stock-smoke={smoke||undefined} ref={setOwner} aria-hidden="true" className={`kp-dropdown-optical-face kp-dropdown-optical-${kind}`}>
    {role && publication && tint && <PrismOpticalSurface scene={publication} radius={role.radius} tint={smoke?[0,0,0]:tint}
      material={kind === 'trigger' ? 'hybrid' : 'frosted'} profile={smoke?'smoke-panel-dark':undefined}
      frost={smoke?10.25:Math.min(kind === 'trigger' ? 3.5 : 10, role.blur)}
      tintAmount={smoke ? .6 : Math.min(.8, role.opacity / 100 * (kind === 'trigger' ? .40 : .12))}
      edgeFamily={kind === 'trigger' ? 'button' : 'panel'}
      light={role.light} className="kp-dropdown-optical-canvas" />}
  </span>
}
