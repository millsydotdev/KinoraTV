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

import { carouselReleaseSpeed } from './carouselMotion'

it('estimates current speed independently of a decelerating finger’s earlier momentum',()=>{
  const curve=[-60,-40,-20,0].map(t=>({at:200+t,x:400+.025*t*t+.1*t}))
  expect(carouselReleaseSpeed(curve,200)).toBeCloseTo(.1,6)
  expect(carouselReleaseSpeed(curve,241)).toBe(0)
  expect(carouselReleaseSpeed([{at:0,x:0},{at:10,x:-35}],10)).toBe(-3.5)
  expect(carouselReleaseSpeed([{at:0,x:0},{at:1,x:35}],1)).toBe(8)
})
