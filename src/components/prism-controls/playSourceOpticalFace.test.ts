import { describe, expect, it } from 'vitest'
import { playSourceOpticalFace } from './playSourceOpticalFace'
describe('source Play optical role mapping', () => {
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
