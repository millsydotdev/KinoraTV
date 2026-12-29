import { PrismMaterialFace } from './prism-controls/PrismMaterialFace'
import type { PrismSceneOptions } from './prism-controls/PrismSceneDecoration'

/**
 * Paint-only toast material. The caller must explicitly supply a currently
 * owned scene and Appearance options; otherwise the toast keeps its native,
 * accessible CSS surface and controls.
 */
export function OpticalNotificationLayer({ optical }: { optical?: PrismSceneOptions }) {
  if (!optical?.scene) return null
  return <PrismMaterialFace surface="notification" optical={optical} />
}
