import { describe, expect, it } from 'vitest'
import { softMotionBoundary, stepNativeSpring, type NativeSpring } from './prismNativeMotion'

describe('first-party control motion', () => {
  it('softly compresses overscroll symmetrically and remains bounded', () => {
    expect(softMotionBoundary(0, 3)).toBe(0)
    expect(softMotionBoundary(2, 3)).toBeCloseTo(-softMotionBoundary(-2, 3))
    expect(softMotionBoundary(1e6, 3)).toBeLessThan(3)
    expect(softMotionBoundary(-1e6, 3)).toBeGreaterThan(-3)
    expect(softMotionBoundary(4, 0)).toBe(0)
  })

  it('settles a damped spring at its target without unbounded frame integration', () => {
    const state: NativeSpring = { x: 80, v: 0 }
    let moving = true
    for (let i = 0; i < 240 && moving; i += 1) moving = stepNativeSpring(state, 0, { omega: 18.5, zeta: 1 }, 1 / 60)
    expect(moving).toBe(false)
    expect(state).toEqual({ x: 0, v: 0 })
  })

  it('clamps a delayed frame and rejects invalid spring parameters safely', () => {
    const state: NativeSpring = { x: 4, v: 0 }
    expect(stepNativeSpring(state, 0, { omega: 18.5, zeta: 1 }, 10)).toBe(true)
    expect(Number.isFinite(state.x)).toBe(true)
    expect(stepNativeSpring(state, 0, { omega: Number.NaN, zeta: 1 }, 1 / 60)).toBe(false)
    expect(state).toEqual({ x: 0, v: 0 })
  })
})
