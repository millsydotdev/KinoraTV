// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { placePrismPopover, PrismPopover } from './PrismPopover'

;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT = true

test('placement clamps center and edge collisions, logical RTL and compact viewport', () => {
  const viewport={left:0,top:0,width:320,height:480}, size={width:288,height:240}
  const center=placePrismPopover({left:280,top:440,width:40,height:40},size,viewport)
  expect(center.left).toBe(20);expect(center.top).toBe(228);expect(center.maxWidth).toBe(296);expect(center.side).toBe('center')
  const edge=placePrismPopover({left:20,top:440,width:90,height:40},size,viewport,'edge','bottom','start')
  expect(edge.side).toBe('top');expect(edge.top+size.height).toBe(432)
  const wide={left:0,top:0,width:900,height:600},anchor={left:420,top:160,width:60,height:44}
  expect(placePrismPopover(anchor,size,wide,'edge','bottom','start').left).toBe(420)
  expect(placePrismPopover(anchor,size,wide,'edge','bottom','start',true).left).toBe(192)
  const tiny=placePrismPopover({left:20,top:30,width:40,height:30},size,{left:0,top:0,width:90,height:90},'edge')
  expect(tiny.side).toBe('center');expect(tiny.maxWidth).toBe(66);expect(tiny.maxHeight).toBe(66)
})

test('mounted nonmodal popover returns focus on Escape/action and leaves outside focus to its owner', () => {
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const changes:boolean[]=[],choices:string[]=[]
  const reduced=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce'
  try {
    act(()=>root.render(<><PrismPopover triggerLabel="Remind me" title="Reminder" description="Choose a delay" onOpenChange={v=>changes.push(v)} actions={[
      {id:'hour',label:'In an hour',onSelect:()=>choices.push('hour')},{id:'tomorrow',label:'Tomorrow',disabled:true}]} /><button id="outside">Outside</button></>))
    const trigger=host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!, outside=host.querySelector<HTMLButtonElement>('#outside')!
    act(()=>{trigger.focus();trigger.click()});expect(trigger.getAttribute('aria-expanded')).toBe('true')
    let dialog=host.querySelector<HTMLDivElement>('[role=dialog]')!;const action=dialog.querySelector<HTMLButtonElement>('.kp-popover-action')!
    expect(dialog.getAttribute('aria-modal')).toBe('false');expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Reminder')
    const close=dialog.querySelector<HTMLButtonElement>('.kp-popover-close')!
    expect(close.textContent).toBe('Close')
    expect(close.getAttribute('aria-label')).toBe('Close popover')
    expect(document.activeElement).toBe(action);expect(outside.disabled).toBe(false)
    act(()=>action.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))
    expect(trigger.getAttribute('aria-expanded')).toBe('false');expect(document.activeElement).toBe(trigger);expect(choices).toEqual([])
    act(()=>trigger.click());dialog=host.querySelector<HTMLDivElement>('[role=dialog]')!
    act(()=>dialog.querySelector<HTMLButtonElement>('.kp-popover-action')!.click());expect(choices).toEqual(['hour']);expect(document.activeElement).toBe(trigger)
    act(()=>trigger.click());act(()=>outside.focus());expect(trigger.getAttribute('aria-expanded')).toBe('false');expect(document.activeElement).toBe(outside)
    expect(changes).toEqual([true,false,true,false,true,false])
  } finally {act(()=>root.unmount());host.remove();if(reduced===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=reduced}
})


test.each([['reduce','touch'],['full','mouse']])('outside pointer defers unclaimed focus until exact release/default action; retained shell %s, pointer %s', (motion,pointerType) => {
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const previous=document.documentElement.dataset.motion
  document.documentElement.dataset.motion=motion
  vi.useFakeTimers()
  try {
    act(()=>root.render(<><PrismPopover triggerLabel="Open options" title="Options" actions={[{id:'pick',label:'Pick'}]} />
      <div id="blank">Nonfocusable area</div><button id="outside">Outside action</button></>))
    const trigger=host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!
    const blank=host.querySelector<HTMLElement>('#blank')!
    const outside=host.querySelector<HTMLButtonElement>('#outside')!
    const pointer=(el:HTMLElement,type='pointerdown',pointerId=17)=>el.dispatchEvent(new PointerEvent(type,{pointerId,pointerType,bubbles:true,composed:true,cancelable:true}))
    const open=()=>{act(()=>trigger.click());expect(trigger.getAttribute('aria-expanded')).toBe('true');expect(document.activeElement).toBe(host.querySelector('.kp-popover-action'))}
    open()
    // happy-dom does not execute Chromium's pointer default; model only that
    // separately from the actual component timer and verify its precedence.
    act(()=>pointer(blank))
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur()
    expect(document.activeElement).not.toBe(trigger)
    // Timer advance during a held touch/mouse and another pointer's release
    // cannot restore. Only this exact pointer's release admits a return.
    act(()=>vi.advanceTimersByTime(100))
    act(()=>pointer(blank,'pointerup',18))
    act(()=>vi.advanceTimersByTime(0))
    expect(document.activeElement).not.toBe(trigger)
    act(()=>pointer(blank,'pointerup'))
    expect(document.activeElement).not.toBe(trigger)
    act(()=>vi.advanceTimersByTime(0))
    expect(document.activeElement).toBe(trigger)
    if(motion==='reduce')expect(host.querySelector('[role=dialog]')).toBeNull()
    else expect(host.querySelector('[role=dialog]')?.getAttribute('data-state')).toBe('closing')

    open()
    act(()=>pointer(outside))
    act(()=>vi.advanceTimersByTime(100))
    act(()=>pointer(outside,'pointerup'))
    // Actual touch default can focus only at release/click. Model that
    // decision before the deferred timer, not at pointerdown.
    act(()=>outside.focus())
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    act(()=>vi.advanceTimersByTime(0))
    expect(document.activeElement).toBe(outside)
    act(()=>vi.advanceTimersByTime(350))
    expect(document.activeElement).toBe(outside)
  } finally {
    act(()=>root.unmount());host.remove();vi.useRealTimers()
    if(previous===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=previous
  }
})

test.each(['disabled','inert','hidden','css-hidden','reopen','unmount','expired'])('outside pointer return retires or refuses an invalid owner: %s', variant=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const previous=document.documentElement.dataset.motion
  document.documentElement.dataset.motion='reduce'
  vi.useFakeTimers()
  let unmounted=false
  try {
    const render=(open:boolean)=>act(()=>root.render(<><PrismPopover open={open} onOpenChange={()=>undefined} triggerLabel="Options" title="Options" actions={[{id:'pick',label:'Pick'}]} /><div id="blank">Outside</div></>))
    render(true)
    const trigger=host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!
    const blank=host.querySelector<HTMLElement>('#blank')!
    act(()=>blank.dispatchEvent(new PointerEvent('pointerdown',{pointerId:19,pointerType:'touch',bubbles:true,composed:true,cancelable:true})))
    render(false)
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur()
    if(variant==='disabled')trigger.disabled=true
    if(variant==='inert')trigger.closest('.kp-popover-anchor')!.setAttribute('inert','')
    if(variant==='hidden')trigger.closest('.kp-popover-anchor')!.setAttribute('hidden','')
    if(variant==='css-hidden')trigger.style.display='none'
    if(variant==='reopen')render(true)
    if(variant==='unmount'){act(()=>root.unmount());unmounted=true}
    if(variant==='expired')act(()=>vi.advanceTimersByTime(15_000))
    // Release can arrive after invalidation or expiry; the old owner must
    // not steal focus (the disconnected blank is not needed for dispatch).
    act(()=>window.dispatchEvent(new PointerEvent('pointerup',{pointerId:19,pointerType:'touch',bubbles:true,composed:true})))
    act(()=>vi.advanceTimersByTime(0))
    expect(document.activeElement).not.toBe(trigger)
    if(variant==='reopen'){
      expect(trigger.getAttribute('aria-expanded')).toBe('true')
      expect(document.activeElement).toBe(host.querySelector('.kp-popover-action'))
    }
  } finally {
    if(!unmounted)act(()=>root.unmount());host.remove();vi.useRealTimers()
    if(previous===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=previous
  }
})


test('cancel admits only exact current pointer; ignored controlled close expires after release',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const previous=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce'
  vi.useFakeTimers()
  try {
    const render=(open:boolean)=>act(()=>root.render(<><PrismPopover open={open} onOpenChange={()=>undefined} triggerLabel="Options" title="Options" actions={[{id:'pick',label:'Pick'}]} /><div id="blank">Outside</div></>))
    render(true)
    const trigger=host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!
    const blank=host.querySelector<HTMLElement>('#blank')!
    const send=(type:string)=>blank.dispatchEvent(new PointerEvent(type,{pointerId:21,pointerType:'touch',bubbles:true,composed:true,cancelable:true}))
    act(()=>send('pointerdown'));render(false)
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur()
    act(()=>send('pointercancel'));act(()=>vi.advanceTimersByTime(0))
    expect(document.activeElement).toBe(trigger)
    render(true)
    act(()=>send('pointerdown'));act(()=>send('pointerup'))
    act(()=>vi.advanceTimersByTime(0))
    // Owner deliberately ignored close until a later separate action.
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    render(false)
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur()
    act(()=>vi.advanceTimersByTime(0))
    expect(document.activeElement).not.toBe(trigger)
  } finally {
    act(()=>root.unmount());host.remove();vi.useRealTimers()
    if(previous===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=previous
  }
})


test.each(['escape','close','action','toggle'])('ignored controlled %s close cannot restore focus for a later unrelated close', kind=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const previous=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce'
  const changes:boolean[]=[];vi.useFakeTimers()
  try{
    const render=(open:boolean)=>act(()=>root.render(<PrismPopover open={open} onOpenChange={value=>changes.push(value)}
      triggerLabel="Options" title="Options" actions={[{id:'pick',label:'Pick'}]}/>))
    render(true)
    const trigger=host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!
    const action=host.querySelector<HTMLButtonElement>('.kp-popover-action')!
    expect(document.activeElement).toBe(action)
    act(()=>{
      if(kind==='escape')action.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
      else if(kind==='close')host.querySelector<HTMLButtonElement>('.kp-popover-close')!.click()
      else if(kind==='action')action.click()
      else trigger.click()
    })
    expect(changes).toEqual([false]);expect(trigger.getAttribute('aria-expanded')).toBe('true')
    act(()=>vi.advanceTimersByTime(0))
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur()
    render(false)
    act(()=>vi.advanceTimersByTime(0))
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).not.toBe(trigger)
  }finally{
    act(()=>root.unmount());host.remove();vi.useRealTimers()
    if(previous===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=previous
  }
})

test('a controlled immediate close committed in the same action still returns focus',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const previous=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce'
  vi.useFakeTimers()
  try{
    const render=(open:boolean)=>root.render(<PrismPopover open={open} onOpenChange={()=>undefined}
      triggerLabel="Options" title="Options" actions={[{id:'pick',label:'Pick'}]}/>)
    act(()=>render(true))
    const trigger=host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!
    const action=host.querySelector<HTMLButtonElement>('.kp-popover-action')!
    expect(document.activeElement).toBe(action)
    act(()=>{action.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));render(false)})
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
    act(()=>vi.advanceTimersByTime(0))
    expect(document.activeElement).toBe(trigger)
  }finally{
    act(()=>root.unmount());host.remove();vi.useRealTimers()
    if(previous===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=previous
  }
})

test.each(['held','release-delay'])('a subsequent outside pointerdown retires the previous focus return: %s', phase=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const previous=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce'
  vi.useFakeTimers()
  try{
    act(()=>root.render(<><PrismPopover triggerLabel="Options" title="Options" actions={[{id:'pick',label:'Pick'}]}/>
      <div id="first-pointer">First blank</div><div id="second-pointer">Second blank</div></>))
    const trigger=host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!
    const first=host.querySelector<HTMLElement>('#first-pointer')!,second=host.querySelector<HTMLElement>('#second-pointer')!
    const send=(el:HTMLElement,type:string,pointerId:number)=>el.dispatchEvent(new PointerEvent(type,{pointerId,pointerType:'touch',bubbles:true,composed:true,cancelable:true}))
    act(()=>trigger.click())
    act(()=>send(first,'pointerdown',31))
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur()
    expect(document.activeElement).not.toBe(trigger)
    if(phase==='release-delay')act(()=>send(first,'pointerup',31))
    // A new down can reuse an id after the release. It is a distinct
    // interaction even while the older default-action timer is pending.
    const secondId=phase==='held'?32:31
    act(()=>send(second,'pointerdown',secondId))
    if(phase==='held')act(()=>send(first,'pointerup',31))
    act(()=>vi.advanceTimersByTime(0))
    expect(document.activeElement).not.toBe(trigger)
    act(()=>send(second,'pointerup',secondId))
    act(()=>vi.advanceTimersByTime(350))
    expect(document.activeElement).not.toBe(trigger)
  }finally{
    act(()=>root.unmount());host.remove();vi.useRealTimers()
    if(previous===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=previous
  }
})

test('optional reminder icons keep native labels and activation on their buttons', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const choose = vi.fn()
  try {
    act(() => root.render(<PrismPopover triggerLabel="Remind me" triggerIcon="bell" title="Reminder"
      actions={[{ id: 'later', label: 'In an hour', icon: 'clock', onSelect: choose }]} />))
    const trigger = host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!
    expect(trigger.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    expect(trigger.textContent).toBe('Remind me')
    act(() => trigger.click())
    const action = host.querySelector<HTMLButtonElement>('.kp-popover-action')!
    expect(action.textContent).toBe('In an hour')
    expect(document.activeElement).toBe(action)
    const icon = action.querySelector('svg')!
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    act(() => { icon.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(choose).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

test('popover shadow fits the actual space left by centered, offset and edge placements', () => {
  const size = { width: 288, height: 271 }
  const viewport = { left: 0, top: 0, width: 390, height: 844 }
  const center = placePrismPopover({ left: 124, top: 398, width: 142, height: 48 }, size, viewport)
  expect(center.shadowBlurLimit).toBe(34)
  const offset = placePrismPopover({ left: 33, top: 398, width: 185, height: 48 }, size, viewport)
  expect(offset.left).toBe(12)
  expect(offset.shadowBlurLimit).toBe(8)
  const small = placePrismPopover({ left: 320, top: 262, width: 80, height: 48 }, size,
    { left: 40, top: 80, width: 375, height: 340 })
  expect(small.shadowOffsetLimit + Math.ceil(1.5 * small.shadowBlurLimit)).toBeLessThanOrEqual(420 - small.top - size.height)
  const wide = placePrismPopover({ left: 660, top: 400, width: 120, height: 48 }, size, { ...viewport, width: 1440 })
  expect(wide.shadowBlurLimit).toBeGreaterThan(50)
  expect(wide.shadowOffsetLimit).toBeGreaterThan(18)
})
