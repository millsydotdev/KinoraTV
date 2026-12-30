import { controlFallbackMedia } from './opticalControlMedia'
import { stockOverlay } from './PrismNeutralOpticalProfile'
import { useLayoutEffect, useState } from 'react'
import { DropdownSelect, type DropdownSelectProps } from '../design-system/DropdownSelect'
import { PrismOpticalSurface, type PrismOpticalScene } from './PrismOpticalSurface'
import type { OpticalSettings } from './prismOpticalSurfaceMath'

type SelectFaceRole = 'content' | 'menu'
type SelectFace = 'trigger' | 'menu'

/** Pinned Liquid Glass popup values: the closed GlassButton keeps its own tint
 * with no frost; the open popup uses the neutral frosted panel. */
export function resolveSelectFaceOptics(stock: boolean, face: SelectFace): OpticalSettings {
  if (!stock) return { material: 'hybrid' }
  return face === 'menu'
    ? { material: 'frosted', edgeFamily: 'panel', profile: 'smoke-panel-dark', tint: [0, 0, 0], tintAmount: .6 }
    : { material: 'hybrid', edgeFamily: 'input', profile: 'select-trigger-dark', tint: [0, 0, 0], tintAmount: .6 }
}

export function resolveSelectFaceFrost(stock: boolean, face: SelectFace, blur: number): number {
  return stock ? (face === 'menu' ? Math.min(10.25, blur) : 0) : Math.max(0, Math.min(1, blur / 40))
}

export interface PrismReferenceSelectProps extends Omit<DropdownSelectProps, 'reference'> {
  label: string
  /** Exact visible, origin-readable scene supplied by its real owner. No synthetic DOM capture. */
  scene?: PrismOpticalScene | null
  /** Explicitly opt into the actual material role used by the trigger's owner. */
  triggerRole?: SelectFaceRole
  showSelectionIndicator?: boolean
}

function roleAvailable(root: HTMLElement, role: SelectFaceRole, fallback: MediaQueryList) {
  const tier = root.style.getPropertyValue(`--material-${role}-tier-effective`).trim()
  const filter = root.style.getPropertyValue(`--material-${role}-filter-effective`).trim()
  const blur = Number.parseFloat(root.style.getPropertyValue(`--material-${role}-blur-effective`))
  return !fallback.matches && root.dataset.mode === 'desktop' &&
    root.dataset.materialStyle === 'optical' && root.dataset.materialCapability === 'backdrop' &&
    root.dataset.materialAccessibilityFallback === 'inactive' && root.dataset.transparency === 'full' &&
    ['full', 'refined', 'minimal'].includes(root.dataset.motion ?? '') && tier === 'full' &&
    !!filter && filter !== 'none' && Number.isFinite(blur) && blur > 0
}

function sceneCurrent(scene: PrismOpticalScene) {
  try { return !scene.signal.aborted && scene.isCurrent() === true } catch { return false }
}

/** Native owner never depends on the renderer. Retire a lease before any policy
 * replacement, including same-batch root policy withdrawal and restoration. */
function SelectSceneFace({ scene, role, face }: {
  scene: PrismOpticalScene; role: SelectFaceRole; face: SelectFace
}) {
  const [element,setElement]=useState<HTMLSpanElement|null>(null)
  const [admitted, setAdmitted] = useState<{ owner: PrismOpticalScene; scene: PrismOpticalScene; radius: number; light: 'dark' | 'light'; frost: number; stock:boolean } | null>(null)
  useLayoutEffect(() => {
    if (!element || typeof matchMedia !== 'function' || typeof MutationObserver === 'undefined') return
    const root = document.documentElement
    const fallback = matchMedia(controlFallbackMedia(true))
    const touch = matchMedia('(hover: none), (pointer: coarse)')
    let lease: AbortController | undefined
    const retire = () => { lease?.abort(); lease = undefined }
    const publish = () => {
      retire()
      if (!roleAvailable(root, role, fallback) || !sceneCurrent(scene)) { setAdmitted(null); return }
      const theme = root.dataset.theme
      const floating = Number.parseFloat(root.style.getPropertyValue('--geometry-radius-floating'))
      const blur = Number.parseFloat(root.style.getPropertyValue(`--material-${role}-blur-effective`))
      if (theme !== 'dark' && theme !== 'light') { setAdmitted(null); return }
      const radius = face === 'trigger' ? 999 : (Number.isFinite(floating) ? floating * 1.5 : 24)
      const stock=stockOverlay(element)
      if (touch.matches && !stock) { setAdmitted(null); return }
      // The effective blur is already in CSS pixels. Attenuate the incident
      // light after diffusion instead of shrinking the sampling kernel.
      const frost = resolveSelectFaceFrost(stock, face, blur)
      const exact = new AbortController()
      lease = exact
      setAdmitted({ owner: scene, radius, light: theme, frost, stock, scene: { ...scene, signal: exact.signal, isCurrent: () =>
        lease === exact && !exact.signal.aborted && sceneCurrent(scene) && roleAvailable(root, role, fallback) && element.isConnected && (!touch.matches || stock) && stockOverlay(element)===stock } })
    }
    const sceneRetired = () => { retire(); setAdmitted(null) }
    const observer = new MutationObserver(publish)
    for(let n:HTMLElement|null=element;n;n=n.parentElement)observer.observe(n, { attributes: true, attributeFilter: [
      'style', 'data-prism-appearance-choice', 'data-theme', 'data-mode', 'data-material-style', 'data-material-capability',
      'data-material-accessibility-fallback', 'data-transparency', 'data-motion',
    ] })
    touch.addEventListener('change', publish)
    fallback.addEventListener('change', publish)
    scene.signal.addEventListener('abort', sceneRetired)
    publish()
    return () => { retire(); observer.disconnect(); touch.removeEventListener('change', publish); fallback.removeEventListener('change', publish); scene.signal.removeEventListener('abort', sceneRetired) }
  }, [scene, role, face, element])
  // A removed/replaced publication cannot be shown until its new lease exists.
  const current = admitted && admitted.owner === scene &&
    !admitted.scene.signal.aborted && sceneCurrent(scene) ? admitted : null
  const optics = resolveSelectFaceOptics(current?.stock === true, face)
  return <span ref={setElement} style={{position:'absolute',inset:0,borderRadius:'inherit'}} data-stock-smoke={current?.stock||undefined}>
    {current&&<PrismOpticalSurface scene={current.scene} radius={current.radius} {...optics} light={current.light} frost={current.frost}/>}
  </span>
}

export function PrismReferenceSelect({ label, scene, triggerRole, showSelectionIndicator, ...props }: PrismReferenceSelectProps) {
  return <DropdownSelect {...props} reference={{
    label, showSelectionIndicator,
    triggerDecoration: scene && triggerRole ? <SelectSceneFace scene={scene} role={triggerRole} face="trigger" /> : undefined,
    menuDecoration: scene ? <SelectSceneFace scene={scene} role="menu" face="menu" /> : undefined,
  }} />
}
