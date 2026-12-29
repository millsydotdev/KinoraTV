// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test,expect,vi } from 'vitest'
import { PrismAnchoredMenu,resolveAnchoredMenuBackdrop,anchoredMenuBackdropContains,advanceAnchoredMenuTravel,placeReferenceAnchoredMenu,resolveAnchoredSubmenu } from './PrismAnchoredMenu'
import { stepSpring } from '../vendor/liquid-glass-slider/physics'
import { backdropNodeAncestry,backdropNodeWasRemoved,resolveGlassBackdrop } from '../../vendor/liquid-glass-source/backdrop-owner'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

test('anchored owner uses one real nested menu and no fabricated optical surface when not admitted',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const run=vi.fn()
  try{
    act(()=>root.render(<PrismAnchoredMenu label="Options" items={[{id:'one',label:'One',run},{id:'more',label:'More',children:[{id:'child',label:'Child',run}]},{id:'off',label:'Unavailable',disabled:true}]}/>))
    const trigger=host.querySelector('button')
    if(!trigger)throw Error('Missing native trigger')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    act(()=>trigger.click())
    const menu=document.getElementById(trigger.getAttribute('aria-controls')??'')
    expect(menu?.getAttribute('role')).toBe('menu')
    expect(document.activeElement?.textContent).toBe('One')
    expect(menu?.querySelector('[data-menu-item-id=off]')?.hasAttribute('disabled')).toBe(true)
    const more=menu?.querySelector<HTMLButtonElement>('[data-menu-item-id=more]')
    if(!more)throw Error('Missing actual submenu trigger')
    act(()=>more.click())
    const child=[...document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].find(item=>item.textContent==='Child')
    if(!child)throw Error('Missing child menu')
    act(()=>child.click())
    expect(run).toHaveBeenCalledTimes(1)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('.kp-menu-travel')).toBeNull()
  } finally {act(()=>root.unmount());host.remove()}
})

test('ported sibling captures exact connected owner, never an absent requested scope',()=>{
  const owner=document.createElement('section'),host=document.createElement('span')
  owner.dataset.kpMenuBackdrop=''
  document.body.append(owner,host)
  try{
    expect(resolveGlassBackdrop(host,undefined,owner)).toBe(owner)
    expect(resolveGlassBackdrop(host,'[data-kp-menu-backdrop]')).toBeNull()
    expect(resolveGlassBackdrop(host,'[')).toBeNull()
    expect(resolveGlassBackdrop(host,undefined,null)).toBeNull()
    expect(resolveGlassBackdrop(host)).toBe(document.body)
    owner.append(host)
    expect(resolveGlassBackdrop(host,'[data-kp-menu-backdrop]')).toBe(owner)
    expect(resolveGlassBackdrop(host,undefined,host)).toBeNull()
    document.body.append(host)
    owner.remove()
    expect(resolveGlassBackdrop(host,undefined,owner)).toBeNull()
    const foreign=document.implementation.createHTMLDocument('foreign').body
    expect(resolveGlassBackdrop(host,undefined,foreign)).toBeNull()
  }finally{owner.remove();host.remove()}
})

test('only the current trigger stage can cover a fully contained actual panel',()=>{
  const owner=document.createElement('section'),other=document.createElement('section'),trigger=document.createElement('button')
  owner.dataset.kpMenuBackdrop='';other.dataset.kpMenuBackdrop=''
  document.body.append(owner,other);owner.append(trigger)
  const bounds={left:10,top:20,right:370,bottom:436,width:360,height:416,x:10,y:20,toJSON:()=>({})}
  const spy=vi.spyOn(owner,'getBoundingClientRect').mockReturnValue(bounds)
  try{
    expect(resolveAnchoredMenuBackdrop(trigger)).toBe(owner)
    expect(anchoredMenuBackdropContains(owner,trigger,{left:44,top:70,width:292,height:161})).toBe(true)
    expect(anchoredMenuBackdropContains(owner,trigger,{left:9,top:70,width:292,height:161})).toBe(false)
    expect(anchoredMenuBackdropContains(owner,trigger,{left:44,top:70,width:400,height:161})).toBe(false)
    expect(anchoredMenuBackdropContains(owner,trigger,{left:44,top:70,width:NaN,height:161})).toBe(false)
    other.append(trigger)
    expect(resolveAnchoredMenuBackdrop(trigger)).toBe(other)
    expect(anchoredMenuBackdropContains(owner,trigger,{left:44,top:70,width:292,height:161})).toBe(false)
    other.remove()
    expect(resolveAnchoredMenuBackdrop(trigger)).toBeNull()
  }finally{spy.mockRestore();owner.remove();other.remove()}
})

test('same-turn removal and reinsertion retires old optical pixels, not unrelated DOM mutations',()=>{
  const shell=document.createElement('section'),owner=document.createElement('div'),trigger=document.createElement('button'),host=document.createElement('span'),unrelated=document.createElement('div')
  owner.dataset.kpMenuBackdrop='';shell.append(owner);owner.append(trigger);document.body.append(shell,host,unrelated)
  const observer=new MutationObserver(()=>{})
  observer.observe(document.body,{childList:true,subtree:true})
  try{
    unrelated.append(document.createElement('span'));unrelated.replaceChildren()
    expect(backdropNodeWasRemoved(observer.takeRecords(),owner,host,trigger)).toBe(false)
    shell.remove();document.body.append(shell)
    expect(resolveGlassBackdrop(host,undefined,owner)).toBe(owner)
    expect(resolveAnchoredMenuBackdrop(trigger)).toBe(owner)
    expect(backdropNodeWasRemoved(observer.takeRecords(),owner,host,trigger)).toBe(true)
    trigger.remove();owner.append(trigger)
    expect(backdropNodeWasRemoved(observer.takeRecords(),owner,host,trigger)).toBe(true)
    const admitted=backdropNodeAncestry(owner,trigger,host)
    shell.remove();shell.removeChild(owner);document.body.append(owner)
    const records=observer.takeRecords()
    expect(shell.contains(owner)).toBe(false)
    expect(admitted).toContain(shell)
    expect(backdropNodeWasRemoved(records,...admitted)).toBe(true)
    expect(backdropNodeAncestry(owner,trigger,host)).not.toContain(shell)
  }finally{observer.disconnect();shell.remove();owner.remove();host.remove();unrelated.remove()}
})

test('analytic travel consumes real slow-frame elapsed and does not backdate a reversal',()=>{
  const initial={left:696,top:426,width:48,height:48,radius:24}
  const target={left:574,top:480,width:292,height:161,radius:16}
  const state=Object.fromEntries(Object.entries(initial).map(([key,x])=>[key,{x,v:0}])) as {[K in keyof typeof initial]:{x:number;v:number}}
  const clock={time:1000,target:{...target}}
  const direct={x:initial.width,v:0}
  stepSpring(direct,target.width,15,.84,.25)
  expect(advanceAnchoredMenuTravel(state,clock,target,1250)).toBe(true)
  expect(state.width.x).toBeCloseTo(direct.x,10)
  expect(state.width.v).toBeCloseTo(direct.v,10)
  // A long late frame reaches the same actual analytic settled state.
  expect(advanceAnchoredMenuTravel(state,clock,target,4250)).toBe(false)
  expect(state.width).toEqual({x:target.width,v:0})
  // Reversal observed after a long prior interval does not borrow that time.
  expect(advanceAnchoredMenuTravel(state,clock,initial,8250)).toBe(true)
  expect(state.width).toEqual({x:target.width,v:0})
  expect(advanceAnchoredMenuTravel(state,clock,initial,8250)).toBe(true)
  expect(state.width).toEqual({x:target.width,v:0})
  expect(advanceAnchoredMenuTravel(state,clock,initial,8300)).toBe(true)
  expect(state.width.x).toBeLessThan(target.width)
  expect(advanceAnchoredMenuTravel(state,clock,initial,8200)).toBe(true)
  expect(clock.time).toBe(8300)
  expect(advanceAnchoredMenuTravel(state,clock,initial,NaN)).toBe(true)
  expect(clock.time).toBe(8300)
  expect(advanceAnchoredMenuTravel(state,clock,initial,12000)).toBe(false)
  expect(state.width).toEqual({x:initial.width,v:0})
})

test('reference start anchor and eight-pixel gap are exact and collision safe without changing flat DropdownActions',()=>{
  const viewport={left:0,top:0,width:390,height:844}
  const anchor={left:110,top:150,width:117,height:48}
  expect(placeReferenceAnchoredMenu(anchor,176,172,'ltr',viewport)).toEqual({x:110,y:206})
  expect(placeReferenceAnchoredMenu(anchor,176,172,'rtl',viewport)).toEqual({x:51,y:206})
  // Center is opt-in; default LTR/RTL start anchors remain byte-for-byte stable.
  expect(placeReferenceAnchoredMenu(anchor,176,172,'ltr',viewport,'center')).toEqual({x:80.5,y:206})
  expect(placeReferenceAnchoredMenu(anchor,176,172,'rtl',viewport,'center')).toEqual({x:80.5,y:206})
  expect(placeReferenceAnchoredMenu({...anchor,left:350,top:730},176,172,'ltr',viewport)).toEqual({x:206,y:550})
  expect(placeReferenceAnchoredMenu({...anchor,width:0},176,172,'ltr',viewport)).toBeNull()
})

test('submenu material scope requires the unique exact native root and child, not a generic sibling',()=>{
  const portal=document.createElement('div'),panel=document.createElement('div'),child=document.createElement('div'),decor=document.createElement('span')
  panel.className='ds-context-menu kp-anchored-menu-panel';panel.setAttribute('role','menu')
  const button=document.createElement('button');button.setAttribute('role','menuitem');button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','true')
  const label=document.createElement('span');label.className='ds-context-label';label.textContent='More options';button.append(label);panel.append(button)
  child.className='ds-context-menu ds-context-submenu';child.setAttribute('role','menu');child.setAttribute('data-material-surface','submenu');child.setAttribute('aria-label','More options submenu')
  portal.append(panel,decor,child);document.body.append(portal)
  try{
    expect(resolveAnchoredSubmenu(panel)).toBe(child)
    const competing=panel.cloneNode(true);portal.append(competing)
    expect(resolveAnchoredSubmenu(panel)).toBeNull()
    portal.removeChild(competing)
    const duplicate=child.cloneNode(true);portal.append(duplicate)
    expect(resolveAnchoredSubmenu(panel)).toBeNull()
    portal.removeChild(duplicate)
    button.disabled=true
    expect(resolveAnchoredSubmenu(panel)).toBeNull()
  }finally{portal.remove()}
})
