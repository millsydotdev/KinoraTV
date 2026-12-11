import { lazy, Suspense, type ComponentType } from 'react'
import type { GlassLayerOptions } from '../vendor/liquid-glass/glass-layer'
import { useOpticalLayerSettings } from './OpticalSearchLayer'

const GlassLayer = lazy<ComponentType<GlassLayerOptions>>(() =>
  import('../vendor/liquid-glass/glass-layer').then(
    (module) => ({ default: module.GlassLayer }),
    () => ({ default: () => null }),
  ),
)

// Quiet radial frost from the pinned upstream GlassToast surface, not its full-document capture.
const TOAST_OPTICS = {
  bendMode: 'radial', borderColor: '#ffffff', borderAlpha: 0.32, borderWidth: 0.3,
  frostMix: 0.89, frostEdge: 1.15, saturation: 1.5, refraction: 1,
  bendDepth: 0.7, bendCurve: 12, dispersion: 0, magnify: 0, light: 0,
  cursorLight: false, shadow: 0,
} satisfies GlassLayerOptions['optics']

export function OpticalNotificationLayer() {
  const glass = useOpticalLayerSettings('notification')
  if (!glass) return null
  return (
    <Suspense fallback={null}>
      <GlassLayer
        material="clear"
        backdrop=".ds-toast-stack"
        tint={glass.tint}
        blur={Math.min(10.25, glass.blur + 3)}
        swell={false}
        pull={false}
        live={false}
        optics={TOAST_OPTICS}
      />
    </Suspense>
  )
}
