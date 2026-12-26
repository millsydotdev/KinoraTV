import { lazy, Suspense, type ComponentType } from 'react'
import type { ButtonProps } from '../design-system/Button'
import type { GlassLayerProps } from '../../vendor/liquid-glass-source/glass-layer'
import { useOpticalLayerSettings } from '../OpticalSearchLayer'
import { PrismButton } from './PrismControls'
import { playSourceOpticalFace } from './playSourceOpticalFace'
import './labPlaySourceButton.css'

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
  const face = glass ? playSourceOpticalFace(glass.tint, glass.blur) : null
  return (
    <PrismButton
      {...props}
      data-prism-role="playbackControls"
      data-lab-source-play={sourceOptics ? '' : undefined}
      data-glass-host={optical ? '' : undefined}
      decoration={optical && face ? (
        <Suspense fallback={null}>
          <GlassLayer
            material="clear"
            surface="liquid"
            backdrop=".kp-lab-optical-stage"
            tint={face.tint}
            blur={face.blur}
            // Bounded nonzero real fixed-surface press glow; no painted targets outside
            // the native button and no second pointer-pull owner.
            swell={false}
            flash={.24}
            optics={{ pointerLight: false, rim: .78, inner: .48, reflection: .68, caustic: .55 }}
            pull={false}
            live={false}
          />
        </Suspense>
      ) : undefined}
    />
  )
}
