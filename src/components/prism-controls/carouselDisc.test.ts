// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {discResponse, exposeDisc, observeDisc} from './carouselDisc'

it('retains perceptible bounced light at mid-release without clipping the held highlight',()=>{
  const paint=(energy:number)=>{
    const pixel=new Uint8ClampedArray([167,61,28,255])
    exposeDisc(pixel,1,1,{energy,x:.5,y:.5,radius:2,growth:0,moving:true})
    return pixel
  }
  const held=paint(1),half=paint(discResponse(550,700).energy),rest=paint(0)
  expect(half[1]).toBeGreaterThan(98)
  expect(half[1]).toBeLessThan(held[1]!)
  expect(held[2]).toBeGreaterThan(88)
  expect(held[1]).toBeLessThan(180)
  expect(Array.from(rest)).toEqual([167,61,28,255])
})
describe('rotation light ownership',()=>{
  let parent:HTMLDivElement, host:HTMLDivElement, button:HTMLButtonElement, canvas:HTMLCanvasElement
  let disc:NonNullable<ReturnType<typeof observeDisc>>, admitted=true
  const sample=()=>disc.sample(performance.now())
  const fire=(type:string,id=3)=>{
    button.dispatchEvent(new PointerEvent(type,{pointerId:id,button:0,isPrimary:true,clientX:12,clientY:24,bubbles:true}))
  }
  beforeEach(()=>{
    vi.useFakeTimers({toFake:['performance']})
    admitted=true
    parent=document.body.appendChild(document.createElement('div'))
    host=parent.appendChild(document.createElement('div'))
    host.className='kp-carousel-compact-play'
    host.dataset.discLight='scene'
    vi.spyOn(host,'getBoundingClientRect').mockReturnValue(new DOMRect(0,0,48,48))
    canvas=host.appendChild(document.createElement('canvas'))
    canvas.dataset.opticalReady=''
    button=host.appendChild(document.createElement('button'))
    button.className='kp-carousel-rotation-toggle'
    disc=observeDisc(canvas,()=>{},()=>admitted)!
  })
  afterEach(()=>{disc.dispose();parent.remove();vi.useRealTimers();vi.restoreAllMocks()})
  it('preserves a sub-frame tap and honours the minimum total light dwell',()=>{
    fire('pointerdown')
    vi.advanceTimersByTime(10);fire('pointerup')
    vi.advanceTimersByTime(180)
    expect(sample()).toMatchObject({energy:1,x:.25,y:.5,moving:true})
    vi.advanceTimersByTime(510)
    expect(sample().energy).toBeCloseTo(discResponse(500,200).energy,6)
    vi.advanceTimersByTime(2000)
    expect(sample()).toMatchObject({energy:0,moving:false})
  })
  it('completes a short tap without flashing immediately to full illumination',()=>{
    fire('pointerdown');vi.advanceTimersByTime(32);fire('pointerup')
    const measure=()=>{
      const pixel=new Uint8ClampedArray([160,60,30,255])
      exposeDisc(pixel,1,1,sample())
      return pixel[1]!
    }
    const first=measure()
    vi.advanceTimersByTime(64)
    expect(first).toBeGreaterThan(60)
    expect(measure()).toBeGreaterThan(first+12)
  })
  it('tracks the primary occurrence and retires a held pointer on cancellation',()=>{
    fire('pointerdown');vi.advanceTimersByTime(300);fire('pointerup',9)
    vi.advanceTimersByTime(600)
    expect(sample().energy).toBeGreaterThan(.99)
    fire('pointercancel')
    expect(sample().energy).toBe(0)
  })
  it('cannot revive light after the lease is withdrawn during keyboard input',()=>{
    button.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}))
    vi.advanceTimersByTime(200)
    expect(sample().energy).toBeGreaterThan(.99)
    admitted=false
    expect(sample().energy).toBe(0)
    admitted=true
    button.dispatchEvent(new KeyboardEvent('keyup',{key:' ',bubbles:true}))
    expect(sample().energy).toBe(0)
  })
  it('retires a release even if readiness returns in the same mutation delivery',async()=>{
    fire('pointerdown');fire('pointerup')
    expect(sample().energy).toBe(1)
    delete canvas.dataset.opticalReady
    canvas.dataset.opticalReady=''
    await new Promise(resolve=>setTimeout(resolve,10))
    expect(sample().energy).toBe(0)
  })
  it('honours reduced motion or revoked registration before pressing or painting',()=>{
    admitted=false;fire('pointerdown');vi.advanceTimersByTime(300)
    expect(sample().energy).toBe(0)
    admitted=true;fire('pointerdown');vi.advanceTimersByTime(300)
    expect(sample().energy).toBeGreaterThan(.99)
    disc.reset()
    fire('pointerup')
    expect(sample()).toMatchObject({energy:0,growth:0,moving:false})
  })
  it('retires the old pulse on disabled and restored controls even before observer delivery',()=>{
    fire('pointerdown');vi.advanceTimersByTime(300);fire('pointerup')
    expect(sample().energy).toBeGreaterThan(.9)
    button.disabled=true;button.disabled=false
    expect(sample()).toMatchObject({energy:0,moving:false,growth:0})
    fire('pointerdown',4);vi.advanceTimersByTime(300)
    expect(sample().energy).toBeGreaterThan(.9)
  })
  it('cannot transfer a held light through same-turn rotation button removal and reinsertion',()=>{
    button.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}))
    vi.advanceTimersByTime(200)
    expect(sample().energy).toBeGreaterThan(.99)
    button.remove()
    host.append(button)
    expect(sample()).toMatchObject({energy:0,moving:false,growth:0})
    window.dispatchEvent(new KeyboardEvent('keyup',{key:' ',bubbles:true}))
    expect(sample().energy).toBe(0)
  })
  it('retires an ancestor ABA even after the host is moved out, ignores sibling removal, then permits a fresh press',()=>{
    fire('pointerdown');vi.advanceTimersByTime(300)
    expect(sample().energy).toBeGreaterThan(.99)
    const sibling=parent.appendChild(document.createElement('span'))
    sibling.remove()
    expect(sample().energy).toBeGreaterThan(.99)
    parent.remove()
    document.body.append(host)
    expect(sample()).toMatchObject({energy:0,moving:false,growth:0})
    document.body.append(parent)
    parent.append(host)
    fire('pointerdown',4);vi.advanceTimersByTime(300)
    expect(sample().energy).toBeGreaterThan(.99)
  })
  it('binds each new parent before admitting a fresh press after a rotation host move',()=>{
    const next=parent.appendChild(document.createElement('div'))
    const third=parent.appendChild(document.createElement('div'))
    fire('pointerdown');vi.advanceTimersByTime(280)
    for(const [i,wrapper] of [next,third].entries()){
      wrapper.append(host)
      // New physical input precedes observer delivery.
      fire('pointerdown',10+i)
      vi.advanceTimersByTime(280)
      expect(sample().energy).toBeGreaterThan(.99)
      wrapper.appendChild(document.createElement('i')).remove()
      expect(sample().energy).toBeGreaterThan(.99)
      host.remove();wrapper.append(host)
      expect(sample()).toMatchObject({energy:0,moving:false,growth:0})
      fire('pointerdown',20+i);vi.advanceTimersByTime(280)
      expect(sample().energy).toBeGreaterThan(.99)
      wrapper.remove();parent.append(wrapper)
      expect(sample().energy).toBe(0)
    }
  })
  it('uses the incident location and never extends coverage beyond the existing lens',()=>{
    fire('pointerdown');vi.advanceTimersByTime(300)
    const bytes=new Uint8ClampedArray([60,20,10,255,60,20,10,255,60,20,10,255,0,0,0,0])
    exposeDisc(bytes,4,1,sample())
    expect(bytes[0]!).toBeGreaterThan(bytes[8]!)
    expect(bytes.slice(12)).toEqual(new Uint8ClampedArray(4))
  })
})
