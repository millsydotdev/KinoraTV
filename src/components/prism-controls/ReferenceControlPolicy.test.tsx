// @vitest-environment happy-dom
import { act, useLayoutEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useReferenceControlPolicy, useReferenceControlBend } from './ReferenceControlBend'
import { PrismReferenceInput, referenceInputFaces } from './PrismReferenceInput'

const rootAttributes = ['data-material-style','data-material-capability','data-transparency','data-material-accessibility-fallback','data-motion','data-mode'] as const
function installAuthority() {
  const root=document.documentElement
  const previous=rootAttributes.map(name=>[name,root.getAttribute(name)] as const)
  const values=['optical','backdrop','full','inactive','refined','desktop']
  rootAttributes.forEach((name,index)=>root.setAttribute(name,values[index]!))
  const originalStyle=root.getAttribute('style')
  root.style.setProperty('--material-content-tier-effective','full')
  root.style.setProperty('--material-content-filter-effective','saturate(1.4) blur(8px)')
  let reduced=false
  const listeners=new Set<()=>void>()
  vi.stubGlobal('matchMedia',vi.fn((query:string)=>({
    get matches(){return query.includes('prefers-reduced-motion')&&reduced},
    media:query,addEventListener:(_type:string,listener:()=>void)=>listeners.add(listener),
    removeEventListener:(_type:string,listener:()=>void)=>listeners.delete(listener),
  })))
  vi.stubGlobal('CSS',{supports:()=>true})
  return { root, reduce(){reduced=true;listeners.forEach(listener=>listener())}, restore(){
    for(const [name,value] of previous)if(value===null)root.removeAttribute(name);else root.setAttribute(name,value)
    if(originalStyle===null)root.removeAttribute('style');else root.setAttribute('style',originalStyle)
    vi.unstubAllGlobals()
  }}
}

it('uses the live local role and retires optical and motion admission on real mounted owner changes',async()=>{
  const previous=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
  const authority=installAuthority(),host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  function Probe(){
    const owner=useRef<HTMLDivElement>(null),policy=useReferenceControlPolicy(owner)
    return <div ref={owner} data-probe="" data-backdrop={policy.backdrop} data-displacement={policy.displacement} data-motion={policy.motion}
      style={{'--material-content-tier-effective':'full','--material-content-filter-effective':'saturate(1.4) blur(8px)'} as React.CSSProperties}/>
  }
  try{
    await act(async()=>root.render(<Probe/>))
    const probe=host.querySelector<HTMLElement>('[data-probe]')!
    expect(probe.dataset.displacement).toBe('true')
    await act(async()=>{probe.style.setProperty('--material-content-tier-effective','solid');probe.style.setProperty('--material-content-filter-effective','none')})
    expect(probe.dataset.backdrop).toBe('false');expect(probe.dataset.displacement).toBe('false')
    await act(async()=>{probe.style.setProperty('--material-content-tier-effective','full');probe.style.setProperty('--material-content-filter-effective','saturate(1.4) blur(8px)')})
    expect(probe.dataset.displacement).toBe('true')
    await act(async()=>authority.root.removeAttribute('data-material-capability'))
    expect(probe.dataset.displacement).toBe('false')
    await act(async()=>authority.root.setAttribute('data-material-capability','backdrop'))
    expect(probe.dataset.displacement).toBe('true')
    await act(async()=>authority.root.removeAttribute('data-transparency'))
    expect(probe.dataset.backdrop).toBe('false');expect(probe.dataset.motion).toBe('false')
    await act(async()=>authority.root.setAttribute('data-transparency','full'))
    expect(probe.dataset.displacement).toBe('true')
    await act(async()=>authority.root.removeAttribute('data-mode'))
    expect(probe.dataset.backdrop).toBe('false');expect(probe.dataset.displacement).toBe('false')
    await act(async()=>authority.root.setAttribute('data-mode','unknown'))
    expect(probe.dataset.displacement).toBe('false')
    await act(async()=>authority.root.setAttribute('data-mode','desktop'))
    expect(probe.dataset.displacement).toBe('true')
    await act(async()=>authority.reduce())
    expect(probe.dataset.backdrop).toBe('false');expect(probe.dataset.displacement).toBe('false');expect(probe.dataset.motion).toBe('false')
  }finally{await act(async()=>root.unmount());host.remove();authority.restore();(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=previous}
})

it('cancels actual owned animation handles when dynamic reduced motion arrives, keeping the native error',async()=>{
  const previous=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
  const authority=installAuthority(),host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const saved=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'animate')
  const handles:Array<{cancel:ReturnType<typeof vi.fn>}>=[]
  const animate=vi.fn((_frames:Keyframe[],_options:KeyframeAnimationOptions)=>{const handle={cancel:vi.fn()};handles.push(handle);return handle})
  Object.defineProperty(HTMLElement.prototype,'animate',{configurable:true,value:animate})
  try{
    await act(async()=>root.render(<PrismReferenceInput label="Email" optical={false}/>))
    await act(async()=>root.render(<PrismReferenceInput label="Email" error="Check email" optical={false}/>))
    expect(handles.length).toBe(2)
    const [errorFrames,errorOptions]=animate.mock.calls[1]!
    expect(errorFrames.every(frame=>frame.opacity===1)).toBe(true)
    expect(errorOptions.fill).toBe('none')
    const input=host.querySelector('input')!,error=host.querySelector('[role="alert"]')!
    expect(input.getAttribute('aria-describedby')).toContain(error.id)
    await act(async()=>authority.reduce())
    expect(handles.every(handle=>handle.cancel.mock.calls.length===1)).toBe(true)
    expect(error.textContent).toBe('Check email')
    expect(input.getAttribute('aria-describedby')).toContain(error.id)
  }finally{
    await act(async()=>root.unmount());host.remove()
    if(saved)Object.defineProperty(HTMLElement.prototype,'animate',saved);else Reflect.deleteProperty(HTMLElement.prototype,'animate')
    authority.restore();(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=previous
  }
})

it('computes the exact outer-clear retreat and actual middle Clear/drop/tail in both directions',()=>{
  const shell={left:10,top:20,width:300,height:100},container={left:20,top:40,width:288,height:48}
  const edge=referenceInputFaces(shell,container,{left:260,top:40,width:48,height:48},48,false)
  expect(edge.body?.width).toBe(228)
  expect(edge.drop).toEqual({left:250,top:20,width:48,height:48})
  expect(edge.tail).toBeNull()
  const middle=referenceInputFaces(shell,container,{left:210,top:40,width:48,height:48},48,false)
  expect(middle.drop?.left).toBe(200)
  expect(middle.body?.width).toBe(178)
  expect(middle.tail).toEqual({left:260,top:20,width:38,height:48})
  const rtl=referenceInputFaces(shell,container,{left:20,top:40,width:48,height:48},48,true)
  expect(rtl.drop?.left).toBe(10);expect(rtl.body).toEqual({left:70,top:20,width:228,height:48})
  expect(referenceInputFaces(shell,container,null,48,false).body?.width).toBe(288)
})

it('mounts the actual bend owner and retires its old map on a retreat generation until measured width is current',async()=>{
  const previous=(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  let actual=288
  const callbacks=new Set<()=>void>(),paint=vi.fn()
  vi.stubGlobal('ResizeObserver',class {
    constructor(readonly callback:()=>void){callbacks.add(callback)}
    observe(){} unobserve(){} disconnect(){callbacks.delete(this.callback)}
  })
  const original=HTMLElement.prototype.getBoundingClientRect
  const rect=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
    return this.hasAttribute('data-bend-probe')?new DOMRect(0,0,actual,48):original.call(this)
  })
  const context=Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype,'getContext')
  const encode=Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype,'toDataURL')
  // Only the browser's map-encoding boundary is authored in Happy DOM.
  // The real vector generation, observer, state and owner retirement run.
  // This is not optical canvas presentation or screenshot evidence.
  Object.defineProperty(HTMLCanvasElement.prototype,'getContext',{configurable:true,value:()=>({
    createImageData:(width:number,height:number)=>({data:new Uint8ClampedArray(width*height*4)}),putImageData:paint,
  })})
  Object.defineProperty(HTMLCanvasElement.prototype,'toDataURL',{configurable:true,value:()=> 'data:image/png;base64,fixture'})
  const commits:Array<{generation:string;width:number|null}>=[]
  function Probe({width,generation}:{width:number;generation:string}){
    const face=useRef<HTMLDivElement>(null)
    const bend=useReferenceControlBend(face,{height:48,radius:24,bevel:10,scale:8},true,false,{expectedWidth:width,generation})
    useLayoutEffect(()=>{commits.push({generation,width:bend.width})},[generation,bend.width])
    return <div ref={face} data-bend-probe="" data-map-width={bend.width??undefined}/>
  }
  try{
    await act(async()=>root.render(<Probe width={288} generation="merged"/>))
    const probe=host.querySelector<HTMLElement>('[data-bend-probe]')!
    expect(probe.dataset.mapWidth).toBe('288');expect(paint).toHaveBeenCalled()
    await act(async()=>root.render(<Probe width={228} generation="retreated"/>))
    expect(probe.dataset.mapWidth).toBeUndefined()
    expect(commits.some(commit=>commit.generation==='retreated'&&commit.width===null)).toBe(true)
    await act(async()=>{actual=241.5;callbacks.forEach(callback=>callback())})
    expect(probe.dataset.mapWidth).toBeUndefined()
    await act(async()=>{actual=228;callbacks.forEach(callback=>callback())})
    expect(probe.dataset.mapWidth).toBe('228')
    await act(async()=>{actual=230;callbacks.forEach(callback=>callback())})
    expect(probe.dataset.mapWidth).toBeUndefined()
  }finally{
    await act(async()=>root.unmount());host.remove();rect.mockRestore();vi.unstubAllGlobals()
    if(context)Object.defineProperty(HTMLCanvasElement.prototype,'getContext',context);else Reflect.deleteProperty(HTMLCanvasElement.prototype,'getContext')
    if(encode)Object.defineProperty(HTMLCanvasElement.prototype,'toDataURL',encode);else Reflect.deleteProperty(HTMLCanvasElement.prototype,'toDataURL')
    ;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=previous
  }
})
