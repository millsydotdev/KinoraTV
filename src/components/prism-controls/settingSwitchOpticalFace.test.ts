import { describe, expect, it } from 'vitest'
import { resolveSettingSwitchFace, drawSettingSwitchRailSheen, resolveSettingSwitchLens, resolveSettingSwitchOptics } from './settingSwitchOpticalFace'
import { resolveAppearance } from '../../lib/theme'
import { pressedLens, sliderOptics } from '../vendor/liquid-glass-slider/physics'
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
    expect(minimum.frostAtRest).toBe(.97)
    expect(maximum.frostAtRest).toBeCloseTo(.995)
    const rest={w:81,h:51},lens={w:97.2,h:61.2}
    const released=pressedLens(0,rest,lens,minimum.frostAtRest)
    const pressed=pressedLens(1,rest,lens,minimum.frostAtRest)
    expect(released.frost).toBe(.97)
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

it('keeps convex press optics without borrowing broad hero-slider shadows and rim',()=>{
  const optics=resolveSettingSwitchOptics(9,.5)
  const rest={w:81,h:51},glass={w:97.2,h:61.2}
  const raised=pressedLens(1,rest,glass,.98,optics)
  const hero=pressedLens(1,rest,glass,.98,sliderOptics)
  expect(raised.frost).toBe(0)
  expect([raised.hx,raised.hy]).toEqual([hero.hx,hero.hy])
  expect(raised.refract).toBeGreaterThan(0)
  expect(raised.inner).toBeGreaterThan(hero.inner)
  expect(raised.topRefl).toBeGreaterThan(hero.topRefl)
  expect(raised.rim).toBeLessThan(hero.rim)
  expect(raised.disp).toBeLessThan(hero.disp)
  expect(raised.shadowOpacity).toBeLessThan(hero.shadowOpacity)
  expect(raised.shadowOffset).toBeLessThan(hero.shadowOffset/2)
  expect(optics.frostBlur).toBe(18)
})

it('paints a continuous token-derived convex sheen inside the rail without a second rim',()=>{
  const stops:[number,string][]=[]
  const paint:string[]=[]
  const ctx={
    createLinearGradient:()=>({addColorStop:(at:number,color:string)=>stops.push([at,color])}),
    beginPath:()=>paint.push('begin'),
    roundRect:()=>paint.push('pill'),
    fill:()=>paint.push('fill'),
    save:()=>paint.push('save'),
    restore:()=>paint.push('restore'),
  } as unknown as CanvasRenderingContext2D
  drawSettingSwitchRailSheen(ctx,{x:0,y:0,width:64,height:28,text:'#151b23',surface:'#f5f4ee',press:0})
  expect(stops.map(([at])=>at)).toEqual([0,.42,.62,1])
  expect(stops[0]?.[1]).toContain('245, 244, 238')
  expect(stops.at(-1)?.[1]).toContain('21, 27, 35')
  expect(stops.slice(1,3)).toEqual([[.42,'rgba(245, 244, 238, 0)'],[.62,'rgba(21, 27, 35, 0)']])
  expect(paint).toEqual(['save','begin','pill','fill','restore'])
})

it('keeps resolved theme extrema, leaves the center transparent and attenuates texture under press',()=>{
  const stops:[number,string][]=[]
  const ctx={
    createLinearGradient:()=>({addColorStop:(at:number,color:string)=>stops.push([at,color])}),
    beginPath:()=>{},roundRect:()=>{},fill:()=>{},save:()=>{},restore:()=>{},
  } as unknown as CanvasRenderingContext2D
  const bounds={x:0,y:0,width:64,height:28,text:'#777',surface:'#999'}
  const getStops=(press:number,text=bounds.text,surface=bounds.surface)=>{
    stops.length=0
    drawSettingSwitchRailSheen(ctx,{...bounds,text,surface,press})
    return stops.map(([at,color])=>{
      const channels=color.slice(5,-1).split(', ').map(Number)
      return {at,rgb:channels.slice(0,3),alpha:channels[3]}
    })
  }
  const released=getStops(0)
  const pressed=getStops(1)
  expect(released[0]?.rgb).toEqual([153,153,153])
  expect(released[3]?.rgb).toEqual([119,119,119])
  for(const sample of [released,pressed]){
    expect(sample.slice(1,3).map(({alpha})=>alpha)).toEqual([0,0])
  }
  expect(pressed[0]?.alpha).toBeCloseTo(released[0]!.alpha!*.55)
  expect(pressed[3]?.alpha).toBeCloseTo(released[3]!.alpha!*.55)
  expect(getStops(0,'invalid','#555').map(({rgb})=>rgb)).toEqual(Array(4).fill([85,85,85]))
  expect(getStops(0,'invalid','').map(({rgb})=>rgb)).toEqual([[247,249,252],[247,249,252],[24,31,42],[24,31,42]])
})

it('uses the actual resolved light neutral track to avoid a second dark optical shoulder, while keeping the exact checked accent role',()=>{
  const {tokens}=resolveAppearance({theme:'light',accent:'custom',customAccent:'#e8a33a',
    appearance:{accentDistribution:'custom',accentIntensity:1,roleOverrides:{primaryActions:1}}})
  const offTrack=tokens['--switch-track-off']!
  expect([tokens['--surface-input'],tokens['--text-primary'],tokens['--surface-1']]).toContain(offTrack)
  const palette={track:offTrack,accent:tokens['--role-primary-action']!,
    text:tokens['--text-primary']!,surface:tokens['--surface-1']!,tint:.8}
  const off=resolveSettingSwitchFace({...palette,position:0})
  const on=resolveSettingSwitchFace({...palette,position:1})
  expect(off.shoulderPx).toBe(0)
  expect(contrast(off.center,offTrack)).toBeGreaterThan(3)
  expect(Math.max(contrast(on.edge,palette.accent),contrast(on.center,palette.accent))).toBeGreaterThan(3)
})

it('uses the native host held geometry with bounded current-theme pigment and continuous convex resting depth',()=>{
  const rest={w:81,h:51},held={w:81*1.55,h:51*1.55},optics=resolveSettingSwitchOptics(8,.467)
  for(const tint of [0,.5,1]){
    const dark=resolveSettingSwitchFace({track:'#20242a',accent:'#06b6d4',text:'#f1f5f9',surface:'#20242a',position:0,tint})
    const pale=resolveSettingSwitchFace({track:'#20242a',accent:'#e8a33a',text:'#17202c',surface:'#f9f8f6',position:1,tint})
    expect(pale.frostAtHold).toBeGreaterThan(dark.frostAtHold)
    for(const face of [dark,pale]){
      const released=resolveSettingSwitchLens(0,rest,held,face,optics)
      const pressed=resolveSettingSwitchLens(1,rest,held,face,optics)
      const sharedReleased=pressedLens(0,rest,held,face.frostAtRest,optics)
      const sharedPressed=pressedLens(1,rest,held,face.frostAtRest,optics)
      expect(released).toEqual({...sharedReleased,inner:sharedReleased.inner+.022,
        topRefl:sharedReleased.topRefl+.08,shadowOpacity:sharedReleased.shadowOpacity+.018})
      expect(released.hx*2).toBe(rest.w)
      expect(released.hy*2).toBe(rest.h)
      expect(pressed.hx*2).toBeCloseTo(held.w)
      expect(pressed.hy*2).toBeCloseTo(held.h)
      expect(pressed).toEqual({...sharedPressed,frost:face.frostAtHold,
        inner:sharedPressed.inner+.035,topRefl:sharedPressed.topRefl+.06,
        rim:sharedPressed.rim+.13,caustic:sharedPressed.caustic+.045,
        shadowOpacity:sharedPressed.shadowOpacity+.020,
        shadowSoftness:sharedPressed.shadowSoftness+5,shadowOffset:sharedPressed.shadowOffset+3})
      expect(pressed.frost).toBeGreaterThanOrEqual(.18)
      expect(pressed.frost).toBeLessThanOrEqual(.32)
      expect(pressed.frost).toBeLessThan(released.frost)
      expect(pressed.hx).toBeGreaterThan(released.hx)
      expect(pressed.refract).toBeGreaterThan(released.refract)
      expect(resolveSettingSwitchLens(1.15,rest,held,face,optics).frost).toBe(pressed.frost)
      expect(resolveSettingSwitchLens(.5,rest,held,face,optics).frost).toBeCloseTo((face.frostAtRest+face.frostAtHold)/2)
    }
  }
})

it('softens the larger light setting rail without changing the compact role, retaining paired ink',()=>{
  for(const theme of ['light','midnight'] as const){
    const {tokens}=resolveAppearance({theme,accent:'custom',customAccent:'#e8a33a',
      appearance:{accentDistribution:'custom',accentIntensity:1,roleOverrides:{primaryActions:1}}})
    const global=tokens['--switch-track-off']!,local=tokens['--setting-switch-track-off']!
    expect([tokens['--surface-input'],tokens['--text-primary'],tokens['--surface-1']]).toContain(global)
    if(theme==='light') expect(luminance(local)).toBeGreaterThan(luminance(global))
    else expect(local).toBe(global)
    expect(contrast(local,'#f7f9fc')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(local,tokens['--setting-switch-track-off-ink']!)).toBeGreaterThanOrEqual(4.5)
    const face=resolveSettingSwitchFace({track:local,accent:tokens['--role-primary-action']!,
      text:tokens['--text-primary']!,surface:tokens['--surface-1']!,position:0,tint:.8})
    expect(contrast(face.center,local)).toBeGreaterThanOrEqual(4.5)
    expect(face.shoulderPx).toBe(0)
  }
})


it('keeps the full light setting rail neutral across unrelated custom source tints',()=>{
  const rails=new Set<string>()
  for(const environmentTint of ['#02b070','#e50914','#275bdf','#e8a33a']){
    const {tokens}=resolveAppearance({theme:'light',accent:'custom',customAccent:'#06b6d4',
      appearance:{environmentTint,accentDistribution:'immersive',accentIntensity:1}})
    const rail=tokens['--setting-switch-track-off']!
    rails.add(rail)
    const channels=[1,3,5].map(i=>Number.parseInt(rail.slice(i,i+2),16))
    expect(Math.max(...channels)-Math.min(...channels)).toBeLessThanOrEqual(12)
    expect(contrast(rail,'#f7f9fc')).toBeGreaterThanOrEqual(5)
    expect(contrast(rail,tokens['--setting-switch-track-off-ink']!)).toBeGreaterThanOrEqual(4.5)
    const face=resolveSettingSwitchFace({track:rail,accent:tokens['--role-primary-action']!,
      text:tokens['--text-primary']!,surface:tokens['--surface-1']!,position:0,tint:.8})
    expect(contrast(face.center,rail)).toBeGreaterThanOrEqual(4.5)
    expect(face.shoulderPx).toBe(0)
  }
  expect(rails.size).toBe(1)
})
