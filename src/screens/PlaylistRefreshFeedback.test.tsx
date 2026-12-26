// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {MemoryRouter} from 'react-router-dom'
import {expect,it,vi} from 'vitest'
import {ProfileProvider,useProfiles} from '../state/profiles'
import {StoreProvider,useStore} from '../state/store'
import {createSource} from '../state/playlists'
import {BackgroundTaskProvider,useBackgroundTasks} from '../components/BackgroundTaskCenter'
import {ToastProvider} from '../components/Toast'
import {PlaylistDetail} from './Sources'
import {IngestError,type PlaylistReport} from '../lib/native'

const native=vi.hoisted(()=>({inNativeShell:vi.fn(()=>false),fetchPlaylist:vi.fn(),cancelSetupFetch:vi.fn(),loadSources:vi.fn()}))
vi.mock('../lib/native',async(importOriginal)=>({...await importOriginal<typeof import('../lib/native')>(),...native}))
const URL='https://fixture.example/list.m3u'
const report=(name:string):PlaylistReport=>({channels:[{key:'tvg:owned',tvgId:'owned',name,group:'News',logo:null,language:null,country:null,chno:null,streamUrl:'https://fixture.example/live.m3u8',streamDisplay:'https://fixture.example/…'}],skipped:0,duplicates:0,warnings:[],host:'fixture.example'})
it('distinguishes native cancel acknowledgement, terminal cancellation and browser retirement, and fences receipt reentrancy',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const saved=new Map<string,string>()
  for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i)!;if(key.startsWith('kinora.'))saved.set(key,localStorage.getItem(key)!)}
  for(const key of saved.keys())localStorage.removeItem(key)
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([
    {id:'owner',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
    {id:'guest',name:'Guest',avatarColor:'#2580cb',avatarIcon:'user',isKids:false,createdAt:2}
  ]))
  localStorage.setItem('kinora.active_profile.v1','owner')
  const source=createSource('pl-owned',{name:'Authored playlist',origin:'url',url:URL,label:'https://fixture.example/…'},report('Original channel'),1000)
  native.inNativeShell.mockReturnValue(false)
  native.loadSources.mockResolvedValue(null)
  let resolve!:(value:PlaylistReport)=>void,reject!:(error:unknown)=>void
  native.fetchPlaylist.mockReset().mockImplementation(()=>new Promise((res,rej)=>{resolve=res;reject=rej}))
  native.cancelSetupFetch.mockReset().mockResolvedValue(true)
  let store!:ReturnType<typeof useStore>,api!:ReturnType<typeof useBackgroundTasks>,switchProfile!:(id:string)=>void
  function Fixture(){
    store=useStore();api=useBackgroundTasks();switchProfile=useProfiles().switchProfile
    const row=store.playlists.find(row=>row.id===source.id)
    return row?<PlaylistDetail source={row} onRemove={()=>{}}/>:null
  }
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const button=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()===label)!
  const click=async(label:string)=>act(async()=>button(label).click())
  const noCancelled=()=>expect(api.tasks.some(task=>task.status==='cancelled')).toBe(false)
  const names=()=>store.playlists[0]!.channels.map(channel=>channel.name)
  try{
    await act(async()=>root.render(<MemoryRouter><ProfileProvider><ToastProvider><StoreProvider initialPlaylists={[source]}><BackgroundTaskProvider><Fixture/></BackgroundTaskProvider></StoreProvider></ToastProvider></ProfileProvider></MemoryRouter>))
    // A receipt storage callback can retire this originating view before native admission.
    const real=localStorage.getItem.bind(localStorage);let reentered=false
    const spy=vi.spyOn(localStorage,'getItem').mockImplementation(key=>{
      const raw=real(key)
      if(!reentered&&key.startsWith('kinora.task_receipt.v1.')){reentered=true;switchProfile('guest');switchProfile('owner')}
      return raw
    })
    try{await click('Refresh now');expect(reentered).toBe(true)}finally{spy.mockRestore()}
    expect(native.fetchPlaylist).not.toHaveBeenCalled();expect(api.activeTasks).toHaveLength(0)
    native.inNativeShell.mockReturnValue(true)
    await click('Refresh now')
    expect(native.fetchPlaylist).toHaveBeenCalledExactlyOnceWith(URL,expect.stringMatching(/^playlist-[a-z0-9-]{1,64}$/))
    const first=native.fetchPlaylist.mock.calls[0]![1]
    await click('Cancel')
    expect(native.cancelSetupFetch).toHaveBeenCalledExactlyOnceWith(first)
    expect(api.activeTasks).toHaveLength(1);noCancelled()
    expect(host.textContent).toContain('Cancellation requested')
    expect(button('Waiting for confirmation…').disabled).toBe(true)
    // Native work can win the race with the acknowledgement.
    await act(async()=>resolve(report('New live channel')))
    expect(names()).toEqual(['New live channel']);expect(api.activeTasks).toHaveLength(0);noCancelled()
    await click('Refresh now')
    const second=native.fetchPlaylist.mock.calls[1]![1]
    expect(second).not.toBe(first)
    await click('Cancel')
    expect(native.cancelSetupFetch).toHaveBeenLastCalledWith(second)
    expect(api.activeTasks).toHaveLength(1);noCancelled()
    await act(async()=>reject(new IngestError('cancelled','Authorised fixture operation cancelled.')))
    expect(api.activeTasks).toHaveLength(0)
    expect(api.tasks.filter(task=>task.status==='cancelled')).toHaveLength(1)
    expect(host.textContent).toContain('Refresh cancelled')
    expect(names()).toEqual(['New live channel'])
    // A browser observation can retire, but cannot claim native cancellation.
    native.inNativeShell.mockReturnValue(false)
    await click('Refresh now')
    expect(native.fetchPlaylist).toHaveBeenLastCalledWith(URL)
    await click('Stop waiting')
    expect(native.cancelSetupFetch).toHaveBeenCalledTimes(2)
    expect(api.activeTasks).toHaveLength(0)
    expect(api.tasks.filter(task=>task.status==='cancelled')).toHaveLength(1)
    expect(api.tasks.some(task=>task.status==='unconfirmed')).toBe(true)
    expect(host.textContent).toContain('Refresh update stopped')
    await act(async()=>resolve(report('Late retired channel')))
    expect(names()).toEqual(['New live channel'])
  }finally{
    native.inNativeShell.mockReturnValue(false)
    await act(async()=>{resolve?.(report('Cleanup'));root.unmount()});host.remove()
    for(const key of Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!))if(key.startsWith('kinora.'))localStorage.removeItem(key)
    for(const [key,value] of saved)localStorage.setItem(key,value)
    vi.unstubAllGlobals()
  }
})
