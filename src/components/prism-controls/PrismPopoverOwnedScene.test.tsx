// @vitest-environment happy-dom
import { act, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SELECT_OWNED_SCENE, useOwnedPopoverScene, type OwnedComparisonSceneConfig } from './PrismPopoverOwnedScene'
import type { PrismOpticalScene } from './PrismOpticalSurface'

;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

// HappyDOM has no real Canvas2D layout/framebuffer. This explicit mounted
// fault-injection context models the real pixel readback contract only;
// actual browser paint/geometry remains a separate acceptance gate.
class PixelContext {
  private pixels=new Uint8ClampedArray(0)
  private width=0
  private height=0
  private scaleX=1
  private scaleY=1
  private lines:{x:number;y:number}[]=[]
  fillStyle='#25282e'
  strokeStyle='#343941'
  lineWidth=1
  globalAlpha=1
  globalCompositeOperation='source-over'
  lost=false
  dirtyOnResize=false
  noClear=false
  noFill=false
  noStroke=false
  failRead=false
  partialAlpha=false
  noCopy=false
  constructor(readonly source:HTMLCanvasElement){}
  private ensure(){
    const {width,height}=this.source
    if(width!==this.width||height!==this.height){
      this.width=width;this.height=height;this.pixels=new Uint8ClampedArray(width*height*4)
      if(this.dirtyOnResize)this.pixels[3]=255
    }
  }
  private color(value:string){return [1,3,5].map(index=>parseInt(value.slice(index,index+2),16))}
  private paint(x:number,y:number,rgb:number[]){
    if(x<0||y<0||x>=this.width||y>=this.height)return
    this.pixels.set([...rgb,255],(y*this.width+x)*4)
  }
  isContextLost(){return this.lost}
  setTransform(x:number,_b:number,_c:number,y:number){this.scaleX=x;this.scaleY=y}
  clearRect(){this.ensure();if(!this.noClear)this.pixels.fill(0)}
  fillRect(){this.ensure();if(this.noFill)return;const rgb=this.color(this.fillStyle);for(let y=0;y<this.height;y++)for(let x=0;x<this.width;x++)this.paint(x,y,rgb)}
  beginPath(){this.lines=[]}
  moveTo(x:number,y:number){this.lines.push({x,y})}
  lineTo(){}
  stroke(){
    if(this.noStroke)return
    const rgb=this.color(this.strokeStyle)
    for(const line of this.lines){
      if(line.y===0){const x=Math.floor(line.x*this.scaleX);for(let y=0;y<this.height;y++)this.paint(x,y,rgb)}
      else {const y=Math.floor(line.y*this.scaleY);for(let x=0;x<this.width;x++)this.paint(x,y,rgb)}
    }
    if(this.partialAlpha)this.pixels[(this.width+1)*4+3]=0
  }
  getImageData(x:number,y:number,width:number,height:number){
    if(this.failRead)throw Error('test readback failure')
    this.ensure()
    const data=new Uint8ClampedArray(width*height*4)
    for(let row=0;row<height;row++)for(let col=0;col<width;col++){
      const start=((y+row)*this.width+x+col)*4
      data.set(this.pixels.subarray(start,start+4),(row*width+col)*4)
    }
    return {width,height,data,colorSpace:'srgb'} as ImageData
  }
  createImageData(width:number,height:number){return {width,height,data:new Uint8ClampedArray(width*height*4),colorSpace:'srgb'} as ImageData}
  putImageData(frame:ImageData){this.ensure();if(!this.noCopy)this.pixels.set(frame.data)}
  drawImage(source:HTMLCanvasElement,sx:number,sy:number,sw:number,sh:number,dx:number,dy:number,dw:number,dh:number){
    this.ensure()
    const input=source.getContext('2d')!.getImageData(0,0,source.width,source.height)
    // Integer source/destination crop witness only; not a browser
    // interpolation implementation or visual qualification.
    for(let y=0;y<dh;y++)for(let x=0;x<dw;x++){
      const ix=Math.floor(sx+x*sw/dw),iy=Math.floor(sy+y*sh/dh)
      const from=(iy*source.width+ix)*4,to=((dy+y)*this.width+dx+x)*4
      this.pixels.set(input.data.subarray(from,from+4),to)
    }
  }
  corruptOpaquePixel(x:number,y:number){this.ensure();this.pixels.set([255,0,255,255],(y*this.width+x)*4)}
  blank(){this.ensure();this.pixels.fill(0)}
}

let observers:Set<FixtureResizeObserver>
class FixtureResizeObserver {
  readonly elements=new Set<Element>()
  constructor(private readonly callback:ResizeObserverCallback){observers.add(this)}
  observe(element:Element){this.elements.add(element)}
  unobserve(element:Element){this.elements.delete(element)}
  disconnect(){this.elements.clear();observers.delete(this)}
  emit(){this.callback([],this as unknown as ResizeObserver)}
}
beforeEach(()=>{observers=new Set();vi.stubGlobal('ResizeObserver',FixtureResizeObserver)})
afterEach(()=>vi.unstubAllGlobals())
const tick=async()=>{await act(async()=>{await new Promise(resolve=>requestAnimationFrame(resolve))})}

function mount(configure?:(context:PixelContext)=>void,config?:OwnedComparisonSceneConfig){
  const shell=document.createElement('div');document.body.append(shell);const root=createRoot(shell)
  let current:PrismOpticalScene|null=null,context:PixelContext|null=null
  let source:HTMLCanvasElement|null=null,owner:HTMLElement|null=null
  let left=10,top=20,width=108,height=108
  const rect=()=>new DOMRect(left,top,width,height)
  function Probe({light}:{light:boolean}){
    const refs=useOwnedPopoverScene(light,config)
    useLayoutEffect(()=>{current=refs.scene},[refs.scene])
    return <main ref={node=>{
      refs.owner.current=node
      if(node){owner=node;Object.defineProperty(node,'getBoundingClientRect',{value:rect,configurable:true})}
    }} {...{[config?.ownerAttribute??'data-popover-parity-study']:''}}><canvas ref={node=>{
      refs.canvas.current=node
      if(node){
        source=node;Object.defineProperty(node,'getBoundingClientRect',{value:rect,configurable:true})
        if(!context){context=new PixelContext(node);configure?.(context)}
        Object.defineProperty(node,'getContext',{value:()=>context,configurable:true})
      }
    }} aria-hidden="true"/></main>
  }
  const render=(light=false)=>act(()=>root.render(<Probe light={light}/>))
  render()
  return {shell,render,scene:()=>current,source:()=>source!,owner:()=>owner!,context:()=>context!,
    move:(x:number,y:number)=>{left=x;top=y},resize:(w:number,h:number)=>{width=w;height=h},
    cleanup:()=>{act(()=>root.unmount());shell.remove()}}
}
describe('mounted actual owned scene publication with explicit framebuffer fault injection',()=>{
  it('publishes the pinned Select stage through the visible exact-owner canvas path',async()=>{
    const f=mount(undefined,SELECT_OWNED_SCENE)
    try{
      await tick()
      const scene=f.scene()!
      expect(scene).not.toBeNull()
      expect(scene.source).toBe(f.source())
      expect(scene.isCurrent()).toBe(true)
      expect(f.owner().hasAttribute('data-select-parity-study')).toBe(true)
      expect(SELECT_OWNED_SCENE).toMatchObject({darkBackground:'#121315',lightBackground:'#ececee',gridStep:40,columns:13,rows:7,verticalOffset:-24})
    }finally{f.cleanup()}
  })
  it.each([
    ['uncleared',(c:PixelContext)=>{c.dirtyOnResize=true;c.noClear=true}],
    ['unpainted',(c:PixelContext)=>{c.noFill=true}],
    ['unstroked',(c:PixelContext)=>{c.noStroke=true}],
    ['unreadable',(c:PixelContext)=>{c.failRead=true}],
    ['transparent hole',(c:PixelContext)=>{c.partialAlpha=true}],
  ] as const)('does not publish %s backing despite returning from canvas methods',async(_label,configure)=>{
    const f=mount(configure)
    try{await tick();expect(f.scene()).toBeNull()}finally{f.cleanup()}
  })
  it('publishes a witnessed opaque base/grid only, retires exact source/owner ABA before observer callback, and renews from actual current geometry',async()=>{
    const f=mount()
    try{
      await tick();const a=f.scene()!
      expect(a).not.toBeNull();expect(a.source).toBe(f.source());expect(a.isCurrent()).toBe(true)
      const source=f.source(),owner=f.owner()
      await act(async()=>{source.remove();owner.append(source);expect(a.isCurrent()).toBe(false);expect(a.signal.aborted).toBe(true)})
      await tick();const b=f.scene()!
      expect(b.signal).not.toBe(a.signal);expect(b.isCurrent()).toBe(true)
      await act(async()=>{owner.remove();f.shell.append(owner);expect(b.isCurrent()).toBe(false)})
      await tick();const c=f.scene()!
      expect(c.signal).not.toBe(b.signal);expect(c.isCurrent()).toBe(true)
      await act(async()=>{const old=source.width;source.width=old+1;source.width=old;expect(c.isCurrent()).toBe(false)})
      await tick();const d=f.scene()!
      expect(d.signal).not.toBe(c.signal);expect(d.isCurrent()).toBe(true)
      await act(async()=>{f.move(30,40);expect(d.isCurrent()).toBe(false)})
      await tick();const e=f.scene()!
      expect(e.bounds).toEqual({left:30,top:40,width:108,height:108});expect(e.isCurrent()).toBe(true)
      await act(async()=>{f.context().blank();expect(e.isCurrent()).toBe(false);expect(e.signal.aborted).toBe(true)})
      await tick();expect(f.scene()?.isCurrent()).toBe(true)
    }finally{f.cleanup()}
  })
  it('retires on resize/scroll, revalidates exact same source and does not sample a detached/foreign owner',async()=>{
    const f=mount()
    try{
      await tick();const a=f.scene()!
      expect([...observers].some(o=>o.elements.has(f.source())&&o.elements.has(f.owner()))).toBe(true)
      act(()=>{f.resize(144,108);for(const observer of observers)observer.emit();expect(a.signal.aborted).toBe(true)})
      await tick();const b=f.scene()!
      expect(b.bounds.width).toBe(144);expect(b.isCurrent()).toBe(true)
      act(()=>window.dispatchEvent(new Event('scroll')))
      expect(b.signal.aborted).toBe(true);await tick()
      const c=f.scene()!;expect(c.isCurrent()).toBe(true)
      const foreign=document.createElement('div');f.shell.append(foreign)
      await act(async()=>{foreign.append(f.source());expect(c.isCurrent()).toBe(false)})
      await tick();expect(f.scene()).toBeNull()
      await act(async()=>f.owner().append(f.source()))
      await tick();expect(f.scene()?.isCurrent()).toBe(true)
      foreign.remove()
    }finally{f.cleanup()}
  })
  it('Canvas2D context loss aborts synchronously, never prevents restoration, and stays retired across theme revision until actual restoration event',async()=>{
    const f=mount()
    try{
      await tick();const a=f.scene()!,source=f.source()
      const lost=new Event('contextlost',{cancelable:true})
      act(()=>{f.context().lost=true;source.dispatchEvent(lost);expect(a.signal.aborted).toBe(true)})
      expect(lost.defaultPrevented).toBe(false)
      await tick();expect(f.scene()).toBeNull()
      // Context method returning healthy is not itself a restoration event.
      f.context().lost=false;f.render(true);await tick();expect(f.scene()).toBeNull()
      act(()=>source.dispatchEvent(new Event('contextrestored')))
      await tick();const b=f.scene()!
      expect(b.signal).not.toBe(a.signal);expect(Number(b.revision)).toBeGreaterThan(Number(a.revision));expect(b.isCurrent()).toBe(true)
      expect(f.context().getImageData(18,18,1,1).data).toEqual(new Uint8ClampedArray([231,233,237,255]))
      f.context().lost=true
      expect(b.isCurrent()).toBe(false);expect(b.signal.aborted).toBe(true)
      // Actual method-level loss is also sticky before an event arrives.
      f.context().lost=false;f.render(false);await tick();expect(f.scene()).toBeNull()
      act(()=>source.dispatchEvent(new Event('contextrestored')))
      await tick();expect(f.scene()?.isCurrent()).toBe(true)
    }finally{f.cleanup()}
  })
})

it('private exact snapshot crop never samples visibly corrupted source bytes and strict permission retires that publication',async()=>{
  const f=mount(),contexts=new Map<HTMLCanvasElement,PixelContext>()
  const spy=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this:HTMLCanvasElement){
    let context=contexts.get(this);if(!context){context=new PixelContext(this);contexts.set(this,context)}
    return context as unknown as CanvasRenderingContext2D
  } as unknown as typeof HTMLCanvasElement.prototype.getContext)
  try{
    await tick();const scene=f.scene()!,frame=scene.ownedFrame!
    expect(scene.isCurrent()).toBe(true)
    const request={sourceRect:{left:48,top:48,width:16,height:16},rasterWidth:16,rasterHeight:16}
    const original=f.context().getImageData(48,48,16,16).data
    const first=frame.readSample(request)!
    expect(first.data).toEqual(original);expect(contexts.size).toBe(2)
    // Returned crop is a fresh readback, not the private witnessed backing.
    first.data[0]=255
    expect(frame.readSample(request)?.data).toEqual(original)
    f.context().corruptOpaquePixel(54,54)
    expect(frame.isCurrent()).toBe(true) // fast geometry/witness, not full authority
    expect(frame.readSample(request)?.data).toEqual(original)
    expect(f.context().getImageData(54,54,1,1).data).toEqual(new Uint8ClampedArray([255,0,255,255]))
    expect(scene.isCurrent()).toBe(false);expect(scene.signal.aborted).toBe(true)
    expect(frame.readSample(request)).toBeNull()
  }finally{f.cleanup();spy.mockRestore()}
})
it('rejects a no-op private snapshot copy instead of returning unwitnessed pixels',async()=>{
  const f=mount(),contexts=new Map<HTMLCanvasElement,PixelContext>()
  const spy=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this:HTMLCanvasElement){
    let context=contexts.get(this);if(!context){context=new PixelContext(this);context.noCopy=true;contexts.set(this,context)}
    return context as unknown as CanvasRenderingContext2D
  } as unknown as typeof HTMLCanvasElement.prototype.getContext)
  try{
    await tick();const scene=f.scene()!,frame=scene.ownedFrame!
    expect(scene.isCurrent()).toBe(true)
    act(()=>{
      expect(frame.readSample({sourceRect:{left:48,top:48,width:16,height:16},rasterWidth:16,rasterHeight:16})).toBeNull()
      expect(scene.signal.aborted).toBe(true)
    })
    expect(f.scene()).toBeNull()
  }finally{f.cleanup();spy.mockRestore()}
})

it('complete source equality is last: no context/witness callback can corrupt an unprobed byte after it',async()=>{
  const f=mount()
  try{
    await tick();const scene=f.scene()!,ctx=f.context(),source=f.source()
    expect(scene.isCurrent()).toBe(true)
    const read=ctx.getImageData.bind(ctx),health=ctx.isContextLost.bind(ctx)
    let fullRead=false,after=0
    const attack=()=>{if(fullRead){after++;ctx.corruptOpaquePixel(54,54)}}
    ctx.getImageData=(x,y,w,h)=>{attack();const pixels=read(x,y,w,h);if(w===source.width&&h===source.height)fullRead=true;return pixels}
    ctx.isContextLost=()=>{attack();return health()}
    expect(scene.isCurrent()).toBe(true)
    expect(fullRead).toBe(true);expect(after).toBe(0)
    expect(read(54,54,1,1).data).toEqual(new Uint8ClampedArray([37,40,46,255]))
  }finally{f.cleanup()}
})
it('an actual unprobed byte mutation during earlier fast source check is rejected by the final full equality',async()=>{
  const f=mount()
  try{
    await tick();const scene=f.scene()!,ctx=f.context()
    const read=ctx.getImageData.bind(ctx)
    let changed=false
    ctx.getImageData=(x,y,w,h)=>{
      if(!changed&&w===1&&h===1){changed=true;ctx.corruptOpaquePixel(54,54)}
      return read(x,y,w,h)
    }
    act(()=>{expect(scene.isCurrent()).toBe(false);expect(scene.signal.aborted).toBe(true)})
    expect(changed).toBe(true)
  }finally{f.cleanup()}
})
