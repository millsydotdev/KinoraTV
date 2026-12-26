export type CarouselDirection = 'ltr' | 'rtl'

const SWIPE_DISTANCE_PX = 48
const FLICK_DISTANCE_PX = 12
const FLICK_VELOCITY_PX_PER_MS = 0.65

/** Physical arrow-key movement through a horizontally laid out tablist. */
export function carouselTabDelta(key: string, direction: CarouselDirection): -1 | 0 | 1 {
  if (key === 'ArrowRight') return direction === 'rtl' ? -1 : 1
  if (key === 'ArrowLeft') return direction === 'rtl' ? 1 : -1
  return 0
}

/** Converts a completed horizontal drag into the next logical slide step. */
export function carouselSwipeDelta(dx: number, dy: number, velocityX: number, direction: CarouselDirection): -1 | 0 | 1 {
  if (Math.abs(dx) <= Math.abs(dy)) return 0
  const travelled = Math.abs(dx) >= SWIPE_DISTANCE_PX
  const flicked = Math.abs(dx) >= FLICK_DISTANCE_PX && Math.abs(velocityX) >= FLICK_VELOCITY_PX_PER_MS
  if (!travelled && !flicked) return 0
  const physicalStep = dx < 0 ? 1 : -1
  return direction === 'rtl' ? (physicalStep === 1 ? -1 : 1) : physicalStep
}

/** All physical navigation and mirrored geometry use the exact effective
 * stage direction, including an explicit CSS override of semantic dir. */
export function carouselDirection(node: HTMLElement): CarouselDirection {
  const owner = node.closest<HTMLElement>('.kp-carousel-reference-stage') ?? node
  const effective = getComputedStyle(owner).direction
  if (effective === 'ltr' || effective === 'rtl') return effective
  const explicit = owner.closest('[dir]')?.getAttribute('dir')?.toLowerCase()
  return explicit === 'rtl' ? 'rtl' : 'ltr'
}

export type CarouselWheelState = { distance: number; lastAt: number; consumed: boolean }

/** One completed horizontal trackpad burst selects at most one logical page.
 * Native vertical scroll and browser zoom are never assigned to the carousel. */
export function carouselWheelStep(previous: CarouselWheelState, dx: number, dy: number, mode: number,
  now: number, width: number, direction: CarouselDirection): { state: CarouselWheelState; horizontal: boolean; delta: -1 | 0 | 1 } {
  const reset = { distance: 0, lastAt: now, consumed: false }
  if (![dx, dy, now, width].every(Number.isFinite) || width <= 0 || ![0, 1, 2].includes(mode) ||
      dx === 0 || Math.abs(dx) <= Math.abs(dy)) return { state: reset, horizontal: false, delta: 0 }
  const base = now - previous.lastAt > 180 || now < previous.lastAt ? reset : previous
  const scale = mode === 1 ? 16 : mode === 2 ? width : 1
  const distance = base.distance + dx * scale
  if (base.consumed || Math.abs(distance) < 44) return { state: { distance, lastAt: now, consumed: base.consumed }, horizontal: true, delta: 0 }
  const delta = distance > 0 ? 1 : -1
  return { state: { distance, lastAt: now, consumed: true }, horizontal: true, delta: direction === 'rtl' ? (delta === 1 ? -1 : 1) : delta }
}
