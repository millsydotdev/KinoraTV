import { OpticalSettingSwitchLens } from './OpticalSettingSwitchLens'
import type { SceneRoleAdmission } from './PrismSceneDecoration'
import type { SettingSwitchLensState } from './PrismSettingSwitch'

/** The role owner aborts and synchronously commits retirement/replacement.
 * Key the actual renderer instance by the exact issued lease, never by its
 * numeric palette settings: an equal-value ABA must dispose the old canvas.
 * The native PrismSettingSwitch remains mounted and owns input/checked state. */
export function LabParitySwitchLens({ role, state }: { role: SceneRoleAdmission; state: SettingSwitchLensState }) {
  if (role.signal.aborted || !role.isCurrent()) return null
  return <OpticalSettingSwitchLens key={role.revision} {...state}
    tint={Math.min(.86,.60+.0026*role.opacity)} blur={Math.min(8,role.blur*3.5/18)} />
}
