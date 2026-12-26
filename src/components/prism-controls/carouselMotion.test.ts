import { describe, expect, it } from 'vitest'
import { stepSpring } from '../../vendor/liquid-glass-source/engine'
import { carouselSwipeDelta, carouselTabDelta, carouselWheelStep } from './carouselMotion'

describe('carousel physical navigation', () => {
  it('maps tab arrows to physical direction in LTR and RTL', () => {
    expect(carouselTabDelta('ArrowRight', 'ltr')).toBe(1)
    expect(carouselTabDelta('ArrowLeft', 'ltr')).toBe(-1)
    expect(carouselTabDelta('ArrowRight', 'rtl')).toBe(-1)
    expect(carouselTabDelta('ArrowLeft', 'rtl')).toBe(1)
    expect(carouselTabDelta('Home', 'rtl')).toBe(0)
  })

  it('commits a deliberate drag or a short fast flick, with RTL reversed', () => {
    expect(carouselSwipeDelta(-48, 4, -0.1, 'ltr')).toBe(1)
    expect(carouselSwipeDelta(48, 4, 0.1, 'rtl')).toBe(1)
    expect(carouselSwipeDelta(-14, 2, -0.7, 'ltr')).toBe(1)
    expect(carouselSwipeDelta(14, 2, 0.7, 'rtl')).toBe(1)
  })

  it('does not commit vertical gestures, short slow movement, or a canceled gesture', () => {
    expect(carouselSwipeDelta(-30, 36, -1.2, 'ltr')).toBe(0)
    expect(carouselSwipeDelta(-20, 2, -0.2, 'ltr')).toBe(0)
    expect(carouselSwipeDelta(0, 0, 0, 'ltr')).toBe(0)
  })

  it('returns a released drag to center with the shared critically damped spring', () => {
    const offset = { x: -80, v: -500 }
    let moving = true
    for (let frame = 0; frame < 120 && moving; frame++) {
      moving = stepSpring(offset, 0, { omega: 18.5, zeta: 1 }, 1 / 60)
    }
    expect(moving).toBe(false)
    expect(offset).toEqual({ x: 0, v: 0 })
  })
})

describe('carousel horizontal trackpad burst', () => {
  it('accumulates actual horizontal pixels, consumes one page and leaves vertical motion alone', () => {
    const initial = { distance: 0, lastAt: -Infinity, consumed: false }
    const first = carouselWheelStep(initial, 20, 2, 0, 0, 300, 'ltr')
    expect(first).toMatchObject({horizontal:true,delta:0})
    const next = carouselWheelStep(first.state, 25, 1, 0, 30, 300, 'ltr')
    expect(next.delta).toBe(1)
    const trailing = carouselWheelStep(next.state, 90, 0, 0, 80, 300, 'ltr')
    expect(trailing.delta).toBe(0)
    expect(carouselWheelStep(trailing.state, 48, 0, 0, 300, 300, 'rtl').delta).toBe(-1)
    expect(carouselWheelStep(trailing.state, 4, 40, 0, 90, 300, 'ltr').horizontal).toBe(false)
    expect(carouselWheelStep(initial, -3, 0, 1, 0, 300, 'ltr').delta).toBe(-1)
  })
})
