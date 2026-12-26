import { lazy, Suspense, type ComponentType } from 'react'
import type { GlassLayerProps } from '../vendor/liquid-glass-source/glass-layer'
import { useOpticalLayerSettings } from './OpticalSearchLayer'

const GlassLayer = lazy<ComponentType<GlassLayerProps>>(() =>
  import('../vendor/liquid-glass-source/glass-layer').then(
    (module) => ({ default: module.GlassLayer }),
    // Preserve the host's Appearance-backed CSS fallback if this optional chunk fails.
    () => ({ default: () => null }),
  ),
)

// Upstream GlassToast's actual optical frame/frost settings, with eligibility and tint/blur
// still owned by Kinora's Appearance resolver. The host continues to own all actions/ARIA.
const TOAST_OPTICS = {
  bendMode: 'radial',
  frame: true,
  borderColor: '#000000',
  borderAlpha: 0,
  borderWidth: 0.3,
  frostMix: 0.89,
  frostEdge: 1.15,
  saturation: 1.5,
  refraction: 1,
  bendDepth: 0.7,
  bendCurve: 12,
  dispersion: 0,
  magnify: 0,
  light: 0,
  cursorLight: false,
  shadow: 0,
} satisfies NonNullable<GlassLayerProps['optics']>

/** Isolated candidate layer only. It does not own notification timing or interaction. */
export function OpticalNotificationLayer({ standard = false }: { standard?: boolean }) {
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
        // Cap the wide pointer glow to keep Undo legible on dark glass.
        // GLOW.stack (3) times this share still admits GLOW.select (0.45)
        // for a focused choice. A zero share also cancels keyboard light.
        flash={standard ? 0.15 : 0}
        pull={false}
        live={false}
        optics={TOAST_OPTICS}
      />
    </Suspense>
  )
}
