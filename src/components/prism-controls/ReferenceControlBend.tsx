import { useEffect, useId, useState, type RefObject } from 'react'

export type ReferenceBendSpec = {
  /** Optical face geometry, independent of its native hit target. */
  height: number
  radius: number
  bevel: number
  scale: number
}

/** Independently authored signed-distance rim field. RGB encodes only local
 * displacement vectors, never copied pixels from the page or media. */
export function referenceRimMap(width: number, height: number, radius: number, bevel: number) {
  if (![width, height, radius, bevel].every(Number.isFinite) || width < 2 || height < 2 || width > 4096 || height > 256 || radius < 0 || bevel <= 0) return null
  const ratio = Math.min(1, 256 / width, 128 / height)
  const w = Math.max(2, Math.round(width * ratio)), h = Math.max(2, Math.round(height * ratio))
  const r = Math.min(radius, width / 2, height / 2)
  const distance = (x: number, y: number) => {
    const dx = Math.abs(x - width / 2) - (width / 2 - r)
    const dy = Math.abs(y - height / 2) - (height / 2 - r)
    return Math.hypot(Math.max(0, dx), Math.max(0, dy)) + Math.min(Math.max(dx, dy), 0) - r
  }
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const px = (x + .5) * width / w, py = (y + .5) * height / h
    const inside = -distance(px, py)
    // Fade to exactly neutral at the inner and outer shoulders. The two
    // axes follow the true corner normal instead of a noise texture.
    const t = Math.max(0, Math.min(1, inside / bevel))
    const amount = inside > 0 && inside < bevel ? Math.sin(Math.PI * t) * .82 : 0
    const nx = distance(px + .5, py) - distance(px - .5, py)
    const ny = distance(px, py + .5) - distance(px, py - .5)
    const length = Math.hypot(nx, ny) || 1
    const offset = (y * w + x) * 4
    data[offset] = Math.round(127.5 + 127.5 * amount * nx / length)
    data[offset + 1] = Math.round(127.5 + 127.5 * amount * ny / length)
    data[offset + 2] = 128
    data[offset + 3] = 255
  }
  return { width: w, height: h, data }
}

function encodedField(width: number, spec: ReferenceBendSpec): string | null {
  const field = referenceRimMap(width, spec.height, spec.radius, spec.bevel)
  if (!field) return null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = field.width; canvas.height = field.height
    const context = canvas.getContext('2d')
    if (!context) return null
    const image = context.createImageData(field.width, field.height)
    image.data.set(field.data)
    context.putImageData(image, 0, 0)
    const imageUrl = canvas.toDataURL('image/png')
    return imageUrl.startsWith('data:image/png;base64,') ? imageUrl : null
  } catch { return null }
}

export interface ReferenceControlPolicy {
  backdrop: boolean
  displacement: boolean
  motion: boolean
  fallbackFilter: string
  opticalFilter: string
}
const NO_POLICY: ReferenceControlPolicy = { backdrop: false, displacement: false, motion: false, fallbackFilter: 'none', opticalFilter: 'none' }

export interface ReferencePolicyInput {
  roleTier: string
  roleFilter: string
  style?: string
  capability?: string
  transparency?: string
  accessibilityFallback?: string
  mode?: string
  motion?: string
  systemBlocked: boolean
  coarse: boolean
  filterSupported: boolean
  displacementSupported: boolean
}

/** The resolved content role is the sole optical authority. No missing-token
 * fallback to global Full, no blank CSS filter, no inferred accessibility. */
export function resolveReferenceControlPolicy(input: ReferencePolicyInput): ReferenceControlPolicy {
  const knownMode = input.mode === 'desktop' || input.mode === 'tv'
  const safe = knownMode && input.transparency === 'full' && input.accessibilityFallback === 'inactive' && !input.systemBlocked
  const motion = safe && ['full', 'refined', 'minimal'].includes(input.motion ?? '')
  const parts = input.roleFilter.match(/^saturate\((\d+(?:\.\d+)?)\)\s+blur\((\d+(?:\.\d+)?)px\)$/)
  const saturation = parts ? Number(parts[1]) : 0, blur = parts ? Number(parts[2]) : 0
  const backdrop = safe && motion && input.mode === 'desktop' && input.style === 'optical' && input.capability === 'backdrop' &&
    (input.roleTier === 'full' || input.roleTier === 'balanced') && Boolean(parts) &&
    Number.isFinite(saturation) && saturation >= 0 && Number.isFinite(blur) && blur > 0 && input.filterSupported
  const displacement = backdrop && input.roleTier === 'full' && !input.coarse && input.mode === 'desktop' && input.displacementSupported
  const capped = (sat: number) => backdrop ? 'blur(' + Math.min(3.5, blur) + 'px) saturate(' + Math.min(sat, saturation) + ')' : 'none'
  return { backdrop, displacement, motion, fallbackFilter: capped(1.6), opticalFilter: capped(2) }
}

/** Observe actual computed local content-role tokens and root/media authority.
 * The accessible static path is the initial state and any missing capability
 * is a fail-closed fallback. */
export function useReferenceControlPolicy(owner: RefObject<HTMLElement | null>) {
  const [policy, setPolicy] = useState(NO_POLICY)
  useEffect(() => {
    const target = owner.current
    if (!target || typeof MutationObserver === 'undefined' || typeof matchMedia !== 'function' || typeof CSS === 'undefined') {
      setPolicy(NO_POLICY); return
    }
    const root = target.ownerDocument.documentElement
    const accessibility = matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce)')
    const coarse = matchMedia('(pointer: coarse), (hover: none)')
    if (typeof accessibility.addEventListener !== 'function' || typeof coarse.addEventListener !== 'function') {
      setPolicy(NO_POLICY); return
    }
    const supports = (value: string) => CSS.supports('backdrop-filter', value) || CSS.supports('-webkit-backdrop-filter', value)
    const update = () => {
      if (!target.isConnected) { setPolicy(NO_POLICY); return }
      const css = getComputedStyle(target)
      const tier = css.getPropertyValue('--material-content-tier-effective').trim()
      const filter = css.getPropertyValue('--material-content-filter-effective').trim()
      const next = resolveReferenceControlPolicy({
        roleTier: tier, roleFilter: filter,
        style: root.dataset.materialStyle, capability: root.dataset.materialCapability, transparency: root.dataset.transparency,
        accessibilityFallback: root.dataset.materialAccessibilityFallback, mode: root.dataset.mode, motion: root.dataset.motion,
        systemBlocked: accessibility.matches, coarse: coarse.matches,
        filterSupported: Boolean(filter && filter !== 'none' && supports(filter)),
        displacementSupported: supports('url("#kp-reference-probe")'),
      })
      setPolicy(previous => Object.keys(next).every(key => previous[key as keyof ReferenceControlPolicy] === next[key as keyof ReferenceControlPolicy]) ? previous : next)
    }
    const attributes = new MutationObserver(update)
    // Observe only the connected role ancestry, not arbitrary document content.
    for (let node: HTMLElement | null = target; node; node = node.parentElement) attributes.observe(node, {
      attributes: true, attributeFilter: ['class','style','data-material-tier','data-material-style','data-material-capability','data-prism-content-tier','data-mode','data-transparency','data-motion','data-material-accessibility-fallback'],
    })
    accessibility.addEventListener('change', update); coarse.addEventListener('change', update)
    update()
    return () => { attributes.disconnect(); accessibility.removeEventListener('change', update); coarse.removeEventListener('change', update) }
  }, [owner])
  return policy
}

/** The map uses the actual paint-plane box. A resized/retreated face generates
 * its own field; no full-container map reused after a Clear splits the body. */
export type ReferenceBendGeometry = { generation: string; expectedWidth: number }

/** A new measured face generation cannot borrow the prior map. During a
 * width transition the optical path stays in fallback until its actual
 * measured plane reaches the authorized target geometry. */
export function admitReferenceBendWidth(measured: number, expected: number) {
  if (!Number.isFinite(measured) || !Number.isFinite(expected) || measured < 2 || expected < 2 ||
      Math.abs(measured - expected) > .25) return null
  return Math.round(measured * 10) / 10
}

export function useReferenceControlBend(owner: RefObject<HTMLElement | null>, spec: ReferenceBendSpec, allowed: boolean, layoutWidth = false, geometry?: ReferenceBendGeometry) {
  const id = 'kp-reference-bend-' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [field, setField] = useState<{ image: string; width: number; specKey: string; owner: HTMLElement } | null>(null)
  const specKey = [spec.height, spec.radius, spec.bevel, spec.scale, geometry?.generation, geometry?.expectedWidth].join(':')
  useEffect(() => {
    const target = owner.current
    if (!target || !allowed || !geometry || typeof ResizeObserver === 'undefined') { setField(null); return }
    const geometryOwner = geometry
    let cached: { width: number; image: string | null } | null = null
    const update = () => {
      const width = layoutWidth ? Number.parseFloat(getComputedStyle(target).width) : target.getBoundingClientRect().width
      const rounded = admitReferenceBendWidth(width,geometryOwner.expectedWidth)
      if (!target.isConnected || owner.current !== target || rounded === null) { setField(null); return }
      if (cached?.width !== rounded) cached = { width: rounded, image: encodedField(rounded, spec) }
      const image = cached?.image ?? null
      setField(previous => image ? previous?.image === image && previous.specKey === specKey && previous.owner === target ? previous : { image, width: rounded, specKey, owner: target } : null)
    }
    const resize = new ResizeObserver(update)
    resize.observe(target); update()
    return () => resize.disconnect()
  }, [owner, specKey, allowed, layoutWidth])
  const current = allowed && geometry && field?.specKey === specKey && owner.current === field.owner ? field : null
  // This is a requested filter and measured map input, not presentation proof.
  return { id, image: current?.image ?? null, width: current?.width ?? null, filter: current ? 'url("#' + id + '")' : null }
}

export function ReferenceBendDefinition({ id, image, scale }: { id: string; image: string | null; scale: number }) {
  if (!image) return null
  return <svg aria-hidden="true" width="0" height="0" focusable="false" style={{ position: 'absolute', pointerEvents: 'none' }}>
    <defs><filter id={id} x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
      <feImage href={image} x="0%" y="0%" width="100%" height="100%" preserveAspectRatio="none" result="rim-vector-field" />
      <feDisplacementMap in="SourceGraphic" in2="rim-vector-field" scale={scale} xChannelSelector="R" yChannelSelector="G" />
    </filter></defs>
  </svg>
}
