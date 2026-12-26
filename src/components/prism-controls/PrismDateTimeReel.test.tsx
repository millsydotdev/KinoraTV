// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect,test,vi} from 'vitest'
import {daysInMonth,DateTimeReel,parseDateTimeValue} from './PrismDateTimeReel'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

function exactEnglishField(host:HTMLElement,field:'year'|'minute') {
  const matches=host.querySelectorAll<HTMLElement>('[role=spinbutton][data-field="'+field+'"]')
  expect(matches).toHaveLength(1)
  const element=matches[0]
  if(!element)throw new Error('Missing actual date wheel '+field)
  const names=typeof Intl.DisplayNames==='function'?new Intl.DisplayNames('en-US',{type:'dateTimeField'}):null
  const label=names?.of(field)??(field==='year'?'Year':'Minute')
  expect(element.getAttribute('aria-label')).toBe(label)
  return element
}


test('validates Gregorian civil date/time values without timezone conversion',()=>{
  expect(daysInMonth(2024,2)).toBe(29)
  expect(daysInMonth(2100,2)).toBe(28)
  expect(parseDateTimeValue('2024-02-29T09:05')).toEqual({year:2024,month:2,day:29,hour:9,minute:5})
  expect(parseDateTimeValue('2023-02-29T09:05')).toBeNull()
  expect(parseDateTimeValue('2024-02-29T09:03')).toEqual({year:2024,month:2,day:29,hour:9,minute:3})
  expect(parseDateTimeValue('2024-02-29T09:60')).toBeNull()
  expect(parseDateTimeValue('1900-01-01T00:00')).toEqual({year:1900,month:1,day:1,hour:0,minute:0})
  expect(parseDateTimeValue('2101-01-01T00:00')).toBeNull()
})

test('keyboard edits preserve calendar validity and disabled reels do not commit',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host);const change=vi.fn()
  const render=(disabled=false)=>act(()=>root.render(<DateTimeReel value="2024-02-29T09:00" initial="2024-02-29T09:00"
    locale="en-US" label="Schedule" disabled={disabled} onChange={change}/>))
  try {
    render()
    const year=exactEnglishField(host,'year')
    act(()=>year.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true})))
    expect(change).toHaveBeenCalledExactlyOnceWith('2025-02-28T09:00')
    render(true)
    const disabledYear=exactEnglishField(host,'year')
    act(()=>disabledYear.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true})))
    expect(change).toHaveBeenCalledTimes(1)
    expect(disabledYear.getAttribute('aria-disabled')).toBe('true')
  } finally {act(()=>root.unmount());host.remove()}
})

test('minute step is configurable and keyboard selection commits one valid step',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host);const change=vi.fn()
  try {
    act(()=>root.render(<DateTimeReel value="2026-12-25T09:05" initial="2026-12-25T09:05"
      locale="en-US" label="Schedule" minuteStep={5} onChange={change}/>))
    const minute=exactEnglishField(host,'minute')
    act(()=>minute.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true})))
    expect(change).toHaveBeenCalledExactlyOnceWith('2026-12-25T09:10')
  } finally {act(()=>root.unmount());host.remove()}
})

test('RTL locale exposes RTL layout and visual-direction keyboard navigation',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host)
  try {
    act(()=>root.render(<DateTimeReel value="2026-12-25T09:05" initial="2026-12-25T09:05"
      locale="ar-EG" label="موعد" onChange={()=>{}}/>))
    const section=host.querySelector<HTMLElement>('.kr-reel')!
    const wheels=Array.from(host.querySelectorAll<HTMLElement>('[role=spinbutton]'))
    expect(section.dir).toBe('rtl')
    expect(wheels.length).toBeGreaterThan(3)
    const [first,second]=wheels
    if(!first||!second)throw new Error('Expected first and second real RTL date wheels')
    act(()=>second.focus())
    act(()=>second.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true})))
    expect(document.activeElement).toBe(first)
  } finally {act(()=>root.unmount());host.remove()}
})

test('roomy Reel remains separate from the compact field and rejects out-of-range edits',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host);const change=vi.fn()
  try{
    act(()=>root.render(<DateTimeReel value="2026-12-25T09:05" initial="2026-12-25T09:05" locale="en-US" label="Schedule" min="2026-12-25T09:00" max="2026-12-25T09:05" minuteStep={5} onChange={change}/>))
    expect(host.querySelector('input[type=datetime-local]')).toBeNull()
    const minute=host.querySelector<HTMLElement>('[role=spinbutton][data-field=minute]')!
    act(()=>minute.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true})))
    expect(change).not.toHaveBeenCalled();expect(host.querySelector('[role=status]')?.textContent).toContain('Outside')
    act(()=>minute.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})))
    expect(change).toHaveBeenCalledExactlyOnceWith('2026-12-25T09:00')
  }finally{act(()=>root.unmount());host.remove()}
})

test('matches native compact step base when min is not on zero minute',()=>{
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host);const change=vi.fn()
  try{
    act(()=>root.render(<DateTimeReel value="2026-12-25T09:15" initial="2026-12-25T09:15" locale="en-US" label="Schedule" min="2026-12-25T09:05" max="2026-12-25T09:35" minuteStep={10} onChange={change}/>))
    const minute=host.querySelector<HTMLElement>('[role=spinbutton][data-field=minute]')!
    expect(minute.getAttribute('aria-valuenow')).toBe('15')
    act(()=>minute.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true})))
    expect(change).toHaveBeenCalledExactlyOnceWith('2026-12-25T09:25')
  }finally{act(()=>root.unmount());host.remove()}
})
