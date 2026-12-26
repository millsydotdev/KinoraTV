// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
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
    expect(document.activeElement).toBe(action);expect(outside.disabled).toBe(false)
    act(()=>action.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))
    expect(trigger.getAttribute('aria-expanded')).toBe('false');expect(document.activeElement).toBe(trigger);expect(choices).toEqual([])
    act(()=>trigger.click());dialog=host.querySelector<HTMLDivElement>('[role=dialog]')!
    act(()=>dialog.querySelector<HTMLButtonElement>('.kp-popover-action')!.click());expect(choices).toEqual(['hour']);expect(document.activeElement).toBe(trigger)
    act(()=>trigger.click());act(()=>outside.focus());expect(trigger.getAttribute('aria-expanded')).toBe('false');expect(document.activeElement).toBe(outside)
    expect(changes).toEqual([true,false,true,false,true,false])
  } finally {act(()=>root.unmount());host.remove();if(reduced===undefined)delete document.documentElement.dataset.motion;else document.documentElement.dataset.motion=reduced}
})
