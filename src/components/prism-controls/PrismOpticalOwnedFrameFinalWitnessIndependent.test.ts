// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { PrismOpticalSurface, type PrismOpticalScene, type PrismOwnedFrameSample } from './PrismOpticalSurface'

;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
it.each(['before','after'] as const)('strict final witness fences reentrant displayed mutation %s readiness',(when)=>{
  const source=document.createElement('canvas'),mount=document.createElement('div')
  source.width=200;source.height=180;source.style.width='200px';source.style.height='180px';document.body.append(source,mount)
  const root=createRoot(mount),sourceRect=new DOMRect(0,0,200,180),faceRect=new DOMRect(60,60,80,60)
  const callbacks=new Map<number,FrameRequestCallback>()
  let id=0,observe:IntersectionObserverCallback|undefined,observer:IntersectionObserver|undefined,writes=0,directSamples=0
  const pixelsByCanvas=new WeakMap<HTMLCanvasElement,Uint8ClampedArray>()
  vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>{callbacks.set(++id,callback);return id})
  vi.stubGlobal('cancelAnimationFrame',(n:number)=>callbacks.delete(n))
  vi.stubGlobal('IntersectionObserver',class {
    constructor(callback:IntersectionObserverCallback){observe=callback;observer=this as unknown as IntersectionObserver}
    observe(){} disconnect(){}
  })
  vi.stubGlobal('ResizeObserver',class {observe(){} disconnect(){}})
  vi.stubGlobal('visualViewport',Object.assign(new EventTarget(),{offsetLeft:0,offsetTop:0,width:1024,height:768}))
  const rectSpy=vi.spyOn(HTMLCanvasElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLCanvasElement){return this===source?sourceRect:faceRect})
  const nativeStyle=globalThis.getComputedStyle.bind(globalThis)
  vi.spyOn(globalThis,'getComputedStyle').mockImplementation((element,pseudo)=>{
    const css=nativeStyle(element,pseudo)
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
  const flush=()=>act(()=>{const queue=[...callbacks.values()];callbacks.clear();for(const callback of queue)callback(0)})
  const original=opaque(source.width,source.height).data
  const visible=original.slice();pixelsByCanvas.set(source,visible)
  let fullChecked=false,changed=false,callbacksAfterStrict=0
  const strict=vi.fn(()=>{fullChecked=true;return visible.every((value,i)=>value===original[i])})
  const fast=vi.fn(()=>{if(fullChecked)callbacksAfterStrict++;return true}),readSample=vi.fn((request:PrismOwnedFrameSample)=>opaque(request.rasterWidth,request.rasterHeight))
  const ready=vi.fn()
  const getBounds=()=>{
    // Exact V4.3 RED attempted this in a getBounds callback AFTER strict.
    // V4.4 must make that callback unreachable, not deliberately recreate the
    // attack. The separate before case actually corrupts the source during
    // the last geometry check after target write, before strict equality.
    if(fullChecked)callbacksAfterStrict++
    if((when==='before'?!fullChecked&&writes>0:fullChecked)&&!changed){
      visible[(54*source.width+54)*4]=255;changed=true
    }
    return sourceRect
  }
  const render=(scene:PrismOpticalScene)=>act(()=>root.render(createElement(PrismOpticalSurface,{scene,radius:15,onReadyChange:ready})))
  try{
    const first=new AbortController()
    render({source,bounds:sourceRect,getBounds,revision:1,signal:first.signal,isCurrent:strict,ownedFrame:{isCurrent:fast,readSample}})
    const target=mount.querySelector('canvas')!
    act(()=>observe?.([{target,isIntersecting:true,boundingClientRect:faceRect,intersectionRect:faceRect,intersectionRatio:1,time:1,rootBounds:new DOMRect(0,0,1024,768)} as IntersectionObserverEntry],observer!))
    flush()
    expect(strict).toHaveBeenCalledTimes(1)
    expect(callbacksAfterStrict).toBe(0)
    expect(directSamples).toBe(0)
    if(when==='before'){
      expect(changed).toBe(true)
      expect(visible[(54*source.width+54)*4]).toBe(255)
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
      expect(target.style.visibility).toBe('hidden')
    }else{
      expect(changed).toBe(false)
      expect(visible[(54*source.width+54)*4]).toBe(original[(54*source.width+54)*4])
      expect(target.hasAttribute('data-optical-ready')).toBe(true)
      expect(target.style.visibility).toBe('visible')
    }
  }finally{
    act(()=>root.unmount());source.remove();mount.remove();ctxSpy.mockRestore();rectSpy.mockRestore();vi.restoreAllMocks();vi.unstubAllGlobals()
    expect(callbacks.size).toBe(0)
  }
})
