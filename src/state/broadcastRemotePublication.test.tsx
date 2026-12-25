// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProfileProvider } from './profiles'
import { StoreProvider, useStore } from './store'
import { createSource, toSaved } from './playlists'
import type { PlaylistChannel, PlaylistReport, RemoteChannelOwner, RemoteOwnedChannel, RemoteOwnedChannelReceipt, RemoteSourceSummary, SavedState, StorageNotice } from '../lib/native'

const native = vi.hoisted(() => ({
  inNativeShell: vi.fn(() => true),
  loadSources: vi.fn(),
  saveSources: vi.fn(async()=>{}),
  fetchPlaylist: vi.fn(),
  updateRemoteOwnedChannels: vi.fn(async(_owners:RemoteChannelOwner[],rows:RemoteOwnedChannel[],_sources:RemoteSourceSummary[]):Promise<RemoteOwnedChannelReceipt|null>=>({
    published:rows.length,retainedPending:0,omittedReady:0,retiredLegacyUnowned:0,
  })),
  isXtreamConnected: vi.fn(async()=>true),
  loadXtreamCatalogue: vi.fn(),
  updateRemoteSources: vi.fn(async(_sources:RemoteSourceSummary[])=>true),
}))
vi.mock('../lib/native',async original=>({...await original<typeof import('../lib/native')>(),...native}))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=true

type SavedReceipt=SavedState&{notice:StorageNotice|null}
const report=(role:'channel'|'radio'|'unknown'):PlaylistReport=>{
  const entry:PlaylistChannel={key:role==='channel'?'id:fixture':'radio:id:fixture',tvgId:'fixture',name:'Authored '+role,
    group:'Fixture',logo:null,language:null,country:null,chno:null,broadcastRole:role,
    streamUrl:'https://owned.example.test/'+role+'?token=authored-only',streamDisplay:'https://owned.example.test/…'}
  return {channels:[entry],host:'owned.example.test',skipped:0,duplicates:0,warnings:[]}
}
const source=createSource('pl-237-broadcast',{name:'Owned station source',origin:'url',url:'https://owned.example.test/list',label:'Owned URL'},report('channel'),1)
const receipt:SavedReceipt={sources:[toSaved(source)],guides:[],mappings:[],xtreamSources:[],notice:null}
const deferred=<T,>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return {promise,resolve}}
function Probe({onStore}:{onStore:(s:ReturnType<typeof useStore>)=>void}){onStore(useStore());return null}

describe('source-owned native remote broadcast empty replacement',()=>{
  let host:HTMLDivElement,root:ReturnType<typeof createRoot>,store:ReturnType<typeof useStore>
  beforeEach(()=>{
    localStorage.clear()
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    native.inNativeShell.mockReturnValue(true)
    native.loadSources.mockReset();native.fetchPlaylist.mockReset();native.saveSources.mockClear()
    native.updateRemoteOwnedChannels.mockClear();native.updateRemoteSources.mockClear();native.loadXtreamCatalogue.mockReset()
    host=document.createElement('div');document.body.append(host);root=createRoot(host)
  })
  afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks()})
  const render=()=>act(async()=>root.render(<ProfileProvider><StoreProvider initialDemo={false}><Probe onStore={s=>{store=s}}/></StoreProvider></ProfileProvider>))
  const flush=()=>act(async()=>{await Promise.resolve()})
  it.each(['radio','unknown'] as const)('never clears on unverified startup, then retires final TV and final owner when reclassified as %s',async role=>{
    const startup=deferred<SavedReceipt>()
    native.loadSources.mockReturnValueOnce(startup.promise)
    native.fetchPlaylist.mockResolvedValueOnce(report('channel'))
    await render()
    expect(native.updateRemoteOwnedChannels).not.toHaveBeenCalled()
    expect(native.updateRemoteSources).not.toHaveBeenCalled()
    await act(async()=>startup.resolve(receipt)); await flush()
    expect(store.restored).toBe(true)
    expect(native.updateRemoteOwnedChannels).toHaveBeenLastCalledWith([{id:source.id,kind:'playlist',pending:false}],[expect.objectContaining({ownerId:source.id,role:'channel',channel:expect.objectContaining({name:'Authored channel'})})],[expect.objectContaining({id:source.id,channelCount:1})])
    expect(native.updateRemoteSources).not.toHaveBeenCalled()
    native.fetchPlaylist.mockResolvedValueOnce(report(role))
    await act(async()=>{expect((await store.refreshPlaylist(store.playlists[0]!)).ok).toBe(true)})
    await flush()
    expect(native.updateRemoteOwnedChannels).toHaveBeenLastCalledWith([{id:source.id,kind:'playlist',pending:false}],[],[expect.objectContaining({id:source.id,channelCount:0})])
    expect(native.updateRemoteSources).not.toHaveBeenCalled()
    expect(JSON.stringify(native.updateRemoteOwnedChannels.mock.calls)).not.toContain('/'+role+'?token')
    let removed!:ReturnType<typeof store.removePlaylist>
    await act(async()=>{removed=store.removePlaylist(source.id)})
    await flush()
    expect(await removed).toBe('saved')
    expect(native.updateRemoteOwnedChannels).toHaveBeenLastCalledWith([],[],[])
    expect(native.updateRemoteSources).not.toHaveBeenCalled()
  })
  it('reports an unconfirmed atomic publication and retries the exact current owner without split writes',async()=>{
    native.loadSources.mockResolvedValueOnce(receipt)
    native.fetchPlaylist.mockResolvedValueOnce(report('channel'))
    await render();await flush()
    const count=native.updateRemoteOwnedChannels.mock.calls.length
    native.updateRemoteOwnedChannels.mockResolvedValue(null)
    native.fetchPlaylist.mockResolvedValueOnce(report('radio'))
    try{
      await act(async()=>{expect((await store.refreshPlaylist(store.playlists[0]!)).ok).toBe(true)})
      await flush()
      expect(store.remoteBroadcastSync).toBe('failed')
      expect(native.updateRemoteOwnedChannels.mock.calls.length).toBeGreaterThan(count)
      expect(native.updateRemoteSources).not.toHaveBeenCalled()
      native.updateRemoteOwnedChannels.mockImplementation(async(_owners,rows)=>({
        published:rows.length,retainedPending:0,omittedReady:0,retiredLegacyUnowned:0,
      }))
      await act(async()=>store.retryRemoteBroadcast());await flush()
      expect(store.remoteBroadcastSync).toBe('ready')
      expect(native.updateRemoteOwnedChannels).toHaveBeenLastCalledWith([{id:source.id,kind:'playlist',pending:false}],[],[expect.objectContaining({id:source.id,channelCount:0})])
      expect(native.updateRemoteSources).not.toHaveBeenCalled()
    }finally{
      native.updateRemoteOwnedChannels.mockImplementation(async(_owners,rows)=>({
        published:rows.length,retainedPending:0,omittedReady:0,retiredLegacyUnowned:0,
      }))
    }
  })
  it('retires prior publication status when the native gate closes, and ignores late receipt or stale Retry',async()=>{
    const delayed=deferred<RemoteOwnedChannelReceipt|null>()
    native.updateRemoteOwnedChannels.mockReturnValueOnce(delayed.promise)
    // Native wrapper returns null when the shell is absent, including any
    // restoration effect that is legitimately re-entered after gate retirement.
    native.loadSources.mockImplementation(async()=>native.inNativeShell()?receipt:null)
    native.fetchPlaylist.mockResolvedValueOnce(report('channel'))
    await render();await flush()
    expect(store.remoteBroadcastSync).toBe('pending')
    const staleRetry=store.retryRemoteBroadcast
    const callCount=native.updateRemoteOwnedChannels.mock.calls.length
    native.inNativeShell.mockReturnValue(false)
    await render();await flush()
    expect(store.remoteBroadcastSync).toBe('idle')
    await act(async()=>delayed.resolve(null));await flush()
    expect(store.remoteBroadcastSync).toBe('idle')
    await act(async()=>staleRetry());await flush()
    expect(native.updateRemoteOwnedChannels.mock.calls.length).toBe(callCount)
  })
  it('keeps remote cache untouched if source restoration is unreadable',async()=>{
    native.loadSources.mockResolvedValueOnce({...receipt,sources:[],notice:'unreadable'})
    await render();await flush()
    expect(store.restored).toBe(true)
    expect(native.updateRemoteOwnedChannels).not.toHaveBeenCalled()
    expect(native.updateRemoteSources).not.toHaveBeenCalled()
  })
  it('runs replacement after an older native channel publication finishes; skips retired source receipt',async()=>{
    const old=deferred<RemoteOwnedChannelReceipt|null>()
    native.updateRemoteOwnedChannels.mockReturnValueOnce(old.promise)
    native.loadSources.mockResolvedValueOnce(receipt)
    native.fetchPlaylist.mockResolvedValueOnce(report('channel'))
    await render();await flush()
    expect(native.updateRemoteOwnedChannels).toHaveBeenCalledTimes(1)
    native.fetchPlaylist.mockResolvedValueOnce(report('radio'))
    await act(async()=>{expect((await store.refreshPlaylist(store.playlists[0]!)).ok).toBe(true)})
    expect(native.updateRemoteOwnedChannels).toHaveBeenCalledTimes(1)
    expect(native.updateRemoteSources).not.toHaveBeenCalled()
    await act(async()=>old.resolve({published:1,retainedPending:0,omittedReady:0,retiredLegacyUnowned:0}));await flush()
    expect(native.updateRemoteOwnedChannels).toHaveBeenLastCalledWith([{id:source.id,kind:'playlist',pending:false}],[],[expect.objectContaining({id:source.id,channelCount:0})])
    expect(native.updateRemoteSources).not.toHaveBeenCalled()
    expect(native.updateRemoteOwnedChannels.mock.calls.map(([,rows])=>rows.length)).toEqual([1,0])
  })
  it('publishes ready M3U retirement while a separately owned Xtream read remains unresolved',async()=>{
    const peer={id:'xt-peer',name:'Independent provider',addedAt:1,lastSuccess:1,movies:0,series:0,liveChannels:1,hasLive:true,enabled:true}
    const pending=deferred<null>()
    native.loadSources.mockResolvedValueOnce({...receipt,xtreamSources:[peer]})
    native.loadXtreamCatalogue.mockReturnValueOnce(pending.promise)
    native.fetchPlaylist.mockResolvedValueOnce(report('channel'))
    try{
      await render();await flush()
      expect(native.loadXtreamCatalogue).toHaveBeenCalledWith(peer.id)
      const owner={id:source.id,kind:'playlist',pending:false},unresolved={id:peer.id,kind:'xtream',pending:true}
      expect(native.updateRemoteOwnedChannels).toHaveBeenLastCalledWith([owner,unresolved],[expect.objectContaining({ownerId:source.id})],[expect.objectContaining({id:source.id,channelCount:1})])
      native.fetchPlaylist.mockResolvedValueOnce(report('radio'))
      await act(async()=>{expect((await store.refreshPlaylist(store.playlists[0]!)).ok).toBe(true)})
      await flush()
      expect(native.updateRemoteOwnedChannels).toHaveBeenLastCalledWith([owner,unresolved],[],[expect.objectContaining({id:source.id,channelCount:0})])
      let removed!:ReturnType<typeof store.removePlaylist>
      await act(async()=>{removed=store.removePlaylist(source.id)});await flush()
      expect(await removed).toBe('saved')
      expect(native.updateRemoteOwnedChannels).toHaveBeenLastCalledWith([unresolved],[],[])
    }finally{await act(async()=>pending.resolve(null))}
  })

})
