// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { PrismOpticalSurface, type PrismOpticalScene, type PrismOwnedFrameSample } from './PrismOpticalSurface'

;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
it('optional exact-owned-frame samples private publication, does one strict final check, and never falls back to mutable source sampling',()=>exercisePublication(false))
it('preserves a native held button across live scene revisions and retires it on ownership loss',()=>exercisePublication(true))
it('withdraws a joined action before a resized inner lobe can leave a stale ready witness',()=>exercisePublication(true,true))
it('rechecks notification exposure after a stationary opacity entrance without resizing its owner',()=>exercisePublication(false,false,true))
it('rebinds carousel light when an existing mounted surface changes from custom to stock optics',()=>exercisePublication(false,false,false,true))
function exercisePublication(button:boolean,action=false,notice=false,disc=false){
  let entering=notice
  const source=document.createElement('canvas'),mount=document.createElement(button?'button':'div')
  if(notice)mount.className='kinora-glass-notice'
  if(disc)mount.className='kp-carousel-compact-play'
  if(button)mount.className=action?'kp-action-button kp-action-joined':'kp-scene-button ds-btn-secondary'
  if(disc)vi.spyOn(mount,'getBoundingClientRect').mockReturnValue(new DOMRect(76,66,48,48))
  source.width=200;source.height=180;source.style.width='200px';source.style.height='180px';document.body.append(source,mount)
  const root=createRoot(mount),sourceRect=new DOMRect(0,0,200,180),faceRect=new DOMRect(60,60,80,60)
  const callbacks=new Map<number,FrameRequestCallback>()
  let frameClock=0
  let id=0,observe:IntersectionObserverCallback|undefined,observer:IntersectionObserver|undefined,writes=0,directSamples=0
  let exact=true,sampleAvailable=true
  const pixelsByCanvas=new WeakMap<HTMLCanvasElement,Uint8ClampedArray>()
  vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>{callbacks.set(++id,callback);return id})
  vi.stubGlobal('cancelAnimationFrame',(n:number)=>callbacks.delete(n))
  // RAF timestamps and performance.now() share the browser's monotonic clock.
  // Keep both on one explicit clock so suite scheduling cannot overtake the
  // future frame timestamps used below.
  vi.spyOn(performance,'now').mockImplementation(()=>frameClock)
  vi.stubGlobal('IntersectionObserver',class {
    constructor(callback:IntersectionObserverCallback){observe=callback;observer=this as unknown as IntersectionObserver}
    observe(){} disconnect(){}
  })
  let resizeLobe:(()=>void)|undefined
  vi.stubGlobal('ResizeObserver',class {
    constructor(private readonly notify:()=>void){}
    observe(node:Element){if(node.classList.contains('kp-action-glyph'))resizeLobe=this.notify}
    disconnect(){}
  })
  vi.stubGlobal('visualViewport',Object.assign(new EventTarget(),{offsetLeft:0,offsetTop:0,width:1024,height:768}))
  const rectSpy=vi.spyOn(HTMLCanvasElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLCanvasElement){return this===source?sourceRect:faceRect})
  const nativeStyle=globalThis.getComputedStyle.bind(globalThis)
  vi.spyOn(globalThis,'getComputedStyle').mockImplementation((element,pseudo)=>{
    const css=nativeStyle(element,pseudo)
    if(entering&&element===mount)return new Proxy(css,{get(target,k){return k==='opacity'?'0':Reflect.get(target,k,target)}})
    if(element instanceof HTMLCanvasElement&&element!==source)return new Proxy(css,{get(target,key){
      if(key==='width')return '80px';if(key==='height')return '60px';return Reflect.get(target,key,target)
    }})
    return css
  })
  const image=(width:number,height:number,data:Uint8ClampedArray=new Uint8ClampedArray(width*height*4))=>({width,height,data,colorSpace:'srgb'}) as ImageData
  const opaque=(width:number,height:number)=>{
    const frame=image(width,height)
    for(let i=0;i<frame.data.length;i+=4)frame.data.set([60,90,130,255],i)
    return frame
  }
  const ctxSpy=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this:HTMLCanvasElement){
    const canvas=this
    return {
      isContextLost:()=>false,
      clearRect:()=>pixelsByCanvas.set(canvas,new Uint8ClampedArray(canvas.width*canvas.height*4)),
      drawImage:()=>{directSamples++;pixelsByCanvas.set(canvas,opaque(canvas.width,canvas.height).data)},
      createImageData:(w:number,h:number)=>image(w,h),
      getImageData:(x:number,y:number,w:number,h:number)=>{
        const data=pixelsByCanvas.get(canvas)??new Uint8ClampedArray(canvas.width*canvas.height*4)
        return image(w,h,w===1&&h===1?data.slice((y*canvas.width+x)*4,(y*canvas.width+x)*4+4):data)
      },
      putImageData:(frame:ImageData)=>{if(canvas.parentElement===mount)writes++;pixelsByCanvas.set(canvas,frame.data.slice())},
    } as unknown as CanvasRenderingContext2D
  } as unknown as typeof HTMLCanvasElement.prototype.getContext)
  const flush=(now=frameClock)=>act(()=>{frameClock=now;const queue=[...callbacks.values()];callbacks.clear();for(const callback of queue)callback(frameClock)})
  const strict=vi.fn(()=>exact),fast=vi.fn(()=>true),readSample=vi.fn((request:PrismOwnedFrameSample)=>sampleAvailable?opaque(request.rasterWidth,request.rasterHeight):null)
  const ready=vi.fn()
  const render=(scene:PrismOpticalScene,profile?:'carousel-disc-dark'|'neutral-button-dark')=>act(()=>{
    const settings=action?{profile:'action-tint-dark',material:'hybrid',edgeFamily:'button',tint:[10,108,255]} as const
      :{profile:profile??(button?'neutral-button-dark' as const:undefined),...(disc?{material:'hybrid' as const,edgeFamily:'button' as const,frost:5}: {})}
    const layer=createElement(PrismOpticalSurface,{key:"layer",scene,radius:15,onReadyChange:ready,...settings})
    root.render(action?[layer,createElement('span',{key:'face',className:'kp-action-face'}),createElement('span',{key:'glyph',className:'kp-action-glyph'})]
      :disc?[layer,createElement('button',{key:'control',type:'button',className:'kp-carousel-rotation-toggle'})]:layer)
  })
  try{
    const first=new AbortController()
    render({source,bounds:sourceRect,revision:1,signal:first.signal,isCurrent:strict,ownedFrame:{isCurrent:fast,readSample}},disc?'neutral-button-dark':undefined)
    let glyphWidth=16
    if(action){
      mount.querySelector('.kp-action-face')!.getBoundingClientRect=()=>new DOMRect(74,74,30,32)
      mount.querySelector('.kp-action-glyph')!.getBoundingClientRect=()=>new DOMRect(108,74,glyphWidth,32)
    }
    const target=mount.querySelector('canvas')!
    act(()=>observe?.([{target,isIntersecting:true,boundingClientRect:faceRect,intersectionRect:faceRect,intersectionRatio:1,time:1,rootBounds:new DOMRect(0,0,1024,768)} as IntersectionObserverEntry],observer!))
    flush()
    if(notice){
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
      expect(writes).toBe(0)
      expect(callbacks.size).toBe(0)
      entering=false
      target.dispatchEvent(new Event('animationend',{bubbles:true}))
      expect(callbacks.size).toBe(0)
      mount.dispatchEvent(new Event('animationend'))
      mount.dispatchEvent(new Event('animationcancel'))
      expect(callbacks.size).toBe(1)
      flush()
      expect(target.hasAttribute('data-optical-ready')).toBe(true)
      expect(writes).toBe(1)
      mount.dispatchEvent(new Event('animationend'))
      expect(callbacks.size).toBe(0)
      act(()=>first.abort())
      mount.dispatchEvent(new Event('animationend'))
      flush()
      expect(writes).toBe(1)
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
      return
    }
    if(disc){
      const control=mount.querySelector<HTMLButtonElement>('.kp-carousel-rotation-toggle')!
      const brightness=()=>{
        const data=pixelsByCanvas.get(target)!
        let total=0
        for(let i=0;i<data.length;i+=4)total+=data[i]!+data[i+1]!+data[i+2]!
        return total
      }
      const start=performance.now()
      const customIdle=brightness()
      mount.dataset.discLight='scene'
      render({source,bounds:sourceRect,revision:2,signal:first.signal,isCurrent:strict,ownedFrame:{isCurrent:fast,readSample}},'carousel-disc-dark')
      flush(start+20)
      expect(target.hasAttribute('data-optical-ready')).toBe(true)
      const idle=brightness()
      act(()=>control.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true})))
      flush(start+100)
      expect(brightness()).toBeGreaterThan(idle)
      act(()=>control.dispatchEvent(new KeyboardEvent('keyup',{key:' ',bubbles:true})))
      flush(start+120)
      expect(brightness()).toBeGreaterThan(idle)
      render({source,bounds:sourceRect,revision:3,signal:first.signal,isCurrent:strict,ownedFrame:{isCurrent:fast,readSample}},'neutral-button-dark')
      flush(start+140)
      // Compare custom paint with its own idle frame, not the circular stock lens.
      expect(brightness()).toBe(customIdle)
      act(()=>control.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true})))
      flush(start+150)
      expect(brightness()).toBe(customIdle)
      render({source,bounds:sourceRect,revision:4,signal:first.signal,isCurrent:strict,ownedFrame:{isCurrent:fast,readSample}},'carousel-disc-dark')
      flush(start+160)
      expect(brightness()).toBe(idle)
      expect(mount.querySelector('button')).toBe(control)
      expect(mount.querySelector('canvas')).toBe(target)
      act(()=>control.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true})))
      flush(start+240)
      expect(brightness()).toBeGreaterThan(idle)
      act(()=>control.dispatchEvent(new KeyboardEvent('keyup',{key:' ',bubbles:true})))
      flush(start+260)
      expect(brightness()).toBeGreaterThan(idle)
      render({source,bounds:sourceRect,revision:5,signal:first.signal,isCurrent:strict,ownedFrame:{isCurrent:fast,readSample}},'carousel-disc-dark')
      flush(start+280)
      expect(brightness()).toBe(idle)
      expect(target.hasAttribute('data-optical-ready')).toBe(true)
      expect(callbacks.size).toBe(0)
      return
    }
    expect(readSample).toHaveBeenCalledTimes(1);expect(fast.mock.calls.length).toBeGreaterThan(1)
    expect(strict).toHaveBeenCalledTimes(1);expect(directSamples).toBe(0);expect(writes).toBe(1)
    expect(target.hasAttribute('data-optical-ready')).toBe(true)
    if(action){
      expect(resizeLobe).toBeDefined()
      glyphWidth=17
      act(()=>{resizeLobe!();resizeLobe!()})
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
      expect(target.style.visibility).toBe('hidden')
      expect(callbacks.size).toBe(1)
      flush()
      expect(writes).toBe(2)
      expect(target.hasAttribute('data-optical-ready')).toBe(true)
      return
    }
    if(button){
      const area=()=>pixelsByCanvas.get(target)!.filter((v,i)=>i%4===3&&v>0).length
      const idle=area()
      const publish=(revision:number,signal=first.signal)=>render({source,bounds:sourceRect,revision,signal,isCurrent:strict,ownedFrame:{isCurrent:fast,readSample}})
      const start=performance.now()
      act(()=>mount.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true})))
      flush(start+80)
      expect(area()).toBeGreaterThan(idle)
      publish(2)
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
      const before=writes
      flush(start+140)
      expect(area()).toBeGreaterThan(idle)
      expect(writes-before).toBe(1)
      expect(target.hasAttribute('data-optical-ready')).toBe(true)
      for(let frame=3;frame<12;frame++){
        publish(frame)
        expect(callbacks.size).toBe(1)
        flush(start+frame*80)
        expect(area()).toBeGreaterThan(idle)
      }
      act(()=>window.dispatchEvent(new KeyboardEvent('keyup',{key:' '})))
      for(let i=12;i<28;i++)flush(start+i*80)
      expect(area()).toBe(idle)
      expect(callbacks.size).toBe(0)
      act(()=>mount.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true})))
      flush(start+2300)
      expect(area()).toBeGreaterThan(idle)
      const second=new AbortController()
      publish(12,second.signal)
      flush(start+2400)
      expect(area()).toBe(idle)
      act(()=>mount.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true})))
      flush(start+2500)
      expect(area()).toBeGreaterThan(idle)
      act(()=>second.abort())
      expect(callbacks.size).toBe(0)
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
      return
    }
    exact=false;act(()=>window.dispatchEvent(new Event('resize')));flush()
    expect(readSample).toHaveBeenCalledTimes(2);expect(strict).toHaveBeenCalledTimes(2);expect(directSamples).toBe(0)
    expect(target.hasAttribute('data-optical-ready')).toBe(false)
    expect(target.style.visibility).toBe('hidden')
    expect(target.dataset.opticalDiagnostic).toBe('owned-frame-retired-before-ready')
    sampleAvailable=false;exact=true
    // Even with an unchanged source/signal/revision, an optional frame
    // authority replacement is a fresh renderer opportunity, not old ready.
    render({source,bounds:sourceRect,revision:1,signal:first.signal,isCurrent:strict,
      ownedFrame:{isCurrent:fast,readSample}})
    flush()
    expect(readSample).toHaveBeenCalledTimes(3);expect(strict).toHaveBeenCalledTimes(2);expect(directSamples).toBe(0)
    expect(target.hasAttribute('data-optical-ready')).toBe(false)
    // Ordinary existing scenes still use normal drawImage and their
    // original strict checks; the optional contract is not a new admission.
    const ordinary=new AbortController()
    render({source,bounds:sourceRect,revision:2,signal:ordinary.signal,isCurrent:()=>!ordinary.signal.aborted})
    flush();expect(directSamples).toBe(1);expect(target.hasAttribute('data-optical-ready')).toBe(true)
  }finally{
    act(()=>root.unmount());source.remove();mount.remove();ctxSpy.mockRestore();rectSpy.mockRestore();vi.restoreAllMocks();vi.unstubAllGlobals()
    expect(callbacks.size).toBe(0)
  }
}
