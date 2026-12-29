/** Static first-party controls have no dependency on hover. Only an opted-in
 * owner with a resolved Full material and a bounded pixel workload may use
 * the touch route. The owner still checks scene, dimensions and paint on
 * every publication. This policy does not admit interactive DOM filters. */
export function controlFallbackMedia(staticFace: boolean) {
  const accessibility = '(forced-colors: active), (prefers-contrast: more), (prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce)'
  const pointer = staticFace
    ? '(hover: none) and (resolution > 2dppx), (pointer: coarse) and (resolution > 2dppx)'
    : '(hover: none), (pointer: coarse)'
  return accessibility + ', ' + pointer
}
