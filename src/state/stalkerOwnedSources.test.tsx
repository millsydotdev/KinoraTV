// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {MemoryRouter,Route,Routes} from 'react-router-dom'
import {ToastProvider} from '../components/Toast'
import {AddSource} from '../screens/Sources'
import {LiveTV} from '../screens/LiveTV'
import {issueChannelTuneRoute} from '../lib/channelTuneRoute'
import {restoreSource} from './playlists'
import {StoreProvider,useStore} from './store'
import {ProfileProvider,useProfiles} from './profiles'
import {seedProfileRegistryFixture} from './profileRegistry.fixture'
import {loadStalkerVodItems,retainOwnedStalkerSources} from '../lib/stalker'
import {IngestError,parseOwnedStalkerSourceReceipt,type OwnedStalkerSourceReceipt,type SavedSourceWriteLease,type SavedState} from '../lib/native'

const native=vi.hoisted(()=>({
  inNativeShell:vi.fn(()=>true),loadSources:vi.fn(),saveSources:vi.fn(),fetchPlaylist:vi.fn(),
  getOwnedStalkerStatus:vi.fn(),refreshOwnedStalkerSource:vi.fn(),addOwnedStalkerSource:vi.fn(),
  reconnectLegacyStalkerSource:vi.fn(),cancelSetupFetch:vi.fn(),openStream:vi.fn(),closeStream:vi.fn(),
}))
vi.mock('../lib/native',async(original)=>({...await original<typeof import('../lib/native')>(),...native}))
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

const receipt=(id:string,publication:number,name=id):OwnedStalkerSourceReceipt=>({
  source:{id,name,origin:'url',url:'https://portal.example/c',label:'Stalker Portal',addedAt:1,lastSuccess:publication+10,skipped:0,duplicates:0,
    channels:[{key:'stalker-live:7',tvgId:`stalker:${id}/7`,name:`Live ${id}`,group:'Fixture',chno:1,broadcastRole:'channel'}]},
  catalogue:{ownerId:id,publication,name,genres:[{id:'g',title:'Fixture',alias:'Fixture'}],
    channels:[{id:'7',number:1,name:`Live ${id}`,genreId:'g',hasLogo:false}],vod:[{id:'7',name:`VOD ${id}`,hasPoster:false,year:null,categoryId:null}]}
})
let durable:SavedState
let active:Map<string,number>
let store:ReturnType<typeof useStore>
let root:ReturnType<typeof createRoot>
let host:HTMLDivElement
let clock=100
function Consumer(){store=useStore();return null}
function checkAdmission(lease:SavedSourceWriteLease,admission:()=>boolean){
  expect(typeof lease.release).toBe('function')
  expect(lease.ready).toBeInstanceOf(Promise)
  if(!admission())throw new IngestError('busy','Stalker refresh was not submitted because its originating owner changed.')
}
function put(id:string,name?:string){
  const value=receipt(id,++clock,name??durable.sources.find(row=>row.id===id)?.name??id)
  durable={...durable,sources:[...durable.sources.filter(row=>row.id!==id),value.source]}
  active.set(id,value.catalogue.publication)
  return value
}
async function mount(path="/fixture"){
  host=document.body.appendChild(document.createElement('div'))
  root=createRoot(host)
  await act(async()=>{root.render(<MemoryRouter initialEntries={[path]}><StoreProvider><ToastProvider><Consumer/><Routes><Route path="/sources/add" element={<AddSource/>}/><Route path="/sources" element={<div>Sources ready</div>}/><Route path="/fixture" element={null}/><Route path="/live" element={<LiveTV/>}/></Routes></ToastProvider></StoreProvider></MemoryRouter>)})
}
beforeEach(()=>{
  localStorage.clear()
  retainOwnedStalkerSources([])
  vi.clearAllMocks()
  durable={sources:[],guides:[],mappings:[],xtreamSources:[]}
  active=new Map()
  native.loadSources.mockImplementation(async()=>({...structuredClone(durable),notice:null}))
  native.saveSources.mockImplementation(async(saved:SavedState)=>{durable=structuredClone(saved);for(const id of active.keys())if(!durable.sources.some(row=>row.id===id))active.delete(id)})
  native.getOwnedStalkerStatus.mockImplementation(async(id:string)=>active.has(id)?{status:'ready',publication:active.get(id)}:{status:'saved'})
  native.refreshOwnedStalkerSource.mockImplementation(async(id:string,_operationId:string,lease:SavedSourceWriteLease,admission:()=>boolean)=>{await lease.ready;checkAdmission(lease,admission);return put(id)})
  native.addOwnedStalkerSource.mockImplementation(async(id:string,_url:string,_mac:string,name:string)=>put(id,name))
  native.reconnectLegacyStalkerSource.mockImplementation(async(id:string)=>put(id))
  native.openStream.mockResolvedValue({url:`kstream://localhost/${'1'.repeat(32)}`,session:1,format:'direct'})
  native.closeStream.mockResolvedValue(undefined)
})
afterEach(async()=>{
  if(root)await act(async()=>root.unmount())
  host?.remove()
  retainOwnedStalkerSources([])
  localStorage.clear()
})
describe('Stalker exact saved Source caller integration (mock transport)',()=>{
  it('keeps an explicit cold Guide route pending until its exact owner publication arrives',async()=>{
    const a='pl-stalker-cold-route-a',b='pl-stalker-cold-route-b'
    durable.sources=[receipt(a,1).source,receipt(b,2).source]
    let release!:()=>void
    const held=new Promise<void>(resolve=>{release=resolve})
    native.refreshOwnedStalkerSource.mockImplementation(async(id:string,_operationId:string,lease:SavedSourceWriteLease,admission:()=>boolean)=>{
      await lease.ready;checkAdmission(lease,admission)
      if(id===a)await held
      return put(id)
    })
    const channel=restoreSource(durable.sources[0]!).channels[0]!
    await mount(`/live?channel=${encodeURIComponent(channel.id)}`)
    await vi.waitFor(()=>expect(store.playlists.some(row=>row.id===a)).toBe(true))
    expect(native.openStream).not.toHaveBeenCalled()
    await act(async()=>{release();await held})
    await vi.waitFor(()=>expect(native.openStream).toHaveBeenCalledTimes(1))
    expect(native.openStream).toHaveBeenCalledWith(`stalker-owned://${a}/live/7?publication=${active.get(a)}`)
    await vi.waitFor(()=>expect(store.playlists.filter(row=>row.status==='parsed')).toHaveLength(2))
    expect(native.openStream).toHaveBeenCalledTimes(1)
    expect(native.openStream).not.toHaveBeenCalledWith(`stalker-owned://${b}/live/7?publication=${active.get(b)}`)
  })
  it.each(['current','hub preview','profile ABA','superseded','reassigned'])('holds a manual cold Guide tune only for its original publication (%s)',async mode=>{
    const id='pl-stalker-manual-'+mode.replace(' ','-').toLowerCase()
    durable.sources=[receipt(id,1).source]
    let release!:()=>void
    const held=new Promise<void>(resolve=>{release=resolve})
    native.refreshOwnedStalkerSource.mockImplementation(async(sourceId:string,_operationId:string,lease:SavedSourceWriteLease,admission:()=>boolean)=>{
      await lease.ready;checkAdmission(lease,admission)
      await held
      const refreshed=put(sourceId)
      if(mode==='reassigned'){
        // Same channel number and portal, but its current raw stream now belongs to item 8.
        refreshed.source.channels[0]!.key='stalker-live:8'
        refreshed.source.channels[0]!.tvgId=`stalker:${sourceId}/8`
        refreshed.catalogue.channels[0]!.id='8'
      }
      return parseOwnedStalkerSourceReceipt(refreshed,sourceId)
    })
    const route = mode === 'hub preview'
      ? '/live?' + new URLSearchParams({ channel: restoreSource(durable.sources[0]!).channels[0]!.id, fromPlayer: '1' })
      : '/live'
    let profiles!:ReturnType<typeof useProfiles>
    function Probe(){profiles=useProfiles();return <Consumer/>}
    seedProfileRegistryFixture('guest')
    host=document.body.appendChild(document.createElement('div'))
    root=createRoot(host)
    try{
      await act(async()=>root.render(<MemoryRouter initialEntries={[route]}>
        <ProfileProvider><StoreProvider><ToastProvider><Probe/><LiveTV/></ToastProvider></StoreProvider></ProfileProvider>
      </MemoryRouter>))
      await vi.waitFor(()=>expect(native.refreshOwnedStalkerSource).toHaveBeenCalledTimes(1))
      const tune=host.querySelector<HTMLButtonElement>('.guide-channel-tune')!
      expect(tune.getAttribute('aria-label')).toContain(id)
      if (mode === 'hub preview') {
        expect(host.textContent).not.toContain('Return to Player')
        expect(native.openStream).not.toHaveBeenCalled()
      }
      await act(async()=>tune.click())
      expect(host.textContent).toContain('Waiting for this Stalker source')
      expect(native.openStream).not.toHaveBeenCalled()
      if(mode==='profile ABA')await act(async()=>{
        profiles.switchProfile('guest')
        expect(profiles.getProfileOwnershipSnapshot()?.profileId).toBe('guest')
        profiles.switchProfile('default')
      })
      if(mode==='superseded')issueChannelTuneRoute(()=>undefined)
      await act(async()=>{release();await held})
      await vi.waitFor(()=>expect(store.playlists.find(row=>row.id===id)?.status).toBe('parsed'))
      expect(active.has(id)).toBe(true)
      const expected=`stalker-owned://${id}/live/${mode==='reassigned'?'8':'7'}?publication=${active.get(id)}`
      expect(store.playlists.find(row=>row.id===id)?.channels[0]?.streamUrl).toBe(expected)
      if(mode!=='current' && mode!=='hub preview'){
        expect(native.openStream).not.toHaveBeenCalled()
        await act(async()=>host.querySelector<HTMLButtonElement>('.guide-channel-tune')!.click())
      }
      expect(native.openStream).toHaveBeenCalledExactlyOnceWith(expected)
    }finally{release()}
  })
  it('retires a pending cold Guide tune after a same-turn profile ABA before native publication',async()=>{
    const id='pl-stalker-cold-route-profile'
    durable.sources=[receipt(id,1).source]
    let release!:()=>void
    const held=new Promise<void>(resolve=>{release=resolve})
    native.refreshOwnedStalkerSource.mockImplementation(async(sourceId:string,_operationId:string,lease:SavedSourceWriteLease,admission:()=>boolean)=>{
      await lease.ready;checkAdmission(lease,admission)
      await held
      return put(sourceId)
    })
    const channel=restoreSource(durable.sources[0]!).channels[0]!
    let profiles!:ReturnType<typeof useProfiles>
    function Probe(){profiles=useProfiles();return <Consumer/>}
    seedProfileRegistryFixture('guest')
    host=document.body.appendChild(document.createElement('div'))
    root=createRoot(host)
    try{
      await act(async()=>root.render(<MemoryRouter initialEntries={['/live?channel='+encodeURIComponent(channel.id)]}>
        <ProfileProvider><StoreProvider><ToastProvider><Probe/><LiveTV/></ToastProvider></StoreProvider></ProfileProvider>
      </MemoryRouter>))
      await vi.waitFor(()=>expect(native.refreshOwnedStalkerSource).toHaveBeenCalledTimes(1))
      expect(store.playlists.some(row=>row.id===id)).toBe(true)
      expect(native.openStream).not.toHaveBeenCalled()
      const epoch=profiles.getProfileOwnershipSnapshot()!.epoch
      await act(async()=>{
        profiles.switchProfile('guest')
        expect(profiles.getProfileOwnershipSnapshot()?.profileId).toBe('guest')
        profiles.switchProfile('default')
      })
      expect(profiles.activeProfile.id).toBe('default')
      expect(profiles.getProfileOwnershipSnapshot()?.epoch).toBeGreaterThan(epoch)
      await act(async()=>{release();await held})
      await vi.waitFor(()=>expect(store.playlists.find(row=>row.id===id)?.status).toBe('parsed'))
      expect(active.has(id)).toBe(true)
      expect(native.openStream).not.toHaveBeenCalled()
    }finally{release()}
  })
  it('cold restores two identical portal URLs by source ID, keeps failed refresh and removes only acknowledged owner',async()=>{
    const a='pl-stalker-cold-a',b='pl-stalker-cold-b'
    durable.sources=[receipt(a,1).source,receipt(b,2).source]
    localStorage.setItem('kinora.stalker.portals.v1',JSON.stringify([{portalUrl:'https://portal.example/c',mac:'00:00:00:00:00:09'}]))
    await mount()
    await vi.waitFor(()=>expect(store.playlists.filter(row=>row.status==='parsed')).toHaveLength(2))
    expect(native.fetchPlaylist).not.toHaveBeenCalled()
    expect(native.refreshOwnedStalkerSource.mock.calls.map(args=>args[0])).toEqual([a,b])
    expect(native.refreshOwnedStalkerSource.mock.calls.every(args=>args.length===4&&typeof args[1]==='string'&&/^stalker-[a-z0-9-]{1,64}$/.test(args[1])&&typeof args[2].release==='function'&&typeof args[3]==='function')).toBe(true)
    expect(new Set(native.refreshOwnedStalkerSource.mock.calls.map(args=>args[1])).size).toBe(2)
    expect(store.playlists.find(row=>row.id===a)?.channels[0]?.streamUrl).toBe(`stalker-owned://${a}/live/7?publication=${active.get(a)}`)
    expect(loadStalkerVodItems().map(row=>row.id)).toEqual([`stalker-vod-${a}.37`,`stalker-vod-${b}.37`])
    native.refreshOwnedStalkerSource.mockImplementationOnce(async(_id:string,_op:string,lease:SavedSourceWriteLease,admission:()=>boolean)=>{await lease.ready;checkAdmission(lease,admission);throw new Error('Second page refused.')})
    await act(async()=>{expect((await store.refreshPlaylist(store.playlists.find(row=>row.id===a)!)).ok).toBe(false)})
    expect(loadStalkerVodItems()).toHaveLength(2)
    expect(store.playlists.find(row=>row.id===a)?.channels[0]?.streamUrl).toBe(`stalker-owned://${a}/live/7?publication=${active.get(a)}`)
    let removal!:Promise<unknown>
    await act(async()=>{removal=store.removePlaylist(a)})
    await act(async()=>{expect(await removal).toBe('saved')})
    expect(loadStalkerVodItems().map(row=>row.id)).toEqual([`stalker-vod-${b}.37`])
    expect(durable.sources.map(row=>row.id)).toEqual([b])
    expect(localStorage.getItem('kinora.stalker.portals.v1')).toContain('00:00:00:00:00:09')
  })
  it('uses the exact native cancellation operation and keeps the old publication until a terminal typed cancellation',async()=>{
    const id='pl-stalker-cancel'
    durable.sources=[receipt(id,1).source]
    await mount()
    await vi.waitFor(()=>expect(store.playlists[0]?.status).toBe('parsed'))
    const publication=active.get(id)
    const prior=structuredClone(durable)
    let terminate!:(reason:unknown)=>void
    native.refreshOwnedStalkerSource.mockImplementationOnce(async(_id:string,_op:string,lease:SavedSourceWriteLease,admission:()=>boolean)=>{
      await lease.ready;checkAdmission(lease,admission)
      return new Promise((_resolve,reject)=>{terminate=reject})
    })
    native.cancelSetupFetch.mockResolvedValueOnce(true)
    let result!:ReturnType<typeof store.refreshPlaylist>
    await act(async()=>{result=store.refreshPlaylist(store.playlists[0]!)})
    await vi.waitFor(()=>expect(typeof terminate).toBe('function'))
    const call=native.refreshOwnedStalkerSource.mock.calls.at(-1)!
    expect(call[0]).toBe(id)
    expect(call[1]).toMatch(/^stalker-[a-z0-9-]{1,64}$/)
    expect(call[1]).not.toBe(native.refreshOwnedStalkerSource.mock.calls[0]![1])
    const op=store.playlists[0]!.op
    await act(async()=>expect(store.cancelStalkerRefresh(id,op)).resolves.toBe(true))
    expect(native.cancelSetupFetch).toHaveBeenCalledExactlyOnceWith(call[1])
    expect(store.playlists[0]?.status).toBe('importing')
    expect(active.get(id)).toBe(publication)
    await act(async()=>{terminate(new IngestError('cancelled','Authored native cancellation.'));await expect(result).resolves.toMatchObject({ok:false,cancelled:true})})
    expect(store.playlists[0]).toMatchObject({status:'parsed',error:'Refresh cancelled'})
    expect(active.get(id)).toBe(publication)
    expect(durable).toEqual(prior)
    expect(loadStalkerVodItems().map(row=>row.id)).toEqual([`stalker-vod-${id}.37`])
  })
  it('Source wizard does not claim a verified preview or save a MAC before explicit Add Source',async()=>{
    await mount('/sources/add?kind=stalker')
    const input=async(label:string,value:string)=>{
      const field=[...host.querySelectorAll('label')].find(row=>row.textContent?.includes(label))?.querySelector('input')
      expect(field).toBeTruthy()
      await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field,value);field!.dispatchEvent(new Event('input',{bubbles:true}))})
    }
    const click=async(label:string)=>{
      const button=[...host.querySelectorAll('button')].find(row=>row.textContent?.trim()===label)
      expect(button).toBeTruthy()
      await act(async()=>{button!.click()})
    }
    await input('Stalker portal address','https://portal.example/c')
    await input('Device MAC address','00:00:00:00:00:05')
    await click('Continue')
    expect(host.textContent).toContain('Ready to check the portal')
    expect(native.addOwnedStalkerSource).not.toHaveBeenCalled()
    await click('Continue')
    expect(host.textContent).toContain('Not yet verified or saved')
    expect(native.addOwnedStalkerSource).not.toHaveBeenCalled()
    await click('Add Source')
    await vi.waitFor(()=>expect(store.playlists).toHaveLength(1))
    expect(native.addOwnedStalkerSource).toHaveBeenCalledTimes(1)
    const call=native.addOwnedStalkerSource.mock.calls[0]; if(!call) throw new Error('Missing add call'); const [owner,url,mac]=call
    expect(owner).toMatch(/^pl-/)
    expect(url).toBe('https://portal.example/c')
    expect(mac).toBe('00:00:00:00:00:05')
    expect(store.playlists[0]?.id).toBe(owner)
    expect(localStorage.getItem('kinora.stalker.portals.v1')).toBeNull()
  })
  it('requires explicit legacy reconnect and never obtains its MAC from a historical portal',async()=>{
    const id='pl-stalker-legacy'
    durable.sources=[receipt(id,1).source]
    native.getOwnedStalkerStatus.mockImplementation(async(owner:string)=>active.has(owner)?{status:'ready',publication:active.get(owner)}:{status:'reconnect-required'})
    await mount()
    await vi.waitFor(()=>expect(store.playlists[0]?.status).toBe('failed'))
    expect(native.refreshOwnedStalkerSource).not.toHaveBeenCalled()
    expect(loadStalkerVodItems()).toHaveLength(0)
    await act(async()=>{await store.reconnectStalkerSource(id,'00:00:00:00:00:04','stalker-explicit-legacy')})
    expect(native.reconnectLegacyStalkerSource).toHaveBeenCalledWith(id,'00:00:00:00:00:04','stalker-explicit-legacy',expect.anything())
    expect(loadStalkerVodItems().map(row=>row.id)).toEqual([`stalker-vod-${id}.37`])
    expect(durable.sources).toHaveLength(1)
  })
})
