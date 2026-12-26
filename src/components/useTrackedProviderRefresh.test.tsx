// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { StoreProvider, useStore } from '../state/store'
import type { XtreamCatalogue } from '../lib/native'
import { expect, it, vi } from 'vitest'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { IngestError } from '../lib/native'
import { BackgroundTaskProvider, useBackgroundTasks } from './BackgroundTaskCenter'
import { ToastProvider } from './Toast'
import { useNotifications } from './Notifications'
import { useTrackedProviderRefresh } from './useTrackedProviderRefresh'

const native = vi.hoisted(() => ({ refreshXtream: vi.fn(), loadSources: vi.fn(), isXtreamConnected: vi.fn() }))
vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()), ...native,
}))

it('records exact generic provider refresh outcomes and suppresses retired owner feedback', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const saved = new Map<string,string>()
  for (let i=0;i<localStorage.length;i++) {
    const key=localStorage.key(i)!
    if(key.startsWith('kinora.')) saved.set(key,localStorage.getItem(key)!)
  }
  for(const key of saved.keys()) localStorage.removeItem(key)
  localStorage.setItem('kinora.profiles.v1', JSON.stringify([
    {id:'owned',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
    {id:'guest',name:'Guest',avatarColor:'#2580cb',avatarIcon:'user',isKids:false,createdAt:2},
  ]))
  localStorage.setItem('kinora.active_profile.v1','owned')
  const host=document.createElement('div')
  document.body.appendChild(host)
  let root=createRoot(host)
  let api!:ReturnType<typeof useBackgroundTasks>
  let switchProfile!:ReturnType<typeof useProfiles>['switchProfile']
  let notifications!:ReturnType<typeof useNotifications>['notifications']
  let resolve!:(catalogue: XtreamCatalogue|null)=>void, reject!:(error:unknown)=>void
  const refresh=native.refreshXtream.mockReset().mockImplementation(()=>new Promise<XtreamCatalogue|null>((yes,no)=>{resolve=yes;reject=no}))
  native.loadSources.mockResolvedValue(null)
  native.isXtreamConnected.mockResolvedValue(true)
  const publication='b'.repeat(32)
  const catalogue:XtreamCatalogue={playbackPublication:publication,movies:[{id:'42',name:'Authored provider movie',categoryId:null,year:2024,plot:null,extension:'mp4',artworkKey:'',playbackPublication:publication}],series:[],liveStreams:[]}
  const source={id:'src-1',name:'Owned provider',addedAt:1,lastSuccess:1,movies:0,series:0,connected:true,server:null,enabled:true}
  let store!:ReturnType<typeof useStore>
  let view=0
  function Probe(){store=useStore();return null}
  function Fixture(){
    api=useBackgroundTasks()
    notifications=useNotifications().notifications
    switchProfile=useProfiles().switchProfile
    const {busy,run}=useTrackedProviderRefresh('src-1')
    return <button type="button" disabled={busy} onClick={()=>void run()}>{busy?'Refreshing…':'Refresh provider'}</button>
  }
  const mount=()=>act(async()=>root.render(<MemoryRouter><ProfileProvider><ToastProvider><StoreProvider initialDemo={false} initialXtreamSources={[source]} initialXtreamCatalogue={{movies:[],series:[],liveStreams:[]}}><BackgroundTaskProvider><Probe/><Fixture key={view}/></BackgroundTaskProvider></StoreProvider></ToastProvider></ProfileProvider></MemoryRouter>))
  const click=()=>act(async()=>host.querySelector<HTMLButtonElement>('button')!.click())
  const receiptRows=()=>Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!).filter(key=>key.startsWith('kinora.task_receipt.v1.')).map(key=>JSON.parse(localStorage.getItem(key)!))
  try{
    await mount()
    await click()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(api.tasks[0]).toMatchObject({status:'running',receiptKind:'provider-refresh'})
    expect(api.tasks[0]?.progress).toBeUndefined()
    expect(host.querySelector('button')?.disabled).toBe(true)
    // A close/reopen remount observes the same actual Store writer.
    view++;await mount()
    expect(host.querySelector('button')?.disabled).toBe(true)
    await click();expect(refresh).toHaveBeenCalledTimes(1)
    await act(async()=>expect(store.refreshXtreamSource('src-1')).rejects.toMatchObject({code:'busy'}))
    expect(api.tasks).toHaveLength(1)
    await act(async()=>reject(new IngestError('http-status','private provider transport text')))
    expect(api.tasks[0]).toMatchObject({status:'failed',receiptSaved:true})
    expect(document.body.textContent).not.toContain('private provider transport text')
    expect(host.querySelector('button')?.disabled).toBe(false)
    await click();await act(async()=>reject(Error('private lost receipt text')))
    expect(api.tasks[0]).toMatchObject({status:'unconfirmed',receiptSaved:true})
    expect(document.body.textContent).not.toContain('private lost receipt text')
    await click();await act(async()=>resolve({...catalogue,playbackPublication:undefined}))
    expect(api.tasks[0]).toMatchObject({status:'unconfirmed',receiptSaved:true})
    await click();await act(async()=>reject(new IngestError('cancelled','fixture cancelled')))
    expect(api.tasks[0]).toMatchObject({status:'cancelled',receiptSaved:true})
    const beforeRevision=store.xtreamSourceRevisions['src-1']??0
    await click();await act(async()=>resolve(catalogue))
    expect(api.tasks[0]).toMatchObject({status:'completed',receiptSaved:true})
    expect(store.xtreamSourceRevisions['src-1']).not.toBe(beforeRevision)
    expect(store.xtreamCatalogue.movies).toEqual([expect.objectContaining({id:'42',sourceId:'src-1',playbackPublication:publication})])
    expect(receiptRows().map(r=>r.status).sort()).toEqual(['cancelled','completed','failed','unconfirmed','unconfirmed'])
    expect(JSON.stringify(receiptRows())).not.toContain('private')
    await click()
    const oldId=api.tasks[0]!.id
    await act(async()=>switchProfile('guest'))
    expect(api.tasks).toHaveLength(0)
    await act(async()=>switchProfile('owned'))
    const beforeLate=notifications.map(row=>row.id)
    await act(async()=>resolve(catalogue))
    expect(notifications.map(row=>row.id)).toEqual(beforeLate)
    expect(api.tasks.find(t=>t.id===oldId)?.status).toBe('unconfirmed')
    expect(receiptRows().find(r=>r.id===oldId)?.status).toBe('running')
    await act(async()=>root.unmount())
    root=createRoot(host);await mount()
    expect(api.tasks.map(t=>t.status).sort()).toEqual(['cancelled','completed','failed','unconfirmed','unconfirmed','unconfirmed'])
    expect(api.tasks.every(t=>t.name==='Refresh provider catalogue')).toBe(true)
    expect(refresh).toHaveBeenCalledTimes(6)
    const actualGet=localStorage.getItem.bind(localStorage)
    let reentered=false
    const spy=vi.spyOn(localStorage,'getItem').mockImplementation(key=>{
      const raw=actualGet(key)
      if(!reentered&&key.startsWith('kinora.task_receipt.v1.')){reentered=true;switchProfile('guest');switchProfile('owned')}
      return raw
    })
    try{await click();expect(reentered).toBe(true)}finally{spy.mockRestore()}
    expect(refresh).toHaveBeenCalledTimes(6)
    expect(api.activeTasks).toHaveLength(0)
    expect(host.querySelector('button')?.disabled).toBe(false)
  }finally{
    await act(async()=>root.unmount());host.remove()
    for(const key of Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!)) if(key.startsWith('kinora.'))localStorage.removeItem(key)
    for(const [key,value] of saved)localStorage.setItem(key,value)
    vi.unstubAllGlobals()
  }
})
