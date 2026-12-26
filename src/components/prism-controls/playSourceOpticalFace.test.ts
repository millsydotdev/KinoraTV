import { describe, expect, it } from 'vitest'
import { playSourceOpticalFace,PLAY_SOURCE_OPTICS,PLAY_FIXED_PRESS_LIFT,PLAY_PRESS_FLASH } from './playSourceOpticalFace'
import { boundedFixedPressLift,fixedOpticalPressScale } from '../../vendor/liquid-glass-source/fixed-press-lift'
describe('source Play optical role mapping', () => {
  it('uses bounded visual-only lens growth and keeps the measured safe glow share',()=>{
    const lift=boundedFixedPressLift(PLAY_FIXED_PRESS_LIFT,false)
    expect(lift).toBe(.055)
    expect(boundedFixedPressLift(PLAY_FIXED_PRESS_LIFT,true)).toBe(0)
    expect(boundedFixedPressLift(NaN,false)).toBe(0)
    expect(boundedFixedPressLift(.5,false)).toBe(.06)
    expect(fixedOpticalPressScale(lift,0,1.1)).toBe(1)
    expect(fixedOpticalPressScale(lift,1,1.1)).toBeCloseTo(1.055)
    expect(fixedOpticalPressScale(lift,1.15,1.02)).toBeCloseTo(1.02)
    expect(fixedOpticalPressScale(lift,-.1,1.1)).toBe(1)
    expect(PLAY_PRESS_FLASH).toBe(.24)
    expect(PLAY_SOURCE_OPTICS.pointerLight).toBe(false)
    expect(PLAY_SOURCE_OPTICS.borderColor).toBe('var(--text-primary)')
    expect(PLAY_SOURCE_OPTICS.dark?.borderColor).toBe('var(--text-primary)')
  })
  it('preserves the ordered Appearance signal within the clear range', () => {
    const low = playSourceOpticalFace(.60, 0), high = playSourceOpticalFace(.86, 8)
    const mid = playSourceOpticalFace(.73, 4)
    expect(low).toEqual({ tint: .02, blur: 0 })
    expect(high.tint).toBeCloseTo(.16)
    expect(high.blur).toBeCloseTo(1.2)
    expect(mid.tint).toBeGreaterThan(low.tint)
    expect(mid.tint).toBeLessThan(high.tint)
    expect(mid.blur).toBeGreaterThan(low.blur)
    expect(mid.blur).toBeLessThan(high.blur)
  })
  it('clamps extreme or missing values without selecting a new role', () => {
    expect(playSourceOpticalFace(-1,-1)).toEqual({ tint:.02, blur:0 })
    expect(playSourceOpticalFace(2,99)).toEqual({ tint:.16, blur:1.2 })
    expect(playSourceOpticalFace(NaN,Infinity)).toEqual({ tint:.09, blur:.6 })
  })
})
