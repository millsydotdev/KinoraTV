// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { PageHeader } from './PageHeader'
import { ProfileProvider } from '../state/profiles'
import { StoreProvider } from '../state/store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=true

afterEach(()=>{localStorage.clear();vi.restoreAllMocks()})

it('keeps protected header PIN focus inside the active dialog and masks keypad text without changing the child owner',async()=>{
  const adult={id:'default',name:'Fixture Adult',avatarColor:'#2266ee',avatarIcon:'user',isKids:false,createdAt:1}
  const child={...adult,id:'fixture-child',name:'Fixture Child',isKids:true}
  const raw=' '+JSON.stringify([adult,child])+' '
  localStorage.setItem('kinora.profiles.v1',raw)
  localStorage.setItem('kinora.active_profile.v1',child.id)
  localStorage.setItem('kinora.parental_pin.v1','2468') // disposable authored fixture; never entered
  const before=localStorage.getItem('kinora.parental_pin.v1')
  const host=document.body.appendChild(document.createElement('div')),root=createRoot(host)
  const click=async(el:HTMLElement)=>{await act(async()=>el.click())}
  const byText=(parent:HTMLElement,label:string)=>[...parent.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()===label)!
  const key=async(el:HTMLElement,key:string,shiftKey=false)=>{await act(async()=>{el.dispatchEvent(new KeyboardEvent('keydown',{key,shiftKey,bubbles:true,cancelable:true}))})}
  const pin=()=>document.querySelector<HTMLElement>('[role="dialog"][aria-label="Parental Lock PIN Verification"]')!
  try{
    await act(async()=>root.render(<MemoryRouter><ProfileProvider><StoreProvider><PageHeader title="Fixture page"/></StoreProvider></ProfileProvider></MemoryRouter>))
    const opener=host.querySelector<HTMLButtonElement>('.header-profile-pill')!
    expect(opener.getAttribute('aria-label')).toContain('Kids Mode')
    const open=async()=>{await click(opener);await click([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b=>b.textContent?.includes(adult.name))!)}
    await open()
    expect(pin()).toBeTruthy()
    const input=pin().querySelector<HTMLInputElement>('input[type="password"]')!
    expect(input.getAttribute('aria-label')).toBe('Enter parental PIN')
    const keypad=byText(pin(),'Keypad'),cancel=byText(pin(),'Cancel'),submit=byText(pin(),'Unlock & Switch')
    expect(submit.disabled).toBe(true)
    input.focus()
    await key(input,'Tab',true)
    expect(document.activeElement).toBe(cancel)
    await key(cancel,'Tab')
    expect(document.activeElement).toBe(input)
    await click(keypad)
    const keyboard=document.querySelector<HTMLElement>('[role="dialog"][aria-label="Enter Parental PIN"]')!
    expect(keyboard).toBeTruthy()
    await vi.waitFor(()=>expect(document.activeElement).toBe(byText(keyboard,'1')))
    await click(byText(keyboard,'1'))
    expect(keyboard.querySelector('.virtual-kb-value')?.textContent).toBe('•')
    expect(input.value).toBe('1')
    expect([...keyboard.querySelectorAll('.virtual-kb-pin-keys button')].map(el=>el.textContent?.trim())).toEqual(['1','2','3','4','5','6','7','8','9','Clear','0','Del'])
    expect(byText(keyboard,'Submit').disabled).toBe(true)
    expect(byText(keyboard,'Paste')).toBeUndefined()
    expect(byText(keyboard,'Space')).toBeUndefined()
    for(let i=0;i<3;i++)await click(byText(keyboard,'1'))
    expect(input.value).toBe('1111')
    expect(keyboard.querySelector('.virtual-kb-value')?.textContent).toBe('••••')
    expect(byText(keyboard,'Submit').disabled).toBe(false)
    await click(byText(keyboard,'1'))
    expect(input.value).toBe('1111')
    await click(keyboard.querySelector<HTMLButtonElement>('[aria-label="Backspace"]')!)
    expect(input.value).toBe('111')
    expect(byText(keyboard,'Submit').disabled).toBe(true)
    await click(byText(keyboard,'Clear'))
    expect(input.value).toBe('')
    await click(byText(keyboard,'1'))
    const first=keyboard.querySelector<HTMLButtonElement>('[aria-label="Close keyboard"]')!
    const last=byText(keyboard,'Cancel')
    first.focus();await key(first,'Tab',true)
    expect(document.activeElement).toBe(last)
    await key(last,'Tab');expect(document.activeElement).toBe(first)
    await key(first,'Escape')
    expect(document.querySelector('[aria-label="Enter Parental PIN"]')).toBeNull()
    expect(pin()).toBeTruthy()
    expect(document.activeElement).toBe(keypad)
    await key(keypad,'Escape')
    expect(pin()).toBeNull()
    expect(document.activeElement).toBe(opener)
    await open()
    expect(pin().querySelector<HTMLInputElement>('input')!.value).toBe('')
    expect(byText(pin(),'Unlock & Switch').disabled).toBe(true)
    await click(byText(pin(),'Cancel'))
    expect(pin()).toBeNull()
    expect(document.activeElement).toBe(opener)
    expect(localStorage.getItem('kinora.profiles.v1')).toBe(raw)
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe(child.id)
    expect(localStorage.getItem('kinora.parental_pin.v1')).toBe(before)
  } finally {await act(async()=>root.unmount());host.remove()}
},20_000)
