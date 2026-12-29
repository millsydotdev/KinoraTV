// @vitest-environment happy-dom
import { act,useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach,expect,test,vi } from 'vitest'
import { readAnchoredMenuRole,useAnchoredMenuRole,useAnchoredMenuScene,type MenuRoleLease } from './prismAnchoredMenuRole'
import type { PrismOpticalScene } from './PrismOpticalSurface'
import { PrismAnchoredMenu } from './PrismAnchoredMenu'

;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
const cleanups:(()=>void)[]=[]
afterEach(()=>{for(const dispose of cleanups.splice(0).reverse())dispose();vi.restoreAllMocks()})
function publishRole(){
  const html=document.documentElement,oldStyle=html.getAttribute('style')
  const attrs={'data-material-tier':'full','data-material-style':'optical','data-material-capability':'backdrop',
    'data-material-accessibility-fallback':'inactive','data-transparency':'full','data-theme':'dark','data-motion':'full'}
  const previous=Object.entries(attrs).map(([name])=>[name,html.getAttribute(name)] as const)
  cleanups.push(()=>{
    for(const [name,value] of previous)if(value===null)html.removeAttribute(name);else html.setAttribute(name,value)
    if(oldStyle===null)html.removeAttribute('style');else html.setAttribute('style',oldStyle)
  })
  for(const [name,value] of Object.entries(attrs))html.setAttribute(name,value)
  for(const [key,value] of Object.entries({'--material-menu-tier-effective':'full','--material-menu-filter-effective':'saturate(1.3) blur(22px)',
    '--material-menu-opacity-effective':'68%','--material-menu-blur-effective':'22px','--material-menu-edge-effective':'0.46',
    '--surface-popover':'#202632','--text-primary':'#f1f5f9'}))html.style.setProperty(key,value)
  return html
}
function ordinaryPointerFixture(){
  const actual=window.matchMedia.bind(window)
  vi.spyOn(window,'matchMedia').mockImplementation(query=>{
    const result=actual(query)
    // Authored media policy fixture, not supposed physical mouse evidence.
    Object.defineProperty(result,'matches',{value:false})
    return result
  })
}
test('requires full effective menu role and every actual root authority, not global full alone',()=>{
  const html=publishRole()
  expect(readAnchoredMenuRole(html,'menu')?.settings).toMatchObject({material:'frosted',light:'dark'})
  expect(readAnchoredMenuRole(html,'submenu')).toBeNull()
  html.style.removeProperty('--material-menu-tier-effective')
  expect(readAnchoredMenuRole(html,'menu')).toBeNull()
  html.style.setProperty('--material-menu-tier-effective','full')
  html.dataset.materialAccessibilityFallback='active'
  expect(readAnchoredMenuRole(html,'menu')).toBeNull()
  html.dataset.materialAccessibilityFallback='inactive'
  html.style.setProperty('--material-menu-filter-effective','none')
  expect(readAnchoredMenuRole(html,'menu')).toBeNull()
  html.style.setProperty('--material-menu-filter-effective','saturate(1.3) blur(22px)')
  html.dataset.transparency='reduced'
  expect(readAnchoredMenuRole(html,'menu')).toBeNull()
})

test('actual mounted role occurrence rejects root ABA before another frame and republishes a distinct lease',async()=>{
  const html=publishRole();ordinaryPointerFixture()
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  cleanups.push(()=>{act(()=>root.unmount());host.remove()})
  const seen:MenuRoleLease[]=[]
  function Probe(){
    const role=useAnchoredMenuRole('menu',true)
    useLayoutEffect(()=>{if(role)seen.push(role)},[role])
    return null
  }
  act(()=>root.render(<Probe/>))
  const first=seen.at(-1)!
  expect(first.current()).toBe(true)
  await act(async()=>{
    html.dataset.materialStyle='solid';html.dataset.materialStyle='optical'
    expect(first.current()).toBe(false)
    expect(first.signal.aborted).toBe(true)
    await new Promise(resolve=>setTimeout(resolve,0))
  })
  const second=seen.at(-1)!
  expect(second.revision).toBeGreaterThan(first.revision)
  expect(second.signal).not.toBe(first.signal)
  expect(second.current()).toBe(true)
})

test('exact connected source and trigger owner retires an actual same-node ABA, no fake canvas readiness',async()=>{
  publishRole();ordinaryPointerFixture()
  const owner=document.createElement('div'),trigger=document.createElement('button'),canvas=document.createElement('canvas'),host=document.createElement('div')
  owner.dataset.kpMenuBackdrop='';owner.append(trigger,canvas);document.body.append(owner,host)
  const root=createRoot(host);cleanups.push(()=>{act(()=>root.unmount());owner.remove();host.remove()})
  const controller=new AbortController()
  const source:PrismOpticalScene={source:canvas,bounds:{left:0,top:0,width:300,height:150},revision:'one',signal:controller.signal,isCurrent:()=>true}
  const seen:PrismOpticalScene[]=[]
  function Probe(){
    const role=useAnchoredMenuRole('menu',true)
    const lease=useAnchoredMenuScene(trigger,source,role)
    useLayoutEffect(()=>{if(lease)seen.push(lease)},[lease])
    return null
  }
  act(()=>root.render(<Probe/>))
  const first=seen.at(-1)!
  // This is exact ownership admission, not positive real layout or optical pixels.
  expect(first.isCurrent()).toBe(true)
  await act(async()=>{
    canvas.remove();owner.append(canvas)
    expect(first.isCurrent()).toBe(false)
    expect(first.signal.aborted).toBe(true)
    await new Promise(resolve=>setTimeout(resolve,0))
  })
  expect(seen.at(-1)).toBe(first)
  expect(document.querySelector('[data-optical-ready]')).toBeNull()
})

test('actual Menu trigger keeps native ownership through optical admission and synchronous lease retirement',()=>{
  publishRole();ordinaryPointerFixture()
  const owner=document.createElement('div'),canvas=document.createElement('canvas'),host=document.createElement('div')
  owner.dataset.kpMenuBackdrop='';owner.append(canvas,host);document.body.append(owner)
  const root=createRoot(host);cleanups.push(()=>{act(()=>root.unmount());owner.remove()})
  const controller=new AbortController()
  const scene:PrismOpticalScene={source:canvas,bounds:{left:0,top:0,width:300,height:150},revision:'menu',signal:controller.signal,isCurrent:()=>true}
  const run=vi.fn()
  act(()=>root.render(<PrismAnchoredMenu label="Title menu" optical scene={scene} items={[{id:'rename',label:'Rename',run}]}/>))
  const trigger=host.querySelector<HTMLButtonElement>('button[aria-haspopup=menu]')!
  expect(trigger.getAttribute('aria-label')).toBe('Title menu')
  expect(trigger.hasAttribute('data-kp-menu-morph')).toBe(true)
  act(()=>trigger.click())
  const panel=document.getElementById(trigger.getAttribute('aria-controls')!)!
  expect(panel.getAttribute('role')).toBe('menu')
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(trigger.hasAttribute('data-kp-menu-morph')).toBe(true)
  expect(document.querySelector('[data-kp-menu-optical-covered]')).toBeNull() // no actual layout in HappyDOM
  act(()=>controller.abort())
  expect(trigger.hasAttribute('data-kp-menu-morph')).toBe(false)
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(panel.isConnected).toBe(true)
  act(()=>panel.querySelector<HTMLButtonElement>('[data-menu-item-id=rename]')!.click())
  expect(run).toHaveBeenCalledTimes(1)
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(trigger)
})
