import type { GlassLayerProps } from '../../vendor/liquid-glass-source/glass-layer'

/** The pinned GlassButton clear demo passes tint={0} and lets GlassLayer own
 * its stock hover/press response. Keep the comparison fixture free of extra
 * optical tuning so the renderer defaults remain authoritative. */
export function playSourceLayerProps(backdrop: string): Pick<GlassLayerProps, 'material' | 'surface' | 'tint' | 'backdrop'> {
  return { material: 'clear', surface: 'liquid', tint: 0, backdrop }
}
