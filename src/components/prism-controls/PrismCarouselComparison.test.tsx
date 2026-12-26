// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismCarouselComparison } from './PrismCarouselComparison'
import { createCarouselBend } from './CarouselBendCanvas'

let root: Root, host: HTMLDivElement
const selected = () => host.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('aria-label')
const button = (name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
beforeEach(async () => {
  vi.useFakeTimers({toFake:['setInterval','clearInterval','setTimeout','clearTimeout','requestAnimationFrame','cancelAnimationFrame','performance']})
  host=document.createElement('div'); document.body.append(host); root=createRoot(host)
  await act(async()=>root.render(<PrismCarouselComparison/>))
})
afterEach(async () => {
  try { await act(async()=>root.unmount()); host.remove() } finally { vi.useRealTimers(); vi.restoreAllMocks() }
})
describe('Lab authored carousel real native control state', () => {
  it('starts at official index three stopped, pauses while hidden, and native selection stops rotation', async () => {
    let visibility: DocumentVisibilityState='visible'
    vi.spyOn(document,'visibilityState','get').mockImplementation(()=>visibility)
    expect(selected()).toBe('Slide 3')
    expect(button('Start slide rotation').getAttribute('aria-pressed')).toBe('false')
    await act(async()=>{ vi.advanceTimersByTime(9000) })
    expect(selected()).toBe('Slide 3')
    await act(async()=>button('Start slide rotation').click())
    expect(button('Pause slide rotation').getAttribute('aria-pressed')).toBe('true')
    await act(async()=>{ vi.advanceTimersByTime(3000) })
    expect(selected()).toBe('Slide 4')
    await act(async()=>{ visibility='hidden'; document.dispatchEvent(new Event('visibilitychange')); vi.advanceTimersByTime(9000) })
    expect(selected()).toBe('Slide 4')
    await act(async()=>{ visibility='visible'; document.dispatchEvent(new Event('visibilitychange')) })
    await act(async()=>{ vi.advanceTimersByTime(3000) })
    expect(selected()).toBe('Slide 5')
    await act(async()=>button('Previous slide preview').click())
    expect(selected()).toBe('Slide 4')
    expect(button('Start slide rotation').getAttribute('aria-pressed')).toBe('false')
    await act(async()=>{ vi.advanceTimersByTime(6000) })
    expect(selected()).toBe('Slide 4')
  })
  it('uses actual native neighbor and tab owners with RTL keyboard and preserves vertical wheel scroll', async () => {
    await act(async()=>button('Next slide preview').click())
    expect(selected()).toBe('Slide 4')
    const stage = host.querySelector<HTMLElement>('.kp-carousel-reference-stage')!
    // Actual CSS direction overrides the semantic attribute and all owners
    // must read the same effective stage direction.
    stage.dir='ltr'; stage.style.direction='rtl'
    await act(async()=>{ await Promise.resolve() })
    expect(getComputedStyle(stage).direction).toBe('rtl')
    expect(stage.dataset.carouselDirection).toBe('rtl')
    const tab=button('Slide 4')
    await act(async()=>{ tab.focus(); tab.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true})); })
    expect(selected()).toBe('Slide 3')
    expect(document.activeElement).toBe(button('Slide 3'))
    const panel=host.querySelector<HTMLElement>('[role="tabpanel"]')!
    const size=vi.spyOn(panel,'clientWidth','get').mockReturnValue(300)
    const vertical=new WheelEvent('wheel',{deltaX:2,deltaY:60,bubbles:true,cancelable:true})
    await act(async()=>{ panel.dispatchEvent(vertical) })
    expect(vertical.defaultPrevented).toBe(false); expect(selected()).toBe('Slide 3')
    const horizontal=new WheelEvent('wheel',{deltaX:55,deltaY:0,bubbles:true,cancelable:true})
    await act(async()=>{ panel.dispatchEvent(horizontal) })
    expect(horizontal.defaultPrevented).toBe(true); expect(selected()).toBe('Slide 2')
    const momentum=new WheelEvent('wheel',{deltaX:60,deltaY:0,bubbles:true,cancelable:true})
    await act(async()=>{ panel.dispatchEvent(momentum) })
    expect(selected()).toBe('Slide 2')
    await act(async()=>{ panel.focus(); panel.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true})) })
    expect(selected()).toBe('Slide 7'); expect(document.activeElement).toBe(panel)
    size.mockRestore()
  })

  it.each([{foreignLast:false,legacy:false},{foreignLast:true,legacy:false},{foreignLast:false,legacy:true},{foreignLast:true,legacy:true}])('keeps the first actual primary gesture despite another primary pointer (%j)', async ({foreignLast,legacy}) => {
    const panel=host.querySelector<HTMLElement>('[role="tabpanel"]')!
    const track=panel.querySelector<HTMLElement>('.kp-carousel-track')!
    const next=button('Next slide preview')
    const capture=vi.fn()
    Object.defineProperties(panel,{
      setPointerCapture:{value:capture,configurable:true},
      hasPointerCapture:{value:()=>false,configurable:true},
    })
    const fire=(target:HTMLElement,type:string,id:number,pointerType:string,x:number,detail=0)=>{
      const event=new PointerEvent(type,{pointerId:id,pointerType,isPrimary:true,button:0,clientX:x,clientY:100,
        detail,bubbles:true,cancelable:true})
      target.dispatchEvent(event);return event
    }
    await act(async()=>{
      fire(panel,'pointerdown',11,'mouse',220)
      fire(panel,'pointermove',11,'mouse',150)
    })
    expect(track.style.getPropertyValue('--kp-carousel-drag-offset')).toBe('-70px')
    expect(capture).toHaveBeenCalledExactlyOnceWith(11)
    await act(async()=>{
      fire(panel,'pointerdown',22,'touch',100)
      fire(panel,'pointermove',22,'touch',170)
    })
    expect(track.style.getPropertyValue('--kp-carousel-drag-offset')).toBe('-70px')
    expect(capture).toHaveBeenCalledTimes(1)
    const foreignClick=async()=>{
      await act(async()=>{
        fire(panel,'pointerup',22,'touch',170)
        const click=legacy?new MouseEvent('click',{detail:1,bubbles:true,cancelable:true}):null
        if(click)next.dispatchEvent(click)
        expect(click?.defaultPrevented??fire(next,'click',22,'touch',170,1).defaultPrevented).toBe(true)
      })
    }
    if(!foreignLast)await foreignClick()
    expect(selected()).toBe('Slide 3')
    await act(async()=>{fire(panel,'pointerup',11,'mouse',150)})
    expect(selected()).toBe('Slide 4')
    if(foreignLast)await foreignClick()
    expect(selected()).toBe('Slide 4')
    // The ignored click did not release the first owner's drag click fence.
    await act(async()=>expect(fire(next,'click',11,'mouse',150,1).defaultPrevented).toBe(true))
    expect(selected()).toBe('Slide 4')
    // A real new pointer occurrence may reuse the retired touch ID.
    await act(async()=>{
      fire(next,'pointerdown',22,'touch',170)
      fire(next,'pointerup',22,'touch',170)
      expect(fire(next,'click',22,'touch',170,1).defaultPrevented).toBe(false)
    })
    expect(selected()).toBe('Slide 5')
  })

  it.each(['pointercancel','lostpointercapture','pointerup'])('keeps the exact drag click ticket across untracked, keyboard and ignored %s events', async retirement => {
    const panel=host.querySelector<HTMLElement>('[role="tabpanel"]')!
    const next=button('Next slide preview')
    Object.defineProperties(panel,{
      setPointerCapture:{value:vi.fn(),configurable:true},
      hasPointerCapture:{value:()=>false,configurable:true},
    })
    const fire=(target:HTMLElement,type:string,id:number,pointerType:string,x:number,detail=0)=>{
      const event=new PointerEvent(type,{pointerId:id,pointerType,isPrimary:true,button:0,clientX:x,clientY:100,
        detail,bubbles:true,cancelable:true})
      target.dispatchEvent(event);return event
    }
    const legacy=()=>{
      const event=new MouseEvent('click',{detail:1,bubbles:true,cancelable:true})
      next.dispatchEvent(event);return event
    }
    await act(async()=>{
      fire(panel,'pointerdown',11,'mouse',220)
      fire(panel,'pointermove',11,'mouse',150)
      fire(panel,'pointerdown',22,'touch',170)
      fire(panel,'pointerup',11,'mouse',150)
    })
    expect(selected()).toBe('Slide 4')
    await act(async()=>{
      expect(fire(next,'click',99,'pen',170,1).defaultPrevented).toBe(true)
      // Native keyboard/assistive activation has detail zero and remains
      // available without consuming a pending pointer ticket.
      next.click()
    })
    expect(selected()).toBe('Slide 5')
    await act(async()=>{
      fire(panel,retirement,22,'touch',170)
      if(retirement==='pointerup')expect(legacy().defaultPrevented).toBe(true)
      // A cancelled foreign occurrence no longer owns an ignored ticket.
      // Its stale ID cannot claim the owner's release even when the native
      // event is delivered before the owner's legacy MouseEvent.
      expect(fire(next,'click',22,'touch',170,1).defaultPrevented).toBe(true)
      expect(legacy().defaultPrevented).toBe(true)
      expect(fire(next,'click',11,'mouse',150,1).defaultPrevented).toBe(true)
    })
    expect(selected()).toBe('Slide 5')
    await act(async()=>{
      fire(next,'pointerdown',22,'touch',170)
      fire(next,'pointerup',22,'touch',170)
      expect(legacy().defaultPrevented).toBe(false)
    })
    expect(selected()).toBe('Slide 6')
  })

  it('retires requested autoplay when actual Appearance switches to reduced motion', async () => {
    const html=document.documentElement
    const previous=html.dataset.motion
    try {
      await act(async()=>button('Start slide rotation').click())
      expect(button('Pause slide rotation')).not.toBeNull()
      await act(async()=>{ html.dataset.motion='reduce'; await Promise.resolve() })
      expect(button('Slide rotation disabled for reduced motion').disabled).toBe(true)
      await act(async()=>{ vi.advanceTimersByTime(9000) })
      expect(selected()).toBe('Slide 3')
    } finally {
      await act(async()=>{ if(previous===undefined)delete html.dataset.motion;else html.dataset.motion=previous;await Promise.resolve() })
    }
  })

  it('does not move focus away from an unrelated owner or revive focus after an A-to-B-to-A re-entry', async () => {
    const outside = document.createElement('button'); document.body.append(outside)
    try {
      const origin=button('Slide 3')
      await act(async()=>{
        origin.focus()
        origin.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}))
        outside.focus()
      })
      expect(selected()).toBe('Slide 4'); expect(document.activeElement).toBe(outside)
      const second=button('Slide 4')
      await act(async()=>{
        second.focus()
        second.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}))
        outside.focus(); second.focus()
      })
      expect(selected()).toBe('Slide 5'); expect(document.activeElement).toBe(second)
      // A fresh genuine tab key from its currently selected physical owner
      // still moves focus on the current committed selection.
      const fresh=button('Slide 5')
      await act(async()=>{ fresh.focus(); fresh.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true})) })
      expect(selected()).toBe('Slide 6'); expect(document.activeElement).toBe(button('Slide 6'))
    } finally { outside.remove() }
  })

  it('keeps both edge planes hidden and native controls usable if actual context initialization throws', async () => {
    const panel=host.querySelector<HTMLElement>('[role="tabpanel"]')!
    const canvases=panel.querySelectorAll<HTMLCanvasElement>('canvas')
    const first=canvases[0]!, second=canvases[1]!
    first.dataset.glassReady='old'; second.dataset.glassReady='old'; first.hidden=false; second.hidden=false
    const denied=vi.spyOn(first,'getContext').mockImplementation(()=>{throw new Error('authored unavailable context')})
    try {
      const bend=createCarouselBend({viewport:panel,canvases:[first,second],faces:()=>[],reducedMotion:()=>false})
      expect(first.hidden).toBe(true); expect(second.hidden).toBe(true)
      expect(first.dataset.glassReady).toBeUndefined(); expect(second.dataset.glassReady).toBeUndefined()
      bend.invalidate(); bend.remove()
      await act(async()=>button('Next slide preview').click())
      expect(selected()).toBe('Slide 4')
    } finally { denied.mockRestore() }
  })
})
