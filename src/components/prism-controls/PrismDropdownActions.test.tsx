// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect,test,vi } from 'vitest'
import { PrismDropdownActions } from './PrismDropdownActions'
import { placeAnchoredActionMenu } from '../design-system/ContextMenu'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

test('centered action menu derives position from actual anchor and clamps to viewport',()=>{
  const vp={left:0,top:0,width:320,height:400}
  expect(placeAnchoredActionMenu({left:110,top:140,width:100,height:44},240,200,'center',vp)).toEqual({x:40,y:62})
  expect(placeAnchoredActionMenu({left:0,top:355,width:44,height:44},240,200,'edge',vp)).toEqual({x:8,y:149})
})
test('actual flat dropdown menu action is distinct from select and returns exact trigger',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host),rename=vi.fn(),disabled=vi.fn()
  try{
    act(()=>root.render(<PrismDropdownActions label="Options" actions={[{id:'rename',label:'Rename',run:rename},{id:'disabled',label:'Unavailable',disabled:true,run:disabled}]}/>))
    const trigger=host.querySelector<HTMLButtonElement>('button')!;trigger.focus();act(()=>trigger.click())
    const menu=document.querySelector<HTMLElement>('[role=menu][aria-label=Options]')!
    expect(menu).not.toBeNull();expect(menu.getAttribute('data-material-surface')).toBe('menu');expect(document.querySelector('[role=listbox]')).toBeNull()
    const unavailable=Array.from(menu.querySelectorAll<HTMLButtonElement>('button')).find(el=>el.textContent==='Unavailable')!
    expect(unavailable.disabled).toBe(true);act(()=>unavailable.click());expect(disabled).not.toHaveBeenCalled()
    const first=menu.querySelector<HTMLButtonElement>('[role=menuitem]:not([disabled])')!;act(()=>first.click())
    expect(rename).toHaveBeenCalledTimes(1);expect(document.querySelector('[role=menu][aria-label=Options]')).toBeNull();expect(document.activeElement).toBe(trigger)
  }finally{act(()=>root.unmount());host.remove()}
})
