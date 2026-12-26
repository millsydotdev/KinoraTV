// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect,test,vi } from 'vitest'
import { PrismGroupedActions, type PrismGroupedAction } from './PrismGroupedActions'
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

test('real grouped native buttons have one hit owner, adaptive accessible label and disabled guard',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host),save=vi.fn(),blocked=vi.fn()
  const render=(pressed:boolean)=>act(()=>root.render(<PrismGroupedActions label="Media actions" groups={[{id:'one',label:'Library',actions:[
    {id:'save',label:'Save',icon:'bookmark',pressed,run:save},{id:'blocked',label:'Unavailable',icon:'archive',disabled:true,run:blocked},
  ]}]}/>))
  try{
    render(false);const target=host.querySelector<HTMLButtonElement>('[aria-label=Save]')!
    expect(host.querySelectorAll('button').length).toBe(2);expect(target.getAttribute('aria-pressed')).toBe('false')
    act(()=>target.focus());expect(host.querySelector('.kp-grouped-dock-reveal')?.textContent).toBe('Save')
    act(()=>target.click());expect(save).toHaveBeenCalledTimes(1);render(true);expect(document.activeElement).toBe(target)
    expect(target.getAttribute('aria-pressed')).toBe('true')
    act(()=>host.querySelector<HTMLButtonElement>('[aria-label=Unavailable]')!.click());expect(blocked).not.toHaveBeenCalled()
  }finally{act(()=>root.unmount());host.remove()}
})

test('toolbar roves only enabled actual buttons across groups and overflow; menu and RTL own their keys',()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host),run=vi.fn()
  const action=(id:string,disabled=false):PrismGroupedAction=>({id,label:id,icon:'bookmark',run,disabled})
  const render=(ids:string[],disabled:string|null=null,overflow=true,rtl=false)=>act(()=>root.render(<div dir={rtl?'rtl':'ltr'} style={{direction:rtl?'rtl':'ltr'}}>
    <button type="button" aria-label="Outside before">Outside</button>
    <PrismGroupedActions label="Media actions" groups={[
      {id:'left',label:'First',actions:ids.slice(0,2).map(id=>action(id,id===disabled))},
      {id:'right',label:'Second',actions:ids.slice(2).map(id=>action(id,id===disabled))},
    ]} {...(overflow?{overflow:[{id:'one',label:'Menu one',run},{id:'two',label:'Menu two',run}]}:{})}/>
    <button type="button" aria-label="Outside after">Outside</button>
  </div>))
  const toolbar=()=>host.querySelector<HTMLElement>('[role=toolbar]')!
  const button=(name:string)=>host.querySelector<HTMLButtonElement>('button[aria-label="'+name+'"]')!
  const stops=()=>[...toolbar().querySelectorAll<HTMLButtonElement>('button')].filter(el=>el.tabIndex===0)
  const press=(key:string)=>act(()=>document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true})))
  try{
    render(['A','B','C'],'B')
    expect(toolbar().getAttribute('aria-orientation')).toBe('horizontal')
    expect(stops()).toEqual([button('A')]);expect(button('B').tabIndex).toBe(-1)
    act(()=>button('A').focus());press('ArrowRight');expect(document.activeElement).toBe(button('C'))
    press('End');expect(document.activeElement).toBe(button('More actions'));expect(stops()).toEqual([button('More actions')])
    act(()=>button('More actions').click())
    const menu=document.querySelector<HTMLElement>('[role=menu][aria-label="More actions"]')!
    expect(menu.contains(document.activeElement)).toBe(true);expect(toolbar().contains(menu)).toBe(false)
    press('End');expect(document.activeElement?.textContent).toContain('Menu two')
    expect(stops()).toEqual([button('More actions')]);expect(run).not.toHaveBeenCalled()
    press('Escape');expect(document.activeElement).toBe(button('More actions'));expect(document.querySelector('[role=menu][aria-label="More actions"]')).toBeNull()
    act(()=>button('More actions').click())
    expect(document.querySelector('[role=menu][aria-label="More actions"]')?.contains(document.activeElement)).toBe(true)
    render(['A','B','C'],'B',false)
    expect(document.querySelector('[role=menu][aria-label="More actions"]')).toBeNull()
    expect(document.activeElement).toBe(button('C'));expect(stops()).toEqual([button('C')])
    render(['A','B','C'],'B',true)
    press('ArrowLeft');expect(document.activeElement).toBe(button('A'))
    render(['A','B','C'],'B',true,true)
    press('ArrowLeft');expect(document.activeElement).toBe(button('C'))
    press('Home');expect(document.activeElement).toBe(button('A'))
    // The same native action identity survives an unrelated rerender.
    const previous=button('A');render(['A','B','C'],'B',true,true);expect(document.activeElement).toBe(previous)
    render(['A','B','C'],'A',true,true);expect(stops()).toEqual([button('B')]);expect(document.activeElement).toBe(button('B'))
    act(()=>button('Outside after').focus());render(['A','B','C'],'B',false,true)
    expect(document.activeElement).toBe(button('Outside after'));expect(stops()).toHaveLength(1)
    act(()=>button('C').focus());render(['A','B'],'B',false,true)
    expect(document.activeElement).toBe(button('A'));expect(stops()).toEqual([button('A')])
    render(['A'],'A',false,true);expect(stops()).toHaveLength(0)
  }finally{act(()=>root.unmount());host.remove()}
})
