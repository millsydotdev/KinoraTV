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

  it('moves from the actual focused indicator even after a different slide became selected', async () => {
    const origin = button('Slide 1')
    expect(selected()).toBe('Slide 3')
    await act(async () => {
      origin.focus()
      origin.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}))
    })
    expect(selected()).toBe('Slide 2')
    expect(document.activeElement).toBe(button('Slide 2'))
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

it('registers the local scene behind the whole stage and keeps compact page numbers and native targets',async()=>{
  const local=host.querySelector<HTMLCanvasElement>('.kp-carousel-reference-stage > .kp-carousel-background')
  expect(local?.hidden).toBe(false)
  expect(local?.closest('.kp-carousel-control-material')).toBeNull()
  await act(async()=>root.render(<PrismCarouselComparison key="compact" compact/>))
  expect(selected()).toBe('Slide 2')
  expect(button('Previous slide')).toBeNull()
  expect(button('Start slide rotation')).not.toBeNull()
  expect(host.querySelectorAll('[role="tab"]')).toHaveLength(7)
  const playSurface=host.querySelector<HTMLElement>('.kp-carousel-compact-play')
  const pagerSurface=host.querySelector<HTMLElement>('.kp-carousel-compact-pagination')
  expect(playSurface).not.toBeNull()
  expect(pagerSurface).not.toBeNull()
  expect(playSurface).not.toBe(pagerSurface)
  expect(playSurface?.contains(button('Start slide rotation'))).toBe(true)
  const glyph=button('Start slide rotation')?.querySelector('svg')
  expect(glyph?.getAttribute('width')).toBe('18')
  expect(glyph?.getAttribute('fill')).toBe('none')
  expect(glyph?.getAttribute('stroke-width')).toBe('1.5')
  expect(pagerSurface?.querySelector('[role="tablist"]')).not.toBeNull()
  expect(pagerSurface?.querySelectorAll('[role="tab"]')).toHaveLength(7)
  expect(pagerSurface?.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('tabindex')).toBe('0')
  expect(pagerSurface?.querySelectorAll('[role="tab"]:not([aria-selected="true"])')).toHaveLength(6)
  expect(Array.from(pagerSurface?.querySelectorAll<HTMLElement>('[role="tab"]:not([aria-selected="true"])') ?? []).every(tab=>tab.tabIndex===-1)).toBe(true)
  expect(playSurface?.querySelector('.kp-scene-face')).not.toBeNull()
  expect(pagerSurface?.querySelector('.kp-scene-face')).not.toBeNull()
  expect(host.querySelector('.kp-carousel-compact-pagination .kp-carousel-rotation-toggle')).toBeNull()
  await act(async()=>button('Next slide preview').click())
  expect(selected()).toBe('Slide 3')
  await act(async()=>button('Slide 2').click())
  expect(selected()).toBe('Slide 2')
})

it('keeps the compact play lens inside one native toggle through native activation and custom material replacement',async()=>{
  await act(async()=>root.render(<PrismCarouselComparison key="disc" compact/>))
  const play=button('Start slide rotation')
  const disc=play.parentElement!
  expect(disc.dataset.discLight).toBe('scene')
  expect(disc.querySelectorAll('button')).toHaveLength(1)
  expect(play.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  await act(async()=>{play.focus();play.click()})
  expect(button('Pause slide rotation')).toBe(play)
  expect(document.activeElement).toBe(play)
  await act(async()=>play.click())
  expect(button('Start slide rotation')).toBe(play)
  await act(async()=>root.render(<PrismCarouselComparison key="disc" compact controlOptics={{material:'clear'}}/>))
  expect(play.parentElement?.hasAttribute('data-disc-light')).toBe(false)
})

it('preserves compact rotation and native focus on quick clicks without a published lens',async()=>{
  await act(async()=>root.render(<PrismCarouselComparison key="quick" compact/>))
  const play=button('Start slide rotation')
  await act(async()=>{play.focus();play.click();play.click()})
  expect(play.getAttribute('aria-pressed')).toBe('false')
  expect(button('Start slide rotation')).toBe(play)
  expect(document.activeElement).toBe(play)
  expect(selected()).toBe('Slide 2')
  await act(async()=>{vi.advanceTimersByTime(3900)})
  expect(selected()).toBe('Slide 2')
})

describe('measured carousel release',()=>{
  async function controlled(compact=true) {
    await act(async()=>root.render(<PrismCarouselComparison compact={compact}/>))
    const panel=host.querySelector<HTMLElement>('.kp-carousel-current')!
    const track=host.querySelector<HTMLElement>('.kp-carousel-track')!
    const card=host.querySelector<HTMLElement>('.kp-carousel-active-slide')!
    Object.defineProperty(card,'offsetWidth',{value:308,configurable:true})
    const send=async(type:string,x:number,ms=0)=>act(async()=>{
      vi.advanceTimersByTime(ms)
      const event=new PointerEvent(type,{bubbles:true,button:0,isPrimary:true,pointerId:42,pointerType:'mouse',clientX:x,clientY:150})
      Object.defineProperty(event,'timeStamp',{value:performance.now()})
      panel.dispatchEvent(event)
    })
    const offset=()=>parseFloat(track.style.getPropertyValue('--kp-carousel-drag-offset'))||0
    return {send,offset}
  }
  it('keeps a vertical touch scroll from stopping rotation or changing the slide',async()=>{
    await controlled()
    const panel=host.querySelector<HTMLElement>('.kp-carousel-current')!
    await act(async()=>button('Start slide rotation').click())
    const fire=(type:string,x:number,y:number)=>{
      const event=new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:77,pointerType:'touch',isPrimary:true,
        button:0,clientX:x,clientY:y})
      panel.dispatchEvent(event)
      return event
    }
    await act(async()=>{
      fire('pointerdown',300,150)
      fire('pointermove',304,210)
      fire('pointerup',304,210)
    })
    expect(selected()).toBe('Slide 3')
    expect(button('Pause slide rotation').getAttribute('aria-pressed')).toBe('true')
  })
  it('retires a touch origin when autoplay changes the selected slide before horizontal intent',async()=>{
    await controlled()
    const panel=host.querySelector<HTMLElement>('.kp-carousel-current')!
    await act(async()=>button('Start slide rotation').click())
    const fire=(type:string,x:number,y:number,id=78)=>{
      const event=new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:id,pointerType:'touch',isPrimary:true,
        button:0,clientX:x,clientY:y})
      Object.defineProperty(event,'timeStamp',{value:performance.now()})
      panel.dispatchEvent(event)
      return event
    }
    await act(async()=>fire('pointerdown',300,150))
    await act(async()=>vi.advanceTimersByTime(3000))
    expect(selected()).toBe('Slide 4')
    await act(async()=>{
      fire('pointermove',100,150)
      fire('pointerup',100,150)
    })
    expect(selected()).toBe('Slide 4')
    await act(async()=>{
      fire('pointerdown',300,150,79)
      fire('pointermove',100,150,79)
      fire('pointerup',100,150,79)
    })
    expect(selected()).toBe('Slide 5')
  })
  it('cancels a horizontal touch without navigation, then accepts a fresh touch gesture',async()=>{
    const {offset}=await controlled()
    const panel=host.querySelector<HTMLElement>('.kp-carousel-current')!
    const fire=(type:string,x:number,id=77,elapsed=0)=>{
      vi.advanceTimersByTime(elapsed)
      const event=new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:id,pointerType:'touch',isPrimary:true,
        button:0,clientX:x,clientY:150})
      Object.defineProperty(event,'timeStamp',{value:performance.now()})
      panel.dispatchEvent(event)
      return event
    }
    await act(async()=>{
      fire('pointerdown',300)
      fire('pointermove',240,77,32)
      expect(offset()).toBeLessThan(0)
      fire('pointercancel',240)
    })
    expect(selected()).toBe('Slide 3')
    await act(async()=>vi.advanceTimersByTime(1200))
    expect(offset()).toBe(0)
    await act(async()=>{
      fire('pointerdown',300)
      fire('pointermove',100,77,200)
      fire('pointerup',100,77,0)
    })
    expect(selected()).toBe('Slide 4')
  })
  it.each(['ltr','rtl'])('uses the narrow expanded track pitch on a stopped %s release',async direction=>{
    const {send,offset}=await controlled(false)
    host.querySelector<HTMLElement>('.kp-carousel-reference-stage')!.style.direction=direction
    const sign=direction==='rtl'?-1:1
    const pitch=360*.72+16
    Object.defineProperty(host.querySelector('.kp-carousel-active-slide')!,'offsetWidth',{value:259,configurable:true})
    for(const [i,part] of ['before','after'].entries()){
      vi.spyOn(host.querySelector('.kp-carousel-side-'+part)!,'getBoundingClientRect')
        .mockReturnValue(new DOMRect(720+sign*(2*i-1)*pitch-116.64,0,233.28,233.28))
    }
    await send('pointerdown',300)
    await send('pointermove',300-140*sign,240)
    expect(offset()).toBe(-136*sign)
    await send('pointerup',300-140*sign,128)
    expect(selected()).toBe('Slide 3')
    await act(async()=>vi.advanceTimersByTime(1000))
    expect(offset()).toBe(0)
  })
  it.each(['direction','width','layout'])('retires a live drag before the %s changes its coordinates',async kind=>{
    const {send,offset}=await controlled(false)
    let pitch=324
    const stage=host.querySelector<HTMLElement>('.kp-carousel-reference-stage')!
    for(const [i,part] of ['before','after'].entries()){
      vi.spyOn(host.querySelector('.kp-carousel-side-'+part)!,'getBoundingClientRect')
        .mockImplementation(()=>new DOMRect(720+(2*i-1)*pitch-138,0,276,276))
    }
    await send('pointerdown',470)
    await send('pointermove',250,185)
    expect(offset()).toBeLessThan(-200)
    if(kind==='direction')stage.style.direction='rtl'
    if(kind==='width')pitch=276
    if(kind==='layout')await act(async()=>root.render(<PrismCarouselComparison compact/>))
    await send('pointerup',250,80)
    expect(selected()).toBe('Slide 3')
    expect(offset()).toBe(0)
    await send('pointerdown',470)
    const x=kind==='direction'?690:250
    await send('pointermove',x,185)
    await send('pointerup',x,80)
    expect(selected()).toBe('Slide 4')
  })
  it.each(['ltr','rtl'])('rebases a 128px expanded drag using the actual transformed %s neighbours',async direction=>{
    const {send,offset}=await controlled(false)
    const stage=host.querySelector<HTMLElement>('.kp-carousel-reference-stage')!
    stage.style.direction=direction
    const sign=direction==='rtl' ? -1 : 1
    const box=(side:number)=>new DOMRect(720+side*sign*217.01-52.15,100,104.3,104.3)
    vi.spyOn(host.querySelector('.kp-carousel-side-before')!,'getBoundingClientRect').mockReturnValue(box(-1))
    vi.spyOn(host.querySelector('.kp-carousel-side-after')!,'getBoundingClientRect').mockReturnValue(box(1))
    await send('pointerdown',300)
    await send('pointermove',300-128*sign,250)
    await send('pointerup',300-128*sign,120)
    expect(selected()).toBe('Slide 4')
    expect(offset()).toBeCloseTo(89.01*sign)
  })
  it('takes up mouse travel once before a measured compact drag, including reversal',async()=>{
    const {send,offset}=await controlled()
    vi.spyOn(host.querySelector('.kp-carousel-side-before')!,'getBoundingClientRect').mockReturnValue(new DOMRect(257,250,277,277))
    vi.spyOn(host.querySelector('.kp-carousel-side-after')!,'getBoundingClientRect').mockReturnValue(new DOMRect(905,250,277,277))
    await send('pointerdown',740)
    await send('pointermove',738,32)
    expect(offset()).toBe(0)
    await send('pointermove',612,200)
    expect(offset()).toBe(-124)
    await send('pointermove',738,96)
    expect(offset()).toBe(2)
    await send('pointerup',738,128)
    await act(async()=>vi.advanceTimersByTime(1200))
    expect(offset()).toBe(0)
    expect(selected()).toBe('Slide 3')
  })
  it('tracks all 128px before a stationary release and returns to the same slide',async()=>{
    const {send,offset}=await controlled()
    await send('pointerdown',300)
    await send('pointermove',172,250)
    expect(offset()).toBe(-128)
    await send('pointerup',172,100)
    expect(selected()).toBe('Slide 3')
    await act(async()=>vi.advanceTimersByTime(1100))
    expect(offset()).toBe(0)
  })
  it('rebases the moving row at the next centre without replaying travel from the old slide',async()=>{
    const {send,offset}=await controlled()
    await send('pointerdown',300)
    await send('pointermove',106,300)
    await send('pointerup',106,80)
    expect(selected()).toBe('Slide 4')
    expect(offset()).toBe(130)
    await act(async()=>vi.advanceTimersByTime(32))
    const interrupted=offset()
    expect(interrupted).toBeGreaterThan(0)
    await send('pointerdown',150)
    expect(offset()).toBe(interrupted)
    await send('pointermove',170,30)
    expect(offset()).toBeCloseTo(interrupted+20)
    await send('pointercancel',170)
    await act(async()=>vi.advanceTimersByTime(1300))
    expect(selected()).toBe('Slide 4')
    expect(offset()).toBe(0)
  })
  it('distinguishes a fast flick after a hold from a stationary finger',async()=>{
    const {send}=await controlled()
    await send('pointerdown',300)
    await send('pointermove',290,400)
    await send('pointermove',264,18)
    await send('pointerup',264,5)
    expect(selected()).toBe('Slide 4')
  })
  it('retires a gesture on Escape and ignores its eventual pointerup',async()=>{
    const {send,offset}=await controlled()
    await send('pointerdown',300)
    await send('pointermove',62,80)
    await act(async()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})))
    await send('pointerup',62,15)
    expect(selected()).toBe('Slide 3')
    expect(offset()).toBe(0)
  })
})

it('keeps the playing indicator and the consumed portion of a paused interval in sync',async()=>{
  await act(async()=>root.render(<PrismCarouselComparison compact/>))
  await act(async()=>button('Start slide rotation').click())
  const bar=host.querySelector('.kp-carousel-progress')
  expect(bar?.parentElement?.getAttribute('aria-selected')).toBe('true')
  const stage=host.querySelector('.kp-carousel-reference-stage')!
  await act(async()=>{vi.advanceTimersByTime(1150);stage.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}))})
  expect(bar?.closest('[data-paused]')).not.toBeNull()
  await act(async()=>vi.advanceTimersByTime(3500))
  expect(selected()).toBe('Slide 3')
  await act(async()=>{stage.dispatchEvent(new MouseEvent('mouseout',{bubbles:true}))})
  await act(async()=>vi.advanceTimersByTime(1849))
  expect(selected()).toBe('Slide 3')
  await act(async()=>vi.advanceTimersByTime(1))
  expect(selected()).toBe('Slide 4')
  expect(host.querySelector('.kp-carousel-progress')?.parentElement?.getAttribute('aria-label')).toBe('Slide 4')
})

it('replaces only the compact symbol on successive activations and leaves the live native control focused',async()=>{
  await act(async()=>root.render(<PrismCarouselComparison key="rapid" compact/>))
  const toggle=button('Start slide rotation')
  toggle.focus()
  const original=toggle.querySelector('svg')!
  expect(original.closest('[data-swapped]')).toBeNull()
  await act(async()=>toggle.click())
  expect(toggle.querySelectorAll('svg rect')).toHaveLength(2)
  const pause=toggle.querySelector('svg')!
  expect(pause.closest('[data-swapped]')).not.toBeNull()
  await act(async()=>toggle.click())
  expect(original.isConnected || pause.isConnected).toBe(false)
  expect(button('Start slide rotation')).toBe(toggle)
  expect(toggle.querySelectorAll('svg path')).toHaveLength(1)
  expect(toggle.querySelectorAll('svg')).toHaveLength(1)
  expect(document.activeElement).toBe(toggle)
})

describe('compact rotation symbol lifetime',()=>{
  it.each(['animationend','animationcancel','withdrawal'])('consumes the transition after %s without replaying on a fresh frame',async cause=>{
    await act(async()=>root.render(<PrismCarouselComparison key="disc" compact/>))
    const toggle=button('Start slide rotation')
    const face=document.createElement('canvas')
    face.dataset.opticalReady=''
    toggle.parentElement!.prepend(face)
    await act(async()=>toggle.click())
    const symbol=toggle.querySelector<HTMLElement>('.kp-rotation-symbol')!
    expect(symbol.hasAttribute('data-swapped')).toBe(true)
    await act(async()=>{
      if(cause==='withdrawal') {
        face.removeAttribute('data-optical-ready')
        face.dataset.opticalReady=''
        await vi.advanceTimersByTimeAsync(20)
      } else {
        symbol.dispatchEvent(Object.assign(new Event(cause),{animationName:'kp-rotation-arrival'}))
      }
    })
    expect(symbol.hasAttribute('data-swapped')).toBe(false)
    face.removeAttribute('data-optical-ready')
    face.dataset.opticalReady=''
    expect(toggle.querySelector('.kp-rotation-symbol')).toBe(symbol)
    expect(symbol.hasAttribute('data-swapped')).toBe(false)
    await act(async()=>toggle.click())
    expect(toggle.querySelector('.kp-rotation-symbol[data-swapped]')).not.toBeNull()
    expect(symbol.isConnected).toBe(false)
  })

  it('consumes a pending arrival across a whole-stage detach and reattach in one turn',async()=>{
    await act(async()=>root.render(<PrismCarouselComparison key="stage-aba" compact/>))
    const toggle=button('Start slide rotation')
    const owner=toggle.parentElement!
    const face=document.createElement('canvas')
    face.dataset.opticalReady=''
    owner.prepend(face)
    await act(async()=>toggle.click())
    const symbol=toggle.querySelector<HTMLElement>('.kp-rotation-symbol')!
    expect(symbol.hasAttribute('data-arriving')).toBe(true)

    const stage=host.querySelector<HTMLElement>('.kp-carousel-reference-stage')!
    const parent=stage.parentElement!
    const holding=document.createElement('div')
    await act(async()=>{
      parent.replaceChild(holding,stage)
      holding.append(stage)
      parent.replaceChild(stage,holding)
      await Promise.resolve()
    })
    expect(symbol.hasAttribute('data-arriving')).toBe(false)
  })

  it('does not replay an unpresented arrival when reduced-motion suppression is toggled before RAF',async()=>{
    await act(async()=>root.render(<PrismCarouselComparison key="motion-aba" compact/>))
    const toggle=button('Start slide rotation')
    const owner=toggle.parentElement!
    await act(async()=>toggle.click())
    const symbol=toggle.querySelector<HTMLElement>('.kp-rotation-symbol')!
    expect(symbol.hasAttribute('data-arriving')).toBe(false)

    const html=document.documentElement
    const previous=html.dataset.motion
    try {
      await act(async()=>{ html.dataset.motion='reduce'; await Promise.resolve() })
      const face=document.createElement('canvas')
      face.dataset.opticalReady=''
      owner.prepend(face)
      await act(async()=>{ delete html.dataset.motion; await Promise.resolve() })
      expect(symbol.hasAttribute('data-arriving')).toBe(false)
    } finally {
      await act(async()=>{ if(previous===undefined)delete html.dataset.motion;else html.dataset.motion=previous;await Promise.resolve() })
    }
  })
})
