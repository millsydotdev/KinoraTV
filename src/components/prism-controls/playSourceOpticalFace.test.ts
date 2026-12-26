import { describe, expect, it } from 'vitest'
import { playSourceOpticalFace,PLAY_SOURCE_OPTICS,PLAY_FIXED_PRESS_LIFT,PLAY_PRESS_FLASH } from './playSourceOpticalFace'
import { boundedFixedPressLift,fixedOpticalPressScale,fixedPressTransmission,fixedPressShoulder } from '../../vendor/liquid-glass-source/fixed-press-lift'
describe('source Play optical role mapping', () => {
  it('uses bounded visual-only lens growth and keeps the measured safe glow share',()=>{
    const lift=boundedFixedPressLift(PLAY_FIXED_PRESS_LIFT,false)
    expect(lift).toBe(.075)
    expect(boundedFixedPressLift(PLAY_FIXED_PRESS_LIFT,true)).toBe(0)
    expect(boundedFixedPressLift(NaN,false)).toBe(0)
    expect(boundedFixedPressLift(.5,false)).toBe(.08)
    expect(fixedOpticalPressScale(lift,0,1.1)).toBe(1)
    expect(fixedOpticalPressScale(lift,1,1.1)).toBeCloseTo(1.075)
    expect(fixedOpticalPressScale(lift,1.15,1.02)).toBeCloseTo(1.02)
    expect(fixedOpticalPressScale(lift,-.1,1.1)).toBe(1)
    expect(PLAY_PRESS_FLASH).toBe(.22)
    expect(PLAY_SOURCE_OPTICS.pointerLight).toBe(false)
    expect(PLAY_SOURCE_OPTICS.borderColor).toBe('var(--text-primary)')
    expect(PLAY_SOURCE_OPTICS.dark?.borderColor).toBe('var(--text-primary)')
  })
  it('reduces only the held own tint/frost without changing the native lift or flash',()=>{
    const amount=PLAY_SOURCE_OPTICS.pressTransmission!
    expect(fixedPressTransmission(amount,0)).toBe(1)
    expect(fixedPressTransmission(amount,.5)).toBeCloseTo(.84)
    expect(fixedPressTransmission(amount,1)).toBeCloseTo(.68)
    expect(fixedPressTransmission(amount,2)).toBeCloseTo(.68)
    expect(fixedPressTransmission(amount,NaN)).toBe(1)
    expect(fixedPressTransmission(NaN,1)).toBe(1)
    expect(fixedPressTransmission(1,1)).toBeCloseTo(.55)
    expect(fixedPressTransmission(-1,1)).toBe(1)
    expect(fixedPressTransmission(0,1)).toBe(1)
    expect(PLAY_SOURCE_OPTICS.bendDepth).toBeGreaterThan(1)
    expect(PLAY_SOURCE_OPTICS.shadowOffset).toBeGreaterThan(1)
  })
  it('uses the actual held spring only for bounded edge refraction, darkening and clarity while leaving unqualified or resting optics exact',()=>{
    const input=PLAY_SOURCE_OPTICS.pressShoulder!
    const identity={refraction:1,innerShade:1,rimBlur:1}
    expect(fixedPressShoulder(input,0,true)).toEqual(identity)
    expect(fixedPressShoulder(input,1,false)).toEqual(identity)
    expect(fixedPressShoulder(input,NaN,true)).toEqual(identity)
    expect(fixedPressShoulder(undefined,1,true)).toEqual(identity)
    expect(fixedPressShoulder({refraction:-1,innerShade:NaN,rimClarity:Infinity},1,true)).toEqual(identity)
    const half=fixedPressShoulder(input,.5,true),full=fixedPressShoulder(input,1,true)
    expect(half.refraction).toBeCloseTo(1.17)
    expect(half.innerShade).toBeCloseTo(1.14)
    expect(half.rimBlur).toBeCloseTo(.89)
    expect(full.refraction).toBeCloseTo(1.34)
    expect(full.innerShade).toBeCloseTo(1.28)
    expect(full.rimBlur).toBeCloseTo(.78)
    expect(fixedPressShoulder(input,2,true)).toEqual(full)
    const capped=fixedPressShoulder({refraction:9,innerShade:9,rimClarity:9},1,true)
    expect(capped.refraction).toBeCloseTo(1.4)
    expect(capped.innerShade).toBeCloseTo(1.35)
    expect(capped.rimBlur).toBeCloseTo(.7)
    // Positive optical lift never exceeds the independent 6px-per-side
    // renderer cap, including longer labels with a smaller proportional cap.
    expect(fixedOpticalPressScale(PLAY_FIXED_PRESS_LIFT,1,1+12/300)).toBeCloseTo(1.04)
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
