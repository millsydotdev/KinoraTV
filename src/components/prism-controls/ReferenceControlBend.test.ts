import { describe, expect, it } from 'vitest'
import { referenceRimMap, admitReferenceBendWidth, resolveReferenceControlPolicy, type ReferencePolicyInput } from './ReferenceControlBend'

describe('first-party reference control rim vectors', () => {
  it('is bounded, neutral in the face centre, and mirrored at the two edges', () => {
    const field = referenceRimMap(80,32,16,8)!
    expect([field.width,field.height,field.data.length]).toEqual([80,32,80*32*4])
    const pixel = (x:number,y:number) => Array.from(field.data.slice((y*field.width+x)*4,(y*field.width+x)*4+4))
    expect(pixel(40,16)).toEqual([128,128,128,255])
    expect(pixel(4,16)[0]).toBeLessThan(128)
    expect(pixel(75,16)[0]).toBeGreaterThan(128)
    expect(pixel(4,16)[0]!+pixel(75,16)[0]!).toBeCloseTo(255,0)
    expect(pixel(0,0)).toEqual([128,128,128,255])
  })
  it('refuses invalid geometry and bounds allocation for a long input', () => {
    expect(referenceRimMap(Number.NaN,22,6,4)).toBeNull()
    expect(referenceRimMap(5000,22,6,4)).toBeNull()
    expect(referenceRimMap(80,32,16,0)).toBeNull()
    const field=referenceRimMap(1024,48,24,8)!
    expect(field.width).toBe(256)
    expect(field.height).toBe(12)
    expect(field.data.length).toBe(256*12*4)
  })
})

const full: ReferencePolicyInput = {
  roleTier: 'full', roleFilter: 'saturate(1.4) blur(8px)', style: 'optical', capability: 'backdrop',
  transparency: 'full', accessibilityFallback: 'inactive', mode: 'desktop', motion: 'refined',
  systemBlocked: false, coarse: false, filterSupported: true, displacementSupported: true,
}
describe('explicit local reference material authority', () => {
  it('admits exact role, caps source filter and refuses missing/invalid authority', () => {
    expect(resolveReferenceControlPolicy(full)).toEqual({
      backdrop: true, displacement: true, motion: true, fallbackFilter:'blur(3.5px) saturate(1.4)', opticalFilter:'blur(3.5px) saturate(1.4)',
    })
    for (const patch of [
      {roleTier:''},{roleTier:'solid'},{roleTier:'lightweight'},{roleFilter:''},{roleFilter:'none'},
      {roleFilter:'blur(8px)'},{roleFilter:'saturate(1) blur(0px)'},{capability:undefined},{capability:'unsupported'},
      {transparency:undefined},{accessibilityFallback:undefined},{accessibilityFallback:'active'},
      {motion:'reduce'},{systemBlocked:true},{filterSupported:false},{style:'solid'},{mode:undefined},{mode:'unknown'},{mode:'tv'},
    ]) {
      const result=resolveReferenceControlPolicy({...full,...patch})
      expect(result.backdrop,JSON.stringify(patch)).toBe(false)
      expect(result.displacement).toBe(false)
      expect(result.fallbackFilter).toBe('none')
    }
  })
  it('allows only bounded balanced fallback; coarse and unsupported displacement never admit a lens', () => {
    const balanced=resolveReferenceControlPolicy({...full,roleTier:'balanced',roleFilter:'saturate(1.2) blur(2px)'})
    expect(balanced).toMatchObject({backdrop:true, displacement:false, fallbackFilter:'blur(2px) saturate(1.2)'})
    for(const patch of [{coarse:true},{displacementSupported:false}]) {
      expect(resolveReferenceControlPolicy({...full,...patch})).toMatchObject({backdrop:true,displacement:false})
    }
  })
})

it('retires a measured map while the painted face is between old and new retreat widths',()=>{
  expect(admitReferenceBendWidth(288,228)).toBeNull()
  expect(admitReferenceBendWidth(241.5,228)).toBeNull()
  expect(admitReferenceBendWidth(228.1,228)).toBe(228.1)
  expect(admitReferenceBendWidth(228.5,228)).toBeNull()
  expect(admitReferenceBendWidth(NaN,228)).toBeNull()
})
