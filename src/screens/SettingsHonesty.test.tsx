// @vitest-environment happy-dom
import { act, StrictMode, useLayoutEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { ProfilePreferenceFeedback } from '../components/ProfilePreferenceFeedback'
import { StoreProvider, useStore, sanitizePrefs, defaultPrefs } from '../state/store'
import { createSource } from '../state/playlists'
import { appearanceLookSettings, saveAppearanceLooks } from '../lib/appearanceLooks'
import { classicMaterial, materialPresetValues, readMaterialEnvironment, resolveMaterial } from '../lib/material'
import { applyThemeTokensToElement, resolveAppearance } from '../lib/theme'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { LocalMediaProvider } from '../state/localMedia'
import { Settings, SETTING_DIRECT_LINKS } from './Settings'
import { Setup } from './Setup'
import { Sources } from './Sources'
import { LocalMediaTab } from './LocalMediaTab'
import * as native from '../lib/native'
import { clientSyncManager } from '../lib/clientSync'
import { handleRemoteBack } from '../lib/remoteNav'
import { getTopOverlay } from '../lib/overlayFocus'
import { AI_VOICE_CONFIG_STORAGE_KEY, DEFAULT_AI_VOICE_CONFIG, useVoiceAndAgentOwner, voiceAndAgentManager } from '../lib/voiceAndAgent'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import { registerLocalMediaLookups, registerRecordingLookup, registerResourceLookup } from '../data/refs'
import { encryptBackupPayload, type KinoraBackupPayload } from '../lib/encryptedBackup'
import { loadXtreamFallbackStore } from '../lib/xtreamFallback'
import { loadCustomArtworks, type CustomArtworkRecord } from '../state/customArtwork'
import { loadBouquetConfig } from '../lib/bouquetManager'
import { loadSmartCollections } from '../lib/smartCollections'
import { readLocalMusicPlaylists } from '../lib/localMusicPlaylists'
import { getEpisodePlaybackProgress, getPodcastSubscriptions } from '../state/podcastSubscriptions'
import { readBookProgress } from '../lib/bookParser'
import { mediaServerManager } from '../lib/mediaServer'
import { getOpdsCatalogs } from '../state/opdsCatalogs'
import { loadSavedStalkerPortals } from '../lib/stalker'

vi.mock('../lib/native', async (original) => {
  const actual = await original<typeof import('../lib/native')>()
  return {
    ...actual,
    getAppInfo: vi.fn().mockResolvedValue({
      name: 'Kinora',
      version: '0.6.0',
      profile: 'release',
      os: 'linux',
      arch: 'x86_64',
      tauriVersion: '2.0.0',
      commitHash: 'test-commit',
      dataDir: '/test/data',
    }),
    loadSources: vi.fn().mockResolvedValue({ sources: [], guides: [], mappings: [], notice: null }),
    saveSources: vi.fn().mockResolvedValue(undefined),
    getPlatformMode: vi.fn().mockResolvedValue({ mode: 'standalone' }),
    setPlatformMode: vi.fn().mockResolvedValue({ mode: 'standalone' }),
    startRemoteServer: vi.fn().mockResolvedValue({ running: true, serverUrl: 'https://localhost:5198' }),
    getArtworkCacheStats: vi.fn().mockResolvedValue({ fileCount: 12, totalBytes: 1048576, maxBytes: 536870912, failedCount: 0 }),
    clearArtworkCache: vi.fn().mockResolvedValue(0),
    retryFailedArtwork: vi.fn().mockResolvedValue(true),
    getLocalLibraries: vi.fn().mockResolvedValue([]),
    inNativeShell: vi.fn().mockReturnValue(false),
    selectLocalMediaFolder: vi.fn().mockResolvedValue({ status: 'cancelled' }),
    openLocalMediaFolder: vi.fn().mockResolvedValue(true),
    getLocalMediaCatalogue: vi.fn().mockResolvedValue({ movies: [], series: [], totalMediaBytes: 0 }),
    getStorageVolumesInfo: vi.fn().mockResolvedValue(null),
    dvrGetStorageInfo: vi.fn().mockResolvedValue(null),
  }
})

let root: Root | null = null
let host: HTMLDivElement | null = null
let rootAttributes: [string, string][] = []
const heldChannelReads = new Set<(response: Response) => void>()
// A Vitest deadline rejects the test runner, not the executing async body.
// Track outstanding acts for search journeys so teardown retires their exact
// fixture before a late continuation can act on the next mounted document.
const searchFixtureActs = new Set<Promise<unknown>>()
function captureSearchFixture() {
  const ownedRoot = root
  const ownedHost = host
  if (!ownedRoot || !ownedHost) throw new Error('Settings search fixture is not mounted')
  const check = () => {
    if (root !== ownedRoot || host !== ownedHost || !ownedHost.isConnected) {
      throw new Error('Settings search fixture retired')
    }
  }
  const run = async (callback: () => unknown) => {
    check()
    const operation = Promise.resolve(act(async () => {
      check()
      await callback()
    }))
    searchFixtureActs.add(operation)
    try {
      await operation
      check()
    } finally {
      searchFixtureActs.delete(operation)
    }
  }
  const settle = async () => {
    for (let i = 0; i < 5; i++) await run(() => Promise.resolve())
  }
  return { root: ownedRoot, host: ownedHost, check, run, settle }
}

function assertSearchFixtureIdle() {
  if (searchFixtureActs.size !== 0) throw new Error('Retired Settings search acts remain pending')
}

beforeEach(() => {
  // Refuse to mount over a timed-out cleanup, even if its hook also expired.
  assertSearchFixtureIdle()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.clearAllMocks()
  rootAttributes = Array.from(document.documentElement.attributes, ({ name, value }) => [name, value])
  // These are the test-owned factory mocks: restore a fresh default receipt
  // rather than retain a previous test's override or pending Once value.
  vi.mocked(native.getAppInfo).mockReset().mockResolvedValue({
    name: 'Kinora', version: '0.6.0', profile: 'release',
    os: 'linux', arch: 'x86_64', tauriVersion: '2.0.0', commitHash: 'test-commit', dataDir: '/test/data',
  })
  vi.mocked(native.loadSources).mockReset().mockResolvedValue({ sources: [], guides: [], mappings: [], notice: null })
  vi.mocked(native.saveSources).mockReset().mockResolvedValue(undefined)
  vi.mocked(native.getArtworkCacheStats).mockReset().mockResolvedValue({ fileCount: 12, totalBytes: 1048576, maxBytes: 536870912, failedCount: 0 })
  vi.mocked(native.clearArtworkCache).mockReset().mockResolvedValue(0)
  vi.mocked(native.retryFailedArtwork).mockReset().mockResolvedValue(true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  localStorage.clear()
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Primary User',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1}]))
  localStorage.setItem('kinora.active_profile.v1','default')
  vi.mocked(native.getPlatformMode).mockReset().mockResolvedValue({
    mode: 'standalone',
    serverUrl: null,
    isServerActive: false,
    trustedDevicesCount: 0,
    activeConnections: 0,
  })
  vi.mocked(native.setPlatformMode).mockReset().mockImplementation(async (mode) => ({
    mode,
    serverUrl: null,
    isServerActive: mode === 'server',
    trustedDevicesCount: 0,
    activeConnections: 0,
  }))
  vi.mocked(native.getLocalLibraries).mockReset().mockResolvedValue([])
  vi.mocked(native.inNativeShell).mockReset().mockReturnValue(false)
  vi.mocked(native.selectLocalMediaFolder).mockReset()
  vi.mocked(native.selectLocalMediaFolder).mockResolvedValue({ status: 'cancelled' })
  vi.mocked(native.openLocalMediaFolder).mockReset()
  vi.mocked(native.openLocalMediaFolder).mockResolvedValue(true)
  vi.mocked(native.getLocalMediaCatalogue).mockReset().mockResolvedValue({ movies: [], series: [], totalMediaBytes: 0 })
  vi.mocked(native.dvrGetStorageInfo).mockReset().mockResolvedValue(null)
  vi.mocked(native.getStorageVolumesInfo).mockReset().mockResolvedValue({
    volumes: [], totalDiskBytes: 0, availableDiskBytes: 0, usedDiskBytes: 0,
    percentUsed: 0, mediaIndexedBytes: 0, mediaItemCount: 0,
  })
  vi.mocked(native.startRemoteServer).mockReset().mockResolvedValue({
    running: true,
    port: 5198,
    localIp: '127.0.0.1',
    pairingPin: '7492',
    serverUrl: 'https://127.0.0.1:5198',
    tlsFingerprint: '',
    connectedClients: 0,
    mode: 'server',
    trustedDevicesCount: 0,
  })
})

function retireSettingsFixture() {
  // Unmount synchronously and release this test's held reads before the next
  // test can create a new root. Never leave an awaited cleanup touching the
  // mutable suite-level root/host after a failed or timed-out assertion.
  const ownedRoot = root
  const ownedHost = host
  const ownedSearchActs = [...searchFixtureActs]
  root = null
  host = null
  try {
    act(() => {
      for (const resolve of heldChannelReads) resolve({ ok: false, json: async () => [] } as Response)
      heldChannelReads.clear()
      ownedRoot?.unmount()
    })
  } finally {
    ownedHost?.remove()
    document.body.replaceChildren()
    try {
      clientSyncManager.clearServerConfig()
    } finally {
      registerLocalMediaLookups(null, null, null)
      registerRecordingLookup(null)
      registerResourceLookup(null)
      const element = document.documentElement
      for (const name of element.getAttributeNames()) element.removeAttribute(name)
      for (const [name, value] of rootAttributes) element.setAttribute(name, value)
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  }
  return ownedSearchActs
}

afterEach(async () => {
  // All shared mutation is complete synchronously. A late continuation has
  // no cleanup authority over a successor, even if this hook times out.
  await Promise.allSettled(retireSettingsFixture())
  assertSearchFixtureIdle()
})

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

// Wait for the real fixture FileReader's terminal event, not a wall-clock
// sleep that may finish before the load handler on a congested worker.
async function readSelectedFixture(input: HTMLInputElement) {
  const original = FileReader.prototype.readAsText
  let terminal: Promise<void> | undefined
  const reader = vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader, file, encoding) {
    if (terminal) throw new Error('Expected exactly one selected-file read')
    terminal = new Promise<void>((resolve) => this.addEventListener('loadend', () => resolve(), { once: true }))
    original.call(this, file, encoding)
  })
  try {
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }))
      expect(terminal).toBeDefined()
      await terminal
    })
  } finally {
    reader.mockRestore()
  }
}

function SettingsVoiceOwnerProbe() { useVoiceAndAgentOwner(); return null }

async function renderSettingsLocalMediaFlow(initialPath: string, bindVoiceOwner = false, strict = false, fixture?: ReturnType<typeof captureSearchFixture>) {
  const render = async () => {
    const tree = (
      <MemoryRouter initialEntries={[initialPath]}>
        <ProfileProvider>
          {bindVoiceOwner && <SettingsVoiceOwnerProbe />}
          <ToastProvider>
            <StoreProvider>
              <LocalMediaProvider>
                <SettingsLocationProbe />
                <Routes>
                  <Route path="/settings/:section" element={<Settings />} />
                  <Route path="/settings" element={<Settings />} />
                  <Route path="/setup" element={<Setup />} />
                  <Route path="/library" element={<LocalMediaTab />} />
        <Route path="/sources" element={<LocalMediaTab manageFolders />} />
                </Routes>
              </LocalMediaProvider>
            </StoreProvider>
          </ToastProvider>
        </ProfileProvider>
      </MemoryRouter>
    )
    if (fixture) fixture.root.render(strict?<StrictMode>{tree}</StrictMode>:tree)
    else root!.render(strict?<StrictMode>{tree}</StrictMode>:tree)
  }
  if (fixture) {
    await fixture.run(render)
    await fixture.settle()
  } else {
    await act(render)
    await settle()
  }
}

// These read-only search cases start in Privacy and navigate only to
// Appearance. The real Settings routes do not consume LocalMediaProvider
// there (StorageSection does); omit unrelated library/index/storage work,
// not any profile authority or screen under test.
async function renderAppearanceSearchRoute(
  fixture: ReturnType<typeof captureSearchFixture>,
  initialSection: 'privacy' | 'appearance' = 'privacy',
  settleInitial = true,
) {
  const initialPath = '/settings/' + initialSection
  await fixture.run(() => fixture.root.render(
    <MemoryRouter initialEntries={[initialPath]}>
      <ProfileProvider>
        <ToastProvider>
          <StoreProvider>
            <SettingsLocationProbe />
            <Routes>
              <Route path="/settings/:section" element={<Settings />} />
            </Routes>
          </StoreProvider>
        </ToastProvider>
      </ProfileProvider>
    </MemoryRouter>,
  ))
  if (settleInitial) await fixture.settle()
  expect(fixture.host.querySelector('[data-testid="settings-location"]')?.textContent).toBe(initialPath)
}

// The old two settle() calls supplied up to ten React act turns. Wait for
// the actual route and focused, revealed Appearance target instead. Keep
// the same maximum, and one final act after readiness to flush its effects.
async function settleAppearanceSearchTarget(fixture: ReturnType<typeof captureSearchFixture>, rowId: string) {
  const ready = () => {
    fixture.check()
    const target = fixture.host.querySelector<HTMLElement>('#' + rowId)
    return fixture.host.querySelector('[data-testid="settings-location"]')?.textContent ===
      '/settings/appearance?highlight=' + rowId &&
      !!target && document.activeElement === target && !target.closest('[inert]') &&
      !target.closest('details:not([open])')
  }
  for (let turn = 0; turn < 10; turn++) {
    const wasReady = ready()
    await fixture.run(() => Promise.resolve())
    if (wasReady && ready()) return
  }
  // No readiness by the old maximum is a real assertion failure; keep
  // the detailed route/focus/disclosure checks in the caller as well.
  expect(ready()).toBe(true)
}

// Appearance-only checks do not navigate to storage, Library or Sources.
// Keep the real Settings route, ProfileProvider, Store and focus/event code;
// avoid unrelated local-media reads and generic five-round settling.
async function renderAppearanceRoute() {
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={['/settings/appearance']}>
        <ProfileProvider>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </ProfileProvider>
      </MemoryRouter>,
    )
  })
  expect(document.querySelector('[aria-label="Appearance Studio preview status"]')).not.toBeNull()
}

function appearanceDraftButton(name: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll<HTMLButtonElement>(
    '[aria-label="Appearance Studio preview status"] .appearance-draft-actions button'
  )).find(button => button.textContent?.trim() === name)
}

async function renderArtworkControls(owner: 'metadata' | 'data') {
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[owner === 'metadata' ? '/settings/metadata?highlight=set-enable-tmdb-metadata' : '/settings/data']}>
        <ToastProvider>
          <StoreProvider>
            <SettingsLocationProbe />
            <Routes>
              <Route path="/settings/:section" element={<Settings />} />
              <Route path="/sources" element={<Sources />} />
            </Routes>
          </StoreProvider>
        </ToastProvider>
      </MemoryRouter>
    )
  })
  await settle()
  if (owner === 'metadata') {
    const settingsEntry = document.querySelector<HTMLAnchorElement>('#set-enable-tmdb-metadata a[href="/sources?section=metadata"]')
    expect(settingsEntry).not.toBeNull()
    expect(document.querySelector('#set-offline-artwork-cache')).toBeNull()
    expect(document.querySelector('#set-catalogue-enrichment')).toBeNull()
    await act(async () => { settingsEntry!.click() })
    await settle()
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/sources?section=metadata')
    expect(document.querySelector('[aria-label="Metadata and subtitle providers"]')).not.toBeNull()
  }
}

const currentUserRatings = () => (window as typeof window & {
  __kinora_store?: { userPreferences: { preferences: { ratings: Record<string, string> } } }
}).__kinora_store?.userPreferences.preferences.ratings

function SettingsLocationProbe() {
  const location = useLocation()
  const store = useStore()
  return <><output data-testid="settings-location">{location.pathname}{location.search}</output><output data-testid="settings-profile-owner">{store.activeProfile.id}</output></>
}

describe('Settings Honesty and Dead Toggle Audit (Finding 16)', () => {

  it('retires held search acts and restores globals before admitting a successor fixture', async () => {
    const fixture = captureSearchFixture()
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    let nextActions = 0
    const globalKey = 'KINORA_SETTINGS_RETIREMENT_TEST'
    const originalGlobal = Reflect.get(globalThis, globalKey)
    vi.stubGlobal(globalKey, 'retiring fixture')
    const attr = 'data-settings-retirement-test'
    const originalAttr = document.documentElement.getAttribute(attr)
    document.documentElement.setAttribute(attr, 'retiring fixture')
    const continuation = fixture.run(() => held).then(() => fixture.run(() => { nextActions++ }))
    try {
      expect(searchFixtureActs.size).toBe(1)
      const pending = retireSettingsFixture()
      expect(fixture.host.isConnected).toBe(false)
      expect(root).toBeNull()
      expect(host).toBeNull()
      expect(document.documentElement.getAttribute(attr)).toBe(originalAttr)
      expect(Reflect.get(globalThis, globalKey)).toBe(originalGlobal)
      expect(pending).toHaveLength(1)
      expect(() => assertSearchFixtureIdle()).toThrow('Retired Settings search acts remain pending')
      release()
      await expect(continuation).rejects.toThrow('Settings search fixture retired')
      await Promise.allSettled(pending)
      assertSearchFixtureIdle()
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
      vi.stubGlobal(globalKey, 'successor fixture')
      document.documentElement.setAttribute(attr, 'successor fixture')
      host = document.createElement('div')
      document.body.append(host)
      root = createRoot(host)
      await Promise.resolve()
      expect(nextActions).toBe(0)
      expect(host.isConnected).toBe(true)
      expect(document.documentElement.getAttribute(attr)).toBe('successor fixture')
      expect(Reflect.get(globalThis, globalKey)).toBe('successor fixture')
    } finally {
      release()
      // The registered per-test teardown owns any admitted successor.
    }
  })

  it.each(['throw after mutation','one denied readback','newer bytes win'] as const)('rolls back only exact attempted plaintext library bytes after %s',async(mode)=>{
    const key='kinora.library.v2', peer=key+'.attempt-fixture'
    localStorage.setItem('kinora.profiles.v1',JSON.stringify(['default','attempt-fixture'].map(id=>({id,name:id,avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1}))))
    const prior=' { "watchlist":["movie:before"], "recentSearches":["keep"] } \n'
    const sibling='{"watchlist":["movie:peer"]}'
    const newer=' {"watchlist":["movie:newer"], "recentSearches":["newer"]} '
    localStorage.setItem(key,prior);localStorage.setItem(peer,sibling)
    await renderSettingsLocalMediaFlow('/settings/data')
    expect(localStorage.getItem(key)).toBe(prior)
    const originalWrite=localStorage.setItem.bind(localStorage)
    const originalRead=localStorage.getItem.bind(localStorage)
    const receipts:string[]=[]
    let denyNext=false
    const readSpy=vi.spyOn(localStorage,'getItem').mockImplementation(k=>{
      if(k===key&&denyNext){denyNext=false;throw Error('Authored one-shot readback refusal')}
      return originalRead(k)
    })
    const writeSpy=vi.spyOn(localStorage,'setItem').mockImplementation((k,value)=>{
      if(k!==key){originalWrite(k,value);return}
      receipts.push(value)
      if(JSON.parse(value).watchlist?.includes('movie:attempt')){
        originalWrite(k,mode==='newer bytes win'?newer:value)
        if(mode==='one denied readback'){denyNext=true;return}
        throw Error('Authored storage throw after mutation')
      }
      originalWrite(k,value)
    })
    try {
    const input=document.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input,'files',{configurable:true,value:[new File([JSON.stringify({library:{watchlist:['movie:attempt']}})],'attempt.fixture.json',{type:'application/json'})]})
    await readSelectedFixture(input)
    expect(receipts[0]&&JSON.parse(receipts[0]).watchlist).toEqual(['movie:attempt'])
    expect(localStorage.getItem(peer)).toBe(sibling)
    expect(document.body.textContent).toContain('Could not restore the library to this profile')
    expect(document.body.textContent).not.toContain('Backup restored successfully')
    if(mode==='newer bytes win'){
      expect(receipts).toHaveLength(1)
      expect(localStorage.getItem(key)).toBe(newer)
      expect(document.body.textContent).toContain('Earlier data could not all be restored')
    }else{
      expect(receipts).toHaveLength(2)
      expect(receipts.at(-1)).toBe(prior)
      expect(localStorage.getItem(key)).toBe(prior)
      expect(document.body.textContent).not.toContain('Earlier data could not all be restored')
    }
    } finally { writeSpy.mockRestore(); readSpy.mockRestore() }
  },20_000)
  it('restores exact previous partial library bytes after a later plain backup section fails',async()=>{
    const key='kinora.library.v2',peer=key+'.rollback-fixture'
    localStorage.setItem('kinora.profiles.v1',JSON.stringify(['default','rollback-fixture'].map(id=>({id,name:id,avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1}))))
    const prior=' { "watchlist": ["movie:before"], "recentSearches": ["keep"] } \n'
    const sibling='{"watchlist":["movie:peer"]}'
    localStorage.setItem(key,prior);localStorage.setItem(peer,sibling)
    await renderSettingsLocalMediaFlow('/settings/data')
    expect(localStorage.getItem(key)).toBe(prior)
    const receipts:string[]=[]
    const write=localStorage.setItem.bind(localStorage)
    const writeSpy=vi.spyOn(localStorage,'setItem').mockImplementation((k,v)=>{if(k===key)receipts.push(v);write(k,v)})
    try {
    const input=document.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input,'files',{configurable:true,value:[new File([JSON.stringify({library:{watchlist:['movie:attempt']},personalMedia:'{invalid-personal-media'})],'failed.fixture.json',{type:'application/json'})]})
    await readSelectedFixture(input)
    expect(receipts.length).toBeGreaterThanOrEqual(2)
    expect(JSON.parse(receipts[0]!).watchlist).toEqual(['movie:attempt'])
    expect(receipts.at(-1)).toBe(prior)
    expect(localStorage.getItem(key)).toBe(prior)
    expect(localStorage.getItem(peer)).toBe(sibling)
    expect(document.body.textContent).toContain('Invalid backup file: personal media section')
    expect(document.body.textContent).not.toContain('Earlier data could not all be restored')
    } finally { writeSpy.mockRestore() }
  },20_000)
  it.each(['before source','during source'] as const)('preserves library bytes when factory-reset owner storage fails %s', async when => {
    const key='kinora.library.v2', peer=key+'.factory-fixture'
    localStorage.setItem('kinora.profiles.v1',JSON.stringify(['default','factory-fixture'].map(id=>({id,name:id,avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1}))))
    const primary=' { "watchlist": ["movie:factory-fixture"] } '
    const sibling='{"watchlist":["movie:other-fixture"]}'
    localStorage.setItem(key,primary);localStorage.setItem(peer,sibling)
    await renderSettingsLocalMediaFlow('/settings/data')
    const button=(label:string)=>[...document.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()===label)!
    expect(button('Erase all').disabled).toBe(false)
    await act(async()=>button('Erase all').click())
    expect(button('Erase everything')).toBeDefined()
    const calls=vi.mocked(native.saveSources).mock.calls.length
    const bad='{unreadable-factory-fixture'
    let finish:()=>void=()=>{}
    if(when==='before source') localStorage.setItem(key,bad)
    else vi.mocked(native.saveSources).mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve}))
    try{
      await act(async()=>button('Erase everything').click())
      if(when==='during source'){
        expect(vi.mocked(native.saveSources).mock.calls.length).toBe(calls+1)
        localStorage.setItem(key,bad)
        await act(async()=>finish())
      }
      await settle()
      expect(vi.mocked(native.saveSources).mock.calls.length).toBe(calls+(when==='during source'?1:0))
      expect(localStorage.getItem(key)).toBe(bad)
      expect(localStorage.getItem(peer)).toBe(sibling)
      expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/data')
      expect(document.body.textContent).toContain(when==='before source'?'No factory-reset changes were made':'Library data was not erased')
      expect(document.body.textContent).not.toContain('Saved sources and local records erased')
    }finally{finish()}
  },20_000)
  it('refuses an ordinary subtitle-language change without publishing it, then saves the exact retry', async () => {
    const preferenceStorageSlot = 'kinora.prefs.v2'
    const peer = preferenceStorageSlot + '.sibling'
    const initial = { ...defaultPrefs, subtitleLanguage: 'English', audioLanguage: 'Welsh' }
    const raw = JSON.stringify(initial)
    const sibling = JSON.stringify({ ...initial, subtitleLanguage: 'French' })
    localStorage.setItem(preferenceStorageSlot, raw)
    localStorage.setItem(peer, sibling)
    const render = async () => {
      await act(async () => root!.render(
        <MemoryRouter initialEntries={['/settings/subtitles']}>
          <ProfileProvider><StoreProvider><LocalMediaProvider>
            <ToastProvider><ProfilePreferenceFeedback />
              <Routes><Route path="/settings/:section" element={<Settings />} /></Routes>
            </ToastProvider>
          </LocalMediaProvider></StoreProvider></ProfileProvider>
        </MemoryRouter>
      ))
      await settle()
    }
    await render()
    const language = () => document.querySelector<HTMLSelectElement>('#sub-lang')!
    const write = localStorage.setItem.bind(localStorage)
    let deny = true
    let attempts = 0
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((target, value) => {
      if (target === preferenceStorageSlot && JSON.parse(value).subtitleLanguage === 'Spanish') {
        attempts++
        if (deny) throw new Error('Authored preference storage refusal')
      }
      write(target, value)
    })
    const choose = async () => {
      await act(async () => {
        language().value = 'Spanish'
        language().dispatchEvent(new Event('change', { bubbles: true }))
      })
      await settle()
    }
    try {
      expect(language().value).toBe('English')
      await choose()
      expect(document.body.textContent).toContain('Could not save this preference')
      expect(language().value).toBe('English')
      expect(localStorage.getItem(preferenceStorageSlot)).toBe(raw)
      expect(localStorage.getItem(peer)).toBe(sibling)
      expect(attempts).toBe(1)
      deny = false
      await choose()
      expect(language().value).toBe('Spanish')
      expect(JSON.parse(localStorage.getItem(preferenceStorageSlot)!)).toEqual(sanitizePrefs({ ...initial, subtitleLanguage: 'Spanish' }))
      expect(localStorage.getItem(peer)).toBe(sibling)
      expect(attempts).toBe(2)
      await act(async () => { root!.unmount() })
      root = createRoot(host!)
      await render()
      expect(language().value).toBe('Spanish')
      expect(localStorage.getItem(peer)).toBe(sibling)
    } finally { spy.mockRestore() }
  })

  it('keeps ordinary preference reset open on storage failure and only acknowledges a saved retry', async () => {
    const preferenceStorageSlot = 'kinora.prefs.v2'
    const peer = preferenceStorageSlot + '.sibling'
    localStorage.setItem('kinora.profiles.v1',JSON.stringify(['default','sibling'].map(id=>({id,name:id,avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1}))))
    const library = 'kinora.library.v2'
    const initial = { ...defaultPrefs, autoplayNext: false, audioLanguage: 'Welsh', subtitles: true, guideZoom: 2 }
    const raw = JSON.stringify(initial)
    const sibling = JSON.stringify({ ...initial, audioLanguage: 'French' })
    localStorage.setItem(preferenceStorageSlot, raw)
    localStorage.setItem(peer, sibling)
    localStorage.setItem(library, JSON.stringify({ favourites: ['movie:fixture-saved'] }))
    await renderSettingsLocalMediaFlow('/settings/data')
    const libraryBefore = localStorage.getItem(library)
    const write = localStorage.setItem.bind(localStorage)
    let deny = true
    let resetWrites = 0
    vi.spyOn(localStorage, 'setItem').mockImplementation((target, value) => {
      if (target === preferenceStorageSlot && JSON.parse(value).autoplayNext === true) {
        resetWrites++
        if (deny) throw new Error('Authored reset storage refusal')
      }
      write(target, value)
    })
    const trigger = document.querySelector<HTMLButtonElement>('#set-reset-all-settings button')!
    await act(async () => trigger.click())
    const submit = () => Array.from(document.querySelectorAll<HTMLButtonElement>('dialog[open] button'))
      .find(button => button.textContent?.trim() === 'Reset settings')!
    expect(submit()).toBeDefined()
    await act(async () => submit().click())
    expect(document.querySelector('dialog[open] [role="alert"]')?.textContent).toContain('Your preferences are unchanged')
    expect(document.body.textContent).not.toContain('Done')
    expect(localStorage.getItem(preferenceStorageSlot)).toBe(raw)
    expect(localStorage.getItem(peer)).toBe(sibling)
    expect(localStorage.getItem(library)).toBe(libraryBefore)
    expect(resetWrites).toBe(1)

    deny = false
    await act(async () => submit().click())
    expect(submit()).toBeUndefined()
    expect(document.body.textContent).toContain('Done')
    expect(JSON.parse(localStorage.getItem(preferenceStorageSlot)!)).toEqual(sanitizePrefs(defaultPrefs))
    expect(localStorage.getItem(peer)).toBe(sibling)
    expect(localStorage.getItem(library)).toBe(libraryBefore)
    expect(resetWrites).toBe(2)
  })

  it('opens the portable backup chooser through its own visible native button', async () => {
    await renderSettingsLocalMediaFlow('/settings/data')
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
    const importAction = buttons.find((button) => button.textContent?.trim() === 'Import Settings')
    const exportAction = buttons.find((button) => button.textContent?.trim() === 'Export Settings')
    expect(importAction?.type).toBe('button')
    expect(importAction?.className).toBe(exportAction?.className)
    const input = importAction?.closest('.set-row')?.querySelector<HTMLInputElement>('input[type="file"]')
    expect(input?.hidden).toBe(true)
    const chooser = vi.spyOn(input!, 'click').mockImplementation(() => {})
    await act(async () => importAction!.click())
    expect(chooser).toHaveBeenCalledTimes(1)
    chooser.mockRestore()
  })

  it('exports and imports only canonical owned calibration and subtitle appearance; archive absence is not a replacement',async()=>{
    const sk='kinora.subtitle_appearance.v2.default',peer='kinora.subtitle_appearance.v2.other'
    const ck='kinora.stream_offsets.v2.default'
    localStorage.setItem('kinora.sub_color.v1','#f000aa')
    localStorage.setItem('kinora.sub_bg_opacity.v1','.2')
    localStorage.setItem('kinora.stream_offsets.v1','{"legacy":{"audioDelayMs":25,"subDelaySecs":0}}')
    localStorage.setItem(peer,JSON.stringify({version:2,color:'#67e8f9',backgroundOpacity:.2}))
    const oldPeer=localStorage.getItem(peer)
    const blobs:Blob[]=[]
    vi.spyOn(URL,'createObjectURL').mockImplementation(blob=>{if(blob instanceof Blob)blobs.push(blob);return 'blob:portable-owned-calibration'})
    vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{})
    await renderSettingsLocalMediaFlow('/settings/data')
    const button=(label:string)=>[...document.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent?.trim()===label)!
    const exportBackup=async()=>{
      const count=blobs.length
      await act(async()=>button('Export Settings').click())
      expect(blobs.length).toBe(count+1)
      return JSON.parse(await blobs.at(-1)!.text())
    }
    const initial=await exportBackup()
    expect(initial).not.toHaveProperty('subtitleAppearance')
    expect(initial).not.toHaveProperty('streamOffsets')
    expect(JSON.stringify(initial)).not.toContain('#f000aa')
    expect(JSON.stringify(initial)).not.toContain('#67e8f9')
    const explicit={version:2,color:'#fde047',backgroundOpacity:.5}
    localStorage.setItem(sk,JSON.stringify(explicit));localStorage.setItem(ck,JSON.stringify({version:2,offsets:{}}))
    const saved=await exportBackup()
    expect(saved.subtitleAppearance).toEqual(explicit)
    expect(saved.streamOffsets).toEqual({version:2,offsets:{}})
    const input=button('Import Settings').closest('.set-row')!.querySelector<HTMLInputElement>('input[type="file"]')!
    const load=async(doc:unknown)=>{
      Object.defineProperty(input,'files',{configurable:true,value:[new File([JSON.stringify(doc)],'portable-owned.json',{type:'application/json'})]})
      await readSelectedFixture(input)
    }
    const original=localStorage.getItem(sk)
    await load({version:2,prefs:{audioLanguage:'French'},subtitleAppearance:null})
    expect(document.body.textContent).toContain('invalid subtitle appearance')
    expect(localStorage.getItem(sk)).toBe(original)
    await load({version:2,prefs:{audioLanguage:'French'},streamOffsets:[]})
    expect(document.body.textContent).toContain('invalid or older calibration')
    expect(localStorage.getItem(sk)).toBe(original)
    await load({version:2,prefs:{},subtitleAppearance:{version:2,color:'#86efac',backgroundOpacity:.75}})
    expect(JSON.parse(localStorage.getItem(sk)!)).toEqual({version:2,color:'#86efac',backgroundOpacity:.75})
    expect(localStorage.getItem(peer)).toBe(oldPeer)
    expect(localStorage.getItem('kinora.sub_color.v1')).toBe('#f000aa')
    expect(localStorage.getItem('kinora.sub_bg_opacity.v1')).toBe('.2')
    expect(JSON.parse(localStorage.getItem(ck)!)).toEqual({version:2,offsets:{}})
  },20_000)

  it('shows a storage volume label separately from its mount point', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    vi.mocked(native.getLocalLibraries).mockResolvedValue([{
      id: 'library-films', name: 'Films', mediaType: 'movies', folders: ['/media/films'],
      lastScannedAt: null, autoScan: false, scanIntervalHours: 24,
    }])
    vi.mocked(native.getStorageVolumesInfo).mockResolvedValue({
      volumes: [{
        id: 'volume-films', mountPoint: '/mnt/Films', label: 'Media Storage',
        totalBytes: 2_000_000, availableBytes: 1_000_000, usedBytes: 1_000_000, percentUsed: 50,
      }],
      totalDiskBytes: 2_000_000, availableDiskBytes: 1_000_000, usedDiskBytes: 1_000_000,
      percentUsed: 50, mediaIndexedBytes: 0, mediaItemCount: 0,
    })

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/storage']}>
          <ProfileProvider>
            <ToastProvider>
              <StoreProvider>
                <LocalMediaProvider>
                  <Routes>
                    <Route path="/settings/:section" element={<Settings />} />
                  </Routes>
                </LocalMediaProvider>
              </StoreProvider>
            </ToastProvider>
          </ProfileProvider>
        </MemoryRouter>
      )
    })
    await settle()

    expect(document.body.textContent).toContain('Media Storage')
    expect(document.querySelector('.settings-media-volume-path')?.textContent).toBe('/mnt/Films')
    expect(document.querySelector('.settings-media-volume-label')?.textContent).toBe('Media Storage')
    expect(document.querySelector('.settings-local-folder-path')?.textContent).toBe('/media/films')
    expect(document.querySelector('[data-testid="settings-add-media-folder"]')?.textContent).toContain('Add folder')
  })

  it('does not call an unavailable browser media index empty', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(false)
    vi.mocked(native.getStorageVolumesInfo).mockResolvedValue(null)
    await renderSettingsLocalMediaFlow('/settings/storage')
    const row = document.querySelector('#set-media-indexed-by-kinora')
    expect(row?.textContent).toContain('Available in the desktop app')
    expect(row?.textContent).not.toContain('No local files indexed yet')
  })

  it('distinguishes unavailable native storage from confirmed empty and retries the read', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    vi.mocked(native.getLocalLibraries).mockResolvedValue([])
    vi.mocked(native.getStorageVolumesInfo).mockReset()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        volumes: [], totalDiskBytes: 0, availableDiskBytes: 0, usedDiskBytes: 0,
        percentUsed: 0, mediaIndexedBytes: 0, mediaItemCount: 0,
      })
    await renderSettingsLocalMediaFlow('/settings/storage')
    const indexed = document.querySelector('#set-media-indexed-by-kinora')
    expect(indexed?.textContent).toContain('Media index is unavailable')
    expect(indexed?.textContent).not.toContain('No local files indexed yet')
    const retry = document.querySelector<HTMLButtonElement>('.settings-media-refresh')
    expect(retry?.textContent).toContain('Retry storage check')
    await act(async () => { retry?.click() })
    await settle()
    expect(indexed?.textContent).toContain('No local files indexed yet')
    expect(native.getStorageVolumesInfo).toHaveBeenCalledTimes(2)
  })

  it('refreshes unavailable storage volumes without removing configured media folders', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    vi.mocked(native.getLocalLibraries).mockResolvedValue([{
      id: 'library-study', name: 'Study', mediaType: 'movies', folders: ['/disposable/studio/movies'],
      lastScannedAt: null, autoScan: false, scanIntervalHours: 24,
    }])
    vi.mocked(native.getStorageVolumesInfo).mockResolvedValue({
      volumes: [], totalDiskBytes: 0, availableDiskBytes: 0, usedDiskBytes: 0, percentUsed: 0, mediaIndexedBytes: 0, mediaItemCount: 0,
    })
    await renderSettingsLocalMediaFlow('/settings/storage')
    expect(document.body.textContent).toContain('No configured media folder is currently available.')
    expect(document.querySelector('.settings-local-folder-path')?.textContent).toBe('/disposable/studio/movies')

    let finish!: (result: Awaited<ReturnType<typeof native.getStorageVolumesInfo>>) => void
    const readsBefore = vi.mocked(native.getStorageVolumesInfo).mock.calls.length
    vi.mocked(native.getStorageVolumesInfo).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const refresh = document.querySelector<HTMLButtonElement>('.settings-media-refresh')!
    await act(async () => { refresh.focus(); refresh.click(); refresh.click() })
    expect(native.getStorageVolumesInfo).toHaveBeenCalledTimes(readsBefore + 1)
    expect(refresh.getAttribute('aria-disabled')).toBe('true')
    expect(refresh.textContent).toContain('Refreshing volumes')

    await act(async () => finish({
      volumes: [{ id: 'study-drive', mountPoint: '/disposable/studio', label: 'External study drive', totalBytes: 4_194_304, availableBytes: 3_145_728, usedBytes: 1_048_576, percentUsed: 25 }],
      totalDiskBytes: 4_194_304, availableDiskBytes: 3_145_728, usedDiskBytes: 1_048_576,
      percentUsed: 25, mediaIndexedBytes: 0, mediaItemCount: 0,
    }))
    expect(document.querySelector('.settings-media-volume-path')?.textContent).toBe('/disposable/studio')
    expect(document.querySelector('.settings-local-folder-path')?.textContent).toBe('/disposable/studio/movies')
    expect(document.activeElement).toBe(refresh)
    expect(refresh.getAttribute('aria-disabled')).toBeNull()
  }, 20_000)

  it('keeps Storage honest for a clean profile with no local media folders', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/storage']}>
          <ProfileProvider>
            <ToastProvider>
              <StoreProvider>
                <LocalMediaProvider>
                  <Routes>
                    <Route path="/settings/:section" element={<Settings />} />
                  </Routes>
                </LocalMediaProvider>
              </StoreProvider>
            </ToastProvider>
          </ProfileProvider>
        </MemoryRouter>
      )
    })
    await settle()

    expect(document.body.textContent).toContain('Available in the desktop app')
    expect(document.body.textContent).toContain('No media folders configured yet.')
    expect(document.querySelector('.settings-media-volumes')).toBeNull()
    expect(document.querySelector('[data-testid="settings-add-media-folder"]')).toBeNull()
    expect(document.body.textContent).toContain('Connecting and scanning folders requires the Kinora desktop app.')
    expect(document.body.textContent).toContain('View local media')
    expect(document.body.textContent).not.toContain('Rescan All Folders')
    expect(document.body.textContent).not.toMatch(/\/mnt\/storage\/(Movies|TV)|\/home\/millsy/)
  })

  it('completes Settings search, folder selection, cancel, volume open, and saved-folder reopen from a clean profile', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    vi.mocked(native.getLocalLibraries).mockImplementation(async () => {
      try {
        const saved = localStorage.getItem('kinora.local_libraries.v1')
        return saved ? JSON.parse(saved) : []
      } catch {
        return []
      }
    })
    vi.mocked(native.getStorageVolumesInfo).mockResolvedValue({
      volumes: [{
        id: 'volume-films', mountPoint: '/mnt/Films', label: 'Films Drive',
        totalBytes: 2_000_000, availableBytes: 1_000_000, usedBytes: 1_000_000, percentUsed: 50,
      }],
      totalDiskBytes: 2_000_000, availableDiskBytes: 1_000_000, usedDiskBytes: 1_000_000,
      percentUsed: 50, mediaIndexedBytes: 0, mediaItemCount: 0,
    })
    vi.mocked(native.selectLocalMediaFolder)
      .mockResolvedValueOnce({ status: 'cancelled' })
      .mockRejectedValueOnce(new Error('picker failed'))
      .mockResolvedValueOnce({ status: 'selected', path: '/disposable/media/films' })

    localStorage.setItem('kinora.settings.group.local-media-libraries', 'false')
    await renderSettingsLocalMediaFlow('/settings/appearance')
    expect([...document.querySelectorAll('.settings-nav-group h3')].map((heading) => heading.textContent))
      .toContain('Media')
    expect(document.querySelector('#set-navigation-customization .settings-navigation-customization')).not.toBeNull()
    const search = document.querySelector<HTMLInputElement>('.settings-nav-col input[aria-label="Find a setting"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'local media folders')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const result = [...document.querySelectorAll<HTMLButtonElement>('.settings-search-result')]
      .find((button) => button.textContent?.includes('Local media folders'))
    expect(result).toBeTruthy()
    await act(async () => search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
    await act(async () => search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    await settle()

    expect(document.querySelector('[data-testid="settings-location"]')?.textContent)
      .toBe('/settings/storage?highlight=set-local-folders')
    expect(document.getElementById('set-local-folders')).not.toBeNull()
    const savedGroup = document.querySelector<HTMLButtonElement>('#collapsible-settings-group-local-media-libraries .collapsible-trigger')!
    expect(savedGroup.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById('collapsible-content-settings-group-local-media-libraries')?.hasAttribute('inert')).toBe(false)

    const openVolume = document.querySelector<HTMLButtonElement>('button[aria-label="Open /mnt/Films in file manager"]')
    expect(openVolume).not.toBeNull()
    await act(async () => openVolume!.click())
    expect(native.openLocalMediaFolder).toHaveBeenCalledWith('/mnt/Films')

    const addFolder = document.querySelector<HTMLButtonElement>('[data-testid="settings-add-media-folder"]')
    expect(addFolder).not.toBeNull()
    await act(async () => addFolder!.click())
    await settle()
    expect(native.selectLocalMediaFolder).toHaveBeenNthCalledWith(1, undefined)
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent)
      .toBe('/settings/storage?highlight=set-local-folders')
    expect(localStorage.getItem('kinora.local_libraries.v1')).toBeNull()
    await act(async () => addFolder!.click())
    await settle()
    expect(native.selectLocalMediaFolder).toHaveBeenNthCalledWith(2, undefined)
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent)
      .toBe('/settings/storage?highlight=set-local-folders')
    expect(document.body.textContent).toContain('Could not open the folder picker.')
    expect(localStorage.getItem('kinora.local_libraries.v1')).toBeNull()
    await act(async () => addFolder!.click())
    await settle()
    expect(native.selectLocalMediaFolder).toHaveBeenNthCalledWith(3, undefined)
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/sources?section=local-folders')
    expect(document.body.textContent).toContain('Connect Local Media Folder')

    const folderInput = document.querySelector<HTMLInputElement>('input[placeholder="Enter a folder path"]')!
    expect(folderInput.value).toBe('/disposable/media/films')

    const submit = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Connect & Scan'))!
    await act(async () => submit.click())
    await settle()
    const saved = JSON.parse(localStorage.getItem('kinora.local_libraries.v1') ?? '[]')
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ name: 'films', mediaType: 'movies', folders: ['/disposable/media/films'] })

    await act(async () => root!.unmount())
    root = createRoot(host!)
    await renderSettingsLocalMediaFlow('/settings/storage')
    expect(document.querySelector('.settings-local-folder-list')?.textContent).toContain('films')
    expect(document.querySelector('.settings-local-folder-path')?.textContent).toBe('/disposable/media/films')
    const openFolder = document.querySelector<HTMLButtonElement>('button[aria-label="Open /disposable/media/films in file manager"]')
    expect(openFolder).not.toBeNull()
    await act(async () => openFolder!.click())
    expect(native.openLocalMediaFolder).toHaveBeenLastCalledWith('/disposable/media/films')
    vi.mocked(native.openLocalMediaFolder).mockResolvedValueOnce(false)
    await act(async () => openFolder!.click())
    expect(document.body.textContent).toContain('This media folder is no longer available.')
  }, 20_000)

  it('moves keyboard activation of a Settings category into its content landmark', async () => {
    await renderSettingsLocalMediaFlow('/settings/appearance')
    const category = [...document.querySelectorAll<HTMLButtonElement>('.settings-nav-btn')]
      .find((button) => button.textContent?.trim() === 'Local Media Library')!
    expect(category).toBeTruthy()
    await act(async () => {
      category.focus()
      category.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    })
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/storage')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Local Media Library')
    expect(document.activeElement?.classList.contains('settings-center-col')).toBe(true)
  }, 20_000)

  it('offers manual folder entry without waiting for a stalled native picker', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    let finishPicker!: (result: { status: 'selected'; path: string }) => void
    vi.mocked(native.selectLocalMediaFolder).mockImplementationOnce(() => new Promise((resolve) => { finishPicker = resolve }))
    await renderSettingsLocalMediaFlow('/settings/storage')

    const picker = document.querySelector<HTMLButtonElement>('[data-testid="settings-add-media-folder"]')!
    const manual = [...document.querySelectorAll<HTMLAnchorElement>('a')]
      .find((link) => link.textContent?.includes('Enter path manually'))!
    await act(async () => { picker.click(); picker.click() })
    expect(native.selectLocalMediaFolder).toHaveBeenCalledTimes(1)
    expect(picker.getAttribute('aria-disabled')).toBe('true')
    expect(picker.textContent).toContain('Opening folder picker')

    await act(async () => manual.click())
    await settle()
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/sources?section=local-folders')
    const folderInput = document.querySelector<HTMLInputElement>('input[placeholder="Enter a folder path"]')!
    expect(folderInput.value).toBe('')
    await act(async () => finishPicker({ status: 'selected', path: '/disposable/old-picker' }))
    await settle()
    expect(folderInput.value).toBe('')
    expect(localStorage.getItem('kinora.local_libraries.v1')).toBeNull()
  }, 20_000)

  it('restores user preferences into the active profile only', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Primary User', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'junior', name: 'Junior', avatarColor: '#123456', avatarIcon: 'user', isKids: true, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'junior')

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data']}>
          <ProfileProvider>
            <ToastProvider>
              <StoreProvider>
                <Routes>
                  <Route path="/settings/:section" element={<Settings />} />
                </Routes>
              </StoreProvider>
            </ToastProvider>
          </ProfileProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')
    expect(fileInput).not.toBeNull()
    const backup = new File([JSON.stringify({
      userPreferences: { version: 1, ratings: { 'movie:fixture-title': 'love' } },
    })], 'fixture-backup.json', { type: 'application/json' })
    Object.defineProperty(fileInput!, 'files', { configurable: true, value: [backup] })
    await readSelectedFixture(fileInput!)

    expect(localStorage.getItem('kinora.userPreferences.v1.junior')).toContain('movie:fixture-title')
    expect(localStorage.getItem('kinora.userPreferences.v1')).toBeNull()
    expect(currentUserRatings()?.['movie:fixture-title']).toBe('love')
  })

  it.each([
    [{ library: { watchlist: ['movie:from-backup'] } }, 'Backup restored successfully.', ['movie:from-backup']],
    [{ library: { watchlist: [] } }, 'Backup restored successfully.', []],
    [{ library: { watchlist: [42] }, prefs: { reduceTransparency: true } }, 'Invalid backup file: library section', ['movie:existing-watchlist']],
    [{}, 'Invalid backup file: no supported data to restore', ['movie:existing-watchlist']],
  ] as const)('keeps unmentioned viewing data when restoring partial JSON backup %o', async (payload, message, watchlist) => {
    const previous = {
      watchlist: ['movie:existing-watchlist'],
      favourites: ['movie:existing-favourite'],
      history: [{ ref: 'movie:previously-opened', at: 101 }],
      progress: { 'movie:resume-first': { pos: 100, dur: 1000, at: 100 } },
      watched: ['movie:previous'],
      collections: [],
      reminders: [],
      recentSearches: [],
    }
    const other = JSON.stringify({ watchlist: ['movie:other-profile'] })
    localStorage.setItem('kinora.library.v2', JSON.stringify(previous))
    localStorage.setItem('kinora.library.v2.sibling-fixture', other)
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, reduceTransparency: false }))
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data']}>
          <ToastProvider><StoreProvider initialDemo={false}>
            <Routes><Route path="/settings/:section" element={<Settings />} /></Routes>
          </StoreProvider></ToastProvider>
        </MemoryRouter>,
      )
    })
    await settle()

    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    const backup = new File([JSON.stringify(payload)], 'fixture-backup.json', { type: 'application/json' })
    Object.defineProperty(input, 'files', { configurable: true, value: [backup] })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    await vi.waitFor(() => expect(document.body.textContent).toContain(message))

    expect(JSON.parse(localStorage.getItem('kinora.library.v2')!)).toEqual({ ...previous, watchlist })
    expect(localStorage.getItem('kinora.library.v2.sibling-fixture')).toBe(other)
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).reduceTransparency).toBe(false)
  })

  it.each((['data','portable'] as const).flatMap(kind=>(['route','profile','profile round trip','same-turn round trip','superseded'] as const).map(change=>[kind,change] as const)))('does not apply a late %s JSON restore after %s changes', async (kind,change) => {
    const original = { favourites: [], watchlist: ['movie:retained'], watched: [], history: [], progress: {}, collections: [], reminders: [], recentSearches: [] }
    const sibling = { ...original, watchlist: ['movie:sibling'] }
    localStorage.setItem('kinora.library.v2', JSON.stringify(original))
    localStorage.setItem('kinora.library.v2.sibling-fixture', JSON.stringify(sibling))
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Primary User', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'sibling-fixture', name: 'Sibling', avatarColor: '#123456', avatarIcon: 'star', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1','default')
    function SessionControls() {
      const navigate = useNavigate()
      const profiles = useProfiles()
      return <>
        <button type="button" onClick={() => navigate('/help')}>Leave restore screen</button>
        <button type="button" onClick={() => profiles.switchProfile('sibling-fixture')}>Switch fixture profile</button>
        <button type="button" onClick={() => profiles.switchProfile('default')}>Return to fixture profile</button>
        <button type="button" onClick={() => {profiles.switchProfile('sibling-fixture');profiles.switchProfile('default')}}>Round trip fixture profiles</button>
      </>
    }
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data']}>
          <ProfileProvider><ToastProvider><StoreProvider initialDemo={false}>
            <SessionControls />
            <Routes>
              <Route path="/settings/:section" element={<Settings />} />
              <Route path="/help" element={<p>Help fixture</p>} />
            </Routes>
          </StoreProvider></ToastProvider></ProfileProvider>
        </MemoryRouter>,
      )
    })
    await settle()

    let releaseDelayed: undefined | (() => Promise<void>)
    const readAsText = FileReader.prototype.readAsText
    vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader, file, encoding) {
      if ((file as File).name === 'fixture-delayed.json') {
        releaseDelayed = () => new Promise<void>((resolve) => {
          this.addEventListener('loadend', () => resolve(), { once: true })
          readAsText.call(this, file, encoding)
        })
        return
      }
      readAsText.call(this, file, encoding)
    })
    const choose = async (ref: string, delayed = false) => {
      const input = kind==='portable'
        ? [...document.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent?.trim()==='Import Settings')!.closest('.set-row')!.querySelector<HTMLInputElement>('input[type="file"]')!
        : document.querySelector<HTMLInputElement>('input[type="file"]')!
      const payload=kind==='portable'?{version:2,prefs:{},library:{...original,watchlist:[ref]}}:{library:{watchlist:[ref]}}
      const backup = new File([JSON.stringify(payload)], delayed ? 'fixture-delayed.json' : 'fixture-current.json', { type: 'application/json' })
      Object.defineProperty(input, 'files', { configurable: true, value: [backup] })
      await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    }

    await choose('movie:old-callback', true)
    expect(releaseDelayed).toBeTypeOf('function')
    if (change === 'superseded') {
      await choose('movie:new-restore')
      await vi.waitFor(() => expect(JSON.parse(localStorage.getItem('kinora.library.v2')!).watchlist).toEqual(['movie:new-restore']))
    } else {
      const targetLabel = change === 'route' ? 'Leave restore screen' : change === 'same-turn round trip' ? 'Round trip fixture profiles' : 'Switch fixture profile'
      const button = [...document.querySelectorAll('button')].find((item) => item.textContent === targetLabel)!
      await act(async () => button.click())
      if (change === 'profile round trip') {
        const back = [...document.querySelectorAll('button')].find((item) => item.textContent === 'Return to fixture profile')!
        await act(async () => back.click())
      }
    }
    await act(async () => { await releaseDelayed?.() })

    expect(JSON.parse(localStorage.getItem('kinora.library.v2')!)).toEqual(change === 'superseded' ? { ...original, watchlist: ['movie:new-restore'] } : original)
    expect(JSON.parse(localStorage.getItem('kinora.library.v2.sibling-fixture')!)).toEqual(sibling)
  })

  it('purges the inactive primary profile’s owned records without changing sibling or global records', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Primary User', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'sibling-fixture', name: 'Sibling', avatarColor: '#123456', avatarIcon: 'star', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'sibling-fixture')
    const removedKeys = [
      'kinora.library.v1', 'kinora.library.v2', 'kinora.prefs.v2', 'kinora.userPreferences.v1',
      'kinora.onboarding.v2', 'kinora.personalMediaLibrary.v1', 'kinora.audio_queue.v1',
      'kinora.recently_played_stations.v1', 'kinora.appearance.looks.v1',
      'kinora.userPreferences.v1.default', 'kinora.backup_history.v1',
    ]
    const untouched = {
      'kinora.library.v2.sibling-fixture': '{"favourites":[],"watchlist":["movie:sibling"],"progress":{},"watched":[],"history":[],"collections":[],"reminders":[],"recentSearches":[]}',
      'kinora.backup_history.v1.sibling-fixture': '[{"id":"bk-sibling"}]',
      'kinora.feature_flags.v1': '{"sourceDiscovery":false}',
      'kinora.local_libraries.v1': '[]',
      'kinora.vendor.fixture': '{"name":"Untouched vendor fixture"}',
    }
    for (const key of removedKeys) localStorage.setItem(key, JSON.stringify({ fixture: 'default only' }))
    for (const [key, data] of Object.entries(untouched)) localStorage.setItem(key, data)

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/profiles']}>
          <ProfileProvider><ToastProvider><StoreProvider initialDemo={false}>
            <Routes><Route path="/settings/:section" element={<Settings />} /></Routes>
          </StoreProvider></ToastProvider></ProfileProvider>
        </MemoryRouter>,
      )
    })
    await settle()
    const deleteButton = document.querySelector<HTMLButtonElement>('[aria-label="Delete profile Primary User"]')!
    expect(deleteButton).toBeTruthy()
    expect(document.querySelector('[aria-label="Delete profile Sibling"]')).toBeNull()
    await act(async () => deleteButton.click())
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!
    expect(dialog.textContent).toContain('Delete household profile?')
    const confirm = [...dialog.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Delete profile')!
    await act(async () => confirm.click())
    await vi.waitFor(() => expect(document.body.textContent).toContain('Deleted profile “Primary User”'))
    expect(removedKeys.map((key) => localStorage.getItem(key))).toEqual(removedKeys.map(() => null))
    for (const [key, data] of Object.entries(untouched)) expect(localStorage.getItem(key)).toBe(data)
  })

  it('reports when profile-scoped backup preferences cannot be saved', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Primary User', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'junior', name: 'Junior', avatarColor: '#123456', avatarIcon: 'user', isKids: true, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'junior')

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data']}>
          <ProfileProvider>
            <ToastProvider>
              <StoreProvider>
                <Routes>
                  <Route path="/settings/:section" element={<Settings />} />
                </Routes>
              </StoreProvider>
            </ToastProvider>
          </ProfileProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const originalSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === 'kinora.userPreferences.v1.junior') throw new Error('Synthetic storage failure')
      originalSetItem(key, value)
    })
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')
    const backup = new File([JSON.stringify({
      userPreferences: { version: 1, ratings: { 'movie:fixture-title': 'love' } },
    })], 'fixture-backup.json', { type: 'application/json' })
    Object.defineProperty(fileInput!, 'files', { configurable: true, value: [backup] })
    await readSelectedFixture(fileInput!)

    expect(document.body.textContent).toContain('User preference restoration could not be confirmed.')
    expect(document.body.textContent).not.toContain('Backup restored successfully')
    expect(localStorage.getItem('kinora.userPreferences.v1')).toBeNull()
    expect(currentUserRatings()?.['movie:fixture-title']).toBeUndefined()
  })

  it('does not claim a malformed personal-media backup was restored', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')
    const backup = new File([JSON.stringify({ personalMedia: '{not-json' })], 'fixture-backup.json', { type: 'application/json' })
    Object.defineProperty(fileInput!, 'files', { configurable: true, value: [backup] })
    await act(async () => fileInput!.dispatchEvent(new Event('change', { bubbles: true })))
    await vi.waitFor(() => expect(document.body.textContent).toContain('Invalid backup file: personal media'))
    expect(document.body.textContent).not.toContain('Backup restored successfully')
  })

  it('offers an interface sound opt-out and saves it', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, soundFeedback: true }))

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/audio']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const control = document.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Interface sounds"]')
    expect(control).not.toBeNull()
    expect(control!.getAttribute('aria-checked')).toBe('true')
    await act(async () => control!.click())
    await settle()
    expect(control!.getAttribute('aria-checked')).toBe('false')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).soundFeedback).toBe(false)
  })

  it.each([false, true])('keeps viewing history at its saved value %s when changing it is refused', async (initial) => {
    const preferenceStorageSlot = 'kinora.prefs.v2'
    localStorage.setItem(preferenceStorageSlot, JSON.stringify({ ...defaultPrefs, keepHistory: initial }))

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/library']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const control = document.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Keep viewing history"]')
    expect(control).not.toBeNull()
    expect(control!.getAttribute('aria-checked')).toBe(String(initial))
    const actualSet = localStorage.setItem.bind(localStorage)
    let refused = false
    const writer = vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
      if (name === preferenceStorageSlot && JSON.parse(value).keepHistory === !initial) {
        refused = true
        throw new DOMException('Fixture quota refusal', 'QuotaExceededError')
      }
      return actualSet(name, value)
    })
    try {
      await act(async () => control!.click())
      await settle()
      expect(refused).toBe(true)
      expect(control!.getAttribute('aria-checked')).toBe(String(initial))
      expect(JSON.parse(localStorage.getItem(preferenceStorageSlot)!).keepHistory).toBe(initial)
      expect(document.body.textContent).toContain(initial ? 'Recording remains on.' : 'Recording remains paused.')
    } finally {
      writer.mockRestore()
    }
    await act(async () => control!.click())
    await settle()
    expect(control!.getAttribute('aria-checked')).toBe(String(!initial))
    expect(JSON.parse(localStorage.getItem(preferenceStorageSlot)!).keepHistory).toBe(!initial)
  })

  it('rolls back earlier sections when a later section of a JSON backup is invalid', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, reduceTransparency: false }))
    localStorage.setItem('kinora.userPreferences.v1.default', JSON.stringify({
      version: 1,
      ratings: { 'movie:existing': 'like' },
    }))
    localStorage.setItem('kinora.userPreferences.v1', JSON.stringify({
      version: 1,
      ratings: { 'movie:existing': 'like' },
    }))

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')
    const backup = new File([JSON.stringify({
      userPreferences: { version: 1, ratings: { 'movie:imported': 'love' } },
      prefs: { reduceTransparency: true },
      personalMedia: '{not-json',
    })], 'fixture-backup.json', { type: 'application/json' })
    Object.defineProperty(fileInput!, 'files', { configurable: true, value: [backup] })
    await readSelectedFixture(fileInput!)

    const exposed = (window as typeof window & {
      __kinora_store?: { prefs: { reduceTransparency: boolean }; userPreferences: { preferences: { ratings: Record<string, string> } } }
    }).__kinora_store!
    expect(exposed.prefs.reduceTransparency).toBe(false)
    expect(exposed.userPreferences.preferences.ratings).toEqual({ 'movie:existing': 'like' })
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).reduceTransparency).toBe(false)
    expect(JSON.parse(localStorage.getItem('kinora.userPreferences.v1.default')!).ratings).toEqual({ 'movie:existing': 'like' })
    expect(document.body.textContent).toContain('Invalid backup file: personal media')
    expect(document.body.textContent).not.toContain('Backup restored successfully')
  })

  it('rolls back earlier sections when saving a later JSON backup section fails', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, reduceTransparency: false }))
    localStorage.setItem('kinora.userPreferences.v1.default', JSON.stringify({ version: 1, ratings: { 'movie:existing': 'like' } }))

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const originalSetItem = localStorage.setItem.bind(localStorage)
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === 'kinora.library.v2') throw new Error('Synthetic storage failure')
      originalSetItem(key, value)
    })
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')
    const backup = new File([JSON.stringify({
      userPreferences: { version: 1, ratings: { 'movie:imported': 'love' } },
      prefs: { reduceTransparency: true },
      library: { watchlist: ['movie:imported'] },
    })], 'fixture-backup.json', { type: 'application/json' })
    Object.defineProperty(fileInput!, 'files', { configurable: true, value: [backup] })
    await readSelectedFixture(fileInput!)
    setItemSpy.mockRestore()

    const exposed = (window as typeof window & {
      __kinora_store?: { prefs: { reduceTransparency: boolean }; userPreferences: { preferences: { ratings: Record<string, string> } } }
    }).__kinora_store!
    expect(exposed.prefs.reduceTransparency).toBe(false)
    expect(exposed.userPreferences.preferences.ratings).toEqual({ 'movie:existing': 'like' })
    expect(document.body.textContent).toContain('Could not restore the library to this profile')
    expect(document.body.textContent).not.toContain('Backup restored successfully')
  })

  it.each([
    ['kinora.prefs.v2', { prefs: { reduceTransparency: true } }, 'Could not restore settings'],
    ['kinora.library.v2', { library: { watchlist: ['movie:fixture-title'] } }, 'Could not restore the library'],
  ])('reports backup persistence failure for %s', async (key, payload, message) => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()
    const previous = localStorage.getItem(key)
    const originalSetItem = localStorage.setItem.bind(localStorage)
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((writeKey, value) => {
      if (writeKey === key) throw new Error('Synthetic storage failure')
      originalSetItem(writeKey, value)
    })
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')
    const backup = new File([JSON.stringify(payload)], 'fixture-backup.json', { type: 'application/json' })
    Object.defineProperty(fileInput!, 'files', { configurable: true, value: [backup] })
    await readSelectedFixture(fileInput!)
    setItemSpy.mockRestore()

    expect(document.body.textContent).toContain(message)
    expect(document.body.textContent).not.toContain('Backup restored successfully')
    expect(localStorage.getItem(key)).toBe(previous)
  })

  it('offers standalone browser Settings while explaining why remote modes are unavailable', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data']}>
          <ToastProvider>
            <StoreProvider>
              <Routes><Route path="/settings/:section" element={<Settings />} /></Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()
    const byMode = (mode: string) => [...document.querySelectorAll<HTMLButtonElement>('.set-row button')]
      .find((button) => button.textContent?.trim() === mode)
    expect(byMode('standalone')?.disabled).toBe(false)
    expect(byMode('server')?.disabled).toBe(true)
    expect(byMode('client')?.disabled).toBe(true)
    expect(document.body.textContent).toContain('Server and client modes require the Kinora desktop app.')
    expect(native.setPlatformMode).not.toHaveBeenCalled()
    expect(native.startRemoteServer).not.toHaveBeenCalled()
  })

  it('does not select a platform mode when the native update fails', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    vi.mocked(native.setPlatformMode).mockResolvedValueOnce(null)

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const serverButton = [...document.querySelectorAll<HTMLButtonElement>('.set-row button')]
      .find((button) => button.textContent?.trim() === 'server')
    expect(serverButton).toBeDefined()
    await act(async () => serverButton!.click())
    await settle()

    expect(native.startRemoteServer).not.toHaveBeenCalled()
    expect(serverButton?.className).toContain('btn-ghost')
    expect(localStorage.getItem('kinora.platform.mode.v1')).toBeNull()
    expect(document.body.textContent).toContain('Could not change platform mode')
  })

  it('keeps the previous mode and reports server startup failure', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    vi.mocked(native.startRemoteServer).mockResolvedValueOnce(null)

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const serverButton = [...document.querySelectorAll<HTMLButtonElement>('.set-row button')]
      .find((button) => button.textContent?.trim() === 'server')
    expect(serverButton).toBeDefined()
    await act(async () => serverButton!.click())
    await settle()

    expect(native.startRemoteServer).toHaveBeenCalledOnce()
    expect(native.setPlatformMode).toHaveBeenNthCalledWith(2, 'standalone')
    expect(localStorage.getItem('kinora.platform.mode.v1')).toBeNull()
    expect(serverButton?.className).toContain('btn-ghost')
    expect(document.body.textContent).toContain('Could not start Kinora Server')
    expect(document.body.textContent).not.toContain('Switched to Server Mode')
  })

  it('keeps manual pairing edits during Scan LAN and distinguishes failure, empty and successful retry', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    vi.mocked(native.getPlatformMode).mockResolvedValueOnce({
      mode: 'client', serverUrl: 'https://192.0.2.10:5198', isServerActive: false,
      trustedDevicesCount: 0, activeConnections: 0,
    })
    let finish!: (rows: native.DiscoveredServer[]) => void
    const found = [{ name: 'Fixture', ip: '2001:db8::1', port: 5198, version: '0.7.0', mode: 'server' }]
    const scan = vi.spyOn(native, 'discoverKinoraServers')
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockRejectedValueOnce(new Error('private transport detail')).mockResolvedValueOnce([]).mockResolvedValueOnce(found)
    await renderSettingsLocalMediaFlow('/settings/data')
    const button = [...document.querySelectorAll('button')].find(b => b.textContent?.includes('Scan LAN'))!
    const address = document.querySelector<HTMLInputElement>('#settings-server-address')!
    const fingerprint = document.querySelector<HTMLInputElement>('#settings-server-fingerprint')!
    const pin = document.querySelector<HTMLInputElement>('#settings-server-pin')!
    const edit = (field: HTMLInputElement, value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => { button.click(); button.click() })
    expect(scan).toHaveBeenCalledExactlyOnceWith(2)
    expect(button.disabled).toBe(true)
    await edit(address, 'https://192.0.2.11:5198')
    await edit(fingerprint, 'AA'.repeat(32))
    await edit(pin, '123456')
    await act(async () => finish(found))
    expect(address.value).toBe('https://192.0.2.11:5198')
    expect(fingerprint.value).toBe('AA'.repeat(32))
    expect(pin.value).toBe('123456')
    expect(button.disabled).toBe(false)
    const status = () => document.querySelector('#settings-server-scan-result')?.textContent
    expect(status()).toContain('kept your edits')
    await act(async () => button.click())
    expect(status()).toContain('could not be confirmed')
    expect(document.body.textContent).not.toContain('private transport detail')
    expect(address.value).toBe('https://192.0.2.11:5198')
    await act(async () => button.click())
    expect(status()).toContain('No Kinora servers detected')
    expect(fingerprint.value).toBe('AA'.repeat(32))
    await act(async () => button.click())
    expect(address.value).toBe('https://[2001:db8::1]:5198')
    expect(fingerprint.value).toBe('')
    expect(pin.value).toBe('')
    expect(status()).toContain('Verify')
    expect(document.querySelector<HTMLButtonElement>('#settings-server-pin + button')?.disabled).toBe(true)
  })

  it('withdraws a refused paired library and retries the same binding without sending another PIN', async () => {
    const address = 'https://192.0.2.2:5198'
    vi.mocked(native.getPlatformMode).mockResolvedValueOnce({
      mode: 'client', serverUrl: address, isServerActive: false, trustedDevicesCount: 0, activeConnections: 0,
    })
    clientSyncManager.setServerConfig(address, 'fixture-device', 'AA'.repeat(32))
    let refused = false
    const transport = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (refused && url.endsWith('/api/library')) return { ok: false, status: 403 } as Response
      const body = url.endsWith('/api/info') ? { appName: 'Kinora', version: '0.7.0', mode: 'server' }
        : url.endsWith('/api/library') ? { favourites: [], watchlist: ['movie:fixture'], watchProgress: [] } : []
      return { ok: true, status: 200, json: async () => body } as Response
    })
    vi.stubGlobal('fetch', transport)
    expect(await clientSyncManager.connect()).toBe(true)
    await renderSettingsLocalMediaFlow('/settings/data')
    const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.includes(label))
    refused = true
    await act(async () => button('Sync Now')!.click())
    await settle()
    expect(clientSyncManager.getState().library).toBeNull()
    expect(document.body.textContent).not.toContain('Existing data remains available')
    expect(document.body.textContent).toContain('Ask the server owner to check the device binding')
    expect(button('Sync Now')).toBeUndefined()
    refused = false
    await act(async () => button('Retry paired connection')!.click())
    await settle()
    expect(clientSyncManager.getState().library?.watchlist).toEqual(['movie:fixture'])
    expect(button('Sync Now')).toBeDefined()
    expect(button('Retry paired connection')).toBeUndefined()
    expect(transport.mock.calls.some(([input]) => String(input).endsWith('/pair'))).toBe(false)
    expect(transport.mock.calls.filter(([input]) => String(input).endsWith('/api/library'))).toHaveLength(3)
  })

  it('keeps Sync Now available while syncing and reports an incomplete refresh', async () => {
    vi.mocked(native.getPlatformMode).mockResolvedValueOnce({
      mode: 'client', serverUrl: 'https://192.168.1.50:5198', isServerActive: false,
      trustedDevicesCount: 0, activeConnections: 0,
    })
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const body = url.endsWith('/api/info')
        ? { appName: 'Kinora', version: '0.6.2', mode: 'server' }
        : url.endsWith('/api/library') ? { favourites: [], watchlist: [], watchProgress: [] } : []
      return { ok: true, json: async () => body } as Response
    }) as typeof fetch)
    expect(await clientSyncManager.connect()).toBe(true)

    await renderSettingsLocalMediaFlow('/settings/data')
    let resolveChannels!: (response: Response) => void
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/channels')) {
        return await new Promise<Response>((resolve) => {
          const release = (response: Response) => { heldChannelReads.delete(release); resolve(response) }
          resolveChannels = release
          heldChannelReads.add(release)
        })
      }
      const body = url.endsWith('/api/library') ? { favourites: [], watchlist: [], watchProgress: [] } : []
      return { ok: true, json: async () => body } as Response
    }) as typeof fetch)

    const syncButton = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Sync Now'))
    expect(syncButton).toBeDefined()
    await act(async () => {
      syncButton!.click()
      await Promise.resolve()
    })
    await settle()
    const syncingButton = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Syncing...'))
    expect(syncingButton).toBeDefined()
    expect(syncingButton?.disabled).toBe(true)

    resolveChannels({ ok: false, json: async () => [] } as Response)
    await settle()

    expect(document.querySelector('.toasts')?.textContent).toContain('Server sync was incomplete')
    expect(document.querySelector('.toasts')?.textContent).not.toContain('Synchronized with Kinora Server')
    const retryButton = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Sync Now'))
    expect(retryButton).toBeDefined()
    expect(retryButton?.disabled).toBe(false)
  })

  it('keeps subtitle styling unchanged when profile storage rejects the save', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/subtitles']}>
          <ProfileProvider><ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider></ProfileProvider>
        </MemoryRouter>
      )
    })
    await settle()
    const originalSetItem = localStorage.setItem.bind(localStorage)
    let refuse=true
    const writes=vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (refuse && key === 'kinora.subtitle_appearance.v2.default') throw new Error('Synthetic storage failure')
      originalSetItem(key, value)
    })

    const findYellow=()=>[...document.querySelectorAll<HTMLButtonElement>('[aria-label="Subtitle colour"] button')].find(button=>button.textContent?.trim()==='Yellow')!
    const yellow = findYellow()
    expect(yellow).toBeDefined()
    await act(async () => yellow!.click())

    expect(yellow!.className).not.toContain('is-active')
    expect(document.body.textContent).toContain('Could not save subtitle appearance')
    expect(localStorage.getItem('kinora.subtitle_appearance.v2.default')).toBeNull()
    expect(yellow!.disabled).toBe(true)
    // Keep the actual authored storage interception installed; release only
    // its refusal, not unrelated fixture mocks or the current live owner.
    refuse=false
    const retry=[...document.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Reload subtitle appearance')!
    await act(async()=>retry.click())
    expect(findYellow().disabled).toBe(false)
    expect(document.body.textContent).not.toContain('Could not save subtitle appearance')
    await act(async()=>{const current=findYellow();expect(current.isConnected).toBe(true);current.click()})
    const attempted=writes.mock.calls.filter(([key])=>key==='kinora.subtitle_appearance.v2.default')
    expect(attempted).toHaveLength(2)
    expect(JSON.parse(localStorage.getItem('kinora.subtitle_appearance.v2.default')!)).toEqual({version:2,color:'#fde047',backgroundOpacity:0.75})
    expect(findYellow().getAttribute('aria-pressed')).toBe('true')
    // No Player route is mounted. The actual persistent playback owner must
    // update the cue variables from Settings' confirmed current-profile receipt.
    expect(document.documentElement.style.getPropertyValue('--cue-color')).toBe('#fde047')
    expect(document.documentElement.style.getPropertyValue('--cue-bg')).toBe('rgba(0, 0, 0, 0.75)')
    expect(document.querySelector('[role="alert"]')?.textContent??'').not.toContain('Could not save subtitle appearance')
  })

  // Keep the real Appearance tree and focus checks. The full Happy DOM render
  // exceeds the default budget on a shared CPU, so scope extra time to this case.
  it('restores focus to the actual scoped material control when Reset removes its button', async () => {
    const preferenceStorageSlot = 'kinora.prefs.v2'
    const keyPeer = preferenceStorageSlot + '.sibling'
    const stored = JSON.stringify({ ...defaultPrefs, material: {
      ...defaultPrefs.material, surfaces: { ...defaultPrefs.material.surfaces, sidebar: { opacity: 1, blur: 0 } },
    } })
    const peer = JSON.stringify({ ...defaultPrefs, theme: 'light' })
    localStorage.setItem(preferenceStorageSlot, stored)
    localStorage.setItem(keyPeer, peer)
    // The appearance draft has no local-media dependency. Mount only the real
    // route and its providers rather than waiting on unrelated library reads.
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/appearance']}>
          <ProfileProvider>
            <ToastProvider>
              <StoreProvider>
                <Routes>
                  <Route path="/settings/:section" element={<Settings />} />
                </Routes>
              </StoreProvider>
            </ToastProvider>
          </ProfileProvider>
        </MemoryRouter>,
      )
    })
    for (const selector of ['details.appearance-customize', 'details#set-material-glass']) {
      document.querySelector<HTMLDetailsElement>(selector)!.open = true
    }
    const reset = document.querySelector<HTMLButtonElement>('button[aria-label="Reset Surface opacity to inherited"]')!
    const range = reset.parentElement!.querySelector('input')!
    reset.focus()
    expect(document.activeElement).toBe(reset)
    await act(async () => reset.click())
    expect(reset.isConnected).toBe(false)
    expect(document.activeElement).toBe(range)
    expect(range.parentElement?.textContent).toMatch(/Inherits (global|role)/)
    expect(document.querySelector('button[aria-label="Reset Surface blur to inherited"]')).not.toBeNull()
    expect(localStorage.getItem(preferenceStorageSlot)).toBe(stored)
    expect(localStorage.getItem(keyPeer)).toBe(peer)
  }, 15_000)

  it('previews appearance, applies it atomically, saves a look and reopens it for this profile', async () => {
    const original = { ...defaultPrefs, reduceTransparency: true, audioLanguage: 'Welsh' }
    localStorage.setItem('kinora.prefs.v2', JSON.stringify(original))
    await renderAppearanceRoute()
    const classic = document.querySelector<HTMLButtonElement>('.appearance-product-preset.is-classic')
    expect(classic?.textContent).toContain('Kinora Classic')
    expect(classic).toBeDefined()
    await act(async () => classic!.click())

    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).theme).toBe(original.theme)
    expect(document.body.textContent).toContain('Preview has unapplied changes')
    await act(async () => appearanceDraftButton('Apply changes')!.click())
    const applied = JSON.parse(localStorage.getItem('kinora.prefs.v2')!)
    expect(applied.theme).toBe('dark')
    expect(applied.reduceTransparency).toBe(true)
    expect(applied.audioLanguage).toBe('Welsh')

    const nameInput = document.querySelector<HTMLInputElement>('input[aria-label="Name this look"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(nameInput, 'Night cinema')
      nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => Array.from(nameInput.closest('#set-save-this-preview')!.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Save look')!.click())
    const savedLooks = JSON.parse(localStorage.getItem('kinora.appearance.looks.v1')!)
    expect(savedLooks.version).toBe(1)
    expect(savedLooks.looks[0].name).toBe('Night cinema')
    expect(JSON.stringify(savedLooks)).not.toContain('audioLanguage')
    expect(JSON.stringify(savedLooks)).not.toContain('streamUrl')
    const exports: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      if (!(blob instanceof Blob)) throw new Error('Expected an appearance-only JSON Blob')
      exports.push(blob)
      return 'blob:appearance-looks-test'
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    await act(async () => Array.from(document.querySelectorAll<HTMLButtonElement>('#set-import-or-export-looks button')).find(button=>button.textContent?.trim()==='Export JSON')!.click())
    expect(exports).toHaveLength(1)
    const exportedText = await exports[0]!.text()
    expect(exportedText).toContain('appearance-looks')
    expect(exportedText).not.toContain('audioLanguage')
    expect(exportedText).not.toContain('streamUrl')
    const importInput = document.querySelector<HTMLInputElement>('input[type="file"][accept=".json,application/json"]')!
    Object.defineProperty(importInput, 'files', { configurable: true, value: [new File([exportedText], 'looks.json', { type: 'application/json' })] })
    await readSelectedFixture(importInput)
    expect(JSON.parse(localStorage.getItem('kinora.appearance.looks.v1')!).looks).toHaveLength(2)

    const spatial = document.querySelector<HTMLButtonElement>('.appearance-product-preset.is-spatial')
    expect(spatial?.textContent).toContain('Spatial Glass')
    await act(async () => spatial!.click())
    expect(document.documentElement.dataset.theme).toBe('slate')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).theme).toBe('dark')
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Preview Night cinema"]')!.click())
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).theme).toBe('dark')

    await act(async () => { root!.unmount() })
    root = null
    host!.remove()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    const preReloadLooks = localStorage.getItem('kinora.appearance.looks.v1')
    const preReloadPrefs = localStorage.getItem('kinora.prefs.v2')
    await renderAppearanceRoute()
    expect(document.body.textContent).toContain('Night cinema')
    expect([...document.querySelectorAll<HTMLButtonElement>('button')].some((button) => button.textContent?.trim() === 'Rename')).toBe(true)
    expect(JSON.parse(localStorage.getItem('kinora.appearance.looks.v1')!).looks).toHaveLength(2)
    expect(localStorage.getItem('kinora.appearance.looks.v1')).toBe(preReloadLooks)
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(preReloadPrefs)
  }, 30_000)

  it('retires the prior profile appearance draft before the next profile commits', async () => {
    const primary = { ...defaultPrefs, theme: 'dark' as const, themeMode: 'dark' as const }
    const sibling = { ...defaultPrefs, theme: 'light' as const, themeMode: 'light' as const }
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Primary User', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'sibling-fixture', name: 'Sibling', avatarColor: '#123456', avatarIcon: 'star', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    localStorage.setItem('kinora.prefs.v2', JSON.stringify(primary))
    localStorage.setItem('kinora.prefs.v2.sibling-fixture', JSON.stringify(sibling))
    const observed: Array<[string, string | undefined]> = []
    function ProfileCommitProbe() {
      const { activeProfile } = useProfiles()
      useLayoutEffect(() => {
        observed.push([activeProfile.id, document.documentElement.dataset.theme])
      }, [activeProfile.id])
      return null
    }
    function SwitchControl() {
      const profiles = useProfiles()
      return <button type="button" onClick={() => profiles.switchProfile('sibling-fixture')}>Switch appearance fixture</button>
    }

    await act(async () => root!.render(
      <MemoryRouter initialEntries={['/settings/appearance']}>
        <ProfileProvider>
          <ToastProvider>
            <StoreProvider>
              <SwitchControl />
              <Routes><Route path="/settings/:section" element={<Settings />} /></Routes>
              <ProfileCommitProbe />
            </StoreProvider>
          </ToastProvider>
        </ProfileProvider>
      </MemoryRouter>,
    ))
    await settle()
    const spatial = document.querySelector<HTMLButtonElement>('.appearance-product-preset.is-spatial')!
    await act(async () => spatial.click())
    expect(document.documentElement.dataset.theme).toBe('slate')
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'Switch appearance fixture')!.click())

    expect(observed.at(-1)).toEqual(['sibling-fixture', 'light'])
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2.sibling-fixture')!).theme).toBe('light')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).theme).toBe('dark')

    const darkMode = [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
      .find((button) => button.textContent?.includes('Dark'))!
    await act(async () => darkMode.click())
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2.sibling-fixture')!).theme).toBe('light')
  }, 20_000)

  it('exports saved media choices but not configured source addresses or playback headers', async () => {
    const sourceUrl = 'https://playlist.invalid/list?token=fixture-only'
    const playbackUrl = 'https://media-address.invalid/owned-audio?key=authored-fixture'
    const referrer = 'https://playback-header.invalid/owner-referrer'
    const agent = 'Private Play Client Fixture'
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, customReferrer: referrer, customUserAgent: agent }))
    const original = DISCOVERED_RESOURCES[0]!
    const id = 'custom-res-plain-backup-fixture'
    const authored = { ...original, id, url: playbackUrl, playbackUrl, discoveryUrl: playbackUrl }
    localStorage.setItem('kinora.personalMediaLibrary.v1', JSON.stringify({ version: 1, lastUpdated: 1,
      items: { [id]: { resourceId: id, addedAt: 1, isFavourite: true, customResource: authored },
        [original.id]: { resourceId: original.id, addedAt: 2, isFavourite: true, notes: playbackUrl } },
      customResources: { [id]: authored },
    }))
    const source = createSource('fixture-source', {
      name: 'Fixture playlist',
      origin: 'url',
      url: sourceUrl,
      label: 'https://playlist.invalid/…',
    }, { channels: [], skipped: 0, duplicates: 0, warnings: [], host: 'playlist.invalid' }, 1)
    const exported: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      if (!(blob instanceof Blob)) throw new Error('Expected the JSON backup Blob')
      exported.push(blob)
      return 'blob:settings-backup-test'
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data']}>
          <ToastProvider>
            <StoreProvider initialPlaylists={[source]}>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const backupRow = [...document.querySelectorAll('.set-row')]
      .find((item) => item.textContent?.includes('Export a backup'))
    expect(backupRow).toBeDefined()
    expect(backupRow?.textContent).toContain('saved media choices')
    expect(backupRow?.textContent).toContain('Source connections, playback headers and source notes are not included')

    const exportButton = [...backupRow!.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Export')
    await act(async () => exportButton?.click())
    expect(exported).toHaveLength(1)
    const backupBlob = exported[0]
    if (!backupBlob) throw new Error('Expected the export action to create a backup Blob')
    const backupText = await backupBlob.text()
    expect(backupText).toContain('"prefs"')
    expect(backupText).toContain('"library"')
    expect(backupText).toContain('"personalMedia"')
    for (const forbidden of [sourceUrl, playbackUrl, referrer, agent, id]) expect(backupText).not.toContain(forbidden)
    const data = JSON.parse(backupText)
    expect(data.prefs).not.toHaveProperty('customReferrer')
    expect(data.prefs).not.toHaveProperty('customUserAgent')
    expect(JSON.parse(data.personalMedia)).toMatchObject({ mode: 'saved-items-without-sources', customResources: {},
      items: { [original.id]: { resourceId: original.id, addedAt: 2, isFavourite: true } },
    })
    expect(localStorage.getItem('kinora.personalMediaLibrary.v1')).toContain(playbackUrl)
    const portable=[...document.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent?.trim()==='Export Settings')
    expect(portable).toBeDefined()
    await act(async()=>portable!.click())
    expect(exported).toHaveLength(2)
    const portableText=await exported[1]!.text()
    expect(portableText).toContain('"prefs"')
    for(const forbidden of [sourceUrl,playbackUrl,referrer,agent,id])expect(portableText).not.toContain(forbidden)
    expect(JSON.parse(portableText).prefs).not.toHaveProperty('customReferrer')
    expect(JSON.parse(portableText).prefs).not.toHaveProperty('customUserAgent')
  }, 20_000)

  it('refuses both backup export and selected-library restore paths after current library storage becomes unreadable', async () => {
    const key='kinora.library.v2', siblingKey='kinora.library.v2.sibling-fixture'
    const valid={favourites:[],watchlist:['movie:retained'],progress:{},watched:[],history:[],collections:[],reminders:[],recentSearches:[]}
    const sibling=JSON.stringify({...valid,watchlist:['movie:sibling']})
    localStorage.setItem(key,JSON.stringify(valid))
    localStorage.setItem(siblingKey,sibling)
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([
      {id:'default',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
      {id:'sibling-fixture',name:'Sibling',avatarColor:'#123456',avatarIcon:'star',isKids:false,createdAt:2},
    ]))
    localStorage.setItem('kinora.active_profile.v1','default')
    localStorage.setItem('kinora.prefs.v2',JSON.stringify({...defaultPrefs,demoMode:false,reduceTransparency:false}))
    await renderSettingsLocalMediaFlow('/settings/data')
    const prefsBefore=localStorage.getItem('kinora.prefs.v2')
    // A late external change after the real owner mounted is not safe to export
    // from an earlier successful read, nor to replace using a backup merge.
    const corrupt='{ "watchlist": ['
    localStorage.setItem(key,corrupt)
    const download=vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:blocked-fixture')
    const find=(label:string)=>[...document.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent?.trim()===label)!
    await act(async()=>find('Export').click())
    expect(document.body.textContent).toContain('No backup was downloaded')
    await act(async()=>find('Export Settings').click())
    expect(document.body.textContent).toContain('No settings backup was downloaded')
    expect(download).not.toHaveBeenCalled()
    const incoming={...valid,watchlist:['movie:incoming']}
    for(const [label,documentData,message] of [
      ['Restore',{library:{watchlist:incoming.watchlist},prefs:{reduceTransparency:true}},'No backup changes were made'],
      ['Import Settings',{version:2,library:incoming,prefs:{reduceTransparency:true}},'No settings backup changes were made'],
    ] as const){
      const input=find(label).closest('.set-row')!.querySelector<HTMLInputElement>('input[type="file"]')!
      Object.defineProperty(input,'files',{configurable:true,value:[new File([JSON.stringify(documentData)],'fixture.json',{type:'application/json'})]})
      await readSelectedFixture(input)
      expect(document.body.textContent).toContain(message)
      expect(localStorage.getItem(key)).toBe(corrupt)
      expect(localStorage.getItem(siblingKey)).toBe(sibling)
      expect(localStorage.getItem('kinora.prefs.v2')).toBe(prefsBefore)
    }
    expect(document.body.textContent).not.toContain('Backup restored successfully.')
    expect(document.body.textContent).not.toContain('Settings and library imported successfully')
    download.mockRestore()
  }, 20_000)

  it('reports a failed plain JSON backup download instead of claiming success', async () => {
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      throw new Error('Synthetic download failure')
    })
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const backupRow = [...document.querySelectorAll('.set-row')]
      .find((item) => item.textContent?.includes('Export a backup'))
    const exportButton = [...(backupRow?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
      .find((button) => button.textContent?.trim() === 'Export')
    await act(async () => exportButton?.click())

    expect(document.body.textContent).toContain('Could not download the backup')
    expect(document.body.textContent).not.toContain('Backup downloaded')
  })

  it.each([
    ['metadata', 'Offline Artwork Cache'],
    ['data', 'Artwork & image cache'],
  ] as const)('reports failed artwork cache deletion through the %s artwork controls', async (section, rowTitle) => {
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    vi.mocked(native.clearArtworkCache).mockClear().mockResolvedValue(null)
    await renderArtworkControls(section)

    const row = [...document.querySelectorAll('.set-row')]
      .find((item) => item.textContent?.includes(rowTitle))
    const clearButton = [...(row?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
      .find((button) => button.textContent?.trim() === 'Clear Cache')
    expect(clearButton).toBeDefined()
    await act(async () => clearButton!.click())

    expect(document.body.textContent).toContain('Could not clear the offline artwork cache')
    expect(document.body.textContent).toContain(section === 'data' ? 'Session artwork cleared. Try again.' : 'In-memory artwork entries were cleared')
    expect(native.clearArtworkCache).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).not.toContain('Artwork and session caches cleared')
    expect(document.body.textContent).not.toContain('Cleared artwork disk cache')
  })

  it.each([['metadata', 'Offline Artwork Cache'], ['data', 'Artwork & image cache']] as const)('describes browser-only artwork clearing through %s without claiming disk success', async (section, rowTitle) => {
    vi.mocked(native.inNativeShell).mockReturnValue(false)
    vi.mocked(native.clearArtworkCache).mockClear().mockResolvedValue(0)
    await renderArtworkControls(section)
    const row = [...document.querySelectorAll('.set-row')].find(item => item.textContent?.includes(rowTitle))
    const button = [...(row?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(item => item.textContent?.trim() === 'Clear Cache')
    expect(button).toBeDefined()
    await act(async () => button!.click())
    expect(document.body.textContent).toContain('Session artwork cleared. Offline cache is unavailable in the browser.')
    expect(document.body.textContent).not.toContain('Cleared artwork disk cache')
    expect(native.clearArtworkCache).toHaveBeenCalledTimes(1)
  })

  it('does not report artwork enrichment complete when every metadata provider is disabled', async () => {
    await renderArtworkControls('metadata')

    const refreshButton = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Refresh Metadata & Art')
    expect(refreshButton).toBeDefined()
    await act(async () => refreshButton!.click())

    expect(document.body.textContent).toContain('No artwork refresh: enable a metadata provider in Sources.')
    expect(document.body.textContent).not.toContain('Complete. Cached locally in Rust engine.')
  })

  it('reports when persisted artwork retry state could not be reset', async () => {
    vi.mocked(native.retryFailedArtwork).mockResolvedValue(false)
    await renderArtworkControls('metadata')

    const row = [...document.querySelectorAll('.set-row')]
      .find((item) => item.textContent?.includes('Offline Artwork Cache'))
    const retryButton = [...(row?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
      .find((button) => button.textContent?.trim() === 'Retry Failed')
    expect(retryButton).toBeDefined()
    await act(async () => retryButton!.click())

    expect(document.body.textContent).toContain('In-memory retry state was reset, but offline failure records could not be cleared')
    expect(document.body.textContent).not.toContain('Failed artwork records reset. Next view or refresh will retry.')
  })

  it('persists the reduced-transparency preference from Appearance settings', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/appearance']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const customization = document.querySelector<HTMLDetailsElement>('details.appearance-customize')!
    expect(customization).not.toBeNull()
    expect(customization.open).toBe(false)
    await act(async () => customization.querySelector('summary')!.click())
    expect(customization.open).toBe(true)
    const toggle = customization.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Reduce transparency"]')
    expect(toggle).not.toBeNull()
    expect(toggle?.disabled).toBe(false)
    expect(toggle?.getAttribute('aria-checked')).toBe('false')

    await act(async () => toggle!.click())
    await settle()

    expect(customization.querySelector('[role="switch"][aria-label="Reduce transparency"]')?.getAttribute('aria-checked')).toBe('true')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2') || '{}').reduceTransparency).toBe(true)
  }, 20_000)

  it('saves the layout and viewing mode together and keeps one keyboard entry in Layout', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({
      layoutMode: 'standard', viewMode: 'desktop', showMediaRatings: false,
    }))
    await renderSettingsLocalMediaFlow('/settings/appearance')
    const disclose = document.querySelector<HTMLDetailsElement>('details.appearance-customize')!
    disclose.open = true
    const group = document.querySelector('#set-layout-mode [role="radiogroup"]')!
    const radios = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
    const preferences = () => JSON.parse(localStorage.getItem('kinora.prefs.v2')!)
    expect(radios.map((radio) => radio.tabIndex)).toEqual([0, -1, -1, -1])
    await act(async () => {
      radios[0]!.focus()
      radios[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    })
    expect(preferences()).toMatchObject({ layoutMode: 'compact', viewMode: 'desktop', showMediaRatings: false })
    expect(document.activeElement).toBe(radios[1])
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, 0, -1, -1])
    await act(async () => radios[3]!.click())
    expect(preferences()).toMatchObject({ layoutMode: 'tv', viewMode: 'tv' })
    await act(async () => radios[0]!.click())
    expect(preferences()).toMatchObject({ layoutMode: 'standard', viewMode: 'desktop', showMediaRatings: false })
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true')
  }, 20_000)

  it('keeps every settings category in a named group for the narrow 200 percent layout', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/appearance']}>
          <ToastProvider>
            <StoreProvider>
              <SettingsLocationProbe />
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const expectedGroups = ['Personal', 'Media', 'Connected', 'System']
    const desktopGroups = [...document.querySelectorAll('.settings-nav-group')]
    expect(desktopGroups.map((group) => group.querySelector('h3')?.textContent)).toEqual(expectedGroups)
    expect(desktopGroups.flatMap((group) => [...group.querySelectorAll('.settings-nav-btn')])).toHaveLength(19)

    const select = document.querySelector<HTMLSelectElement>('.settings-mobile-section-select')!
    expect(document.querySelector('.settings-mobile-group-label > span')?.textContent).toBe('Personal')
    const optgroups = [...select.querySelectorAll('optgroup')]
    expect(optgroups.map((group) => group.label)).toEqual(expectedGroups)
    expect(select.querySelectorAll(':scope > option')).toHaveLength(0)
    const groupedValues = optgroups.flatMap((group) => [...group.querySelectorAll('option')].map((option) => option.value))
    expect(new Set(groupedValues).size).toBe(19)
    expect(optgroups.map((group) => [...group.querySelectorAll('option')].map((option) => option.value))).toEqual([
      ['appearance', 'profiles', 'privacy', 'shortcuts', 'notifications'],
      ['playback', 'audio', 'subtitles', 'epg', 'dvr', 'library', 'storage', 'metadata', 'genres'],
      ['sources', 'casting'],
      ['data', 'labs', 'about'],
    ])

    await act(async () => {
      select.value = 'storage'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await settle()
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/storage')
    expect(document.querySelector('.settings-mobile-group-label > span')?.textContent).toBe('Media')
    expect(document.getElementById('set-local-folders')).not.toBeNull()
  }, 20_000)

  it('finds the configured household PIN without changing PIN slots or the active profile', async () => {
    const fixture = captureSearchFixture()
    // Authored legacy PIN, never emitted in assertion diagnostics. Merely
    // opening Settings/search must not migrate it or alter the secure slot.
    localStorage.setItem('kinora.parental_pin.v1', '8306')
    await fixture.run(async () => {
      fixture.root.render(
        <MemoryRouter initialEntries={['/settings/appearance']}>
          <ToastProvider><ProfileProvider><StoreProvider>
            <SettingsLocationProbe />
            <Routes><Route path="/settings/:section" element={<Settings />} /></Routes>
          </StoreProvider></ProfileProvider></ToastProvider>
        </MemoryRouter>
      )
    })
    await fixture.settle()
    const input=fixture.host.querySelector<HTMLInputElement>('.settings-nav-col input[aria-label="Find a setting"]')!
    expect(input).not.toBeNull()
    const keys=['kinora.parental_pin.v1','kinora.parental_pin_secure.v1','kinora.active_profile.v1','kinora.profiles.v1']
    const before=keys.map(key=>localStorage.getItem(key))
    const scope=input.closest('.settings-search')!
    await fixture.run(async () => {
      input.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'parental lockout')
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })
    expect(document.activeElement).toBe(input)
    expect(input.getAttribute('aria-expanded')).toBe('true')
    const listbox=scope.querySelector('[role="listbox"]')!
    const popup=scope.querySelector<HTMLElement>('.settings-search-results')!
    expect(popup.contains(listbox)).toBe(true)
    expect(input.getAttribute('aria-controls')).toBe(popup.id)
    expect([...listbox.querySelectorAll('.settings-search-result')].map(result=>result.getAttribute('aria-label'))).toEqual(['Parental Lock PIN'])
    await fixture.run(async()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})))
    await fixture.settle()
    const target=fixture.host.querySelector<HTMLElement>('#' + 'set-parental-lock-pin')
    expect(document.activeElement).toBe(target)
    expect(target?.textContent).toContain('Household PIN protection is configured for switching from a Kids profile to an adult profile.')
    expect(document.querySelector('dialog[open]')).toBeNull()
    expect(keys.every((key,index)=>localStorage.getItem(key)===before[index])).toBe(true)
  })

  it('groups sections and opens the exact matching setting by keyboard without losing route state when cleared', async () => {
    const fixture = captureSearchFixture()
    await fixture.run(async () => {
      fixture.root.render(
        <MemoryRouter initialEntries={['/settings/appearance']}>
          <ToastProvider>
            <StoreProvider>
              <SettingsLocationProbe />
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await fixture.settle()

    expect([...fixture.host.querySelectorAll('.settings-nav-group h3')].map((heading) => heading.textContent)).toContain('Personal')
    expect([...fixture.host.querySelectorAll('.settings-nav-group h3')].map((heading) => heading.textContent)).toContain('Media')
    const input = fixture.host.querySelector<HTMLInputElement>('.settings-nav-col input[aria-label="Find a setting"]')
    expect(input).not.toBeNull()
    const scope=input!.closest('.settings-search')!
    const query=async(value:string)=>{
      expect(input!.isConnected).toBe(true)
      await fixture.run(async()=>{
        input!.focus()
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value)
        input!.dispatchEvent(new Event('input',{bubbles:true}))
      })
      expect(document.activeElement).toBe(input)
      expect(input!.value).toBe(value)
    }
    const press=async(key:string)=>{
      expect(document.activeElement).toBe(input)
      await fixture.run(async()=>input!.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true})))
    }
    const ownResults=()=>{
      const popup=scope.querySelector<HTMLElement>('.settings-search-results')
      const listbox=scope.querySelector('[role="listbox"]')
      expect(input!.getAttribute('aria-expanded')).toBe('true')
      expect(popup).not.toBeNull()
      expect(listbox).not.toBeNull()
      expect(popup!.contains(listbox)).toBe(true)
      expect(input!.getAttribute('aria-controls')).toBe(popup!.id)
      return [...listbox!.querySelectorAll<HTMLButtonElement>('.settings-search-result')]
    }
    const protectedKeys=['kinora.profiles.v1','kinora.active_profile.v1','kinora.prefs.v2','kinora.parental_pin.v1','kinora.parental_pin_secure.v1']
    const ownerBefore=protectedKeys.map(key=>localStorage.getItem(key))
    const assertUnchanged=()=>expect(protectedKeys.every((key,index)=>localStorage.getItem(key)===ownerBefore[index])).toBe(true)
    await query('parental lockout')

    const results = ownResults()
    expect(results.map(button=>button.getAttribute('aria-label'))).toEqual(['Parental Lock PIN'])
    const result=results[0]
    expect(result?.textContent).toContain('User Profile')
    expect(result?.tabIndex).toBe(-1)
    expect(input!.getAttribute('aria-activedescendant')).toBeNull()
    await press('ArrowUp')
    expect(document.activeElement).toBe(input)
    expect(input!.getAttribute('aria-activedescendant')).toBe(result?.id)
    expect(result?.getAttribute('aria-selected')).toBe('true')
    await press('ArrowDown')
    expect(input!.getAttribute('aria-activedescendant')).toBe(result?.id)
    // Change the query with the old selection still active, then navigate
    // immediately on the newly rendered results (no extra settle/wait).
    await query('add household profile')
    const other = ownResults()[0]!
    expect(other.getAttribute('aria-label')).toBe('Add household profile')
    expect(other.getAttribute('aria-selected')).toBe('false')
    expect(input!.getAttribute('aria-activedescendant')).toBeNull()
    await press('ArrowDown')
    expect(input!.getAttribute('aria-activedescendant')).toBe(other.id)
    expect(other.getAttribute('aria-selected')).toBe('true')
    // Returning to an identical query is a new occurrence, not a restored
    // index. The pre-existing exact PIN route and focus assertions follow.
    await query('parental lockout')
    const returned = ownResults()[0]!
    expect(returned.getAttribute('aria-label')).toBe('Parental Lock PIN')
    expect(returned.getAttribute('aria-description')).not.toContain('No PIN configured')
    expect(returned.getAttribute('aria-description')).toContain('Search does not display or change the PIN.')
    expect(returned.getAttribute('aria-selected')).toBe('false')
    expect(input!.getAttribute('aria-activedescendant')).toBeNull()
    await press('ArrowUp')
    expect(input!.getAttribute('aria-activedescendant')).toBe(returned.id)
    expect(returned.getAttribute('aria-selected')).toBe('true')
    await press('Enter')
    await fixture.settle()
    expect(fixture.host.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/profiles?highlight=set-parental-lock-pin')
    expect(document.activeElement).toBe(fixture.host.querySelector<HTMLElement>('#' + 'set-parental-lock-pin'))
    expect(fixture.host.querySelector<HTMLElement>('#' + 'set-parental-lock-pin')?.textContent).toContain('Individual profile PINs and Kids content restrictions still apply.')
    expect(document.querySelector('dialog[open]')).toBeNull()
    assertUnchanged()

    // Creating a household member is a different action and must not appear
    // as a PIN shortcut or open either dialog by merely searching.
    await query('add household profile')
    const addResult=ownResults()[0]
    expect(addResult?.getAttribute('aria-label')).toBe('Add household profile')
    expect(addResult?.getAttribute('aria-description')).not.toMatch(/parental|PIN/i)
    await press('Enter')
    await fixture.settle()
    expect(fixture.host.querySelector<HTMLElement>('#' + 'set-add-household-profile')).not.toBeNull()
    expect(document.activeElement).toBe(fixture.host.querySelector<HTMLElement>('#' + 'set-add-household-profile'))
    expect(document.querySelector('dialog[open]')).toBeNull()
    assertUnchanged()
    expect(fixture.host.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/profiles?highlight=set-add-household-profile')
    await query('')
    expect(fixture.host.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/profiles?highlight=set-add-household-profile')
    await query('no such control')
    const noResultsPopup = scope.querySelector<HTMLElement>('.settings-search-results')
    const noResultsStatus = scope.querySelector<HTMLElement>('.settings-search-results [role="status"]')
    expect(noResultsStatus?.textContent).toBe('No matching settings.')
    expect(input!.getAttribute('aria-expanded')).toBe('true')
    expect(noResultsPopup?.contains(noResultsStatus)).toBe(true)
    expect(input!.getAttribute('aria-controls')).toBe(noResultsPopup?.id)
    await press('Escape')
    expect(input?.value).toBe('')
    expect(input!.getAttribute('aria-expanded')).toBe('false')
    expect(input!.getAttribute('aria-controls')).toBeNull()
    expect(fixture.host.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/profiles?highlight=set-add-household-profile')

    const settingCases: ReadonlyArray<readonly [string, string, string, string]> = [
      ['restore', 'Restore from backup', 'data', 'set-restore-from-backup'],
      ['diagnostic report', 'Diagnostic report', 'data', 'set-diagnostic-report'],
      ['privacy and security information', 'Privacy and security information', 'privacy', 'set-privacy'],
      ['input mode and shortcuts', 'Input mode and shortcuts', 'shortcuts', 'set-input-profile'],
      ['default start padding', 'Default start padding', 'dvr', 'set-default-start-padding'],
      ['default end padding', 'Default end padding', 'dvr', 'set-default-end-padding'],
      ['export portable configuration', 'Export Settings (.json)', 'data', 'set-export-settings-json'],
      ['import portable configuration', 'Import Settings', 'data', 'set-import-settings'],
      ['reset profile preferences to defaults', 'Reset all settings', 'data', 'set-reset-all-settings'],
    ]
    for (const [term, label, section, rowId] of settingCases) {
      await query(term)
      const result = ownResults()[0]
      expect(result?.getAttribute('aria-label')).toBe(label)
      expect(result?.getAttribute('aria-description')).toBeTruthy()
      await press('Enter')
      await fixture.settle()
      expect(fixture.host.querySelector('[data-testid="settings-location"]')?.textContent).toBe(`/settings/${section}?highlight=${rowId}`)
      expect(document.activeElement?.id).toBe(rowId)
    }

    const mobileSection = fixture.host.querySelector<HTMLSelectElement>('select[aria-label="Settings category"]')!
    await fixture.run(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(mobileSection, 'storage')
      mobileSection.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await fixture.settle()
    expect(mobileSection.value).toBe('storage')
    expect(fixture.host.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/storage')
  }, 20_000)

  it.each([
    ['wide channel column', 'Channel column width', 'epg', 'set-channel-column-width', 'Default: standard.', 'desktop'],
    ['timeline hours', 'Hours visible', 'epg', 'set-hours-visible', 'Default: 3 hours.', 'mobile'],
    ['overlay align centre', 'Broadcast Hub position', 'epg', 'set-broadcast-hub-position', 'Default: Centre.', 'desktop'],
    ['compact banner timeout', 'Channel banner timeout', 'epg', 'set-channel-banner-timeout', 'Default: 3.5 sec.', 'mobile'],
    ['title resume restart', 'When reopening a title', 'playback', 'set-when-reopening-a-title', 'Default: Resume.', 'desktop'],
    ['countdown duration seconds', 'Binge countdown timer', 'playback', 'set-binge-countdown-timer', 'Default: 10 seconds.', 'mobile'],
    ['copy confirmation sound level', 'Copy confirmation sound level', 'audio', 'set-interface-sound-confirm', 'Default: 0%.', 'desktop'],
    ['recording retention days', 'Recording retention', 'dvr', 'set-recording-retention', 'requires the Kinora desktop app', 'mobile'],
  ])('finds the exact indexed setting for %s and exposes its context without changing it', async (query, label, section, rowId, info, surface) => {
    const fixture = captureSearchFixture()
    await renderSettingsLocalMediaFlow('/settings/privacy', false, false, fixture)
    const scope = fixture.host.querySelector(surface === 'mobile' ? '.settings-mobile-nav' : '.settings-nav-col')!
    const input = scope.querySelector<HTMLInputElement>('input[aria-label="Find a setting"]')!
    expect(input).not.toBeNull()
    await fixture.run(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const results = Array.from(scope.querySelectorAll<HTMLButtonElement>('.settings-search-result'))
    const result = results.find((button) => button.getAttribute('aria-label') === label)
    expect(result).toBeDefined()
    expect(result!.getAttribute('aria-description')).toContain(info)
    expect(result!.querySelector('.settings-search-result-summary')?.textContent).toContain(info)
    // The category navigation and item results are driven by the same search.
    expect(fixture.host.querySelector(`.settings-mobile-section-select option[value="${section}"]`)).not.toBeNull()
    expect(fixture.host.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/privacy')
    const before = localStorage.getItem('kinora.prefs.v2')
    await fixture.run(async () => result!.click())
    await fixture.settle()
    expect(fixture.host.querySelector('[data-testid="settings-location"]')?.textContent).toBe(`/settings/${section}?highlight=${rowId}`)
    const target = fixture.host.querySelector<HTMLElement>('#' + rowId)
    expect(document.activeElement).toBe(target)
    expect(target?.closest('[inert]')).toBeNull()
    if (rowId === 'set-interface-sound-confirm') expect(target?.closest('details')?.open).toBe(true)
    if (rowId === 'set-recording-retention') expect(target?.querySelector('select')?.disabled).toBe(true)
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(before)
  })

  it.each([
    ['global text scale', 'Global text scale', 'appearance', 'appearance-global-text-scale', null],
    ['surface blur', 'Surface blur', 'appearance', 'material-surface-blur', null],
    ['structural surfaces corner radius', 'Structural surfaces corner radius', 'appearance', 'geometry-role-structural', null],
    ['reduce transparency', 'Reduce transparency', 'appearance', 'appearance-reduce-transparency', null],
    ['server TLS fingerprint', 'Server TLS fingerprint', 'data', 'settings-server-fingerprint', 'set-platform-operating-mode'],
    ['external AI endpoint', 'External AI endpoint', 'data', 'settings-ai-endpoint', 'settings-ai-provider'],
    ['daily screen-time allowance', 'Daily screen-time allowance', 'profiles', 'set-daily-screen-time-allowance', 'set-enable-kids-bedtime-curfew'],
    ['parental lock PIN', 'Parental Lock PIN', 'profiles', 'set-parental-lock-pin', null],
    ['navigation density', 'Navigation density', 'appearance', 'settings-navigation-density', null],
    ['native scan library', 'Scan Library', 'storage', 'set-scan-library', 'set-local-folders'],
  ])('finds advanced and conditional setting %s without activation', async (query, label, section, rowId, fallback) => {
    const fixture = captureSearchFixture()
    const appearanceOnly = section === 'appearance'
    if (appearanceOnly) await renderAppearanceSearchRoute(fixture)
    else await renderSettingsLocalMediaFlow('/settings/privacy', false, false, fixture)
    const scope = fixture.host.querySelector('.settings-nav-col')!
    const input = scope.querySelector<HTMLInputElement>('input[aria-label="Find a setting"]')!
    await fixture.run(async () => {
      if (appearanceOnly) input.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    if (appearanceOnly) expect(document.activeElement).toBe(input)
    const result = Array.from(scope.querySelectorAll<HTMLButtonElement>('.settings-search-result')).find((button) => button.getAttribute('aria-label') === label)
    expect(result).toBeDefined()
    expect(result!.getAttribute('aria-description')).toBeTruthy()
    const before = localStorage.getItem('kinora.prefs.v2')
    const curfewBefore = localStorage.getItem('kinora.kids_curfew.v1')
    const voiceBefore = localStorage.getItem(AI_VOICE_CONFIG_STORAGE_KEY)
    if (query === 'surface blur') {
      expect(scope.querySelector('.settings-search-result')).toBe(result)
      await fixture.run(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    } else await fixture.run(async () => result!.click())
    if (appearanceOnly) await settleAppearanceSearchTarget(fixture, rowId)
    else {
      await fixture.settle()
      await fixture.settle()
    }
    expect(fixture.host.querySelector('[data-testid="settings-location"]')?.textContent).toBe(`/settings/${section}?highlight=${fallback ?? rowId}${fallback ? `&requested=${rowId}` : ''}`)
    const target = fixture.host.querySelector<HTMLElement>('#' + (fallback ?? rowId))
    expect(target).not.toBeNull()
    expect(document.activeElement).toBe(target)
    expect(target?.closest('[inert]')).toBeNull()
    if (fallback) expect(fixture.host.querySelector('[role="status"]')?.textContent).toContain(`${label} is not currently available`)
    if (rowId === 'material-surface-blur') expect(target?.closest('details')?.open).toBe(true)
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(before)
    expect(localStorage.getItem('kinora.kids_curfew.v1')).toBe(curfewBefore)
    expect(localStorage.getItem(AI_VOICE_CONFIG_STORAGE_KEY)).toBe(voiceBefore)
    if (appearanceOnly) {
      expect(native.getLocalLibraries).not.toHaveBeenCalled()
      expect(native.getLocalMediaCatalogue).not.toHaveBeenCalled()
      expect(native.getStorageVolumesInfo).not.toHaveBeenCalled()
    }
    expect(native.setPlatformMode).not.toHaveBeenCalled()
    expect(native.startRemoteServer).not.toHaveBeenCalled()
  })

  // Generated from the same catalogue used in the real search UI. Every
  // indexed identity must resolve inside its actual owning mounted section
  // or to its declared prerequisite; a missing row is a regression.
  it.each([...new Set(SETTING_DIRECT_LINKS.map(link => link.section))])(
    'resolves every indexed %s setting in its real mounted owner', async (section) => {
      const entries = SETTING_DIRECT_LINKS.filter(link => link.section === section)
      const fixture = captureSearchFixture()
      let committedAppearanceOwner: HTMLElement | null = null
      if (section === 'appearance') {
        // The full inventory has no Storage, Library or Sources route. Reuse
        // the same real Profile/Store/Toast/Settings mount as Appearance search.
        await renderAppearanceSearchRoute(fixture, 'appearance', false)
        const readyOwner = () => {
          fixture.check()
          if (fixture.host.querySelector('[data-testid="settings-location"]')?.textContent !== '/settings/appearance') return null
          const owners = fixture.host.querySelectorAll<HTMLElement>('.settings-center-col[role="region"][aria-label="Appearance"]')
          const owner = owners[0]
          if (owners.length !== 1 || !owner?.isConnected || owner.closest('[inert]')) return null
          const mountedIds = new Set([...owner.querySelectorAll<HTMLElement>('[id]')].map(node => node.id))
          return entries.every(entry => mountedIds.has(entry.rowId) ||
            (!!entry.fallbackRowId && mountedIds.has(entry.fallbackRowId))) ? owner : null
        }
        // At most the same ten post-render act turns as the prior mount and
        // settle pair. Require the exact committed owner again after a final
        // act; do not mistake an earlier route's DOM for the current inventory.
        for (let turn = 0; turn < 10; turn++) {
          const before = readyOwner()
          await fixture.run(() => Promise.resolve())
          if (before && readyOwner() === before) {
            committedAppearanceOwner = before
            break
          }
        }
      } else {
        await renderSettingsLocalMediaFlow('/settings/' + section, false, false, fixture)
        await fixture.settle()
      }
      fixture.check()
      const owner = fixture.host.querySelector('.settings-center-col')!
      expect(owner).not.toBeNull()
      const ids = [...owner.querySelectorAll<HTMLElement>('[id]')].map(node => node.id)
      const idCounts = new Map<string, number>()
      for (const id of ids) idCounts.set(id, (idCounts.get(id) ?? 0) + 1)
      const catalogueCounts = new Map<string, number>()
      for (const link of SETTING_DIRECT_LINKS) catalogueCounts.set(link.rowId, (catalogueCounts.get(link.rowId) ?? 0) + 1)
      const entryIds = new Set(entries.map(entry => entry.rowId))
      const problems: string[] = []
      for (const entry of entries) {
        if (!entry.label.trim() || !entry.keywords.trim() ||
            !(entry.description?.trim() || entry.defaultValue?.trim() || entry.dependency?.trim())) problems.push(entry.rowId + ': missing searchable metadata')
        if (catalogueCounts.get(entry.rowId) !== 1) problems.push(entry.rowId + ': duplicate catalogue identity')
        const count = idCounts.get(entry.rowId) ?? 0
        if (count > 1) problems.push(entry.rowId + ': duplicate mounted identity')
        if (count === 0 && (!entry.fallbackRowId || idCounts.get(entry.fallbackRowId) !== 1)) problems.push(entry.rowId + ': no mounted setting or declared prerequisite')
      }
      // Inverse inventory: real actionable rows must be indexed either by
      // their row identity or by actual child controls. Dynamic private
      // collection records use their stable owning action instead of names.
      const collectionOwners: Record<string, string> = {
        'saved-look':'set-save-this-preview',
        'household-profile':'set-add-household-profile',
        'available-update':'set-updates',
        'discovered-receiver':'setting-cast-scan',
      }
      for (const row of owner.querySelectorAll<HTMLElement>('.set-row')) {
        if (!row.querySelector('button, input:not([type="hidden"]), select, textarea, a[href], [role="switch"]')) continue
        const recordKind = row.dataset.settingRecordKind
        if (recordKind) {
          const anchor = collectionOwners[recordKind]
          if (!anchor || !entryIds.has(anchor) || !idCounts.has(anchor)) problems.push(recordKind + ': collection owner missing')
        } else if (!entryIds.has(row.id) && ![...row.querySelectorAll<HTMLElement>('[id]')].some(node => entryIds.has(node.id))) {
          problems.push((row.id || row.querySelector('.set-title')?.textContent || '(anonymous row)') + ': actionable mounted row missing from index')
        }
      }
      expect(problems).toEqual([])
      if (section === 'appearance') {
        expect(committedAppearanceOwner).toBe(owner)
        expect(native.getLocalLibraries).not.toHaveBeenCalled()
        expect(native.getLocalMediaCatalogue).not.toHaveBeenCalled()
        expect(native.getStorageVolumesInfo).not.toHaveBeenCalled()
      }
    },
  )

  it('requires per-capture browser permission and explicit review of a terminal local voice command in actual Settings',async()=>{
    const previousSpeech=Object.getOwnPropertyDescriptor(window,'SpeechRecognition')
    const previousDevices=Object.getOwnPropertyDescriptor(navigator,'mediaDevices')
    let rec:Recognition|null=null
    const start=vi.fn(),stop=vi.fn()
    class Recognition {
      onstart:(()=>void)|null=null
      onresult:((event:{resultIndex:number;results:Array<{isFinal:boolean;0:{transcript:string}}>})=>void)|null=null
      onend:(()=>void)|null=null
      onerror:(()=>void)|null=null
      start=()=>{start();this.onstart?.()}
      stop=vi.fn()
      abort=vi.fn()
      constructor(){rec=this}
    }
    const permission=vi.fn().mockRejectedValueOnce(new Error('authored deny')).mockResolvedValue({getTracks:()=>[{stop}]})
    Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:Recognition})
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:permission}})
    localStorage.setItem(AI_VOICE_CONFIG_STORAGE_KEY,JSON.stringify({...DEFAULT_AI_VOICE_CONFIG,microphoneEnabled:true}))
    const process=vi.spyOn(voiceAndAgentManager,'processNaturalCommand')
    const click=async(label:string)=>{
      const target=[...document.querySelectorAll<HTMLButtonElement>('#set-ai-voice-services button')].find(b=>b.textContent?.trim()===label)
      expect(target,label).toBeTruthy();await act(async()=>target!.click());await settle()
    }
    try{
      await renderSettingsLocalMediaFlow('/settings/data',true)
      await click('Push-to-Talk')
      expect(document.querySelector('[aria-label="Browser command recognition consent"]')?.textContent).toContain('may send microphone audio')
      expect(permission).not.toHaveBeenCalled();expect(start).not.toHaveBeenCalled()
      expect(getTopOverlay()?.getAttribute('data-voice-interaction')).toBe('active')
      await act(async()=>expect(handleRemoteBack()).toBe(true))
      expect(document.querySelector('[aria-label="Browser command recognition consent"]')).toBeNull()
      expect(document.activeElement).toBe(document.getElementById('settings-ai-command'))
      expect(permission).not.toHaveBeenCalled()
      await click('Push-to-Talk')
      await click('Use typed command instead')
      expect(document.activeElement).toBe(document.getElementById('settings-ai-command'))
      expect(permission).not.toHaveBeenCalled()
      await click('Push-to-Talk');await click('Use browser recognition')
      expect(permission).toHaveBeenCalledOnce();expect(start).not.toHaveBeenCalled()
      expect(document.querySelector('#set-ai-voice-services [role="alert"]')?.textContent).toContain('Microphone permission was denied')
      await click('Push-to-Talk')
      expect(permission).toHaveBeenCalledOnce()
      await click('Use browser recognition')
      expect(permission).toHaveBeenCalledTimes(2);expect(stop).toHaveBeenCalledOnce();expect(start).toHaveBeenCalledOnce()
      expect(document.querySelector('#set-ai-voice-services')?.textContent).not.toContain('Microphone active')
      const actual=rec as Recognition|null
      expect(actual).toBeTruthy()
      await act(async()=>actual!.onresult?.({resultIndex:0,results:[{isFinal:false,0:{transcript:'pause'}}]}))
      expect(process).not.toHaveBeenCalled()
      await act(async()=>actual!.onresult?.({resultIndex:0,results:[{isFinal:true,0:{transcript:'pause'}}]}))
      expect(process).not.toHaveBeenCalled()
      expect(document.querySelector('[aria-label="Review captured Kinora command"]')).toBeNull()
      await act(async()=>actual!.onend?.())
      expect(document.querySelector('[aria-label="Review captured Kinora command"]')?.textContent).toContain('pause')
      expect(process).not.toHaveBeenCalled()
      await click('Run captured command')
      expect(process).toHaveBeenCalledOnce()
      expect(process.mock.calls[0]?.[0]).toBe('pause')
      expect(document.querySelector('[aria-label="Review captured Kinora command"]')).toBeNull()
      expect(document.querySelector('#set-ai-voice-services')?.textContent).toContain('Last result:')
    }finally{
      process.mockRestore()
      if(previousSpeech)Object.defineProperty(window,'SpeechRecognition',previousSpeech)
      else Reflect.deleteProperty(window,'SpeechRecognition')
      if(previousDevices)Object.defineProperty(navigator,'mediaDevices',previousDevices)
      else Reflect.deleteProperty(navigator,'mediaDevices')
    }
  })

  it('lets the actual Settings control revoke a saved microphone opt-in while platform capture is unavailable',async()=>{
    const raw=JSON.stringify({...DEFAULT_AI_VOICE_CONFIG,microphoneEnabled:true})
    localStorage.setItem(AI_VOICE_CONFIG_STORAGE_KEY,raw)
    const support=vi.spyOn(voiceAndAgentManager,'isSpeechHardwareSupported').mockReturnValue(false)
    const reason=vi.spyOn(voiceAndAgentManager,'getSpeechSupportNotice').mockReturnValue('Kinora microphone recognition is unavailable in this Android build. Use typed search or commands.')
    try{
      await renderSettingsLocalMediaFlow('/settings/data',true)
      const input=document.querySelector<HTMLInputElement>('#settings-ai-microphone input')!
      expect(input.checked).toBe(true);expect(input.disabled).toBe(false)
      expect(document.querySelector('#set-ai-voice-services')?.textContent).toContain('Your saved opt-in is inactive here; you can still revoke it above.')
      expect([...document.querySelectorAll<HTMLButtonElement>('#set-ai-voice-services button')].some(b=>b.textContent?.trim()==='Push-to-Talk')).toBe(false)
      await act(async()=>input.click());await settle()
      const revoked=document.querySelector<HTMLInputElement>('#settings-ai-microphone input')!
      expect(revoked.checked).toBe(false);expect(revoked.disabled).toBe(true)
      expect(voiceAndAgentManager.getConfig().microphoneEnabled).toBe(false)
      expect(JSON.parse(localStorage.getItem(AI_VOICE_CONFIG_STORAGE_KEY)!).microphoneEnabled).toBe(false)
      expect(document.querySelector('#settings-ai-command')).toBeTruthy()
    }finally{support.mockRestore();reason.mockRestore()}
  })

  it('finds the unavailable external AI endpoint at its real provider owner even with saved configuration', async () => {
    const stored = {...DEFAULT_AI_VOICE_CONFIG,providerKind:'openai-compatible',providerEndpoint:'https://example.invalid/v1',providerModel:'fixture-model'}
    const raw=JSON.stringify(stored)
    localStorage.setItem(AI_VOICE_CONFIG_STORAGE_KEY,raw)
    await renderSettingsLocalMediaFlow('/settings/data',true)
    const provider=document.querySelector<HTMLSelectElement>('#settings-ai-provider')!
    expect(voiceAndAgentManager.getConfig()).toMatchObject(stored)
    expect(provider.value).toBe('openai-compatible')
    const external=Array.from(provider.options).filter(option=>option.value!=='none')
    expect(external).toHaveLength(3)
    expect(external.every(option=>option.disabled&&option.text.includes('Unavailable'))).toBe(true)
    expect(document.getElementById('settings-ai-endpoint')).toBeNull()
    expect(document.body.textContent).not.toContain(stored.providerEndpoint)
    expect(document.getElementById('external-ai-provider-help')?.textContent).toContain('does not send command text')
    const scope = document.querySelector('.settings-nav-col')!
    const input=scope.querySelector<HTMLInputElement>('input[aria-label="Find a setting"]')!
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'external AI endpoint')
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })
    const result=[...scope.querySelectorAll<HTMLButtonElement>('.settings-search-result')].find(button=>button.getAttribute('aria-label')==='External AI endpoint')
    expect(result?.getAttribute('aria-description')).toContain('unavailable')
    await act(async()=>result!.click())
    await settle();await settle()
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/data?highlight=settings-ai-provider&requested=settings-ai-endpoint')
    expect(document.activeElement).toBe(document.getElementById('settings-ai-provider'))
    expect(localStorage.getItem(AI_VOICE_CONFIG_STORAGE_KEY)).toBe(raw)
    const current=document.querySelector<HTMLSelectElement>('#settings-ai-provider')!
    await act(async()=>{current.value='none';current.dispatchEvent(new Event('change',{bubbles:true}))})
    expect(voiceAndAgentManager.getConfig()).toMatchObject({providerKind:'none',providerEndpoint:stored.providerEndpoint,providerModel:stored.providerModel})
  })

  // Positive condition matrix: these are real mounted renderer controls
  // with test-owned configuration/native receipts, NOT a physical device or
  // a native capability certification. Each search must select the present
  // target instead of its unavailable-state fallback without activating it.
  it.each([
    ['custom-agent', 'playback', 'Custom User-Agent', 'set-custom-user-agent', 'input', 'FixturePlayer/1'],
    ['curfew', 'profiles', 'Daily screen-time allowance', 'set-daily-screen-time-allowance', 'select', '90'],
    ['sample', 'data', 'Restore sample library', 'set-restore-sample-library', 'button', null],
    ['native-client', 'data', 'Server TLS fingerprint', 'settings-server-fingerprint', 'input', ''],
    ['native-storage', 'storage', 'Scan Library', 'set-scan-library', 'button', null],
  ] as const)('uses the direct real setting when %s is available', async (scenario, section, label, rowId, kind, expectedValue) => {
    if (scenario === 'custom-agent') localStorage.setItem('kinora.prefs.v2',JSON.stringify({...defaultPrefs,customUserAgent:'FixturePlayer/1'}))
    if (scenario === 'curfew') localStorage.setItem('kinora.kids_curfew.v1',JSON.stringify({enabled:true,bedtimeHour:21,dailyLimitMinutes:90}))
    if (scenario === 'sample') localStorage.setItem('kinora.prefs.v2',JSON.stringify({...defaultPrefs,demoMode:true}))
    if (scenario === 'native-client' || scenario === 'native-storage') vi.mocked(native.inNativeShell).mockReturnValue(true)
    if (scenario === 'native-client') vi.mocked(native.getPlatformMode).mockResolvedValue({mode:'client',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0})

    await renderSettingsLocalMediaFlow('/settings/'+section)
    const keys = ['kinora.prefs.v2','kinora.kids_curfew.v1',AI_VOICE_CONFIG_STORAGE_KEY,'kinora.platform.mode.v1','kinora.library.v2']
    const before = keys.map(key=>localStorage.getItem(key))
    const scope = document.querySelector('.settings-nav-col')!
    const input = scope.querySelector<HTMLInputElement>('input[aria-label="Find a setting"]')!
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,label)
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })
    const option = [...scope.querySelectorAll<HTMLButtonElement>('.settings-search-result')].find(button=>button.getAttribute('aria-label')===label)
    expect(option).toBeDefined()
    expect(option!.getAttribute('aria-description')).toBeTruthy()
    await act(async()=>option!.click())
    await settle()
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/'+section+'?highlight='+rowId)
    const target=document.getElementById(rowId)!
    expect(target).not.toBeNull()
    expect(document.activeElement).toBe(target)
    expect(target.closest('[inert]')).toBeNull()
    const control = target.matches(kind) ? target : target.querySelector(kind)
    expect(control).not.toBeNull()
    if (expectedValue!==null) expect((control as HTMLInputElement|HTMLSelectElement).value).toBe(expectedValue)
    if(scenario==='native-storage') expect((control as HTMLButtonElement).disabled).toBe(true) // no folders in fixture
    expect(document.querySelector('.settings-center-col [data-settings-requested]')).toBeNull()
    expect(keys.map(key=>localStorage.getItem(key))).toEqual(before)
    expect(native.setPlatformMode).not.toHaveBeenCalled()
    expect(native.startRemoteServer).not.toHaveBeenCalled()
  })

  // Deliberately hold native-shaped read receipts at the IPC boundary.
  // Real renderer search/focus must remain on the exact owner across
  // completion or refusal, without rewriting the route to a prerequisite.
  it.each(['resolved', 'refused'] as const)('keeps the native data-directory deep link when its read is %s', async (outcome) => {
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    let finish!: (value: Awaited<ReturnType<typeof native.getAppInfo>>) => void
    let refuse!: (reason: unknown) => void
    vi.mocked(native.getAppInfo).mockReturnValue(new Promise((resolve,reject) => { finish=resolve; refuse=reject }))
    await renderSettingsLocalMediaFlow('/settings/privacy')
    const scope=document.querySelector('.settings-nav-col')!
    const input=scope.querySelector<HTMLInputElement>('input[aria-label="Find a setting"]')!
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'Active data directory')
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })
    const result=[...scope.querySelectorAll<HTMLButtonElement>('.settings-search-result')].find(button=>button.getAttribute('aria-label')==='Active data directory')!
    expect(result).toBeDefined()
    await act(async()=>result.click())
    await settle()
    const target=document.getElementById('set-active-data-directory')!
    const route='/settings/about?highlight=set-active-data-directory'
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe(route)
    expect(document.activeElement).toBe(target)
    expect(target.textContent).toContain('Reading data directory')
    const before=localStorage.getItem('kinora.prefs.v2')
    await act(async()=>{
      if(outcome==='resolved') finish({name:'Kinora',version:'0.6.0',profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0',commitHash:'abcdef12',dataDir:'/test/fixture-only'})
      else refuse(new Error('Build information unavailable'))
    })
    await settle()
    expect(document.getElementById(target.id)).toBe(target)
    expect(document.activeElement).toBe(target)
    expect(target.textContent).toContain(outcome==='resolved'?'/test/fixture-only':'Unavailable')
    expect(target.textContent).not.toContain('Reading data directory')
    if (outcome === 'resolved') expect(document.querySelector('.settings-center-col')?.textContent).toContain('Commit short ID: abcdef12')
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe(route)
    expect(document.querySelector('.settings-center-col [data-settings-requested]')).toBeNull()
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(before)
  })

  it('labels the diagnostic revision as an eight-character short ID', async () => {
    vi.mocked(native.getAppInfo).mockResolvedValue({
      name: 'Kinora', version: '0.7.0', profile: 'release', os: 'linux', arch: 'x86_64',
      tauriVersion: '2.0.0', commitHash: 'abcdef12', dataDir: '/test/fixture-only',
    })
    await renderSettingsLocalMediaFlow('/settings/data?highlight=set-diagnostic-report')
    const review = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Review report'))
    expect(review).toBeDefined()
    await act(async () => { review?.click() })
    await settle()
    const report = document.querySelector('pre[aria-label="Exact diagnostic report contents"]')?.textContent ?? ''
    expect(report).toContain('"commitShortId": "abcdef12"')
    expect(report).not.toContain('"commitHash"')
  })

  it.each(['resolved', 'refused'] as const)('keeps the native disk-usage deep link when its read is %s', async (outcome) => {
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    let finish!: (value: Awaited<ReturnType<typeof native.dvrGetStorageInfo>>) => void
    let refuse!: (reason: unknown) => void
    vi.spyOn(native, 'dvrGetRecordings').mockResolvedValue([])
    vi.spyOn(native, 'dvrGetRules').mockResolvedValue([])
    vi.spyOn(native, 'dvrGetConfig').mockResolvedValue({
      storagePath: '/test/recordings', maxStorageBytes: 0, minFreeDiskSpaceBytes: 0,
      defaultPaddingStartMins: 0, defaultPaddingEndMins: 0, retentionDays: 7,
      autoDeleteUnprotected: false, timeshiftBufferMins: 0,
    })
    vi.mocked(native.dvrGetStorageInfo).mockReturnValue(new Promise((resolve,reject)=>{ finish=resolve;refuse=reject }))
    await renderSettingsLocalMediaFlow('/settings/privacy')
    const scope=document.querySelector('.settings-nav-col')!
    const input=scope.querySelector<HTMLInputElement>('input[aria-label="Find a setting"]')!
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'Disk usage')
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })
    const result=[...scope.querySelectorAll<HTMLButtonElement>('.settings-search-result')].find(button=>button.getAttribute('aria-label')==='Disk usage')!
    expect(result).toBeDefined()
    await act(async()=>result.click())
    await settle()
    const target=document.getElementById('set-disk-usage')!
    const route='/settings/dvr?highlight=set-disk-usage'
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe(route)
    expect(document.activeElement).toBe(target)
    expect(target.textContent).toContain('Checking storage space')
    expect(target.textContent).not.toContain('GB used')
    const before=localStorage.getItem('kinora.prefs.v2')
    await act(async()=>{
      if(outcome==='resolved') finish({storagePath:'/test/recordings',totalDiskBytes:10*1024**3,availableDiskBytes:7*1024**3,usedByRecordingsBytes:2*1024**3,recordingCount:1,isLowDisk:false})
      else refuse(new Error('Storage telemetry unavailable'))
    })
    await settle()
    expect(document.getElementById(target.id)).toBe(target)
    expect(document.activeElement).toBe(target)
    expect(target.textContent).toContain(outcome==='resolved'?'2.0 GB used · 7.0 GB free':'Storage space unavailable')
    expect(target.textContent).not.toContain('Checking storage space')
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe(route)
    expect(document.querySelector('.settings-center-col [data-settings-requested]')).toBeNull()
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(before)
  })

  it.each(['client','standalone','refused','route-retired','explicit-close'] as const)('defers the cold Client deep link until the exact platform receipt is %s', async (scenario) => {
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    if(scenario==='refused') localStorage.setItem('kinora.platform.mode.v1','client') // stale native hint, not authority
    const groupKey='kinora.settings.group.server-companion-sync-architecture'
    if(scenario==='client'||scenario==='route-retired')localStorage.setItem(groupKey,'false')
    let finish!: (value: Awaited<ReturnType<typeof native.getPlatformMode>>) => void
    vi.mocked(native.getPlatformMode).mockReturnValue(new Promise(resolve=>{finish=resolve}))
    await renderSettingsLocalMediaFlow('/settings/privacy')
    const scope=document.querySelector('.settings-nav-col')!
    const input=scope.querySelector<HTMLInputElement>('input[aria-label="Find a setting"]')!
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'Server TLS fingerprint')
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })
    const option=[...scope.querySelectorAll<HTMLButtonElement>('.settings-search-result')].find(node=>node.getAttribute('aria-label')==='Server TLS fingerprint')!
    expect(option).toBeDefined()
    await act(async()=>option.click())
    // The pending route installs its actual disclosure observer on the next
    // animation frame. Witness that frame rather than five empty act turns
    // in the retirement scenario. Other scenarios retain their setup.
    if(scenario==='route-retired') {
      await act(async()=>{await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))})
    } else await settle()
    const direct='/settings/data?highlight=settings-server-fingerprint'
    const fallback='/settings/data?highlight=set-platform-operating-mode&requested=settings-server-fingerprint'
    const location=()=>document.querySelector('[data-testid="settings-location"]')?.textContent
    expect(location()).toBe(direct)
    expect(document.querySelector('[data-settings-awaiting]')?.textContent).toContain('Reading current platform mode')
    expect(document.activeElement).toBe(document.querySelector('[data-settings-awaiting]'))
    expect(document.getElementById('settings-server-fingerprint')).toBeNull()
    expect(document.querySelector('.settings-center-col [data-settings-requested]')).toBeNull()
    const before=localStorage.getItem('kinora.prefs.v2')
    const group=document.querySelector<HTMLElement>('#collapsible-settings-group-server-companion-sync-architecture')!
    const trigger=group.querySelector<HTMLButtonElement>('.collapsible-trigger')!
    if(scenario==='client'||scenario==='route-retired')expect(trigger.getAttribute('aria-expanded')).toBe('false')
    if(scenario==='explicit-close'){
      expect(trigger.getAttribute('aria-expanded')).toBe('true')
      await act(async()=>{trigger.focus();trigger.click()})
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
    }
    if(scenario==='route-retired'){
      const appearance=[...scope.querySelectorAll<HTMLButtonElement>('.settings-nav-btn')].find(node=>node.textContent?.trim()==='Appearance')!
      expect(appearance).toBeDefined()
      // The real navigation act commits the route and tears down its owner
      // before the held native receipt is released below.
      await act(async()=>appearance.click())
      expect(location()).toBe('/settings/appearance')
    }
    const receipt=(mode:'standalone'|'client')=>({mode,serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0})
    // Release the actual held native Promise inside act. The route-retired
    // owner must stay gone through the next real animation frame; no blind
    // ten-turn settle loop is needed to wait on that same receipt.
    await act(async()=>finish(scenario==='refused'?null:receipt(scenario==='standalone'?'standalone':'client')))
    if(scenario==='route-retired') {
      await act(async()=>{await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))})
    } else { await settle();await settle() }
    if(scenario==='client'){
      expect(location()).toBe(direct)
      const target=document.getElementById('settings-server-fingerprint') as HTMLInputElement
      expect(target.value).toBe('')
      expect(document.activeElement).toBe(target)
      expect(target.closest('[inert]')).toBeNull()
      expect(trigger.getAttribute('aria-expanded')).toBe('true')
      expect(localStorage.getItem(groupKey)).toBe('true')
      expect(document.querySelector('[data-settings-awaiting]')).toBeNull()
    } else if(scenario==='explicit-close'){
      expect(location()).toBe(direct)
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
      expect(document.getElementById('settings-server-fingerprint')?.closest('[inert]')).not.toBeNull()
      expect(document.activeElement).toBe(trigger)
      expect(document.querySelector('.settings-center-col [role="status"]')?.textContent).not.toContain('This setting shortcut is no longer available')
      expect(localStorage.getItem(groupKey)).toBe('false')
      await act(async()=>trigger.click())
      expect(document.getElementById('settings-server-fingerprint')?.closest('[inert]')).toBeNull()
    } else if(scenario==='route-retired'){
      expect(location()).toBe('/settings/appearance')
      expect(document.getElementById('settings-server-fingerprint')).toBeNull()
    } else {
      expect(location()).toBe(fallback)
      expect(document.activeElement).toBe(document.getElementById('set-platform-operating-mode'))
      expect(document.querySelector('[data-settings-requested="settings-server-fingerprint"]')?.textContent).toContain('is not currently available')
      expect(document.getElementById('settings-server-fingerprint')).toBeNull()
      if(scenario==='refused'){
        expect(document.getElementById('set-platform-operating-mode')?.textContent).toContain('Current native operating mode is unavailable')
        expect(localStorage.getItem('kinora.platform.mode.v1')).toBe('client')
        vi.mocked(native.getPlatformMode).mockResolvedValue(receipt('client'))
        const retry=[...document.querySelectorAll<HTMLButtonElement>('#set-platform-operating-mode button')].find(node=>node.textContent==='Retry mode read')!
        expect(retry).toBeDefined()
        await act(async()=>retry.click())
        await settle();await settle()
        expect(location()).toBe(fallback)
        const notice=document.querySelector('[data-settings-requested="settings-server-fingerprint"]')!
        expect(notice.textContent).toContain('is now available')
        const open=notice.querySelector('button')!
        expect(open.textContent).toBe('Open setting')
        await act(async()=>open.click())
        await settle()
        expect(location()).toBe(direct)
        expect(document.activeElement).toBe(document.getElementById('settings-server-fingerprint'))
      }
    }
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(before)
    expect(native.setPlatformMode).not.toHaveBeenCalled()
    expect(native.startRemoteServer).not.toHaveBeenCalled()
  })

  it('keeps the exact cold Settings receipt through real StrictMode subscription replay, then reads again on a fresh mount', async()=>{
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    const receipt={mode:'standalone' as const,serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
    let release!:(value:typeof receipt)=>void
    const held=new Promise<typeof receipt>(resolve=>{release=resolve})
    let reads=0
    vi.mocked(native.getPlatformMode).mockImplementation(async(strict,owner)=>{
      if(strict&&owner==='settings'){
        reads++
        if(reads===1)return held
      }
      return receipt
    })
    await renderSettingsLocalMediaFlow('/settings/privacy',false,true)
    const scope=document.querySelector('.settings-nav-col')!
    const input=scope.querySelector<HTMLInputElement>('input[aria-label="Find a setting"]')!
    const search=async()=>{
      await act(async()=>{
        input.focus()
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'Server TLS fingerprint')
        input.dispatchEvent(new Event('input',{bubbles:true}))
      })
      const option=scope.querySelector<HTMLButtonElement>('.settings-search-result[aria-label="Server TLS fingerprint"]')!
      expect(option).toBeDefined()
      await act(async()=>option.click())
      await settle()
    }
    const direct='/settings/data?highlight=settings-server-fingerprint'
    const fallback='/settings/data?highlight=set-platform-operating-mode&requested=settings-server-fingerprint'
    const location=()=>document.querySelector('[data-testid="settings-location"]')?.textContent
    await search()
    expect(reads).toBe(1)
    expect(location()).toBe(direct)
    expect(document.querySelector('[data-settings-awaiting]')).not.toBeNull()
    expect(document.activeElement).toBe(document.querySelector('[data-settings-awaiting]'))
    await act(async()=>release(receipt))
    await settle();await settle()
    expect(location()).toBe(fallback)
    expect(document.activeElement).toBe(document.getElementById('set-platform-operating-mode'))
    const privacy=[...scope.querySelectorAll<HTMLButtonElement>('.settings-nav-btn')].find(node=>node.textContent?.trim()==='Privacy & Security')!
    await act(async()=>privacy.click())
    await settle()
    expect(location()).toBe('/settings/privacy')
    await search()
    expect(reads).toBe(2)
    expect(location()).toBe(fallback)
    expect(document.querySelector('[data-settings-awaiting]')).toBeNull()
    expect(document.activeElement).toBe(document.getElementById('set-platform-operating-mode'))
    expect(native.setPlatformMode).not.toHaveBeenCalled()
  })

  it('strips legacy removed preferences during sanitizePrefs', () => {
    const legacy = {
      ...defaultPrefs,
      hardwareDecoding: true,
      skipIntros: true,
      audioOutput: 'surround',
      dialogueBoost: true,
      normaliseVolume: true,
      autoRefresh: true,
      refreshInterval: 60,
      validateOnAdd: true,
      dropAfterFailures: 3,
      parallelChecks: 5,
    }

    const cleaned = sanitizePrefs(legacy as any)
    expect((cleaned as any).hardwareDecoding).toBeUndefined()
    expect((cleaned as any).skipIntros).toBeUndefined()
    expect((cleaned as any).audioOutput).toBeUndefined()
    expect((cleaned as any).dialogueBoost).toBeUndefined()
    expect((cleaned as any).normaliseVolume).toBeUndefined()
    expect((cleaned as any).autoRefresh).toBeUndefined()
    expect((cleaned as any).refreshInterval).toBeUndefined()
    expect((cleaned as any).validateOnAdd).toBeUndefined()
    expect((cleaned as any).dropAfterFailures).toBeUndefined()
    expect((cleaned as any).parallelChecks).toBeUndefined()
  })

  it('renders honest Sources settings with scheduled refresh selector and playback monitoring explanation', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/sources']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const select = document.querySelector('select[aria-label="Automatic refresh schedule"]') as HTMLSelectElement | null
    expect(select).not.toBeNull()
    expect(select?.value).toBe('12h')

    const bodyText = document.body.textContent || ''
    expect(bodyText).toContain('Automatic refresh schedule')
    expect(bodyText).toContain('Monitored during playback')
    expect(bodyText).not.toContain('Automatic refresh is not available yet')
  })

  it('ensures dead toggles are not rendered in Playback settings', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/playback']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const bodyText = document.body.textContent || ''
    expect(bodyText).not.toContain('Hardware decoding')
    expect(bodyText).not.toContain('Dialogue boost')
    expect(bodyText).not.toContain('Even loudness')
    expect(bodyText).not.toContain('Audio output device')
  })

  it('strictly adheres to the zero em-dash typography standard across all sections', async () => {
    const sections = ['appearance', 'playback', 'audio', 'subtitles', 'epg', 'sources', 'privacy', 'about']
    for (const section of sections) {
      await act(async () => {
        root!.render(
          <MemoryRouter key={section} initialEntries={[`/settings/${section}`]}>
            <ToastProvider>
              <StoreProvider>
                <SettingsLocationProbe />
                <Routes>
                  <Route path="/settings/:section" element={<Settings />} />
                </Routes>
              </StoreProvider>
            </ToastProvider>
          </MemoryRouter>
        )
      })
      await settle()

      expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe(`/settings/${section}`)
      const text = document.body.textContent || ''
      expect(text).not.toContain('\u2014')
    }
  }, 20_000)

  it('disables staging updates until a signed staging manifest is available', async () => {
    vi.mocked(native.inNativeShell).mockReturnValue(true)
    const mode = vi.spyOn(native,'isStaging').mockReturnValue(true)
    const check=vi.spyOn(native,'checkForUpdates')
    const install=vi.spyOn(native,'installUpdate')
    try {
      await act(async()=>root!.render(<MemoryRouter initialEntries={['/settings/about']}><ToastProvider><StoreProvider>
        <Routes><Route path="/settings/:section" element={<Settings/>}/></Routes>
      </StoreProvider></ToastProvider></MemoryRouter>))
      await settle()
      const updates=host?.querySelector('#set-updates')
      expect(updates?.textContent).toContain('Staging updates are disabled until a signed staging manifest is available.')
      expect(updates?.querySelector('button')).toBeNull()
      expect(host?.querySelector('[aria-label="Update release channel"]')).toBeNull()
      expect(check).not.toHaveBeenCalled()
      expect(install).not.toHaveBeenCalled()
    } finally { mode.mockRestore();check.mockRestore();install.mockRestore() }
  })

  it('displays the MIT License and contributor link in About Kinora', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/about']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const bodyText = document.body.textContent || ''
    expect(bodyText).toContain('MIT License')
    expect(bodyText).toContain('Contributing Guide')
    expect(bodyText).not.toContain('Proprietary Source-Available')
    expect(bodyText).not.toContain('All Rights Reserved')
  })

  it('shows the complete eight-character native build revision in About', async () => {
    vi.mocked(native.getAppInfo).mockResolvedValueOnce({
      name: 'Kinora',
      version: '0.7.0',
      profile: 'release',
      os: 'linux',
      arch: 'x86_64',
      tauriVersion: '2.0.0',
      commitHash: 'abcdef12',
      dataDir: '/test/data',
    })

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/about']}>
          <ToastProvider>
            <StoreProvider>
              <Routes>
                <Route path="/settings/:section" element={<Settings />} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })
    await settle()

    expect(document.body.textContent).toContain('Commit short ID: abcdef12.')
  })

  it('does not replace setup checkpoints or unreadable setup records when opening setup', async () => {
    const checkpoint = JSON.stringify({
      version: 2, status: 'paused', step: 'appearance', path: 'advanced', interests: ['tv'],
      completedSteps: ['channels'], unresolvedRequirements: [], pendingOperations: [],
    })
    for (const [payload, label] of [[checkpoint, 'Resume setup'], ['{unreadable', 'Review setup recovery']] as const) {
      localStorage.setItem('kinora.onboarding.v2', payload)
      await renderSettingsLocalMediaFlow('/settings/data')
      const resume = [...document.querySelectorAll<HTMLAnchorElement>('a')].find((link) => link.textContent?.trim() === label)!
      expect(resume).toBeTruthy()
      const before = localStorage.getItem('kinora.onboarding.v2')
      await act(async () => resume.click())
      expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/setup')
      if (label === 'Resume setup') {
        expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({
          status: 'in_progress', step: 'appearance', path: 'advanced', interests: ['tv'],
          completedSteps: ['channels'], unresolvedRequirements: [],
        })
      } else {
        expect(localStorage.getItem('kinora.onboarding.v2')).toBe(before)
      }
      await act(async () => root!.unmount())
      root = createRoot(host!)
    }
  }, 20_000)

  it('opens the encrypted restore inspection from the onboarding handoff URL', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/data?restore=encrypted']}>
          <ToastProvider>
            <StoreProvider>
              <Routes><Route path="/settings/:section" element={<Settings />} /></Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })
    await settle()
    expect(document.body.textContent).toContain('Restore Encrypted Backup (.kinorabackup)')
    expect(document.body.textContent).toContain('Select Backup File')
    expect(document.body.textContent).toContain('Inspect Backup & Continue')
  })

  it('opens the direct Setup restore link for the active non-default profile and resumes only its checkpoint', async () => {
    const profiles = [
      { id: 'default', name: 'Primary User', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'restore_owner', name: 'Restore Owner', avatarColor: '#2580cb', avatarIcon: 'user', isKids: false, createdAt: 2 },
    ]
    localStorage.setItem('kinora.profiles.v1', JSON.stringify(profiles))
    localStorage.setItem('kinora.active_profile.v1', 'restore_owner')
    const checkpoint = {
      version: 2, status: 'in_progress', step: 'welcome', path: 'advanced', interests: ['tv'],
      completedSteps: ['channels'], unresolvedRequirements: ['guide'], pendingOperations: [],
      startedAt: 10, updatedAt: 20, completedAt: null, legacyConfigured: false,
    }
    const defaultCheckpoint = { ...checkpoint, status: 'not_started', step: 'welcome', interests: [] }
    const ownerKey = 'kinora.onboarding.v2.restore_owner'
    localStorage.setItem(ownerKey, JSON.stringify(checkpoint))
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify(defaultCheckpoint))

    await renderSettingsLocalMediaFlow('/setup')
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/setup')
    expect(document.querySelector('[data-testid="settings-profile-owner"]')?.textContent).toBe('restore_owner')
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('restore_owner')
    expect(document.querySelector<HTMLAnchorElement>('a[href="/settings/data?restore=encrypted"]')).not.toBeNull()
    const restoreLink = document.querySelector<HTMLAnchorElement>('a[href="/settings/data?restore=encrypted"]')!
    await act(async () => restoreLink.click())
    await settle()
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/data?restore=encrypted')
    expect(document.querySelector('[data-testid="settings-profile-owner"]')?.textContent).toBe('restore_owner')
    expect(document.body.textContent).toContain('Restore Encrypted Backup (.kinorabackup)')
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('restore_owner')
    expect(JSON.parse(localStorage.getItem(ownerKey) ?? '{}')).toMatchObject({ status: 'paused', step: 'welcome', path: 'advanced', interests: ['tv'] })
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe(JSON.stringify(defaultCheckpoint))

    const cancel = [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === 'Cancel')!
    await act(async () => cancel.click())
    await settle()
    const resume = [...document.querySelectorAll<HTMLAnchorElement>('a')].find(link => link.textContent?.trim() === 'Resume setup')!
    await act(async () => resume.click())
    await settle()
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/setup')
    expect(document.querySelector('[data-testid="settings-profile-owner"]')?.textContent).toBe('restore_owner')
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('restore_owner')
    expect(JSON.parse(localStorage.getItem(ownerKey) ?? '{}')).toMatchObject({ status: 'in_progress', step: 'welcome', path: 'advanced', interests: ['tv'] })
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe(JSON.stringify(defaultCheckpoint))
  })

  it('restores available encrypted sections from the direct Setup handoff and preserves peer profile records', async () => {
    const profiles = [
      { id: 'default', name: 'Primary User', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'restore_owner', name: 'Restore Owner', avatarColor: '#2580cb', avatarIcon: 'user', isKids: false, createdAt: 2 },
    ]
    localStorage.setItem('kinora.profiles.v1', JSON.stringify(profiles))
    localStorage.setItem('kinora.active_profile.v1', 'restore_owner')
    const checkpoint = {
      version: 2, status: 'in_progress', step: 'welcome', path: 'advanced', interests: ['tv'],
      completedSteps: ['channels'], unresolvedRequirements: ['guide'], pendingOperations: [],
      startedAt: 10, updatedAt: 20, completedAt: null, legacyConfigured: false,
    }
    const defaultCheckpoint = { ...checkpoint, status: 'not_started', step: 'welcome', interests: [] }
    const ownerKey = 'kinora.onboarding.v2.restore_owner'
    localStorage.setItem(ownerKey, JSON.stringify(checkpoint))
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify(defaultCheckpoint))
    const defaultLibrary = JSON.stringify({ favourites: [], watchlist: ['movie:default-before'], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] })
    localStorage.setItem('kinora.library.v2', defaultLibrary)
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, theme: 'light' }))
    const defaultPrefsBefore = localStorage.getItem('kinora.prefs.v2')
    const priorXtreamFallback = JSON.stringify({
      version: 1,
      accounts: { 'pl-default': { sourceId: 'pl-default', primaryServer: 'https://old.example.test', activeServerUrl: 'https://old.example.test', mirrors: [], autoFailoverEnabled: false, failoverTimeoutMs: 6000 } },
    })
    localStorage.setItem('kinora.xtream_fallback.v1', priorXtreamFallback)
    const savedAt = '2026-12-31T00:00:00.000Z'
    const peerResource = DISCOVERED_RESOURCES[1]!.id
    const peerOwnedBefore = new Map([
      ['kinora.bouquets.v1.default', JSON.stringify({ version: 1, hiddenCategories: [], categoryOrder: [], bouquets: [{ id: 'peer-bouquet', name: 'Peer', channelIds: [], createdAt: 1, updatedAt: 1 }] })],
      ['kinora.smart_collections.v1', JSON.stringify({ version: 1, collections: [{ id: 'peer-smart', name: 'Peer', rules: [], matchMode: 'all', createdAt: 1, updatedAt: 1 }] })],
      ['kinora.local_music_playlists.v1.default', JSON.stringify([{ id: 'lp_peer', name: 'Peer Mix', trackIds: ['la_peer'] }])],
      ['kinora.podcast.subscriptions.v1', JSON.stringify([{ id: 'pod-peer', title: 'Peer Podcast', feedUrl: 'https://peer.example.test/feed.xml', subscribedAt: savedAt, lastRefreshedAt: savedAt, episodesCount: 1 }])],
      ['kinora.podcast.progress.v1', JSON.stringify({ episode_peer: { positionMs: 40, isFinished: false, updatedAt: savedAt } })],
      ['kinora.reading_progress.v1', JSON.stringify({ 'epub:peer': { bookKey: 'epub:peer', title: 'Peer Book', chapterIndex: 1, totalChapters: 4, percent: 25, bookmarks: [], updatedAt: '2026-12-31T00:00:00.000Z' } })],
      ['kinora.personalMediaLibrary.v1', JSON.stringify({ version: 1, items: { [peerResource]: { resourceId: peerResource, isFavourite: true, addedAt: 1 } }, customResources: {}, lastUpdated: 1 })],
    ])
    for (const [key, value] of peerOwnedBefore) localStorage.setItem(key, value)
    // Confirm the peer sentinel records are in the same namespaces read by the app.
    expect(loadBouquetConfig('default').bouquets[0]?.id).toBe('peer-bouquet')
    expect(loadSmartCollections('default')[0]?.id).toBe('peer-smart')
    expect(readLocalMusicPlaylists(localStorage, 'default')[0]?.id).toBe('lp_peer')
    expect(getPodcastSubscriptions('default')[0]?.id).toBe('pod-peer')
    expect(getEpisodePlaybackProgress('episode_peer', 'default')?.positionMs).toBe(40)
    expect(readBookProgress('default')).toMatchObject({ status: 'ready', entries: { 'epub:peer': { percent: 25 } } })

    await renderSettingsLocalMediaFlow('/setup')
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/setup')
    expect(document.querySelector('[data-testid="settings-profile-owner"]')?.textContent).toBe('restore_owner')
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('restore_owner')
    expect(document.querySelector<HTMLAnchorElement>('a[href="/settings/data?restore=encrypted"]')).not.toBeNull()
    const restoreLink = document.querySelector<HTMLAnchorElement>('a[href="/settings/data?restore=encrypted"]')!
    await act(async () => restoreLink.click())
    await settle()
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/data?restore=encrypted')
    expect(document.querySelector('[data-testid="settings-profile-owner"]')?.textContent).toBe('restore_owner')
    expect(document.body.textContent).toContain('Restore Encrypted Backup (.kinorabackup)')
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('restore_owner')
    expect(JSON.parse(localStorage.getItem(ownerKey) ?? '{}')).toMatchObject({ status: 'paused', step: 'welcome', path: 'advanced', interests: ['tv'] })
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe(JSON.stringify(defaultCheckpoint))

    const restoredArtwork: CustomArtworkRecord = {
      id: 'art-restore', contentId: 'movie:restore-owner', title: 'Restored poster',
      artworkType: 'movie-poster', aspectRatio: '2:3', mimeType: 'image/png',
      dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVkYAAAAASUVORK5CYII=',
      fileName: 'poster.png', fileSize: 68, width: 1, height: 1, assignedAt: 1, updatedAt: 1,
    }
    const payload: KinoraBackupPayload = {
      app: 'Kinora', version: 3, exportedAt: '2026-12-31T00:00:00Z',
      prefs: { theme: 'dark' },
      library: { favourites: [], watchlist: ['movie:direct-setup-restore'], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] },
      xtreamFallback: {
        version: 1,
        accounts: { 'pl-restore-owner': { sourceId: 'pl-restore-owner', primaryServer: 'https://restore-owner.example.test', activeServerUrl: 'https://restore-owner.example.test', mirrors: [], autoFailoverEnabled: true, failoverTimeoutMs: 6000 } },
      },
      personalMedia: JSON.stringify({ app: 'Kinora', version: 1, mode: 'saved-items-without-sources', items: { [DISCOVERED_RESOURCES[0]!.id]: { resourceId: DISCOVERED_RESOURCES[0]!.id, isFavourite: true, addedAt: 10 } }, customResources: {} }),
      bouquets: { version: 1, hiddenCategories: [], categoryOrder: [], bouquets: [{ id: 'bq_restore_owner', name: 'Restore Owner', channelIds: ['channel:restore-owner'], createdAt: 1, updatedAt: 2 }] },
      smartCollections: { version: 1, collections: [{ id: 'sc_restore_owner', name: 'Restore Owner Picks', rules: [{ field: 'mediaType', value: 'movie' }], matchMode: 'all', createdAt: 1, updatedAt: 2 }] },
      customArtwork: { 'movie:restore-owner': restoredArtwork },
      mediaServers: [{ id: 'jf_restore_owner', serverType: 'jellyfin', name: 'Restore Owner Server', url: 'https://media.example.test' }],
      podcastSubscriptions: [{ id: 'pod_restore_owner', title: 'Restore Owner Podcast', feedUrl: 'https://podcast.example.test/feed.xml', subscribedAt: savedAt, lastRefreshedAt: savedAt, episodesCount: 1 }],
      podcastProgress: { episode_restore_owner: { positionMs: 1200, isFinished: false, updatedAt: savedAt } },
      localMusicPlaylists: [{ id: 'lp_restore-owner', name: 'Restore Owner Mix', trackIds: ['la_restoreowner'] }],
      opdsCatalogs: [{ id: 'opds_restore_owner', name: 'Restore Owner Books', url: 'https://books.example.test/opds', isDefault: false }],
      readingProgress: { 'epub:restore-owner': { bookKey: 'epub:restore-owner', title: 'Restore Owner Book', chapterIndex: 2, totalChapters: 5, percent: 40, bookmarks: [], updatedAt: '2026-12-31T00:00:00.000Z' } },
      stalkerPortals: [{ id: 'stalker_restore_owner', portalUrl: 'https://portal.example.test/c', mac: '00:1A:79:00:11:22' }],
    }
    const encrypted = await encryptBackupPayload(payload, 'direct-setup-fixture-passphrase')
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"][accept^=".kinorabackup"]')!
    const file = new File([encrypted], 'direct-setup.kinorabackup', { type: 'application/octet-stream' })
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] })
    await act(async () => fileInput.dispatchEvent(new Event('change', { bubbles: true })))
    const password = document.querySelector<HTMLInputElement>('#restore-pass')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(password, 'direct-setup-fixture-passphrase')
      password.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const inspect = [...document.querySelectorAll<HTMLButtonElement>('dialog button')]
      .find(button => button.textContent?.includes('Inspect Backup & Continue'))!
    await act(async () => inspect.click())
    // Web Crypto completes on another turn. Flush React updates as we wait
    // for the real preflight screen rather than guessing the decrypt duration.
    const review = 'Step 2 of 2: Pre-Flight Review & Migration'
    const started = performance.now()
    while (!document.body.textContent?.includes(review) && !document.querySelector('.enc-backup-error') && performance.now() - started < 5_000) {
      await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, 0)) })
    }
    expect(document.body.textContent).toContain(review)

    for (const section of [
      'Sources, Playlists, EPG Guides, Mappings, and Local Folders',
      'Preferences and Themes',
      'Personal Library (Favourites, Watchlist, Watch Progress)',
      'Custom Bouquets and Channel Packages',
      'Smart Collections and Dynamic Groupings',
      'Custom Artwork Assignments',
      'Personal Media Library, Saved Resources, and Ratings',
      'Personal Media Servers (Jellyfin, Emby, Plex)',
      'Podcast Subscriptions and Playback Progress',
      'Local Music Playlists (track references only)',
      'OPDS Book Catalogs and Reading Progress',
      'Stalker / MAG Portal Configurations',
    ]) {
      const checkbox = [...document.querySelectorAll<HTMLInputElement>('dialog input[type="checkbox"]')]
        .find(input => input.closest('label')?.textContent?.includes(section))!
      expect(checkbox.disabled).toBe(false)
      await act(async () => checkbox.click())
      expect(checkbox.checked).toBe(true)
    }
    const applyRestore = [...document.querySelectorAll<HTMLButtonElement>('dialog button')]
      .find(button => button.textContent?.includes('Apply Restoration & Migrate'))!
    expect(applyRestore.disabled).toBe(false)
    await act(async () => applyRestore.click())
    await vi.waitFor(() => expect(document.body.textContent).toContain('Encrypted backup restored and migrated successfully.'))
    expect(JSON.parse(localStorage.getItem('kinora.library.v2.restore_owner') ?? '{}').watchlist).toEqual(['movie:direct-setup-restore'])
    expect(JSON.parse(localStorage.getItem('kinora.library.v2') ?? '{}').watchlist).toEqual(['movie:default-before'])
    expect(localStorage.getItem('kinora.library.v2')).toBe(defaultLibrary)
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2.restore_owner') ?? '{}').theme).toBe('dark')
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(defaultPrefsBefore)
    expect(JSON.parse(localStorage.getItem('kinora.personalMediaLibrary.v1.restore_owner') ?? '{}').items?.[DISCOVERED_RESOURCES[0]!.id]).toMatchObject({ resourceId: DISCOVERED_RESOURCES[0]!.id, isFavourite: true, addedAt: 10 })
    expect(JSON.parse(localStorage.getItem('kinora.bouquets.v1.restore_owner') ?? '{}').bouquets).toEqual((payload.bouquets as { bouquets: unknown[] }).bouquets)
    expect(JSON.parse(localStorage.getItem('kinora.smart_collections.v1.restore_owner') ?? '{}').collections).toEqual((payload.smartCollections as { collections: unknown[] }).collections)
    expect(JSON.parse(localStorage.getItem('kinora.local_music_playlists.v1.restore_owner') ?? '[]')).toEqual(payload.localMusicPlaylists)
    expect(JSON.parse(localStorage.getItem('kinora.podcast.subscriptions.v1.restore_owner') ?? '[]')).toEqual(payload.podcastSubscriptions)
    expect(JSON.parse(localStorage.getItem('kinora.podcast.progress.v1.restore_owner') ?? '{}')).toEqual(payload.podcastProgress)
    expect(JSON.parse(localStorage.getItem('kinora.reading_progress.v1.restore_owner') ?? '{}')).toEqual(payload.readingProgress)
    expect(JSON.parse(localStorage.getItem('kinora.custom_artwork.v1') ?? '{}')).toEqual(payload.customArtwork)
    expect(JSON.parse(localStorage.getItem('kinora.media_servers.v1') ?? '[]')).toMatchObject([{ name: 'Restore Owner Server', authToken: '', requiresReauthentication: true }])
    expect(JSON.parse(localStorage.getItem('kinora.opds.catalogs.v1') ?? '[]')).toEqual(payload.opdsCatalogs)
    expect(JSON.parse(localStorage.getItem('kinora.stalker.portals.v1') ?? '[]')).toEqual(payload.stalkerPortals)
    expect(loadXtreamFallbackStore().accounts['pl-restore-owner']).toEqual((payload.xtreamFallback as { accounts: Record<string, unknown> }).accounts['pl-restore-owner'])
    expect(localStorage.getItem('kinora.xtream_fallback.v1')).not.toBe(priorXtreamFallback)
    // The restoration must be usable by the production readers, not only serializable.
    expect(loadBouquetConfig('restore_owner')).toEqual(payload.bouquets)
    expect(loadSmartCollections('restore_owner')).toEqual((payload.smartCollections as { collections: unknown[] }).collections)
    expect(readLocalMusicPlaylists(localStorage, 'restore_owner')).toEqual(payload.localMusicPlaylists)
    expect(getPodcastSubscriptions('restore_owner')).toEqual(payload.podcastSubscriptions)
    expect(getEpisodePlaybackProgress('episode_restore_owner', 'restore_owner')).toEqual({ positionMs: 1200, isFinished: false, updatedAt: savedAt })
    expect(readBookProgress('restore_owner')).toMatchObject({ status: 'ready', entries: payload.readingProgress })
    expect(loadCustomArtworks()['movie:restore-owner']).toEqual(restoredArtwork)
    expect(getOpdsCatalogs()).toEqual(payload.opdsCatalogs)
    expect(loadSavedStalkerPortals()).toEqual(payload.stalkerPortals)
    expect(mediaServerManager.loadServers()).toMatchObject([{ name: 'Restore Owner Server', authToken: '', requiresReauthentication: true }])
    for (const [key, value] of peerOwnedBefore) expect(localStorage.getItem(key)).toBe(value)
    expect(document.querySelector('[data-testid="settings-profile-owner"]')?.textContent).toBe('restore_owner')
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe('restore_owner')
    // Direct restore finishes the paused Setup flow. An indirect Settings
    // restore (tested below) instead leaves the paused checkpoint available.
    const completed = JSON.parse(localStorage.getItem(ownerKey) ?? '{}')
    expect(completed).toMatchObject({
      status: 'completed', path: 'advanced', step: 'welcome', interests: ['tv'],
      completedSteps: ['channels'], pendingOperations: [], unresolvedRequirements: ['guide'],
      startedAt: 10, persistence: 'durable',
    })
    expect(completed.completedAt).toBeGreaterThan(checkpoint.updatedAt)
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/data')
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe(JSON.stringify(defaultCheckpoint))
  }, 20_000)

  it('returns to the exact paused Studio checkpoint after an encrypted restore refusal', async () => {
    const checkpoint = {
      version: 2, status: 'paused', step: 'appearance', path: 'advanced', interests: ['tv'],
      completedSteps: ['channels'], unresolvedRequirements: ['guide'], pendingOperations: [],
      startedAt: 10, updatedAt: 20, completedAt: null, legacyConfigured: false,
    }
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify(checkpoint))
    await renderSettingsLocalMediaFlow('/setup')

    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/setup')
    expect(document.querySelector('h1')?.textContent).toBe('Make Kinora yours')
    const profileBefore = document.querySelector('[data-testid="settings-profile-owner"]')?.textContent
    const profileStorageBefore = localStorage.getItem('kinora.active_profile.v1')
    const libraryStorageKey = profileBefore === 'default' ? 'kinora.library.v2' : `kinora.library.v2.${profileBefore}`

    const settingsLink = document.querySelector<HTMLAnchorElement>('a[href="/settings/appearance"]')!
    await act(async () => settingsLink.click())
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/appearance')
    const pausedCheckpoint = localStorage.getItem('kinora.onboarding.v2')
    expect(JSON.parse(pausedCheckpoint ?? '{}')).toMatchObject({ status: 'paused', step: 'appearance', path: 'advanced', interests: ['tv'] })
    const advanced = [...document.querySelectorAll<HTMLButtonElement>('.settings-nav-btn')]
      .find((button) => button.textContent?.includes('Advanced'))!
    await act(async () => advanced.click())
    await settle()
    const restore = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Restore Encrypted'))!
    await act(async () => restore.click())

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"][accept^=".kinorabackup"]')!
    const malformed = new File(['not an encrypted backup'], 'fixture.kinorabackup', { type: 'application/octet-stream' })
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [malformed] })
    await act(async () => fileInput.dispatchEvent(new Event('change', { bubbles: true })))
    const password = document.querySelector<HTMLInputElement>('#restore-pass')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(password, 'fixture-passphrase')
      password.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const inspect = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Inspect Backup & Continue'))!
    await act(async () => inspect.click())
    await settle()
    expect(document.querySelector('.enc-backup-error')?.textContent).toMatch(/invalid|unable|decrypt/i)
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe(pausedCheckpoint)

    const cancelRestore = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Cancel')!
    await act(async () => cancelRestore.click())
    await settle()

    const restoreAgain = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Restore Encrypted'))!
    await act(async () => restoreAgain.click())
    const restorePayload: KinoraBackupPayload = {
      app: 'Kinora', version: 3, exportedAt: '2026-12-28T00:00:00Z', prefs: {},
      library: {
        favourites: [], watchlist: ['movie:encrypted-fixture'], progress: {}, watched: [],
        history: [], collections: [], reminders: [], recentSearches: [],
      },
    }
    const validBackup = await encryptBackupPayload(restorePayload, 'fixture-passphrase')
    const validFileInput = document.querySelector<HTMLInputElement>('input[type="file"][accept^=".kinorabackup"]')!
    const validFile = new File([validBackup], 'valid-fixture.kinorabackup', { type: 'application/octet-stream' })
    Object.defineProperty(validFileInput, 'files', { configurable: true, value: [validFile] })
    await act(async () => validFileInput.dispatchEvent(new Event('change', { bubbles: true })))
    const validPassword = document.querySelector<HTMLInputElement>('#restore-pass')!
    const setRestorePassword = async (value: string) => await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(validPassword, value)
      validPassword.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const inspectValid = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Inspect Backup & Continue'))!
    await setRestorePassword('wrong-fixture-passphrase')
    await act(async () => inspectValid.click())
    await vi.waitFor(() => expect(document.querySelector('.enc-backup-error')?.textContent).toMatch(/passphrase|decrypt|unlock/i))
    expect(JSON.parse(localStorage.getItem(libraryStorageKey) ?? '{}').watchlist ?? []).not.toContain('movie:encrypted-fixture')
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe(pausedCheckpoint)
    await setRestorePassword('fixture-passphrase')
    await act(async () => inspectValid.click())
    await vi.waitFor(() => expect(document.body.textContent).toContain('Step 2 of 2: Pre-Flight Review & Migration'))
    const restoreLibrary = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
      .find((input) => input.closest('label')?.textContent?.includes('Personal Library (Favourites, Watchlist, Watch Progress)'))!
    await act(async () => restoreLibrary.click())
    const applyRestore = [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Apply Restoration & Migrate'))!
    await act(async () => applyRestore.click())
    await vi.waitFor(() => expect(document.body.textContent).toContain('Encrypted backup restored and migrated successfully.'))
    expect(JSON.parse(localStorage.getItem(libraryStorageKey) ?? '{}').watchlist).toContain('movie:encrypted-fixture')
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe(pausedCheckpoint)
    expect(document.querySelector('[data-testid="settings-profile-owner"]')?.textContent).toBe(profileBefore)
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe(profileStorageBefore)

    const resume = [...document.querySelectorAll<HTMLAnchorElement>('a')]
      .find((link) => link.textContent?.trim() === 'Resume setup')!
    expect(resume).toBeDefined()
    await act(async () => resume.click())
    await settle()

    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/setup')
    expect(document.querySelector('h1')?.textContent).toBe('Make Kinora yours')
    expect(document.querySelector('[data-testid="settings-profile-owner"]')?.textContent).toBe(profileBefore)
    expect(localStorage.getItem('kinora.active_profile.v1')).toBe(profileStorageBefore)
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({
      status: 'in_progress', step: 'appearance', path: 'advanced', interests: ['tv'],
      completedSteps: ['channels'], unresolvedRequirements: ['guide'], pendingOperations: [],
    })
  })

  it('supports Appearance Studio live stage scenes, duplicate looks, revert preview, and reset to defaults', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/appearance']}>
          <ToastProvider>
            <StoreProvider>
              <Routes><Route path="/settings/:section" element={<Settings />} /></Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })
    await settle()

    const draftBar = document.querySelector('.appearance-draft-bar')!
    expect(draftBar.hasAttribute('data-material-surface')).toBe(false)
    expect(document.body.textContent).toContain('Live Spatial Studio Stage')
    const materialRanges = [...document.querySelectorAll<HTMLInputElement>('.settings-material-range input[type="range"]')]
    expect(materialRanges.length).toBeGreaterThan(0)
    expect(materialRanges.every((input) => input.dataset.nativeRangeKeys === 'true')).toBe(true)

    const warmBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Warm Room')
    expect(warmBtn).toBeDefined()
    await act(async () => warmBtn!.click())
    expect(warmBtn!.getAttribute('aria-pressed')).toBe('true')

    // Preview Classic look -> sticky bar reports unsaved live preview -> Discard preview reverts cleanly
    const classicBtn = [...document.querySelectorAll<HTMLButtonElement>('.appearance-product-preset')].find((b) => b.textContent?.includes('Classic'))
    expect(classicBtn).toBeDefined()
    await act(async () => classicBtn!.click())
    expect(document.body.textContent).toContain('Preview has unapplied changes')
    expect(draftBar.getAttribute('data-material-surface')).toBe('header')
    expect(document.documentElement.dataset.materialStyle).toBe('solid')

    const discardBtn = [...document.querySelectorAll<HTMLButtonElement>('.appearance-draft-bar button')].find((b) => b.textContent?.trim() === 'Discard preview')
    expect(discardBtn).toBeDefined()
    await act(async () => discardBtn!.click())
    expect(document.body.textContent).toContain('Current profile appearance')
    expect(draftBar.hasAttribute('data-material-surface')).toBe(false)
    expect(document.documentElement.dataset.materialStyle).toBe('optical')

    // Save a look, then Duplicate it
    const nameInput = document.querySelector<HTMLInputElement>('input[aria-label="Name this look"]')!
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      nativeSetter.call(nameInput, 'Evening Cinema')
      nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const saveBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Save look')!
    await act(async () => saveBtn.click())
    expect(document.body.textContent).toContain('Evening Cinema')

    const dupBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Duplicate')!
    await act(async () => dupBtn.click())
    expect(document.body.textContent).toContain('Evening Cinema (Copy)')
  }, 20_000)

  it('routes appearance typography and accent ranges to their native keyboard owner and restores role reset focus', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, appearance: { ...defaultPrefs.appearance, accentDistribution: 'custom', roleOverrides: { navigationSelection: .75, contentSelection: .55 } } }))
    await renderSettingsLocalMediaFlow('/settings/appearance')
    const labels = ['Global text scale', 'Heading scale', 'Supporting text scale', 'Text line height', 'Accent intensity']
    for (const label of labels) expect(document.querySelector(`input[aria-label="${label}"]`)?.getAttribute('data-native-range-keys')).toBe('true')
    const preview = document.querySelector<HTMLElement>('.appearance-foundation-preview')!
    expect(preview.getAttribute('role')).toBe('group')
    expect(preview.getAttribute('aria-label')).toBe('Live geometry and typography preview')
    expect(document.getElementById(preview.getAttribute('aria-describedby')!)?.textContent).toContain('performs no action')
    expect(preview.querySelector('button,a[href],input,select,textarea,[role="button"],[tabindex]')).toBeNull()
    const sample = preview.querySelector<HTMLElement>('.appearance-foundation-preview-action')!
    expect([sample.tagName, sample.tabIndex, sample.getAttribute('aria-hidden'), sample.textContent]).toEqual(['SPAN', -1, 'true', 'Preview action'])
    expect(sample.classList.contains('btn-primary')).toBe(true)
    const nav = document.querySelector<HTMLInputElement>('#accent-role-navigationSelection')!
    const content = document.querySelector<HTMLInputElement>('#accent-role-contentSelection')!
    expect(nav.getAttribute('data-native-range-keys')).toBe('true')
    expect(content.getAttribute('data-native-range-keys')).toBe('true')
    const reset = document.querySelector<HTMLButtonElement>('[aria-label="Reset Navigation selection to inherited"]')!
    await act(async () => { reset.focus(); reset.click() })
    expect(document.activeElement).toBe(nav)
    expect(nav.value).toBe('35')
    expect(content.value).toBe('55')
    expect(document.querySelector('[aria-label="Reset Navigation selection to inherited"]')).toBeNull()
  }, 20_000)

  it('returns focus from removed colour inheritance actions and saves only the applied draft', async () => {
    const appearance = { ...defaultPrefs.appearance, accentDistribution: 'custom' as const, accentIntensity: .75,
      secondaryAccentMode: 'custom' as const, secondaryAccent: '#2659a1', environmentTint: '#345678',
      roleOverrides: { navigationSelection: .75, contentSelection: 1 } }
    const primary = JSON.stringify({ ...defaultPrefs, appearance })
    const peer = JSON.stringify({ ...defaultPrefs, appearance: { ...defaultPrefs.appearance, roleOverrides: { navigationSelection: .45 } } })
    localStorage.setItem('kinora.prefs.v2', primary)
    localStorage.setItem('kinora.prefs.v2.colour-peer', peer)
    await renderAppearanceRoute()
    document.querySelector<HTMLDetailsElement>('details.appearance-customize')!.open = true
    const section = document.querySelector<HTMLElement>('#set-colour-environment')!
    const action = (name: string) => [...section.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === name)
    const source = section.querySelector<HTMLSelectElement>('#appearance-secondary-source')!
    const tint = section.querySelector<HTMLInputElement>('#appearance-environment-tint')!
    const tintStatus = () => document.getElementById(tint.getAttribute('aria-describedby')!)?.textContent
    const first = section.querySelector<HTMLInputElement>('.settings-appearance-roles input[type="range"]')!
    const nav = section.querySelector<HTMLInputElement>('#accent-role-navigationSelection')!
    const content = section.querySelector<HTMLInputElement>('#accent-role-contentSelection')!
    const read = () => JSON.parse(localStorage.getItem('kinora.prefs.v2')!)
    const reset = async (label: string, receiver: HTMLElement) => {
      const button = action(label)!
      expect(button).toBeInstanceOf(HTMLButtonElement)
      const reveal = vi.spyOn(receiver, 'focus')
      await act(async () => { button.focus(); button.click() })
      expect(document.activeElement).toBe(receiver)
      expect(reveal).toHaveBeenCalledWith()
      reveal.mockRestore()
      expect(action(label)).toBeUndefined()
    }
    const selectionToken = () => document.documentElement.style.getPropertyValue('--selection-bg')
    const initialSelection = selectionToken()
    // Content selection uses the global accent intensity; 100% role at
    // 75% intensity mixes 21% accent, not the unscaled 28% maximum.
    expect(initialSelection).toContain('21%')
    const change = async () => {
      await reset('Reset all roles', first)
      expect(nav.value).toBe('35')
      expect(content.value).toBe('30')
      // Balanced inherited role is 30%, retaining the unchanged 75% global
      // intensity: round(28 * .30 * .75) = 6%.
      expect(selectionToken()).toContain('6%')
      expect(source.value).toBe('custom')
      expect(tint.value).toBe('#345678')
      expect(tintStatus()).toContain('Custom tint #345678')
      await reset('Reset to Automatic', source)
      expect(source.value).toBe('automatic')
      expect(tint.value).toBe('#345678')
      await reset('Clear tint', tint)
      const secondary = section.querySelector<HTMLInputElement>('#appearance-secondary-colour')!
      expect(tint.value).toBe(secondary.value)
      expect(tint.value).toBe(document.documentElement.style.getPropertyValue('--effective-environment-tint'))
      expect(tintStatus()).toContain(`Inherited from the secondary accent (${secondary.value.toUpperCase()})`)
      expect(read().appearance).toEqual(appearance)
      expect(localStorage.getItem('kinora.prefs.v2.colour-peer')).toBe(peer)
    }
    await change()
    await act(async () => appearanceDraftButton('Discard preview')!.click())
    expect(nav.value).toBe('75')
    expect(content.value).toBe('100')
    expect(selectionToken()).toBe(initialSelection)
    expect(source.value).toBe('custom')
    expect(tint.value).toBe('#345678')
    await change()
    await act(async () => appearanceDraftButton('Apply changes')!.click())
    expect(read().appearance).toEqual({ ...appearance, roleOverrides: {}, secondaryAccentMode: 'automatic', secondaryAccent: null, environmentTint: null })
    expect(read().geometry).toEqual(defaultPrefs.geometry)
    expect(read().material).toEqual(defaultPrefs.material)
    expect(localStorage.getItem('kinora.prefs.v2.colour-peer')).toBe(peer)
  }, 20_000)

  it('shows the inherited Immersive tint and distinguishes an untinted distribution without storing a swatch', async () => {
    const appearance = { ...defaultPrefs.appearance, accentDistribution: 'immersive' as const,
      secondaryAccentMode: 'custom' as const, secondaryAccent: '#2659a1', environmentTint: null }
    const primary = JSON.stringify({ ...defaultPrefs, appearance })
    localStorage.setItem('kinora.prefs.v2', primary)
    await renderAppearanceRoute()
    document.querySelector<HTMLDetailsElement>('details.appearance-customize')!.open = true
    const tint = document.querySelector<HTMLInputElement>('#appearance-environment-tint')!
    const status = document.getElementById(tint.getAttribute('aria-describedby')!)!
    const distribution = document.querySelector<HTMLSelectElement>('#appearance-accent-distribution')!
    const token = () => document.documentElement.style.getPropertyValue('--effective-environment-tint')
    expect(tint.value).toBe('#2659a1')
    expect(token()).toBe(tint.value)
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.textContent).toContain('Inherited from the secondary accent (#2659A1)')
    await act(async () => {
      distribution.value = 'balanced'
      distribution.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(token()).toBe('transparent')
    expect(status.textContent).toContain('No environmental tint')
    expect(tint.disabled).toBe(false)
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(primary)
    await act(async () => appearanceDraftButton('Apply changes')!.click())
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).appearance).toEqual({ ...appearance, accentDistribution: 'balanced' })
  })

  it.each([false, true])('follows System dark to light and back for inherited colour controls (pending Clear tint = %s)', async (pendingClear) => {
    const query = '(prefers-color-scheme: dark)'
    const match = window.matchMedia.bind(window)
    const scheme = match(query)
    let dark = true
    Object.defineProperty(scheme, 'matches', { configurable: true, get: () => dark })
    vi.spyOn(window, 'matchMedia').mockImplementation(value => value === query ? scheme : match(value))
    const appearance = { ...defaultPrefs.appearance, accentDistribution: 'immersive' as const,
      secondaryAccentMode: 'inherited' as const, secondaryAccent: null, environmentTint: pendingClear ? '#345678' : null }
    const prefs = { ...defaultPrefs, theme: 'dark' as const, themeMode: 'system' as const, accent: 'red' as const, appearance }
    const primary = JSON.stringify(prefs)
    localStorage.setItem('kinora.prefs.v2', primary)
    await renderAppearanceRoute()
    document.querySelector<HTMLDetailsElement>('details.appearance-customize')!.open = true
    const section = document.querySelector<HTMLElement>('#set-colour-environment')!
    const secondary = section.querySelector<HTMLInputElement>('#appearance-secondary-colour')!
    const tint = section.querySelector<HTMLInputElement>('#appearance-environment-tint')!
    const inherited = section.querySelector<HTMLOptionElement>('#appearance-secondary-source option[value="inherited"]')!
    if (pendingClear) {
      expect(tint.value).toBe('#345678')
      const clear = [...section.querySelectorAll('button')].find(button => button.textContent === 'Clear tint')!
      await act(async () => clear.click())
    }
    const element = document.documentElement
    const check = (colour: string) => {
      expect(secondary.disabled).toBe(true)
      expect(inherited.disabled).toBe(!dark)
      expect(secondary.value).toBe(colour)
      const source = secondary.parentElement!.querySelector('.settings-appearance-value')!.textContent
      expect(source).toContain(dark ? 'Inherited from Kinora Classic' : 'Automatic companion')
      expect(source).toContain(colour.toUpperCase())
      expect(tint.value).toBe(colour)
      expect(document.getElementById(tint.getAttribute('aria-describedby')!)?.textContent)
        .toContain(`Inherited from the secondary accent (${colour.toUpperCase()})`)
      expect(element.style.getPropertyValue('--accent-secondary')).toBe(colour)
      expect(element.style.getPropertyValue('--effective-environment-tint')).toBe(colour)
      expect(localStorage.getItem('kinora.prefs.v2')).toBe(primary)
    }
    const changeScheme = async (next: boolean) => {
      await act(async () => {
        dark = next
        scheme.dispatchEvent(new Event('change'))
        // Replay App's saved-theme write after the Settings listener, before its preview frame.
        applyThemeTokensToElement(element, prefs.theme, prefs.accent, prefs.customAccent, appearance, prefs.themeMode, dark ? 'dark' : 'light')
        if (pendingClear) expect(element.style.getPropertyValue('--effective-environment-tint')).toBe('#345678')
      })
      await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())) })
    }
    const generated = resolveAppearance({ ...prefs, systemTheme: 'light' }).secondary
    expect(generated).not.toBe('#ff253b')
    check('#ff253b')
    await changeScheme(false)
    check(generated)
    await changeScheme(true)
    check('#ff253b')
  })

  it('keeps active custom colour roles visible when switching distribution and resets their true inherited defaults', async () => {
    const appearance = { ...defaultPrefs.appearance, accentDistribution: 'custom' as const, accentIntensity: 1,
      roleOverrides: { navigationSelection: .75, contentSelection: .55 } }
    const peer = JSON.stringify({ ...defaultPrefs, appearance: { ...defaultPrefs.appearance, roleOverrides: { focus: .4 } } })
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, appearance }))
    localStorage.setItem('kinora.prefs.v2.role-peer', peer)
    await renderAppearanceRoute()
    document.querySelector<HTMLDetailsElement>('details.appearance-customize')!.open = true
    const section = document.querySelector<HTMLElement>('#set-colour-environment')!
    const distribution = section.querySelector<HTMLSelectElement>('#appearance-accent-distribution')!
    const read = () => JSON.parse(localStorage.getItem('kinora.prefs.v2')!)
    const roles = () => section.querySelector('.settings-appearance-roles')
    const slider = (role: string) => section.querySelector<HTMLInputElement>(`#accent-role-${role}`)!
    const reset = (name: string) => section.querySelector<HTMLButtonElement>(`[aria-label="Reset ${name} to inherited"]`)!
    const changeDistribution = async (mode: string) => act(async () => {
      distribution.value = mode
      distribution.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await changeDistribution('minimal')
    expect(roles()?.textContent).toContain('inherit Minimal defaults')
    expect(slider('navigationSelection').value).toBe('75')
    expect(slider('contentSelection').value).toBe('55')
    expect(slider('navigationIcons').value).toBe('30')
    expect(document.documentElement.style.getPropertyValue('--selection-bg')).toContain('15%')
    await act(async () => { reset('Navigation selection').focus(); reset('Navigation selection').click() })
    expect(document.activeElement).toBe(slider('navigationSelection'))
    // The actual Minimal default is 12%, not Balanced 35%, or a rounded 10%.
    expect(slider('navigationSelection').value).toBe('12')
    expect(slider('contentSelection').value).toBe('55')
    expect(reset('Navigation selection')).toBeNull()
    await act(async () => { reset('Content selection').focus(); reset('Content selection').click() })
    expect(roles()).toBeNull()
    expect(document.activeElement).toBe(distribution)
    expect(document.documentElement.style.getPropertyValue('--selection-bg')).toContain('3%')
    expect(read().appearance).toEqual(appearance)
    expect(localStorage.getItem('kinora.prefs.v2.role-peer')).toBe(peer)

    await act(async () => appearanceDraftButton('Discard preview')!.click())
    expect(distribution.value).toBe('custom')
    expect(slider('navigationSelection').value).toBe('75')
    expect(slider('contentSelection').value).toBe('55')
    await changeDistribution('immersive')
    expect(roles()?.textContent).toContain('inherit Immersive defaults')
    await act(async () => { reset('Navigation selection').focus(); reset('Navigation selection').click() })
    expect(slider('navigationSelection').value).toBe('64')
    expect(slider('contentSelection').value).toBe('55')
    await act(async () => appearanceDraftButton('Apply changes')!.click())
    expect(read().appearance).toEqual({ ...appearance, accentDistribution: 'immersive', roleOverrides: { contentSelection: .55 } })
    expect(localStorage.getItem('kinora.prefs.v2.role-peer')).toBe(peer)
  }, 20_000)

  it('exposes an imported legacy preset with role overrides and returns focus when the entire override editor retires', async () => {
    await renderAppearanceRoute()
    document.querySelector<HTMLDetailsElement>('details.appearance-customize')!.open = true
    const primary = localStorage.getItem('kinora.prefs.v2')
    const appearance = { ...defaultPrefs.appearance, accentDistribution: 'minimal' as const, accentIntensity: 1,
      roleOverrides: { navigationSelection: .75, contentSelection: .55 } }
    const fileData = { app: 'Kinora', kind: 'appearance-looks', version: 1, looks: [{
      id: 'look-legacy-role-fixture', name: 'Imported role overrides', createdAt: 1, updatedAt: 2,
      settings: appearanceLookSettings({ ...defaultPrefs, appearance }),
    }] }
    let pending!: FileReader
    vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader) { pending = this })
    const importInput = document.querySelector<HTMLInputElement>('input[accept=".json,application/json"]')!
    Object.defineProperty(importInput, 'files', { value: [new File([JSON.stringify(fileData)], 'legacy-looks.json')] })
    await act(async () => importInput.dispatchEvent(new Event('change', { bubbles: true })))
    await act(async () => {
      Object.defineProperty(pending, 'result', { value: JSON.stringify(fileData) })
      pending.dispatchEvent(new Event('load'))
    })
    const key = 'kinora.appearance.looks.v1'
    const imported = JSON.parse(localStorage.getItem(key)!)
    expect(imported.looks[0].settings.appearance).toEqual(appearance)
    const preview = document.querySelector<HTMLButtonElement>('[aria-label="Preview Imported role overrides"]')!
    await act(async () => preview.click())
    const section = document.querySelector<HTMLElement>('#set-colour-environment')!
    const distribution = section.querySelector<HTMLSelectElement>('#appearance-accent-distribution')!
    expect(distribution.value).toBe('minimal')
    expect(section.querySelector<HTMLInputElement>('#accent-role-navigationSelection')?.value).toBe('75')
    expect(section.querySelector<HTMLInputElement>('#accent-role-contentSelection')?.value).toBe('55')
    const reset = [...section.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === 'Reset all roles')!
    const reveal = vi.spyOn(distribution, 'focus')
    await act(async () => { reset.focus(); reset.click() })
    expect(section.querySelector('.settings-appearance-roles')).toBeNull()
    expect(reveal).toHaveBeenCalledWith()
    reveal.mockRestore()
    expect(document.activeElement).toBe(distribution)
    expect(document.documentElement.style.getPropertyValue('--selection-bg')).toContain('3%')
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(primary)
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(imported)
    await act(async () => appearanceDraftButton('Apply changes')!.click())
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).appearance).toEqual({ ...appearance, roleOverrides: {} })
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(imported)
  }, 20_000)

  it('preserves the chosen geometry parent when editing one role and resets only that role', async () => {
    const primary = JSON.stringify({ ...defaultPrefs, geometry: { version: 1, preset: 'rounded', intensity: 100, overrides: {} } })
    const peer = JSON.stringify({ ...defaultPrefs, geometry: { version: 1, preset: 'soft', intensity: 75, overrides: { structural: 31 } } })
    localStorage.setItem('kinora.prefs.v2', primary)
    localStorage.setItem('kinora.prefs.v2.geometry-peer', peer)
    await renderAppearanceRoute()
    const customization = document.querySelector<HTMLDetailsElement>('details.appearance-customize')!
    customization.open = true
    const roles = document.querySelector<HTMLDetailsElement>('#appearance-individual-corner-roles')!.parentElement as HTMLDetailsElement
    roles.open = true
    const preset = document.querySelector<HTMLSelectElement>('#appearance-geometry-preset')!
    const names = ['Structural surfaces', 'Floating surfaces', 'Controls', 'Artwork', 'Navigation', 'Player']
    const slider = (name: string) => roles.querySelector<HTMLInputElement>(`[aria-label="${name} corner radius"]`)!
    const values = () => names.map(name => Number(slider(name).value))
    const change = async (input: HTMLInputElement, value: number) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, String(value))
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const apply = async () => act(async () => {
      const button = appearanceDraftButton('Apply changes')!
      expect(button.disabled).toBe(false)
      button.click()
    })
    const read = () => JSON.parse(localStorage.getItem('kinora.prefs.v2')!)
    expect(preset.value).toBe('rounded')
    expect(values()).toEqual([28, 24, 14, 16, 18, 25])
    const token = (role: string) => document.documentElement.style.getPropertyValue(`--geometry-radius-${role}`)
    expect(token('control')).toBe('14px')
    await change(slider('Controls'), 18)
    expect(preset.value).toBe('rounded')
    expect(values()).toEqual([28, 24, 18, 16, 18, 25])
    expect(token('control')).toBe('18px')
    expect(read().geometry.overrides).toEqual({})
    await apply()
    expect(read().geometry).toEqual({ version: 1, preset: 'rounded', intensity: 100, overrides: { control: 18 } })
    await change(document.querySelector<HTMLInputElement>('[aria-label="Geometry intensity"]')!, 50)
    expect(values()).toEqual([24, 20, 18, 13, 15, 22])
    await change(slider('Navigation'), 22)
    const reset = roles.querySelector<HTMLButtonElement>('[aria-label="Reset Controls corner radius to inherited"]')!
    expect(reset).not.toBeNull()
    const revealGeometry = vi.spyOn(slider('Controls'), 'focus')
    await act(async () => { reset.focus(); reset.click() })
    expect(document.activeElement).toBe(slider('Controls'))
    expect(revealGeometry).toHaveBeenCalledWith()
    revealGeometry.mockRestore()
    expect(roles.querySelector('[aria-label="Reset Controls corner radius to inherited"]')).toBeNull()
    expect(values()).toEqual([24, 20, 11, 13, 22, 22])
    expect(token('control')).toBe('11px')
    expect(token('navigation')).toBe('22px')
    expect(preset.value).toBe('rounded')
    await apply()
    expect(read().geometry).toEqual({ version: 1, preset: 'rounded', intensity: 50, overrides: { navigation: 22 } })
    expect(localStorage.getItem('kinora.prefs.v2.geometry-peer')).toBe(peer)
    expect(token('navigation')).toBe('22px')
  }, 20_000)

  it('keeps unedited Refined roles inherited on entering Custom and after remount', async () => {
    const geometry = { version: 1, preset: 'refined', intensity: 75, overrides: { control: 8 } }
    const storageSlot = 'kinora.prefs.v2'
    localStorage.setItem(storageSlot, JSON.stringify({ ...defaultPrefs, geometry }))
    await renderAppearanceRoute()
    const preset = document.querySelector<HTMLSelectElement>('#appearance-geometry-preset')!
    const intensity = document.querySelector<HTMLInputElement>('#appearance-geometry-intensity')!
    expect(intensity.disabled).toBe(true)
    expect(document.getElementById(intensity.getAttribute('aria-describedby')!)?.textContent).toContain('Refined')
    await act(async () => {
      preset.value = 'custom'
      preset.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const resetNames = () => Array.from(document.querySelectorAll('.appearance-geometry-role button'), button => button.getAttribute('aria-label'))
    expect(resetNames()).toEqual(['Reset Controls corner radius to inherited'])
    expect(JSON.parse(localStorage.getItem(storageSlot)!).geometry).toEqual(geometry)
    await act(async () => appearanceDraftButton('Apply changes')!.click())
    expect(JSON.parse(localStorage.getItem(storageSlot)!).geometry).toEqual({ ...geometry, preset: 'custom' })
    await act(async () => root!.render(null))
    await renderAppearanceRoute()
    expect(document.querySelector<HTMLSelectElement>('#appearance-geometry-preset')!.value).toBe('custom')
    expect(resetNames()).toEqual(['Reset Controls corner radius to inherited'])
  })

  it('reveals a focusable explanation when searching for disabled Custom geometry intensity', async () => {
    const geometry = { version: 1, preset: 'custom', intensity: 75, overrides: { artwork: 8 } }
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, geometry }))
    const fixture = captureSearchFixture()
    await renderAppearanceSearchRoute(fixture)
    const input = fixture.host.querySelector<HTMLInputElement>('input[aria-label="Find a setting"]')!
    const before = localStorage.getItem('kinora.prefs.v2')
    await fixture.run(async () => {
      input.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'geometry intensity')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const result = fixture.host.querySelector<HTMLButtonElement>('.settings-search-result[aria-label="Geometry intensity"]')!
    await fixture.run(async () => result.click())
    await fixture.settle()
    const intensity = fixture.host.querySelector<HTMLInputElement>('#appearance-geometry-intensity')!
    expect(intensity.disabled).toBe(true)
    expect(intensity.closest('details:not([open])')).toBeNull()
    expect(document.activeElement).toBe(intensity.parentElement)
    expect(document.getElementById(document.activeElement!.getAttribute('aria-describedby')!)?.textContent).toContain('Adjust individual roles')
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(before)
  })

  it('keeps displayed rounded corners on entering Custom and resets only the selected role', async () => {
    const geometry = { version: 1, preset: 'rounded', intensity: 50, overrides: {} }
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, geometry }))
    await renderAppearanceRoute()
    document.querySelector<HTMLDetailsElement>('details.appearance-customize')!.open = true
    const roles = document.querySelector('#appearance-individual-corner-roles')!.parentElement as HTMLDetailsElement
    roles.open = true
    const preset = document.querySelector<HTMLSelectElement>('#appearance-geometry-preset')!
    const intensity = document.querySelector<HTMLInputElement>('#appearance-geometry-intensity')!
    const names = ['structural', 'floating', 'control', 'artwork', 'navigation', 'player']
    const slider = (name: string) => roles.querySelector<HTMLInputElement>(`#geometry-role-${name}`)!
    const values = () => names.map(name => slider(name).value)
    const select = async (value: string) => act(async () => {
      preset.value = value
      preset.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const before = values()
    expect(before).toEqual(['24', '20', '11', '13', '15', '22'])
    expect(intensity.disabled).toBe(false)
    await select('custom')
    expect(values()).toEqual(before)
    expect(intensity.disabled).toBe(true)
    expect(document.getElementById(intensity.getAttribute('aria-describedby')!)?.textContent).toContain('Adjust individual roles')
    const reset = roles.querySelector<HTMLButtonElement>('[aria-label="Reset Structural surfaces corner radius to inherited"]')!
    await act(async () => { reset.focus(); reset.click() })
    expect(document.activeElement).toBe(slider('structural'))
    expect(slider('structural').getAttribute('aria-valuetext')).toBe('20 pixels')
    expect(values().slice(1)).toEqual(before.slice(1))
    await act(async () => appearanceDraftButton('Apply changes')!.click())
    const saved = JSON.parse(localStorage.getItem('kinora.prefs.v2')!).geometry
    expect(saved).toEqual({ version: 1, preset: 'custom', intensity: 50,
      overrides: { floating: 20, control: 11, artwork: 13, navigation: 15, player: 22 } })
    await select('rounded')
    expect(intensity.disabled).toBe(false)
    expect(intensity.hasAttribute('aria-describedby')).toBe(false)
    expect(values()).toEqual(before)
  }, 20_000)

  it('announces inherited Custom corner values and returns keyboard reset focus to each role', async () => {
    const geometry = { version: 1, preset: 'custom', intensity: 75, overrides: { structural: 31, artwork: 8 } }
    const peer = JSON.stringify({ ...defaultPrefs, geometry: { ...geometry, preset: 'soft' } })
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, geometry }))
    localStorage.setItem('kinora.prefs.v2.corner-peer', peer)
    await renderAppearanceRoute()
    document.querySelector<HTMLDetailsElement>('details.appearance-customize')!.open = true
    const roles = document.querySelector('#appearance-individual-corner-roles')!.parentElement as HTMLDetailsElement
    roles.open = true
    const preset = document.querySelector<HTMLSelectElement>('#appearance-geometry-preset')!
    const slider = (role: string) => roles.querySelector<HTMLInputElement>(`#geometry-role-${role}`)!
    const reset = (name: string) => roles.querySelector<HTMLButtonElement>(`[aria-label="Reset ${name} corner radius to inherited"]`)
    expect(roles.querySelector('label button, label input, label select')).toBeNull()
    expect(slider('structural').getAttribute('aria-valuetext')).toBe('31 pixels')
    expect(slider('artwork').getAttribute('aria-valuetext')).toBe('8 pixels')
    expect(roles.textContent).toContain('Unmodified roles use the Refined values.')
    // A mounted DOM does not synthesize native button activation from Enter.
    const activate = async (button: HTMLButtonElement) => act(async () => {
      button.focus()
      button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      button.click()
      button.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }))
    })
    await activate(reset('Structural surfaces')!)
    expect(document.activeElement).toBe(slider('structural'))
    expect(slider('structural').getAttribute('aria-valuetext')).toBe('20 pixels')
    expect(slider('artwork').getAttribute('aria-valuetext')).toBe('8 pixels')
    expect(preset.value).toBe('custom')
    const intensity = document.querySelector<HTMLInputElement>('#appearance-geometry-intensity')!
    expect(intensity.disabled).toBe(true)
    expect(document.getElementById(intensity.getAttribute('aria-describedby')!)?.textContent).toContain('Adjust individual roles')
    expect(reset('Structural surfaces')).toBeNull()
    await act(async () => appearanceDraftButton('Apply changes')!.click())
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).geometry).toEqual({
      version: 1, preset: 'custom', intensity: 75, overrides: { artwork: 8 },
    })
    await activate(reset('Artwork')!)
    expect(document.activeElement).toBe(slider('artwork'))
    expect(slider('artwork').getAttribute('aria-valuetext')).toBe('10 pixels')
    expect(reset('Artwork')).toBeNull()
    await act(async () => appearanceDraftButton('Apply changes')!.click())
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).geometry).toEqual({
      version: 1, preset: 'custom', intensity: 75, overrides: {},
    })
    expect(localStorage.getItem('kinora.prefs.v2.corner-peer')).toBe(peer)
  }, 20_000)

  it('keeps a legacy Custom geometry parent and other role overrides on explicit reset', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, geometry: { version: 1, preset: 'custom', intensity: 75, overrides: { structural: 31, artwork: 8 } } }))
    await renderAppearanceRoute()
    document.querySelector<HTMLDetailsElement>('details.appearance-customize')!.open = true
    const roles = document.querySelector('#appearance-individual-corner-roles')!.parentElement as HTMLDetailsElement
    roles.open = true
    const preset = document.querySelector<HTMLSelectElement>('#appearance-geometry-preset')!
    const structural = roles.querySelector<HTMLInputElement>('[aria-label="Structural surfaces corner radius"]')!
    const artwork = roles.querySelector<HTMLInputElement>('[aria-label="Artwork corner radius"]')!
    expect(preset.value).toBe('custom')
    expect(structural.value).toBe('31')
    expect(artwork.value).toBe('8')
    const reset = roles.querySelector<HTMLButtonElement>('[aria-label="Reset Structural surfaces corner radius to inherited"]')!
    expect(reset).not.toBeNull()
    await act(async () => { reset.focus(); reset.click() })
    expect(document.activeElement).toBe(structural)
    expect(preset.value).toBe('custom')
    expect(structural.value).toBe('20')
    expect(artwork.value).toBe('8')
    await act(async () => appearanceDraftButton('Apply changes')!.click())
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).geometry).toEqual({ version: 1, preset: 'custom', intensity: 75, overrides: { artwork: 8 } })
  }, 20_000)

  it.each([false, true])('keeps material readouts current when reduced transparency changes (pending tier = %s)', async pending => {
    const query = '(prefers-reduced-transparency: reduce)'
    const match = window.matchMedia.bind(window)
    const transparency = match(query)
    let reduced = false
    Object.defineProperty(transparency, 'matches', { configurable: true, get: () => reduced })
    vi.spyOn(window, 'matchMedia').mockImplementation(value => value === query ? transparency : match(value))
    vi.spyOn(CSS, 'supports').mockReturnValue(true)
    const primary = JSON.stringify({ ...defaultPrefs, reduceTransparency: false, material: {
      preset: 'spatial', values: { ...materialPresetValues('spatial'), tier: 'full' }, surfaces: { sidebar: { blur: 9 } },
    } })
    localStorage.setItem('kinora.prefs.v2', primary)
    await renderAppearanceRoute()
    const tier = document.querySelector<HTMLSelectElement>('#material-performance-tier')!
    if (pending) await act(async () => {
      tier.value = 'balanced'
      tier.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const material = document.querySelector('#set-material-glass')!
    const requested = pending ? 'balanced' : 'full'
    expect(material.textContent).toContain('Active tier: ' + requested)
    expect(material.textContent).toContain('sampling: active')
    for (const next of [true, false]) {
      await act(async () => {
        reduced = next
        transparency.dispatchEvent(new Event('change'))
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      })
      expect(material.textContent).toContain('Active tier: ' + (next ? 'solid' : requested))
      expect(material.textContent).toContain('sampling: ' + (next ? 'off' : 'active'))
      expect(material.textContent).toContain('Requested blur 9.0px; effective blur ' + (next ? '0.0px' : '9.0px'))
      expect(material.textContent?.includes('Reduced transparency requires opaque material')).toBe(next)
      expect(tier.value).toBe(requested)
      if (pending) expect(document.documentElement.dataset.materialTier).toBe(next ? 'solid' : requested)
      expect(localStorage.getItem('kinora.prefs.v2')).toBe(primary)
    }
  })

  it('retains explicit surface overrides across preset selection and restores only the requested material parent', async () => {
    const material = { ...defaultPrefs.material, surfaces: {
      sidebar: { opacity: .72, tint: .45, tier: 'solid' as const }, header: { opacity: .62 },
    } }
    const primary = JSON.stringify({ ...defaultPrefs, material })
    const peer = JSON.stringify({ ...defaultPrefs, material: { ...defaultPrefs.material, surfaces: { sidebar: { blur: 7 } } } })
    localStorage.setItem('kinora.prefs.v2', primary)
    localStorage.setItem('kinora.prefs.v2.material-peer', peer)
    await renderAppearanceRoute()
    const spatialPreview = document.querySelector<HTMLElement>('.appearance-product-preset.is-spatial .appearance-preview')!
    const classicPreview = document.querySelector<HTMLElement>('.appearance-product-preset.is-classic .appearance-preview')!
    expect(spatialPreview).not.toBeNull()
    expect(classicPreview).not.toBeNull()
    const environment = readMaterialEnvironment(defaultPrefs.reduceTransparency)
    const spatialTheme = resolveAppearance({ theme: 'slate', accent: defaultPrefs.accent,
      customAccent: defaultPrefs.customAccent, appearance: defaultPrefs.appearance }).tokens
    const classicTheme = resolveAppearance({ theme: 'dark', accent: 'red', customAccent: '#e50d24',
      appearance: { secondaryAccentMode: 'inherited' } }).tokens
    const classicTokens = { ...classicTheme, ...resolveMaterial({ ...classicMaterial,
      values: { ...classicMaterial.values, tier: material.values.tier } }, environment).tokens }
    const expectPreview = (node: HTMLElement, tokens: Record<string, string>, unrelated = 0) => {
      // The real DOM must retain the full declaration count and representative
      // global, requested/effective and late-surface values. Avoid thousands of
      // repeated per-property reads in this interaction test.
      expect(node.style.length).toBe(Object.keys(tokens).length + unrelated)
      for (const name of ['--accent', '--bg', '--material-blur-global', '--material-sidebar-opacity',
        '--material-sidebar-opacity-effective', '--material-task-filter-effective', '--material-controlCentre-ambient-effective']) {
        expect(node.style.getPropertyValue(name)).toBe(tokens[name])
      }
    }
    const initialSpatial = { ...spatialTheme, ...resolveMaterial(material, environment).tokens }
    expectPreview(spatialPreview, initialSpatial)
    expectPreview(classicPreview, classicTokens)
    const unchangedClassicStyle = classicPreview.getAttribute('style')
    spatialPreview.style.setProperty('--test-unrelated-preview-token', 'retained', 'important')
    const disclosure = document.querySelector<HTMLDetailsElement>('#set-material-glass')!
    disclosure.open = true
    const advanced = disclosure.querySelectorAll<HTMLDetailsElement>('.settings-material-advanced')
    advanced.forEach(details => { details.open = true })
    const surface = disclosure.querySelector<HTMLSelectElement>('#material-surface')!
    const preset = disclosure.querySelector<HTMLSelectElement>('#material-preset')!
    const tint = disclosure.querySelector<HTMLInputElement>('#material-surface-tint input')!
    const opacity = disclosure.querySelector<HTMLInputElement>('#material-surface-opacity input')!
    const action = (name: string) => [...disclosure.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === name)
    const apply = () => act(async () => appearanceDraftButton('Apply changes')!.click())
    const stored = () => JSON.parse(localStorage.getItem('kinora.prefs.v2')!).material
    const changeSelect = (select: HTMLSelectElement, value: string) => act(async () => {
      select.value = value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(surface.value).toBe('sidebar')
    expect(tint.max).toBe('50')
    expect(tint.value).toBe('45')
    expect(tint.getAttribute('aria-valuetext')).toBe('45 percent')
    expect(opacity.value).toBe('72')
    expect(disclosure.textContent).toContain('Requested surface performance tier: solid; effective: solid.')
    await changeSelect(preset, 'frosted')
    const frostedSpatial = { ...spatialTheme, ...resolveMaterial({ ...material, preset: 'frosted',
      values: { ...materialPresetValues('frosted'), tier: material.values.tier } }, environment).tokens }
    expect(frostedSpatial['--material-blur-global']).not.toBe(initialSpatial['--material-blur-global'])
    expect(document.querySelector('.appearance-product-preset.is-spatial .appearance-preview')).toBe(spatialPreview)
    expect(document.querySelector('.appearance-product-preset.is-classic .appearance-preview')).toBe(classicPreview)
    expectPreview(spatialPreview, frostedSpatial, 1)
    expect(spatialPreview.style.getPropertyValue('--test-unrelated-preview-token')).toBe('retained')
    expect(spatialPreview.style.getPropertyPriority('--test-unrelated-preview-token')).toBe('important')
    expectPreview(classicPreview, classicTokens)
    expect(classicPreview.getAttribute('style')).toBe(unchangedClassicStyle)
    expect(tint.value).toBe('45')
    expect(opacity.value).toBe('72')
    expect(stored()).toEqual(material)
    const tierReset = action('Reset surface performance tier to inherited')!
    const revealMaterial = vi.spyOn(surface, 'focus')
    await act(async () => { tierReset.focus(); tierReset.click() })
    expect(document.activeElement).toBe(surface)
    expect(revealMaterial).toHaveBeenCalledWith()
    revealMaterial.mockRestore()
    expect(action('Reset surface performance tier to inherited')).toBeUndefined()
    expect(opacity.value).toBe('72')
    expect(tint.value).toBe('45')
    await apply()
    expect(stored().preset).toBe('frosted')
    expect(stored().surfaces).toEqual({ sidebar: { opacity: .72, tint: .45 }, header: { opacity: .62 } })
    const reset = action('Inherit role defaults')!
    await act(async () => { reset.focus(); reset.click() })
    expect(document.activeElement).toBe(surface)
    expect(reset.disabled).toBe(true)
    expect(opacity.value).not.toBe('72')
    await apply()
    expect(stored().surfaces).toEqual({ header: { opacity: .62 } })
    expect(appearanceDraftButton('Apply changes')?.disabled ?? true).toBe(true)
    await act(async () => reset.click())
    expect(appearanceDraftButton('Apply changes')?.disabled ?? true).toBe(true)
    expect(stored().surfaces).toEqual({ header: { opacity: .62 } })
    await changeSelect(surface, 'header')
    expect(opacity.value).toBe('62')
    expect(localStorage.getItem('kinora.prefs.v2.material-peer')).toBe(peer)
  }, 20_000)

  it('keeps the requested performance tier separate from coordinated appearance presets', async () => {
    await renderAppearanceRoute()
    // Material comparison is a visual sample, not a second playback surface.
    const previews = document.querySelector<HTMLElement>('.settings-material-previews')!
    expect(previews.getAttribute('role')).toBe('group')
    expect(document.getElementById(previews.getAttribute('aria-describedby')!)?.textContent).toContain('do not open media')
    const swatches = [...previews.querySelectorAll<HTMLElement>('.material-preview-controls')]
    expect(swatches).toHaveLength(3)
    for (const swatch of swatches) {
      expect(swatch.getAttribute('aria-hidden')).toBe('true')
      expect(swatch.querySelector('button,a[href],input,select,textarea,[role="button"],[tabindex]')).toBeNull()
      const examples = [...swatch.querySelectorAll<HTMLElement>('.ds-btn')]
      expect(examples.map(example => [example.tagName, example.tabIndex, example.textContent])).toEqual([['SPAN', -1, 'Play'], ['SPAN', -1, 'Details']])
      expect(examples[0]?.classList.contains('ds-btn-primary')).toBe(true)
      expect(examples[1]?.classList.contains('ds-btn-secondary')).toBe(true)
    }
    const tier = document.querySelector<HTMLSelectElement>('#material-performance-tier')!
    expect(tier.closest('label')?.textContent?.startsWith('Performance tier')).toBe(true)
    const classic = document.querySelector<HTMLButtonElement>('.appearance-product-preset.is-classic')!
    const spatial = document.querySelector<HTMLButtonElement>('.appearance-product-preset.is-spatial')!
    const apply = () => appearanceDraftButton('Apply changes')!.click()
    await act(async () => {
      tier.value = 'lightweight'
      tier.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => apply())
    const saved = localStorage.getItem('kinora.prefs.v2')
    expect(JSON.parse(saved!).material.values.tier).toBe('lightweight')
    expect(document.documentElement.style.getPropertyValue('--material-tier')).toBe('lightweight')
    await act(async () => classic.click())
    expect(tier.value).toBe('lightweight')
    expect(document.documentElement.dataset.materialTier).toBe('solid')
    expect(document.documentElement.style.getPropertyValue('--material-tier-effective-global')).toBe('solid')
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(saved)
    expect(classic.getAttribute('aria-pressed')).toBe('true')
    await act(async () => apply())
    await act(async () => spatial.click())
    expect(tier.value).toBe('lightweight')
    expect(document.documentElement.dataset.materialTier).toBe('lightweight')
    expect(document.documentElement.style.getPropertyValue('--material-tier-effective-global')).toBe('lightweight')
    expect(spatial.getAttribute('aria-pressed')).toBe('true')
  }, 20_000)

  it('creates two looks through Settings and cancels the first edit without changing either', async () => {
    await renderAppearanceRoute()
    const all = () => JSON.parse(localStorage.getItem('kinora.appearance.looks.v1')!).looks
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Name this look"]')!
    const byText = (name: string) => name === 'Save look'
      ? Array.from(input.closest('#set-save-this-preview')!.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.trim() === name)
      : appearanceDraftButton(name)
    const edit = () => document.querySelector<HTMLButtonElement>('button[aria-label="Edit Night Cinema"]')!
    const saved = localStorage.getItem('kinora.prefs.v2')
    const selectClassic = () => document.querySelector<HTMLButtonElement>('.appearance-product-preset.is-classic')!.click()
    for (const name of ['Night Cinema', 'Reading Room']) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, name)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => byText('Save look')!.click())
    }
    const original = all()
    const opticalBlur = document.documentElement.style.getPropertyValue('--material-blur-global')
    expect(opticalBlur).not.toBe('')
    await act(async () => edit().click())
    expect(document.activeElement?.textContent?.trim()).toBe('Editing saved look: Night Cinema')
    expect(byText('Apply changes')).toBeUndefined()
    expect(Array.from(document.querySelectorAll('button')).some(button=>button.textContent?.trim()==='Apply changes')).toBe(false)
    expect(document.querySelector('#set-display-options')).toBeNull()
    await act(async () => selectClassic())
    expect(document.documentElement.dataset.materialStyle).toBe('solid')
    expect(document.documentElement.style.getPropertyValue('--material-blur-global')).toBe('0px')
    expect(all()).toEqual(original)
    await act(async () => byText('Cancel editing')!.click())
    expect(document.activeElement).toBe(edit())
    expect(document.documentElement.dataset.materialStyle).toBe('optical')
    expect(document.documentElement.style.getPropertyValue('--material-blur-global')).toBe(opticalBlur)
    expect(all()).toEqual(original)

    expect(original.map((look:{name:string})=>look.name)).toEqual(['Night Cinema','Reading Room'])
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(saved)
  }, 20_000)

  it('edits a saved look in place without applying and restores the previous preview on cancel', async () => {
    // Start from already persisted, independently identifiable looks, exactly
    // as a user reopening Settings. Real creation and cancellation are covered
    // above; this case retains the complete cancel -> re-enter -> update flow.
    const fixture = ['Night Cinema','Reading Room'].map((name,index)=>({
      id:`look-existing-${index}`,name,createdAt:100+index,updatedAt:100+index,
      settings:appearanceLookSettings(sanitizePrefs(defaultPrefs)),
    }))
    expect(saveAppearanceLooks(localStorage,'default',fixture)).toBe(true)
    await renderAppearanceRoute()
    const all = () => JSON.parse(localStorage.getItem('kinora.appearance.looks.v1')!).looks
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Name this look"]')!
    const byText = (name: string) => name === 'Save look'
      ? Array.from(input.closest('#set-save-this-preview')!.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.trim() === name)
      : appearanceDraftButton(name)
    const edit = () => document.querySelector<HTMLButtonElement>('button[aria-label="Edit Night Cinema"]')!
    const saved = localStorage.getItem('kinora.prefs.v2')
    const selectClassic = () => document.querySelector<HTMLButtonElement>('.appearance-product-preset.is-classic')!.click()
    const original = all()
    const opticalBlur = document.documentElement.style.getPropertyValue('--material-blur-global')
    expect(opticalBlur).not.toBe('')
    act(() => edit().click())
    expect(document.activeElement?.textContent?.trim()).toBe('Editing saved look: Night Cinema')
    expect(byText('Apply changes')).toBeUndefined()
    expect(Array.from(document.querySelectorAll('button')).some(button=>button.textContent?.trim()==='Apply changes')).toBe(false)
    expect(document.querySelector('#set-display-options')).toBeNull()
    act(() => selectClassic())
    expect(document.documentElement.dataset.materialStyle).toBe('solid')
    expect(document.documentElement.style.getPropertyValue('--material-blur-global')).toBe('0px')
    expect(all()).toEqual(original)
    act(() => byText('Cancel editing')!.click())
    expect(document.activeElement).toBe(edit())
    expect(document.documentElement.dataset.materialStyle).toBe('optical')
    expect(document.documentElement.style.getPropertyValue('--material-blur-global')).toBe(opticalBlur)
    expect(all()).toEqual(original)

    act(() => edit().click())
    act(() => selectClassic())
    act(() => byText('Update saved look')!.click())
    const updated = all()
    expect(updated).toHaveLength(2)
    expect(updated[0]).toMatchObject({ id: original[0].id, createdAt: original[0].createdAt, name: 'Night Cinema' })
    expect(updated[0].settings.material.preset).toBe('matte')
    expect(updated[1]).toEqual(original[1])
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(saved)
    expect(document.documentElement.dataset.materialStyle).toBe('optical')
    expect(document.documentElement.style.getPropertyValue('--material-blur-global')).toBe(opticalBlur)
    expect(document.activeElement).toBe(edit())

    expect(original.map((look:{id:string})=>look.id)).toEqual(fixture.map(look=>look.id))
  }, 20_000)

  it('keeps keyboard focus attached to the exact saved look without applying or deleting another look', async () => {
    await renderSettingsLocalMediaFlow('/settings/appearance')
    const nameInput = document.querySelector<HTMLInputElement>('input[aria-label="Name this look"]')!
    const put = async (input: HTMLInputElement, value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    const activate = async (label: string) => {
      const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
      expect(button).not.toBeNull()
      button.focus()
      await act(async () => button.click())
    }
    const save = Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Save look')!
    const prefs = localStorage.getItem('kinora.prefs.v2')
    for (const name of ['Night Cinema', 'Reading Room']) {
      await put(nameInput, name)
      await act(async () => save.click())
    }
    expect(document.querySelector('button[aria-label="Preview Night Cinema"]')).not.toBeNull()
    expect(document.querySelector('button[aria-label="Preview Reading Room"]')).not.toBeNull()
    await activate('Rename Night Cinema')
    const field = document.querySelector<HTMLInputElement>('input[aria-label="Rename Night Cinema"]')!
    expect(document.activeElement).toBe(field)
    await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(document.activeElement).toBe(document.querySelector('button[aria-label="Rename Night Cinema"]'))
    await activate('Rename Night Cinema')
    const renamed = document.querySelector<HTMLInputElement>('input[aria-label="Rename Night Cinema"]')!
    await put(renamed, 'Evening Cinema')
    await act(async () => renamed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    expect(document.activeElement).toBe(document.querySelector('button[aria-label="Rename Evening Cinema"]'))
    await activate('Delete Evening Cinema')
    expect(document.activeElement).toBe(document.querySelector('button[aria-label="Preview Reading Room"]'))
    expect(JSON.parse(localStorage.getItem('kinora.appearance.looks.v1')!).looks.map(({ name }: { name: string }) => name)).toEqual(['Reading Room'])
    await activate('Delete Reading Room')
    expect(document.activeElement).toBe(nameInput)
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(prefs)
  }, 20_000)

  it('keeps a newly saved look when an earlier file import finishes', async () => {
    await renderAppearanceRoute()
    const nameInput = document.querySelector<HTMLInputElement>('input[aria-label="Name this look"]')!
    const nameSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    const saveLook = async (name: string) => {
      await act(async () => {
        nameSetter.call(nameInput, name)
        nameInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const save = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Save look')!
      await act(async () => save.click())
    }
    await saveLook('First stable look')
    const key = 'kinora.appearance.looks.v1'
    const fileData = JSON.parse(localStorage.getItem(key)!)
    fileData.looks[0].name = 'Imported evening look'
    let pending!: FileReader
    vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader) {
      pending = this
    })
    const input = document.querySelector<HTMLInputElement>('input[accept=".json,application/json"]')!
    Object.defineProperty(input, 'files', { value: [new File([JSON.stringify(fileData)], 'looks.json')] })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    await saveLook('New look while loading')
    await act(async () => {
      Object.defineProperty(pending, 'result', { value: JSON.stringify(fileData) })
      pending.dispatchEvent(new Event('load'))
    })
    expect(JSON.parse(localStorage.getItem(key)!).looks.map(({ name }: { name: string }) => name)).toEqual([
      'First stable look', 'New look while loading', 'Imported evening look',
    ])
  }, 20_000)

  it('clears the reset-preview toast after applying the appearance', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, theme: 'light' }))
    await renderAppearanceRoute()

    const clickButton = async (label: string) => {
      const buttons = [...document.querySelectorAll<HTMLButtonElement>(
        '[aria-label="Appearance Studio preview status"] .appearance-draft-actions button'
      )].filter(item => item.textContent?.trim() === label)
      expect(buttons).toHaveLength(1)
      expect(buttons[0]!.disabled).toBe(false)
      await act(async () => buttons[0]!.click())
    }

    await clickButton('Reset to defaults')
    expect(document.querySelector('.toasts')?.textContent).toContain('Previewing Kinora default appearance')
    await clickButton('Apply changes')

    const activeToasts = [...document.querySelectorAll('.toasts .toast')].map((toast) => toast.textContent?.trim())
    expect(activeToasts).toEqual(['Appearance applied to this profile'])
  }, 20_000)
})

describe('profile and household storage ownership', () => {
  it('keeps personal preferences separate while source and catalogue configuration remains household-visible', async () => {
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Primary User', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'guest-fixture', name: 'Guest', avatarColor: '#123456', avatarIcon: 'star', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, theme: 'dark' }))
    localStorage.setItem('kinora.prefs.v2.guest-fixture', JSON.stringify({ ...defaultPrefs, theme: 'light' }))
    localStorage.setItem('kinora.library.v2', JSON.stringify({ favourites: [], watchlist: ['movie:default-private'], watched: [], history: [], progress: {}, collections: [], reminders: [], recentSearches: [] }))
    localStorage.setItem('kinora.library.v2.guest-fixture', JSON.stringify({ favourites: [], watchlist: ['movie:guest-private'], watched: [], history: [], progress: {}, collections: [], reminders: [], recentSearches: [] }))

    const globalKeys = {
      xtream: 'kinora.xtream_fallback.v1',
      artwork: 'kinora.custom_artwork.v1',
      mediaServers: 'kinora.media_servers.v1',
      opds: 'kinora.opds.catalogs.v1',
      stalker: 'kinora.stalker.portals.v1',
    }
    const globalValues = {
      xtream: { version: 1, accounts: { 'source-house': { sourceId: 'source-house', primaryServer: 'https://tv.example.test', activeServerUrl: 'https://tv.example.test', mirrors: [], autoFailoverEnabled: true, failoverTimeoutMs: 6000 } } },
      artwork: { 'movie:household-title': { id: 'art-house', contentId: 'movie:household-title', title: 'Household title', artworkType: 'movie-poster', aspectRatio: '2:3', dataUrl: 'data:image/png;base64,AA==', fileName: 'poster.png', fileSize: 1, width: 1, height: 1, mimeType: 'image/png', assignedAt: 1, updatedAt: 1 } },
      mediaServers: [{ id: 'server-house', serverType: 'jellyfin', name: 'Household server', url: 'https://media.example.test', authToken: '', requiresReauthentication: true }],
      opds: [
        { id: 'opds-gutenberg', name: 'Project Gutenberg', url: 'https://m.gutenberg.org/ebooks.opds/', icon: 'book', isDefault: true },
        { id: 'opds-standard-ebooks', name: 'Standard Ebooks', url: 'https://standardebooks.org/opds/all', icon: 'palette', isDefault: true },
        { id: 'house-catalog', name: 'House catalogue', url: 'https://books.example.test/opds', isDefault: false },
      ],
      stalker: [{ id: 'portal-house', portalUrl: 'https://portal.example.test/c', mac: '00:11:22:33:44:55', label: 'Household portal' }],
    }
    for (const [name, key] of Object.entries(globalKeys)) localStorage.setItem(key, JSON.stringify(globalValues[name as keyof typeof globalValues]))
    const exactGlobalBytes = Object.fromEntries(Object.values(globalKeys).map(key => [key, localStorage.getItem(key)]))

    function OwnershipProbe() {
      const profiles = useProfiles()
      const store = useStore()
      const householdState = () => ({
        xtream: loadXtreamFallbackStore().accounts['source-house']?.sourceId,
        artwork: loadCustomArtworks()['movie:household-title']?.id,
        mediaServer: mediaServerManager.loadServers()[0]?.id,
        opds: getOpdsCatalogs().find(catalog => catalog.id === 'house-catalog')?.id,
        stalker: loadSavedStalkerPortals()[0]?.id,
      })
      return <>
        <output data-testid="owner-state">{JSON.stringify({ profile: profiles.activeProfile.id, theme: store.prefs.theme, watchlist: store.library.watchlist, household: householdState() })}</output>
        <button type="button" onClick={() => profiles.switchProfile('guest-fixture')}>Switch guest fixture</button>
        <button type="button" onClick={() => profiles.switchProfile('default')}>Return primary fixture</button>
      </>
    }

    await act(async () => {
      root!.render(
        <ProfileProvider><ToastProvider><StoreProvider initialDemo={false}><OwnershipProbe /></StoreProvider></ToastProvider></ProfileProvider>,
      )
    })
    const readState = () => JSON.parse(document.querySelector('[data-testid="owner-state"]')!.textContent!)
    await vi.waitFor(() => expect(readState()).toMatchObject({ profile: 'default', theme: 'dark', watchlist: ['movie:default-private'] }))
    const expectedHousehold = { xtream: 'source-house', artwork: 'art-house', mediaServer: 'server-house', opds: 'house-catalog', stalker: 'portal-house' }
    expect(readState().household).toEqual(expectedHousehold)

    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Switch guest fixture')!.click())
    await vi.waitFor(() => expect(readState()).toMatchObject({ profile: 'guest-fixture', theme: 'light', watchlist: ['movie:guest-private'] }))
    expect(readState().household).toEqual(expectedHousehold)
    for (const [key, value] of Object.entries(exactGlobalBytes)) expect(localStorage.getItem(key)).toBe(value)

    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Return primary fixture')!.click())
    await vi.waitFor(() => expect(readState()).toMatchObject({ profile: 'default', theme: 'dark', watchlist: ['movie:default-private'] }))
    expect(readState().household).toEqual(expectedHousehold)
    for (const [key, value] of Object.entries(exactGlobalBytes)) expect(localStorage.getItem(key)).toBe(value)
  })
})
