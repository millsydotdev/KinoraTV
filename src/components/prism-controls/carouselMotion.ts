export type CarouselDirection = 'ltr' | 'rtl'

const SWIPE_DISTANCE_PX = 48
const FLICK_DISTANCE_PX = 12
const FLICK_VELOCITY_PX_PER_MS = 0.65

/** Physical arrow-key movement through a horizontally laid out tablist. */
export function carouselTabDelta(key: string, direction: CarouselDirection, orientation: 'horizontal' | 'vertical' = 'horizontal'): -1 | 0 | 1 {
  if (orientation === 'vertical') {
    if (key === 'ArrowDown') return 1
    if (key === 'ArrowUp') return -1
    return 0
  }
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

export type DragPoint = { at: number; x: number }

/** Estimate release speed from recent events only. A stationary hold must
 * dissipate the energy from the earlier part of a long drag. */
export function carouselReleaseSpeed(samples: readonly DragPoint[], now: number) {
  const last = samples.at(-1)
  if (!last || now < last.at || now - last.at > 40) return 0
  // Estimate the tangent at release. Project displacement onto a
  // time basis, then account for curvature when there is enough data.
  let count = 0, t2 = 0, t3 = 0, t4 = 0, xt = 0, xt2 = 0
  for (let i = samples.length - 2; i >= 0; i--) {
    const sample = samples[i]!
    const t = sample.at - last.at
    if (t < -70) break
    if (!(t < 0) || !Number.isFinite(sample.x)) continue
    const x = sample.x - last.x
    count++
    t2 += t*t
    t3 += t*t*t
    t4 += t*t*t*t
    xt += x*t
    xt2 += x*t*t
  }
  if (!t2) return 0
  const independent = t4 - t3*t3/t2
  const curvature = count >= 3 && independent > t4*1e-6 ? (xt2 - xt*t3/t2)/independent : 0
  const velocity = (xt - curvature*t3)/t2
  return Number.isFinite(velocity) ? Math.max(-8, Math.min(8, velocity)) : 0
}

/** The three mounted faces can hand off to either immediate neighbour.
 * A reversing flick before crossing the next centre returns to the origin. */
export function carouselDestination(offset: number, speed: number, pitch: number, direction: CarouselDirection) {
  if (!(pitch > 0) || ![offset,speed,pitch].every(Number.isFinite)) return 0
  const axis = direction === 'ltr' ? -1 : 1
  const moving = Math.abs(speed) >= .5
  if (moving && offset * speed < 0) return 0
  if (!moving && Math.abs(offset) <= pitch / 2) return 0
  return axis * Math.sign(moving ? speed : offset)
}
