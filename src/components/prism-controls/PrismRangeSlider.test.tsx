// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect,test,vi } from 'vitest'
import {defaultSpatialMaterial,defaultMaterialEnvironment,resolveMaterial} from '../../lib/material'
import { PrismRangeSlider, rangeOccurrenceCurrent, rangePaintedWitness, rangeWitnessRetired, rangeWitnessRestored } from './PrismRangeSlider'
import { opticalRangeCenter,rangeGrabValue,rangeGrabStart,rangeCenter,rangeGeometry,rangeLensRay,readRangeOptics,sampleRangeRaster,shadeRangeLensPixel } from './prismRangeSliderMaterial'

;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
test('stock comparison fixture uses the pinned max-w-sm rail and kit blue without changing Appearance tokens',()=>{
  const css=readFileSync('src/components/prism-controls/components-parity-lab.css','utf8')
  expect(css).toContain(".kp-component-parity-lab[data-family='slider'] .kp-slider {inline-size:min(100%,24rem)}")
  expect(css).toContain(".kp-component-parity-lab[data-family='slider'] .kp-stock-slider {--kp-range-fill:#3291FF}")
})

test('stock md painted track and cap match the specified geometry while native centers honor RTL and actual endpoints',()=>{
  const g=rangeGeometry(12)
  expect(g).toMatchObject({track:12,restWidth:49.5,restHeight:25.5,heldWidth:91.875,heldHeight:45,planeHeight:112.5})
  expect(rangeCenter(256,g.restWidth,.5,false)).toBe(128)
  expect(rangeCenter(256,g.restWidth,0,false)).toBe(24.75)
  expect(rangeCenter(256,g.restWidth,0,true)).toBe(231.25)
  expect(rangeCenter(448,g.restWidth,.02,false)).toBeCloseTo(32.72,8)
  expect(rangeCenter(448,g.restWidth,.4,false)).toBeCloseTo(184.15,8)
  expect(rangeCenter(448,g.restWidth,.4,true)).toBeCloseTo(263.85,8)
  expect(rangeGeometry(8).restHeight).toBe(17)
  expect(rangeGeometry(26).restHeight).toBe(55.25)
})
test('visible focus ring follows the source-sized track while native range stays a 44px keyboard target',()=>{
  const css=readFileSync('src/components/prism-controls/prism-range-slider.css','utf8')
  const shared=readFileSync('src/components/prism-controls/prism-controls.css','utf8')
  expect(css).toMatch(/\.kp-stock-slider \.kp-slider-control:has\(input\[type='range'\]:focus-visible\)\s*\{[^}]*outline:2px solid var\(--focus-color,var\(--focus\)\);outline-offset:4px;border-radius:999px/)
  expect(css).toMatch(/\.kp-stock-slider \.kp-slider-control input\[type='range'\]:focus-visible\s*\{[^}]*outline:none/)
  expect(shared).toContain(':is(.kp-select select,.kp-slider:not(.kp-stock-slider) input,.kp-tabs button,.kp-tabs [role=\'tabpanel\']):focus-visible')
  expect(css).toMatch(/@media\s*\(forced-colors:active\)[\s\S]*?\.kp-slider-control:has\(input\[type='range'\]:focus-visible\)\s*\{[^}]*outline-color:Highlight/)
  expect(css).toMatch(/input\[type='range'\][\s\S]*?min-block-size:44px/)
  // Keep the pinned heading and rail at their original positions while the
  // bottom reservation protects the centered 44px target from the next row.
  expect(css).toContain('block-size:var(--kp-range-area)')
  expect(css).not.toContain('padding-block-start:max(0px,calc((var(--kp-range-hit-h) - var(--kp-range-area)) / 2))')
  expect(css).toContain('padding-block-end:max(0px,calc((var(--kp-range-hit-h) - var(--kp-range-area)) / 2))')
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<PrismRangeSlider label="Brightness" value={40} min={0} max={100} step={1}/>))
    const owner=host.querySelector<HTMLElement>('.kp-stock-slider')!
    const input=host.querySelector<HTMLInputElement>('input[type="range"]')!
    expect(owner.style.getPropertyValue('--kp-range-area')).toBe('33.5px')
    expect(owner.style.getPropertyValue('--kp-range-hit-h')).toBe('44px')
    act(()=>input.focus())
    expect(document.activeElement).toBe(input)
    expect(input.disabled).toBe(false)
  }finally{act(()=>root.unmount());host.remove()}
})
test('the actual local rail pixel sampler preserves transparent edges and independently refracts the held cap',()=>{
  const raster={width:2,height:1,data:new Uint8ClampedArray([255,0,0,255,0,0,255,255])}
  expect(sampleRangeRaster(raster,.5,0)).toEqual([127.5,0,127.5,255])
  expect(sampleRangeRaster(raster,-.5,0)).toEqual([255,0,0,127.5])
  const lens={x:10,y:5,width:16,height:8,hold:1,blur:0}
  expect(rangeLensRay(3,5,lens).x).toBeGreaterThan(3)
  expect(rangeLensRay(17,5,lens).x).toBeLessThan(17)
  expect(rangeLensRay(3,5,{...lens,hold:0}).x).toBe(3)
  const make=(red:number,blue:number)=>{
    const width=20,height=12,data=new Uint8ClampedArray(width*height*4)
    for(let i=0;i<data.length;i+=4)data.set([red,50,blue,255],i)
    return {width,height,data}
  }
  const palette={rail:[40,40,40,255] as const,fill:[50,145,255,255] as const,cap:[255,255,255,255] as const,edge:[233,235,239,255] as const}
  const red=shadeRangeLensPixel(make(220,0),4,5,1,lens,palette)
  const blue=shadeRangeLensPixel(make(0,220),4,5,1,lens,palette)
  expect(red[0]-blue[0]).toBeGreaterThan(80)
  const neutralSat=shadeRangeLensPixel(make(180,90),4,5,1,{...lens,saturation:1},palette)
  const vividSat=shadeRangeLensPixel(make(180,90),4,5,1,{...lens,saturation:1.28},palette)
  expect(vividSat[0]-vividSat[1]).toBeGreaterThan(neutralSat[0]-neutralSat[1])
  const a=shadeRangeLensPixel(make(220,0),4,5,1,{...lens,hold:0},palette)
  const b=shadeRangeLensPixel(make(0,220),4,5,1,{...lens,hold:0},palette)
  expect(Math.abs(a[0]-b[0])).toBeLessThan(10)
})
test('requires actual effective content Full and capability; no lower/default role is optical',()=>{
  const root=document.createElement('div')
  document.body.append(root)
  Object.assign(root.dataset,{theme:'dim',mode:'desktop',motion:'refined',materialTier:'full',materialStyle:'optical',materialCapability:'backdrop',materialAccessibilityFallback:'inactive',transparency:'full',prismContentTier:'full'})
  const baseline=resolveMaterial({...defaultSpatialMaterial,surfaces:{...defaultSpatialMaterial.surfaces,content:{tier:'full',blur:8}}},defaultMaterialEnvironment)
  const publish=(host:HTMLElement)=>{for(const [key,value] of Object.entries(baseline.tokens))if(key.startsWith('--material-content-')&&key.endsWith('-effective'))host.style.setProperty(key,value)}
  publish(root)
  expect(readRangeOptics(root)).toMatchObject({opacity:baseline.surfaces.content.effective.opacity,strength:.5+.5*baseline.surfaces.content.effective.edge,saturation:baseline.surfaces.content.effective.saturation})
  // Only the real resolver output is admitted. A locally inherited custom
  // saturation with a matching syntactic filter is still not calibrated.
  const local=document.createElement('span');root.append(local);publish(local)
  expect(readRangeOptics(root,local)).not.toBeNull()
  local.style.setProperty('--material-content-saturation-effective','1.2')
  local.style.setProperty('--material-content-filter-effective','saturate(1.2) blur(8px)')
  expect(readRangeOptics(root,local)).toBeNull();publish(local)
  for(const prop of ['tint','edge','highlight','reflection','shadow','elevation','depth','ambient']){
    local.style.setProperty('--material-content-'+prop+'-effective','0')
    expect(readRangeOptics(root,local)).toBeNull();publish(local)
  }
  const dense=resolveMaterial(defaultSpatialMaterial,defaultMaterialEnvironment).tokens
  for(const [key,value] of Object.entries(dense))if(key.startsWith('--material-content-')&&key.endsWith('-effective'))local.style.setProperty(key,value)
  expect(readRangeOptics(root,local)).toBeNull();local.remove()
  delete root.dataset.mode;expect(readRangeOptics(root)).toBeNull();root.dataset.mode='desktop'
  root.dataset.materialTier='solid';expect(readRangeOptics(root)).toBeNull();root.dataset.materialTier='full'
  delete root.dataset.motion;expect(readRangeOptics(root)).toBeNull();root.dataset.motion='refined'
  root.style.setProperty('--material-content-opacity-effective','68%');expect(readRangeOptics(root)).toBeNull();root.style.setProperty('--material-content-opacity-effective','94%')
  root.dataset.prismContentTier='balanced';expect(readRangeOptics(root)).toBeNull()
  root.dataset.prismContentTier='full';root.style.removeProperty('--material-content-tier-effective');expect(readRangeOptics(root)).toBeNull()
  root.style.setProperty('--material-content-tier-effective','full');root.dataset.transparency='reduced';expect(readRangeOptics(root)).toBeNull();root.remove()
})
test('real native range owns label/value/keyboard and keeps fallback on a layoutless or disabled owner',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host),change=vi.fn()
  const render=(disabled=false)=>act(()=>root.render(<PrismRangeSlider label="Volume" value={50} min={0} max={100} step={5} valueText="50 percent" disabled={disabled} onValueChange={change}/>))
  try{
    render()
    const input=host.querySelector<HTMLInputElement>('input[type=range]')!,control=input.closest<HTMLElement>('.kp-slider-control')!
    expect(input.labels?.[0]?.textContent).toBe('Volume')
    expect(input.value).toBe('50');expect(input.getAttribute('aria-valuetext')).toBe('50 percent')
    expect(host.querySelector('.kp-stock-slider')?.getAttribute('style')).toContain('--kp-range-thumb-w: 49.5px')
    act(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true})))
    expect(control.hasAttribute('data-pressed')).toBe(true)
    act(()=>input.dispatchEvent(new KeyboardEvent('keyup',{key:'ArrowRight',bubbles:true})))
    expect(control.hasAttribute('data-pressed')).toBe(false)
    expect(control.hasAttribute('data-kp-range-ready')).toBe(false) // actual HappyDOM no geometry
    act(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true})))
    render(true)
    expect(input.disabled).toBe(true);expect(control.hasAttribute('data-pressed')).toBe(false)
    act(()=>{input.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));input.dispatchEvent(new PointerEvent('pointerdown',{pointerId:7,isPrimary:true,button:0,bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))})
    expect(control.hasAttribute('data-pressed')).toBe(false);expect(change).not.toHaveBeenCalled()
    expect(host.querySelector('.kp-range-canvas')).toBeNull();expect(change).not.toHaveBeenCalled()
  }finally{act(()=>root.unmount());host.remove()}
})

test('range slider submits its native numeric value under the optional form name',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<form>
      <PrismRangeSlider label="Brightness" name="brightness" value={40} min={0} max={100} onValueChange={()=>{}}/>
    </form>))
    const form=host.querySelector('form')!
    const input=host.querySelector<HTMLInputElement>('input[type=range]')!
    expect(input.name).toBe('brightness')
    expect(new FormData(form).get('brightness')).toBe('40')
  }finally{act(()=>root.unmount());host.remove()}
})

test('same-owner rerenders use the latest value callback when no occurrence authority is supplied',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const first=vi.fn(),latest=vi.fn()
  const render=(onValueChange:(value:number)=>void)=>act(()=>root.render(<PrismRangeSlider label="Volume" value={50} min={0} max={100} step={5} onValueChange={onValueChange}/>))
  try{
    render(first)
    const input=host.querySelector<HTMLInputElement>('input[type=range]')!
    render(latest)
    const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set
    expect(setter).toBeTypeOf('function')
    setter!.call(input,'55')
    act(()=>input.dispatchEvent(new Event('input',{bubbles:true})))
    expect(first).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledExactlyOnceWith(55)
    expect(rangeOccurrenceCurrent({present:false,token:undefined},undefined)).toBe(true)
  }finally{act(()=>root.unmount());host.remove()}
})

test('stock defaults and uncontrolled updates match the pinned RangeSlider contract',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const changed=vi.fn()
  try{
    act(()=>root.render(<PrismRangeSlider onValueChange={changed}/>))
    const input=host.querySelector<HTMLInputElement>('input[type=range]')!
    expect(input.getAttribute('aria-label') ?? host.querySelector('label')?.textContent).toBe('Volume')
    expect(input.min).toBe('0');expect(input.max).toBe('100');expect(input.step).toBe('1');expect(input.value).toBe('50')
    const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set
    setter!.call(input,'73')
    act(()=>input.dispatchEvent(new Event('input',{bubbles:true})))
    expect(changed).toHaveBeenCalledExactlyOnceWith(73)
    expect(input.value).toBe('73')
  }finally{act(()=>root.unmount());host.remove()}
})

test('showValue false hides only the visible number while the native range value remains available',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<PrismRangeSlider showValue={false}/>))
    expect(host.querySelector('.kp-slider-heading span')).toBeNull()
    expect(host.querySelector<HTMLInputElement>('input[type=range]')?.value).toBe('50')
  }finally{act(()=>root.unmount());host.remove()}
})

test('a changed semantic occurrence retires the old identity, and A-B-A witness records retire despite restored final state',()=>{
  const first={},second={}
  expect(rangeOccurrenceCurrent({present:true,token:first},first)).toBe(true)
  expect(rangeOccurrenceCurrent({present:true,token:first},second)).toBe(false)
  expect(rangeOccurrenceCurrent({present:false,token:undefined},'new-occurrence')).toBe(false)
  const plane=document.createElement('span'),control=document.createElement('div')
  plane.setAttribute('data-kp-range-ready','');plane.setAttribute('data-kp-range-source','local-rail')
  control.setAttribute('data-kp-range-ready','')
  const observer=new MutationObserver(()=>{})
  observer.observe(plane,{attributes:true,attributeOldValue:true,attributeFilter:['data-kp-range-ready','data-kp-range-source']})
  try{
    plane.removeAttribute('data-kp-range-ready');plane.removeAttribute('data-kp-range-source')
    plane.setAttribute('data-kp-range-ready','');plane.setAttribute('data-kp-range-source','local-rail')
    const records=observer.takeRecords()
    expect(records.some(record=>record.attributeName==='data-kp-range-source'&&record.oldValue==='local-rail')).toBe(true)
    expect(rangePaintedWitness(plane,control)).toBe(true)
    expect(rangeWitnessRetired(records,plane,control)).toBe(true)
    expect(rangeWitnessRestored(records,plane,control)).toBe(true)
    plane.setAttribute('data-kp-range-source','local-rail')
    expect(rangeWitnessRetired(observer.takeRecords(),plane,control)).toBe(false)
    plane.setAttribute('data-kp-range-source','foreign');plane.setAttribute('data-kp-range-source','local-rail')
    const restored=observer.takeRecords()
    expect(rangeWitnessRetired(restored,plane,control)).toBe(true)
    expect(rangeWitnessRestored(restored,plane,control)).toBe(true)
    plane.removeAttribute('data-kp-range-ready')
    expect(rangeWitnessRestored(observer.takeRecords(),plane,control)).toBe(false)
  }finally{observer.disconnect()}
})

test('uses latest matching full-plane intersection, never a partial first entry',async()=>{
  const {latestLocalIntersection,localOpticalTheme,localOpticalViewport,freshLocalIntersection}=await import('./localOpticalViewport')
  const host=document.createElement('div');document.body.append(host)
  try{
    const rect=new DOMRect(10,10,200,80)
    const old={target:host,isIntersecting:true,boundingClientRect:rect,intersectionRect:rect,intersectionRatio:1,rootBounds:rect,time:0} as IntersectionObserverEntry
    // Authored layout boundary only, not actual browser geometry. Exact full positive, even subpixel partial ratio rejects.
    Object.defineProperty(host,'getBoundingClientRect',{configurable:true,value:()=>rect})
    host.style.visibility='visible';host.style.display='block';host.style.opacity='1'
    const current={target:host,isIntersecting:true,boundingClientRect:rect,intersectionRect:new DOMRect(10,10,199.98,80),intersectionRatio:.9999,rootBounds:rect,time:1} as IntersectionObserverEntry
    expect(latestLocalIntersection([old,current],host)).toBe(current)
    expect(latestLocalIntersection([current,old],host)).toBe(current)
    const callbacks:Array<(entries:IntersectionObserverEntry[])=>void>=[],received=vi.fn()
    const observer=freshLocalIntersection(host,received,cb=>{callbacks.push(cb);return {observe(){},disconnect(){}}})
    observer.restart();observer.restart()
    callbacks[0]!([old]);expect(received).not.toHaveBeenCalled()
    callbacks[1]!([old,current]);expect(received).toHaveBeenCalledExactlyOnceWith(current)
    callbacks[1]!([old]);expect(received).toHaveBeenCalledTimes(1)
    observer.dispose();callbacks[1]!([current]);expect(received).toHaveBeenCalledTimes(1)
    expect(localOpticalViewport(host,old,true)).toBe(true)
    expect(localOpticalViewport(host,current,true)).toBe(false)
    expect(['dark','dim','midnight','slate','oled'].map(localOpticalTheme)).toEqual(['dark','dark','dark','dark','dark'])
    expect(localOpticalTheme('unknown')).toBeNull()
  }finally{host.remove()}
})

test('a full rail grab keeps its true start at both painted stops and reverses direction in RTL',()=>{
  for(const rtl of [false,true]){
    const atEnd=rtl?24.75:423.25
    expect(opticalRangeCenter(448,24.75,1,rtl)).toBe(atEnd)
    const start=rangeGrabStart(448,atEnd,1,atEnd,27.75,rtl)
    expect(start).toBe(1)
    expect(rangeGrabValue(start,rtl?199:-199,448,rtl,0,100,1)).toBe(56)
    expect(rangeGrabValue(start,rtl?500:-500,448,rtl,0,100,1)).toBe(0)
    expect(rangeGrabStart(448,112,1,atEnd,27.75,rtl)).toBe(rtl?.75:.25)
    expect(opticalRangeCenter(448,24.75,.4,rtl)).toBeCloseTo(rtl?268.8:179.2)
    expect(rangeGrabValue(.5,0,448,rtl,-1,1,.1)).toBe(0)
    expect(rangeGrabValue(1,0,448,rtl,0,1,.3)).toBe(.9)
  }
})
