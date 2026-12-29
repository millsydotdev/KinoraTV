export type CarouselBendChange = 'content' | 'layout' | 'appearance' | 'pointer' | 'spring'

/** Content/layout/theme changes stale the owned face rasters; pointer and spring frames only move the map. */
export function carouselBendNeedsSnapshot(change: CarouselBendChange): boolean {
  return change === 'content' || change === 'layout' || change === 'appearance'
}

/** Reduced motion suppresses autonomous spring progression, while direct pointer tracking stays attached to the hand. */
export function carouselBendMayDraw(change: CarouselBendChange, reducedMotion: boolean): boolean {
  return change !== 'spring' || !reducedMotion
}

/** Limit a single Lab edge backing buffer to a bounded real readback.
 * CSS dimensions are fractional; the returned integer dimensions are the
 * exact backing pixel extents supplied separately to the projection. */
export function carouselBendBacking(cssWidth: number, cssHeight: number, ratio: number): {width:number;height:number} | null {
  if (![cssWidth,cssHeight,ratio].every(Number.isFinite) || cssWidth <= 0 || cssHeight <= 0 || ratio <= 0 || ratio > 2) return null
  const width = Math.max(2, Math.ceil(cssWidth * ratio)), height = Math.max(2, Math.ceil(cssHeight * ratio))
  return width <= 2048 && height <= 2048 && width * height <= 1_048_576 ? {width,height} : null
}

/** Only an exact actual RGBA readback with at least one painted alpha pixel
 * can admit a Lab optical edge. RGB bytes in a transparent image don't count. */
export function carouselBendHasInk(bytes: Uint8Array, width: number, height: number): boolean {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || bytes.length !== width * height * 4) return false
  for (let i = 3; i < bytes.length; i += 4) if (bytes[i]! > 0) return true
  return false
}
