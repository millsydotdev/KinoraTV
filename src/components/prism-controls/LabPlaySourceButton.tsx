import { lazy, Suspense, type ComponentType } from 'react'
import type { ButtonProps } from '../design-system/Button'
import type { GlassLayerProps } from '../../vendor/liquid-glass-source/glass-layer'
import { useOpticalLayerSettings } from '../OpticalSearchLayer'
import { PrismButton } from './PrismControls'

// Optical composition adapted from bilalgursen/liquid-glass, GlassButton (MIT),
// pinned upstream 38ed8b9b. See vendor/liquid-glass-source/LICENSE.upstream; no UI SDK.
const GlassLayer = lazy<ComponentType<GlassLayerProps>>(() =>
  import('../../vendor/liquid-glass-source/glass-layer').then(
    module => ({ default: module.GlassLayer }),
    () => ({ default: () => null }),
  ),
)

/** Lab-only: native Button still owns every action, focus and disabled state. */
export function LabPlaySourceButton({ sourceOptics, ...props }: ButtonProps & { sourceOptics: boolean }) {
  const glass = useOpticalLayerSettings('playbackControls')
  const optical = sourceOptics && glass && !props.disabled && !props.loading
  return (
    <PrismButton
      {...props}
      data-prism-role="playbackControls"
      data-lab-source-play={sourceOptics ? '' : undefined}
      data-glass-host={optical ? '' : undefined}
      decoration={optical && glass ? (
        <Suspense fallback={null}>
          <GlassLayer
            material="clear"
            surface="liquid"
            backdrop=".kp-lab-optical-stage"
            tint={glass.tint}
            blur={glass.blur}
            // Actual upstream fixed-surface press glow; no painted targets outside
            // the native 134×64 button and no second pointer-pull owner.
            swell={false}
            flash={1}
            pull={false}
            live={false}
          />
        </Suspense>
      ) : undefined}
    />
  )
}
