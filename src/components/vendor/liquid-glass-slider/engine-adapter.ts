/**
 * Narrow engine adapter copied from the upstream Liquid Glass source at
 * src/components/liquid-glass/engine.ts: stepSpring (line 390), LIGHT (line 574),
 * and HANDED_ON (line 736). The component renderer uses no other engine API.
 * This subset is preserved under the upstream MIT license in LICENSE.
 */
export type Spring = { x: number; v: number }

export function stepSpring(s: Spring, target: number, { omega, zeta }: { omega: number; zeta: number }, dt: number) {
  const d = s.x - target
  if (zeta > 0.9995) {
    const b = s.v + omega * d
    const e = Math.exp(-omega * dt)
    s.x = target + (d + b * dt) * e
    s.v = (s.v - omega * b * dt) * e
  } else {
    const wd = omega * Math.sqrt(1 - zeta * zeta)
    const b = (s.v + zeta * omega * d) / wd
    const e = Math.exp(-zeta * omega * dt)
    const cos = Math.cos(wd * dt)
    const sin = Math.sin(wd * dt)
    const x = (d * cos + b * sin) * e
    s.x = target + x
    s.v = e * wd * (b * cos - d * sin) - zeta * omega * x
  }
  const scale = Math.max(1, Math.abs(target))
  const settled = Math.abs(s.x - target) < 5e-4 * scale && Math.abs(s.v) < 0.005 * scale
  if (settled) {
    s.x = target
    s.v = 0
  }
  return !settled
}

/** Source attribution retained from the upstream engine: Glass HQ `liquid-glass` 0.0.2, MIT. */
export const LIGHT = {
  on: true,
  strength: 0.3,
  strengthDark: 0.16,
  press: 1,
  size: 0.9,
  sizeMin: 36,
  sizeMax: 180,
  rise: 0.24,
  riseBounce: 0.2,
  fade: 0.42,
} as const

/** Presses handed on by a surface-opening control are not direct pointer presses. */
export const HANDED_ON = new WeakSet<Event>()
