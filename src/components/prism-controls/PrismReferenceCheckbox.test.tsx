// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect,it,vi } from 'vitest'
import { PrismReferenceCheckbox } from './PrismReferenceCheckbox'
import { referenceCheckboxSizes, readReferenceCheckboxRole, referenceCapFullyVisible, referenceCheckboxStockVector, freshReferenceCapObserver } from './ReferenceCheckboxCap'
import {capGeometry,capRay,sampleCap,shadeCap,type CapPalette} from './referenceCheckboxMaterial'
import { readFileSync } from 'node:fs'

// The legacy renderer is not part of this reference path. Native owner and
// first-party policy remain real; reaching the old renderer fails this test.
vi.mock('../OpticalSearchLayer',()=>({useOpticalLayerSettings:()=>null}))
vi.mock('./OpticalCheckboxCap',()=>({OpticalCheckboxCap:()=>{throw new Error('Legacy optical renderer must not mount')}}))

it('reference variants retain one native form control, label activation, mixed state and reset',async()=>{
  expect(referenceCheckboxSizes).toEqual({small:18,medium:22,large:28})
  const previous=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);const onChange=vi.fn()
  try {
    await act(async()=>root.render(<form>
      <PrismReferenceCheckbox referenceStudy pigment="green" size="small" shape="circle" name="choice" label="Circle" defaultChecked optical={false} onChange={onChange}/>
      <PrismReferenceCheckbox label="Mixed" indeterminate optical={false}/>
      <PrismReferenceCheckbox label="Unavailable" disabled optical={false}/>
    </form>))
    const inputs=host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
    expect(inputs).toHaveLength(3)
    const chosen=inputs[0]!,wrapper=chosen.closest<HTMLElement>('.kp-reference-checkbox')!,form=host.querySelector('form')!
    await act(async()=>{chosen.focus();chosen.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:' '}))})
    expect(wrapper.querySelector('[data-kp-press-source="keyboard"]')).not.toBeNull()
    expect(wrapper.querySelector('.kp-reference-checkbox-cap')?.hasAttribute('data-reference-held')).toBe(false)
    await act(async()=>{chosen.dispatchEvent(new KeyboardEvent('keyup',{bubbles:true,key:' '}))})
    expect(wrapper.dataset.referenceSize).toBe('small')
    expect(wrapper.dataset.referenceShape).toBe('circle')
    expect(wrapper.dataset.referencePigment).toBe('green')
    expect(wrapper.querySelector('.kp-reference-checkbox-cap')?.getAttribute('data-reference-optical')).toBe('fallback')
    expect(wrapper.querySelector('.kp-checkbox-optical-cap')).toBeNull()
    expect(wrapper.querySelector('.kp-checkbox-native-mark .kp-reference-check-glyph path')).not.toBeNull()
    expect(inputs[1]!.closest('label')?.querySelector('.kp-checkbox-native-mark .ds-checkbox-dash')).not.toBeNull()
    expect(new FormData(form).get('choice')).toBe('on')
    const label=chosen.closest('label')!,cap=wrapper.querySelector<HTMLElement>('.kp-reference-checkbox-cap')!
    await act(async()=>label.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:7,isPrimary:true,button:0})))
    expect(cap.dataset.referenceHeld).toBe('true')
    expect(chosen.checked).toBe(true)
    await act(async()=>window.dispatchEvent(new PointerEvent('pointerup',{pointerId:7,isPrimary:true,button:0})))
    expect(cap.dataset.referenceHeld).toBeUndefined()
    expect(chosen.checked).toBe(true)
    await act(async()=>chosen.click())
    expect(chosen.checked).toBe(false)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(new FormData(form).get('choice')).toBeNull()
    await act(async()=>{form.reset();await Promise.resolve()})
    expect(chosen.checked).toBe(true)
    expect(inputs[1]!.indeterminate).toBe(true)
    expect(inputs[2]!.disabled).toBe(true)
  } finally {await act(async()=>root.unmount());host.remove();(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=previous}
})

it('keeps the reference cap passive and eligible for disabled/read-only controls',async()=>{
  const previous=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
  const observed=vi.fn()
  class PassiveIntersectionObserver {
    constructor(callback:(entries:IntersectionObserverEntry[])=>void){observed(callback)}
    observe(){}
    disconnect(){}
  }
  vi.stubGlobal('IntersectionObserver',PassiveIntersectionObserver)
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()}))
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host),onChange=vi.fn()
  try {
    await act(async()=>root.render(<>
      <PrismReferenceCheckbox referenceStudy label="Disabled" disabled defaultChecked optical onChange={onChange}/>
      <PrismReferenceCheckbox referenceStudy label="Read only" readOnly defaultChecked optical onChange={onChange}/>
    </>))
    const inputs=[...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    expect(inputs).toHaveLength(2)
    expect(inputs[0]!.disabled).toBe(true)
    expect(inputs[1]!.readOnly).toBe(true)
    expect(observed).toHaveBeenCalledTimes(2)
    for(const input of inputs){
      const cap=input.closest('.kp-reference-checkbox')?.querySelector<HTMLElement>('.kp-reference-checkbox-cap')
      expect(cap).not.toBeNull()
      expect(cap?.dataset.referenceHeld).toBeUndefined()
      await act(async()=>input.closest('label')!.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:19,isPrimary:true,button:0})))
      expect(cap?.dataset.referenceHeld).toBeUndefined()
      await act(async()=>input.click())
      expect(input.checked).toBe(true)
    }
    expect(onChange).not.toHaveBeenCalled()
  } finally {
    await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals()
    ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=previous
  }
})

it('keeps actual 22px native target while independently swelling the cap over fixed local backing',()=>{
  const style=readFileSync('src/components/prism-controls/PrismReferenceCheckbox.css','utf8')
  expect(style).toMatch(/\.kp-checkbox\.kp-reference-checkbox \[data-kp-press-source\] \.ds-checkbox-box:not\(\[data-glass-ready\]\)\s*\{\s*scale:1;/)
  const a=capGeometry(22,0,false,.9),b=capGeometry(22,1,false,.9)
  expect(a.size).toBeCloseTo(26.4);expect(b.size).toBeCloseTo(31.152)
  expect(a.centerX).toBeCloseTo(19.8);expect(a.centerX).toBe(b.centerX);expect(a.centerY).toBe(b.centerY);expect(a.box).toBe(22)
  expect(style).not.toMatch(/scale\(1\.08\s+1\.15\)/)
})
it('uses the pinned reference ring pigment only for reference-study keyboard focus',()=>{
  const style=readFileSync('src/components/prism-controls/PrismReferenceCheckbox.css','utf8')
  expect(style).toContain('--kp-ref-check-focus:#3291ff')
  expect(style).not.toContain('--kp-ref-check-focus:#2788f5')
  expect(style).toMatch(/\.kp-reference-checkbox\[data-reference-study="true"\] \.ds-checkbox-input:focus-visible \+ \.ds-checkbox-box\s*\{\s*outline-color:var\(--kp-ref-check-focus\)/)
})
it('keeps the native mark until an actual sampled cap receipt is present, with forced native fallback',()=>{
  const style=readFileSync('src/components/prism-controls/PrismReferenceCheckbox.css','utf8')
  expect(style).toContain('.ds-checkbox-box[data-reference-cap-ready] > .kp-checkbox-native-mark {visibility:hidden}')
  expect(style).toContain('.ds-checkbox-box[data-reference-cap-ready] > .kp-checkbox-native-mark {visibility:visible}')
  expect(style).toContain('.kp-reference-checkbox-canvas[data-reference-cap-painted] {visibility:visible}')
  expect(style).not.toContain('filter-requested')
})
it('inverse cap samples the authored mark and directional right shoulder, with transparent contact outside',()=>{
  const p:CapPalette={fill:[50,145,255,255],ink:[255,255,255,255],surface:[37,40,46,255],well:[50,53,59,255],edge:[241,243,246,255]}
  const g=capGeometry(22,0,false,.95),w=79,h=115,sx=w/(22*1.8),sy=h/(22*2.6)
  const make=(mark:boolean)=>{
    const data=new Uint8ClampedArray(w*h*4)
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const dx=(x+.5)/sx-g.centerX,dy=(y+.5)/sy-g.centerY
      if(Math.abs(dx)<11&&Math.abs(dy)<11)data.set(mark&&Math.abs(dx)<1.6&&Math.abs(dy)<2?p.ink:p.fill,(y*w+x)*4)
    }
    return {width:w,height:h,data}
  }
  const source=make(true),blank=make(false)
  const cx=Math.floor(g.centerX*sx),cy=Math.floor(g.centerY*sy)
  const ink=shadeCap(source,cx,cy,sx,sy,g,p,true),body=shadeCap(blank,cx,cy,sx,sy,g,p,true)
  expect(ink[0]-body[0]).toBeGreaterThan(140);expect(ink[3]).toBe(255)
  expect(body[0]).toBeGreaterThan(40);expect(body[0]).toBeLessThan(53)
  expect(body[1]).toBeGreaterThan(120);expect(body[1]).toBeLessThan(145)
  expect(body[2]).toBeGreaterThan(225);expect(body[2]).toBeLessThan(244)
  const right=shadeCap(blank,Math.floor((g.centerX+g.size/2-.8)*sx),cy,sx,sy,g,p,true)
  const left=shadeCap(blank,Math.floor((g.centerX-g.size/2+.8)*sx),cy,sx,sy,g,p,true)
  expect(right[0]-left[0]).toBeGreaterThan(50)
  expect(capRay(g.centerX+g.size/2-.4,g.centerY,g).x).toBeLessThan(g.centerX+g.size/2-.4)
  expect(shadeCap(blank,0,0,sx,sy,g,p,true)[3]).toBe(0)
  expect(sampleCap({width:2,height:1,data:new Uint8ClampedArray([255,0,0,255,0,0,255,255])},.5,0)).toEqual([127.5,0,127.5,255])
})
it('increases the local well bend through the 18 percent held swell without changing cap center',()=>{
  const rest=capGeometry(22,0,false,.95),held=capGeometry(22,1,false,.95)
  const restX=rest.centerX+rest.size/2-1,heldX=held.centerX+held.size/2-1
  const restBend=restX-capRay(restX,rest.centerY,rest).x
  const heldBend=heldX-capRay(heldX,held.centerY,held).x
  expect(restBend).toBeGreaterThan(4);expect(heldBend).toBeGreaterThan(restBend)
  expect(rest.centerX).toBe(held.centerX);expect(rest.centerY).toBe(held.centerY)
})
it('keeps the unchecked well recessed under a broad directional cap crest',()=>{
  const p:CapPalette={fill:[50,145,255,255],ink:[255,255,255,255],surface:[37,40,46,255],well:[50,53,59,255],edge:[241,243,246,255]}
  const g=capGeometry(22,0,false,.95),w=80,h=116,sx=w/(22*1.8),sy=h/(22*2.6),data=new Uint8ClampedArray(w*h*4)
  for(let i=0;i<data.length;i+=4)data.set(p.well,i)
  const source={width:w,height:h,data},cy=Math.floor(g.centerY*sy)
  const crest=shadeCap(source,Math.floor((g.centerX+g.size/2-1.5)*sx),cy,sx,sy,g,p,false)
  const trough=shadeCap(source,Math.floor((g.centerX+g.size/2-5.5)*sx),cy,sx,sy,g,p,false)
  expect(crest[0]).toBeGreaterThan(trough[0]+8)
  expect(crest[3]).toBe(255);expect(trough[3]).toBe(255)
})
it('adds a restrained lit contact on the selected cap left edge and preserves bright check relief',()=>{
  const p:CapPalette={fill:[50,145,255,255],ink:[255,255,255,255],well:[50,53,59,255],surface:[37,40,46,255],edge:[241,243,246,255]}
  const g=capGeometry(22,0,false,.95),w=44,h=44,data=new Uint8ClampedArray(w*h*4)
  for(let i=0;i<data.length;i+=4)data.set(p.fill,i)
  const source={width:w,height:h,data},cy=Math.floor(g.centerY)
  const face=shadeCap(source,Math.floor(g.centerX),cy,1,1,g,p,true)
  const left=shadeCap(source,Math.floor(g.centerX-g.size/2+.8),cy,1,1,g,p,true)
  expect(left[0]).toBeGreaterThan(face[0]+8)
  const markData=data.slice(),markX=Math.floor(g.centerX-.5),markY=Math.floor(g.centerY-.5)
  markData.set(p.ink,(markY*w+markX)*4)
  const mark=shadeCap({width:w,height:h,data:markData},Math.floor(g.centerX),Math.floor(g.centerY),1,1,g,p,true)
  expect(mark[0]).toBeGreaterThan(240)
  expect(mark[2]).toBeGreaterThan(mark[0])
})
it('keeps the 28px checked shoulder behind the outer crest and leaves custom unchecked roles neutral',()=>{
  const stock:CapPalette={fill:[50,145,255,255],ink:[255,255,255,255],surface:[37,40,46,255],well:[50,53,59,255],edge:[241,243,246,255]}
  const custom:CapPalette={fill:[38,171,112,255],ink:[255,255,255,255],surface:[30,36,39,255],well:[48,53,55,255],edge:[211,222,218,255]}
  const luminance=(pixel:readonly number[])=>pixel[0]!*0.2126+pixel[1]!*0.7152+pixel[2]!*0.0722
  for(const p of [stock,custom]){
    const g=capGeometry(28,0,false,.95),size=56,data=new Uint8ClampedArray(size*size*4)
    for(let i=0;i<data.length;i+=4)data.set(p.fill,i)
    const source={width:size,height:size,data},y=Math.floor(g.centerY)
    const outerX=Math.floor(g.centerX+g.size/2-1.5)
    const innerX=Math.floor(g.centerX+g.size/2-g.box*.095-.5)
    const outer=shadeCap(source,outerX,y,1,1,g,p,true)
    const inner=shadeCap(source,innerX,y,1,1,g,p,true)
    expect(luminance(inner)).toBeLessThan(luminance(outer))

    const alternate:CapPalette={...p,fill:[201,98,189,255],ink:[12,16,20,255]}
    const unchecked=shadeCap(source,innerX,y,1,1,g,p,false)
    expect(shadeCap(source,innerX,y,1,1,g,alternate,false)).toEqual(unchecked)
  }
})
it('preserves fractional source-mark coverage instead of hardening antialiased check edges',()=>{
  const p:CapPalette={fill:[50,145,255,255],ink:[255,255,255,255],well:[50,53,59,255],surface:[37,40,46,255],edge:[241,243,246,255]}
  const g=capGeometry(22,0,false,.95),w=44,h=44,data=new Uint8ClampedArray(w*h*4)
  for(let i=0;i<data.length;i+=4)data.set(p.fill,i)
  const x=Math.floor(g.centerX-.5),y=Math.floor(g.centerY-.5),i=(y*w+x)*4
  data.set([255,255,255,128],i)
  const pixel=shadeCap({width:w,height:h,data},Math.floor(g.centerX),Math.floor(g.centerY),1,1,g,p,true)
  expect(pixel[0]).toBeGreaterThan(p.fill[0])
  expect(pixel[0]).toBeLessThan(220)
  expect(pixel[3]).toBe(255)
})
it('keeps the refracted checked mark bright without lifting source white above the glass face',()=>{
  const p:CapPalette={fill:[50,145,255,255],ink:[255,255,255,255],well:[50,53,59,255],surface:[37,40,46,255],edge:[241,243,246,255]}
  const g=capGeometry(22,0,false,.95),w=44,h=44,data=new Uint8ClampedArray(w*h*4)
  for(let i=0;i<data.length;i+=4)data.set(p.fill,i)
  const x=Math.floor(g.centerX-.5),y=Math.floor(g.centerY-.5)
  data.set(p.ink,(y*w+x)*4)
  const pixel=shadeCap({width:w,height:h,data},Math.floor(g.centerX),Math.floor(g.centerY),1,1,g,p,true)
  expect(pixel[0]).toBeGreaterThan(235)
  expect(pixel[0]).toBeLessThan(246)
  expect(pixel[1]).toBeLessThan(246)
  expect(pixel[2]).toBeLessThan(246)
})
it('requires exact Full actual content role, local accent ink and optical depth',()=>{
 const host=document.createElement('div');document.body.append(host)
 try{
  Object.assign(host.dataset,{theme:'dark',mode:'desktop',materialStyle:'optical',materialCapability:'backdrop',transparency:'full',materialAccessibilityFallback:'inactive',prismContentTier:'full',motion:'refined'})
  for(const [key,value] of Object.entries(referenceCheckboxStockVector))host.style.setProperty(key,value)
  for(const [key,value] of Object.entries({'--role-primary-action':'#3291ff','--role-primary-action-ink':'#ffffff','--surface-input':'#25282e','--text-primary':'#f1f3f6'}))host.style.setProperty(key,value)
  expect(readReferenceCheckboxRole(host,host)).toMatchObject({depth:.487,edge:.22,opacity:94,palette:{fill:[50,145,255,255]}})
  const roleWell=readReferenceCheckboxRole(host,host)!.palette.well
  host.dataset.prismAppearanceChoice='spatial-glass'
  expect(readReferenceCheckboxRole(host,host)?.palette.well).toEqual(roleWell)
  host.dataset.theme='slate'
  host.style.setProperty('--surface-input','#25293a')
  host.style.setProperty('--text-primary','#f2f5f9')
  expect(readReferenceCheckboxRole(host,host)?.palette.well).toEqual([41,41,41,255])
  host.style.setProperty('--surface-input','#496aa1')
  expect(readReferenceCheckboxRole(host,host)?.palette.well).toEqual([83,114,166,255])
  host.style.setProperty('--surface-input','#25282e')
  host.style.setProperty('--text-primary','#f1f3f6')
  host.dataset.theme='dark'
  host.dataset.prismAppearanceChoice='custom-roles'
  expect(readReferenceCheckboxRole(host,host)?.palette.well).toEqual(roleWell)
  delete host.dataset.prismAppearanceChoice
  host.style.setProperty('--role-primary-action-ink','#fff')
  expect(readReferenceCheckboxRole(host,host)?.palette.ink).toEqual([255,255,255,255])
  host.style.setProperty('--role-primary-action-ink','#fff8')
  expect(readReferenceCheckboxRole(host,host)).toBeNull()
  host.style.setProperty('--role-primary-action-ink','#ffffff')
  delete host.dataset.motion;expect(readReferenceCheckboxRole(host,host)).toBeNull();host.dataset.motion='refined'
  host.style.setProperty('--material-content-depth-effective','0');expect(readReferenceCheckboxRole(host,host)).toBeNull()
  host.style.setProperty('--material-content-depth-effective',referenceCheckboxStockVector['--material-content-depth-effective']!)
  for(const [name,value] of Object.entries(referenceCheckboxStockVector)){
    host.style.setProperty(name,'invalid');expect(readReferenceCheckboxRole(host,host)).toBeNull();host.style.setProperty(name,value)
  }
  host.style.setProperty('--material-content-highlight-effective','0.25');expect(readReferenceCheckboxRole(host,host)).toBeNull()
  host.style.setProperty('--material-content-highlight-effective',referenceCheckboxStockVector['--material-content-highlight-effective']!)
  host.style.setProperty('--role-primary-action','#34c759');expect(readReferenceCheckboxRole(host,host)?.palette.fill).toEqual([52,199,89,255])
  host.dataset.prismContentTier='balanced'
  expect(readReferenceCheckboxRole(host,host)).toBeNull()
 }finally{host.remove()}
})
it('optical true cannot hide native glyph in actual layoutless HappyDOM',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
 const previous=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT
 ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
 try{
  await act(async()=>root.render(<PrismReferenceCheckbox label="Checked" defaultChecked optical/>))
  expect(host.querySelector<HTMLInputElement>('input')?.checked).toBe(true)
  expect(host.querySelector('.kp-checkbox-native-mark .kp-reference-check-glyph')).not.toBeNull()
  expect(host.querySelector('[data-reference-cap-ready]')).toBeNull()
  expect(host.querySelector('[data-reference-cap-painted]')).toBeNull()
 }finally{await act(async()=>root.unmount());host.remove();(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=previous}
})

it('requires the whole measured cap plane rather than just the native box to be intersecting',()=>{
 const host=document.createElement('div');document.body.append(host)
 try{
  const rect=new DOMRect(40,40,35.2,57.2)
  const entry={target:host,isIntersecting:true,boundingClientRect:rect,intersectionRect:new DOMRect(46,49,22,22),intersectionRatio:.25,time:1,rootBounds:null} as IntersectionObserverEntry
  expect(referenceCapFullyVisible(host,rect,entry)).toBe(false)
  expect(referenceCapFullyVisible(host,rect,null)).toBe(false)
 }finally{host.remove()}
})

it('fresh exact cap observation refuses late old callback and newest clipped same-target entry',()=>{
 const host=document.createElement('div');document.body.append(host)
 try{
  const rect=new DOMRect(40,40,35.2,57.2),clipped=new DOMRect(46,49,22,22)
  const full={target:host,isIntersecting:true,boundingClientRect:rect,intersectionRect:rect,intersectionRatio:1,time:1,rootBounds:null} as IntersectionObserverEntry
  const partial={...full,intersectionRect:clipped,intersectionRatio:.25,time:2}
  const callbacks:Array<(entries:IntersectionObserverEntry[])=>void>=[],seen=vi.fn()
  const observers=freshReferenceCapObserver(host,seen,cb=>{callbacks.push(cb);return {observe(){},disconnect(){}}})
  observers.restart();observers.restart()
  callbacks[0]!([full]);expect(seen).not.toHaveBeenCalled()
  callbacks[1]!([full,partial]);expect(seen).toHaveBeenCalledExactlyOnceWith(partial)
  expect(referenceCapFullyVisible(host,rect,partial)).toBe(false)
  callbacks[1]!([partial,full]);expect(seen).toHaveBeenLastCalledWith(partial)
  callbacks[1]!([full]);expect(seen).toHaveBeenCalledTimes(2)
  const tie={...full,time:2};callbacks[1]!([partial,tie]);expect(seen).toHaveBeenLastCalledWith(tie)
  observers.dispose();callbacks[1]!([tie]);expect(seen).toHaveBeenCalledTimes(3)
 }finally{host.remove()}
})

it('keeps the checked shoulder inside the contact pixel at both raster densities',()=>{
  const palette:CapPalette={fill:[50,145,255,255],ink:[255,255,255,255],well:[50,53,59,255],surface:[37,40,46,255],edge:[241,243,246,255]}
  const g=capGeometry(22,0,false,.95)
  for(const ratio of [1,2]){
    const w=Math.round(22*1.8*ratio),h=Math.round(22*2.6*ratio)
    const data=new Uint8ClampedArray(w*h*4)
    for(let i=0;i<data.length;i+=4)data.set(palette.fill,i)
    const source={width:w,height:h,data}
    const red=(inset:number,y=g.centerY)=>shadeCap(source,Math.round((g.centerX+g.size/2)*ratio)-inset,Math.floor(y*ratio),ratio,ratio,g,palette,true)[0]
    // A directional, refracted peak should separate from the dim outer
    // contact and return toward the pigment on its inner side.
    expect(red(2)-red(1)).toBeGreaterThan(65)
    expect(red(3)-red(4)).toBeGreaterThan(45)
    expect(red(2)).toBeGreaterThan(red(2,g.centerY-4))
    expect(Math.abs(red(2)-red(3))).toBeLessThan(25)
  }
})

it('keeps the checked mark neutral between a pigment-tinted shoulder and a brighter lower lip',()=>{
  const g=capGeometry(22,0,false,.95)
  function sample(fill:CapPalette['fill'],y:number,edge:CapPalette['edge']){
    const palette:CapPalette={fill,edge,ink:[255,255,255,255],well:[50,53,59,255],surface:[37,40,46,255]}
    const data=new Uint8ClampedArray(40*58*4)
    // Independent coverage of the two round strokes in the authored
    // mark, in local box units. Exercise both bare pigment and white ink.
    for(let row=0;row<58;row++)for(let col=0;col<40;col++){
      const x=(col+.5-g.centerX)/g.box, yLocal=(row+.5-g.centerY)/g.box
      const distance=(a:number,b:number,dx:number,dy:number)=>{
        const u=Math.max(0,Math.min(1,((x-a)*dx+(yLocal-b)*dy)/(dx*dx+dy*dy)))
        return Math.hypot(x-a-u*dx,yLocal-b-u*dy)
      }
      const mark=Math.min(distance(-.27,.02,.19,.18),distance(-.08,.20,.37,-.40))<=.065
      data.set(mark?palette.ink:fill,(row*40+col)*4)
    }
    return shadeCap({width:40,height:58,data},19,y,1,1,g,palette,true)
  }
  for(const fill of [[50,145,255,255],[255,84,38,255]] as const){
    const dark=sample(fill,8,[0,0,0,255])
    const lit=sample(fill,8,[255,255,255,255])
    const red=lit[0]-dark[0],blue=lit[2]-dark[2]
    expect(fill[0]>fill[2]?red:blue).toBeGreaterThan(2*Math.max(0,Math.min(red,blue)))
    expect(lit[3]).toBe(dark[3])
    const mark=sample(fill,22,[255,255,255,255]).slice(0,3)
    expect(Math.min(...mark)).toBeGreaterThan(225)
    expect(Math.max(...mark)-Math.min(...mark)).toBeLessThan(8)
    const bottom=sample(fill,31,[255,255,255,255])
    expect(bottom[1]).toBeGreaterThan(lit[1])
    expect(bottom[1]).toBeGreaterThan(sample(fill,30,[255,255,255,255])[1])
  }
})
