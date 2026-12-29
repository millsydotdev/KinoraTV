/** Small first-party motion primitives for controls outside the vendor demo. */
export type NativeSpring = { x: number; v: number }
export type NativeSpringTuning = { omega: number; zeta: number }

/** Integrate a damped spring with bounded fixed substeps for frame stability. */
export function stepNativeSpring(state: NativeSpring, target: number, tuning: NativeSpringTuning, elapsed: number) {
  if (![state.x, state.v, target, tuning.omega, tuning.zeta].every(Number.isFinite) || tuning.omega <= 0 || tuning.zeta < 0) {
    state.x = Number.isFinite(target) ? target : 0
    state.v = 0
    return false
  }
  const duration = Math.min(0.12, Math.max(0, Number.isFinite(elapsed) ? elapsed : 0))
  const steps = Math.max(1, Math.ceil(duration * 120))
  const dt = duration / steps
  for (let i = 0; i < steps; i += 1) {
    const acceleration = tuning.omega * tuning.omega * (target - state.x) - 2 * tuning.zeta * tuning.omega * state.v
    state.v += acceleration * dt
    state.x += state.v * dt
  }
  const positionEpsilon = 0.0005 * Math.max(1, Math.abs(target))
  const velocityEpsilon = 0.005 * Math.max(1, Math.abs(target))
  if (Math.abs(state.x - target) <= positionEpsilon && Math.abs(state.v) <= velocityEpsilon) {
    state.x = target
    state.v = 0
    return false
  }
  return true
}

/** Softly compress overscroll while retaining a finite asymptotic boundary. */
export function softMotionBoundary(offset: number, limit: number, resistance = 0.5) {
  if (!Number.isFinite(offset) || !Number.isFinite(limit) || !Number.isFinite(resistance) || limit <= 0 || resistance <= 0) return 0
  const magnitude = Math.abs(offset)
  const cap = limit * (1 - Number.EPSILON)
  const compressed = limit * -Math.expm1(-magnitude * resistance / limit)
  return Math.sign(offset) * Math.min(cap, compressed)
}
