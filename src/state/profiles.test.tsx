// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProfileProvider, useProfiles, type UserProfile } from './profiles'
import { guardedFactoryLibraryErase } from './factoryLibraryErase'
import { resetPinLockoutStateForTesting, sha256 } from '../lib/crypto'
import {webcrypto,pbkdf2Sync} from 'node:crypto'
import * as nativeModule from '../lib/native'
import { clientSyncManager, useClientSync } from '../lib/clientSync'
import {executeTransactionalRestore,type KinoraBackupPayload,type TransactionalRestoreAdapters} from '../lib/encryptedBackup'

vi.mock('../lib/native', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/native')>(),
  bindRemoteMediaOwner: vi.fn(),
  isTauri: vi.fn(() => false), inNativeShell:vi.fn(()=>false),
  clearTraktCredentialsVault: vi.fn(async () => true),
  verifyParentalPin:vi.fn(), hashParentalPin:vi.fn(),
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('ProfileProvider and useProfiles', () => {
  let host: HTMLDivElement
  let root: Root
  let currentContext: ReturnType<typeof useProfiles> | null = null

  function Harness() {
    const ctx = useProfiles()
    useEffect(() => {
      currentContext = ctx
    })
    return null
  }

  beforeEach(() => {
    localStorage.clear()
    resetPinLockoutStateForTesting()
    vi.stubGlobal('crypto',webcrypto)
    vi.mocked(nativeModule.isTauri).mockReturnValue(false)
    vi.mocked(nativeModule.inNativeShell).mockReturnValue(false)
    vi.mocked(nativeModule.verifyParentalPin).mockReset()
    vi.mocked(nativeModule.hashParentalPin).mockReset()
    vi.mocked(nativeModule.clearTraktCredentialsVault).mockResolvedValue(true)
    currentContext = null
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
    vi.unstubAllGlobals()
  })

  it.each(['profile', 'Kids policy'])('retires the in-memory paired catalogue before exposing the next %s', async boundary => {
    const observations: Array<{ owner: string; kids: boolean; paired: boolean }> = []
    function Observer() {
      const { activeProfile } = useProfiles()
      const paired = useClientSync()
      observations.push({ owner: activeProfile.id, kids: activeProfile.isKids, paired: paired.library !== null })
      return null
    }
    const library = { watchlist: ['movie:household'], favourites: [], watchProgress: [] }
    const server = vi.fn(async (input: RequestInfo | URL) => ({
      ok: true, status: 200, json: async () => String(input).endsWith('/api/library') ? library : [],
    } as Response))
    vi.stubGlobal('fetch', server)
    try {
      await act(async () => root.render(<ProfileProvider><Harness /><Observer /></ProfileProvider>))
      await act(async () => {
        clientSyncManager.setServerConfig('https://192.0.2.5:5198', 'fixture', 'AA'.repeat(32))
        expect(await clientSyncManager.syncAll()).toBe(true)
      })
      let guest = ''
      await act(async () => {
        guest = currentContext!.addProfile('Guest').id
        await currentContext!.updateProfile('default', { name: 'Renamed' })
      })
      expect(clientSyncManager.getState().library).toEqual(library)
      const before = clientSyncManager.getSyncPlayOwnerRevision()
      let release!: (res: Response) => void
      server.mockImplementation(async input => String(input).endsWith('/api/library')
        ? new Promise<Response>(resolve => { release = resolve }) : { ok: true, json: async () => [] } as Response)
      let pending!: Promise<boolean>
      await act(async () => { pending = clientSyncManager.syncAll() })
      await act(async () => {
        if (boundary === 'profile') currentContext!.switchProfile(guest)
        else await currentContext!.updateProfile('default', { isKids: true })
      })
      await act(async () => {
        release({ ok: true, status: 200, json: async () => library } as Response)
        expect(await pending).toBe(false)
      })
      const target = observations.filter(view => view.owner === guest || view.kids)
      expect(target.length).toBeGreaterThan(0)
      expect(target.every(view => !view.paired)).toBe(true)
      expect(clientSyncManager.getState()).toMatchObject({ status: 'disconnected', library: null, authToken: null })
      expect(clientSyncManager.getSyncPlayOwnerRevision()).toBeGreaterThan(before)
    } finally { await act(async () => clientSyncManager.clearServerConfig()) }
  })

  it('keeps the old active marker until native catalogue retirement is acknowledged', async () => {
    await act(async () => root.render(<ProfileProvider><Harness /></ProfileProvider>))
    let child = ''
    await act(async () => { child = currentContext!.addProfile('Child', true).id })
    const retire = vi.mocked(nativeModule.bindRemoteMediaOwner).mockReset()
    vi.mocked(nativeModule.isTauri).mockReturnValue(true)
    retire.mockResolvedValueOnce(null)
    await act(async () => {
      expect(currentContext!.switchProfileWithPin(child).success).toBe(false)
      expect(await currentContext!.unlockProfile(child, '')).toMatchObject({ success: false, error: expect.stringMatching(/catalogue/i) })
    })
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('default')
    expect(currentContext!.activeProfile.id).toBe('default')

    let complete!: (value: number) => void
    retire.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
    await act(async () => {
      const pending = currentContext!.unlockProfile(child, '')
      expect(retire).toHaveBeenLastCalledWith(null)
      expect(localStorage.getItem('kinora.active_profile.v1')).toBe('default')
      complete(0)
      expect(await pending).toEqual({ success: true })
    })
    expect(currentContext!.activeProfile.id).toBe(child)
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe(child)
  })

  it('rejects a cancelled handoff and refuses active role edits and deletion without retirement', async () => {
    await act(async () => root.render(<ProfileProvider><Harness /></ProfileProvider>))
    let child = ''
    await act(async () => { child = currentContext!.addProfile('Child', true).id })
    vi.mocked(nativeModule.isTauri).mockReturnValue(true)
    const retire = vi.mocked(nativeModule.bindRemoteMediaOwner).mockReset().mockResolvedValue(null)
    const original = localStorage.getItem('kinora.profiles.v1')
    await act(async () => {
      let current = true
      retire.mockResolvedValueOnce(0)
      const pending = currentContext!.unlockProfile(child, '', () => current)
      current = false
      expect((await pending).success).toBe(false)
    })
    await act(async () => {
      await expect(Promise.resolve().then(() => currentContext!.updateProfile('default', { isKids: true }))).rejects.toThrow(/catalogue/i)
      expect(await currentContext!.deleteProfile('default')).toBe(false)
    })
    expect(retire).toHaveBeenCalledTimes(3)
    expect(currentContext!.activeProfile.isKids).toBe(false)
    expect(localStorage.getItem('kinora.profiles.v1')).toBe(original)
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('default')
  })

  it('does not allow household mutation during the owned restore write or rollback',async()=>{
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    let peer='';await act(async()=>{peer=currentContext!.addProfile('Peer').id})
    type Lease={isCurrent:()=>boolean;release:()=>void}
    type OptionalLeaseApi={acquireProfileRestoreLease?:(expected:{profileId:string;epoch:number}|null)=>Lease|null}
    const api=currentContext! as Omit<ReturnType<typeof useProfiles>,'acquireProfileRestoreLease'>&OptionalLeaseApi
    const lease=api.acquireProfileRestoreLease?.(api.getProfileOwnershipSnapshot())??null
    if(api.acquireProfileRestoreLease)expect(lease).not.toBeNull()
    const original=localStorage.getItem('kinora.profiles.v1');const isCurrent=lease?.isCurrent??(()=>true)
    let enter!:()=>void,resume!:()=>void,rollbackEnter!:()=>void,rollbackResume!:()=>void
    const started=new Promise<void>(r=>{enter=r}),pending=new Promise<void>(r=>{resume=r}),rollbackStarted=new Promise<void>(r=>{rollbackEnter=r}),rollbackPending=new Promise<void>(r=>{rollbackResume=r})
    type S={sources:Array<{id:string}>};type P={theme:string};type L={watchlist:string[]}
    const previous:S={sources:[{id:'prior'}]};let source=previous;let prefs:P={theme:'dark'};let library:L={watchlist:['movie:prior']};const writes:string[]=[]
    const payload:KinoraBackupPayload={app:'Kinora',version:3,exportedAt:'2026-12-01T00:00:00Z',prefs:{theme:'light'},library:{watchlist:['movie:incoming']},nativeSourcesState:{sources:[{id:'incoming'}]},localLibraries:[{id:'refused-folder',name:'Refused',folders:['/authored/folder'],mediaType:'movies'}]}
    const adapters:TransactionalRestoreAdapters<P,L,unknown,S,{storagePath:string},{id:string}>&{isMutationLeaseCurrent?:()=>boolean}={
      profileId:'default',isCurrentOwner:isCurrent,isMutationLeaseCurrent:isCurrent,progressStorageKey:'progress',aiVoiceStorageKey:'voice',
      getPrefs:()=>prefs,importPrefs:next=>{writes.push('prefs:'+next.theme);prefs=next},
      getLibrary:()=>library,importLibrary:next=>{writes.push('library:'+next.watchlist[0]);library=next},
      loadSources:async()=>source,saveSources:async next=>{const id=next.sources[0]!.id;writes.push('source:'+id);if(id==='incoming'){enter();await pending}else{rollbackEnter();await rollbackPending}source=next},
      getLocalLibraries:async()=>[],checkLocalPathsExist:async()=>[true],saveLocalLibrary:async()=>{throw Error('Authored folder refusal')},deleteLocalLibrary:async()=>{writes.push('unexpected-delete')},
      dvrGetConfig:async()=>null,dvrSaveConfig:async()=>{},dvrGetRules:async()=>[],dvrSaveRule:async()=>{},dvrDeleteRule:async()=>{}
    }
    const transaction=executeTransactionalRestore(payload,{restorePrefs:true,restoreLibrary:true,restoreSources:true,restoreBouquets:false,restoreSmartCollections:false,restorePersonalMedia:false},adapters).catch(error=>error).finally(()=>lease?.release())
    const assertLocked=async()=>{
      await act(async()=>{expect(currentContext!.switchProfileWithPin(peer).success).toBe(false);await expect(currentContext!.deleteProfile('default')).rejects.toThrow(/backup restoration is in progress/i);await expect(currentContext!.deleteProfile(peer)).rejects.toThrow(/backup restoration is in progress/i);expect(()=>currentContext!.updateProfile('default',{name:'Blocked'})).toThrow();expect(()=>currentContext!.addProfile('Blocked')).toThrow()})
      expect(currentContext!.activeProfile.id).toBe('default');expect(localStorage.getItem('kinora.profiles.v1')).toBe(original)
    }
    try{
      await started;await assertLocked();resume();await rollbackStarted;await assertLocked();rollbackResume()
      const error=await transaction
      expect(error).toMatchObject({name:'BackupRestoreError',rollbackComplete:true,message:'Authored folder refusal'})
      expect(writes).toEqual(['prefs:light','library:movie:incoming','source:incoming','source:prior','prefs:dark','library:movie:prior'])
      expect(source).toEqual(previous);expect(prefs).toEqual({theme:'dark'});expect(library).toEqual({watchlist:['movie:prior']})
      await act(async()=>{expect(currentContext!.switchProfileWithPin(peer).success).toBe(true)})
      expect(currentContext!.activeProfile.id).toBe(peer)
    }finally{resume();rollbackResume();await transaction;lease?.release()}
  })

  it('provides the default primary user profile out of the box', async () => {
    await act(async () => {
      root.render(
        <ProfileProvider>
          <Harness />
        </ProfileProvider>,
      )
    })

    expect(currentContext).not.toBeNull()
    expect(currentContext?.activeProfile.id).toBe('default')
    expect(currentContext?.activeProfile.name).toBe('Primary User')
    expect(currentContext?.isKidsMode).toBe(false)
    expect(currentContext?.parentalPin).toBeNull()
  })

  it('locks rather than filters and rewrites malformed or duplicate stored profile rows', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'profile-good', name: 'Good', avatarColor: '#3b82f6', avatarIcon: 'gaming', isKids: true, createdAt: 1 },
      { id: 'profile-bad-icon', name: 'Bad icon', avatarColor: '#3b82f6', avatarIcon: 'missing', isKids: false, createdAt: 2 },
      { id: 'profile-bad-pin', name: 'Bad PIN', avatarColor: '#3b82f6', avatarIcon: 'user', isKids: false, pin: '{"salt":"x","hash":"x"}', createdAt: 3 },
      { id: 'profile-good', name: 'Duplicate', avatarColor: '#3b82f6', avatarIcon: 'user', isKids: false, createdAt: 4 },
      { id: 'profile-bad-date', name: 'Bad date', avatarColor: '#3b82f6', avatarIcon: 'user', isKids: false, createdAt: 'yesterday' },
    ]))

    localStorage.setItem('kinora.active_profile.v1','profile-good')
    const raw=localStorage.getItem('kinora.profiles.v1')
    await act(async () => {
      root.render(<ProfileProvider><Harness /></ProfileProvider>)
    })

    expect(currentContext).toBeNull()
    expect(localStorage.getItem('kinora.profiles.v1')).toBe(raw)
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('profile-good')
  })

  it.each(['','{broken',null])('does not mount an owner from unavailable registry or marker (%s)',async raw=>{
    if(raw!==null)localStorage.setItem('kinora.profiles.v1',raw)
    localStorage.setItem('kinora.active_profile.v1','kids')
    localStorage.setItem('kinora.parental_pin.v1','1234')
    localStorage.setItem('kinora.library.v2.kids','authored retained bytes')
    const before=localStorage.getItem('kinora.profiles.v1')
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    expect(currentContext).toBeNull()
    expect(localStorage.getItem('kinora.profiles.v1')).toBe(before)
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('kids')
    expect(localStorage.getItem('kinora.parental_pin.v1')).toBe('1234')
    expect(localStorage.getItem('kinora.library.v2.kids')).toBe('authored retained bytes')
  })

  it('keeps exact valid noncanonical registry bytes and refuses stale or unconfirmed active authority',async()=>{
    const raw=' [ { "id":"default", "name":"Adult", "avatarColor":"#112233", "avatarIcon":"user", "isKids":false, "createdAt":1 }, {"id":"kids","name":"Kids","avatarColor":"#112233","avatarIcon":"user","isKids":true,"createdAt":2} ] '
    localStorage.setItem('kinora.profiles.v1',raw)
    localStorage.setItem('kinora.active_profile.v1','kids')
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    expect(currentContext!.activeProfile.id).toBe('kids')
    expect(localStorage.getItem('kinora.profiles.v1')).toBe(raw)
    const set=localStorage.setItem.bind(localStorage)
    const spy=vi.spyOn(localStorage,'setItem').mockImplementation((key,value)=>{
      if(key==='kinora.active_profile.v1')return
      set(key,value)
    })
    try{await act(async()=>expect(currentContext!.switchProfileWithPin('default').success).toBe(false))}
    finally{spy.mockRestore()}
    expect(currentContext!.activeProfile.id).toBe('kids')
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('kids')
    const stale=currentContext!
    localStorage.setItem('kinora.profiles.v1','{external corrupt')
    await act(async()=>expect(stale.switchProfileWithPin('default').success).toBe(false))
    expect(localStorage.getItem('kinora.profiles.v1')).toBe('{external corrupt')
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('kids')
    expect(stale.getProfileOwnershipSnapshot()).toBeNull()
    expect(()=>stale.addProfile('Unsafe')).toThrow()
  })

  it('re-admits a clean new default only after the exact adult factory lease and confirmed erase phase',async()=>{
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    await act(async()=>currentContext!.updateProfile('default',{name:'Old owner'}))
    const old=currentContext!
    localStorage.setItem('kinora.library.v2','{"watchlist":["movie:old"]}')
    localStorage.setItem('unrelated','leave this')
    const lease=old.acquireFactoryResetLease(old.getProfileOwnershipSnapshot())
    expect(lease).not.toBeNull()
    const clear=vi.fn(async()=>{})
    await act(async()=>{
      const outcome=await guardedFactoryLibraryErase(localStorage,lease!.isCurrent,()=>true,clear,
        ()=>old.authorizeFactoryResetErase(lease!))
      expect(outcome).toBe('cleared')
      expect(lease!.isCurrent()).toBe(false)
      expect(old.completeFactoryReset(lease!)).toBe(true)
    })
    expect(clear).toHaveBeenCalledOnce()
    expect(currentContext!.activeProfile.name).toBe('Primary User')
    expect(currentContext!.activeProfile.id).toBe('default')
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('default')
    expect(JSON.parse(localStorage.getItem('kinora.profiles.v1')!)[0].name).toBe('Primary User')
    expect(localStorage.getItem('kinora.library.v2')).toBeNull()
    expect(localStorage.getItem('unrelated')).toBe('leave this')
    expect(old.completeFactoryReset(lease!)).toBe(false)
    expect(()=>old.addProfile('Stale')).toThrow()
  })

  it.each(['ordinary','factory-without-erase'])('unknown missing registry cannot use a %s lease or Retry to create a new default',async kind=>{
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    const old=currentContext!
    const owner=old.getProfileOwnershipSnapshot()
    const lease=kind==='ordinary'?old.acquireProfileRestoreLease(owner):old.acquireFactoryResetLease(owner)
    expect(lease).not.toBeNull()
    if(kind==='ordinary')expect(old.authorizeFactoryResetErase(lease!)).toBe(false)
    // Independent deletion is not receipt from the authorized factory flow.
    localStorage.removeItem('kinora.profiles.v1')
    localStorage.removeItem('kinora.active_profile.v1')
    await act(async()=>{
      expect(old.completeFactoryReset(lease!)).toBe(false)
      if(kind==='ordinary')lease!.release();else old.abortFactoryReset(lease!)
      expect(old.getProfileOwnershipSnapshot()).toBeNull()
    })
    const retry=Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(b=>b.textContent?.includes('Retry profile access'))
    expect(retry).toBeDefined()
    await act(async()=>retry!.click())
    expect(localStorage.getItem('kinora.profiles.v1')).toBeNull()
    expect(localStorage.getItem('kinora.active_profile.v1')).toBeNull()
    expect(host.textContent).toContain('Retry profile access')
  })

  it('does not admit stale data written after confirmed factory completion but before fresh bootstrap',async()=>{
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    const old=currentContext!
    const lease=old.acquireFactoryResetLease(old.getProfileOwnershipSnapshot())
    expect(lease).not.toBeNull()
    await act(async()=>{
      expect(await guardedFactoryLibraryErase(localStorage,lease!.isCurrent,()=>true,async()=>{},()=>old.authorizeFactoryResetErase(lease!))).toBe('cleared')
      expect(old.completeFactoryReset(lease!)).toBe(true)
      // Simulate a stale writer in the same turn after the old owner retired.
      localStorage.setItem('kinora.library.v2','{"watchlist":["movie:stale"]}')
    })
    expect(localStorage.getItem('kinora.profiles.v1')).toBeNull()
    expect(localStorage.getItem('kinora.active_profile.v1')).toBeNull()
    expect(localStorage.getItem('kinora.library.v2')).toBe('{"watchlist":["movie:stale"]}')
    expect(host.textContent).toContain('Retry profile access')
  })

  it.each([
    ['kinora.library.v2','{"watchlist":["movie:private"]}'],
    ['kinora.prefs.v2','{"themeMode":"light"}'],
    ['kinora.library.v1','{"watchlist":["movie:old"]}'],
  ])('cold restarts cannot reconstruct Primary User over retained owner data (%s)',async(key,raw)=>{
    const registry='[{"id":"default","name":"Protected Owner","avatarColor":"#112233","avatarIcon":"user","isKids":true,"createdAt":1}]'
    localStorage.setItem('kinora.profiles.v1',registry)
    localStorage.setItem('kinora.active_profile.v1','default')
    localStorage.setItem(key,raw)
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    expect(currentContext!.activeProfile.name).toBe('Protected Owner')
    await act(async()=>root.unmount())
    // Simulate a cold process with authority records missing, not a
    // same-mounted invalidation or a verified factory-reset transaction.
    localStorage.removeItem('kinora.profiles.v1')
    localStorage.removeItem('kinora.active_profile.v1')
    currentContext=null
    root=createRoot(host)
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    expect(currentContext).toBeNull()
    expect(localStorage.getItem('kinora.profiles.v1')).toBeNull()
    expect(localStorage.getItem('kinora.active_profile.v1')).toBeNull()
    expect(localStorage.getItem(key)).toBe(raw)
    const retry=Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(b=>b.textContent?.includes('Retry profile access'))
    expect(retry).toBeDefined()
    await act(async()=>retry!.click())
    expect(currentContext).toBeNull()
    expect(localStorage.getItem(key)).toBe(raw)
    expect(localStorage.getItem('kinora.profiles.v1')).toBeNull()
    expect(localStorage.getItem('kinora.active_profile.v1')).toBeNull()
  })

  it('does not grant an installed native factory erase lease before a cross-vault erasure implementation exists',async()=>{
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    const old=currentContext!, registry=localStorage.getItem('kinora.profiles.v1')
    vi.mocked(nativeModule.inNativeShell).mockReturnValue(true)
    try{
      expect(old.acquireFactoryResetLease(old.getProfileOwnershipSnapshot())).toBeNull()
      expect(localStorage.getItem('kinora.profiles.v1')).toBe(registry)
    }finally{vi.mocked(nativeModule.inNativeShell).mockReturnValue(false)}
  })

  it('does not let a Kids profile acquire the household factory erase lease',async()=>{
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'kids',name:'Kids',avatarColor:'#112233',avatarIcon:'user',isKids:true,createdAt:1}]))
    localStorage.setItem('kinora.active_profile.v1','kids')
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    expect(currentContext!.acquireFactoryResetLease(currentContext!.getProfileOwnershipSnapshot())).toBeNull()
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('kids')
  })

  it('adds a new household profile and allows switching to it', async () => {
    await act(async () => {
      root.render(
        <ProfileProvider>
          <Harness />
        </ProfileProvider>,
      )
    })

    await act(async () => {
      currentContext?.addProfile('Charlie', true, '#10b981', 'gaming')
    })

    expect(currentContext?.profiles).toHaveLength(2)
    const kidsProfile = currentContext?.profiles.find((p: UserProfile) => p.name === 'Charlie')
    expect(kidsProfile).toBeDefined()
    expect(kidsProfile?.isKids).toBe(true)

    await act(async () => {
      if (kidsProfile) currentContext?.switchProfile(kidsProfile.id)
    })

    expect(currentContext?.activeProfile.name).toBe('Charlie')
    expect(currentContext?.isKidsMode).toBe(true)
  })

  it('generates distinct profile IDs when profiles are created in the same millisecond', async () => {
    await act(async () => {
      root.render(<ProfileProvider><Harness /></ProfileProvider>)
    })

    const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
    let first = ''
    let second = ''
    await act(async () => {
      first = currentContext!.addProfile('First').id
      second = currentContext!.addProfile('Second').id
    })
    now.mockRestore()

    expect(first).not.toBe(second)
    expect(first).toMatch(/^profile-[0-9a-f-]{36}$/)
  })

  it('keeps failed profile edits out of the saved list and merges later same-task changes', async () => {
    await act(async () => {
      root.render(<ProfileProvider><Harness /></ProfileProvider>)
    })
    const key = 'kinora.profiles.v1'
    const original = localStorage.getItem(key)
    const write = localStorage.setItem.bind(localStorage)
    const blocked = vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
      if (name === key) throw new DOMException('Fixture full', 'QuotaExceededError')
      write(name, value)
    })
    try {
      expect(() => currentContext!.addProfile('Temporary')).toThrow()
      expect(() => currentContext!.updateProfile('default', { name: 'Unstored name' })).toThrow()
      expect(currentContext!.profiles.map((profile) => profile.name)).toEqual(['Primary User'])
      expect(localStorage.getItem(key)).toBe(original)
    } finally {
      blocked.mockRestore()
    }

    await act(async () => {
      const added = currentContext!.addProfile('Retry')
      currentContext!.updateProfile(added.id, { name: 'Renamed' })
      currentContext!.addProfile('Another profile')
      const stored = JSON.parse(localStorage.getItem(key)!) as UserProfile[]
      expect(stored.map((profile) => profile.name)).toEqual(['Primary User', 'Renamed', 'Another profile'])
    })
    expect(currentContext!.profiles.map((profile) => profile.name)).toEqual(['Primary User', 'Renamed', 'Another profile'])
  })

  it('manages parental PIN configuration, salted hashing and verification', async () => {
    await act(async () => {
      root.render(
        <ProfileProvider>
          <Harness />
        </ProfileProvider>,
      )
    })

    expect(currentContext?.parentalPin).toBeNull()

    // Rejects non-4-digit PIN
    await act(async () => {
      const res = await currentContext?.setParentalPin('12')
      expect(res?.success).toBe(false)
    })
    expect(currentContext?.parentalPin).toBeNull()

    // Sets valid 4-digit PIN
    await act(async () => {
      const res = await currentContext?.setParentalPin('1234')
      expect(res?.success).toBe(true)
    })

    // Active indicator is truthy, not plaintext
    expect(currentContext?.parentalPin).toBe('****')

    // Confirm plaintext is never stored in localStorage
    expect(localStorage.getItem('kinora.parental_pin.v1')).toBeNull()

    // Confirm salted hash is stored
    const secureRaw = localStorage.getItem('kinora.parental_pin_secure.v1')
    expect(secureRaw).not.toBeNull()
    const secureParsed = JSON.parse(secureRaw!)
    expect(secureParsed.salt).toBeDefined()
    expect(secureParsed.hash).toHaveLength(64)
    expect(secureParsed.hash).not.toBe('1234')

    // Correct PIN verifies
    expect(await currentContext?.verifyParentalPin('1234')).toBe(true)
    // Incorrect PIN fails
    expect(await currentContext?.verifyParentalPin('9999')).toBe(false)

    // Remove PIN
    await act(async () => {
      await currentContext?.setParentalPin(null,'1234')
    })

    expect(currentContext?.parentalPin).toBeNull()
    expect(localStorage.getItem('kinora.parental_pin_secure.v1')).toBeNull()
  })

  it('enforces lockout after 5 consecutive failed PIN attempts', async () => {
    await act(async () => {
      root.render(
        <ProfileProvider>
          <Harness />
        </ProfileProvider>,
      )
    })

    await act(async () => {
      await currentContext?.setParentalPin('4321')
    })

    // 4 failed attempts
    for (let i = 0; i < 4; i++) {
      expect(await currentContext?.verifyParentalPin('0000')).toBe(false)
    }

    // 5th failed attempt triggers lockout
    expect(await currentContext?.verifyParentalPin('0000')).toBe(false)

    // Even the correct PIN is rejected during lockout
    expect(await currentContext?.verifyParentalPin('4321')).toBe(false)
  })

  it('keeps parental PIN state unchanged and reports storage failures', async () => {
    await act(async () => root.render(<ProfileProvider><Harness /></ProfileProvider>))

    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    let result = await currentContext!.setParentalPin('2468')
    expect(result.success).toBe(false)
    expect(currentContext?.parentalPin).toBeNull()
    setItem.mockRestore()

    await act(async () => {
      await currentContext!.setParentalPin('2468')
    })
    const removeItem = vi.spyOn(localStorage, 'removeItem').mockImplementation((key) => {
      if (key === 'kinora.parental_pin_secure.v1') throw new Error('blocked')
    })
    result = await currentContext!.setParentalPin(null,'2468')
    expect(result.success).toBe(false)
    expect(currentContext?.parentalPin).toBe('****')
    expect(localStorage.getItem('kinora.parental_pin_secure.v1')).not.toBeNull()
    removeItem.mockRestore()
  })

  it('enforces PIN challenge when switching from a Kids profile to an Adult profile', async () => {
    await act(async () => {
      root.render(
        <ProfileProvider>
          <Harness />
        </ProfileProvider>,
      )
    })

    await act(async () => {
      await currentContext?.setParentalPin('5678')
      currentContext?.addProfile('Junior', true)
    })

    const junior = currentContext?.profiles.find((p: UserProfile) => p.name === 'Junior')!
    expect(junior).toBeDefined()

    // Switch into Kids profile (allowed without PIN)
    await act(async () => {
      currentContext?.switchProfile(junior.id)
    })

    expect(currentContext?.activeProfile.name).toBe('Junior')
    expect(currentContext?.isKidsMode).toBe(true)

    // Attempting to switch back to adult profile requires PIN
    expect(currentContext?.requiresPinToSwitch('default')).toBe(true)

    // Switching with wrong PIN fails
    let res: { success: boolean; error?: string } = { success: false }
    await act(async () => {
      res = await currentContext?.unlockProfile('default', '0000') ?? { success: false }
    })
    expect(res.success).toBe(false)
    expect(currentContext?.activeProfile.name).toBe('Junior')

    // Switching with correct PIN succeeds
    await act(async () => {
      res = await currentContext?.unlockProfile('default', '5678') ?? { success: false }
    })
    expect(res.success).toBe(true)
    expect(currentContext?.activeProfile.name).toBe('Primary User')
    expect(currentContext?.isKidsMode).toBe(false)
  })

  it.each(['{damaged', '{"salt":"aabb","hash":"bad","version":1}'])(
    'fails closed when saved parental PIN data is corrupt (%s)', async (savedPin) => {
      localStorage.setItem('kinora.profiles.v1', JSON.stringify([
        { id: 'adult', name: 'Adult', avatarColor: '#3b82f6', avatarIcon: 'user', isKids: false, createdAt: 1 },
        { id: 'kids', name: 'Kids', avatarColor: '#10b981', avatarIcon: 'heart', isKids: true, createdAt: 2 },
      ]))
      localStorage.setItem('kinora.active_profile.v1', 'kids')
      localStorage.setItem('kinora.parental_pin_secure.v1', savedPin)

      await act(async () => root.render(<ProfileProvider><Harness /></ProfileProvider>))

      expect(currentContext?.parentalPin).toBe('****')
      expect(await currentContext?.verifyParentalPin('1234')).toBe(false)
      expect(currentContext?.requiresPinToSwitch('adult')).toBe(true)

      let result: { success: boolean; error?: string } = { success: true }
      await act(async () => {
        result = await currentContext!.unlockProfile('adult', '1234')
      })
      expect(result.success).toBe(false)
      expect(result.error).toMatch(/parental PIN data/i)
      expect(currentContext?.activeProfile.id).toBe('kids')
      expect(localStorage.getItem('kinora.parental_pin_secure.v1')).toBe(savedPin)
    },
  )

  it('fails closed when parental PIN storage cannot be read', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'adult', name: 'Adult', avatarColor: '#3b82f6', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'kids', name: 'Kids', avatarColor: '#10b981', avatarIcon: 'heart', isKids: true, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'kids')
    const read = localStorage.getItem.bind(localStorage)
    const readPin = vi.spyOn(localStorage, 'getItem').mockImplementation((key) => {
      if (key === 'kinora.parental_pin_secure.v1') throw new Error('storage unavailable')
      return read(key)
    })

    await act(async () => root.render(<ProfileProvider><Harness /></ProfileProvider>))

    expect(currentContext?.parentalPin).toBe('****')
    expect(currentContext?.requiresPinToSwitch('adult')).toBe(true)
    expect(currentContext?.switchProfileWithPin('adult', '1234').success).toBe(false)
    expect((await currentContext!.unlockProfile('adult','1234')).success).toBe(false)
    expect(currentContext?.activeProfile.id).toBe('kids')
    readPin.mockRestore()
  })

  const pinOwnerFixtures=()=>{
    const adult={id:'adult',name:'Adult',avatarColor:'#3b82f6',avatarIcon:'user',isKids:false,createdAt:1}
    const kids={id:'kids',name:'Kids',avatarColor:'#10b981',avatarIcon:'heart',isKids:true,createdAt:2}
    const sibling={...adult,id:'sibling',name:'Sibling',isKids:true}
    const salt='ab'.repeat(16),pin='2468'
    const legacy={version:1,salt,hash:sha256(`kinora:${salt}:${pin}`)}
    const upgrade={version:2 as const,algorithm:'pbkdf2-sha256',salt,iterations:100_000,hash:pbkdf2Sync(pin,Buffer.from(salt,'hex'),100_000,32,'sha256').toString('hex')}
    return {adult,kids,sibling,legacy,upgrade,pin}
  }
  async function mountPinOwner(targetOwnPin:boolean){
    const fixture=pinOwnerFixtures(),{adult,kids,sibling,legacy}=fixture
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([targetOwnPin?{...adult,pin:JSON.stringify(legacy)}:adult,kids,sibling]))
    localStorage.setItem('kinora.active_profile.v1','kids')
    if(!targetOwnPin)localStorage.setItem('kinora.parental_pin_secure.v1',JSON.stringify(legacy))
    localStorage.setItem('kinora.library.v2.sibling','fixture sibling data')
    vi.mocked(nativeModule.inNativeShell).mockReturnValue(true)
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    return fixture
  }
  it.each([true,false])('native successful protected unlock commits a strong receipt before switching, own target=%s',async targetOwnPin=>{
    const {pin,upgrade,legacy}=await mountPinOwner(targetOwnPin)
    const key=targetOwnPin?'kinora.profiles.v1':'kinora.parental_pin_secure.v1'
    const native=vi.mocked(nativeModule.verifyParentalPin)
    native.mockResolvedValue({valid:true,upgradedPin:upgrade})
    // Synchronous compatibility entry never authorizes a protected target.
    expect(currentContext!.switchProfileWithPin('adult',pin).success).toBe(false)
    expect(native).not.toHaveBeenCalled()
    const order:string[]=[]
    const write=localStorage.setItem.bind(localStorage)
    const observe=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{order.push(k);write(k,v)})
    try{
      await act(async()=>expect(await currentContext!.unlockProfile('adult',pin)).toEqual({success:true}))
      expect(native).toHaveBeenCalledWith(pin,legacy)
      expect(order.indexOf(key)).toBeGreaterThanOrEqual(0)
      expect(order.indexOf('kinora.active_profile.v1')).toBeGreaterThan(order.indexOf(key))
      const saved=JSON.parse(localStorage.getItem(key)!)
      expect(targetOwnPin?JSON.parse(saved.find((p:UserProfile)=>p.id==='adult').pin):saved).toEqual(upgrade)
      expect(localStorage.getItem('kinora.active_profile.v1')).toBe('adult')
      expect(localStorage.getItem('kinora.library.v2.sibling')).toBe('fixture sibling data')
    }finally{observe.mockRestore()}
  })
  it.each([
    {version:1,salt:'ab'.repeat(16),hash:'cd'.repeat(32),algorithm:'pbkdf2-sha256'},
    {salt:'ab'.repeat(16),hash:'cd'.repeat(32),iterations:100_000},
    {version:2,salt:'a'.repeat(33),hash:'cd'.repeat(32),algorithm:'pbkdf2-sha256',iterations:100_000},
    {version:1,salt:'ab'.repeat(16),hash:'cd'.repeat(32)+'\n'},
  ])('malformed household authority cannot be bypassed using a valid target-owned PIN %#',async malformed=>{
    const {adult,kids,sibling,legacy,pin,upgrade}=pinOwnerFixtures()
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{...adult,pin:JSON.stringify(legacy)},kids,sibling]))
    localStorage.setItem('kinora.active_profile.v1','kids')
    const raw=JSON.stringify(malformed)
    localStorage.setItem('kinora.parental_pin_secure.v1',raw)
    vi.mocked(nativeModule.inNativeShell).mockReturnValue(true)
    vi.mocked(nativeModule.verifyParentalPin).mockResolvedValue({valid:true,upgradedPin:upgrade})
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    expect(currentContext!.requiresPinToSwitch('adult')).toBe(true)
    expect(await currentContext!.unlockProfile('adult',pin)).toMatchObject({success:false,requiresPin:true,error:expect.stringMatching(/unreadable/i)})
    expect(nativeModule.verifyParentalPin).not.toHaveBeenCalled()
    expect(localStorage.getItem('kinora.parental_pin_secure.v1')).toBe(raw)
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('kids')
  })
  it('refuses an ambiguous raw household PIN even with a valid target-owned PIN',async()=>{
    const {adult,kids,sibling,legacy,pin,upgrade}=pinOwnerFixtures()
    const registry=JSON.stringify([{...adult,pin:JSON.stringify(legacy)},kids,sibling])
    const raw=JSON.stringify(legacy).replace('"version":1','"version":2,"ver\\u0073ion":1')
    localStorage.setItem('kinora.profiles.v1',registry)
    localStorage.setItem('kinora.active_profile.v1','kids')
    localStorage.setItem('kinora.parental_pin_secure.v1',raw)
    vi.mocked(nativeModule.inNativeShell).mockReturnValue(true)
    vi.mocked(nativeModule.verifyParentalPin).mockResolvedValue({valid:true,upgradedPin:upgrade})
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    expect(currentContext!.requiresPinToSwitch('adult')).toBe(true)
    expect(await currentContext!.unlockProfile('adult',pin)).toMatchObject({success:false,requiresPin:true,error:expect.stringMatching(/unreadable/i)})
    expect(nativeModule.verifyParentalPin).not.toHaveBeenCalled()
    expect(localStorage.getItem('kinora.parental_pin_secure.v1')).toBe(raw)
    expect(localStorage.getItem('kinora.profiles.v1')).toBe(registry)
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('kids')
  })
  it('target-owned PIN upgrade and active transition roll back together when active persistence fails',async()=>{
    const {pin,upgrade}=await mountPinOwner(true)
    const registry=localStorage.getItem('kinora.profiles.v1')
    vi.mocked(nativeModule.verifyParentalPin).mockResolvedValue({valid:true,upgradedPin:upgrade})
    const write=localStorage.setItem.bind(localStorage)
    const blocked=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{
      if(k==='kinora.active_profile.v1'&&v==='adult')throw Error('active write blocked')
      write(k,v)
    })
    try{expect((await currentContext!.unlockProfile('adult',pin)).success).toBe(false)}
    finally{blocked.mockRestore()}
    expect(localStorage.getItem('kinora.profiles.v1')).toBe(registry)
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('kids')
    expect(currentContext!.activeProfile.id).toBe('kids')
  })
  it.each(['registry','active','no-pin'] as const)('household authority change during %s publication retires the owner and rolls back only registry/active bytes',async phase=>{
    const {adult,kids,sibling,legacy,pin,upgrade}=pinOwnerFixtures()
    const original=JSON.stringify([phase==='no-pin'?adult:{...adult,pin:JSON.stringify(phase==='registry'?legacy:upgrade)},kids,sibling])
    localStorage.setItem('kinora.profiles.v1',original)
    localStorage.setItem('kinora.active_profile.v1','kids')
    if(phase!=='no-pin')localStorage.setItem('kinora.parental_pin_secure.v1',JSON.stringify(legacy))
    localStorage.setItem('kinora.library.v2.sibling','fixture sibling data')
    const foreign=JSON.stringify({...legacy,algorithm:'pbkdf2-sha256'})
    vi.mocked(nativeModule.inNativeShell).mockReturnValue(true)
    vi.mocked(nativeModule.verifyParentalPin).mockResolvedValue({valid:true,upgradedPin:phase==='registry'?upgrade:null})
    await act(async()=>root.render(<ProfileProvider><Harness/></ProfileProvider>))
    const retained=currentContext!
    const write=localStorage.setItem.bind(localStorage)
    let replaced=false
    const changed=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{
      write(k,v)
      if(!replaced&&((phase==='registry'&&k==='kinora.profiles.v1'&&v!==original)||
          (phase!=='registry'&&k==='kinora.active_profile.v1'&&v==='adult'))){
        replaced=true
        write('kinora.parental_pin_secure.v1',foreign)
      }
    })
    try{
      await act(async()=>{
        const result=phase==='no-pin'?retained.switchProfileWithPin('adult'):await retained.unlockProfile('adult',pin)
        expect(result.success).toBe(false)
      })
    }finally{changed.mockRestore()}
    expect(replaced).toBe(true)
    expect(localStorage.getItem('kinora.parental_pin_secure.v1')).toBe(foreign)
    expect(localStorage.getItem('kinora.profiles.v1')).toBe(original)
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('kids')
    expect(localStorage.getItem('kinora.library.v2.sibling')).toBe('fixture sibling data')
    expect(retained.isProfileOwnershipCurrent()).toBe(false)
    expect(retained.switchProfileWithPin('adult').success).toBe(false)
    expect(nativeModule.verifyParentalPin).toHaveBeenCalledTimes(phase==='no-pin'?0:1)
  })
  it('unconfirmed household replacement cannot authorize a switch or publish a saved PIN',async()=>{
    const {pin,legacy,upgrade}=await mountPinOwner(false)
    vi.mocked(nativeModule.verifyParentalPin).mockResolvedValue({valid:true,upgradedPin:upgrade})
    const write=localStorage.setItem.bind(localStorage)
    const ignored=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{
      if(k!=='kinora.parental_pin_secure.v1')write(k,v)
    })
    try{expect((await currentContext!.unlockProfile('adult',pin)).success).toBe(false)}
    finally{ignored.mockRestore()}
    expect(localStorage.getItem('kinora.parental_pin_secure.v1')).toBe(JSON.stringify(legacy))
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('kids')
    expect(currentContext!.activeProfile.id).toBe('kids')
  })
  it('foreign household replacement during save is not rolled back or adopted by stale owner',async()=>{
    const {pin,legacy,upgrade}=await mountPinOwner(false)
    vi.mocked(nativeModule.verifyParentalPin).mockResolvedValue({valid:true,upgradedPin:upgrade})
    const foreign=JSON.stringify({...legacy,salt:'ee'.repeat(16)})
    const write=localStorage.setItem.bind(localStorage)
    const changed=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{
      if(k==='kinora.parental_pin_secure.v1'){write(k,foreign);return}
      write(k,v)
    })
    const retained=currentContext!
    try{await act(async()=>expect((await retained.unlockProfile('adult',pin)).success).toBe(false))}
    finally{changed.mockRestore()}
    expect(localStorage.getItem('kinora.parental_pin_secure.v1')).toBe(foreign)
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('kids')
    expect(retained.isProfileOwnershipCurrent()).toBe(false)
    expect(retained.switchProfileWithPin('adult').success).toBe(false)
  })
  it('native incorrect, null, and exception results never unlock correct legacy input',async()=>{
    const {pin,legacy}=await mountPinOwner(false)
    const native=vi.mocked(nativeModule.verifyParentalPin)
    native.mockResolvedValueOnce({valid:false,upgradedPin:null}).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('Private failure'))
    for(let i=0;i<3;i++)expect((await currentContext!.unlockProfile('adult',pin)).success).toBe(false)
    expect(currentContext!.activeProfile.id).toBe('kids')
    expect(JSON.parse(localStorage.getItem('kinora.parental_pin_secure.v1')!)).toEqual(legacy)
    expect(native).toHaveBeenCalledTimes(3)
  })
  it('rejects a late cancelled native receipt and leaves storage unchanged',async()=>{
    const {pin,legacy,upgrade}=await mountPinOwner(false)
    let resolve!: (v:nativeModule.VerifyPinResult)=>void
    vi.mocked(nativeModule.verifyParentalPin).mockReturnValueOnce(new Promise(done=>{resolve=done}))
    let current=true
    const pending=currentContext!.unlockProfile('adult',pin,()=>current)
    expect((await currentContext!.unlockProfile('adult',pin)).success).toBe(false)
    current=false
    resolve({valid:true,upgradedPin:upgrade})
    expect((await pending).success).toBe(false)
    expect(currentContext!.activeProfile.id).toBe('kids')
    expect(JSON.parse(localStorage.getItem('kinora.parental_pin_secure.v1')!)).toEqual(legacy)
  })
  it('rejects a delayed receipt after same active profile A→B→A',async()=>{
    const {pin,legacy,upgrade}=await mountPinOwner(false)
    let resolve!: (v:nativeModule.VerifyPinResult)=>void
    vi.mocked(nativeModule.verifyParentalPin).mockReturnValueOnce(new Promise(done=>{resolve=done}))
    const pending=currentContext!.unlockProfile('adult',pin)
    await act(async()=>{currentContext!.switchProfile('sibling');currentContext!.switchProfile('kids')})
    resolve({valid:true,upgradedPin:upgrade})
    expect((await pending).success).toBe(false)
    expect(currentContext!.activeProfile.id).toBe('kids')
    expect(JSON.parse(localStorage.getItem('kinora.parental_pin_secure.v1')!)).toEqual(legacy)
  })
  it('rejects native receipt after target edit and failed upgrade storage',async()=>{
    const {pin,upgrade}=await mountPinOwner(true)
    let resolve!: (v:nativeModule.VerifyPinResult)=>void
    const native=vi.mocked(nativeModule.verifyParentalPin)
    native.mockReturnValueOnce(new Promise(done=>{resolve=done}))
    const pending=currentContext!.unlockProfile('adult',pin)
    await act(async()=>currentContext!.updateProfile('adult',{name:'Edited target'}))
    resolve({valid:true,upgradedPin:upgrade})
    expect((await pending).success).toBe(false)
    const key='kinora.profiles.v1',previous=localStorage.getItem(key)
    native.mockResolvedValueOnce({valid:true,upgradedPin:upgrade})
    const write=localStorage.setItem.bind(localStorage)
    const blocked=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{if(k===key)throw new Error('storage blocked');write(k,v)})
    try{expect((await currentContext!.unlockProfile('adult',pin)).success).toBe(false)}
    finally{blocked.mockRestore()}
    expect(localStorage.getItem(key)).toBe(previous)
    expect(currentContext!.activeProfile.id).toBe('kids')
  })
  it('parental edit verifies current owner in native and commits only replacement, not late or denied receipts',async()=>{
    const {pin,legacy,upgrade}=await mountPinOwner(false)
    const native=vi.mocked(nativeModule.verifyParentalPin)
    expect((await currentContext!.setParentalPin(null)).success).toBe(false)
    expect(native).not.toHaveBeenCalled()
    native.mockResolvedValueOnce({valid:false,upgradedPin:null})
    expect((await currentContext!.setParentalPin(null,pin)).success).toBe(false)
    expect(JSON.parse(localStorage.getItem('kinora.parental_pin_secure.v1')!)).toEqual(legacy)
    native.mockResolvedValueOnce({valid:true,upgradedPin:upgrade})
    vi.mocked(nativeModule.hashParentalPin).mockResolvedValueOnce(upgrade)
    await act(async()=>expect((await currentContext!.setParentalPin(pin,pin)).success).toBe(true))
    expect(JSON.parse(localStorage.getItem('kinora.parental_pin_secure.v1')!)).toEqual(upgrade)
    native.mockResolvedValueOnce({valid:true,upgradedPin:null})
    await act(async()=>expect((await currentContext!.setParentalPin(null,pin)).success).toBe(true))
    expect(localStorage.getItem('kinora.parental_pin_secure.v1')).toBeNull()
  })

  it('protected Kids cannot change roles, create adult, delete adult, or fall back into adult by deleting current profile',async()=>{
    await mountPinOwner(false)
    const original=localStorage.getItem('kinora.profiles.v1')
    expect(()=>currentContext!.updateProfile('kids',{isKids:false})).toThrow(/unlock an adult/i)
    expect(()=>currentContext!.updateProfile('adult',{name:'No longer protected'})).toThrow(/unlock an adult/i)
    expect(()=>currentContext!.updateProfile('sibling',{isKids:false})).toThrow(/unlock an adult/i)
    expect(()=>currentContext!.addProfile('New adult',false)).toThrow(/unlock an adult/i)
    await expect(currentContext!.deleteProfile('adult')).rejects.toThrow(/unlock an adult/i)
    await expect(currentContext!.deleteProfile('kids')).rejects.toThrow(/switch to another unlocked profile/i)
    expect(localStorage.getItem('kinora.profiles.v1')).toBe(original)
    expect(currentContext!.activeProfile.id).toBe('kids')
    expect(currentContext!.requiresPinToSwitch('adult')).toBe(true)
    expect(currentContext!.switchProfileWithPin('adult').success).toBe(false)
    expect(localStorage.getItem('kinora.library.v2.sibling')).toBe('fixture sibling data')
    // Normal non-security editing and new Kids profile remain available.
    await act(async()=>{currentContext!.updateProfile('kids',{name:'Renamed Kids'});currentContext!.addProfile('New Kids',true)})
    expect(currentContext!.activeProfile.name).toBe('Renamed Kids')
    expect(currentContext!.profiles.some(p=>p.name==='New Kids'&&p.isKids)).toBe(true)
  })
  it('direct legacy optional own PIN parameters cannot create weak records or clear existing protection',async()=>{
    const {legacy}=await mountPinOwner(true)
    expect(()=>currentContext!.addProfile('Unsupported PIN',false,'#3b82f6','user','1111')).toThrow(/PIN setup/i)
    for(const update of [{pin:'1111'},{pin:''},{pin:undefined}])expect(()=>currentContext!.updateProfile('adult',update)).toThrow(/PIN changes/i)
    expect(JSON.parse(currentContext!.profiles.find(p=>p.id==='adult')!.pin!)).toEqual(legacy)
    // No household global PIN: ordinary role editing remains available.
    await act(async()=>currentContext!.updateProfile('kids',{isKids:false}))
    expect(currentContext!.activeProfile.isKids).toBe(false)
    expect(currentContext!.requiresPinToSwitch('adult')).toBe(true)
  })

  it('cleans up scoped profile storage when deleting a profile', async () => {
    await act(async () => {
      root.render(
        <ProfileProvider>
          <Harness />
        </ProfileProvider>,
      )
    })

    let newProfileId = ''
    await act(async () => {
      const p = currentContext?.addProfile('TempUser', false)
      newProfileId = p?.id ?? ''
    })

    // Populate scoped storage keys
    localStorage.setItem(`kinora.library.v2.${newProfileId}`, JSON.stringify({ watched: [] }))
    localStorage.setItem(`kinora.personalMediaLibrary.v1.${newProfileId}`, JSON.stringify({ items: {} }))
    localStorage.setItem(`kinora.binge_settings.v1.${newProfileId}`, JSON.stringify({ enabled: true }))

    expect(localStorage.getItem(`kinora.personalMediaLibrary.v1.${newProfileId}`)).not.toBeNull()

    // Delete profile
    await act(async () => {
      await currentContext?.deleteProfile(newProfileId)
    })

    // Scoped keys must be purged
    expect(localStorage.getItem(`kinora.library.v2.${newProfileId}`)).toBeNull()
    expect(localStorage.getItem(`kinora.personalMediaLibrary.v1.${newProfileId}`)).toBeNull()
    expect(localStorage.getItem(`kinora.binge_settings.v1.${newProfileId}`)).toBeNull()
  })

  it('keeps a profile and reports failure when scoped storage cleanup fails', async () => {
    await act(async () => {
      root.render(<ProfileProvider><Harness /></ProfileProvider>)
    })
    let profileId = ''
    await act(async () => {
      profileId = currentContext!.addProfile('Retained').id
    })
    localStorage.setItem(`kinora.test.${profileId}`, 'data')
    vi.spyOn(localStorage, 'removeItem').mockImplementationOnce(() => { throw new Error('storage blocked') })

    let deleted = true
    await act(async () => {
      deleted = await currentContext!.deleteProfile(profileId)
    })

    expect(deleted).toBe(false)
    expect(currentContext?.profiles.some((profile) => profile.id === profileId)).toBe(true)
    vi.restoreAllMocks()
  })

  it('restores preceding primary-only records if a later local cleanup write fails', async () => {
    await act(async () => { root.render(<ProfileProvider><Harness /></ProfileProvider>) })
    let siblingId = ''
    await act(async () => { siblingId = currentContext!.addProfile('Disposable sibling').id })
    await act(async () => currentContext!.switchProfile(siblingId))
    localStorage.setItem('kinora.library.v2', '{"watchlist":["movie:primary"]}')
    localStorage.setItem('kinora.prefs.v2', '{"theme":"slate"}')
    const originalRemove = localStorage.removeItem.bind(localStorage)
    const remove = vi.spyOn(localStorage, 'removeItem').mockImplementation((key) => {
      if (key === 'kinora.prefs.v2') throw new Error('Fixture storage error')
      originalRemove(key)
    })

    let deleted = true
    try {
      await act(async () => { deleted = await currentContext!.deleteProfile('default') })
      expect(remove).toHaveBeenCalledWith('kinora.library.v2')
      expect(remove).toHaveBeenCalledWith('kinora.prefs.v2')
      expect(deleted).toBe(false)
      expect(currentContext?.profiles.some((profile) => profile.id === 'default')).toBe(true)
      expect(currentContext?.activeProfile.id).toBe(siblingId)
      expect(localStorage.getItem('kinora.library.v2')).toBe('{"watchlist":["movie:primary"]}')
      expect(localStorage.getItem('kinora.prefs.v2')).toBe('{"theme":"slate"}')
    } finally {
      remove.mockRestore()
    }
  })

  it('clears secure Trakt credentials before deleting a native profile', async () => {
    await act(async () => {
      root.render(<ProfileProvider><Harness /></ProfileProvider>)
    })
    let profileId = ''
    await act(async () => { profileId = currentContext!.addProfile('Native profile').id })
    localStorage.setItem(`kinora.library.v2.${profileId}`, JSON.stringify({ watched: ['movie:tmdb:1'] }))
    vi.mocked(nativeModule.isTauri).mockReturnValue(true)
    vi.mocked(nativeModule.clearTraktCredentialsVault).mockResolvedValue(false)

    let deleted = true
    await act(async () => { deleted = await currentContext!.deleteProfile(profileId) })

    expect(nativeModule.clearTraktCredentialsVault).toHaveBeenCalledWith(profileId)
    expect(localStorage.getItem(`kinora.library.v2.${profileId}`)).toContain('movie:tmdb:1')
    expect(deleted).toBe(false)
    expect(currentContext?.profiles.some((profile) => profile.id === profileId)).toBe(true)
  })
})
