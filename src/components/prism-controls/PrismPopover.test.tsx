// @vitest-environment happy-dom
/// <reference types="node" />
import { act, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { createSettledPopoverGeometryLease, measureSettledPopover, placePrismPopover, popoverGeometryMutationRelevant, PrismPopover } from './PrismPopover'
import { defaultSpatialMaterial, resolveMaterial } from '../../lib/material'
import { defaultMotion, resolveMotion } from '../../lib/motion'
import { defaultAppearance, resolveAppearance, SPATIAL_ENVIRONMENTS, THEME_PRESETS } from '../../lib/theme'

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

test('stock Popover comparison palette keeps menu and dialog tint neutral while retaining blue focus',async()=>{
  const {popoverReferenceAppearance}=await import('./PrismPopoverOptics')
  for(const light of [false,true]){
    const palette=resolveAppearance(popoverReferenceAppearance(light))
    expect(palette.tokens['--surface-popover']).toBe(palette.tokens['--surface-2'])
    expect(palette.tokens['--surface-modal']).toBe(palette.tokens['--surface-2'])
    expect(palette.tokens['--accent']).toBe('#3291ff')
  }
})

test('showCloseButton false omits only the visible control and preserves action dismissal', () => {
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const selected:string[]=[]
  const previous=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce'
  try {
    act(()=>root.render(<PrismPopover triggerLabel="Remind me" title="Remind me" defaultOpen showCloseButton={false}
      actions={[{id:'hour',label:'In an hour',onSelect:()=>selected.push('hour')}]}/>))
    const dialog=host.querySelector<HTMLDivElement>('[role=dialog]')!
    expect(dialog.querySelector('.kp-popover-close')).toBeNull()
    const action=dialog.querySelector<HTMLButtonElement>('.kp-popover-action')!
    expect(action.textContent).toContain('In an hour')
    act(()=>action.click())
    expect(selected).toEqual(['hour'])
    expect(host.querySelector('.kp-popover-trigger')?.getAttribute('aria-expanded')).toBe('false')
  } finally {
    act(()=>root.unmount());host.remove()
    if(previous===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=previous
  }
})

test('modal true exposes a modal dialog and makes page siblings inert', () => {
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const reduced=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce'
  const priorOverflow=document.body.style.overflow;document.body.style.overflow='scroll'
  try {
    act(()=>root.render(<><PrismPopover triggerLabel="Open" title="Options" modal actions={[{id:'pick',label:'Pick'}]}/><button id="outside-modal">Outside</button></>))
    const trigger=host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!
    act(()=>trigger.click())
    const dialog=host.querySelector<HTMLDivElement>('[role=dialog]')!
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.inert).toBe(false)
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.activeElement).toBe(dialog.querySelector('.kp-popover-action'))
    const outside=host.querySelector<HTMLButtonElement>('#outside-modal')!
    expect(outside.inert).toBe(true)
    act(()=>dialog.querySelector<HTMLButtonElement>('.kp-popover-close')!.click())
    expect(outside.inert).toBe(false)
    expect(document.body.style.overflow).toBe('scroll')
  } finally {
    act(()=>root.unmount());host.remove()
    document.body.style.overflow=priorOverflow
    if(reduced===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=reduced
  }
})

test('trap-focus cycles Tab without making outside controls inert', () => {
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const reduced=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce'
  try {
    act(()=>root.render(<><PrismPopover triggerLabel="Open" title="Options" modal="trap-focus" actions={[{id:'pick',label:'Pick'}]}/><button id="outside-trap">Outside</button></>))
    const trigger=host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!, outside=host.querySelector<HTMLButtonElement>('#outside-trap')!
    act(()=>trigger.click())
    const dialog=host.querySelector<HTMLDivElement>('[role=dialog]')!
    const close=dialog.querySelector<HTMLButtonElement>('.kp-popover-close')!, action=dialog.querySelector<HTMLButtonElement>('.kp-popover-action')!
    expect(dialog.getAttribute('aria-modal')).toBe('false');expect(outside.inert).toBe(false)
    act(()=>{action.focus();action.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}))})
    expect(document.activeElement).toBe(close)
    act(()=>{close.focus();close.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}))})
    expect(document.activeElement).toBe(action)
    act(()=>outside.focus())
    expect(document.activeElement).toBe(close)
  } finally {
    act(()=>root.unmount());host.remove()
    if(reduced===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=reduced
  }
})

test('concurrent modal popovers share inert and scroll-lock ownership', () => {
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const reduced=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce'
  const priorOverflow=document.body.style.overflow;document.body.style.overflow='scroll'
  let first=true,second=true
  const render=()=>act(()=>root.render(<><PrismPopover open={first} modal triggerLabel="First" title="First"/><PrismPopover open={second} modal triggerLabel="Second" title="Second"/><button id="outside-shared">Outside</button></>))
  try {
    render()
    const dialogs=()=>host.querySelectorAll<HTMLDivElement>('[role=dialog]')
    const outside=()=>host.querySelector<HTMLButtonElement>('#outside-shared')!
    expect(dialogs()).toHaveLength(2)
    expect([...dialogs()].every(dialog=>!dialog.inert)).toBe(true)
    expect(outside().inert).toBe(true);expect(document.body.style.overflow).toBe('hidden')
    const topClose=[...dialogs()][1]!.querySelector<HTMLButtonElement>('.kp-popover-close')!
    act(()=>topClose.dispatchEvent(new PointerEvent('pointerdown',{pointerId:8,pointerType:'mouse',bubbles:true,composed:true,cancelable:true})))
    expect(dialogs()).toHaveLength(2)
    first=false;render()
    expect(dialogs()).toHaveLength(1)
    expect([...dialogs()][0]!.inert).toBe(false)
    expect(outside().inert).toBe(true);expect(document.body.style.overflow).toBe('hidden')
    second=false;render()
    expect(outside().inert).toBe(false);expect(document.body.style.overflow).toBe('scroll')
  } finally {
    act(()=>root.unmount());host.remove();document.body.style.overflow=priorOverflow
    if(reduced===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=reduced
  }
})

test('stacked trap-focus popovers give pointer and focus ownership to the top dialog',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const reduced=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce'
  let first=true,second=true
  const render=()=>act(()=>root.render(<><PrismPopover open={first} modal="trap-focus" triggerLabel="First" title="First"/><PrismPopover open={second} modal="trap-focus" triggerLabel="Second" title="Second"/><button id="outside-trap-stack">Outside</button></>))
  try{
    render()
    const dialogs=()=>host.querySelectorAll<HTMLDivElement>('[role=dialog]')
    expect(dialogs()).toHaveLength(2)
    expect([...dialogs()].every(dialog=>!dialog.inert)).toBe(true)
    const top=[...dialogs()][1]!,topClose=top.querySelector<HTMLButtonElement>('.kp-popover-close')!,outside=host.querySelector<HTMLButtonElement>('#outside-trap-stack')!
    act(()=>topClose.dispatchEvent(new PointerEvent('pointerdown',{pointerId:9,pointerType:'mouse',bubbles:true,composed:true,cancelable:true})))
    expect(dialogs()).toHaveLength(2)
    act(()=>outside.focus())
    expect(document.activeElement).toBe(topClose)
    expect(dialogs()).toHaveLength(2)
    first=false;render()
    expect(dialogs()).toHaveLength(1)
  }finally{
    act(()=>root.unmount());host.remove()
    if(reduced===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=reduced
  }
})

test('outside pointer dismisses only the top trap-focus scope and returns focus to the surviving scope',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const priorMotion=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce';vi.useFakeTimers()
  function Fixture(){
    const [first,setFirst]=useState(true),[second,setSecond]=useState(true)
    return <><PrismPopover open={first} onOpenChange={setFirst} modal="trap-focus" triggerLabel="First" title="First"/>
      <PrismPopover open={second} onOpenChange={setSecond} modal="trap-focus" triggerLabel="Second" title="Second"/>
      <button id="outside-trap-pointer">Outside</button></>
  }
  try{
    act(()=>root.render(<Fixture/>))
    const dialogs=()=>[...host.querySelectorAll<HTMLDivElement>('[role=dialog]')]
    const lower=()=>dialogs()[0]!
    const outside=host.querySelector<HTMLButtonElement>('#outside-trap-pointer')!
    const triggers=host.querySelectorAll<HTMLButtonElement>('.kp-popover-trigger')
    expect(dialogs()).toHaveLength(2)
    act(()=>outside.dispatchEvent(new PointerEvent('pointerdown',{pointerId:41,pointerType:'mouse',button:0,isPrimary:true,bubbles:true,composed:true,cancelable:true})))
    expect(dialogs()).toHaveLength(1)
    expect(triggers[0]!.getAttribute('aria-expanded')).toBe('true')
    expect(triggers[1]!.getAttribute('aria-expanded')).toBe('false')
    act(()=>outside.dispatchEvent(new PointerEvent('pointerup',{pointerId:41,pointerType:'mouse',button:0,isPrimary:true,bubbles:true,composed:true,cancelable:true})))
    act(()=>outside.focus())
    act(()=>vi.runOnlyPendingTimers())
    expect(document.activeElement).toBe(lower().querySelector('.kp-popover-close'))
  }finally{
    act(()=>root.unmount());host.remove();vi.useRealTimers()
    if(priorMotion===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=priorMotion
  }
})

test('a top trap-focus popover scopes a lower modal without releasing its inert or scroll lock',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const reduced=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce'
  const priorOverflow=document.body.style.overflow;document.body.style.overflow='scroll'
  let first=true,second=true
  const render=()=>act(()=>root.render(<><PrismPopover open={first} modal triggerLabel="Modal" title="Modal"/><PrismPopover open={second} modal="trap-focus" triggerLabel="Trap" title="Trap"/><button id="outside-mixed">Outside</button></>))
  try{
    render()
    const dialogs=()=>[...host.querySelectorAll<HTMLDivElement>('[role=dialog]')]
    const outside=host.querySelector<HTMLButtonElement>('#outside-mixed')!
    expect(dialogs()).toHaveLength(2)
    expect(dialogs()[0]!.getAttribute('aria-modal')).toBe('true')
    expect(dialogs()[1]!.getAttribute('aria-modal')).toBe('false')
    expect(dialogs()[1]!.inert).toBe(false)
    expect(outside.inert).toBe(true);expect(document.body.style.overflow).toBe('hidden')
    const topClose=dialogs()[1]!.querySelector<HTMLButtonElement>('.kp-popover-close')!
    const lowerClose=dialogs()[0]!.querySelector<HTMLButtonElement>('.kp-popover-close')!
    act(()=>lowerClose.focus())
    expect(document.activeElement).toBe(topClose)
    second=false;render()
    expect(dialogs()).toHaveLength(1)
    expect(outside.inert).toBe(true);expect(document.body.style.overflow).toBe('hidden')
    const remainingClose=dialogs()[0]!.querySelector<HTMLButtonElement>('.kp-popover-close')!
    act(()=>remainingClose.focus())
    expect(document.activeElement).toBe(remainingClose)
    first=false;render()
    expect(outside.inert).toBe(false);expect(document.body.style.overflow).toBe('scroll')
  }finally{
    act(()=>root.unmount());host.remove();document.body.style.overflow=priorOverflow
    if(reduced===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=reduced
  }
})

test('showCloseButton false retains a visible focusable Close when every choice is disabled', () => {
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const previous=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce'
  try {
    act(()=>root.render(<PrismPopover triggerLabel="Remind me" title="Remind me" defaultOpen showCloseButton={false}
      actions={[{id:'hour',label:'In an hour',disabled:true}]}/>))
    const dialog=host.querySelector<HTMLDivElement>('[role="dialog"]')!
    const close=dialog.querySelector<HTMLButtonElement>('.kp-popover-close')!
    const trigger=host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!
    expect(host.querySelector<HTMLButtonElement>('.kp-popover-action')?.disabled).toBe(true)
    expect(close.getAttribute('aria-label')).toBe('Close popover')
    expect(close.disabled).toBe(false)
    expect(close.tabIndex).toBe(0)
    act(()=>close.focus())
    expect(document.activeElement).toBe(close)
    act(()=>close.click())
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  } finally {
    act(()=>root.unmount());host.remove()
    if(previous===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=previous
  }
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

test('compact edge unfolds over its actual anchor without changing the ordinary adjacent placement',()=>{
  const anchor={left:120,top:180,width:84,height:48},size={width:288,height:135},viewport={left:0,top:0,width:480,height:500}
  const ordinary=placePrismPopover(anchor,size,viewport,'edge','bottom')
  const compact=placePrismPopover(anchor,size,viewport,'edge','bottom','center',false,true)
  expect(ordinary.top).toBe(236)
  expect(compact.top).toBe(180)
  expect(compact.startScaleX).toBeCloseTo(84/288)
  expect(compact.startScaleY).toBeCloseTo(48/135)
  const above=placePrismPopover({ ...anchor,top:440 },size,viewport,'edge','bottom','center',false,true)
  expect(above.side).toBe('top')
  expect(above.top+size.height).toBe(488)
  expect(above.left).toBeGreaterThanOrEqual(12)
})

test('compact native comparison hides only the visual trigger and retains exact focus, Escape and close actions',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const previous=document.documentElement.dataset.motion
  document.documentElement.dataset.motion='reduce'
  const apply=vi.fn(),changes=vi.fn()
  try {
    act(()=>root.render(<PrismPopover triggerLabel="Playback options" title="Playback preferences"
      description="Adjust audio and subtitles." comparison={{scene:null,closeActionId:'cancel'}}
      onOpenChange={changes} actions={[{id:'apply',label:'Apply',onSelect:apply},{id:'cancel',label:'Cancel'}]}/>))
    const button=host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!
    expect(button.querySelector('canvas')).toBeNull()
    const open=()=>act(()=>{button.focus();button.click()})
    open()
    let panel=host.querySelector<HTMLDivElement>('[role=dialog]')!
    expect(panel.dataset.popoverComparison).toBe('compact')
    expect(button.dataset.triggerSuppressed).toBe('true')
    expect(button.tabIndex).toBe(-1)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(button.getAttribute('aria-controls')).toBe(panel.id)
    expect(button.getAttribute('aria-hidden')).toBeNull()
    expect(panel.querySelector('.kp-popover-close')).toBeNull()
    expect(panel.querySelector('canvas')).toBeNull()
    expect(Array.from(panel.querySelectorAll('.kp-popover-action'),node=>node.textContent)).toEqual(['Apply','Cancel'])
    expect(document.activeElement).toBe(panel.querySelector('.kp-popover-action'))
    act(()=>document.activeElement?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))
    expect(document.activeElement).toBe(button)
    expect(button.dataset.triggerSuppressed).toBeUndefined()
    expect(button.tabIndex).toBe(0)
    expect(apply).not.toHaveBeenCalled()
    open()
    panel=host.querySelector('[role=dialog]')!
    act(()=>panel.querySelector<HTMLButtonElement>('.kp-popover-action')!.click())
    expect(apply).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(button)
    open()
    panel=host.querySelector('[role=dialog]')!
    act(()=>Array.from(panel.querySelectorAll<HTMLButtonElement>('.kp-popover-action')).find(node=>node.textContent==='Cancel')!.click())
    expect(apply).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(button)
    expect(changes.mock.calls).toEqual([[true],[false],[true],[false],[true],[false]])
  }finally{
    act(()=>root.unmount());host.remove()
    if(previous===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=previous
  }
})

test.each(['empty','disabled','enabled'])('compact dismissal remains visible and operable with %s choices',kind=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const previous=document.documentElement.dataset.motion;document.documentElement.dataset.motion='reduce'
  try {
    const actions=kind==='empty'?[]:[{id:'choice',label:'Choose this',disabled:kind==='disabled'}]
    act(()=>root.render(<PrismPopover triggerLabel="Open choices" title="Options" comparison={{scene:null}}
      showCloseButton={false} actions={actions}/>))
    const trigger=host.querySelector<HTMLButtonElement>('.kp-popover-trigger')!
    expect(trigger.tabIndex).toBe(0)
    act(()=>trigger.click())
    const dialog=host.querySelector<HTMLDivElement>('[role="dialog"]')!
    expect(dialog.dataset.popoverComparison).toBe('compact')
    expect(trigger.dataset.triggerSuppressed).toBe('true')
    expect(trigger.tabIndex).toBe(-1)
    const close=dialog.querySelector<HTMLButtonElement>('.kp-popover-close')
    if(kind==='enabled'){
      expect(close).toBeNull()
      const action=dialog.querySelector<HTMLButtonElement>('.kp-popover-action')!
      expect(action.disabled).toBe(false)
      act(()=>action.click())
    }else{
      expect(close).not.toBeNull()
      expect(close?.disabled).toBe(false)
      expect(close?.getAttribute('aria-label')).toBe('Close popover')
      act(()=>close?.focus())
      expect(document.activeElement).toBe(close)
      act(()=>close?.click())
    }
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  } finally {
    act(()=>root.unmount());host.remove()
    if(previous===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=previous
  }
})

test('compact CSS contracts preserve exact geometry, real readiness and exterior shadow while keeping a coarse native target',async()=>{
  const {readFileSync}=await import('node:fs')
  const {resolve}=await import('node:path')
  const css=readFileSync(resolve(process.cwd(),'src/components/prism-controls/PrismPopover.css'),'utf8')
  expect(css).toContain('inline-size:min(288px')
  expect(css).toContain('border-radius:26px')
  expect(css).toContain('gap:12px; padding:16px')
  expect(css).toContain('block-size:auto; min-block-size:40px; padding-block:10px')
  expect(css).toContain('white-space:normal; overflow-wrap:anywhere')
  expect(css).toContain('min-block-size:44px; min-inline-size:44px')
  expect(css).toContain('kp-popover-optical-face[data-optical-ready]')
  expect(css).toContain('kp-popover-trigger-optical-face[data-optical-ready]')
  expect(css).toContain('box-shadow:var(--kp-popover-exterior)')
})

const stockResolver=resolveMaterial({...defaultSpatialMaterial,surfaces:{content:{tier:'full',blur:8}}})
const publishRole=(host:HTMLElement,surface:'popover'|'content',opacity:string)=>{
  host.dataset.materialSurface=surface
  for(const [key,value] of Object.entries(stockResolver.tokens))
    if(key.startsWith('--material-'+surface+'-')&&key.endsWith('-effective'))host.style.setProperty(key,value)
  host.style.setProperty('--material-'+surface+'-opacity-effective',opacity)
}
const publishPolicy=(host:HTMLElement,theme:'dim'|'light'='dim',benchmark=false)=>{
  Object.assign(host.dataset,{theme,mode:'desktop',materialStyle:'optical',materialCapability:'backdrop',materialAccessibilityFallback:'inactive',transparency:'full',motion:resolveMotion(defaultMotion).intensity,prismContentTier:'full'})
  const dim=THEME_PRESETS.find(p=>p.id==='dim-charcoal')!
  const appearance=theme==='dim'?{...defaultAppearance,accentIntensity:dim.glowIntensity,secondaryAccentMode:'inherited' as const}
    :{...defaultAppearance,accentIntensity:.62,secondaryAccentMode:'custom' as const,secondaryAccent:SPATIAL_ENVIRONMENTS[0].secondary,environmentTint:SPATIAL_ENVIRONMENTS[0].tint}
  const palette=resolveAppearance({theme,accent:benchmark?'custom':theme==='dim'?'amber':'teal',
    customAccent:benchmark?'#3291ff':theme==='dim'?dim.accentHex:'#0b7d74',
    appearance:benchmark?{...appearance,roleOverrides:{primaryActions:1,focus:1}}:appearance})
  for(const [key,value] of Object.entries(palette.tokens))host.style.setProperty(key,value)
}
test('Popover and trigger require their own exact stock computed role and full supported palette; custom controls fall back',async()=>{
  const {readPopoverOpticalRole,popoverOpticalMaterial}=await import('./PrismPopoverOptics')
  const root=document.createElement('div'),host=document.createElement('div'),trigger=document.createElement('button')
  root.append(host,trigger);document.body.append(root)
  try{
    // HappyDOM has no inherited custom-property witness. Resolve the real
    // canonical role and publish each exact local host's CSS tokens instead.
    publishPolicy(root);publishPolicy(host);publishPolicy(trigger);publishRole(trigger,'content','94%')
    expect(readPopoverOpticalRole(root,trigger)).toBeNull()
    expect(readPopoverOpticalRole(root,host)).toBeNull()
    const content=readPopoverOpticalRole(root,trigger,'content')
    expect(content).toMatchObject({blur:8,opacity:94,settings:{light:'dark',frost:8,tintAmount:.8}})
    expect(content?.settings.strength).toBeCloseTo(stockResolver.surfaces.content.effective.depth*stockResolver.surfaces.content.effective.edge)
    expect(popoverOpticalMaterial('content')).toBe('hybrid')
    publishRole(host,'popover','68%')
    const panel=readPopoverOpticalRole(root,host)
    expect(panel).toMatchObject({blur:20,opacity:68,settings:{light:'dark',frost:10,tintAmount:.68}})
    expect(panel?.settings.strength).toBeCloseTo(stockResolver.surfaces.popover.effective.depth*stockResolver.surfaces.popover.effective.edge)
    expect(popoverOpticalMaterial('popover')).toBe('frosted')
    expect(readPopoverOpticalRole(root,host,'content')).toBeNull()
    const triggerPopoverColor=trigger.style.getPropertyValue('--surface-popover')
    trigger.style.setProperty('--surface-popover','#ffffff')
    expect(readPopoverOpticalRole(root,trigger,'content')).not.toBeNull()
    trigger.style.setProperty('--surface-popover',triggerPopoverColor)
    host.style.setProperty('--material-popover-tier-effective','solid')
    expect(readPopoverOpticalRole(root,host)).toBeNull()
    expect(readPopoverOpticalRole(root,trigger,'content')).not.toBeNull()
    host.style.setProperty('--material-popover-tier-effective','full')
    for(const [key,value] of [['blur','20junk'],['opacity','-1%'],['opacity','68'],['filter','url(a)'],['filter','saturate(1.2) blur(20px)'],
      ['depth','2'],['tint','20'],['blur','18px'],['opacity','72%'],['saturation','1.2'],['tint','20%'],['edge','0.5'],
      ['highlight','0.4'],['reflection','20%'],['shadow','50%'],['elevation','0.5'],['depth','0.2'],['ambient','0.3']] as const){
      const token='--material-popover-'+key+'-effective',before=host.style.getPropertyValue(token);host.style.setProperty(token,value)
      expect(readPopoverOpticalRole(root,host)).toBeNull();host.style.setProperty(token,before)
    }
    host.style.setProperty('--material-popover-saturation-effective','1.2')
    host.style.setProperty('--material-popover-filter-effective','saturate(1.2) blur(20px)')
    expect(readPopoverOpticalRole(root,host)).toBeNull()
    publishRole(host,'popover','68%')
    for(const key of ['--material-tint-color','--edge-highlight','--ambient-illumination','--shadow-tint','--surface-popover']){
      const before=host.style.getPropertyValue(key);host.style.setProperty(key,'#ffffff')
      expect(readPopoverOpticalRole(root,host)).toBeNull();host.style.setProperty(key,before)
    }
    host.dataset.materialSurface='content';expect(readPopoverOpticalRole(root,host)).toBeNull();host.dataset.materialSurface='popover'
    for(const [key,value] of [['mode','tv'],['materialCapability','unsupported'],['materialAccessibilityFallback','active'],['motion','reduce'],['transparency','reduced']] as const){
      const previous=root.dataset[key];root.dataset[key]=value;expect(readPopoverOpticalRole(root,host)).toBeNull()
      if(previous===undefined)delete root.dataset[key];else root.dataset[key]=previous
    }
    for(const theme of ['dim','light'] as const){
      publishPolicy(root,theme,true);publishPolicy(host,theme,true);publishRole(host,'popover','68%')
      expect(readPopoverOpticalRole(root,host)?.settings.light).toBe(theme==='light'?'light':'dark')
    }
  }finally{root.remove()}
})
test('mounted real computed host role ABA aborts exact previous admission before reuse',async()=>{
  const {usePopoverAdmission}=await import('./PrismPopoverOptics')
  const html=document.documentElement,attrs=Array.from(html.attributes).map(a=>[a.name,a.value] as const)
  const parent=document.createElement('div');document.body.append(parent);const root=createRoot(parent)
  let current:ReturnType<typeof usePopoverAdmission>=null
  function Probe(){const ref=useRef<HTMLDivElement>(null);const role=usePopoverAdmission(true,ref,'popover')
    useLayoutEffect(()=>{current=role},[role]);return <div ref={node=>{ref.current=node;if(node&&!node.style.getPropertyValue('--material-popover-tier-effective')){publishPolicy(node);publishRole(node,'popover','68%')}}}/>}
  try{
    publishPolicy(html);publishRole(html,'popover','68%')
    await act(async()=>root.render(<Probe/>))
    const host=parent.firstElementChild as HTMLElement,old=current as ReturnType<typeof usePopoverAdmission>
    expect(old?.isCurrent()).toBe(true)
    await act(async()=>{
      host.style.setProperty('--material-popover-tier-effective','solid');host.style.setProperty('--material-popover-tier-effective','full')
      expect(old?.isCurrent()).toBe(false);expect(old?.signal.aborted).toBe(true)
    })
    const next=current as ReturnType<typeof usePopoverAdmission>
    expect(next?.signal).not.toBe(old?.signal);expect(next?.isCurrent()).toBe(true)
    await act(async()=>{host.style.setProperty('--material-popover-tier-effective','solid')})
    expect(next?.signal.aborted).toBe(true);expect(current).toBeNull()
  }finally{act(()=>root.unmount());parent.remove();for(const a of Array.from(html.attributes))html.removeAttribute(a.name);for(const [k,v] of attrs)html.setAttribute(k,v)}
})
test('mounted reparent refresh observes actual new ancestor ABA synchronously and after queued mutation delivery',async()=>{
  const {usePopoverAdmission}=await import('./PrismPopoverOptics')
  const html=document.documentElement,attrs=Array.from(html.attributes).map(a=>[a.name,a.value] as const)
  const previous=document.createElement('div'),next=document.createElement('div')
  document.body.append(previous,next);const root=createRoot(previous)
  let current:ReturnType<typeof usePopoverAdmission>=null
  function Probe(){const ref=useRef<HTMLDivElement>(null);const role=usePopoverAdmission(true,ref,'popover')
    useLayoutEffect(()=>{current=role},[role]);return <div ref={node=>{ref.current=node;if(node&&!node.style.getPropertyValue('--material-popover-tier-effective')){publishPolicy(node);publishRole(node,'popover','68%')}}}/>}
  let host:HTMLElement|null=null
  try{
    publishPolicy(html);publishRole(html,'popover','68%')
    await act(async()=>root.render(<Probe/>))
    host=previous.firstElementChild as HTMLElement
    const old=current as ReturnType<typeof usePopoverAdmission>
    expect(old?.isCurrent()).toBe(true)
    await act(async()=>{next.append(host!);expect(old?.isCurrent()).toBe(false)})
    const moved=current as ReturnType<typeof usePopoverAdmission>
    expect(moved?.signal).not.toBe(old?.signal);expect(moved?.isCurrent()).toBe(true)
    await act(async()=>{
      next.style.setProperty('--material-popover-tier-effective','solid')
      next.style.removeProperty('--material-popover-tier-effective')
      expect(moved?.isCurrent()).toBe(false)
      expect(moved?.signal.aborted).toBe(true)
    })
    const afterSync=current as ReturnType<typeof usePopoverAdmission>
    expect(afterSync?.signal).not.toBe(moved?.signal);expect(afterSync?.isCurrent()).toBe(true)
    await act(async()=>{
      next.classList.add('test-temporary-role');next.classList.remove('test-temporary-role')
    })
    expect(afterSync?.signal.aborted).toBe(true)
    const afterDelivery=current as ReturnType<typeof usePopoverAdmission>
    expect(afterDelivery?.isCurrent()).toBe(true)
    await act(async()=>{previous.append(host!);next.append(host!);expect(afterDelivery?.isCurrent()).toBe(false)})
    expect(afterDelivery?.signal.aborted).toBe(true)
  }finally{
    if(host&&host.parentElement!==previous)previous.append(host)
    act(()=>root.unmount());previous.remove();next.remove()
    for(const a of Array.from(html.attributes))html.removeAttribute(a.name);for(const [k,v] of attrs)html.setAttribute(k,v)
  }
})
test('actual mounted layoutless panel with an explicit scene cannot publish settled geometry from an animation event',async()=>{
  const html=document.documentElement,attrs=Array.from(html.attributes).map(a=>[a.name,a.value] as const)
  const host=document.createElement('div'),source=document.createElement('canvas');document.body.append(host,source);const root=createRoot(host)
  const controller=new AbortController(),bounds=source.getBoundingClientRect()
  const scene={source,bounds,revision:1,signal:controller.signal,isCurrent:()=>!controller.signal.aborted&&source.isConnected}
  try{
    publishPolicy(html)
    await act(async()=>root.render(<PrismPopover triggerLabel="Playback" title="Preferences" defaultOpen comparison={{scene}}/>))
    const dialog=host.querySelector<HTMLDivElement>('[role=dialog]')!,content=dialog.querySelector<HTMLDivElement>('.kp-popover-content')!
    publishPolicy(dialog);publishRole(dialog,'popover','68%')
    expect(dialog.getBoundingClientRect().width).toBe(0)
    const placement=placePrismPopover({left:10,top:10,width:40,height:48},{width:288,height:160},{left:0,top:0,width:900,height:800})
    expect(measureSettledPopover(dialog,content,placement,{left:0,top:0,width:900,height:800})).toBeNull()
    const event=new Event('animationend',{bubbles:true});Object.defineProperty(event,'animationName',{value:'kp-popover-reference-unfold'})
    await act(async()=>{dialog.dispatchEvent(event);await new Promise(resolve=>requestAnimationFrame(resolve))})
    expect(dialog.querySelector('.kp-popover-optical-face')).toBeNull()
    expect(dialog.querySelector('[data-optical-ready]')).toBeNull()
  }finally{controller.abort();act(()=>root.unmount());host.remove();source.remove()
    for(const a of Array.from(html.attributes))html.removeAttribute(a.name);for(const [k,v] of attrs)html.setAttribute(k,v)}
})

test('independent: unknown or absent published motion cannot confer optical permission',async()=>{
 const {readPopoverOpticalRole}=await import('./PrismPopoverOptics')
 const root=document.createElement('div'),host=document.createElement('div')
 root.append(host);document.body.append(root)
 try{publishPolicy(root);publishPolicy(host);publishRole(host,'popover','68%');root.dataset.motion='refined';expect(readPopoverOpticalRole(root,host)).not.toBeNull();delete root.dataset.motion;expect(readPopoverOpticalRole(root,host)).toBeNull();root.dataset.motion='unknown';expect(readPopoverOpticalRole(root,host)).toBeNull()}finally{root.remove()}
})

test('actual resolver motion vocabulary admits full/refined only and retires same-snapshot motion ABA',async()=>{
  const {readPopoverOpticalRole,usePopoverAdmission}=await import('./PrismPopoverOptics')
  const html=document.documentElement,attrs=Array.from(html.attributes).map(a=>[a.name,a.value] as const)
  const parent=document.createElement('div');document.body.append(parent);const root=createRoot(parent)
  let current:ReturnType<typeof usePopoverAdmission>=null
  function Probe(){const ref=useRef<HTMLDivElement>(null);const role=usePopoverAdmission(true,ref,'popover')
    useLayoutEffect(()=>{current=role},[role]);return <div ref={node=>{ref.current=node;if(node&&!node.style.getPropertyValue('--material-popover-tier-effective')){publishPolicy(node);publishRole(node,'popover','68%')}}}/>}
  try{
    publishPolicy(html);publishRole(html,'popover','68%')
    await act(async()=>root.render(<Probe/>))
    const host=parent.firstElementChild as HTMLElement,first=current as ReturnType<typeof usePopoverAdmission>
    expect(first?.isCurrent()).toBe(true)
    await act(async()=>{
      html.dataset.motion=resolveMotion({version:1,intensity:'minimal'}).intensity
      html.dataset.motion=resolveMotion(defaultMotion).intensity
      expect(first?.isCurrent()).toBe(false)
    })
    expect(first?.signal.aborted).toBe(true)
    for(const intensity of ['full','refined','minimal','reduced'] as const){
      const resolved=resolveMotion({version:1,intensity})
      await act(async()=>{html.dataset.motion=resolved.reduced?'reduce':resolved.intensity})
      expect(Boolean(readPopoverOpticalRole(html,host))).toBe(intensity==='full'||intensity==='refined')
    }
    for(const motion of ['standard','unknown','','minimal','reduced','reduce']){
      await act(async()=>{html.dataset.motion=motion})
      expect(readPopoverOpticalRole(html,host)).toBeNull()
    }
  }finally{act(()=>root.unmount());parent.remove();for(const a of Array.from(html.attributes))html.removeAttribute(a.name);for(const [k,v] of attrs)html.setAttribute(k,v)}
})

test('mounted exact geometry lease drains actual pending inner and content-owner ABA; sibling canvas is not geometry authority',async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  // HappyDOM has no actual layout / WAAPI geometry. Install explicit
  // measurement API fault-injection witnesses on genuine mounted elements,
  // not on production routes. Actual MutationObserver records and the exact
  // production measurement/admission function remain real. Browser settled
  // geometry/paint evidence remains separate; the prior actual zero-layout
  // Popover regression still proves no fake readiness.
  const style={display:'block',visibility:'visible' as const,opacity:1,transform:'none',animationName:'none'}
  act(()=>root.render(<div role="dialog" data-state="open" data-positioned="true" style={style}><div style={style}><span>Content</span></div></div>))
  const panel=host.firstElementChild as HTMLDivElement,inner=panel.firstElementChild as HTMLDivElement
  const viewport={left:0,top:0,width:900,height:800}
  const placement=placePrismPopover({left:400,top:350,width:80,height:48},{width:288,height:160},viewport)
  let innerOffset=0
  const panelRect=()=>new DOMRect(placement.left,placement.top,288,160)
  const innerRect=()=>new DOMRect(placement.left+8+innerOffset,placement.top+8,272,144)
  for(const [node,rect] of [[panel,panelRect],[inner,innerRect]] as const){
    Object.defineProperty(node,'getBoundingClientRect',{value:rect})
    Object.defineProperty(node,'getAnimations',{value:()=>[]})
    Object.defineProperty(node,'offsetWidth',{value:rect().width})
    Object.defineProperty(node,'offsetHeight',{value:rect().height})
  }
  const observer=new MutationObserver(()=>{})
  const attributeFilter=['style','class','data-state','data-positioned','hidden','inert','aria-hidden','popover','role']
  observer.observe(panel,{attributes:true,attributeFilter,childList:true})
  observer.observe(inner,{attributes:true,attributeFilter,childList:true,subtree:true,characterData:true})
  const invalidated=vi.fn()
  const bind=()=>{
    const controller=new AbortController()
    const lease=createSettledPopoverGeometryLease(panel,inner,placement,()=>viewport,observer,controller,()=>true,invalidated)
    expect(lease).not.toBeNull()
    expect(lease?.isCurrent()).toBe(true)
    return lease!
  }
  try{
    const before=measureSettledPopover(panel,inner,placement,viewport)
    expect(before).not.toBeNull()
    const a=bind()
    const canvas=document.createElement('canvas');panel.insertBefore(canvas,inner)
    expect(a.isCurrent()).toBe(true)
    canvas.remove();expect(a.isCurrent()).toBe(true)
    const oldStyle=inner.getAttribute('style')
    inner.style.opacity='0';inner.style.opacity='1'
    expect(inner.getAttribute('style')).toBe(oldStyle)
    expect(measureSettledPopover(panel,inner,placement,viewport)).toEqual(before)
    expect(a.isCurrent()).toBe(false);expect(a.signal.aborted).toBe(true)
    expect(invalidated).toHaveBeenCalledTimes(1)
    const b=bind()
    const text=inner.querySelector('span')!.firstChild as Text
    text.data='Temporary';text.data='Content'
    expect(b.isCurrent()).toBe(false);expect(b.signal.aborted).toBe(true)
    const c=bind()
    inner.remove();panel.append(inner)
    expect(measureSettledPopover(panel,inner,placement,viewport)).toEqual(before)
    expect(c.isCurrent()).toBe(false);expect(c.signal.aborted).toBe(true)
    const d=bind()
    innerOffset=1
    expect(measureSettledPopover(panel,inner,placement,viewport)).toEqual(before)
    expect(d.isCurrent()).toBe(false);expect(d.signal.aborted).toBe(true)
    expect(invalidated).toHaveBeenCalledTimes(4)
    // Actual unrelated sibling mutation is ignored, actual inner style is not.
    panel.insertBefore(canvas,inner)
    expect(popoverGeometryMutationRelevant(observer.takeRecords(),panel,inner)).toBe(false)
    canvas.remove()
    inner.classList.add('temporary');inner.classList.remove('temporary')
    expect(popoverGeometryMutationRelevant(observer.takeRecords(),panel,inner)).toBe(true)
  }finally{observer.disconnect();act(()=>root.unmount());host.remove()}
})

test.each(['missing','disabled','side-effect'])('compact comparison retains the accessible explicit Close without a safe alternative: %s',kind=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try {
    act(()=>root.render(<PrismPopover triggerLabel="Open" title="Options" defaultOpen comparison={{scene:null,closeActionId:'cancel'}}
      actions={kind==='missing'?[]:[{id:'cancel',label:'Cancel',disabled:kind==='disabled',onSelect:kind==='side-effect'?()=>{}:undefined}]}/>))
    const close=host.querySelector<HTMLButtonElement>('.kp-popover-close')!
    expect(close).not.toBeNull()
    expect(close.getAttribute('aria-label')).toBe('Close popover')
  }finally{act(()=>root.unmount());host.remove()}
})

test('compact side-effect actions never replace dismissal when the trigger is suppressed',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const choose=vi.fn()
  try {
    act(()=>root.render(<PrismPopover triggerLabel="Open" title="Options" defaultOpen comparison={{scene:null}}
      showCloseButton={false} actions={[{id:'purchase',label:'Purchase',onSelect:choose}]}/>))
    const close=host.querySelector<HTMLButtonElement>('.kp-popover-close')!
    expect(close).not.toBeNull()
    act(()=>{close.focus();close.click()})
    expect(choose).not.toHaveBeenCalled()
    expect(host.querySelector('.kp-popover-trigger')?.getAttribute('aria-expanded')).toBe('false')
  } finally {act(()=>root.unmount());host.remove()}
})

test('only compact triggers use the small glyph while retaining the native target', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    for (const compact of [true, false]) {
      act(() => root.render(<PrismPopover triggerLabel="Remind me" triggerIcon="bell" title="Reminder"
        comparison={compact ? {scene:null} : undefined} />))
      expect(host.querySelector('.kp-popover-trigger svg')?.getAttribute('width')).toBe(compact ? '16' : '18')
    }
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

test('compact center keeps the fractional panel height and releases the opening transform',async()=>{
  const anchor={left:290,top:441.59375,width:144,height:48}
  const placement=placePrismPopover(anchor,{width:288,height:249.5},{left:0,top:0,width:1440,height:900},
    'center','bottom','center',false,true)
  expect(placement.top).toBe(341.25)
  const {readFileSync}=await import('node:fs')
  const css=readFileSync('src/components/prism-controls/PrismPopover.css','utf8')
  expect(css).toMatch(/animation:kp-popover-reference-unfold [^;]+ backwards;/)
})

test('comparison glyphs are inert and preserve native actions, names and safe exit',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    const onSelect=vi.fn()
    const actionGlyphs=new Map([['alarm',<span key="g" data-supplied-glyph />]])
    act(()=>root.render(<PrismPopover triggerLabel="Reminder" title="Choose a time" defaultOpen comparison={{scene:null,actionGlyphs}}
      actions={[{id:'alarm',icon:'alarm',label:'In an hour',onSelect}]} showCloseButton={false}/>))
    const row=host.querySelector<HTMLButtonElement>('button.kp-popover-action')!
    expect(row.textContent).toBe('In an hour')
    expect(row.querySelector('[aria-hidden=true][inert] > [data-supplied-glyph]')).not.toBeNull()
    expect(host.querySelector('button.kp-popover-close')).not.toBeNull()
    act(()=>row.click())
    expect(onSelect).toHaveBeenCalledTimes(1)
  }finally{act(()=>root.unmount());host.remove()}
})
