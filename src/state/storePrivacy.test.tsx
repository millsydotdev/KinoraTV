// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { createSource } from './playlists'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProfileProvider, useProfiles } from './profiles'
import { StoreProvider, useStore } from './store'
import { guardedFactoryLibraryErase } from './factoryLibraryErase'
import type { RemoteChannelSummary, RemoteMediaItem } from '../lib/native'
import { deriveChannelBadges } from '../lib/qualityBadges'

const native = vi.hoisted(() => ({
  isTauri: vi.fn(() => false),
  clearTraktCredentialsVault: vi.fn(async () => true),
  retireClientSyncProfile: vi.fn<(id: string, createdAt: number) => Promise<boolean>>(),
  updateRemoteLibrary: vi.fn(async () => true),
  bindRemoteMediaOwner: vi.fn<(owner: string | null) => Promise<number | null>>(),
  updateRemoteMedia: vi.fn(async (_items: RemoteMediaItem[], _generation: number | null) => true),
}))
const sync = vi.hoisted(() => ({
  state: {
    status: 'disconnected' as 'disconnected' | 'connected', serverUrl: null, authToken: null, tlsFingerprint: null,
    serverInfo: null, lastSyncTime: null, error: null, sources: [], channels: [] as RemoteChannelSummary[], epg: [], media: [] as RemoteMediaItem[],
    library: { favourites: ['movie:remote-only'], watchlist: [], watchProgress: [] },
  },
  liveState: {status:'disconnected' as 'disconnected'|'connected',library:null as null|{favourites:string[];watchlist:string[];watchProgress:never[]}},
  toggleLibraryItem: vi.fn(async () => true),
  syncWatchProgress: vi.fn(async () => true),
  removeWatchProgress: vi.fn(async () => true),
}))
vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  isTauri: native.isTauri,
  clearTraktCredentialsVault: native.clearTraktCredentialsVault,
  retireClientSyncProfile: native.retireClientSyncProfile,
  updateRemoteLibrary: native.updateRemoteLibrary,
  bindRemoteMediaOwner: native.bindRemoteMediaOwner,
  updateRemoteMedia: native.updateRemoteMedia,
}))
vi.mock('../lib/clientSync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/clientSync')>()),
  clientSyncManager: {
    getCastPairingRevision: () => 0,
    getState: () => ({ ...sync.liveState, serverUrl: null, authToken: null }),
    subscribe: () => () => {},
    connect: vi.fn(async () => false),
  },
  useClientSync: () => ({
    ...sync.state,
    pairWithServer: vi.fn(async () => false), connect: vi.fn(async () => false), disconnect: vi.fn(), syncAll: vi.fn(async () => {}),
    syncWatchProgress: sync.syncWatchProgress, removeWatchProgress: sync.removeWatchProgress,
    toggleLibraryItem: sync.toggleLibraryItem, castMedia: vi.fn(async () => false), resolveStreamUrl: vi.fn(async () => null),
    openServerMediaStream: vi.fn(async () => null), fetchServerArtwork: vi.fn(async () => null),
  }),
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('sample activity privacy', () => {
  let mount: HTMLDivElement
  let root: Root
  let currentStore: ReturnType<typeof useStore> | null

  beforeEach(() => {
    localStorage.clear()
    // These privacy tests own primary/guest profiles explicitly; a missing
    // registry or active marker is now an unavailable owner, not a fixture default.
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([
      {id:'default',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
      {id:'guest',name:'Guest',avatarColor:'#10b981',avatarIcon:'heart',isKids:false,createdAt:2},
    ]))
    localStorage.setItem('kinora.active_profile.v1','default')
    native.updateRemoteLibrary.mockClear()
    native.isTauri.mockReturnValue(false)
    native.retireClientSyncProfile.mockReset().mockResolvedValue(true)
    let generation = 0
    native.bindRemoteMediaOwner.mockReset().mockImplementation(async owner => owner ? ++generation : 0)
    native.updateRemoteMedia.mockClear()
    sync.state.status = 'disconnected'
    sync.liveState.status='disconnected';sync.liveState.library=null
    sync.state.channels = []
    sync.state.media=[]
    sync.toggleLibraryItem.mockClear()
    sync.syncWatchProgress.mockClear()
    sync.removeWatchProgress.mockClear()
    currentStore = null
    mount = document.createElement('div')
    document.body.append(mount)
    root = createRoot(mount)
  })

  afterEach(() => {
    act(() => root.unmount())
    mount.remove()
  })

  it('preserves an exact ready receipt identity for repeated no-op playback history', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([{id:'default',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    const raw=JSON.stringify({history:[{ref:'movie:nosferatu',at:1}]})
    localStorage.setItem('kinora.library.v2',raw)
    let renders=0
    await act(async()=>root.render(<ProfileProvider><StoreProvider initialDemo={false}><Probe onStore={store=>{currentStore=store;renders++}}/></StoreProvider></ProfileProvider>))
    const before=currentStore!.library
    const count=renders
    await act(async()=>{ expect(currentStore!.recordView('movie:nosferatu')).toBe(true);expect(currentStore!.recordView('movie:nosferatu')).toBe(true) })
    expect(currentStore!.library).toBe(before)
    expect(renders).toBe(count)
    expect(localStorage.getItem('kinora.library.v2')).toBe(raw)
  })

  it.each(['','{broken','{"watchlist":[5]}','{"unknown":"schema"}'])('keeps an unreadable profile library locked without touching its bytes or publishing empty fallbacks (%s)',async raw=>{
    const key='kinora.library.v2', legacy='{"watchlist":["movie:sintel"]}',peer='{"watchlist":["movie:peer"]}'
    localStorage.setItem(key,raw)
    localStorage.setItem('kinora.library.v1',legacy)
    localStorage.setItem(key+'.guest',peer)
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([
      {id:'default',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
      {id:'guest',name:'Guest',avatarColor:'#123456',avatarIcon:'heart',isKids:false,createdAt:2},
    ]))
    let changeProfile:ReturnType<typeof useProfiles>['switchProfile']|undefined
    const ProfileProbe=()=>{changeProfile=useProfiles().switchProfile;return null}
    const storage=vi.spyOn(localStorage,'setItem')
    try {
      await act(async()=>root.render(<ProfileProvider><ProfileProbe/><StoreProvider><Probe onStore={store=>{currentStore=store}}/></StoreProvider></ProfileProvider>))
      expect(currentStore!.libraryAccess).toBe('unavailable')
      expect(native.updateRemoteLibrary).not.toHaveBeenCalled()
      await act(async()=>{
        expect(currentStore!.setSavedMembershipChecked('watchlist','movie:new',true)).toEqual({status:'storage'})
        expect(currentStore!.setWatched(['movie:new'],true)).toBe(false)
        expect(currentStore!.setProgress('movie:new',20,60)).toBe(false)
        expect(currentStore!.removeProgress('movie:new')).toBe(false)
        expect(currentStore!.recordView('movie:new')).toBe(false)
        expect(currentStore!.toggleReminder('programme')).toBe(false)
        expect(currentStore!.addRecentSearch('term')).toBe(false)
        expect(currentStore!.createCollection('new')).toEqual({ok:false,reason:'storage'})
        expect(currentStore!.clearHistory()).toBe(false)
        expect(currentStore!.importTraktWatchedChecked([], 'default')).toBe(false)
        expect(currentStore!.resetLibrary('empty')).toBe(false)
        expect(currentStore!.readOwnedLibraryForBackup()).toBeNull()
        expect(currentStore!.importLibrary({...currentStore!.library,watchlist:['movie:new']})).toBe(false)
        expect(currentStore!.importPortableSettings({prefs:{demoMode:true},library:currentStore!.library})).toBe('rolled-back')
        window.dispatchEvent(new CustomEvent('kinora:remote_sync_progress',{detail:{itemRef:'movie:remote',position:1,duration:10}}))
        window.dispatchEvent(new CustomEvent('kinora:remote_sync_library',{detail:{watchlist:['movie:remote']}}))
      })
      expect(storage.mock.calls.some(([k])=>k===key)).toBe(false)
      expect(localStorage.getItem(key)).toBe(raw)
      expect(localStorage.getItem('kinora.library.v1')).toBe(legacy)
      expect(localStorage.getItem(key+'.guest')).toBe(peer)
      expect(native.updateRemoteLibrary).not.toHaveBeenCalled()
      const stale=currentStore!.setWatched
      await act(async()=>{ changeProfile?.('guest') })
      expect(currentStore!.libraryAccess).toBe('ready')
      expect(currentStore!.library.watchlist).toEqual(['movie:peer'])
      await act(async()=>{expect(stale(['movie:wrong'],true)).toBe(false)})
      await act(async()=>{ changeProfile?.('default') })
      expect(currentStore!.libraryAccess).toBe('unavailable')
      expect(localStorage.getItem(key+'.guest')).toBe(peer)
      // Simulate independently restored exact authoritative storage, not
      // destructive repair from a synthetic empty in-memory value.
      localStorage.setItem(key,'{"watchlist":["movie:recovered"]}')
      await act(async()=>currentStore!.retryLibraryAccess())
      expect(currentStore!.libraryAccess).toBe('ready')
      expect(currentStore!.library.watchlist).toEqual(['movie:recovered'])
      await act(async()=>expect(currentStore!.setWatched(['movie:done'],true)).toBe(true))
      expect(JSON.parse(localStorage.getItem(key)!).watched).toEqual(['movie:done'])
      expect(localStorage.getItem(key+'.guest')).toBe(peer)
      expect(localStorage.getItem('kinora.library.v1')).toBe(legacy)
    }finally{storage.mockRestore()}
  })

  it('a present valid empty profile library prevents legacy resurrection and does not write on mount',async()=>{
    const key='kinora.library.v2'
    localStorage.setItem(key,'{"watchlist":[]}')
    localStorage.setItem('kinora.library.v1','{"watchlist":["movie:sintel"]}')
    const storage=vi.spyOn(localStorage,'setItem')
    try {
      await act(async()=>root.render(<ProfileProvider><StoreProvider><Probe onStore={store=>{currentStore=store}}/></StoreProvider></ProfileProvider>))
      expect(currentStore!.libraryAccess).toBe('ready')
      expect(currentStore!.library.watchlist).toEqual([])
      expect(storage.mock.calls.some(([k])=>k===key)).toBe(false)
      expect(localStorage.getItem(key)).toBe('{"watchlist":[]}')
    }finally{storage.mockRestore()}
  })

  it('exports fresh live paired effective state but restores only the exact active local owner, preserving raw rollback under a lease',async()=>{
    const key='kinora.library.v2',prior=' { "watchlist" : ["movie:local"] } ',peer='{"watchlist":["movie:peer"]}'
    localStorage.setItem(key,prior)
    localStorage.setItem(key+'.guest',peer)
    let acquire:()=>ReturnType<ReturnType<typeof useProfiles>['acquireProfileRestoreLease']>
    const ProfileProbe=()=>{const p=useProfiles();acquire=()=>p.acquireProfileRestoreLease(p.getProfileOwnershipSnapshot());return null}
    await act(async()=>root.render(<ProfileProvider><ProfileProbe/><StoreProvider><Probe onStore={store=>{currentStore=store}}/></StoreProvider></ProfileProvider>))
    expect(currentStore!.readOwnedLibraryForBackup()?.watchlist).toEqual(['movie:local'])
    sync.liveState.status='connected';sync.liveState.library={favourites:[],watchlist:['movie:live-paired'],watchProgress:[]}
    // No rerender: a backup must consult the manager rather than the stale effective render.
    expect(currentStore!.library.watchlist).toEqual(['movie:local'])
    expect(currentStore!.readOwnedLibraryForBackup()?.watchlist).toEqual(['movie:live-paired'])
    expect(currentStore!.readOwnedLibraryForRestore()?.watchlist).toEqual(['movie:local'])
    expect(currentStore!.readRealLibraryForBackup()?.watchlist).toEqual(['movie:local'])
    const lease=acquire!()
    expect(lease).not.toBeNull()
    const before=currentStore!.readOwnedLibraryForRestore(lease!)!
    const candidate={...before,watchlist:['movie:restored']}
    try {
      await act(async()=>{
        expect(currentStore!.readBackupLibraryReceipt(lease!)).toBe(prior)
        expect(currentStore!.importLibrary(candidate,lease!)).toBe(true)
        const written=currentStore!.readBackupLibraryReceipt(lease!)
        expect(written).toBe(JSON.stringify(candidate))
        expect(currentStore!.restoreBackupLibraryReceipt(prior,written,lease!)).toBe(true)
        expect(currentStore!.readBackupLibraryReceipt(lease!)).toBe(prior)
      })
      expect(localStorage.getItem(key)).toBe(prior)
      expect(localStorage.getItem(key+'.guest')).toBe(peer)
      localStorage.setItem(key,'{"watchlist":["movie:newer"]}')
      await act(async()=>expect(currentStore!.restoreBackupLibraryReceipt(prior,JSON.stringify(candidate),lease!)).toBe(false))
      expect(localStorage.getItem(key)).toBe('{"watchlist":["movie:newer"]}')
    }finally{lease!.release()}
  })

  it('never publishes simulated sample activity through the client sync command', async () => {
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider initialDemo><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(native.updateRemoteLibrary).not.toHaveBeenCalled()
  })

  it('does not publish unsafe Xtream catalogue titles to the household remote while a child profile is active', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'child', name: 'Child', avatarColor: '#10b981', avatarIcon: 'heart', isKids: true, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'child')
    let switchProfile: ReturnType<typeof useProfiles>['switchProfile'] | undefined
    const ProfileProbe = () => { switchProfile = useProfiles().switchProfile; return null }
    await act(async () => {
      root.render(<ProfileProvider><ProfileProbe /><StoreProvider initialDemo={false}><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    const source = {
      id: 'xt-household', name: 'Household provider', enabled: true, connected: true, connectionUnknown: false,
      server: null, addedAt: 1, lastSuccess: 1, movies: 2, series: 0, liveChannels: 0,
      hasLive: false, hasVod: true, hasSeries: false, hasEpg: false, hasCatchup: false,
    }
    const entry = (id: string, name: string) => ({ id, name, categoryId: null, year: null, plot: null, extension: 'mp4', artworkKey: '' })
    await act(async () => currentStore!.addXtreamSource(source as never, { movies: [entry('safe', 'Family Film'), entry('unsafe', 'Adult Feature')], series: [] }))
    await vi.waitFor(() => expect(native.updateRemoteMedia).toHaveBeenCalled())
    const published = native.updateRemoteMedia.mock.calls.at(-1)?.[0] ?? []
    expect(published.map(item => item.title)).toEqual(['Family Film'])
    expect(published.some(item => item.title === 'Adult Feature')).toBe(false)

    const beforeAdult = native.updateRemoteMedia.mock.calls.length
    await act(async () => switchProfile?.('default'))
    await vi.waitFor(() => expect(native.updateRemoteMedia.mock.calls.length).toBeGreaterThan(beforeAdult))
    expect((native.updateRemoteMedia.mock.calls.at(-1)?.[0] ?? []).map(item => item.title)).toEqual(['Family Film', 'Adult Feature'])

    const beforeChild = native.updateRemoteMedia.mock.calls.length
    await act(async () => switchProfile?.('child'))
    await vi.waitFor(() => expect(native.updateRemoteMedia.mock.calls.length).toBeGreaterThan(beforeChild))
    expect((native.updateRemoteMedia.mock.calls.at(-1)?.[0] ?? []).map(item => item.title)).toEqual(['Family Film'])
  })

  async function mountAdultCatalogue() {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'child', name: 'Child', avatarColor: '#10b981', avatarIcon: 'heart', isKids: true, createdAt: 2 },
    ]))
    let profiles!: ReturnType<typeof useProfiles>
    function ProfileProbe() { profiles = useProfiles(); return null }
    const source = {
      id: 'xt-household', name: 'Household provider', enabled: true, connected: true, connectionUnknown: false,
      server: null, addedAt: 1, lastSuccess: 1, movies: 2, series: 0,
    }
    const movie = (id: string, name: string) => ({
      id, name, sourceId: source.id, kind: 'movie' as const, categoryId: null, year: null, plot: null, extension: 'mp4', artworkKey: '',
    })
    native.isTauri.mockReturnValue(true)
    await act(async () => root.render(<ProfileProvider><ProfileProbe /><StoreProvider initialDemo={false}
      initialXtreamSources={[source]} initialXtreamCatalogue={{ movies: [movie('safe', 'Family Film'), movie('unsafe', 'Adult Feature')] }}>
      <Probe onStore={store => { currentStore = store }} />
    </StoreProvider></ProfileProvider>))
    expect(native.bindRemoteMediaOwner).toHaveBeenLastCalledWith(JSON.stringify(['default', 1, false]))
    expect(native.updateRemoteMedia.mock.calls.at(-1)?.[0].map(item => item.title)).toEqual(['Family Film', 'Adult Feature'])
    native.bindRemoteMediaOwner.mockClear()
    native.updateRemoteMedia.mockClear()
    return () => profiles
  }

  it('keeps the adult catalogue retired throughout active deletion until the Kids fallback publishes', async () => {
    const profiles = await mountAdultCatalogue()
    let resolveCleanup!: (ok: boolean) => void
    native.retireClientSyncProfile.mockReturnValueOnce(new Promise(resolve => { resolveCleanup = resolve }))
    let result!: Promise<boolean>
    await act(async () => { result = profiles().deleteProfile('default') })
    try {
      expect(native.retireClientSyncProfile).toHaveBeenCalledWith('default', 1)
      expect(localStorage.getItem('kinora.active_profile.v1')).toBe('default')
      expect(native.bindRemoteMediaOwner.mock.calls).toEqual([[null]])
      expect(native.updateRemoteMedia).not.toHaveBeenCalled()
    } finally {
      await act(async () => { resolveCleanup(true); expect(await result).toBe(true) })
    }
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('child')
    expect(native.bindRemoteMediaOwner.mock.calls).toEqual([[null], [JSON.stringify(['child', 2, true])]])
    expect(native.updateRemoteMedia.mock.calls.map(([items, generation]) => [items.map(item => item.title), generation]))
      .toEqual([[['Family Film'], 2]])
  })

  it('rebinds the still-active owner after a cancelled Kids handoff receives retirement acknowledgement', async () => {
    const profiles = await mountAdultCatalogue()
    let acknowledge!: (receipt: number) => void
    native.bindRemoteMediaOwner.mockReturnValueOnce(new Promise(resolve => { acknowledge = resolve }))
    let current = true
    let result!: ReturnType<ReturnType<typeof useProfiles>['unlockProfile']>
    await act(async () => { result = profiles().unlockProfile('child', '', () => current) })
    try {
      expect(native.bindRemoteMediaOwner.mock.calls).toEqual([[null]])
      expect(native.updateRemoteMedia).not.toHaveBeenCalled()
    } finally {
      current = false
      await act(async () => { acknowledge(0); expect((await result).success).toBe(false) })
    }
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('default')
    expect(native.bindRemoteMediaOwner.mock.calls).toEqual([[null], [JSON.stringify(['default', 1, false])]])
    expect(native.updateRemoteMedia.mock.calls.map(([items, generation]) => [items.map(item => item.title), generation]))
      .toEqual([[['Family Film', 'Adult Feature'], 2]])
  })

  it('retires the adult projection on a Kids switch even while the provider cannot be republished', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'child', name: 'Child', avatarColor: '#10b981', avatarIcon: 'heart', isKids: true, createdAt: 2 },
    ]))
    let switchProfile!: ReturnType<typeof useProfiles>['switchProfile']
    function ProfileProbe() { switchProfile = useProfiles().switchProfile; return null }
    const pending = {
      id: 'xt-pending', name: 'Pending', enabled: true, connected: false, connectionUnknown: true,
      server: null, addedAt: 1, lastSuccess: 1, movies: 0, series: 0,
    }
    await act(async () => root.render(<ProfileProvider><ProfileProbe /><StoreProvider initialXtreamSources={[pending]}>
      <Probe onStore={store => { currentStore = store }} />
    </StoreProvider></ProfileProvider>))
    expect(native.bindRemoteMediaOwner).toHaveBeenLastCalledWith(JSON.stringify(['default', 1, false]))
    await act(async () => switchProfile('child'))
    expect(native.bindRemoteMediaOwner).toHaveBeenLastCalledWith(JSON.stringify(['child', 2, true]))
    expect(native.updateRemoteMedia).not.toHaveBeenCalled()
    await act(async () => root.render(null))
    expect(native.bindRemoteMediaOwner).toHaveBeenLastCalledWith(null)
  })

  it('publishes the new projection without waiting for an older owner to return, including A to B to A', async () => {
    let switchProfile!: ReturnType<typeof useProfiles>['switchProfile']
    function ProfileProbe() { switchProfile = useProfiles().switchProfile; return null }
    let release!: (ok: boolean) => void
    native.updateRemoteMedia.mockImplementationOnce(() => new Promise<boolean>(resolve => { release = resolve }))
    await act(async () => root.render(<ProfileProvider><ProfileProbe /><StoreProvider><Probe onStore={store => { currentStore = store }} /></StoreProvider></ProfileProvider>))
    expect(native.updateRemoteMedia).toHaveBeenLastCalledWith([], 1)
    try {
      await act(async () => switchProfile('guest'))
      expect(native.updateRemoteMedia).toHaveBeenLastCalledWith([], 2)
      await act(async () => switchProfile('default'))
      expect(native.updateRemoteMedia).toHaveBeenLastCalledWith([], 3)
    } finally {
      await act(async () => release(false))
    }
    expect(native.updateRemoteMedia.mock.calls.map(([, generation]) => generation)).toEqual([1, 2, 3])
  })

  it('does not invent HD for paired channel summaries or change their supplied ordering', async () => {
    sync.state.status = 'connected'
    sync.state.channels = [
      { id: 'paired-b', name: 'Supplied channel B', number: 42, group: 'News' },
      { id: 'paired-a', name: 'Supplied channel A HD', number: 7, group: 'News' },
    ]
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    const channels = currentStore!.channels
    expect(channels.map((c) => [c.id, c.number])).toEqual([['paired-b',42],['paired-a',7]])
    for (const channel of channels) {
      expect(channel.hd).toBe(false)
      expect(channel).not.toHaveProperty('resolution')
      expect(deriveChannelBadges(channel)).not.toContain('HD')
    }
  })


  it('maps paired artwork by original source/kind, retains missing-art titles and refuses fake series detail IPC',async()=>{
    sync.state.status='connected'
    const h='1'.repeat(24),k='2'.repeat(24)
    const row=(kind:'movie'|'series',sourceId:string):RemoteMediaItem=>({id:`${sourceId}:42`,sourceId,kind,title:`Owned ${kind}`,genres:[],artworkKey:`${sourceId}:${kind}:42:poster:${h}`,backdropKey:`${sourceId}:${kind}:42:backdrop:${k}`})
    const film=row('movie','xt-one'),show=row('series','xt-one')
    const other={...row('movie','xt-two'),artworkKey:'xt-two:movie:42',backdropKey:film.backdropKey}
    sync.state.media=[film,show,other,{...row('movie','xt-duplicate')},{...row('movie','xt-duplicate')},{...film,kind:'local',id:'old-local-item'}]
    await act(async()=>root.render(<ProfileProvider><StoreProvider><Probe onStore={store=>{currentStore=store}}/></StoreProvider></ProfileProvider>))
    expect(currentStore!.findXtreamMovie('kinora-server','xt-one:42')).toMatchObject({artworkKey:film.artworkKey,backdropArtworkKey:film.backdropKey})
    expect(currentStore!.findXtreamSeries('kinora-server','xt-one:42')).toMatchObject({artworkKey:show.artworkKey,backdropArtworkKey:show.backdropKey})
    expect(currentStore!.findXtreamMovie('kinora-server','xt-two:42')).toMatchObject({artworkKey:'',backdropArtworkKey:undefined})
    expect(currentStore!.findXtreamMovie('kinora-server','xt-duplicate:42')).toBeUndefined()
    expect(currentStore!.findXtreamMovie('kinora-server','old-local-item')).toMatchObject({artworkKey:'',backdropArtworkKey:undefined})
    await expect(currentStore!.loadXtreamSeries('kinora-server','xt-one:42')).rejects.toThrow('Series episode details are not available')
  })

  it('keeps sample history separate from connected client data and never sends sample mutations to it', async () => {
    sync.state.status = 'connected'
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider initialDemo><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    expect(currentStore?.library.favourites).not.toContain('movie:remote-only')

    await act(async () => {
      currentStore?.toggleFavourite('movie:sample')
      currentStore?.toggleWatchlist('movie:sample')
      currentStore?.setWatched(['movie:sample'], true)
      currentStore?.setProgress('movie:sample', 30, 90)
      currentStore?.removeProgress('movie:sample')
    })

    expect(sync.toggleLibraryItem).not.toHaveBeenCalled()
    expect(sync.syncWatchProgress).not.toHaveBeenCalled()
    expect(sync.removeWatchProgress).not.toHaveBeenCalled()
    expect(currentStore?.library.favourites).toContain('movie:sample')
    expect(currentStore?.library.watchlist).toContain('movie:sample')
  })

  it('checks the exact profile membership write before changing state and keeps other owners intact', async () => {
    const key = 'kinora.library.v2'
    const guestKey = key + '.guest'
    const ref = 'movie:sintel'
    localStorage.setItem(key, JSON.stringify({ watchlist: ['movie:one'], favourites: ['movie:two'] }))
    localStorage.setItem(guestKey, JSON.stringify({ watchlist: [ref], favourites: [ref] }))
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    const baseline = localStorage.getItem(key)
    const peer = localStorage.getItem(guestKey)
    const originalSetItem = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation((k,v) => {
      if (k === key) throw new Error('Storage refused')
      originalSetItem(k,v)
    })
    try {
      await act(async () => {
        expect(currentStore!.setSavedMembershipChecked('watchlist', ref, true)).toEqual({ status: 'storage' })
        expect(currentStore!.setSavedMembershipChecked('favourites', ref, true)).toEqual({ status: 'storage' })
      })
      expect(currentStore!.library.watchlist).not.toContain(ref)
      expect(currentStore!.library.favourites).not.toContain(ref)
      expect(localStorage.getItem(key)).toBe(baseline)
      expect(localStorage.getItem(guestKey)).toBe(peer)
      expect(sync.toggleLibraryItem).not.toHaveBeenCalled()
    } finally { write.mockRestore() }
    let undo: (() => 'saved' | 'storage' | 'stale') | undefined
    await act(async () => {
      const result = currentStore!.setSavedMembershipChecked('watchlist', ref, true)
      expect(result.status).toBe('saved')
      if (result.status === 'saved') undo = result.undo
      expect(currentStore!.setSavedMembershipChecked('watchlist', ref, true)).toEqual({ status: 'unchanged' })
      expect(currentStore!.setSavedMembershipChecked('favourites', ref, true).status).toBe('saved')
    })
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toMatchObject({ watchlist: [ref,'movie:one'], favourites: [ref,'movie:two'] })
    await act(async () => { expect(undo?.()).toBe('saved') })
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toMatchObject({ watchlist: ['movie:one'], favourites: [ref,'movie:two'] })
    expect(localStorage.getItem(guestKey)).toBe(peer)
  })

  it('rejects old membership undos after superseding changes or switching away and back', async () => {
    const ref = 'movie:sintel'
    const key = 'kinora.library.v2'
    const guestKey = key + '.guest'
    localStorage.setItem(guestKey, JSON.stringify({ watchlist: [ref] }))
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'guest', name: 'Guest', avatarColor: '#10b981', avatarIcon: 'heart', isKids: false, createdAt: 2 },
    ]))
    let switchProfile: ReturnType<typeof useProfiles>['switchProfile'] | undefined
    const ActiveProfileProbe = () => { switchProfile = useProfiles().switchProfile; return null }
    await act(async () => {
      root.render(<ProfileProvider><ActiveProfileProbe /><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    let oldUndo: (() => 'saved' | 'storage' | 'stale') | undefined
    let newUndo: typeof oldUndo
    await act(async () => {
      const added = currentStore!.setSavedMembershipChecked('watchlist', ref, true)
      if (added.status === 'saved') oldUndo = added.undo
      expect(currentStore!.setSavedMembershipChecked('watchlist', ref, false).status).toBe('saved')
      const readded = currentStore!.setSavedMembershipChecked('watchlist', ref, true)
      if (readded.status === 'saved') newUndo = readded.undo
    })
    expect(oldUndo?.()).toBe('stale')
    expect(currentStore!.library.watchlist).toContain(ref)
    const baseline = localStorage.getItem(key)
    await act(async () => { switchProfile?.('guest') })
    expect(newUndo?.()).toBe('stale')
    expect(currentStore!.library.watchlist).toContain(ref)
    await act(async () => { switchProfile?.('default') })
    expect(newUndo?.()).toBe('stale')
    expect(localStorage.getItem(key)).toBe(baseline)
    expect(JSON.parse(localStorage.getItem(guestKey) ?? '{}').watchlist).toEqual([ref])
  })

  it('invalidates membership Undo when a new library with the same membership is restored', async () => {
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    const ref = 'movie:sintel'
    let undo: (() => 'saved' | 'storage' | 'stale') | undefined
    await act(async () => {
      const result = currentStore!.setSavedMembershipChecked('watchlist', ref, true)
      expect(result.status).toBe('saved')
      if (result.status === 'saved') undo = result.undo
    })
    const persisted = { ...currentStore!.library, history: [{ ref:'movie:restored', at:1234 }] }
    await act(async () => { expect(currentStore!.importLibrary(persisted)).toBe(true) })
    expect(undo?.()).toBe('stale')
    expect(currentStore!.library.watchlist).toContain(ref)
    expect(currentStore!.library.history).toEqual(persisted.history)
  })

  it('admits a saved-list batch atomically and only undoes still-owned members in their prior order', async () => {
    const key = 'kinora.library.v2', guestKey = key + '.guest'
    const a='movie:a', b='movie:b', c='movie:c', d='movie:d', x='movie:x'
    localStorage.setItem(key, JSON.stringify({ watchlist:[a,b,c,d], favourites:[c] }))
    localStorage.setItem(guestKey, JSON.stringify({watchlist:[b,d]}))
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    const old = localStorage.getItem(key), peer = localStorage.getItem(guestKey)
    const originalSetItem = localStorage.setItem.bind(localStorage)
    const deny = vi.spyOn(localStorage,'setItem').mockImplementation((k,v) => {
      if(k === key) throw new Error('exact owner refused')
      originalSetItem(k,v)
    })
    try {
      await act(async () => {
        expect(currentStore!.setSavedMembershipBatchChecked('watchlist',[b,b,d],false)).toEqual({status:'storage'})
      })
      expect(currentStore!.library.watchlist).toEqual([a,b,c,d])
      expect(localStorage.getItem(key)).toBe(old)
    } finally { deny.mockRestore() }
    let undo: (() => { status:string; restored:number; skipped:number }) | undefined
    await act(async () => {
      const result = currentStore!.setSavedMembershipBatchChecked('watchlist',[b,d,b,'movie:missing'],false)
      expect(result.status).toBe('saved')
      if (result.status === 'saved') {
        expect(result.changed).toEqual([b,d])
        expect(result.unchanged).toEqual(['movie:missing'])
        undo = result.undo
      }
    })
    expect(currentStore!.library.watchlist).toEqual([a,c])
    await act(async () => {
      expect(currentStore!.setSavedMembershipChecked('watchlist',d,true).status).toBe('saved')
      expect(currentStore!.setSavedMembershipChecked('watchlist',x,true).status).toBe('saved')
    })
    await act(async () => { expect(undo?.()).toEqual({status:'saved',restored:1,skipped:1}) })
    expect(currentStore!.library.watchlist).toEqual([x,d,a,b,c])
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toMatchObject({watchlist:[x,d,a,b,c],favourites:[c]})
    expect(localStorage.getItem(guestKey)).toBe(peer)
  })

  it('derives repeated explicit toggle commands from the same committed owner state', async () => {
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    await act(async () => {
      expect(currentStore!.setSavedMembershipChecked('watchlist','movie:sintel','toggle').status).toBe('saved')
      expect(currentStore!.setSavedMembershipChecked('watchlist','movie:sintel','toggle').status).toBe('saved')
    })
    expect(currentStore!.library.watchlist).not.toContain('movie:sintel')
    expect(JSON.parse(localStorage.getItem('kinora.library.v2') ?? '{}').watchlist).not.toContain('movie:sintel')
  })

  it('checks source recommendation visibility writes against the exact current profile', async () => {
    const key = 'kinora.userPreferences.v1.default', peer = 'kinora.userPreferences.v1.guest'
    const ref = 'res-archive-fixture'
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'guest', name: 'Guest', avatarColor: '#10b981', avatarIcon: 'heart', isKids: false, createdAt: 2 },
    ]))
    let switchProfile: ReturnType<typeof useProfiles>['switchProfile'] | undefined
    const ActiveProfileProbe = () => { switchProfile=useProfiles().switchProfile;return null }
    await act(async () => root.render(<ProfileProvider><ActiveProfileProbe/><StoreProvider><Probe onStore={store=>{currentStore=store}}/></StoreProvider></ProfileProvider>))
    const old = currentStore!.userPreferences.setItemHiddenChecked
    const before = localStorage.getItem(key), peerBefore=localStorage.getItem(peer)
    const original=localStorage.setItem.bind(localStorage)
    const refusal=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{if(k===key)throw new Error('owner refused');original(k,v)})
    try {
      await act(async()=>{expect(old(ref,true)).toBe(false)})
      expect(currentStore!.userPreferences.isItemHidden(ref)).toBe(false)
      expect(localStorage.getItem(key)).toBe(before)
    }finally{refusal.mockRestore()}
    await act(async()=>{expect(currentStore!.userPreferences.setItemHiddenChecked(ref,true)).toBe(true)})
    expect(currentStore!.userPreferences.isItemHidden(ref)).toBe(true)
    const saved=localStorage.getItem(key)
    await act(async()=>{switchProfile?.('guest')})
    expect(old(ref,false)).toBe(false)
    expect(localStorage.getItem(key)).toBe(saved)
    expect(localStorage.getItem(peer)).toBe(peerBefore)
    await act(async()=>{switchProfile?.('default')})
    expect(old(ref,false)).toBe(false)
    await act(async()=>{expect(currentStore!.userPreferences.setItemHiddenChecked(ref,false)).toBe(true)})
    expect(currentStore!.userPreferences.isItemHidden(ref)).toBe(false)
  })

  it('commits Trakt watched, progress and timestamps together, preserving other owners and refusing failed writes', async () => {
    const key = 'kinora.library.v2'
    const guestKey = key + '.guest'
    const ref = 'movie:sintel', episode = 'episode:example:s1e1'
    const initial = { watched: ['movie:older'], history: [{ ref, at: 3500 }],
      progress: { [ref]: { pos: 20, dur: 90, at: 1300 }, 'movie:unrelated': { pos: 10, dur: 90, at: 1400 } },
      favourites: ['movie:unrelated'], watchlist: ['movie:queued'] }
    localStorage.setItem(key, JSON.stringify(initial))
    localStorage.setItem(guestKey, JSON.stringify({ watched: ['movie:guest'] }))
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={store => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    const rows = [{ ref, title: 'Sintel', timestamp: 1000 }, { ref: episode, title: 'Example S1E1', timestamp: 2500 },
      { ref: episode, title: 'Example S1E1', timestamp: 2000 }]
    const baseline = localStorage.getItem(key)
    const guest = localStorage.getItem(guestKey)
    const originalSetItem = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === key) throw new Error('Storage refused')
      originalSetItem(k, v)
    })
    try {
      await act(async () => { expect(currentStore!.importTraktWatchedChecked(rows, 'default')).toBe(false) })
      expect(localStorage.getItem(key)).toBe(baseline)
      expect(currentStore!.library).toMatchObject(initial)
    } finally { write.mockRestore() }
    await act(async () => {
      expect(currentStore!.importTraktWatchedChecked([...rows, { ref: 'movie:invalid', title: 'Invalid', timestamp: NaN }], 'default')).toBe(false)
      expect(currentStore!.importTraktWatchedChecked(rows, 'default')).toBe(true)
    })
    expect(currentStore!.library).toMatchObject({
      watched: [ref, episode, 'movie:older'], history: [{ ref, at: 3500 }, { ref: episode, at: 2500 }],
      progress: initial.progress, favourites: initial.favourites, watchlist: initial.watchlist,
    })
    expect(currentStore!.library.progress[ref]).toEqual(initial.progress[ref])
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toMatchObject(currentStore!.library)
    expect(localStorage.getItem(guestKey)).toBe(guest)
    expect(sync.toggleLibraryItem).not.toHaveBeenCalled()
    await act(async () => {
      expect(currentStore!.importTraktWatchedChecked(rows, 'default')).toBe(true)
      expect(currentStore!.importTraktWatchedChecked(rows, 'guest')).toBe(false)
    })
    expect(currentStore!.library.watched).toEqual([ref, episode, 'movie:older'])
  })

  it('honours the current history preference and caps imported history without inventing timestamps', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ keepHistory: false }))
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={store => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    const rows = Array.from({ length: 102 }, (_, i) => ({ ref: 'movie:trakt-' + i, title: 'Title ' + i, timestamp: i + 1 }))
    const importWatched = currentStore!.importTraktWatchedChecked
    await act(async () => { expect(importWatched(rows, 'default')).toBe(true) })
    expect(currentStore!.library.watched).toHaveLength(102)
    expect(currentStore!.library.history).toEqual([])
    await act(async () => { currentStore!.setPref('keepHistory', true) })
    await act(async () => { expect(importWatched(rows, 'default')).toBe(true) })
    expect(currentStore!.library.history).toHaveLength(100)
    expect(currentStore!.library.history[0]).toEqual({ ref: 'movie:trakt-101', at: 102 })
    expect(currentStore!.library.history[99]).toEqual({ ref: 'movie:trakt-2', at: 3 })
  })

  it('refuses Trakt import into demo mode or a paired library', async () => {
    const rows = [{ ref: 'movie:sintel', title: 'Sintel', timestamp: 500 }]
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider initialDemo><Probe onStore={store => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    await act(async () => { expect(currentStore!.importTraktWatchedChecked(rows, 'default')).toBe(false) })
    expect(currentStore!.library.watched).not.toContain(rows[0]!.ref)
    await act(async () => { currentStore!.setPref('demoMode', false) })
    sync.state.status = 'connected'
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider initialDemo><Probe onStore={store => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    await act(async () => { expect(currentStore!.importTraktWatchedChecked(rows, 'default')).toBe(false) })
    expect(currentStore!.library.watched).not.toContain(rows[0]!.ref)
    expect(sync.toggleLibraryItem).not.toHaveBeenCalled()
  })

  it('rejects a stale Trakt history writer after switching away from its profile and back', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'guest', name: 'Guest', avatarColor: '#10b981', avatarIcon: 'heart', isKids: false, createdAt: 2 },
    ]))
    let switchProfile: ReturnType<typeof useProfiles>['switchProfile'] | undefined
    const ActiveProfileProbe = () => { switchProfile = useProfiles().switchProfile; return null }
    await act(async () => {
      root.render(<ProfileProvider><ActiveProfileProbe /><StoreProvider><Probe onStore={store => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    const old = currentStore!.importTraktWatchedChecked
    const rows = [{ ref: 'movie:sintel', title: 'Sintel', timestamp: 500 }]
    await act(async () => { switchProfile?.('guest') })
    expect(old(rows, 'default')).toBe(false)
    await act(async () => { switchProfile?.('default') })
    expect(old(rows, 'default')).toBe(false)
    expect(currentStore!.library.watched).not.toContain(rows[0]!.ref)
    await act(async () => { expect(currentStore!.importTraktWatchedChecked(rows, 'default')).toBe(true) })
    expect(currentStore!.library.watched).toContain(rows[0]!.ref)
  })

  it('restores removed history in chronological order without overwriting a newer view', async () => {
    const newer = { ref: 'movie:glasshouse', at: 2000 }
    const older = { ref: 'movie:low-orbit', at: 1000 }
    localStorage.setItem('kinora.demoLibrary.v1', JSON.stringify({ history: [newer, older] }))
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider initialDemo><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })

    await act(async () => { currentStore?.removeHistory('movie:low-orbit') })
    await act(async () => { currentStore?.restoreHistoryItem('movie:low-orbit', older.at) })
    expect(currentStore?.library.history).toEqual([newer, older])

    await act(async () => { currentStore?.restoreHistoryItem('movie:low-orbit', 3000) })
    await act(async () => { currentStore?.restoreHistoryItem('movie:low-orbit', older.at) })
    expect(currentStore?.library.history).toEqual([{ ...older, at: 3000 }, newer])
  })

  it('refuses destructive viewing mutations on a failed write, then preserves history, progress and unrelated lists correctly', async () => {
    const key = 'kinora.library.v2'
    const ref = 'movie:low-orbit'
    const history = [{ ref, at: 1200 }]
    const progress = { [ref]: { pos: 20, dur: 90, at: 1300 } }
    const watchlist = ['movie:glasshouse']
    localStorage.setItem(key, JSON.stringify({ history, progress, watchlist }))
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('Disk refused') })
    try {
      await act(async () => {
        expect(currentStore?.removeHistoryWithUndo(ref)).toEqual({ status: 'storage' })
        expect(currentStore?.clearHistory()).toBe(false)
      })
      expect(currentStore?.library).toMatchObject({ history, progress, watchlist })
      expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toMatchObject({ history, progress, watchlist })
    } finally { write.mockRestore() }

    let undo: (() => 'saved' | 'storage' | 'stale') | undefined
    await act(async () => {
      const result = currentStore!.removeHistoryWithUndo(ref)
      expect(result.status).toBe('saved')
      if (result.status === 'saved') undo = result.undo
    })
    expect(currentStore?.library).toMatchObject({ history: [], progress, watchlist })
    await act(async () => { expect(undo?.()).toBe('saved') })
    expect(currentStore?.library).toMatchObject({ history, progress, watchlist })
    await act(async () => {
      const result = currentStore!.removeHistoryWithUndo(ref)
      if (result.status === 'saved') undo = result.undo
    })
    await act(async () => { expect(currentStore?.clearHistory()).toBe(true) })
    await act(async () => { expect(undo?.()).toBe('stale') })
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toMatchObject({ history: [], progress: {}, watchlist })
  })

  it('does not restore removed viewing activity after switching profile away and back', async () => {
    const key = 'kinora.library.v2'
    const guestKey = key + '.guest'
    const ref = 'movie:low-orbit'
    const guestOnly = [{ ref: 'movie:guest-only', at: 900 }]
    localStorage.setItem(key, JSON.stringify({ history: [{ ref, at: 1200 }] }))
    localStorage.setItem(guestKey, JSON.stringify({ history: guestOnly }))
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'guest', name: 'Guest', avatarColor: '#10b981', avatarIcon: 'heart', isKids: false, createdAt: 2 },
    ]))
    let switchProfile: ReturnType<typeof useProfiles>['switchProfile'] | undefined
    const ActiveProfileProbe = () => {
      switchProfile = useProfiles().switchProfile
      return null
    }
    await act(async () => {
      root.render(<ProfileProvider><ActiveProfileProbe /><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    let undo: (() => 'saved' | 'storage' | 'stale') | undefined
    await act(async () => {
      const result = currentStore!.removeHistoryWithUndo(ref)
      if (result.status === 'saved') undo = result.undo
    })
    await act(async () => { switchProfile?.('guest') })
    expect(currentStore?.activeProfile.id).toBe('guest')
    await act(async () => { switchProfile?.('default') })
    expect(currentStore?.activeProfile.id).toBe('default')
    expect(undo?.()).toBe('stale')
    expect(JSON.parse(localStorage.getItem(key) ?? '{}').history).toEqual([])
    expect(JSON.parse(localStorage.getItem(guestKey) ?? '{}').history).toEqual(guestOnly)
  })

  it('does not let an old Home undo replace newer playback or cross profile ownership', async () => {
    const key = 'kinora.library.v2'
    const guestKey = key + '.guest'
    const ref = 'movie:low-orbit'
    const checkpoint = { pos: 20, dur: 90, at: 1300 }
    const guestProgress = { [ref]: { pos: 41, dur: 90, at: 2000 } }
    localStorage.setItem(key, JSON.stringify({ progress: { [ref]: checkpoint } }))
    localStorage.setItem(guestKey, JSON.stringify({ progress: guestProgress }))
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'guest', name: 'Guest', avatarColor: '#10b981', avatarIcon: 'heart', isKids: false, createdAt: 2 },
    ]))
    let switchProfile: ReturnType<typeof useProfiles>['switchProfile'] | undefined
    const ActiveProfileProbe = () => {
      switchProfile = useProfiles().switchProfile
      return null
    }
    await act(async () => {
      root.render(<ProfileProvider><ActiveProfileProbe /><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    let undo: (() => 'saved' | 'storage' | 'stale') | undefined
    await act(async () => {
      const result = currentStore!.removeLocalResumeWithUndo(ref)
      expect(result.status).toBe('saved')
      if (result.status === 'saved') undo = result.undo
    })
    await act(async () => { currentStore!.setProgress(ref, 60, 90) })
    expect(undo?.()).toBe('stale')
    expect(currentStore?.library.progress[ref]?.pos).toBe(60)
    await act(async () => {
      const result = currentStore!.removeLocalResumeWithUndo(ref)
      expect(result.status).toBe('saved')
      if (result.status === 'saved') undo = result.undo
    })
    await act(async () => { switchProfile?.('guest') })
    expect(currentStore?.activeProfile.id).toBe('guest')
    expect(undo?.()).toBe('stale')
    await act(async () => { switchProfile?.('default') })
    expect(undo?.()).toBe('stale')
    expect(JSON.parse(localStorage.getItem(key) ?? '{}').progress).toEqual({})
    expect(JSON.parse(localStorage.getItem(guestKey) ?? '{}').progress).toEqual(guestProgress)
  })

  it('clears only local history and resume points while connected to another library owner', async () => {
    sync.state.status = 'connected'
    const ref = 'movie:elephants-dream'
    localStorage.setItem('kinora.library.v2', JSON.stringify({
      history: [{ ref, at: 1200 }],
      progress: { [ref]: { pos: 20, dur: 90, at: 1300 } },
    }))
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    expect(currentStore?.hasLocalResumePoints(() => true)).toBe(true)
    await act(async () => { expect(currentStore?.clearHistory()).toBe(true) })
    expect(currentStore?.hasLocalResumePoints(() => true)).toBe(false)
    expect(currentStore?.library.favourites).toContain('movie:remote-only')
    expect(sync.removeWatchProgress).not.toHaveBeenCalled()
    expect(sync.toggleLibraryItem).not.toHaveBeenCalled()
  })

  it.each(['completed', 'paused step', 'configured sources', 'configured without initial storage'])('requires readback before reporting migrated %s and retries the exact intent', async (kind) => {
    const key = 'kinora.onboarding.v2'
    const legacy = kind === 'completed' ? '{"done":true}' : kind === 'paused step' ? '{"done":false,"step":"guide"}' : null
    if (legacy) localStorage.setItem('kinora.setup.v1', legacy)
    const sources = legacy ? [] : [createSource('pl-existing', {
      name: 'Already configured', origin: 'file', url: null, label: 'fixture.m3u',
    }, { channels: [], skipped: 0, duplicates: 0, warnings: [], host: 'fixture.example' }, 1000)]
    const original = localStorage.setItem.bind(localStorage)
    const dropped = vi.spyOn(localStorage, 'setItem').mockImplementation((k, raw) => {
      if (k === key && (legacy || kind === 'configured without initial storage' || JSON.parse(raw).legacyConfigured)) return
      original(k, raw)
    })
    try {
      await act(async () => root.render(<ProfileProvider><StoreProvider initialPlaylists={sources}><Probe onStore={value => { currentStore = value }} /></StoreProvider></ProfileProvider>))
      expect(currentStore).toMatchObject({setupDone: false, setupStatus: 'recovery_required', setupPersistence: 'failed', setupRecoveryIssue: 'persistence_failed'})
    } finally { dropped.mockRestore() }
    await act(async () => { currentStore?.retrySetupPersistence() })
    const expected = kind === 'completed' ? {status:'completed'} : legacy ? {status:'in_progress', step:'guide'} : {status:'not_started', legacyConfigured:true}
    expect(JSON.parse(localStorage.getItem(key) ?? 'null')).toMatchObject({...expected, recoveryIssue:null, persistence:'durable'})
    expect(currentStore).toMatchObject({setupDone: kind !== 'paused step', setupStatus:expected.status, setupPersistence:'durable'})
    expect(localStorage.getItem('kinora.setup.v1')).toBe(legacy)
  })

  it('refuses to replay a failed initial migration over a newer profile checkpoint', async () => {
    const key = 'kinora.onboarding.v2'
    localStorage.setItem('kinora.setup.v1', '{"done":true}')
    const original = localStorage.setItem.bind(localStorage)
    const blocked = vi.spyOn(localStorage, 'setItem').mockImplementation((k, raw) => {
      if (k === key) throw new Error('authored unavailable storage')
      original(k, raw)
    })
    try {
      await act(async () => root.render(<ProfileProvider><StoreProvider><Probe onStore={value => { currentStore = value }} /></StoreProvider></ProfileProvider>))
      expect(currentStore?.setupRecoveryIssue).toBe('persistence_failed')
      await act(async () => { currentStore?.retrySetupPersistence() })
      expect(currentStore?.setupRecoveryIssue).toBe('persistence_failed')
    } finally { blocked.mockRestore() }
    const newer = JSON.stringify({version:2, status:'paused', step:'music', path:'advanced'})
    localStorage.setItem(key, newer)
    await act(async () => { currentStore?.retrySetupPersistence() })
    expect(localStorage.getItem(key)).toBe(newer)
    expect(currentStore).toMatchObject({ setupStatus: 'recovery_required', setupRecoveryIssue: 'storage_conflict' })
  })

  it('reports a failed setup write and retries the same progress durably', async () => {
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    const originalSetItem = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(function (key, value) {
      if (key === 'kinora.onboarding.v2') throw new Error('storage unavailable')
      return originalSetItem(key, value)
    })

    await act(async () => { currentStore?.saveSetupStep('channels') })
    expect(currentStore).toMatchObject({ setupStatus: 'recovery_required', setupRecoveryIssue: 'persistence_failed', setupPersistence: 'failed' })

    write.mockRestore()
    await act(async () => { currentStore?.retrySetupPersistence() })
    expect(currentStore).toMatchObject({ setupStatus: 'in_progress', setupStep: 'channels', setupPersistence: 'durable' })
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ status: 'in_progress', step: 'channels' })
  })

  it('keeps overlapping setup operation markers independent and stores no source address', async () => {
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })

    await act(async () => {
      expect(currentStore?.beginSetupOperation('playlist-request-1')).toBe(true)
      expect(currentStore?.beginSetupOperation('guide-request-2')).toBe(true)
    })
    expect(currentStore?.setupInterruptedOperations).toEqual([])
    expect(localStorage.getItem('kinora.onboarding.v2')).not.toContain('https://')

    await act(async () => { currentStore?.finishSetupOperation('playlist-request-1') })
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').pendingOperations)
      .toEqual(['guide-request-2'])
    await act(async () => { currentStore?.finishSetupOperation('guide-request-2') })
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').pendingOperations).toEqual([])
  })

  it('removes a deferred requirement when that step is later completed', async () => {
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })

    await act(async () => { currentStore?.saveSetupStep('appearance', { deferred: 'appearance' }) })
    expect(currentStore?.setupUnresolvedRequirements).toContain('appearance')

    await act(async () => { currentStore?.saveSetupStep('appearance') })
    expect(currentStore?.setupUnresolvedRequirements).toContain('appearance')
    expect(currentStore?.setupCompletedSteps).not.toContain('appearance')
    await act(async () => { currentStore?.saveSetupStep('done', { completed: 'appearance' }) })
    expect(currentStore?.setupCompletedSteps).toContain('appearance')
    expect(currentStore?.setupUnresolvedRequirements).not.toContain('appearance')
  })

  it('requires deliberate reset before replacing malformed setup progress', async () => {
    localStorage.setItem('kinora.onboarding.v2', '{damaged')
    await act(async () => {
      root.render(<ProfileProvider><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    expect(currentStore).toMatchObject({ setupStatus: 'recovery_required', setupRecoveryIssue: 'corrupt_record' })
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe('{damaged')

    expect(currentStore?.setupDone).toBe(false)
    await act(async () => { currentStore?.continueSetupRecovery() })
    expect(currentStore).toMatchObject({ setupDone: true, setupStatus: 'recovery_required', setupRecoveryIssue: 'corrupt_record' })
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe('{damaged')

    await act(async () => { currentStore?.resetSetup() })
    expect(currentStore).toMatchObject({ setupStatus: 'not_started', setupPersistence: 'durable' })
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ status: 'not_started' })
  })

  it('starts a clean, offerable onboarding record when setup is restarted after an authorized factory reset', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv', 'books'],
      completedSteps: ['channels'], pendingOperations: ['guide-import'], unresolvedRequirements: ['guide'],
      startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: true,
    }))
    let profileContext:ReturnType<typeof useProfiles>|null=null
    const profiles=()=>{if(!profileContext)throw Error('Profile owner not mounted');return profileContext}
    function FactoryOwnerProbe(){profileContext=useProfiles();return null}
    await act(async () => {
      root.render(<ProfileProvider><FactoryOwnerProbe/><StoreProvider><Probe onStore={(store) => { currentStore = store }} /></StoreProvider></ProfileProvider>)
    })
    expect(currentStore).toMatchObject({setupDone:true,setupStatus:'completed'})
    const retired=currentStore!,owner=profiles()
    const lease=owner.acquireFactoryResetLease(owner.getProfileOwnershipSnapshot())
    expect(lease).not.toBeNull()
    const clearSources=vi.fn(async()=>{})
    let restartAuthorized=false
    try {
      await act(async()=>{
        expect(await guardedFactoryLibraryErase(localStorage,lease!.isCurrent,
          ()=>retired.readRealLibraryForBackup(lease!)!==null,clearSources,
          ()=>owner.authorizeFactoryResetErase(lease!))).toBe('cleared')
        restartAuthorized=owner.completeFactoryReset(lease!)
        expect(restartAuthorized).toBe(true)
      })
    }finally{if(!restartAuthorized)owner.abortFactoryReset(lease!)}
    expect(clearSources).toHaveBeenCalledOnce()
    expect(profiles().activeProfile.name).toBe('Primary User')
    expect(profiles().profiles.map(profile=>profile.id)).toEqual(['default'])
    expect(currentStore).not.toBe(retired)
    expect(currentStore).toMatchObject({ setupDone: false, setupStatus: 'not_started', setupPath: null, setupStep: 'welcome', setupInterests: [], setupCompletedSteps: [], setupUnresolvedRequirements: [] })
    const fresh=localStorage.getItem('kinora.onboarding.v2')
    expect(JSON.parse(fresh ?? '{}')).toMatchObject({
      status: 'not_started', step: 'welcome', legacyConfigured: false, interests: [], completedSteps: [], pendingOperations: [], unresolvedRequirements: [], completedAt: null,
    })
    // A delayed callback from the erased owner cannot rewrite the new
    // owner's welcome checkpoint, even though the ID is again 'default'.
    await act(async()=>retired.restartSetup())
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe(fresh)
  })

  it('does not restart setup or bootstrap a default owner after an unrelated storage clear',async()=>{
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({
      version:2,status:'completed',path:'easy',step:'done',interests:['books'],
      completedSteps:['books'],pendingOperations:[],unresolvedRequirements:[],
      startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:true,
    }))
    await act(async()=>root.render(<ProfileProvider><StoreProvider><Probe onStore={store=>{currentStore=store}}/></StoreProvider></ProfileProvider>))
    expect(currentStore).toMatchObject({setupDone:true,setupStatus:'completed'})
    const retired=currentStore!
    // This is external loss, not the checked factory erase phase.
    localStorage.clear()
    await act(async()=>retired.restartSetup())
    expect(mount.textContent).toContain('Retry profile access')
    expect(localStorage.getItem('kinora.profiles.v1')).toBeNull()
    expect(localStorage.getItem('kinora.active_profile.v1')).toBeNull()
    expect(localStorage.getItem('kinora.onboarding.v2')).toBeNull()
    const retry=Array.from(mount.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.includes('Retry profile access'))
    expect(retry).toBeDefined()
    await act(async()=>retry!.click())
    expect(mount.textContent).toContain('Retry profile access')
    expect(Array.from({length:localStorage.length},(_,index)=>localStorage.key(index)).filter(key=>key?.startsWith('kinora.'))).toEqual([])
  })

})

function Probe({ onStore }: { onStore: (store: ReturnType<typeof useStore>) => void }) {
  onStore(useStore())
  return <span>ready</span>
}
