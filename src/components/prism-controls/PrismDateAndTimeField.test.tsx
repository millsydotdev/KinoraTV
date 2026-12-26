// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { PrismDateAndTimeField, prismCivilMinute, prismCivilMinuteError } from './PrismDateAndTimeField'

;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT = true

test('validates exact civil minutes without rollover, timezone conversion or step rounding', () => {
  expect(prismCivilMinute('2024-02-29T23:59')).toBeDefined()
  expect(prismCivilMinute('2000-02-29T00:00')).toBeDefined()
  for (const invalid of ['1900-02-29T10:00','2100-02-29T10:00','2024-02-30T00:00','2024-01-01T24:00','2024-01-01T09:60','2024-01-01T09:00Z','2024-01-01T09:00:00','2024-1-01T09:00']) expect(prismCivilMinute(invalid)).toBeUndefined()
  const min='2024-02-29T08:03',max='2024-03-01T20:00'
  expect(prismCivilMinuteError('2024-02-29T08:08',min,max,5)).toBeUndefined()
  expect(prismCivilMinuteError('2024-02-29T08:07',min,max,5)).toContain('5-minute')
  expect(prismCivilMinuteError('2024-02-29T08:02',min,max,5)).toContain('allowed range')
  expect(prismCivilMinuteError('',min,max,5,true)).toContain('Choose')
  expect(prismCivilMinuteError('',max,min,5)).toContain('unavailable')
  expect(prismCivilMinute('2024-03-01T00:00')! - prismCivilMinute('2024-02-29T23:59')!).toBe(1)
})

test('mounted compact field owns a real datetime-local input and clear returns focus without fake UTC', () => {
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const commits:string[]=[]
  function Fixture(){ const [value,setValue]=useState('2024-02-29T08:08');return <form><PrismDateAndTimeField label="Reminder" value={value} onValueChange={next=>{commits.push(next);setValue(next)}} name="remind" min="2024-02-29T08:03" max="2024-03-01T20:00" step={5}/><button type="submit">Submit</button></form> }
  try {
    act(()=>root.render(<Fixture/>))
    const input=host.querySelector<HTMLInputElement>('input')!,control=host.querySelector<HTMLButtonElement>('[aria-label="Clear Reminder"]')!
    expect(input.type).toBe('datetime-local');expect(input.name).toBe('remind');expect(input.getAttribute('step')).toBe('300');expect(input.value).toBe('2024-02-29T08:08')
    expect(host.querySelector('label')?.htmlFor).toBe(input.id);expect(host.textContent).toContain('Local date and time')
    const event=new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true});input.dispatchEvent(event);expect(event.defaultPrevented).toBe(false)
    act(()=>{control.focus();control.click()});expect(document.activeElement).toBe(input);expect(commits).toEqual(['']);expect(input.value).toBe('');expect(control.disabled).toBe(true)
  } finally {act(()=>root.unmount());host.remove()}
})

test('invalid native edit stays local and blocks form validity until a corrected minute commits', () => {
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host)
  const writes: string[] = []
  function Fixture() {
    const [value, setValue] = useState('2024-02-29T08:08')
    return <form><PrismDateAndTimeField label="Reminder" value={value}
      onValueChange={next => { writes.push(next); setValue(next) }} min="2024-02-29T08:03" max="2024-03-01T20:00" step={5}/></form>
  }
  try {
    act(() => root.render(<Fixture/>))
    const input = host.querySelector('input')!
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set!
    const edit = (value: string) => act(() => {
      setter.call(input, value)
      input.dispatchEvent(new Event('input',{bubbles:true}))
      input.dispatchEvent(new Event('change',{bubbles:true}))
    })
    edit('2024-02-29T08:07')
    expect(input.value).toBe('2024-02-29T08:07')
    expect(writes).toEqual([])
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.checkValidity()).toBe(false)
    edit('2024-02-29T08:13')
    expect(writes).toEqual(['2024-02-29T08:13'])
    expect(input.getAttribute('aria-invalid')).toBeNull()
    expect(input.checkValidity()).toBe(true)
  } finally { act(() => root.unmount()); host.remove() }
})
