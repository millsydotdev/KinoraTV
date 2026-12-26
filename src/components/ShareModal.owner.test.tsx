// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { ShareModal, type ShareItem } from './ShareModal'
import { useCheckedClipboardWrite } from '../lib/useCheckedClipboardWrite'
import { useMenuClipboardAction } from '../lib/useMenuClipboardAction'

it('serializes the actual host request across format, profile ABA, close and remount without stale feedback', async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const saved=new Map<string,string>()
  for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i)!;if(k.startsWith('kinora.'))saved.set(k,localStorage.getItem(k)!)}
  for(const k of saved.keys())localStorage.removeItem(k)
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([
    {id:'owned',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
    {id:'guest',name:'Guest',avatarColor:'#2580cb',avatarIcon:'user',isKids:false,createdAt:2},
  ]))
  localStorage.setItem('kinora.active_profile.v1','owned')
  const clipboardDescriptor=Object.getOwnPropertyDescriptor(navigator,'clipboard')
  const shareDescriptor=Object.getOwnPropertyDescriptor(navigator,'share')
  const canShareDescriptor=Object.getOwnPropertyDescriptor(navigator,'canShare')
  type Held={value:string;resolve:()=>void;reject:()=>void}
  const writes:Held[]=[],shares:Held[]=[]
  const hold=(rows:Held[],value:string)=>new Promise<void>((resolve,reject)=>rows.push({value,resolve,reject:()=>reject(new DOMException('Authored refusal','NotAllowedError'))}))
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:(value:string)=>hold(writes,value)}})
  Object.defineProperty(navigator,'share',{configurable:true,value:(data:ShareData)=>hold(shares,data.url??'')})
  Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true})
  let switchProfile!:(id:string)=>void,setOpen!:(value:boolean)=>void,setItem!:(item:ShareItem)=>void,setRevision!:(value:number)=>void
  let menuCallback!:ReturnType<typeof useMenuClipboardAction>['copy'],checkedCallback!:ReturnType<typeof useCheckedClipboardWrite>['copy']
  const first:ShareItem={kind:'movie',title:'First authored title',deepLinkPath:'/movies/first-authored'}
  const second:ShareItem={kind:'movie',title:'Second authored title',deepLinkPath:'/movies/second-authored'}
  function Fixture(){
    switchProfile=useProfiles().switchProfile
    const [open,changeOpen]=useState(false),[item,changeItem]=useState(first),[revision,changeRevision]=useState(0)
    setOpen=changeOpen;setItem=changeItem;setRevision=changeRevision
    const checked=useCheckedClipboardWrite({text:'other exact clipboard surface',scope:'other',enabled:true})
    const menu=useMenuClipboardAction(item.deepLinkPath??'',true)
    menuCallback=menu.copy;checkedCallback=checked.copy
    return <><button id="opener" onClick={()=>changeOpen(true)}>Open share</button>
      <button id="other" disabled={checked.blocked||checked.status==='pending'} onClick={()=>void checked.copy()}>{checked.status}</button>
      <button id="menu-copy" disabled={menu.busy} onClick={()=>void menu.copy('other menu surface',()=>{},()=>{})}>Menu copy</button>
      <ShareModal key={revision} open={open} onClose={()=>changeOpen(false)} item={item}/></>
  }
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const button=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()===label)!
  const copy=()=>button('Copy Link')
  const copyHistory=()=>host.querySelector('[role="status"]')?.textContent??''
  const prior='A previous share or copy operation is still in progress.'
  const assertPrior=()=>{expect(copy().disabled).toBe(true);expect(copyHistory()).toContain(prior);expect(host.textContent).not.toContain('Copied!')}
  try{
    await act(async()=>root.render(<ProfileProvider><Fixture/></ProfileProvider>))
    const opener=host.querySelector<HTMLButtonElement>('#opener')!
    const close=()=>host.querySelector<HTMLButtonElement>('[aria-label="Close share dialog"]')!
    const other=()=>host.querySelector<HTMLButtonElement>('#other')!
    const menu=()=>host.querySelector<HTMLButtonElement>('#menu-copy')!
    await act(async()=>{opener.focus();opener.click()})
    await act(async()=>copy().click())
    expect(writes).toHaveLength(1);expect(writes[0]!.value).toMatch(/\/movies\/first-authored$/)
    expect(copyHistory()).toContain('Copy operation in progress')
    await act(async()=>button('App (kinora://)').click())
    assertPrior()
    expect(other().disabled).toBe(true);expect(menu().disabled).toBe(true)
    await act(async()=>{copy().click();other().click();menu().click()});expect(writes).toHaveLength(1)
    await act(async()=>writes[0]!.resolve())
    expect(copy().disabled).toBe(false);expect(host.textContent).not.toContain('Web link copied.')
    await act(async()=>copy().click());expect(writes[1]!.value).toBe('kinora://movies/first-authored')
    await act(async()=>writes[1]!.resolve());expect(host.textContent).toContain('App link copied.')
    await act(async()=>{close().focus();close().click()})
    expect(document.activeElement).toBe(opener)
    await act(async()=>opener.click())

    // Actual native boundary remains held while profile authority changes
    // synchronously A→B→A; no duplicate call or stale failure is presented.
    await act(async()=>[...host.querySelectorAll<HTMLButtonElement>('button.share-pill-btn')].find(b=>b.textContent?.startsWith('Web ('))!.click())
    await act(async()=>copy().click());expect(writes).toHaveLength(3)
    const oldMenu=menuCallback,oldChecked=checkedCallback
    await act(async()=>{switchProfile('guest');switchProfile('owned')})
    assertPrior()
    await act(async()=>writes[2]!.reject())
    expect(copy().disabled).toBe(false);expect(host.textContent).not.toContain('Could not access clipboard')
    await act(async()=>{void oldMenu('retired old payload',()=>{},()=>{});void oldChecked()})
    expect(writes).toHaveLength(3)
    // The shared host is idle. Retire-and-readmit synchronously before React
    // commits the same-profile view; neither old escaped callback may dispatch.
    const precommitMenu=menuCallback,precommitChecked=checkedCallback
    await act(async()=>{
      switchProfile('guest');switchProfile('owned')
      void precommitMenu('retired before commit',()=>{},()=>{});void precommitChecked()
    })
    expect(writes).toHaveLength(3)
    await act(async()=>{close().focus();close().click()})
    expect(document.activeElement).not.toBe(opener)
    expect(opener.isConnected).toBe(true)
    await act(async()=>{opener.focus();opener.click()})

    await act(async()=>copy().click());expect(writes).toHaveLength(4)
    await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Close share dialog"]')!.click())
    expect(host.querySelector('dialog')).toBeNull()
    await act(async()=>{setItem(second);setRevision(1);setOpen(true)})
    assertPrior()
    expect(other().disabled).toBe(true);expect(menu().disabled).toBe(true)
    await act(async()=>{copy().click();other().click();menu().click()});expect(writes).toHaveLength(4)
    await act(async()=>writes[3]!.resolve())
    expect(copy().disabled).toBe(false);expect(host.textContent).not.toContain('Web link copied.')
    await act(async()=>copy().click());expect(writes[4]!.value).toMatch(/\/movies\/second-authored$/)
    await act(async()=>writes[4]!.resolve());expect(host.textContent).toContain('Web link copied.')

    await act(async()=>button('Share via System Dialog...').click())
    expect(shares).toHaveLength(1);expect(shares[0]!.value).toMatch(/\/movies\/second-authored$/)
    await act(async()=>button('App (kinora://)').click());assertPrior()
    await act(async()=>shares[0]!.resolve())
    expect(host.textContent).not.toContain('Link handed to system sharing.')
    expect(copy().disabled).toBe(false)
    await act(async()=>{close().focus();close().click()})
    await act(async()=>other().click());expect(writes[5]!.value).toBe('other exact clipboard surface')
    await act(async()=>{opener.focus();opener.click()});assertPrior();expect(menu().disabled).toBe(true)
    await act(async()=>writes[5]!.resolve());expect(copy().disabled).toBe(false)
    await act(async()=>{close().focus();close().click()})
    await act(async()=>menu().click());expect(writes[6]!.value).toBe('other menu surface')
    await act(async()=>writes[6]!.resolve())
  }finally{
    // Retire fixture host promises before teardown, including on assertion failure.
    await act(async()=>{for(const held of [...writes,...shares])held.resolve();root.unmount()})
    host.remove()
    for(const [name,descriptor] of [['clipboard',clipboardDescriptor],['share',shareDescriptor],['canShare',canShareDescriptor]] as const){
      if(descriptor)Object.defineProperty(navigator,name,descriptor)
      else Reflect.deleteProperty(navigator,name)
    }
    for(const k of Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!))if(k.startsWith('kinora.'))localStorage.removeItem(k)
    for(const [k,v] of saved)localStorage.setItem(k,v)
    vi.unstubAllGlobals()
  }
})
