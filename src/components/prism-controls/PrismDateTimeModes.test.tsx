// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect,test,vi} from 'vitest'
import {createDateInputController} from '@ui-sdk/react/date-input'
import {createPrismDateTimeReelController,DateTimeReel} from './PrismDateTimeReel'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

function mounted(node:React.ReactNode){
 const host=document.createElement('div');document.body.append(host)
 const root=createRoot(host);act(()=>root.render(node))
 return {host,root,close:()=>{act(()=>root.unmount());host.remove()}}
}

test('date mode exposes only date reels and submits its ISO date to the associated form',()=>{
 const booking=document.createElement('form');booking.id='booking';document.body.append(booking)
 const {host,close}=mounted(<DateTimeReel mode="date" value="2026-12-25" initial="2026-12-25" locale="en-US" label="Date" name="ship-date" form="booking" onChange={()=>{}}/>)
 try{
  expect(Array.from(host.querySelectorAll<HTMLElement>('[role=spinbutton]')).map(x=>x.dataset.field).sort()).toEqual(['day','month','year'])
  const input=host.querySelector<HTMLInputElement>('input[type=hidden]')!
  expect(input.value).toBe('2026-12-25');expect(input.name).toBe('ship-date');expect(input.form?.id).toBe('booking')
 }finally{close();booking.remove()}
})

test('time mode shows only time reels and honours an explicit 24-hour cycle',()=>{
 const {host,close}=mounted(<DateTimeReel mode="time" value="21:05" initial="21:05" locale="en-US" hourCycle={24} label="Time" onChange={()=>{}}/>)
 try{
  const fields=Array.from(host.querySelectorAll<HTMLElement>('[role=spinbutton]')).map(x=>x.dataset.field)
  expect(fields).toContain('hour');expect(fields).toContain('minute')
  expect(fields).not.toContain('day');expect(fields).not.toContain('month');expect(fields).not.toContain('year');expect(fields).not.toContain('dayPeriod')
  expect(host.querySelector('[role=group]')?.textContent).toContain('21:05')
 }finally{close()}
})

test('read-only reels remain focusable but cannot commit keyboard changes',()=>{
 const change=vi.fn();const {host,close}=mounted(<DateTimeReel mode="date" value="2026-12-25" initial="2026-12-25" locale="en-US" label="Date" readOnly required onChange={change}/> )
 try{
  const day=host.querySelector<HTMLElement>('[role=spinbutton][data-field=day]')!
  expect(day.tabIndex).toBe(0);expect(day.getAttribute('aria-readonly')).toBe('true')
  expect(host.querySelector('[role=group]')?.getAttribute('aria-required')).toBe('true')
  act(()=>day.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true})))
  expect(change).not.toHaveBeenCalled()
 }finally{close()}
})

test('unavailable dates reject a wheel selection and announce the boundary',()=>{
 const change=vi.fn();const {host,close}=mounted(<DateTimeReel mode="date" value="2026-12-25" initial="2026-12-25" locale="en-US" label="Date" unavailable="2026-12-26" onChange={change}/> )
 try{
  const day=host.querySelector<HTMLElement>('[role=spinbutton][data-field=day]')!
  act(()=>day.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true})))
  expect(change).not.toHaveBeenCalled()
  expect(host.querySelector('[role=status]')?.textContent).toContain('Unavailable')
 }finally{close()}
})

test('controller updates the selected mode and notifies the reel',()=>{
 const controller=createPrismDateTimeReelController(null,'time')
 const {host,close}=mounted(<DateTimeReel mode="time" controller={controller} defaultValue="20:05" locale="en-US" hourCycle={24} label="Time" onChange={()=>{}} />)
 try{
  expect(controller.getValue()).toBe('20:05')
  expect(host.querySelector('[role=spinbutton][data-field=hour]')?.getAttribute('aria-valuenow')).toBe('20')
  act(()=>{expect(controller.setValue('21:05')).toBe(true)})
  expect(controller.setValue('2026-12-25')).toBe(false)
  expect(host.querySelector('[role=spinbutton][data-field=hour]')?.getAttribute('aria-valuenow')).toBe('21')
 }finally{close()}
})

test('controller rejects an initial value outside its selected mode',()=>{
 expect(createPrismDateTimeReelController('2026-12-25','time').getValue()).toBeNull()
})

test('required empty value blocks submission through an associated form',()=>{
 const booking=document.createElement('form');booking.id='required-booking';document.body.append(booking)
 const {host,close}=mounted(<DateTimeReel mode="time" value={null} defaultValue={null} locale="en-US" label="Time" name="start-time" form="required-booking" required onChange={()=>{}} />)
 try{
  const submit=new Event('submit',{bubbles:true,cancelable:true})
  act(()=>{booking.dispatchEvent(submit)})
  expect(submit.defaultPrevented).toBe(true)
  expect(host.querySelector('[role=status]')?.textContent).toContain('required')
 }finally{close();booking.remove()}
})

test('uncontrolled form reset restores the mode-specific default value',()=>{
 const booking=document.createElement('form');booking.id='reset-booking';document.body.append(booking)
 const {host,close}=mounted(<DateTimeReel mode="date" defaultValue="2026-12-25" locale="en-US" label="Date" name="date" form="reset-booking" onChange={()=>{}} />)
 try{
  const day=host.querySelector<HTMLElement>('[role=spinbutton][data-field=day]')!
  act(()=>day.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true})))
  expect(host.querySelector<HTMLInputElement>('input[type=hidden]')?.value).toBe('2026-12-26')
  act(()=>{booking.dispatchEvent(new Event('reset',{bubbles:true}))})
  expect(host.querySelector<HTMLInputElement>('input[type=hidden]')?.value).toBe('2026-12-25')
 }finally{close();booking.remove()}
})


test('an unavailable current date stays editable so a valid date can be chosen directly',()=>{
 const change=vi.fn();const {host,close}=mounted(<DateTimeReel mode="date" value="2026-12-26" initial="2026-12-26" locale="en-US" label="Date" unavailable="2026-12-26" onChange={change}/> )
 try{
  const day=host.querySelector<HTMLElement>('[role=spinbutton][data-field=day]')!
  expect(day).toBeTruthy()
  expect(host.querySelector('[role=group]')?.getAttribute('aria-invalid')).toBe('true')
  act(()=>day.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true})))
  expect(change).toHaveBeenCalledWith('2026-12-27')
 }finally{close()}
})

test('a controller created for another mode is explicitly rejected',()=>{
 const controller=createPrismDateTimeReelController('20:05','time')
 const {host,root,close}=mounted(<DateTimeReel mode="time" controller={controller} locale="en-US" label="Time" />)
 try{
  act(()=>root.render(<DateTimeReel mode="date" controller={controller} locale="en-US" label="Date" />))
  expect(host.querySelector('[role=alert]')?.textContent).toContain('time')
  expect(host.querySelector('[role=spinbutton]')).toBeNull()
 }finally{close()}
})

test('accepts the pinned minimal controller contract without requiring subscription or mode methods',()=>{
 let value:string|null='2026-12-25'
 const controller={getValue:()=>value,setValue:(next:string|null)=>{value=next;return true}}
 const {host,close}=mounted(<DateTimeReel mode="date" controller={controller} locale="en-US" label="Date" />)
 try{
  const day=host.querySelector<HTMLElement>('[role=spinbutton][data-field=day]')!
  act(()=>day.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true})))
  expect(value).toBe('2026-12-26')
  expect(host.querySelector<HTMLInputElement>('input[type=hidden]')?.value).toBe('2026-12-26')
 }finally{close()}
})

test('the pinned SDK controller drives the visible reel after an external setValue',()=>{
 const controller=createDateInputController()
 const {host,close}=mounted(<DateTimeReel mode="date" controller={controller} defaultValue="2026-12-25" locale="en-US" label="Date" />)
 try{
  act(()=>{expect(controller.setValue('2026-12-27')).toBe(true)})
  expect(host.querySelector<HTMLInputElement>('input[type=hidden]')?.value).toBe('2026-12-27')
  expect(host.querySelector('[role=spinbutton][data-field=day]')?.getAttribute('aria-valuenow')).toBe('27')
 }finally{close()}
})

test('an SDK controller cannot be reused after the component mode changes',()=>{
 const controller=createDateInputController()
 const {host,root,close}=mounted(<DateTimeReel mode="date" controller={controller} defaultValue="2026-12-25" locale="en-US" label="Date" />)
 try{
  act(()=>root.render(<DateTimeReel mode="time" controller={controller} locale="en-US" label="Time" />))
  expect(host.querySelector('[role=alert]')?.textContent).toContain('controller')
  expect(host.querySelector('[role=spinbutton]')).toBeNull()
 }finally{close()}
})
