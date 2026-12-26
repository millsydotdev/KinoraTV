import { describe, expect, it } from 'vitest'
import { resolveSettingSwitchFace } from './settingSwitchOpticalFace'
import { pressedLens } from '../vendor/liquid-glass-slider/physics'
const luminance=(value:string)=>{
  const rgb=[1,3,5].map(i=>Number.parseInt(value.slice(i,i+2),16)/255)
  const linear=(c:number)=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4
  return .2126*linear(rgb[0]!)+.7152*linear(rgb[1]!)+.0722*linear(rgb[2]!)
}
const contrast=(a:string,b:string)=>(Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05)
describe('first-party optical setting switch face',()=>{
  const ocean={track:'#1e2336',accent:'#06b6d4',text:'#f1f5f9',surface:'#171b2a',tint:.60}
  it('keeps a pearl off face and a contrast-admitted on shoulder on the actual Ocean palette',()=>{
    const off=resolveSettingSwitchFace({...ocean,position:0})
    const on=resolveSettingSwitchFace({...ocean,position:1})
    expect(luminance(off.center)).toBeGreaterThan(.82)
    expect(luminance(on.center)).toBeGreaterThan(.82)
    expect(contrast(off.center,ocean.track)).toBeGreaterThan(3)
    expect(luminance(off.edge)).toBeGreaterThan(.5)
    expect(contrast(on.edge,ocean.accent)).toBeGreaterThan(3.4)
    expect(luminance(on.edge)).toBeLessThan(.08)
  })
  it('retains the neutral face on pale light surfaces and chooses a dark edge for legibility',()=>{
    const track='#dce2e7'
    const face=resolveSettingSwitchFace({track,accent:'#e50914',text:'#19212e',surface:'#f4f6fb',position:0,tint:.8})
    expect(luminance(face.center)).toBeGreaterThan(.82)
    expect(contrast(face.edge,track)).toBeGreaterThan(3.4)
  })
  it('keeps material response bounded while preserving the original real clear press morph',()=>{
    const minimum=resolveSettingSwitchFace({...ocean,position:.5,tint:0})
    const maximum=resolveSettingSwitchFace({...ocean,position:.5,tint:1})
    expect(minimum.frostAtRest).toBe(.94)
    expect(maximum.frostAtRest).toBeCloseTo(.99)
    const rest={w:81,h:51},lens={w:97.2,h:61.2}
    const released=pressedLens(0,rest,lens,minimum.frostAtRest)
    const pressed=pressedLens(1,rest,lens,minimum.frostAtRest)
    expect(released.frost).toBe(.94)
    expect(pressed.frost).toBe(0)
    expect(pressed.refract).toBeGreaterThan(released.refract)
    expect(pressed.hx).toBeGreaterThan(released.hx)
  })
})

it('contrast shoulder is real bounded lens width for bright resolved tracks, absent on dark tracks',()=>{
  const ocean=resolveSettingSwitchFace({track:'#28303e',accent:'#06b6d4',text:'#f1f3f6',surface:'#202632',position:1,tint:.8})
  const amber=resolveSettingSwitchFace({track:'#28303e',accent:'#e8a33a',text:'#f1f3f6',surface:'#202632',position:1,tint:.8})
  const light=resolveSettingSwitchFace({track:'#f0ede8',accent:'#06b6d4',text:'#17202c',surface:'#f9f8f6',position:0,tint:.8})
  const dark=resolveSettingSwitchFace({track:'#28303e',accent:'#06b6d4',text:'#f1f3f6',surface:'#202632',position:0,tint:.8})
  for(const sample of [ocean,amber,light])expect(sample.shoulderPx).toBeCloseTo(3.6)
  expect(dark.shoulderPx).toBe(0)
})
