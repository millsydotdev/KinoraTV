// @vitest-environment happy-dom
import { act,useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { EncryptedBackupModal } from './EncryptedBackupModal'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { StoreProvider,useStore } from '../state/store'
import { ToastProvider } from './Toast'
import type { KinoraBackupPayload } from '../lib/encryptedBackup'
import * as enc from '../lib/encryptedBackup'
import * as native from '../lib/native'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('../lib/native', async original => {
  const actual=await original<typeof import('../lib/native')>()
  return {...actual, inNativeShell:vi.fn().mockReturnValue(false),
    getAppInfo:vi.fn().mockResolvedValue(null),
    loadSources:vi.fn().mockResolvedValue({sources:[],guides:[],mappings:[],notice:null}),
    saveSources:vi.fn().mockResolvedValue(undefined),
    restartApp:vi.fn().mockResolvedValue(undefined),
    getPlatformMode:vi.fn().mockResolvedValue({mode:'standalone'}),
    getLocalLibraries:vi.fn().mockResolvedValue([]),
    getLocalMediaCatalogue:vi.fn().mockResolvedValue({movies:[],series:[],totalMediaBytes:0})}
})
describe('encrypted backup profile ownership', () => {
  const pass='FixturePass123'
  const lib=(ref:string)=>({favourites:[],watchlist:[ref],progress:{},watched:[],history:[],collections:[],reminders:[],recentSearches:[]})
  const payload:KinoraBackupPayload={app:'Kinora',version:3,exportedAt:'2026-12-01T00:00:00Z',prefs:{},library:lib('movie:incoming')}
  let r:ReturnType<typeof createRoot>; let h:HTMLDivElement
  let complete:ReturnType<typeof vi.fn<() => void>>; let close:ReturnType<typeof vi.fn<() => void>>
  const deferred=<T,>()=>{let resolve!:(v:T)=>void; const promise=new Promise<T>(done=>{resolve=done}); return {promise,resolve}}
  function Switches(){const p=useProfiles(); return <><button onClick={()=>p.switchProfile('sibling-fixture')}>Fixture B</button><button onClick={()=>p.switchProfile('default')}>Fixture A</button><output data-fixture-active>{p.activeProfile.id}</output></>}
  async function mount(mode:'restore'|'export') {
    await act(async()=>{r.render(<MemoryRouter><ProfileProvider><ToastProvider><StoreProvider initialDemo={false}><Switches/><EncryptedBackupModal open mode={mode} onClose={close} onRestoreSuccess={complete}/></StoreProvider></ToastProvider></ProfileProvider></MemoryRouter>)})
  }
  async function click(label:string){const b=[...h.querySelectorAll<HTMLButtonElement>('button')].find(x=>x.textContent?.trim()===label);expect(b).toBeDefined();await act(async()=>b!.click())}
  async function input(selector:string,value:string){const e=h.querySelector<HTMLInputElement>(selector)!;const set=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value')?.set;set!.call(e,value);await act(async()=>e.dispatchEvent(new Event('input',{bubbles:true})))}
  async function submit(){await act(async()=>{h.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))})}
  async function choose(file:File){const e=h.querySelector<HTMLInputElement>('dialog input[type=file]')!;Object.defineProperty(e,'files',{configurable:true,value:[file]});await act(async()=>e.dispatchEvent(new Event('change',{bubbles:true})));await input('#restore-pass',pass)}
  const review=()=>h.textContent?.includes('Step 2 of 2: Pre-Flight Review & Migration')
  const bytes=()=>[localStorage.getItem('kinora.library.v2'),localStorage.getItem('kinora.library.v2.sibling-fixture'),localStorage.getItem(enc.BACKUP_HISTORY_STORAGE_KEY)]
  beforeEach(()=>{localStorage.clear();vi.restoreAllMocks();localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Fixture A',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},{id:'sibling-fixture',name:'Fixture B',avatarColor:'#123456',avatarIcon:'star',isKids:false,createdAt:2}]));localStorage.setItem('kinora.active_profile.v1','default');localStorage.setItem('kinora.library.v2',JSON.stringify(lib('movie:old-a')));localStorage.setItem('kinora.library.v2.sibling-fixture',JSON.stringify(lib('movie:old-b')));h=document.createElement('div');document.body.append(h);r=createRoot(h);complete=vi.fn<() => void>();close=vi.fn<() => void>()})
  afterEach(async()=>{vi.mocked(native.inNativeShell).mockReturnValue(false);await act(async()=>r.unmount());h.remove();vi.restoreAllMocks();localStorage.clear()})
  it.each([false,true])('drops a late encrypted inspection after a profile change (round-trip=%s)',async(roundTrip)=>{
    const encrypted=await enc.encryptBackupPayload(payload,pass)
    vi.spyOn(enc,'decryptBackupPayload').mockResolvedValue(payload)
    const f=new File([encrypted],'fixture.kinorabackup')
    const wait=deferred<ArrayBuffer>()
    const read=vi.spyOn(f,'arrayBuffer').mockReturnValue(wait.promise)
    await mount('restore'); const previous=bytes();await choose(f);await submit()
    expect(read).toHaveBeenCalledTimes(1)
    await click('Fixture B');expect(h.querySelector('[data-fixture-active]')?.textContent).toBe('sibling-fixture')
    if(roundTrip){await click('Fixture A');expect(h.querySelector('[data-fixture-active]')?.textContent).toBe('default')}
    await act(async()=>{wait.resolve(encrypted);await wait.promise})
    await vi.waitFor(()=>expect(h.textContent?.includes('Verifying...')).toBe(false))
    expect(review()).toBe(false);expect(bytes()).toEqual(previous);expect(complete).not.toHaveBeenCalled()
  })
  it('invalidates an inspected backup review across an A-to-B-to-A profile round trip',async()=>{
    const encrypted=await enc.encryptBackupPayload(payload,pass)
    vi.spyOn(enc,'decryptBackupPayload').mockResolvedValue(payload)
    await mount('restore');const before=bytes()
    await choose(new File([encrypted],'fixture.kinorabackup'));await submit()
    await vi.waitFor(()=>expect(review()).toBe(true))

    await click('Fixture B')
    await vi.waitFor(()=>expect(review()).toBe(false))
    await click('Fixture A')
    await vi.waitFor(()=>expect(review()).toBe(false))
    expect(h.querySelector('[data-fixture-active]')?.textContent).toBe('default')
    expect([...h.querySelectorAll('button')].some(x=>x.textContent?.includes('Apply Restoration & Migrate'))).toBe(false)
    expect(bytes()).toEqual(before)
    expect(complete).not.toHaveBeenCalled()
  })
  it('drops a late inspection when its review modal is unmounted and reopened',async()=>{
    const encrypted=await enc.encryptBackupPayload(payload,pass)
    const wait=deferred<ArrayBuffer>()
    const file=new File([encrypted],'fixture.kinorabackup')
    const read=vi.spyOn(file,'arrayBuffer').mockReturnValue(wait.promise)
    const decrypt=vi.spyOn(enc,'decryptBackupPayload').mockResolvedValue(payload)
    function ModalHost(){
      const [visible,setVisible]=useState(true)
      return <><button onClick={()=>setVisible(false)}>Hide backup fixture</button><button onClick={()=>setVisible(true)}>Show backup fixture</button>{visible&&<EncryptedBackupModal open mode="restore" onClose={close} onRestoreSuccess={complete}/>}</>
    }
    await act(async()=>{r.render(<MemoryRouter><ProfileProvider><ToastProvider><StoreProvider initialDemo={false}><Switches/><ModalHost/></StoreProvider></ToastProvider></ProfileProvider></MemoryRouter>)})
    const before=bytes()
    await choose(file);await submit()
    expect(read).toHaveBeenCalledTimes(1)
    await click('Hide backup fixture')
    expect(h.querySelector('dialog')).toBeNull()

    await act(async()=>{wait.resolve(encrypted);await wait.promise})
    expect(decrypt).not.toHaveBeenCalled()
    await click('Show backup fixture')
    expect(review()).toBe(false)
    expect(h.querySelector<HTMLInputElement>('#restore-pass')?.value).toBe('')
    expect(bytes()).toEqual(before)
    expect(complete).not.toHaveBeenCalled()
  })
  it('does not restore an inspected A backup from stale second-window state',async()=>{
    const encrypted=await enc.encryptBackupPayload(payload,pass)
    vi.spyOn(enc,'decryptBackupPayload').mockResolvedValue(payload)
    await mount('restore');const before=bytes();await choose(new File([encrypted],'fixture.kinorabackup'));await submit()
    await vi.waitFor(()=>expect(review()).toBe(true))
    const section=[...h.querySelectorAll<HTMLInputElement>('dialog input[type=checkbox]')].find(x=>!x.disabled&&x.closest('label')?.textContent?.includes('Personal Library (Favourites, Watchlist, Watch Progress)'))!
    expect(section).toBeDefined()
    await act(async()=>section.click())
    const apply=[...h.querySelectorAll<HTMLButtonElement>('dialog button')].find(x=>x.textContent?.includes('Apply Restoration & Migrate'))!
    expect(apply.disabled).toBe(false)
    localStorage.setItem('kinora.active_profile.v1','sibling-fixture')
    await act(async()=>apply.click())
    await vi.waitFor(()=>expect(h.textContent?.includes('Restoring...')).toBe(false))
    expect(bytes()).toEqual(before);expect(complete).not.toHaveBeenCalled()
  })
  it('holds the real profile restore lease through view unmount, refuses overlap, and records the completed originating owner only',async()=>{
    // Authored fixture with a native-shaped deferred save boundary. The actual
    // modal, ProfileProvider, StoreProvider, transaction and history run here.
    const incomingNative:native.SavedState={sources:[{id:'pl-restore-lease-source',name:'Authored local fixture',origin:'file',url:null,label:'fixture.m3u',addedAt:1,lastSuccess:null,skipped:0,duplicates:0,channels:[]}],guides:[],mappings:[]}
    const oldSource:native.SavedSource={...incomingNative.sources[0]!,id:'pl-prior-source',name:'Prior local fixture'}
    let capturedStore:ReturnType<typeof useStore>|null=null
    const getCapturedStore=():ReturnType<typeof useStore>=>{if(!capturedStore)throw Error('Store not ready');return capturedStore}
    const incoming={...payload,nativeSourcesState:incomingNative}
    const encrypted=await enc.encryptBackupPayload(incoming,pass)
    vi.spyOn(enc,'decryptBackupPayload').mockResolvedValue(incoming)
    let storedNative:native.SavedState={sources:[oldSource],guides:[],mappings:[]}
    const pending=deferred<void>(),started=deferred<void>()
    vi.mocked(native.loadSources).mockImplementation(async()=>({...storedNative,notice:null}))
    vi.mocked(native.saveSources).mockImplementation(async saved=>{
      // Ignore unrelated StoreProvider initialization saves. Only this fixture
      // source identifies the actual restore operation.
      if(!saved.sources.some(source=>source.id==='pl-restore-lease-source'))return
      started.resolve()
      await pending.promise
      storedNative=structuredClone(saved)
    })
    function ModalHost(){
      capturedStore=useStore()
      const [visible,setVisible]=useState(true)
      return <><Switches/><button onClick={()=>setVisible(false)}>Hide backup fixture</button>
        <button onClick={()=>setVisible(true)}>Show backup fixture</button>
        {visible&&<EncryptedBackupModal open mode="restore" onClose={close} onRestoreSuccess={complete}/>}</>
    }
    const pickSections=async()=>{
      await choose(new File([encrypted],'fixture.kinorabackup'));await submit()
      await vi.waitFor(()=>expect(review()).toBe(true))
      for(const label of ['Sources, Playlists, EPG Guides, Mappings, and Local Folders','Personal Library (Favourites, Watchlist, Watch Progress)']){
        const section=[...h.querySelectorAll<HTMLInputElement>('dialog input[type=checkbox]')].find(x=>!x.disabled&&x.closest('label')?.textContent?.includes(label))
        expect(section).toBeDefined();await act(async()=>section!.click())
      }
      const apply=[...h.querySelectorAll<HTMLButtonElement>('dialog button')].find(x=>x.textContent?.includes('Apply Restoration & Migrate'))
      expect(apply?.disabled).toBe(false)
      await act(async()=>apply!.click())
    }
    await act(async()=>{r.render(<MemoryRouter><ProfileProvider><ToastProvider><StoreProvider initialDemo={false}><ModalHost/></StoreProvider></ToastProvider></ProfileProvider></MemoryRouter>)})
    try{
      await vi.waitFor(()=>expect(capturedStore?.playlists.map(item=>item.id)).toEqual(['pl-prior-source']))
      await click('Fixture B')
      expect(h.querySelector('[data-fixture-active]')?.textContent).toBe('sibling-fixture')
      await pickSections()
      await vi.waitFor(()=>expect(native.saveSources).toHaveBeenCalledWith(incomingNative,expect.any(Object)))
      await started.promise
      const staleStore=getCapturedStore()
      expect(staleStore.playlists.map(item=>item.id)).toEqual(['pl-prior-source'])
      const report:native.PlaylistReport={channels:[],skipped:0,duplicates:0,warnings:[],host:null}
      const nextInput={name:'After reload',origin:'file' as const,url:null,label:'after.m3u'}
      expect(()=>staleStore.addPlaylist(nextInput,report)).toThrow(/reload sources before editing/i)
      await click('Fixture A')
      expect(h.querySelector('[data-fixture-active]')?.textContent).toBe('sibling-fixture')
      await click('Hide backup fixture')
      expect(h.querySelector('dialog')).toBeNull()
      await click('Fixture A')
      expect(h.querySelector('[data-fixture-active]')?.textContent).toBe('sibling-fixture')
      await click('Show backup fixture')
      await pickSections()
      expect(h.textContent).toContain('Another restoration or profile operation is in progress.')
      await click('Hide backup fixture')
      await act(async()=>pending.resolve())
      await vi.waitFor(()=>expect(enc.loadBackupHistory('sibling-fixture')).toHaveLength(1))
      expect(enc.loadBackupHistory('sibling-fixture')[0]?.action).toBe('restore')
      expect(enc.loadBackupHistory('default')).toEqual([])
      expect(JSON.parse(localStorage.getItem('kinora.library.v2.sibling-fixture')!).watchlist).toEqual(['movie:old-b','movie:incoming'])
      expect(JSON.parse(localStorage.getItem('kinora.library.v2')!).watchlist).toEqual(['movie:old-a'])
      expect(complete).not.toHaveBeenCalled();expect(close).not.toHaveBeenCalled()
      expect(h.textContent).not.toContain('Encrypted backup restored and migrated successfully.')
      await vi.waitFor(()=>expect(h.textContent).toContain('Source settings were restored and verified in durable storage.'))
      expect(()=>staleStore.addPlaylist(nextInput,report)).toThrow(/reload sources before editing/i)
      expect(storedNative.sources.map(item=>item.id)).toEqual(['pl-restore-lease-source'])
      expect(h.querySelector('.source-recovery-startup')?.textContent).toContain('Restart Kinora')
      const restarts=vi.mocked(native.restartApp).mock.calls.length
      const reads=vi.mocked(native.loadSources).mock.calls.length
      const saves=vi.mocked(native.saveSources).mock.calls.length
      // The browser has no native restart command. Prove its manual-reopen
      // refusal before explicitly admitting the native-shaped boundary.
      expect(native.inNativeShell()).toBe(false)
      await click('Restart Kinora')
      expect(h.querySelector('.source-recovery-startup [role="alert"]')?.textContent).toContain('Close and reopen Kinora manually')
      expect(vi.mocked(native.restartApp)).toHaveBeenCalledTimes(restarts)
      expect(vi.mocked(native.loadSources)).toHaveBeenCalledTimes(reads)
      expect(()=>staleStore.addPlaylist(nextInput,report)).toThrow(/reload sources before editing/i)
      expect(vi.mocked(native.saveSources)).toHaveBeenCalledTimes(saves)
      expect(storedNative.sources.map(item=>item.id)).toEqual(['pl-restore-lease-source'])
      vi.mocked(native.inNativeShell).mockReturnValue(true)
      try { await click('Restart Kinora') }
      finally { vi.mocked(native.inNativeShell).mockReturnValue(false) }
      expect(vi.mocked(native.restartApp)).toHaveBeenCalledTimes(restarts+1)
      expect(h.querySelector('.source-recovery-startup')?.textContent).toContain('Restarting')
      expect(vi.mocked(native.loadSources)).toHaveBeenCalledTimes(reads)
      expect(()=>staleStore.addPlaylist(nextInput,report)).toThrow(/reload sources before editing/i)
      expect(storedNative.sources.map(item=>item.id)).toEqual(['pl-restore-lease-source'])
      // Acknowledged restart is not an in-place reload. Mount a new
      // renderer generation using the same exact durable native-shaped
      // source receipt and local profile/history bytes.
      function RestartedHost(){capturedStore=useStore();return <Switches/>}
      await act(async()=>r.unmount());r=createRoot(h)
      await act(async()=>r.render(<MemoryRouter><ProfileProvider><ToastProvider><StoreProvider initialDemo={false}><RestartedHost/></StoreProvider></ToastProvider></ProfileProvider></MemoryRouter>))
      await vi.waitFor(()=>expect(capturedStore?.playlists.map(item=>item.id)).toEqual(['pl-restore-lease-source']))
      expect(vi.mocked(native.loadSources).mock.calls.length).toBeGreaterThan(reads)
      expect(h.querySelector('[data-fixture-active]')?.textContent).toBe('sibling-fixture')
      expect(h.querySelector('.source-recovery-startup')).toBeNull()
      expect(enc.loadBackupHistory('sibling-fixture')).toHaveLength(1)
      expect(enc.loadBackupHistory('default')).toEqual([])
      expect(()=>staleStore.addPlaylist(nextInput,report)).toThrow(/reload sources before editing/i)
      await act(async()=>{getCapturedStore().addPlaylist(nextInput,report)})
      await vi.waitFor(()=>expect(storedNative.sources.map(item=>item.name)).toEqual(['Authored local fixture','After reload']))
      await click('Fixture A')
      expect(h.querySelector('[data-fixture-active]')?.textContent).toBe('default')
    }finally{
      // Release the authored deferred boundary even after a failed assertion.
      pending.resolve()
      await act(async()=>{await pending.promise})
      vi.mocked(native.loadSources).mockResolvedValue({sources:[],guides:[],mappings:[],notice:null})
      vi.mocked(native.saveSources).mockResolvedValue(undefined)
    }
  })
  it('never encrypts or downloads a vault after the current library becomes unreadable',async()=>{
    const key='kinora.library.v2',corrupt='{ "watchlist": ['
    const crypt=vi.spyOn(enc,'encryptBackupPayload')
    const download=vi.spyOn(enc,'triggerBackupDownload').mockImplementation(()=>{})
    await mount('export')
    const previous=bytes()
    localStorage.setItem(key,corrupt)
    await input('#enc-pass',pass);await input('#enc-pass-confirm',pass);await submit()
    await vi.waitFor(()=>expect(h.textContent).toContain('No vault file was created'))
    expect(crypt).not.toHaveBeenCalled();expect(download).not.toHaveBeenCalled()
    expect(bytes()).toEqual([corrupt,previous[1],previous[2]])
    expect(close).not.toHaveBeenCalled()
  })
  it('reports a backup download request without claiming browser or OS completion',async()=>{
    const encrypted=new Uint8Array([1,2,3,4]).buffer
    vi.spyOn(enc,'encryptBackupPayload').mockResolvedValue(encrypted)
    const download=vi.spyOn(enc,'triggerBackupDownload').mockImplementation(()=>{})
    await mount('export')
    await input('#enc-pass',pass);await input('#enc-pass-confirm',pass);await submit()
    await vi.waitFor(()=>expect(download).toHaveBeenCalledTimes(1))
    expect(download).toHaveBeenCalledExactlyOnceWith(encrypted,'kinora-vault')
    expect(h.textContent).toContain('Encrypted backup download requested.')
    expect(h.textContent).not.toContain('downloaded successfully')
    const history=enc.loadBackupHistory('default')
    expect(history).toHaveLength(1)
    expect(history[0]?.action).toBe('export')
    expect(history[0]?.summary).toMatch(/^Download requested:/)
    expect(history[0]?.summary).not.toMatch(/^Exported\b/)
    expect(close).toHaveBeenCalledTimes(1)
  })
  it('does not record an export history request when browser download initiation throws',async()=>{
    vi.spyOn(enc,'encryptBackupPayload').mockResolvedValue(new Uint8Array([1,2,3,4]).buffer)
    vi.spyOn(enc,'triggerBackupDownload').mockImplementation(()=>{throw new Error('Fixture download initiation refused')})
    await mount('export')
    await input('#enc-pass',pass);await input('#enc-pass-confirm',pass);await submit()
    await vi.waitFor(()=>expect(h.querySelector('[role="alert"]')?.textContent).toContain('Fixture download initiation refused'))
    expect(enc.loadBackupHistory('default')).toEqual([])
    expect(close).not.toHaveBeenCalled()
  })
  it('refuses a deferred vault download if the exact current library changes while encryption is pending',async()=>{
    const encrypted=await enc.encryptBackupPayload(payload,pass)
    const wait=deferred<ArrayBuffer>()
    const crypt=vi.spyOn(enc,'encryptBackupPayload').mockReturnValueOnce(wait.promise)
    const download=vi.spyOn(enc,'triggerBackupDownload').mockImplementation(()=>{})
    await mount('export');const previous=bytes()
    await input('#enc-pass',pass);await input('#enc-pass-confirm',pass);await submit()
    await vi.waitFor(()=>expect(crypt).toHaveBeenCalledTimes(1))
    const corrupt='{ "watchlist": ['
    localStorage.setItem('kinora.library.v2',corrupt)
    await act(async()=>{wait.resolve(encrypted);await wait.promise})
    await vi.waitFor(()=>expect(h.textContent).toContain('No vault file was created'))
    expect(download).not.toHaveBeenCalled();expect(bytes()).toEqual([corrupt,previous[1],previous[2]])
    expect(close).not.toHaveBeenCalled()
  })
  it('refuses an inspected vault before any restoration transaction when the current library becomes unreadable',async()=>{
    const encrypted=await enc.encryptBackupPayload(payload,pass)
    vi.spyOn(enc,'decryptBackupPayload').mockResolvedValue(payload)
    const transaction=vi.spyOn(enc,'executeTransactionalRestore')
    await mount('restore');const previous=bytes()
    await choose(new File([encrypted],'fixture.kinorabackup'));await submit()
    await vi.waitFor(()=>expect(review()).toBe(true))
    const section=[...h.querySelectorAll<HTMLInputElement>('dialog input[type=checkbox]')].find(x=>!x.disabled&&x.closest('label')?.textContent?.includes('Personal Library (Favourites, Watchlist, Watch Progress)'))!
    await act(async()=>section.click())
    const corrupt='{ "watchlist": ['
    localStorage.setItem('kinora.library.v2',corrupt)
    const apply=[...h.querySelectorAll<HTMLButtonElement>('dialog button')].find(x=>x.textContent?.includes('Apply Restoration & Migrate'))!
    expect(apply.disabled).toBe(false)
    await act(async()=>apply.click())
    await vi.waitFor(()=>expect(h.textContent).toContain('No vault changes were made'))
    expect(transaction).not.toHaveBeenCalled();expect(bytes()).toEqual([corrupt,previous[1],previous[2]])
    expect(complete).not.toHaveBeenCalled();expect(close).not.toHaveBeenCalled()
  })
  it('restores exact prior partial library bytes through the owned vault lease after a later personal-media write refusal',async()=>{
    const priorRaw='{ "watchlist" : ["movie:old-a"] }'
    localStorage.setItem('kinora.library.v2',priorRaw)
    const itemId='fixture-raw-rollback-resource'
    const incoming:KinoraBackupPayload={...payload,personalMedia:JSON.stringify({
      app:'Kinora',version:1,items:{[itemId]:{resourceId:itemId,addedAt:1,isFavourite:true}},customResources:{},
    })}
    const encrypted=await enc.encryptBackupPayload(incoming,pass)
    vi.spyOn(enc,'decryptBackupPayload').mockResolvedValue(incoming)
    let libraryAtLaterRefusal:string|null=null
    let refusals=0
    await mount('restore')
    const previous=bytes()
    const priorPersonal=localStorage.getItem('kinora.personalMediaLibrary.v1')
    expect(previous[0]).toBe(priorRaw)
    const write=localStorage.setItem.bind(localStorage)
    const storageWrite=vi.spyOn(localStorage,'setItem').mockImplementation((key,value)=>{
      if(key==='kinora.personalMediaLibrary.v1'&&value.includes(itemId)){
        refusals++
        libraryAtLaterRefusal=localStorage.getItem('kinora.library.v2')
        throw new DOMException('Authored later personal-media storage refusal','QuotaExceededError')
      }
      write(key,value)
    })
    try{
      await choose(new File([encrypted],'fixture.kinorabackup'));await submit()
      await vi.waitFor(()=>expect(review()).toBe(true))
      for(const label of ['Personal Media Library, Saved Resources, and Ratings','Personal Library (Favourites, Watchlist, Watch Progress)']){
        const section=[...h.querySelectorAll<HTMLInputElement>('dialog input[type=checkbox]')].find(x=>!x.disabled&&x.closest('label')?.textContent?.includes(label))
        expect(section).toBeDefined();await act(async()=>section!.click())
      }
      const apply=[...h.querySelectorAll<HTMLButtonElement>('dialog button')].find(x=>x.textContent?.includes('Apply Restoration & Migrate'))!
      expect(apply.disabled).toBe(false)
      await act(async()=>apply.click())
      await vi.waitFor(()=>expect(h.querySelector('.enc-backup-error[role="alert"]')?.textContent).toContain('The changes made by this attempt were reverted.'))
      expect(refusals).toBe(1)
      expect(libraryAtLaterRefusal).not.toBeNull()
      expect(JSON.parse(libraryAtLaterRefusal!).watchlist).toEqual(['movie:old-a','movie:incoming'])
      expect(bytes()).toEqual(previous)
      expect(localStorage.getItem('kinora.personalMediaLibrary.v1')).toBe(priorPersonal)
      expect(close).not.toHaveBeenCalled();expect(complete).not.toHaveBeenCalled()
    }finally{storageWrite.mockRestore()}
  })
  it('never downloads a deferred export started by the departed owner',async()=>{
    const encrypted=await enc.encryptBackupPayload(payload,pass)
    const wait=deferred<ArrayBuffer>()
    const crypt=vi.spyOn(enc,'encryptBackupPayload').mockReturnValueOnce(wait.promise)
    const download=vi.spyOn(enc,'triggerBackupDownload').mockImplementation(()=>{})
    await mount('export');const previous=bytes();await input('#enc-pass',pass);await input('#enc-pass-confirm',pass);await submit()
    await vi.waitFor(()=>expect(crypt).toHaveBeenCalledTimes(1));await click('Fixture B')
    await act(async()=>{wait.resolve(encrypted);await wait.promise})
    expect(download).not.toHaveBeenCalled();expect(bytes()).toEqual(previous);expect(complete).not.toHaveBeenCalled()
  })
  it('never permits the stale source owner to replace a restored durable catalogue',async()=>{
    const {useStore}=await import('../state/store')
    const make=(id:string,name:string):native.SavedSource=>({id,name,origin:'file',url:null,label:'authored.m3u',addedAt:1,lastSuccess:null,skipped:0,duplicates:0,channels:[]})
    const old=make('pl-prior-source','Prior A'),replacement=make('pl-restored-source','Restored B')
    let disk:native.SavedState={sources:[old],guides:[],mappings:[],xtreamSources:[]}
    const incoming:KinoraBackupPayload={app:'Kinora',version:3,exportedAt:'2026-12-01T00:00:00Z',prefs:{},library:{},nativeSourcesState:{sources:[replacement],guides:[],mappings:[],xtreamSources:[]}}
    const encrypted=await enc.encryptBackupPayload(incoming,pass);vi.spyOn(enc,'decryptBackupPayload').mockResolvedValue(incoming)
    const writes:string[][]=[]
    vi.mocked(native.loadSources).mockImplementation(async()=>({...structuredClone(disk),notice:null}))
    vi.mocked(native.saveSources).mockImplementation(async saved=>{disk=structuredClone(saved);writes.push(saved.sources.map(x=>x.name))})
    let current:ReturnType<typeof useStore>|null=null
    const getCurrent=():ReturnType<typeof useStore>=>{if(!current)throw Error('Store not ready');return current}
    function Capture(){current=useStore();return null}
    function Host(){return <><Capture/><EncryptedBackupModal open mode="restore" onClose={close} onRestoreSuccess={complete}/></>}
    await act(async()=>r.render(<MemoryRouter><ProfileProvider><ToastProvider><StoreProvider initialDemo={false}><Host/></StoreProvider></ToastProvider></ProfileProvider></MemoryRouter>))
    try{
      await vi.waitFor(()=>expect(current?.playlists.map(x=>x.id)).toEqual([old.id]))
      const stale=getCurrent()
      await choose(new File([encrypted],'fixture.kinorabackup'));await submit();await vi.waitFor(()=>expect(review()).toBe(true))
      const sources=[...h.querySelectorAll<HTMLInputElement>('dialog input[type=checkbox]')].find(x=>!x.disabled&&x.closest('label')?.textContent?.includes('Sources, Playlists, EPG Guides, Mappings, and Local Folders'))!
      expect(sources).toBeDefined();await act(async()=>sources.click())
      const apply=[...h.querySelectorAll<HTMLButtonElement>('dialog button')].find(x=>x.textContent?.includes('Apply Restoration & Migrate'))!
      await act(async()=>apply.click());await vi.waitFor(()=>expect(disk.sources.map(x=>x.id)).toEqual([replacement.id]))
      await vi.waitFor(()=>expect(enc.loadBackupHistory('default')).toHaveLength(1))
      const report:native.PlaylistReport={channels:[],skipped:0,duplicates:0,warnings:[],host:null}
      const addition={name:'Added C',origin:'file' as const,url:null,label:'added.m3u'}
      let refusal:unknown;await act(async()=>{try{stale.addPlaylist(addition,report)}catch(error){refusal=error}})
      if(!refusal)await vi.waitFor(()=>expect(disk.sources.some(x=>x.name==='Added C')).toBe(true))
      expect(disk.sources.map(x=>x.name)).toEqual(['Restored B'])
      expect(refusal).toBeInstanceOf(Error);expect((refusal as Error).message).toMatch(/reload sources before editing/i)
      expect(writes.some(names=>names.includes('Added C')&&!names.includes('Restored B'))).toBe(false)
      expect(h.querySelector('.source-recovery-startup')?.textContent).toContain('Restart Kinora')
      const restarts=vi.mocked(native.restartApp).mock.calls.length
      const reads=vi.mocked(native.loadSources).mock.calls.length
      const saves=vi.mocked(native.saveSources).mock.calls.length
      // The browser has no native restart command. Prove its manual-reopen
      // refusal before explicitly admitting the native-shaped boundary.
      expect(native.inNativeShell()).toBe(false)
      await click('Restart Kinora')
      expect(h.querySelector('.source-recovery-startup [role="alert"]')?.textContent).toContain('Close and reopen Kinora manually')
      expect(vi.mocked(native.restartApp)).toHaveBeenCalledTimes(restarts)
      expect(vi.mocked(native.loadSources)).toHaveBeenCalledTimes(reads)
      expect(()=>stale.addPlaylist(addition,report)).toThrow(/reload sources before editing/i)
      expect(vi.mocked(native.saveSources)).toHaveBeenCalledTimes(saves)
      expect(disk.sources.map(x=>x.name)).toEqual(['Restored B'])
      vi.mocked(native.inNativeShell).mockReturnValue(true)
      try { await click('Restart Kinora') }
      finally { vi.mocked(native.inNativeShell).mockReturnValue(false) }
      expect(vi.mocked(native.restartApp)).toHaveBeenCalledTimes(restarts+1)
      expect(h.querySelector('.source-recovery-startup')?.textContent).toContain('Restarting')
      expect(vi.mocked(native.loadSources)).toHaveBeenCalledTimes(reads)
      expect(()=>stale.addPlaylist(addition,report)).toThrow(/reload sources before editing/i)
      expect(disk.sources.map(x=>x.name)).toEqual(['Restored B'])
      // Restart the authored renderer fixture; only disk state survives.
      await act(async()=>r.unmount());r=createRoot(h)
      await act(async()=>r.render(<MemoryRouter><ProfileProvider><ToastProvider><StoreProvider initialDemo={false}><Capture/></StoreProvider></ToastProvider></ProfileProvider></MemoryRouter>))
      await vi.waitFor(()=>expect(current?.playlists.map(x=>x.id)).toEqual([replacement.id]))
      expect(vi.mocked(native.loadSources).mock.calls.length).toBeGreaterThan(reads)
      expect(h.querySelector('.source-recovery-startup')).toBeNull()
      expect(enc.loadBackupHistory('default')).toHaveLength(1)
      expect(()=>stale.addPlaylist(addition,report)).toThrow(/reload sources before editing/i)
      await act(async()=>{getCurrent().addPlaylist(addition,report)})
      await vi.waitFor(()=>expect(disk.sources.map(x=>x.name)).toEqual(['Restored B','Added C']))
      expect(getCurrent().playlists.map(x=>x.name)).toEqual(['Restored B','Added C'])
    }finally{
      vi.mocked(native.loadSources).mockResolvedValue({sources:[],guides:[],mappings:[],notice:null})
      vi.mocked(native.saveSources).mockResolvedValue(undefined)
    }
  })

})
