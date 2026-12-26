import { describe, expect, it } from 'vitest'
import { contrast } from '../lib/theme'
import { resolveSliderOpticalLens, resolveSliderOpticalPalette } from './sliderOpticalFinish'

const light={surface:'#e7e9ee',track:'#e7e1d8',accent:'#087d76',text:'#17202c',thumb:'#087d76'}
const dark={surface:'#20242a',track:'#28303e',accent:'#06b6d4',text:'#f1f3f6',thumb:'#06b6d4'}
describe('Slider role-based satin optics',()=>{
  it('keeps role-based progress, a near-neutral thumb and a distinguishable empty rail',()=>{
    for(const roles of [light,dark]) {
      const result=resolveSliderOpticalPalette(roles)!
      expect(result).not.toBeNull()
      expect(result.accent).toBe(roles.accent)
      expect(contrast(result.track,roles.surface)).toBeGreaterThanOrEqual(3)
      expect(contrast(result.frostCenter,roles.thumb)).toBeGreaterThan(1.6)
      expect(result.shoulderPx).toBeGreaterThan(0)
      expect(contrast(result.frostEdge,result.frostCenter)).toBeGreaterThan(3)
    }
  })
  it('responds to actual slider and material appearance, and leaves invalid roles native',()=>{
    const first=resolveSliderOpticalPalette(light)!
    const alternate=resolveSliderOpticalPalette({...light,accent:'#e50914',thumb:'#e50914'})!
    expect(alternate.accent).toBe('#e50914')
    expect(alternate.frostCenter).not.toBe(first.frostCenter)
    expect(resolveSliderOpticalPalette({...light,text:'invalid'})).toBeNull()
    expect(resolveSliderOpticalPalette({...light,text:light.surface,track:light.surface})).toBeNull()
  })
  it('keeps a continuous real spring lens and reserves shadow space through press/release',()=>{
    const frame=(press:number,fraction=.4,rtl=false,width=448)=>resolveSliderOpticalLens({width,fraction,rtl,press,frostAmount:.96,frostBlur:4,shoulderPx:.65})
    const rest=frame(0),mid=frame(.5),held=frame(1)
    expect(rest.frost).toBe(.96)
    expect(mid.frost).toBeCloseTo(.48)
    expect(held.frost).toBe(0)
    expect(held.hx).toBeGreaterThan(mid.hx)
    expect(mid.hx).toBeGreaterThan(rest.hx)
    expect(held.shadowOpacity).toBeGreaterThan(rest.shadowOpacity)
    expect(held.refract).toBeGreaterThan(rest.refract)
    for(const width of [44,120,448])for(const f of [0,.4,1])for(const press of [-.12,0,.5,1,1.15]){
      const l=frame(press,f,false,width),r=frame(press,f,true,width)
      expect(l.hy*(12/32)).toBeLessThanOrEqual(17.00001)
      expect((l.x-l.hx)*(12/32)).toBeGreaterThanOrEqual(1.99999)
      expect((l.x+l.hx)*(12/32)).toBeLessThanOrEqual(width-1.99999)
      expect((l.x+r.x)*(12/32)).toBeCloseTo(width)
      expect(l.frostShoulder*(12/32)).toBeLessThanOrEqual(.650001)
    }
  })
})
