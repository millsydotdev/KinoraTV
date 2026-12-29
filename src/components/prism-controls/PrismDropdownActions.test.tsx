// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect,test,vi } from 'vitest'
import { PrismDropdownActions, placePrismDropdown } from './PrismDropdownActions'
import { readDropdownSceneRole } from './PrismDropdownOptics'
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


test('reference default stretch has 12px actual separation; flips and caps a tall panel without covering trigger',()=>{
  const vp={left:0,top:0,width:320,height:400}
  const anchor={left:97,top:90,width:126,height:40}
  expect(placePrismDropdown(anchor,{width:176,height:132},'stretch',vp)).toEqual({x:72,y:142,heightLimit:250})
  expect(placePrismDropdown({...anchor,top:320},{width:176,height:132},'stretch',vp)).toEqual({x:72,y:176,heightLimit:300})
  const constrained=placePrismDropdown({...anchor,top:180},{width:176,height:300},'stretch',vp)!
  expect(constrained.y).toBe(232)
  expect(constrained.y+constrained.heightLimit).toBe(392)
  expect(constrained.heightLimit).toBe(160)
  expect(placePrismDropdown(anchor,{width:176,height:132},'center',vp)).toMatchObject({x:72,y:44})
  expect(placePrismDropdown(anchor,{width:176,height:132},'edge',vp)).toMatchObject({x:72,y:90})
  expect(placePrismDropdown({...anchor,top:320},{width:176,height:132},'edge',vp)).toMatchObject({x:72,y:228})
  expect(placePrismDropdown(anchor,{width:176,height:132},'stretch',{left:10,top:30,width:200,height:150})).toMatchObject({x:26,y:38})
  expect(placePrismDropdown({...anchor,width:0},{width:176,height:132},'stretch',vp)).toBeNull()
})

test('mounted default and morph use the actual native trigger and exact panel, preserve arrow/Escape and disabled action focus',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const original=HTMLElement.prototype.getBoundingClientRect
  const rect=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
    if(this.classList.contains('kp-dropdown-trigger'))return new DOMRect(97,90,126,40)
    if(this.classList.contains('kp-dropdown-action-panel'))return new DOMRect(72,142,176,132)
    return original.call(this)
  })
  const actions=[{id:'rename',label:'Rename',run:vi.fn()},{id:'disabled',label:'Unavailable',disabled:true},{id:'share',label:'Share',run:vi.fn()}]
  const render=(over?:'center'|'edge')=>act(()=>root.render(<PrismDropdownActions label="Title options" over={over} actions={actions} triggerOwner="toolbar" triggerTabIndex={0}/>))
  try{
    render()
    const trigger=host.querySelector<HTMLButtonElement>('.kp-dropdown-trigger')!
    expect(trigger.type).toBe('button');expect(trigger.dataset.groupedDockOwner).toBe('toolbar')
    expect(trigger.querySelector('svg')).toBeNull()
    trigger.focus()
    act(()=>trigger.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true})))
    let menu=document.querySelector<HTMLElement>('[role=menu][aria-label="Title options"]')!
    expect(menu.classList.contains('kp-dropdown-stretch')).toBe(true)
    expect(menu.style.getPropertyValue('--kp-dropdown-y')).toBe('142px')
    expect(host.querySelector('.kp-dropdown-actions')?.hasAttribute('data-dropdown-morph-hidden')).toBe(false)
    const first=menu.querySelector<HTMLButtonElement>('[data-menu-item-id="rename"]')!,last=menu.querySelector<HTMLButtonElement>('[data-menu-item-id="share"]')!
    expect(document.activeElement).toBe(first)
    act(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true})))
    expect(document.activeElement).toBe(last)
    act(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})))
    expect(document.activeElement).toBe(trigger)
    expect(document.querySelector('[role=menu][aria-label="Title options"]')).toBeNull()
    render('center');act(()=>trigger.click())
    menu=document.querySelector<HTMLElement>('[role=menu][aria-label="Title options"]')!
    expect(menu.classList.contains('kp-dropdown-center')).toBe(true)
    expect(menu.style.getPropertyValue('--kp-dropdown-y')).toBe('44px')
    expect(host.querySelector('.kp-dropdown-actions')?.getAttribute('data-dropdown-morph-hidden')).toBe('true')
    expect(trigger.isConnected).toBe(true);expect(trigger.getAttribute('aria-expanded')).toBe('true')
    act(()=>menu.querySelector<HTMLButtonElement>('[data-menu-item-id="share"]')!.click())
    expect(actions[2]!.run).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(trigger)
    expect(host.querySelector('.kp-dropdown-actions')?.hasAttribute('data-dropdown-morph-hidden')).toBe(false)
  }finally{act(()=>root.unmount());host.remove();rect.mockRestore()}
})

test('all-disabled morph request retains the visible native stretch trigger',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
    act(()=>root.render(<PrismDropdownActions label="Unavailable options" over="center" actions={[{id:'none',label:'None',disabled:true}]}/>))
    const trigger=host.querySelector<HTMLButtonElement>('.kp-dropdown-trigger')!;trigger.focus();act(()=>trigger.click())
    const menu=document.querySelector<HTMLElement>('[role=menu][aria-label="Unavailable options"]')!
    expect(menu.classList.contains('kp-dropdown-stretch')).toBe(true)
    expect(host.querySelector('.kp-dropdown-actions')?.hasAttribute('data-dropdown-morph-hidden')).toBe(false)
    expect(menu.querySelector<HTMLButtonElement>('[role=menuitem]')?.disabled).toBe(true)
    expect(document.activeElement).toBe(trigger)
  }finally{act(()=>root.unmount());host.remove()}
})

test('menu optical authority is the actual connected local effective menu role, not missing/global authority',()=>{
  const root=document.documentElement,owner=document.createElement('span');document.body.append(owner)
  const attrs={theme:'dark',mode:'desktop',materialStyle:'optical',materialCapability:'backdrop',materialAccessibilityFallback:'inactive',transparency:'full',motion:'refined'}
  const previous=Object.keys(attrs).map(key=>[key,root.dataset[key]] as const)
  Object.entries(attrs).forEach(([key,value])=>root.dataset[key]=value)
  vi.stubGlobal('CSS',{supports:()=>true})
  try{
    owner.style.setProperty('--material-menu-tier-effective','full')
    owner.style.setProperty('--material-menu-filter-effective','saturate(1.3) blur(22px)')
    owner.style.setProperty('--material-menu-opacity-effective','68%')
    owner.style.setProperty('--material-menu-blur-effective','22px')
    owner.style.setProperty('--surface-popover','#343947')
    owner.style.setProperty('--text-primary','#f1f3f6')
    owner.style.borderTopLeftRadius='24px';owner.style.borderTopRightRadius='24px'
    owner.style.borderBottomLeftRadius='24px';owner.style.borderBottomRightRadius='24px'
    expect(readDropdownSceneRole(owner)).toMatchObject({opacity:68,blur:22,radius:24,light:'dark',pigment:'#343947'})
    owner.style.setProperty('--material-menu-tier-effective','solid')
    expect(readDropdownSceneRole(owner)).toBeNull()
    owner.style.setProperty('--material-menu-tier-effective','full')
    delete root.dataset.mode;expect(readDropdownSceneRole(owner)).toBeNull()
    root.dataset.mode='desktop';delete root.dataset.materialCapability;expect(readDropdownSceneRole(owner)).toBeNull()
    root.dataset.materialCapability='backdrop';owner.style.borderTopRightRadius='12px';expect(readDropdownSceneRole(owner)).toBeNull()
    owner.style.borderTopRightRadius='24px';owner.remove();expect(readDropdownSceneRole(owner)).toBeNull()
  }finally{owner.remove();for(const [key,value] of previous){if(value===undefined)delete root.dataset[key];else root.dataset[key]=value}vi.unstubAllGlobals()}
})
