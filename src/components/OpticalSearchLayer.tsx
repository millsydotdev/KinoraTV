import { lazy, Suspense, useEffect, useState } from 'react'
import type { GlassLayerOptions } from '../vendor/liquid-glass/glass-layer'
import '../vendor/liquid-glass/glass-layer.css'

const GlassLayer = lazy<React.ComponentType<GlassLayerOptions>>(() => import('../vendor/liquid-glass/glass-layer').then(
  (module) => ({ default: module.GlassLayer }),
  // A missing chunk or unavailable runtime must leave the native search usable.
  () => ({ default: () => null }),
))

// Upstream GlassSearch resting pill optics, without its separate input/results controller.
const SEARCH_OPTICS = {
  outlineColor: '#000000',
  outlineAlpha: 0.13,
  outlineWidth: 0.85,
  inner: 0.25,
  reflection: 0.25,
  caustic: 0.25,
  rim: 0.75,
  mirror: 0.25,
  saturation: 2,
  shadow: 1.74,
  shadowSoftness: 4.17,
  shadowOffset: 1.82,
  shadowFlush: true,
  cursorLight: false,
} satisfies GlassLayerOptions['optics']

/** Keep one lightweight capability policy across surfaces using the upstream engine. */
export function useOpticalLayerSettings(surface: 'search' | 'audioExpanded' | 'command' | 'notification' | 'content' | 'playbackControls' | 'menu' | 'homeControls') {
  const [glass, setGlass] = useState<{ tint: number; blur: number } | null>(null)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function' || typeof MutationObserver === 'undefined') return
    const root = document.documentElement
    const fallback = window.matchMedia('(forced-colors: active), (prefers-contrast: more), (prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (hover: none), (pointer: coarse)')
    if (typeof fallback.addEventListener !== 'function') return
    const update = () => {
      const surfaceTier = root.style.getPropertyValue('--material-' + surface + '-tier-effective').trim()
      const surfaceFilter = root.style.getPropertyValue('--material-' + surface + '-filter-effective').trim()
      const opticalSurface = surfaceTier
        ? surfaceTier === 'full' && surfaceFilter !== 'none'
        : root.dataset.materialTier === 'full'
      const compatible = !fallback.matches
        && opticalSurface
        && root.dataset.materialStyle === 'optical'
        && root.dataset.mode !== 'tv'
        // Play's Lab-only actuator stays eligible only when its explicit effective role is Full.
        && (surface !== 'playbackControls' || root.style.getPropertyValue('--material-playbackControls-tier-effective').trim() === 'full')
        && root.dataset.transparency !== 'reduced'
        && root.dataset.motion !== 'reduce'
      if (!compatible) {
        setGlass(null)
        return
      }
      const searchOpacity = parseFloat(root.style.getPropertyValue('--material-' + surface + '-opacity-effective'))
      const searchBlur = parseFloat(root.style.getPropertyValue('--material-' + surface + '-blur-effective'))
      // Preserve configured material differences within the upstream search pill's optical scale.
      const tint = Number.isFinite(searchOpacity) ? Math.min(0.86, 0.60 + 0.0026 * searchOpacity) : 0.74
      const blur = Number.isFinite(searchBlur) ? Math.min(8, searchBlur * 3.5 / 18) : 3.5
      setGlass((old) => (old?.tint === tint && old.blur === blur ? old : { tint, blur }))
    }
    const attributes = new MutationObserver(update)
    attributes.observe(root, { attributes: true, attributeFilter: ['data-material-tier', 'data-material-style', 'data-mode', 'data-transparency', 'data-motion', 'style'] })
    fallback.addEventListener('change', update)
    update()
    return () => {
      attributes.disconnect()
      fallback.removeEventListener('change', update)
    }
  }, [surface])
  return glass
}

/** The native form still owns search, keyboard behavior and accessibility. */
export function OpticalSearchLayer({backdrop='.header-search-container'}:{backdrop?:string}={}) {
  const glass = useOpticalLayerSettings('search')
  return glass ? (
    <Suspense fallback={null}>
      <GlassLayer
        material="clear"
        backdrop={backdrop}
        tint={glass.tint}
        blur={glass.blur}
        swell={false}
        live={false}
        optics={SEARCH_OPTICS}
      />
    </Suspense>
  ) : null
}
