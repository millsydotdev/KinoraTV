// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect,test } from 'vitest'
import { PrismMediaAccordion } from './PrismMediaAccordion'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

test('real expanding accordion skips disabled cards and returns exact focus on close',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<PrismMediaAccordion label="Media" items={[
      {id:'a',title:'Picture',content:<p>Picture detail</p>},{id:'b',title:'Unavailable',disabled:true,content:null},{id:'c',title:'Audio',content:<p>Audio detail</p>},
    ]}/>))
    const picture=Array.from(host.querySelectorAll<HTMLButtonElement>('.kp-media-accordion-header')).find(el=>el.textContent==='Picture')!
    const audio=Array.from(host.querySelectorAll<HTMLButtonElement>('.kp-media-accordion-header')).find(el=>el.textContent==='Audio')!
    picture.focus();act(()=>picture.click());expect(picture.getAttribute('aria-expanded')).toBe('true')
    const next=host.querySelector<HTMLButtonElement>('[aria-label="Next card"]')!;next.focus();act(()=>next.click())
    expect(audio.getAttribute('aria-expanded')).toBe('true');expect(picture.getAttribute('aria-expanded')).toBe('false');expect(document.activeElement).toBe(audio)
    expect(host.querySelector<HTMLButtonElement>('[aria-label="Next card"]')?.disabled).toBe(true)
    const close=host.querySelector<HTMLButtonElement>('[aria-label="Close card"]')!;close.focus();act(()=>close.click())
    expect(audio.getAttribute('aria-expanded')).toBe('false');expect(document.activeElement).toBe(audio);expect(host.querySelector('[aria-label="Close card"]')).toBeNull()
    act(()=>audio.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true})));expect(document.activeElement).toBe(picture)
  }finally{act(()=>root.unmount());host.remove()}
})
