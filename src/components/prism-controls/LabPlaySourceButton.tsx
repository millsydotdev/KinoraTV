import { lazy, Suspense, type ComponentType } from 'react'
import type { ButtonProps } from '../design-system/Button'
import type { GlassLayerProps } from '../../vendor/liquid-glass-source/glass-layer'
import { useOpticalLayerSettings } from '../OpticalSearchLayer'
import { PrismButton } from './PrismControls'
import { playSourceLayerProps } from './playSourceOpticalFace'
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
  // Match GlassButton's disabled state: keep its static material mounted and
  // let GlassLayer's native disabled guard suppress hover/press interaction.
  // Loading is a Kinora-only state with no pinned stock counterpart.
  const optical = sourceOptics && glass !== null && !props.loading
  return (
    <PrismButton
      {...props}
      data-prism-role="playbackControls"
      data-lab-source-play={sourceOptics ? '' : undefined}
      data-glass-host={optical ? '' : undefined}
      decoration={optical ? (
        <Suspense fallback={null}>
          <GlassLayer
            {...playSourceLayerProps('.kp-lab-optical-stage')}
            live={false}
          />
        </Suspense>
      ) : undefined}
    />
  )
}
