// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { DropdownSelect } from './DropdownSelect'

async function finishSelectExit(menu: HTMLElement) {
  await act(async () => {
    const end = new Event('transitionend', { bubbles: true })
    Object.defineProperty(end, 'propertyName', { value: 'opacity' })
    menu.dispatchEvent(end)
  })
}

it('retains the single native semantic owner, labelled reference face and option keyboard ownership with decorative children', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const onChange = vi.fn()
  const options = [{value:'original', label:'Original audio'}, {value:'disabled', label:'Unavailable', disabled:true}, {value:'stereo', label:'Stereo'}]
  try {
    await act(async () => root.render(<DropdownSelect value="original" options={options} onChange={onChange}
      reference={{label:'Audio format', triggerDecoration:<span data-test-decoration="trigger" />, menuDecoration:<span data-test-decoration="menu" />}} />))
    const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!
    expect(host.querySelector('label')?.htmlFor).toBe(trigger.id)
    expect(host.querySelector('label')?.id).toBe(trigger.getAttribute('aria-labelledby'))
    expect(host.querySelectorAll('[role="combobox"]')).toHaveLength(1)
    expect(host.querySelectorAll('.ds-dropdown-caret')).toHaveLength(1)
    expect(host.querySelector('[data-test-decoration="trigger"]')?.closest('[aria-hidden="true"]')).toBeTruthy()
    trigger.focus()
    const key = async (key: string) => { await act(async () => { trigger.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true})) }) }
    await key('ArrowDown')
    const menu = host.querySelector<HTMLElement>('[role="listbox"]')!
    expect(menu.id).toBe(trigger.getAttribute('aria-controls'))
    expect(menu.getAttribute('aria-labelledby')).toBe(trigger.getAttribute('aria-labelledby'))
    expect(menu.getAttribute('data-material-surface')).toBe('menu')
    expect(menu.querySelectorAll('[role="option"]')).toHaveLength(3)
    expect(menu.querySelectorAll('.ds-dropdown-check')).toHaveLength(0)
    expect(menu.querySelectorAll('[role="option"][tabindex="-1"]')).toHaveLength(3)
    expect(menu.querySelector('[data-test-decoration="menu"]')?.closest('[aria-hidden="true"]')).toBeTruthy()
    await key('ArrowDown')
    expect(document.getElementById(trigger.getAttribute('aria-activedescendant')!)?.textContent).toBe('Stereo')
    await key('Enter')
    expect(onChange).toHaveBeenCalledExactlyOnceWith('stereo')
    const selectedExit = host.querySelector<HTMLElement>('[role="listbox"]')!
    expect(selectedExit.dataset.endingStyle).toBe('')
    await finishSelectExit(selectedExit)
    expect(host.querySelector('[role="listbox"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    await key('ArrowDown')
    await key('Escape')
    await finishSelectExit(host.querySelector<HTMLElement>('[role="listbox"]')!)
    expect(host.querySelector('[role="listbox"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  } finally { await act(async () => root.unmount()); host.remove() }
})

it('gives an opened choice keyboard focus without scrolling the page and retires it on interruption', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onChange = vi.fn()
  const options = [{value:'a', label:'Standard'}, {value:'b', label:'Unavailable', disabled:true}, {value:'c', label:'Express'}]
  const render = async (disabled=false) => act(async () => {
    root.render(<DropdownSelect reference={{label:'Delivery'}} options={options} value="" disabled={disabled} onChange={onChange} />)
  })
  const key = async (key:string) => act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}))
  })
  try {
    await render()
    const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!
    trigger.focus()
    await key('Enter')
    expect(document.activeElement?.textContent).toBe('Standard')
    await key('ArrowDown')
    expect(document.activeElement?.textContent).toBe('Express')
    await key('Escape')
    expect(document.activeElement).toBe(trigger)
    await key('Enter')
    await render(true)
    expect(host.querySelector('[role="listbox"]')).toBeNull()
    await render()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(onChange).not.toHaveBeenCalled()
    trigger.focus()
    await key('Enter')
    await key('End')
    await key('Enter')
    expect(onChange).toHaveBeenCalledExactlyOnceWith('c')
    expect(document.activeElement).toBe(trigger)
  } finally { await act(async () => root.unmount()); host.remove() }
})


it('preserves the focused option by value when an open list reorders', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onChange = vi.fn()
  let options: import('./DropdownSelect').DropdownSelectOption[] = [{value:'a', label:'Standard'}, {value:'b', label:'Express'}]
  const render = async () => act(async () => {
    root.render(<DropdownSelect reference={{label:'Delivery'}} options={options} value="" onChange={onChange} />)
  })
  const key = async (key:string) => act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}))
  })
  try {
    await render()
    const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!
    trigger.focus()
    await key('Enter')
    await key('ArrowDown')
    expect(document.activeElement?.textContent).toContain('Express')
    options = [{value:'b', label:'Express'}, {value:'a', label:'Standard'}]
    await render()
    expect(document.activeElement?.textContent).toContain('Express')
    expect(document.getElementById(trigger.getAttribute('aria-activedescendant')!)?.textContent).toContain('Express')
    options = [{value:'a', label:'Standard'}]
    await render()
    expect(document.activeElement?.textContent).toContain('Standard')
    expect(document.getElementById(trigger.getAttribute('aria-activedescendant')!)?.textContent).toContain('Standard')
  } finally { await act(async () => root.unmount()); host.remove() }
})

it('returns focus to the trigger when the open list empties and reopens at a fresh enabled option', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onChange = vi.fn()
  let options: import('./DropdownSelect').DropdownSelectOption[] = [{value:'a', label:'Standard'}, {value:'b', label:'Express'}]
  const render = async () => act(async () => {
    root.render(<DropdownSelect reference={{label:'Delivery'}} options={options} value="" onChange={onChange} />)
  })
  const key = async (key:string) => act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}))
  })
  try {
    await render()
    const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!
    trigger.focus()
    await key('Enter')
    await key('ArrowDown')
    expect(document.activeElement?.textContent).toContain('Express')
    options = []
    await render()
    expect(host.querySelector('[role="listbox"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    options = [{value:'c', label:'Subtitles'}, {value:'d', label:'Unavailable', disabled:true}]
    await render()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    await key('ArrowDown')
    expect(document.activeElement?.textContent).toContain('Subtitles')
    expect(trigger.getAttribute('aria-activedescendant')).toContain('-opt-0')
  } finally { await act(async () => root.unmount()); host.remove() }
})


it('does not steal focus outside the Select while the focused list reorders', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const outside = document.createElement('button')
  outside.textContent = 'Other control'
  document.body.append(outside)
  const root = createRoot(host)
  let options: import('./DropdownSelect').DropdownSelectOption[] = [{value:'a', label:'Standard'}, {value:'b', label:'Express'}]
  const render = async () => act(async () => {
    root.render(<DropdownSelect reference={{label:'Delivery'}} options={options} value="" onChange={() => {}} />)
  })
  const key = async (key:string) => act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}))
  })
  try {
    await render()
    const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!
    trigger.focus()
    await key('Enter')
    expect(document.activeElement?.textContent).toContain('Standard')
    outside.focus()
    options = [{value:'b', label:'Express'}, {value:'a', label:'Standard'}]
    await render()
    expect(document.activeElement).toBe(outside)
    expect(document.getElementById(trigger.getAttribute('aria-activedescendant')!)?.textContent).toContain('Standard')
  } finally {
    await act(async () => root.unmount())
    host.remove()
    outside.remove()
  }
})

it('does not reclaim focus after an explicit null-target blur when options become empty', async () => {
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  let options=[{value:'a',label:'Standard'},{value:'b',label:'Express'}]
  const render=async()=>act(async()=>root.render(<DropdownSelect reference={{label:'Delivery'}} options={options} value="" onChange={()=>{}}/>))
  try {
    await render();const trigger=host.querySelector<HTMLButtonElement>('[role="combobox"]')!;trigger.focus()
    await act(async()=>trigger.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})))
    const row=document.activeElement as HTMLElement;expect(row.getAttribute('role')).toBe('option')
    await act(async()=>row.blur());expect(document.activeElement).toBe(document.body)
    options=[];await render();expect(host.querySelector('[role="listbox"]')).toBeNull()
    expect(document.activeElement).toBe(document.body)
  } finally {await act(async()=>root.unmount());host.remove()}
})

it('retires ordinary-close focus ownership and handles an all-disabled replacement',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
 let options: import('./DropdownSelect').DropdownSelectOption[]=[{value:'a',label:'Standard'},{value:'b',label:'Express'}]
 const render=async()=>act(async()=>root.render(<DropdownSelect reference={{label:'Delivery'}} options={options} value="" onChange={()=>{throw Error('Unexpected disabled commit')}}/>))
 try{
  await render();const trigger=host.querySelector<HTMLButtonElement>('[role="combobox"]')!;trigger.focus()
  await act(async()=>trigger.click());expect(document.activeElement?.getAttribute('role')).toBe('option')
  trigger.focus();await act(async()=>trigger.click())
  const closing=host.querySelector<HTMLElement>('[role="listbox"]')!
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(closing.dataset.endingStyle).toBe('')
  await act(async()=>{const end=new Event('transitionend',{bubbles:true});Object.defineProperty(end,'propertyName',{value:'opacity'});closing.dispatchEvent(end)})
  expect(host.querySelector('[role="listbox"]')).toBeNull()
  trigger.blur();options=[];await render();expect(document.activeElement).toBe(document.body)
  options=[{value:'c',label:'Current'}];await render();trigger.focus();await act(async()=>trigger.click())
  expect(document.activeElement?.textContent).toContain('Current')
  options=[{value:'c',label:'Current',disabled:true}];await render()
  const menu=host.querySelector<HTMLElement>('[role="listbox"]')!;expect(document.activeElement).toBe(menu)
  expect(trigger.getAttribute('aria-activedescendant')).toBeNull()
  await act(async()=>menu.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})))
  expect(host.querySelector('[role="listbox"]')).toBe(menu)
 }finally{await act(async()=>root.unmount());host.remove()}
})

it('keeps the closing Select surface mounted but inert until its exit transition ends', async () => {
  const host=document.createElement('div');document.body.append(host)
  const outside=document.createElement('button');outside.textContent='Outside';document.body.append(outside)
  const root=createRoot(host)
  try {
    await act(async()=>root.render(<DropdownSelect reference={{label:'Delivery'}} options={[{value:'a',label:'Standard'}]} value="" onChange={()=>{}}/>))
    const trigger=host.querySelector<HTMLButtonElement>('[role="combobox"]')!
    trigger.focus();await act(async()=>trigger.click())
    const menu=host.querySelector<HTMLElement>('[role="listbox"]')!
    expect(menu.dataset.endingStyle).toBeUndefined()
    await act(async()=>menu.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
    expect(menu.isConnected).toBe(true)
    expect(menu.getAttribute('aria-hidden')).toBe('true')
    expect(menu.hasAttribute('inert')).toBe(true)
    expect(menu.dataset.endingStyle).toBe('')
    await act(async()=>trigger.click())
    expect(menu.dataset.endingStyle).toBeUndefined()
    await act(async()=>{const end=new Event('transitionend',{bubbles:true});Object.defineProperty(end,'propertyName',{value:'opacity'});menu.dispatchEvent(end)})
    expect(menu.isConnected).toBe(true)

    await act(async()=>menu.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))
    expect(menu.dataset.endingStyle).toBe('')
    await finishSelectExit(menu)
    expect(menu.isConnected).toBe(false)

    await act(async()=>trigger.click())
    const reopened=host.querySelector<HTMLElement>('[role="listbox"]')!
    outside.focus()
    await act(async()=>outside.dispatchEvent(new MouseEvent('mousedown',{bubbles:true})))
    expect(document.activeElement).toBe(outside)
    expect(reopened.getAttribute('aria-hidden')).toBe('true')
    expect(reopened.dataset.endingStyle).toBe('')
    await act(async()=>{const end=new Event('transitionend',{bubbles:true});Object.defineProperty(end,'propertyName',{value:'opacity'});reopened.dispatchEvent(end)})
    expect(reopened.isConnected).toBe(false)
  } finally {await act(async()=>root.unmount());host.remove();outside.remove()}
})

it('exposes the enabled active option on the pointer-focused listbox and clears it for all-disabled options',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
 let options: import('./DropdownSelect').DropdownSelectOption[]=[{value:'a',label:'Standard'},{value:'b',label:'Express'}]
 const render=async()=>act(async()=>root.render(<DropdownSelect reference={{label:'Delivery'}} options={options} value="" onChange={()=>{throw Error('Unexpected commit')}}/>))
 try{
  await render();const trigger=host.querySelector<HTMLButtonElement>('[role="combobox"]')!;trigger.focus()
  await act(async()=>trigger.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1})))
  const menu=host.querySelector<HTMLElement>('[role="listbox"]')!;expect(document.activeElement).toBe(menu)
  expect(document.getElementById(menu.getAttribute('aria-activedescendant')!)?.textContent).toBe('Standard')
  await act(async()=>menu.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true})))
  expect(document.getElementById(menu.getAttribute('aria-activedescendant')!)?.textContent).toBe('Express')
  options=options.map(option=>({...option,disabled:true}));await render()
  expect(menu.getAttribute('aria-activedescendant')).toBeNull()
  expect(trigger.getAttribute('aria-activedescendant')).toBeNull()
  await act(async()=>menu.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})))
  expect(host.querySelector('[role="listbox"]')).toBe(menu)
 }finally{await act(async()=>root.unmount());host.remove()}
})

async function withTouchMenu(run: (menu: HTMLElement, trigger: HTMLButtonElement, onChange: (value: string) => void) => Promise<void>) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onChange = vi.fn()
  const options = [{value:'a',label:'Standard'}, {value:'b',label:'Express'}]
  try {
    await act(async () => root.render(<DropdownSelect reference={{label:'Delivery'}} options={options} value="" onChange={onChange}/>))
    const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!
    trigger.focus()
    await act(async () => { trigger.dispatchEvent(new PointerEvent('click', {bubbles:true, detail:1, pointerType:'touch'})) })
    const menu = host.querySelector<HTMLElement>('[role="listbox"]')!
    expect(menu.dataset.touchOpen).toBe('true')
    expect(document.activeElement).toBe(menu)
    await run(menu,trigger,onChange)
  } finally { await act(async () => root.unmount()); host.remove() }
}

it('keeps the touch descendant through compatibility mouse events and transfers same-index Home to the keyboard', async () => {
  await withTouchMenu(async (menu,trigger,onChange) => {
    const rows = menu.querySelectorAll<HTMLElement>('[role="option"]')
    expect(menu.getAttribute('aria-activedescendant')).toBe(rows[0]!.id)
    await act(async () => {
      rows[1]!.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, pointerType:'touch'}))
      rows[1]!.dispatchEvent(new MouseEvent('mouseover', {bubbles:true}))
      menu.dispatchEvent(new KeyboardEvent('keydown',{key:'Shift',bubbles:true}))
    })
    expect(menu.dataset.touchOpen).toBe('true')
    expect(menu.getAttribute('aria-activedescendant')).toBe(rows[0]!.id)
    await act(async () => { menu.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true,cancelable:true})) })
    expect(menu.hasAttribute('data-touch-open')).toBe(false)
    expect(document.activeElement).toBe(rows[0])
    expect(onChange).not.toHaveBeenCalled()
    await act(async () => { rows[0]!.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})) })
    expect(document.activeElement).toBe(trigger)
    await act(async () => { trigger.click() })
    expect(document.getElementById(menu.id)?.hasAttribute('data-touch-open')).toBe(false)
    expect(document.activeElement?.textContent).toBe('Standard')
  })
})

it('distinguishes actual mouse movement after touch from a cancelled touch before a mouse click', async () => {
  await withTouchMenu(async (menu,trigger,onChange) => {
    const express = menu.querySelectorAll<HTMLElement>('[role="option"]')[1]!
    await act(async () => { express.dispatchEvent(new PointerEvent('pointermove',{pointerType:'mouse',buttons:0,bubbles:true})) })
    expect(menu.hasAttribute('data-touch-open')).toBe(false)
    expect(menu.getAttribute('aria-activedescendant')).toBe(express.id)
    await act(async () => { express.click() })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('b')
    await act(async () => {
      trigger.dispatchEvent(new PointerEvent('pointerdown',{pointerType:'touch',bubbles:true}))
      trigger.dispatchEvent(new PointerEvent('pointercancel',{pointerType:'touch',bubbles:true}))
      trigger.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}))
    })
    expect(document.getElementById(menu.id)?.hasAttribute('data-touch-open')).toBe(false)
  })
})

it('uses touch metadata on a compatibility click and retires the presentation when the options disappear', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const options = [{value:'a',label:'Standard'}, {value:'b',label:'Express'}]
  const render = async (values: typeof options) => act(async () => root.render(
    <DropdownSelect reference={{label:'Delivery'}} options={values} value="" onChange={() => { throw Error('Unexpected commit') }}/>))
  try {
    await render(options)
    const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!
    trigger.focus()
    const click = new MouseEvent('click', {bubbles:true, detail:1})
    Object.defineProperty(click,'sourceCapabilities',{value:{firesTouchEvents:true}})
    await act(async () => { trigger.dispatchEvent(click) })
    const menu = host.querySelector<HTMLElement>('[role="listbox"]')!
    expect(menu.dataset.touchOpen).toBe('true')
    await render([...options].reverse())
    expect(menu.dataset.touchOpen).toBe('true')
    expect(document.getElementById(menu.getAttribute('aria-activedescendant')!)?.textContent).toBe('Standard')
    await render([])
    expect(menu.isConnected).toBe(false)
    await render(options)
    await act(async () => { trigger.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})) })
    expect(document.getElementById(menu.id)?.hasAttribute('data-touch-open')).toBe(false)
    expect(document.activeElement?.textContent).toBe('Standard')
  } finally { await act(async () => root.unmount()); host.remove() }
})
