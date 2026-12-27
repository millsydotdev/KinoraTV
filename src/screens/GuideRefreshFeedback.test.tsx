// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect,it,vi } from 'vitest'
import { StoreProvider,useStore } from '../state/store'
import { ProfileProvider,useProfiles } from '../state/profiles'
import { BackgroundTaskProvider,useBackgroundTasks } from '../components/BackgroundTaskCenter'
import { ToastProvider } from '../components/Toast'
import { GuideDetail } from './Sources'
import { createGuide } from '../state/guides'
import type { GuideSummary } from '../lib/native'

const native=vi.hoisted(()=>({fetchGuide:vi.fn(),loadSources:vi.fn()}))
const shell=vi.hoisted(()=>({inside:false,invoke:vi.fn()}))
vi.mock('@tauri-apps/api/core',async(importOriginal)=>({...await importOriginal<typeof import('@tauri-apps/api/core')>(),isTauri:()=>shell.inside,invoke:shell.invoke}))
vi.mock('../lib/native',async(importOriginal)=>({...await importOriginal<typeof import('../lib/native')>(),...native}))

it('does not create a cancelled task for ignored or retired guide updates, and refuses reentrant owner loss before IPC',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const saved=new Map<string,string>()
  for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i)!;if(key.startsWith('kinora.'))saved.set(key,localStorage.getItem(key)!)}
  for(const key of saved.keys())localStorage.removeItem(key)
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([
    {id:'owned',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
    {id:'guest',name:'Guest',avatarColor:'#2580cb',avatarIcon:'user',isKids:false,createdAt:2},
  ]))
  localStorage.setItem('kinora.active_profile.v1','owned')
  const summary:GuideSummary={channels:1,programmes:2,first:1,last:2,fetchedAt:3,skipped:0,duplicates:0,warnings:[]}
  const guide=createGuide('guide-owned',{name:'Authored guide',origin:'url',url:'https://fixture.example/guide.xml',label:'https://fixture.example/…',playlists:[]},summary,1)
  let finish!:(value:GuideSummary)=>void
  native.fetchGuide.mockReset().mockImplementation(()=>new Promise(resolve=>{finish=resolve}))
  native.loadSources.mockResolvedValue(null)
  let api!:ReturnType<typeof useBackgroundTasks>,store!:ReturnType<typeof useStore>,switchProfile!:(id:string)=>void
  function Fixture(){
    api=useBackgroundTasks();store=useStore();switchProfile=useProfiles().switchProfile
    const row=store.guides.find(row=>row.id===guide.id)
    return row?<GuideDetail guide={row} onRemove={()=>{}}/>:null
  }
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const update=()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent?.trim()==='Update now')!
  try{
    await act(async()=>root.render(<MemoryRouter><ProfileProvider><ToastProvider><StoreProvider initialGuides={[guide]}><BackgroundTaskProvider><Fixture/></BackgroundTaskProvider></StoreProvider></ToastProvider></ProfileProvider></MemoryRouter>))
    const real=localStorage.getItem.bind(localStorage)
    let reentered=false
    const spy=vi.spyOn(localStorage,'getItem').mockImplementation(key=>{
      const raw=real(key)
      if(!reentered&&key.startsWith('kinora.task_receipt.v1.')){reentered=true;switchProfile('guest');switchProfile('owned')}
      return raw
    })
    try{await act(async()=>update().click());expect(reentered).toBe(true)}finally{spy.mockRestore()}
    expect(native.fetchGuide).not.toHaveBeenCalled();expect(api.activeTasks).toHaveLength(0)
    expect(store.guides[0]).toMatchObject({status:'ready',summary})
    await act(async()=>update().click())
    expect(native.fetchGuide).toHaveBeenCalledExactlyOnceWith(guide.id,guide.url,undefined,guide.addedAt)
    expect(api.activeTasks).toHaveLength(1)
    const ignored=vi.fn()
    await act(async()=>expect(store.refreshGuide(store.guides[0]!,ignored,()=>true)).resolves.toEqual({kind:'ignored'}))
    expect(ignored).not.toHaveBeenCalled()
    expect(native.fetchGuide).toHaveBeenCalledTimes(1)
    await act(async()=>expect(store.removeGuide(guide.id)).resolves.toBe('session'))
    await act(async()=>finish(summary))
    expect(api.tasks.some(task=>task.status==='cancelled')).toBe(false)
    expect(api.tasks).toEqual(expect.arrayContaining([expect.objectContaining({status:'unconfirmed',result:'Guide update outcome was not applied to its retired source. Check the current guide; cancellation was not confirmed.'})]))
    expect(store.guides).toHaveLength(0)
  }finally{
    await act(async()=>{finish?.(summary);root.unmount()});host.remove()
    for(const key of Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!))if(key.startsWith('kinora.'))localStorage.removeItem(key)
    for(const [key,value] of saved)localStorage.setItem(key,value)
    vi.unstubAllGlobals()
  }
})

it('retires held actual guide file bytes across profile ABA, without native submission or false cancellation',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const saved=new Map<string,string>()
  for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i)!;if(key.startsWith('kinora.'))saved.set(key,localStorage.getItem(key)!)}
  for(const key of saved.keys())localStorage.removeItem(key)
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([
    {id:'owner',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
    {id:'guest',name:'Guest',avatarColor:'#2580cb',avatarIcon:'user',isKids:false,createdAt:2},
  ]))
  localStorage.setItem('kinora.active_profile.v1','owner')
  const summary:GuideSummary={channels:1,programmes:2,first:1,last:2,fetchedAt:3,skipped:0,duplicates:0,warnings:[]}
  const unbound={...summary,programmes:5}
  const newer={...unbound,publication:'b'.repeat(32)}
  let reply:GuideSummary=unbound
  const guide=createGuide('gd-authored',{name:'Authored guide',origin:'file',url:null,label:'original.xml',playlists:[]},summary,1000)
  native.loadSources.mockResolvedValue(null)
  shell.inside=false
  shell.invoke.mockReset().mockImplementation(async command=>command==='import_guide_file'?reply:null)
  let api!:ReturnType<typeof useBackgroundTasks>,store!:ReturnType<typeof useStore>,switchProfile!:(id:string)=>void
  function Fixture(){
    api=useBackgroundTasks();store=useStore();switchProfile=useProfiles().switchProfile
    const row=store.guides.find(row=>row.id===guide.id)
    return row?<GuideDetail guide={row} onRemove={()=>{}}/>:null
  }
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const choose=(file:File)=>{
    const input=host.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(input,'files',{configurable:true,value:[file]})
    input.dispatchEvent(new Event('change',{bubbles:true}))
  }
  const admitted=()=>shell.invoke.mock.calls.filter(([command])=>command==='import_guide_file')
  let release!:(value:ArrayBuffer)=>void
  const held=new File(['<tv/>'],'retired.xml')
  held.arrayBuffer=()=>new Promise(resolve=>{release=resolve})
  try{
    await act(async()=>root.render(<MemoryRouter><ProfileProvider><ToastProvider><StoreProvider initialGuides={[guide]}><BackgroundTaskProvider><Fixture/></BackgroundTaskProvider></StoreProvider></ToastProvider></ProfileProvider></MemoryRouter>))
    shell.inside=true
    await act(async()=>choose(held))
    expect(release).toBeTypeOf('function')
    expect(admitted()).toHaveLength(0)
    expect(api.activeTasks).toHaveLength(1)
    await act(async()=>{switchProfile('guest');switchProfile('owner')})
    await act(async()=>release(new Uint8Array([1,2]).buffer))
    expect(admitted()).toHaveLength(0)
    expect(api.activeTasks).toHaveLength(0)
    expect(api.tasks.some(task=>task.status==='cancelled')).toBe(false)
    expect(store.guides[0]).toMatchObject({status:'ready',summary,label:'original.xml'})
    await act(async()=>choose(new File(['<tv/>'],'unverified.xml')))
    expect(admitted()).toHaveLength(1)
    expect(store.guides[0]).toMatchObject({status:'failed',summary,label:'original.xml',lastSuccess:1000})
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('verify the guide cache')
    expect(api.tasks.some(task=>task.status==='completed')).toBe(false)
    expect(api.tasks.some(task=>task.status==='failed')).toBe(true)
    reply=newer
    const fresh=new File(['<tv/>'],'fresh.xml')
    await act(async()=>choose(fresh))
    expect(admitted()).toHaveLength(2)
    expect(admitted().slice(1)).toEqual([['import_guide_file',expect.any(Uint8Array),{headers:{'x-guide-id':guide.id,'x-guide-owner-added-at':String(guide.addedAt)}}]])
    expect(store.guides[0]).toMatchObject({status:'ready',summary:newer,label:'fresh.xml'})
  }finally{
    shell.inside=false
    await act(async()=>{release?.(new Uint8Array().buffer);root.unmount()});host.remove()
    for(const key of Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!))if(key.startsWith('kinora.'))localStorage.removeItem(key)
    for(const [key,value] of saved)localStorage.setItem(key,value)
    vi.unstubAllGlobals()
  }
})
