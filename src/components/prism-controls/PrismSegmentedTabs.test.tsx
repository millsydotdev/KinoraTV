// @vitest-environment happy-dom
import {act,useLayoutEffect,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {expect,test,vi} from 'vitest'
import {defaultSpatialMaterial,defaultMaterialEnvironment,resolveMaterial} from '../../lib/material'
import {PrismSegmentedTabs,readSegmentRole,crossSegmentDrag,suppressSegmentPointerClick,useSegmentDragOwnership} from './PrismSegmentedTabs'
import {isInsetSegmentRole,isSpatialGlassSlate,nextSegmentRect,sampleSegmentPixel,segmentLensRay,shadeSegmentPixel,type SegmentPalette} from './segmentedTabsMaterial'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
test('local lens uses sampled pixels, preserves transparent edge and settles exactly at measured target',()=>{
  const raster={width:2,height:1,data:new Uint8ClampedArray([255,0,0,255,0,0,255,255])}
  expect(sampleSegmentPixel(raster,.5,0)).toEqual([127.5,0,127.5,255])
  expect(sampleSegmentPixel(raster,-.5,0)).toEqual([255,0,0,127.5])
  const target={left:40,top:4,width:64,height:32},start={left:4,top:4,width:52,height:32}
  const first=nextSegmentRect(start,target,16)
  expect(first.left).toBeGreaterThan(start.left);expect(first.left).toBeLessThan(target.left)
  let result=first
  for(let i=0;i<80;i++)result=nextSegmentRect(result,target,16)
  expect(result).toEqual(target)
  expect(segmentLensRay(42,20,target,1).x).toBeGreaterThan(42)
  const color=(red:number,blue:number)=>({width:120,height:40,data:Uint8ClampedArray.from({length:120*40*4},(_,i)=>[red,50,blue,255][i%4]!)})
  const palette:SegmentPalette={track:[30,30,36,200],lens:[43,43,48,120],edge:[255,255,255,255]}
  expect(shadeSegmentPixel(color(240,0),42,20,1,1,target,palette,1,true)[0]-
    shadeSegmentPixel(color(0,240),42,20,1,1,target,palette,1,true)[0]).toBeGreaterThan(30)
  expect(shadeSegmentPixel(color(240,0),0,0,1,1,target,palette,1,true)).toEqual([0,0,0,0])
  const neutralSat=shadeSegmentPixel(color(180,90),42,20,1,1,target,palette,1,true,1)
  const vividSat=shadeSegmentPixel(color(180,90),42,20,1,1,target,palette,1,true,1.28)
  expect(vividSat[0]-vividSat[1]).toBeGreaterThan(neutralSat[0]-neutralSat[1])
})
test('selected inset follows resolved track/lens roles and preserves custom dark tint',()=>{
  const darkTrack=[58,59,62,255] as const,darkLens=[24,25,27,255] as const
  expect(isInsetSegmentRole(darkTrack,darkLens)).toBe(true)
  expect(isInsetSegmentRole([34,35,39,255],[57,58,62,255])).toBe(false)
  // A nearly transparent dark pigment does not turn an otherwise equal track into an inset.
  expect(isInsetSegmentRole(darkTrack,[0,0,0,12])).toBe(false)
  // Theme names do not decide the role. A custom tinted dark lens is kept as supplied.
  const track=[60,60,64,255] as const,lens=[20,32,55,255] as const
  expect(isInsetSegmentRole(track,lens)).toBe(true)
  const source={width:120,height:40,data:Uint8ClampedArray.from({length:120*40*4},(_,i)=>[130,140,150,255][i%4]!)}
  const output=shadeSegmentPixel(source,72,20,1,1,{left:40,top:4,width:64,height:32},
    {track,lens,edge:[255,255,255,255],selectedInset:true},1,true)
  expect(output[2]).toBeGreaterThan(output[0]*2)
  expect(output[1]).toBeGreaterThan(output[0])
})
test('calibrated Spatial Glass slate uses its registered frosted pigment and keeps a dark inset over a light fallback',()=>{
  const root=document.createElement('div')
  Object.assign(root.dataset,{theme:'slate',prismAppearanceChoice:'spatial-glass'})
  expect(isSpatialGlassSlate(root)).toBe(true)
  root.dataset.theme='dim';expect(isSpatialGlassSlate(root)).toBe(false)
  root.dataset.theme='slate';root.dataset.prismAppearanceChoice='custom-roles';expect(isSpatialGlassSlate(root)).toBe(false)

  const source={width:120,height:40,data:Uint8ClampedArray.from({length:120*40*4},(_,i)=>[18,19,21,255][i%4]!)}
  const output=shadeSegmentPixel(source,72,20,1,1,{left:40,top:4,width:64,height:32},
    {track:[38,39,42,255],lens:[240,240,240,255],edge:[255,255,255,255],selectedInset:true,calibratedStockInset:true},1,true)
  expect(output[0]).toBeGreaterThanOrEqual(23);expect(output[0]).toBeLessThanOrEqual(25)
  expect(output[1]).toBeGreaterThanOrEqual(24);expect(output[1]).toBeLessThanOrEqual(26)
  expect(output[2]).toBeGreaterThanOrEqual(26);expect(output[2]).toBeLessThanOrEqual(28)
})
test('only exact effective Full content optical role admits the lens',()=>{
  const root=document.createElement('div')
  document.body.append(root)
  Object.assign(root.dataset,{theme:'dim',mode:'desktop',motion:'refined',materialTier:'full',materialStyle:'optical',materialCapability:'backdrop',materialAccessibilityFallback:'inactive',transparency:'full',prismContentTier:'full'})
  const baseline=resolveMaterial({...defaultSpatialMaterial,surfaces:{...defaultSpatialMaterial.surfaces,content:{tier:'full',blur:8}}},defaultMaterialEnvironment)
  const publish=(host:HTMLElement)=>{for(const [key,value] of Object.entries(baseline.tokens))if(key.startsWith('--material-content-')&&key.endsWith('-effective'))host.style.setProperty(key,value)}
  publish(root)
  root.style.setProperty('--setting-switch-track-off','#34353b')
  expect(readSegmentRole(root)).toMatchObject({strength:.4+.6*baseline.surfaces.content.effective.edge,saturation:baseline.surfaces.content.effective.saturation,settings:{tint:[52,53,59],light:'dark',edgeFamily:'tabs'}})
  root.dataset.theme='slate';root.dataset.prismAppearanceChoice='spatial-glass'
  expect(readSegmentRole(root)?.settings.profile).toBeUndefined()
  // Publish the resolved slate track, lens and edge captured from the real preset.
  const slate={'--surface-2':'#25293a','--kp-segment-track':'#25293a','--kp-segment-edge':'#f2f5f9',
    '--kp-segment-lens':'color-mix(in srgb,#25293a 66%,rgba(0,0,0,.65) 34%)','--setting-switch-track-off':'#1d202d'}
  for(const [key,value] of Object.entries(slate))root.style.setProperty(key,value)
  expect(readSegmentRole(root)).toMatchObject({settings:{material:'frosted',profile:'neutral-tabs-dark',tint:[45,46,49],light:'dark',edgeFamily:'tabs'}})
  for(const key of ['--kp-segment-lens','--kp-segment-edge','--segmented-lens-surface','--segmented-edge','--setting-switch-track-off']){
    const original=root.style.getPropertyValue(key)
    root.style.setProperty(key,'#496aa1')
    expect(readSegmentRole(root)?.settings.profile).toBeUndefined()
    if(original)root.style.setProperty(key,original)
    else root.style.removeProperty(key)
  }
  for(const key of Object.keys(slate))root.style.removeProperty(key)
  root.style.setProperty('--setting-switch-track-off','#34353b')
  root.dataset.prismAppearanceChoice='custom-roles'
  expect(readSegmentRole(root)).toMatchObject({settings:{material:'hybrid',tint:[52,53,59],edgeFamily:'tabs'}})
  delete root.dataset.prismAppearanceChoice;root.dataset.theme='dim'
  // Only the real resolver output is admitted. A locally inherited custom
  // saturation with a matching syntactic filter is still not calibrated.
  const local=document.createElement('span');root.append(local);publish(local)
  local.style.setProperty('--setting-switch-track-off','#34353b')
  expect(readSegmentRole(root,local)).not.toBeNull()
  local.style.setProperty('--material-content-saturation-effective','1.2')
  local.style.setProperty('--material-content-filter-effective','saturate(1.2) blur(8px)')
  expect(readSegmentRole(root,local)).toBeNull();publish(local)
  for(const prop of ['tint','edge','highlight','reflection','shadow','elevation','depth','ambient']){
    local.style.setProperty('--material-content-'+prop+'-effective','0')
    expect(readSegmentRole(root,local)).toBeNull();publish(local)
  }
  const dense=resolveMaterial(defaultSpatialMaterial,defaultMaterialEnvironment).tokens
  for(const [key,value] of Object.entries(dense))if(key.startsWith('--material-content-')&&key.endsWith('-effective'))local.style.setProperty(key,value)
  expect(readSegmentRole(root,local)).toBeNull();local.remove()
  delete root.dataset.mode;expect(readSegmentRole(root)).toBeNull();root.dataset.mode='desktop'
  root.dataset.materialTier='solid';expect(readSegmentRole(root)).toBeNull();root.dataset.materialTier='full'
  delete root.dataset.motion;expect(readSegmentRole(root)).toBeNull();root.dataset.motion='refined'
  root.style.setProperty('--material-content-opacity-effective','68%');expect(readSegmentRole(root)).toBeNull();root.style.setProperty('--material-content-opacity-effective','94%')
  root.dataset.materialCapability='flat';expect(readSegmentRole(root)).toBeNull()
  root.dataset.materialCapability='backdrop';root.dataset.prismContentTier='balanced';expect(readSegmentRole(root)).toBeNull()
  root.dataset.prismContentTier='full';root.dataset.motion='reduce';expect(readSegmentRole(root)).toBeNull();root.remove()
})
test('native labeled tabs retain roving selection, disabled rows, icon semantics and layoutless fallback',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host),change=vi.fn()
  const tabs=[{key:'day',label:'Day',panel:'Today',icon:<i>sun</i>},{key:'week',label:'Week',panel:'Week',disabled:true},{key:'month',label:'Month',panel:'Month'}]
  const render=(selected:string)=>act(()=>root.render(<PrismSegmentedTabs label="Period" tabs={tabs} selected={selected} onSelectionChange={change}/>))
  try{
    render('day')
    const [day,week,month]=Array.from(host.querySelectorAll<HTMLButtonElement>('button[role=tab]'))
    expect(host.querySelector('[role=tablist]')?.getAttribute('aria-label')).toBe('Period')
    expect(day!.querySelector('.kp-segment-icon')?.getAttribute('aria-hidden')).toBe('true')
    expect(week!.disabled).toBe(true);expect(day!.tabIndex).toBe(0);expect(month!.tabIndex).toBe(-1)
    const arrow=new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'ArrowRight'})
    act(()=>day!.dispatchEvent(arrow))
    expect(arrow.defaultPrevented).toBe(true);expect(document.activeElement).toBe(month)
    expect(change).toHaveBeenCalledExactlyOnceWith('month')
    render('month')
    expect(month!.getAttribute('aria-selected')).toBe('true')
    expect(host.querySelector('[role=tabpanel]:not([hidden])')?.getAttribute('aria-labelledby')).toBe(month!.id)
    expect(host.querySelector('[data-kp-segments-ready]')).toBeNull()
    expect(host.querySelector('[data-segment-size=md]')).not.toBeNull()
  }finally{act(()=>root.unmount());host.remove()}
})

test('physical A→B→A requests both keys independently of a delayed controlled A; retired drag suppresses only its own native click',()=>{
  const occurrence={requested:'A'},onChange=vi.fn()
  for(const hit of ['A','B','B','A','A'])if(crossSegmentDrag(occurrence,hit))onChange(hit)
  expect(onChange.mock.calls).toEqual([['B'],['A']])
  const fence={id:7,ended:false}
  expect(suppressSegmentPointerClick(fence,1,true,7)).toBe(true)
  expect(suppressSegmentPointerClick(fence,1,true,8)).toBe(false)
  expect(suppressSegmentPointerClick(fence,0,true,7)).toBe(false)
  expect(suppressSegmentPointerClick(fence,1,false,7)).toBe(false)
  expect(suppressSegmentPointerClick(fence,1,true,undefined)).toBe(false)
  fence.ended=true
  expect(suppressSegmentPointerClick(fence,1,true,undefined)).toBe(true)
})


// Mounted actual ownership hook with an explicit captured-state fault seam;
// no synthetic event is mislabeled trusted, and native gesture visual proof
// is still a separate browser gate.
test('same DOM tabs retire exact captured parent callback and caller owner; one-task pointerless fence expires',()=>{
  vi.useFakeTimers()
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const callA=vi.fn(),callB=vi.fn(),ownerA={},ownerB={}
  let current:ReturnType<typeof useSegmentDragOwnership>|null=null
  function Probe({owner,callback,selected}:{owner:object;callback:(key:string)=>void;selected:string}){
    const [strip,setStrip]=useState<HTMLDivElement|null>(null)
    const lease=useSegmentDragOwnership(strip,'A:B','horizontal',owner,callback)
    useLayoutEffect(()=>{current=lease},[lease])
    return <div ref={setStrip} data-selection={selected}/>
  }
  const render=(owner:object,callback:(key:string)=>void,selected:string)=>act(()=>root.render(<Probe {...{owner,callback,selected}}/>))
  try{
    render(ownerA,callA,'A')
    const strip=host.firstElementChild as HTMLDivElement
    const release=vi.fn();Object.defineProperty(strip,'hasPointerCapture',{configurable:true,value:()=>true});Object.defineProperty(strip,'releasePointerCapture',{configurable:true,value:release})
    const a=current as unknown as ReturnType<typeof useSegmentDragOwnership>
    a.drag.current={id:7,owner:strip,x:0,y:0,requested:'A',active:true,publication:a.publication,startedAt:10}
    a.suppressClick.current={id:7,ended:false,startedAt:10}
    render(ownerA,callA,'B') // controlled publication of selection alone preserves same capture
    expect(a.current()).toBe(true);expect(a.drag.current?.id).toBe(7);expect(release).not.toHaveBeenCalled()
    render(ownerA,callB,'B')
    const b=current as unknown as ReturnType<typeof useSegmentDragOwnership>
    expect(host.firstElementChild).toBe(strip);expect(a.current()).toBe(false);expect(b.current()).toBe(true)
    expect(a.drag.current).toBeNull();expect(release).toHaveBeenCalledExactlyOnceWith(7)
    const fence=b.suppressClick.current!;expect(fence.ended).toBe(false)
    act(()=>b.endOwnedPointer({isTrusted:true,pointerId:7,timeStamp:9,type:'pointerup',target:host}))
    expect(fence.ended).toBe(false);expect(suppressSegmentPointerClick(fence,1,true,7,9)).toBe(false)
    act(()=>b.endFence(fence));expect(suppressSegmentPointerClick(b.suppressClick.current,1,true,undefined)).toBe(true)
    act(()=>vi.runOnlyPendingTimers());expect(b.suppressClick.current).toBeNull()
    expect(suppressSegmentPointerClick(b.suppressClick.current,1,true,undefined)).toBe(false)
    b.drag.current={id:8,owner:strip,x:0,y:0,requested:'B',active:true,publication:b.publication,startedAt:20}
    b.suppressClick.current={id:8,ended:false,startedAt:20}
    render(ownerB,callB,'B')
    expect(b.current()).toBe(false);expect(b.drag.current).toBeNull();expect(release.mock.calls).toEqual([[7],[8]])
    const c=current as unknown as ReturnType<typeof useSegmentDragOwnership>
    c.clearFence()
    c.drag.current={id:9,owner:strip,x:0,y:0,requested:'B',active:false,publication:c.publication,startedAt:30}
    act(()=>c.endOwnedPointer({isTrusted:true,pointerId:9,timeStamp:29,type:'pointerup',target:host}))
    expect(c.drag.current?.id).toBe(9) // older release cannot clear new press
    act(()=>c.endOwnedPointer({isTrusted:true,pointerId:9,timeStamp:31,type:'pointerup',target:host}))
    expect(c.drag.current).toBeNull();expect(c.suppressClick.current).toBeNull()
    expect(release.mock.calls).toEqual([[7],[8]]) // no capture ever acquired
    expect(callA).not.toHaveBeenCalled();expect(callB).not.toHaveBeenCalled()
  }finally{act(()=>root.unmount());host.remove();vi.useRealTimers()}
})

test('a Spatial Glass name cannot replace locally authored segment tones',()=>{
  const root=document.createElement('div')
  const host=document.createElement('div')
  document.body.append(root);root.append(host)
  try {
    Object.assign(root.dataset,{theme:'slate',prismAppearanceChoice:'spatial-glass',mode:'desktop',motion:'refined',
      materialTier:'full',materialStyle:'optical',materialCapability:'backdrop',materialAccessibilityFallback:'inactive',
      transparency:'full',prismContentTier:'full'})
    const baseline=resolveMaterial({...defaultSpatialMaterial,surfaces:{...defaultSpatialMaterial.surfaces,content:{tier:'full',blur:8}}},defaultMaterialEnvironment)
    for(const [key,value] of Object.entries(baseline.tokens))if(key.startsWith('--material-content-')&&key.endsWith('-effective'))host.style.setProperty(key,value)
    host.style.setProperty('--setting-switch-track-off','#1d202d')
    host.style.setProperty('--segmented-track-surface','#496aa1')
    expect(readSegmentRole(root,host)?.settings.tint).toEqual([73,106,161])
    expect(readSegmentRole(root,host)?.settings.profile).toBeUndefined()
    host.style.removeProperty('--segmented-track-surface')
    host.style.setProperty('--kp-segment-track','#491234')
    expect(readSegmentRole(root,host)?.settings.tint).toEqual([73,18,52])
    host.style.setProperty('--kp-segment-track','color-mix(in srgb,blue 80%,red)')
    expect(readSegmentRole(root,host)).toBeNull()
  } finally {root.remove()}
})

test('moving Slate well keeps its shaded contact when crossing the track luminance',()=>{
  const source={width:100,height:48,data:Uint8ClampedArray.from({length:100*48*4},(_,i)=>[39,40,43,255][i%4]!)}
  const lens={left:12,top:4,width:76,height:40}
  const stock:SegmentPalette={track:[37,41,58,255],lens:[28,31,43,225],edge:[242,245,249,255],selectedInset:true,calibratedStockInset:true}
  for(const travel of [0,.2,.35,.3985,.413,.48,.6,.8,1]){
    const top=shadeSegmentPixel(source,50,4,1,1,lens,{...stock,travel},.92,true)
    expect(top[0]).toBeLessThanOrEqual(31)
    expect(top[3]).toBe(255)
  }
  const custom={...stock,calibratedStockInset:false}
  expect(shadeSegmentPixel(source,50,4,1,1,lens,{...custom,travel:1},1,true))
    .toEqual(shadeSegmentPixel(source,50,4,1,1,lens,custom,1,true))
})
