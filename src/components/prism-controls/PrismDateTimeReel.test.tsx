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

test('uncontrolled form reset keeps the implicit default from this mode lifecycle',()=>{
  vi.useFakeTimers()
  const first = new Date(2026, 11, 25, 9, 1, 0, 0)
  vi.setSystemTime(first)
  const datePart = (date:Date) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`
  const form = document.body.appendChild(document.createElement('form'))
  const root = createRoot(form)
  const changed = vi.fn()
  const render = (locale='en-US') => act(() => root.render(<DateTimeReel mode="datetime" value={undefined} onChange={changed}
    locale={locale} label="Schedule" name="schedule-time" minuteStep={5}/>))
  try {
    render()
    const original = `${datePart(first)}T09:00`
    const field = () => form.querySelector<HTMLInputElement>('input[name="schedule-time"]')!
    expect(field().value).toBe(original)
    const minute = form.querySelector<HTMLElement>('[role=spinbutton][data-field=minute]')!
    act(() => minute.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true})))
    expect(field().value).toBe(`${datePart(first)}T09:05`)

    vi.setSystemTime(new Date(first.getFullYear(), first.getMonth(), first.getDate(), 9, 12, 0, 0))
    render('de-DE')
    act(() => form.dispatchEvent(new Event('reset',{bubbles:true,cancelable:true})))
    expect(changed).toHaveBeenLastCalledWith(original)
    expect(field().value).toBe(original)
  } finally {
    act(() => root.unmount())
    form.remove()
    vi.useRealTimers()
  }
})

test('an uncontrolled mode transition captures one new implicit default for the new mode',()=>{
  vi.useFakeTimers()
  const first = new Date(2026, 11, 25, 9, 1, 0, 0)
  vi.setSystemTime(first)
  const form = document.body.appendChild(document.createElement('form'))
  const root = createRoot(form)
  const render = (mode:'datetime'|'time') => act(() => root.render(<DateTimeReel mode={mode} value={undefined} onChange={()=>{}}
    locale="en-US" label="Schedule" name="schedule-time" minuteStep={5}/>))
  try {
    render('datetime')
    vi.setSystemTime(new Date(first.getFullYear(), first.getMonth(), first.getDate(), 11, 7, 0, 0))
    render('time')
    expect(form.querySelector<HTMLInputElement>('input[name="schedule-time"]')?.value).toBe('11:05')
    vi.setSystemTime(new Date(first.getFullYear(), first.getMonth(), first.getDate(), 12, 22, 0, 0))
    render('time')
    expect(form.querySelector<HTMLInputElement>('input[name="schedule-time"]')?.value).toBe('11:05')
  } finally {
    act(() => root.unmount())
    form.remove()
    vi.useRealTimers()
  }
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

function wheelFixture(){
 const host=document.body.appendChild(document.createElement('div'))
 const root=createRoot(host),changed=vi.fn(),capture=new Set<number>()
 const render=(value:string,extra:Partial<Parameters<typeof DateTimeReel>[0]>={})=>act(()=>root.render(<DateTimeReel initial="2026-12-10T09:05" label="Choose" locale="en-US" value={value} onChange={changed} {...extra}/>))
 render('2026-12-10T09:05')
 const surface=exactEnglishField(host,'minute')
 surface.setPointerCapture=id=>{capture.add(id)}
 surface.releasePointerCapture=id=>{capture.delete(id)}
 surface.hasPointerCapture=id=>capture.has(id)
 const slot=surface.querySelector<HTMLElement>('[data-step="0"]')!
 slot.getBoundingClientRect=()=>new DOMRect(0,88,44,44)
 const send=(name:string,y:number,id=7,at=10)=>{
   const e=new PointerEvent(name,{pointerId:id,isPrimary:true,clientY:y,bubbles:true,button:0})
   Object.defineProperty(e,'timeStamp',{value:at})
   act(()=>{surface.dispatchEvent(e)})
 }
 let mounted=true
 const unmount=()=>{if(mounted)act(()=>root.unmount());mounted=false;host.remove()}
 return {surface,slot,send,capture,changed,render,unmount}
}
for(const [reason,value,extra] of [
 ['controlled time','2026-12-10T09:30',{}],
 ['same minute different date','2026-12-11T09:05',{}],
 ['changed bounds','2026-12-10T09:05',{min:'2026-12-10T09:01'}],
 ['changed step','2026-12-10T09:05',{minuteStep:5}],
 ['disabled','2026-12-10T09:05',{disabled:true}],
] as const)test('retires captured minute on '+reason,({onTestFinished})=>{
 const {render,send,capture,changed,unmount}=wheelFixture();onTestFinished(unmount)
 send('pointerdown',110);send('pointermove',66)
 expect(capture.has(7)).toBe(true)
 render(value,extra);send('pointerup',66)
 expect(changed).not.toHaveBeenCalled()
 expect(capture.size).toBe(0)
})
test('controlled no-op centers and rounds fractional drags',({onTestFinished})=>{
 const {slot,send,changed,unmount}=wheelFixture();onTestFinished(unmount)
 send('pointerdown',110);send('pointermove',61);send('pointerup',61)
 expect(changed).toHaveBeenCalledWith('2026-12-10T09:06')
 expect(slot.textContent).toBe('05')
})
test('accepted long drag shows nearest row exactly once',({onTestFinished})=>{
 const {render,slot,send,changed,unmount}=wheelFixture();onTestFinished(unmount)
 send('pointerdown',110);send('pointermove',-198)
 expect(slot.textContent).toBe('12')
 expect(slot.style.getPropertyValue('--wheel-y')).toBe('0.00px')
 send('pointerup',-198)
 expect(changed).toHaveBeenCalledWith('2026-12-10T09:12')
 render('2026-12-10T09:12')
 expect(slot.textContent).toBe('12')
})
test('cancel is pointer specific and blur releases capture',({onTestFinished})=>{
 const {surface,send,capture,changed,unmount}=wheelFixture();onTestFinished(unmount)
 send('pointerdown',110);send('pointermove',66);send('pointercancel',66,2)
 expect(surface.dataset.dragging).toBe('true')
 act(()=>surface.blur())
 expect(capture.size).toBe(0)
 send('pointerup',66);expect(changed).not.toHaveBeenCalled()
})
for(const mode of ['unmount','replace','escape'] as const)test('withdraws queued glide on '+mode+' even if callback arrives late',({onTestFinished})=>{
 const {unmount,render,surface,send,changed}=wheelFixture();onTestFinished(()=>{unmount();vi.restoreAllMocks()})
 const pending:FrameRequestCallback[]=[]
 vi.spyOn(globalThis,'requestAnimationFrame').mockImplementation(fn=>pending.push(fn))
 const cancel=vi.spyOn(globalThis,'cancelAnimationFrame')
 send('pointerdown',110);send('pointermove',66,7,100);send('pointerup',66)
 expect(pending.length).toBe(1)
 if(mode==='unmount')unmount()
 else if(mode==='replace')render('2026-12-11T09:05')
 else act(()=>{surface.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))})
 act(()=>{for(let i=0;i<60&&pending.length;i++)pending.shift()!(performance.now()+i*50)})
 expect(changed).not.toHaveBeenCalled()
 expect(cancel).toHaveBeenCalledWith(1)
})
test('wheel and keyboard replace an active pointer without late commit',({onTestFinished})=>{
 const {surface,send,changed,unmount}=wheelFixture();onTestFinished(unmount)
 for(const e of [new WheelEvent('wheel',{deltaY:60,cancelable:true}),new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true})]){
   send('pointerdown',110);send('pointermove',22)
   act(()=>{surface.dispatchEvent(e)});send('pointerup',22)
 }
 expect(changed.mock.calls).toEqual([['2026-12-10T09:06'],['2026-12-10T09:06']])
})
test('a replacement record with identical fields cannot inherit a drag',({onTestFinished})=>{
 const {render,send,capture,changed,unmount,surface}=wheelFixture();onTestFinished(unmount)
 const record='2026-12-10T09:05'
 render(record,{occurrence:'A',variant:'inline'})
 expect(surface.closest('[role=group]')?.querySelector('.kr-foot')).toBeNull()
 send('pointerdown',110);send('pointermove',66)
 render(record,{occurrence:'B',variant:'inline'})
 send('pointerup',66)
 expect(changed).not.toHaveBeenCalled()
 expect(capture.size).toBe(0)
})
test('blocked drag reports the boundary and returns to the current minute',({onTestFinished})=>{
 const {render,send,changed,unmount,surface,slot}=wheelFixture();onTestFinished(unmount)
 const value='2026-12-10T09:05'
 render(value,{max:value})
 send('pointerdown',110);send('pointermove',66);send('pointerup',66)
 expect(surface.closest('[role=group]')?.querySelector('[role=status]')?.textContent).toContain('Outside')
 expect(slot.textContent).toBe('05')
 expect(changed).not.toHaveBeenCalled()
})

for(const [reason,options] of [
 ['locale',{locale:'de-DE'}],
 ['maximum',{max:'2026-12-10T09:15'}],
 ['field name',{name:'alternate-record'}],
] as const)test('reused wheel releases its existing pointer on '+reason,({onTestFinished})=>{
 const {render,send,changed,unmount,capture}=wheelFixture()
 onTestFinished(unmount)
 send('pointerdown',110);send('pointermove',66)
 expect(capture.has(7)).toBe(true)
 render('2026-12-10T09:05',options)
 expect(capture.size).toBe(0)
 send('pointerup',66)
 expect(changed).not.toHaveBeenCalled()
})
for(const accepted of [true,false])test('glide lands once and centers after parent '+(accepted?'accepts':'ignores'),({onTestFinished})=>{
 const {render,send,changed,unmount,slot,surface}=wheelFixture()
 onTestFinished(()=>{unmount();vi.restoreAllMocks()})
 const pending:FrameRequestCallback[]=[]
 let serial=0
 vi.spyOn(globalThis,'requestAnimationFrame').mockImplementation(fn=>{pending.push(fn);return ++serial})
 send('pointerdown',110,7,10);send('pointermove',66,7,343);send('pointerup',66,7,344)
 expect(pending).toHaveLength(1)
 expect(changed).not.toHaveBeenCalled()
 const start=performance.now()
 act(()=>{for(let i=1;i<60&&pending.length;i++)pending.shift()!(start+50*i)})
 expect(changed).toHaveBeenCalledExactlyOnceWith('2026-12-10T09:07')
 if(accepted)render('2026-12-10T09:07')
 expect(pending).toHaveLength(0)
 expect(slot.textContent).toBe(accepted?'07':'05')
 expect(slot.style.getPropertyValue('--wheel-y')).toBe('0.00px')
 expect(surface.getAttribute('aria-valuenow')).toBe(accepted?'7':'5')
})
