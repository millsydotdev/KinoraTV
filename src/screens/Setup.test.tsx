// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { IngestError, type PlaylistReport, type SavedState, type SourceIndexReport } from '../lib/native'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { StoreProvider, useStore } from '../state/store'
import { reloadPodcastProfile } from '../state/podcastSubscriptions'
import { Home } from './Home'
import { LiveTV } from './LiveTV'
import { PodcastsScreen } from './PodcastsScreen'
import { BooksScreen } from './BooksScreen'
import { MusicScreen } from './MusicScreen'
import { RadioScreen } from './RadioScreen'
import { GamepadController } from '../lib/gamepadNav'
import { setConnectedGamepadsSnapshot } from '../lib/inputManager'
import { Setup } from './Setup'
import { AddSource, Sources } from './Sources'

const native = vi.hoisted(() => ({
  inNativeShell: vi.fn(),
  loadSources: vi.fn(),
  saveSources: vi.fn(),
  fetchSourceIndex: vi.fn(),
  fetchPlaylist: vi.fn(),
  fetchGuide: vi.fn(),
  loadGuide: vi.fn(),
  removeGuide: vi.fn(),
  cancelSetupFetch: vi.fn(),
  openStream: vi.fn(),
  closeStream: vi.fn(),
  loadPodcastProfileVault: vi.fn(),
  savePodcastProfileVault: vi.fn(),
  clearPodcastProfileVault: vi.fn(),
  saveMetadataCredentialsVault: vi.fn(),
}))
const podcast = vi.hoisted(() => ({ fetchPodcastFeed: vi.fn() }))
const opds = vi.hoisted(() => ({ fetchOpdsCatalogue: vi.fn() }))
vi.mock('../lib/native', async (original) => ({ ...(await original<typeof import('../lib/native')>()), ...native }))
vi.mock('../lib/podcast', async (original) => ({ ...(await original<typeof import('../lib/podcast')>()), ...podcast }))
vi.mock('../lib/opds', async (original) => ({ ...(await original<typeof import('../lib/opds')>()), ...opds }))
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const sampleIndex: SourceIndexReport = {
  sourceUrl: 'https://github.com/example-org/playlists',
  resolvedUrl: 'https://raw.githubusercontent.com/example-org/playlists/main/PLAYLISTS.md',
  title: 'Example Index',
  fetchedAt: Date.now(),
  skipped: 0,
  entries: [
    {
      id: 'idx-0',
      name: 'United States',
      url: 'https://lists.example.com/us.m3u',
      kind: 'playlist',
      category: 'Countries',
      country: 'US',
      channels: 900,
    },
    {
      id: 'idx-1',
      name: 'United Kingdom',
      url: 'https://lists.example.com/uk.m3u',
      kind: 'playlist',
      category: 'Countries',
      country: 'UK',
      channels: null,
    },
  ],
}

const report: PlaylistReport = {
  channels: [
    {
      key: 'tvg:one',
      tvgId: 'one',
      name: 'Real One',
      group: 'News',
      logo: null,
      language: null,
      country: null,
      chno: null,
      streamUrl: 'https://cdn.example/1.m3u8',
      streamDisplay: 'https://cdn.example/...',
    },
  ],
  skipped: 0,
  duplicates: 0,
  warnings: [],
  host: 'lists.example.com',
}

let root: Root
let profileControls: ReturnType<typeof useProfiles> | null = null
function ProfileController() {
  const profiles = useProfiles()
  useEffect(() => { profileControls = profiles }, [profiles])
  return null
}
function SetupTestNavigation() {
  const navigate = useNavigate()
  return <button type="button" onClick={() => navigate('/setup')}>Resume setup</button>
}
const settle = async (rounds = 10) => { for (let i = 0; i < rounds; i++) await act(async () => { await Promise.resolve() }) }
function SetupConcurrentSourceProbe() {
  const store = useStore()
  return <button type="button" data-setup-draft={Object.values(store.setupDraft).some(Boolean) ? 'present' : 'empty'} onClick={() => store.addPlaylist({
    name: 'Concurrent Owned', origin: 'file', url: null, label: 'concurrent-owned.m3u',
  }, report)}>Fixture add unrelated playlist</button>
}
async function mount(path: string, withProfiles = false, sourceProbe = false, settleRounds = 10) {
  if (withProfiles && localStorage.getItem('kinora.profiles.v1') === null && localStorage.getItem('kinora.active_profile.v1') === null) seedProfileRegistryFixture()
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const routes = <ToastProvider><SetupTestNavigation />{sourceProbe && <SetupConcurrentSourceProbe />}<Routes>
      <Route path="/setup" element={<Setup />} />
      <Route path="/" element={<Home />} />
      <Route path="/live" element={<LiveTV />} />
      <Route path="/movies/:ref" element={<div>Sample title route</div>} />
      <Route path="/series/:ref" element={<div>Sample series route</div>} />
      <Route path="/podcasts" element={<PodcastsScreen />} />
      <Route path="/books" element={<BooksScreen />} />
      <Route path="/sources" element={<Sources />} />
      <Route path="/sources/add" element={<AddSource />} />
      <Route path="/music" element={<MusicScreen />} />
      <Route path="/radio" element={<RadioScreen />} />
    </Routes></ToastProvider>
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        {withProfiles
          ? <ProfileProvider><ProfileController /><StoreProvider>{routes}</StoreProvider></ProfileProvider>
          : <StoreProvider>{routes}</StoreProvider>}
      </MemoryRouter>,
    )
  })
  await settle(settleRounds)
}
const text = () => document.body.textContent ?? ''
const click = async (label: string, settleRounds = 10) => {
  const el = [...document.querySelectorAll<HTMLElement>('button, a')].find((b) => b.textContent?.includes(label))
  if (!el) throw new Error(`no ${label} in: ${text().slice(0, 200)}`)
  await act(async () => { el.click() })
  await settle(settleRounds)
}
const setInput = async (selector: string, value: string, settleRounds = 10) => {
  const el = document.querySelector<HTMLInputElement>(selector)
  if (!el) throw new Error(`no input matching ${selector}`)
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await settle(settleRounds)
}

beforeEach(async () => {
  localStorage.clear()
  profileControls = null
  for (const fn of Object.values(native)) fn.mockReset()
  native.inNativeShell.mockReturnValue(true)
  native.loadSources.mockResolvedValue({ sources: [], guides: [], mappings: [], notice: null })
  native.saveSources.mockResolvedValue(undefined)
  // Native IPC's success is an exact durable receipt, not an unconditional
  // true while the subsequent read still returns null. Keep fixture bytes.
  const podcastVault = new Map<string, string>()
  native.loadPodcastProfileVault.mockImplementation(async (profileId: string) => podcastVault.get(profileId) ?? null)
  await reloadPodcastProfile('default')
  native.savePodcastProfileVault.mockImplementation(async (profileId: string, raw: string) => {
    podcastVault.set(profileId, raw)
    return podcastVault.get(profileId) === raw
  })
  native.clearPodcastProfileVault.mockImplementation(async (profileId: string) => {
    podcastVault.delete(profileId)
    return !podcastVault.has(profileId)
  })
  native.saveMetadataCredentialsVault.mockResolvedValue(true)
  native.fetchSourceIndex.mockResolvedValue(sampleIndex)
  native.fetchPlaylist.mockResolvedValue(report)
  native.loadGuide.mockResolvedValue(null)
  native.fetchGuide.mockResolvedValue({ publication:'a'.repeat(32), programmes: 1200, channels: 25, start: 0, stop: 0 })
  native.removeGuide.mockResolvedValue(undefined)
  native.cancelSetupFetch.mockResolvedValue(true)
  podcast.fetchPodcastFeed.mockReset()
  opds.fetchOpdsCatalogue.mockReset()
  opds.fetchOpdsCatalogue.mockResolvedValue({ title: 'Example books', entries: [], navigation: [] })
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
})

describe('a new user', () => {
  it('sees no fictional content and makes zero network calls before choosing to continue', async () => {
    await mount('/setup')
    expect(text()).toContain('Welcome to Kinora')
    expect(text()).toContain('No Kinora account is required')
    expect(text()).toContain('What do you want to use Kinora for?')
    expect([...document.querySelectorAll<HTMLAnchorElement>('a')].some((link) => link.getAttribute('href') === '/settings/data?restore=encrypted')).toBe(true)
    expect(native.fetchSourceIndex).not.toHaveBeenCalled()
    expect(native.fetchPlaylist).not.toHaveBeenCalled()
    expect(text()).not.toContain('Harbour Lights')
  })

  it('moves keyboard focus to the active setup heading when a step replaces the current screen', async () => {
    await mount('/setup')
    await click('Advanced Setup')

    expect(document.activeElement).toBe(document.getElementById('setup-studio-title'))
  })

  it('keeps a focused setup field visible on window and visual viewport resize without rotating', async () => {
    const originalWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth')
    const originalViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport')
    const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 360, width: 390, scale: 1 })
    const windowAdd = vi.spyOn(window, 'addEventListener')
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
    try {
      await mount('/setup')
      await click('TV')
      await click('Easy Setup')
      const field = document.querySelector<HTMLInputElement>('input[placeholder="https://example.com/channels.m3u"]')!
      field.focus()
      const scrollIntoView = vi.fn()
      field.scrollIntoView = scrollIntoView
      const windowRemove = vi.spyOn(window, 'removeEventListener')
      const resizeHandlers = windowAdd.mock.calls
        .filter(([type]) => type === 'resize')
        .map(([, handler]) => handler)
      vi.spyOn(field, 'getBoundingClientRect').mockReturnValue({
        x: 0, y: 420, top: 420, right: 300, bottom: 460, left: 0, width: 300, height: 40,
        toJSON: () => ({}),
      })

      await act(async () => {
        window.dispatchEvent(new Event('resize'))
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())))
      })
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', inline: 'nearest' })

      await act(async () => {
        viewport.height = 250
        viewport.dispatchEvent(new Event('resize'))
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())))
      })

      expect(document.activeElement).toBe(field)
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', inline: 'nearest' })
      const mountedRoot = root
      await act(async () => mountedRoot.unmount())
      root = createRoot(document.createElement('div'))
      expect(resizeHandlers.length).toBeGreaterThan(0)
      expect(resizeHandlers.some((handler) => windowRemove.mock.calls.some(([type, removed]) => type === 'resize' && removed === handler))).toBe(true)
      windowRemove.mockRestore()
      windowAdd.mockRestore()
    } finally {
      if (originalWidth) Object.defineProperty(window, 'innerWidth', originalWidth)
      else Reflect.deleteProperty(window, 'innerWidth')
      if (originalViewport) Object.defineProperty(window, 'visualViewport', originalViewport)
      else Reflect.deleteProperty(window, 'visualViewport')
    }
  })

  it('keeps a focused setup field visible when the mobile visual viewport scrolls without rotating', async () => {
    const originalWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth')
    const originalViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport')
    const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 360, width: 390, scale: 1 })
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
    try {
      await mount('/setup')
      await click('TV')
      await click('Easy Setup')
      const field = document.querySelector<HTMLInputElement>('input[placeholder="https://example.com/channels.m3u"]')!
      field.focus()
      const scrollIntoView = vi.fn()
      field.scrollIntoView = scrollIntoView
      vi.spyOn(field, 'getBoundingClientRect').mockReturnValue({
        x: 0, y: 420, top: 420, right: 300, bottom: 460, left: 0, width: 300, height: 40,
        toJSON: () => ({}),
      })

      await act(async () => {
        viewport.offsetTop = 500
        viewport.dispatchEvent(new Event('scroll'))
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())))
      })

      expect(document.activeElement).toBe(field)
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', inline: 'nearest' })
    } finally {
      if (originalWidth) Object.defineProperty(window, 'innerWidth', originalWidth)
      else Reflect.deleteProperty(window, 'innerWidth')
      if (originalViewport) Object.defineProperty(window, 'visualViewport', originalViewport)
      else Reflect.deleteProperty(window, 'visualViewport')
    }
  })

  it('puts paths before optional interests on a phone and restores desktop order on resize', async () => {
    const original = window.matchMedia.bind(window)
    const compact = Object.assign(new EventTarget(), { matches: true })
    const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
      query.includes('max-height: 500px') ? compact as unknown as MediaQueryList : original(query))
    try {
      await mount('/setup')
      const actions = document.querySelector('.setup-welcome-actions')!
      const interests = document.querySelector('.setup-welcome-copy .setup-interests')!
      expect(actions.compareDocumentPosition(interests) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      const choice = interests.querySelector<HTMLButtonElement>('[data-interest="Live TV"]')!
      await act(async () => choice.click())
      expect(choice.getAttribute('aria-pressed')).toBe('true')
      await act(async () => {
        compact.matches = false
        compact.dispatchEvent(new Event('change'))
      })
      expect(interests.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(choice.getAttribute('aria-pressed')).toBe('true')
    } finally {
      matchMedia.mockRestore()
    }
  })

  it('keeps Welcome on dark artwork text tokens without changing the selected Light theme', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ theme: 'light', themeMode: 'light' }))

    await mount('/setup')

    expect(document.querySelector('.setup--welcome')?.classList.contains('force-dark')).toBe(true)
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}').theme).toBe('light')
  })

  it('puts sample choices behind the deliberate Welcome action without saving on open or Back', async () => {
    await mount('/setup')
    const checkpoint = localStorage.getItem('kinora.onboarding.v2')
    const preferences = localStorage.getItem('kinora.prefs.v2')
    expect(document.querySelector('.setup-welcome .setup-sample-preview')).toBeNull()
    await click('Explore sample content')
    const samples = document.querySelector('dialog[open]')!
    expect(samples.querySelector('h2')?.textContent).toBe('Explore sample content')
    expect(Array.from(samples.querySelectorAll('.setup-preview-sample strong'), (item) => item.textContent))
      .toEqual(['Glasshouse', 'The Ninth Ward', 'Low Orbit'])
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe(checkpoint)
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(preferences)
    await click('Back to setup')
    expect(document.querySelector('dialog[open]')).toBeNull()
    expect(text()).toContain('Welcome to Kinora')
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe(checkpoint)
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(preferences)
    expect(native.fetchPlaylist).not.toHaveBeenCalled()
  })

  it('presents TV setup actions in reference order with Easy Setup first', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ viewMode: 'tv' }))

    await mount('/setup')

    const actions = [...document.querySelectorAll<HTMLElement>('.setup-tv-actions > *')]
    expect(actions.map((action) => action.querySelector('strong')?.textContent)).toEqual([
      'Easy Setup', 'Advanced Setup', 'Restore a backup', 'Explore sample content', 'Set up later',
    ])
    expect(actions[0]?.classList.contains('is-primary')).toBe(true)
    expect(document.querySelector('.setup-tv-hero .setup-sample-preview')).not.toBeNull()
    expect(document.querySelector('.setup-tv-action-region')!.compareDocumentPosition(document.querySelector('.setup-tv-interests')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('lets both TV sample doorways explain and cancel before selecting the actual title', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ viewMode: 'tv', demoMode: false }))
    await mount('/setup')
    const before = [localStorage.getItem('kinora.onboarding.v2'), localStorage.getItem('kinora.prefs.v2')]
    for (const doorway of ['Sample preview', 'Explore sample content']) {
      await click(doorway)
      const chooser = document.querySelector('dialog[open]')
      expect(chooser?.textContent).toContain('Choosing a sample sets setup aside')
      expect([...chooser!.querySelectorAll('.setup-preview-sample strong')].map(item => item.textContent))
        .toEqual(['Glasshouse', 'The Ninth Ward', 'Low Orbit'])
      expect([localStorage.getItem('kinora.onboarding.v2'), localStorage.getItem('kinora.prefs.v2')]).toEqual(before)
      await click('Back to setup')
      expect(document.querySelector('dialog[open]')).toBeNull()
      expect(document.querySelector('.setup--tv')).not.toBeNull()
      expect([localStorage.getItem('kinora.onboarding.v2'), localStorage.getItem('kinora.prefs.v2')]).toEqual(before)
    }
    await click('Explore sample content')
    const reopened = document.querySelector<HTMLDialogElement>('dialog[open]')!
    // A browser can dispatch the previous native close after the same dialog reopens.
    await act(async () => reopened.dispatchEvent(new Event('close')))
    expect(reopened.open).toBe(true)
    await click('The Ninth Ward')
    expect(text()).toContain('Sample series route')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').status).toBe('deferred')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}').demoMode).toBe(true)
    expect(native.fetchPlaylist).not.toHaveBeenCalled()
  })

  it('reaches real channels via a user-supplied source index and opens Live TV', async () => {
    await mount('/setup', false, false, 1)
    // Await each actual event through React act. Immediate fixture reads
    // settle there, so no additional empty act cycle is needed.
    const advance = (label: string) => click(label, 0)
    await advance('TV')
    await advance('Easy Setup')
    expect(native.fetchSourceIndex).not.toHaveBeenCalled()
    await setInput('input[placeholder*="github.com"]', 'https://github.com/example-org/playlists', 0)
    await advance('Load Source Index')
    expect(native.fetchSourceIndex).toHaveBeenCalledWith('https://github.com/example-org/playlists', expect.stringMatching(/^index-/))
    await advance('United States')
    expect(native.fetchPlaylist).toHaveBeenCalledWith('https://lists.example.com/us.m3u', expect.stringMatching(/^playlist-/))
    await advance('Continue')
    expect(text()).toContain('Electronic Programme Guide')
    await advance('Skip guide')
    expect(text()).toContain('Logos & Artwork Privacy')
    await advance('Continue setup')
    expect(document.querySelector('h1')?.textContent).toBe('Make Kinora yours')
    await advance('Continue without configuring')
    expect(text()).toContain('Setup review')
    expect(text()).toContain('Test a channel in Live TV to confirm playback.')
    expect(text()).toContain('Saved sources and items do not confirm that playback or reading is available now.')
    await advance('Open Live TV')
    expect(text()).toContain('Real One')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').status).toBe('completed')
  })

  it('keeps an indexed Setup playlist unlisted until checked native save, supports safe refusal and one retry', async () => {
    await mount('/setup')
    await click('TV');await click('Easy Setup')
    await setInput('input[placeholder*="github.com"]',sampleIndex.sourceUrl)
    await click('Load Source Index')
    let reject!: (error:Error)=>void
    native.saveSources.mockReturnValueOnce(new Promise<void>((_resolve,fail)=>{reject=fail}))
    await click('United States')
    expect(text()).not.toContain('Added Sources (1)')
    expect(native.saveSources.mock.calls.at(-1)).toEqual([expect.objectContaining({sources:[expect.objectContaining({url:sampleIndex.entries[0]!.url})]}),undefined,true,expect.objectContaining({sources:expect.any(Array),guides:expect.any(Array),mappings:expect.any(Array)})])
    const writes=native.saveSources.mock.calls.length
    const busyButton=[...document.querySelectorAll<HTMLButtonElement>('.setup-row')].find(el=>el.textContent?.includes('United States'))
    expect(busyButton?.disabled).toBe(true)
    expect(document.querySelector('[aria-labelledby="setup-title"] [role="status"]')?.textContent).toContain('Adding selected playlist...')
    native.loadSources.mockResolvedValueOnce({...native.saveSources.mock.calls.at(-1)![3],notice:null})
    await act(async()=>reject(new Error('Authored storage refusal')));await settle()
    expect(text()).toContain('Kinora read the playlist but could not save it')
    expect(text()).not.toContain('Added Sources (1)')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2')??'{}').pendingOperations).toEqual([])
    let accept!: ()=>void
    native.saveSources.mockReturnValueOnce(new Promise<void>(resolve=>{accept=resolve}))
    await click('United States')
    expect(text()).not.toContain('Added Sources (1)')
    await act(async()=>accept());await settle()
    expect(text()).toContain('Added Sources (1)')
    expect(native.saveSources.mock.calls.slice(writes).filter(([doc])=>(doc as SavedState).sources.some(source=>source.url===sampleIndex.entries[0]!.url))).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2')??'{}').pendingOperations).toEqual([])
  })

  it('does not save a playlist that finishes after Setup is cancelled', async () => {
    let finishPlaylist = (_value: PlaylistReport) => {}
    native.fetchPlaylist.mockImplementationOnce(() => new Promise<PlaylistReport>((resolve) => { finishPlaylist = resolve }))
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await setInput('input[placeholder*="channels.m3u"]', 'https://lists.example.com/my-tv.m3u')
    await click('Add Playlist')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').pendingOperations)
      .toEqual([expect.stringMatching(/^playlist-/)])
    await click('Cancel setup')
    expect(native.cancelSetupFetch).toHaveBeenCalledWith(expect.stringMatching(/^playlist-/))

    await act(async () => { finishPlaylist(report); await Promise.resolve() })
    await settle()

    expect(native.saveSources.mock.calls.every(([saved])=>!(saved as SavedState).sources.some(row=>row.url==='https://lists.example.com/my-tv.m3u'))).toBe(true)
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').status).toBe('cancelled')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').pendingOperations).toEqual([])
    await click('Resume setup')
    expect((document.querySelector('input[placeholder*="channels.m3u"]') as HTMLInputElement).value).toBe('')
  })

  it('ignores a playlist result after the user edits its draft and keeps the newer values', async () => {
    let finishPlaylist = (_value: PlaylistReport) => {}
    native.fetchPlaylist.mockImplementationOnce(() => new Promise<PlaylistReport>((resolve) => { finishPlaylist = resolve }))
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await setInput('input[placeholder*="channels.m3u"]', 'https://lists.example.com/old.m3u')
    await setInput('input[placeholder="My Live TV"]', 'Old name')
    await click('Add Playlist')
    await setInput('input[placeholder*="channels.m3u"]', 'https://lists.example.com/new.m3u')
    await setInput('input[placeholder="My Live TV"]', 'New name')

    await act(async () => { finishPlaylist(report); await Promise.resolve() })
    await settle()

    expect(native.saveSources.mock.calls.every(([saved])=>!(saved as SavedState).sources.some(row=>row.url==='https://lists.example.com/old.m3u'))).toBe(true)
    expect((document.querySelector('input[placeholder*="channels.m3u"]') as HTMLInputElement).value)
      .toBe('https://lists.example.com/new.m3u')
    expect((document.querySelector('input[placeholder="My Live TV"]') as HTMLInputElement).value).toBe('New name')
  })

  it('discards a source-index result when its address changes during the request', async () => {
    let finishIndex = (_value: SourceIndexReport) => {}
    native.fetchSourceIndex.mockImplementationOnce(() => new Promise<SourceIndexReport>((resolve) => { finishIndex = resolve }))
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await setInput('input[placeholder*="github.com"]', 'https://github.com/example-org/old-index')
    await click('Load Source Index')
    expect(document.querySelector('[aria-labelledby="setup-title"] [role="status"]')?.textContent).toContain('Reading source index...')
    await setInput('input[placeholder*="github.com"]', 'https://github.com/example-org/new-index')

    await act(async () => { finishIndex(sampleIndex); await Promise.resolve() })
    await settle()

    expect(text()).not.toContain('United States')
    expect((document.querySelector('input[placeholder*="github.com"]') as HTMLInputElement).value)
      .toBe('https://github.com/example-org/new-index')
  })

  it('clears a loaded index when its draft address changes', async () => {
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    const indexInput = 'input[placeholder*="github.com"]'
    await setInput(indexInput, 'https://github.com/example-org/old-index')
    await click('Load Source Index')
    expect(text()).toContain('United States')

    await setInput(indexInput, 'https://github.com/example-org/new-index')

    expect(text()).not.toContain('United States')
  })

  it('requires a new checked index after an address round trip or failed same-address reload', async () => {
    await mount('/setup')
    await click('TV');await click('Easy Setup')
    const field='input[placeholder*="github.com"]', address=sampleIndex.sourceUrl
    await setInput(field,address);await click('Load Source Index')
    expect(text()).toContain('United States')
    await setInput(field,'https://github.com/example-org/other-index')
    await setInput(field,address)
    expect(text()).not.toContain('United States')
    await click('Load Source Index')
    expect(text()).toContain('United States')
    native.fetchSourceIndex.mockRejectedValueOnce(new Error('Authored index unavailable'))
    await click('Load Source Index')
    expect(text()).toContain('Authored index unavailable')
    expect(text()).not.toContain('United States')
    await click('Load Source Index')
    expect(text()).toContain('United States')
  })

  it('ignores a held index report after the same address is edited away and back before completion', async () => {
    await mount('/setup')
    await click('TV');await click('Easy Setup')
    const field='input[placeholder*="github.com"]', address=sampleIndex.sourceUrl
    await setInput(field,address)
    let resolve!: (value:SourceIndexReport)=>void
    native.fetchSourceIndex.mockReturnValueOnce(new Promise<SourceIndexReport>(done=>{resolve=done}))
    await click('Load Source Index')
    await setInput(field,'https://github.com/example-org/other-index')
    await setInput(field,address)
    await act(async()=>resolve(sampleIndex));await settle()
    expect(text()).not.toContain('United States')
    expect(native.fetchPlaylist).not.toHaveBeenCalled()
    await click('Load Source Index')
    expect(text()).toContain('United States')
  })

  it('discards an indexed playlist result when the source index changes during the request', async () => {
    let finishPlaylist = (_value: PlaylistReport) => {}
    native.fetchPlaylist.mockImplementationOnce(() => new Promise<PlaylistReport>((resolve) => { finishPlaylist = resolve }))
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await setInput('input[placeholder*="github.com"]', 'https://github.com/example-org/old-index')
    await click('Load Source Index')
    await click('United States')
    await setInput('input[placeholder*="github.com"]', 'https://github.com/example-org/new-index')

    await act(async () => { finishPlaylist(report); await Promise.resolve() })
    await settle()

    expect(native.saveSources.mock.calls.every(([saved])=>!(saved as SavedState).sources.some(row=>row.url==='https://lists.example.com/us.m3u'))).toBe(true)
  })

  it('keeps the saved Easy Setup checkpoint when backing out of its first step', async () => {
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    expect(text()).toContain('Add your channel source')

    await click('Back')

    expect(text()).toContain('Welcome to Kinora')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({
      status: 'in_progress', path: 'easy', step: 'welcome', interests: ['tv'],
    })
  })

  it('returns from podcast setup and completes only after a feed is persisted', async () => {
    podcast.fetchPodcastFeed.mockResolvedValue({
      podcast: { id: 'show-1', feedUrl: 'https://feeds.example.test/show.xml', title: 'Example Show', description: '', categories: [], episodesCount: 1 },
      episodes: [{ id: 'episode-1', podcastId: 'show-1', guid: 'ep-1', title: 'First episode', description: '', publishedDate: '', duration: '', audioUrl: 'https://audio.example.test/first.mp3', mimeType: 'audio/mpeg' }],
    })
    await mount('/setup', true)
    await click('Podcasts')
    await click('Easy Setup')
    await click('Open Podcasts')
    expect(text()).toContain('Return to setup')
    await click('Manage podcast feeds in Sources')
    await click('Add podcast feed')
    await setInput('input[placeholder="https://feeds.example.com/feed.xml"]', 'https://feeds.example.test/show.xml')
    await click('Validate & Review')
    await click('Continue')
    await click('Add Source')
    expect(podcast.fetchPodcastFeed).toHaveBeenCalledWith('https://feeds.example.test/show.xml')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ step: 'appearance', completedSteps: ['podcasts'] })
    expect(native.savePodcastProfileVault).toHaveBeenCalledWith('default', expect.stringContaining('https://feeds.example.test/show.xml'))
    expect(JSON.parse(await native.loadPodcastProfileVault('default'))).toMatchObject({
      subscriptions: [{ id: 'show-1', feedUrl: 'https://feeds.example.test/show.xml' }],
      episodes: { 'show-1': [{ id: 'episode-1', audioUrl: 'https://audio.example.test/first.mp3' }] },
      queue: [],
    })
    await click('Return to setup')
    expect(document.querySelector('h1')?.textContent).toBe('Make Kinora yours')
    await click('Continue without configuring')
    expect(document.querySelector('h1')?.textContent).toBe('Setup review')
    expect(text()).toContain('1 podcast subscription is saved for this profile.')
    expect(text()).toContain('Completed steps: Podcasts')
    expect(text()).toContain('Saved for later: Appearance and accessibility')
    expect(text()).toContain('do not confirm that playback or reading is available now')
    expect(text()).not.toContain('No media sources were added')
    expect(text()).not.toContain('channel source is saved')
  })

  it.each([true, false])('recognizes an existing profile podcast subscription as configured (native=%s)', async (nativeShell) => {
    native.inNativeShell.mockReturnValue(nativeShell)
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'easy', step: 'podcasts', interests: ['podcasts'],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    localStorage.setItem('kinora.podcast.subscriptions.v1', JSON.stringify([{ id: 'show-1', title: 'Existing show', feedUrl: 'https://feeds.example.test/show.xml' }]))

    await mount('/setup', true)

    expect(text()).toContain('1 of 3 complete')
    expect(document.querySelector('.setup-checklist-item')?.getAttribute('data-state')).toBe('complete')
    expect(document.querySelector('.setup-checklist-item')?.getAttribute('aria-label')).toContain('Podcasts: Done')
    if (nativeShell) {
      expect(JSON.parse(await native.loadPodcastProfileVault('default'))).toMatchObject({
        subscriptions: [{ id: 'show-1', feedUrl: 'https://feeds.example.test/show.xml' }],
      })
      expect(localStorage.getItem('kinora.podcast.subscriptions.v1')).toBeNull()
    } else {
      expect(native.savePodcastProfileVault).not.toHaveBeenCalled()
      expect(JSON.parse(localStorage.getItem('kinora.podcast.subscriptions.v1')!)).toMatchObject([
        { id: 'show-1', feedUrl: 'https://feeds.example.test/show.xml' },
      ])
    }
  })

  it('returns from Books and completes after an OPDS catalogue is saved and connected', async () => {
    await mount('/setup',true)
    await click('Books')
    await click('Easy Setup')
    await click('Open Books')
    expect(text()).toContain('Return to setup')
    await click('Browse OPDS Catalogues')
    await click('Manage OPDS catalogues in Sources')
    await setInput('section[aria-label="OPDS book catalogues"] input[required]', 'https://books.example.test/opds')
    await click('Connect catalogue')

    expect(opds.fetchOpdsCatalogue).toHaveBeenCalledWith('https://books.example.test/opds')
    expect(JSON.parse(localStorage.getItem('kinora.opds.catalogs.v1') ?? '[]')).toEqual(expect.arrayContaining([expect.objectContaining({ url: 'https://books.example.test/opds', lastValidatedAt: expect.any(Number) })]))
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ step: 'audiobooks', completedSteps: ['books'] })
    await click('Return to setup')
    expect(document.querySelector('h1')?.textContent).toBe('Audiobooks')
    await click('Continue without configuring')
    expect(document.querySelector('h1')?.textContent).toBe('Make Kinora yours')
    await click('Continue without configuring')
    expect(document.querySelector('h1')?.textContent).toBe('Setup review')
    expect(text()).toContain('The Books setup step was completed.')
    expect(text()).toContain('check current catalogue availability')
    expect(text()).not.toContain('No media sources were added')
    expect(text()).not.toContain('is saved to your Bookshelf')
  })

  it('does not treat a device-wide OPDS connection as another profile bookshelf setup', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'easy', step: 'books', interests: ['books'],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    localStorage.setItem('kinora.opds.catalogs.v1', JSON.stringify([
      { id: 'opds-custom-shared', name: 'Shared Catalogue', url: 'https://books.example.test/opds', lastValidatedAt: 123 },
    ]))

    await mount('/setup')

    expect(text()).toContain('0 of 3 complete')
    expect(document.querySelector('.setup-checklist-item')?.getAttribute('data-state')).toBe('current')
  })

  it('does not save the OPDS source or complete Books when the shared connector cannot verify it', async () => {
    opds.fetchOpdsCatalogue.mockRejectedValue(new Error('Catalogue unavailable.'))
    await mount('/setup',true)
    await click('Books')
    await click('Easy Setup')
    await click('Open Books')
    await click('Browse OPDS Catalogues')
    await click('Manage OPDS catalogues in Sources')
    await setInput('section[aria-label="OPDS book catalogues"] input[required]', 'https://books.example.test/opds')
    await click('Connect catalogue')

    const catalogs = JSON.parse(localStorage.getItem('kinora.opds.catalogs.v1') ?? '[]') as Array<Record<string, unknown>>
    expect(catalogs.some((catalog) => catalog.url === 'https://books.example.test/opds')).toBe(false)
    expect(text()).toContain('Nothing was added.')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ step: 'books' })
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').completedSteps ?? []).not.toContain('books')
  })

  it('completes Books after a local file opens and its bookshelf record persists for the profile', async () => {
    await mount('/setup',true)
    await click('Books')
    await click('Easy Setup')
    await click('Open Books')
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    expect(input).not.toBeNull()
    Object.defineProperty(input!, 'files', { configurable: true, value: [new File(['Chapter 1\nSample text.'], 'sample.txt', { type: 'text/plain' })] })
    await act(async () => {
      input!.dispatchEvent(new Event('change', { bubbles: true }))
    })

    // The File reader and fingerprint digest can settle beyond React's microtask flush.
    await vi.waitFor(async () => {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
      expect(JSON.parse(localStorage.getItem('kinora.bookshelf.v1.default') ?? '[]')).toHaveLength(1)
      expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ step: 'audiobooks', completedSteps: ['books'] })
      expect(text()).toContain('Return to setup')
    }, { timeout: 2500 })
  })

  it('adds a direct playlist URL and a custom XMLTV guide URL without hardcoded providers', async () => {
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await setInput('input[placeholder*="channels.m3u"]', 'https://lists.example.com/my-tv.m3u')
    await click('Add Playlist')
    expect(native.fetchPlaylist).toHaveBeenCalledWith('https://lists.example.com/my-tv.m3u', expect.stringMatching(/^playlist-/))
    await click('Continue')
    expect(text()).toContain('Electronic Programme Guide')
    expect(text()).not.toContain('iptv-org')
    await setInput('input[placeholder*="epg.xml.gz"]', 'https://epg.example.com/guide.xml.gz')
    await click('Add XMLTV Guide')
    expect(native.fetchGuide).toHaveBeenCalledWith(expect.any(String), 'https://epg.example.com/guide.xml.gz', expect.stringMatching(/^guide-/))
    await click('Back')
    expect(text()).toContain('Saved TV guides (1)')
    expect(text()).not.toContain('Connected Guides')
    await click('Continue')
    expect(text()).toContain('Logos & Artwork Privacy')
    await click('Continue setup')
    expect(document.querySelector('h1')?.textContent).toBe('Make Kinora yours')
    await click('Continue without configuring')
    expect(text()).toContain('Setup review')
    expect(text()).toContain('EPG Guides')
    expect(text()).toContain('1 channel source is saved on this device.')
    expect(text()).toContain('Test a channel in Live TV to confirm playback.')
    expect(text()).not.toContain('subscription is saved for this profile')
    expect(text()).not.toContain('The Books setup step was completed.')
    expect(text()).toContain('Open Live TV')
    await click('Go to Home')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').status).toBe('completed')
  })

  it('shows a scoped no-media summary for an empty Setup review', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'easy', step: 'done', interests: [],
      unresolvedRequirements: [], completedSteps: [],
      startedAt: 1, updatedAt: 2, completedAt: null, legacyConfigured: false,
    }))
    await mount('/setup')
    expect(document.querySelector('h1')?.textContent).toBe('Setup review')
    expect(text()).toContain('No saved TV sources, podcast subscriptions or Bookshelf items are shown in this review.')
    expect(document.querySelector('[aria-label="Media setup summary"]')).toBeNull()
    expect(text()).toContain('Not completed: Appearance and accessibility')
    expect(text()).toContain('Sample content is separate')
  })

  it('keeps optional outcomes when revisiting setup and clears only the completed step', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'easy', step: 'done', interests: ['films'],
      unresolvedRequirements: ['films', 'appearance'], completedSteps: [],
      startedAt: 1, updatedAt: 2, completedAt: null, legacyConfigured: false,
    }))
    await mount('/setup')
    const record = () => JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')
    const optional = () => [...document.querySelectorAll('.setup-card-box p')].find((row) => row.textContent?.startsWith('Saved for later:'))?.textContent
    const choose = async (label: string) => {
      const button = [...document.querySelectorAll<HTMLButtonElement>('.setup-checklist--header button')]
        .find((item) => item.getAttribute('aria-label')?.startsWith(label + ':'))
      expect(button).toBeDefined()
      await act(async () => { button!.click() })
    }
    expect(document.querySelector('h1')?.textContent).toBe('Setup review')
    expect(optional()).toContain('Films and series')

    await choose('Films and series')
    expect(document.querySelector('h1')?.textContent).toBe('Films and series')
    await choose('Review and finish')
    expect(optional()).toContain('Films and series')
    expect(record()).toMatchObject({ unresolvedRequirements: ['films', 'appearance'], completedSteps: [] })

    await choose('Films and series')
    const complete = [...document.querySelectorAll<HTMLButtonElement>('.setup-body button')]
      .find((item) => item.textContent === 'I have finished this step')
    expect(complete).toBeDefined()
    await act(async () => { complete!.click() })
    await choose('Review and finish')
    expect(optional()).not.toContain('Films and series')
    expect(text()).toContain('Completed steps: Films and series')
    expect(optional()).toContain('Appearance and accessibility')
    expect(record()).toMatchObject({ unresolvedRequirements: ['appearance'], completedSteps: ['films'] })
  })

  it('shows interrupted source work after reload without retrying it automatically', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'easy', step: 'channels', interests: ['tv'],
      completedSteps: [], pendingOperations: ['playlist-previous-session'], unresolvedRequirements: [],
      startedAt: 1, updatedAt: 2, completedAt: null, legacyConfigured: false,
    }))

    await mount('/setup')

    expect(text()).toContain('A source request was interrupted before its result could be confirmed.')
    expect(text()).toContain('Review saved sources; re-enter the address if it was not added.')
    expect(native.fetchPlaylist).not.toHaveBeenCalled()
    expect(native.fetchGuide).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').pendingOperations)
      .toEqual(['playlist-previous-session'])
  })

  it('marks an interrupted guide request for review on Home and resumes its saved Setup step', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv'],
      completedSteps: ['channels', 'artwork'], pendingOperations: ['guide-previous-session'], unresolvedRequirements: ['guide'],
      startedAt: 1, updatedAt: 2, completedAt: 3, legacyConfigured: false,
    }))

    await mount('/')

    expect(text()).toContain('A source request was interrupted before its result could be confirmed.')
    expect(document.querySelector('[aria-label="TV guide: Review needed. Open this step and highlight its next action."]')).not.toBeNull()
    await click('TV guide')

    expect(text()).toContain('Electronic Programme Guide (EPG)')
    expect(text()).toContain('Review saved sources; re-enter the address if it was not added.')
    expect(native.fetchGuide).not.toHaveBeenCalled()
  })

  it.each(['playlist', 'guide'])('retires an old %s busy indicator across a same-turn profile round trip', async kind => {
    seedProfileRegistryFixture('second')
    const guide = kind === 'guide'
    const fetch = guide ? native.fetchGuide : native.fetchPlaylist
    let releaseOld!: () => void
    let releaseNew!: () => void
    fetch.mockReturnValueOnce(new Promise(resolve => { releaseOld = () => resolve(null) }))
      .mockReturnValueOnce(new Promise(resolve => { releaseNew = () => resolve(null) }))
    await mount('/setup', true)
    try {
      await click('TV')
      await click('Easy Setup')
      if (guide) await click('Skip this step')
      const input = guide ? 'input[placeholder*="epg.xml.gz"]' : 'input[placeholder*="channels.m3u"]'
      const address = guide ? 'https://fixture.invalid/guide.xml.gz' : 'https://fixture.invalid/channel.m3u'
      const add = guide ? 'Add XMLTV Guide' : 'Add Playlist'
      const pending = guide ? 'Reading guide...' : 'Adding playlist...'
      await setInput(input, address)
      await click(add)
      expect(fetch).toHaveBeenCalledOnce()
      expect(text()).toContain(pending)
      expect(document.querySelector('[aria-labelledby="setup-title"] [role="status"]')?.textContent).toContain(pending)
      const epoch = profileControls!.getProfileOwnershipSnapshot()!.epoch
      await act(async () => {
        profileControls!.switchProfile('second')
        expect(profileControls!.getProfileOwnershipSnapshot()?.profileId).toBe('second')
        profileControls!.switchProfile('default')
      })
      expect(profileControls!.activeProfile.id).toBe('default')
      expect(profileControls!.getProfileOwnershipSnapshot()!.epoch).toBeGreaterThan(epoch)
      expect(document.querySelector<HTMLInputElement>(input)!.value).toBe(address)
      expect(text()).not.toContain(pending)
      await click(add)
      expect(fetch).toHaveBeenCalledTimes(2)
      await act(async () => releaseOld())
      expect(text()).toContain(pending)
      expect(text()).not.toContain('needs the Kinora desktop app')
      await act(async () => releaseNew())
      expect(text()).not.toContain(pending)
      expect(text()).toContain(add)
      expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2')!).pendingOperations).toEqual([])
    } finally {
      await act(async () => { releaseOld(); releaseNew() })
    }
  })

  it('does not let a pending guide import move the next profile through Setup', async () => {
    let finishGuide = () => {}
    native.fetchGuide.mockImplementationOnce(() => new Promise((resolve) => {
      finishGuide = () => resolve({ programmes: 1200, channels: 25, start: 0, stop: 0 })
    }))
    await mount('/setup', true)
    await click('TV')
    await click('Easy Setup')
    await click('Skip this step')
    await setInput('input[placeholder*="epg.xml.gz"]', 'https://epg.example.com/guide.xml.gz')
    await click('Add XMLTV Guide')
    expect(text()).toContain('Reading guide...')
    expect(document.querySelector('[aria-labelledby="setup-title"] [role="status"]')?.textContent).toContain('Reading guide...')

    let nextProfileId = ''
    await act(async () => { nextProfileId = profileControls!.addProfile('Kids', true).id })
    await act(async () => { profileControls!.switchProfile(nextProfileId) })
    await settle()
    expect(native.cancelSetupFetch).toHaveBeenCalledWith(expect.stringMatching(/^guide-/))
    expect(document.querySelector('h1')?.textContent).toBe('Welcome to Kinora')

    await act(async () => { finishGuide() })
    await settle()
    expect(document.querySelector('h1')?.textContent).toBe('Welcome to Kinora')
    expect(JSON.parse(localStorage.getItem(`kinora.onboarding.v2.${nextProfileId}`) ?? '{}')).toMatchObject({ status: 'not_started', step: 'welcome' })
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ step: 'guide', completedSteps: [], pendingOperations: [], unresolvedRequirements: ['channels'] })
  })

  it('does not add a guide or advance after backing out while its import is pending', async () => {
    let finishGuide = (_value: { programmes: number; channels: number; start: number; stop: number }) => {}
    native.fetchGuide.mockImplementationOnce(() => new Promise((resolve) => { finishGuide = resolve }))
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await click('Skip this step')
    await setInput('input[placeholder*="epg.xml.gz"]', 'https://epg.example.com/guide.xml.gz')
    await click('Add XMLTV Guide')

    await click('Back')
    expect(native.cancelSetupFetch).toHaveBeenCalledWith(expect.stringMatching(/^guide-/))
    expect(text()).toContain('Add your channel source')

    await act(async () => { finishGuide({ programmes: 1200, channels: 25, start: 0, stop: 0 }); await Promise.resolve() })
    await settle()

    expect(text()).toContain('Add your channel source')
    expect(native.saveSources.mock.calls.every(([saved])=>!(saved as SavedState).guides.some(row=>row.label==='https://epg.example.com/…'))).toBe(true)
  })

  it('does not add or advance for a guide result after its draft changes', async () => {
    let finishGuide = (_value: { programmes: number; channels: number; start: number; stop: number }) => {}
    native.fetchGuide.mockImplementationOnce(() => new Promise((resolve) => { finishGuide = resolve }))
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await click('Skip this step')
    const guideInput = 'input[placeholder="https://example.com/epg.xml.gz"]'
    await setInput(guideInput, 'https://guides.example.com/old.xml.gz')
    await click('Add XMLTV Guide')
    await setInput(guideInput, 'https://guides.example.com/new.xml.gz')

    await act(async () => { finishGuide({ programmes: 1200, channels: 25, start: 0, stop: 0 }); await Promise.resolve() })
    await settle()

    expect(document.querySelector('h1')?.textContent).toBe('Electronic Programme Guide (EPG)')
    expect((document.querySelector(guideInput) as HTMLInputElement).value).toBe('https://guides.example.com/new.xml.gz')
    expect(native.saveSources.mock.calls.every(([saved])=>!(saved as SavedState).guides.some(row=>row.label==='https://guides.example.com/…'))).toBe(true)
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').step).toBe('guide')
  })

  it('can skip every step and is told how to come back', async () => {
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await click('Skip this step')
    expect(text()).toContain('Electronic Programme Guide')
    await click('Skip guide')
    expect(text()).toContain('Logos & Artwork Privacy')
    await click('Continue setup')
    expect(document.querySelector('h1')?.textContent).toBe('Make Kinora yours')
    await click('Continue without configuring')
    expect(text()).toContain('Setup review')
    expect(text()).toContain('You can return to setup from Settings.')
    expect(text()).toContain('Saved for later: Live TV sources')
    await click('Go to Home')
    expect(text()).toContain('Connect a Live TV source')
  })

  it('resumes a saved Advanced Setup checkpoint', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'advanced', interests: [],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))

    await mount('/setup')

    expect(text()).toContain('Welcome to Kinora')
    expect(text()).toContain('Spatial Configuration Studio')
    expect(document.querySelector('.setup-studio-preview')?.textContent).toContain('Path: Advanced Setup')
    expect(document.querySelector('.setup-studio-preview')?.textContent).not.toContain('SAMPLE CATALOGUE')
    expect(document.querySelector('.setup-studio-preview .setup-preview-sample')).toBeNull()
    expect(document.querySelector('.setup-checklist--studio')).not.toBeNull()
    expect(document.querySelector('.setup-checklist--studio h2')?.textContent).toBe('What happens next')

    const appearanceTask = [...document.querySelectorAll<HTMLButtonElement>('.setup-checklist-item')].find((button) => button.textContent?.includes('Appearance and accessibility'))
    expect(appearanceTask).toBeDefined()
    await act(async () => { appearanceTask?.click() })
    await settle()
    expect(text()).toContain('Make Kinora yours')
    expect(text()).toContain('Open full Appearance Studio')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').step).toBe('appearance')
  })

  it('keeps Studio utility actions outside the horizontally scrolling section links', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'advanced', interests: [],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))

    await mount('/setup')

    const nav = document.querySelector('.setup-studio-nav')
    const scroll = nav?.querySelector('.setup-studio-nav-scroll')
    const links = nav?.querySelector('.setup-studio-nav-links')
    const footer = nav?.querySelector('.setup-studio-nav-footer')
    expect(scroll?.parentElement).toBe(nav)
    expect(footer?.parentElement).toBe(scroll)
    expect(links?.contains(footer as Node)).toBe(false)
    expect([...footer!.querySelectorAll('a, button')].map((action) => action.textContent?.trim())).toEqual([
      'Save and leave', 'Settings', 'Cancel setup',
    ])
  })

  it.each([
    { label: 'left', scrollLeft: 150, left: -90, right: 46, expected: 248 },
    { label: 'right', scrollLeft: 0, left: 153, right: 407, expected: 95 },
  ])('scrolls a focused Studio section fully into view from the $label', async ({ scrollLeft, left, right, expected }) => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'advanced', interests: [],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))

    await mount('/setup')

    const strip = document.querySelector<HTMLElement>('.setup-studio-nav-links')!
    const appearance = strip.querySelector<HTMLAnchorElement>('a[href="/settings/appearance"]')!
    vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 320 } as DOMRect)
    vi.spyOn(appearance, 'getBoundingClientRect').mockReturnValue({ left, right } as DOMRect)
    strip.scrollLeft = scrollLeft

    await act(async () => { appearance.focus() })

    expect(strip.scrollLeft).toBe(expected)
  })

  it.each(['paused', 'deferred'] as const)('marks a reopened %s Studio checkpoint active without losing progress', async (status) => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status, path: 'advanced', step: 'appearance', interests: ['tv'],
      completedSteps: ['channels'], pendingOperations: [], unresolvedRequirements: ['guide'],
      startedAt: 1, updatedAt: 2, completedAt: null, legacyConfigured: false,
    }))

    await mount('/setup')

    expect(document.querySelector('h1')?.textContent).toBe('Make Kinora yours')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({
      status: 'in_progress', path: 'advanced', step: 'appearance', interests: ['tv'],
      completedSteps: ['channels'], unresolvedRequirements: ['guide'],
    })
  })

  it('previews the selected Studio path and interests from the real setup workflow', async () => {
    await mount('/setup')
    await click('Advanced Setup')

    const preview = document.querySelector<HTMLElement>('.setup-preview-plan')
    expect(preview?.textContent).toContain('Appearance and accessibility')
    expect(document.querySelector('.setup-studio-compact-preview summary')?.textContent).toBe('Setup plan details')

    await click('Easy Setup')
    await click('Live TV')

    expect(preview?.textContent).toContain('Live TV sources')
    expect(preview?.textContent).toContain('TV guide')
    expect(preview?.textContent).toContain('Artwork and privacy')
    expect(preview?.textContent).toContain('Appearance and accessibility')
  })

  it('rebuilds the workflow when changing from Advanced to Easy Setup', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'paused', path: 'advanced', step: 'welcome', interests: ['tv'],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    await mount('/setup')
    await click('Easy Setup')

    const record = JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')
    expect(record).toMatchObject({ path: 'easy', step: 'channels' })
    expect(document.querySelector('.setup-checklist')?.textContent).toContain('Appearance and accessibility')
    expect(document.querySelector('.setup-checklist')?.textContent).not.toContain('Devices and controls')
  })

  it('takes the Studio Finish navigation to configuration review', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'advanced', interests: [],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    await mount('/setup')
    await click('Finish')
    expect(text()).toContain('Setup review')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').status).toBe('in_progress')
  })

  it.each([
    ['Detailed guided tour', 'first-run'],
    ['Quick orientation', 'first-run-quick'],
  ])('offers %s from the setup review', async (label, tourId) => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'advanced', interests: ['podcasts'],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    const onStartTour = vi.fn()
    window.addEventListener('kinora:start-tour', onStartTour)
    await mount('/setup')
    await click('Finish')
    await click(label)

    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').status).toBe('completed')
    expect(onStartTour).toHaveBeenCalledTimes(1)
    expect(onStartTour).toHaveBeenCalledWith(expect.objectContaining({ detail: expect.objectContaining({ tourId }) }))
    window.removeEventListener('kinora:start-tour', onStartTour)
  })

  it('saves the Studio checkpoint before leaving for Home', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'advanced', interests: ['tv'],
      completedSteps: [], pendingOperations: ['guide-previous-session'], unresolvedRequirements: [],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    await mount('/setup')
    expect(document.querySelector('[aria-label="TV guide: Review needed. Open this step and highlight its next action."]')).not.toBeNull()
    for (const preview of document.querySelectorAll('.setup-preview-plan')) {
      const guideRow = [...preview.querySelectorAll('li')].find((item) => item.querySelector('span')?.textContent === 'TV guide')
      expect(guideRow?.querySelector('small')?.textContent).toBe('Review needed')
    }
    expect(document.querySelectorAll('.setup-preview-plan')).toHaveLength(1)
    expect(document.querySelector('.setup-studio-compact-preview')?.textContent).toContain('Path: Advanced Setup')
    expect(document.querySelector('.setup-studio-compact-preview')?.textContent).toContain('The checklist above shows your selected steps')
    expect(document.querySelector('.setup-studio-compact-preview .setup-preview-plan')).toBeNull()
    await click('Save and leave')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').status).toBe('paused')
    expect(text()).toContain('Connect a Live TV source')
    expect(text()).toContain('Setup checklist')
    expect(text()).toContain('Review and finish')
    expect(text()).toContain('Review saved sources; re-enter the address if it was not added.')
    await click('TV guide')
    expect(document.querySelector('h1')?.textContent).toBe('Electronic Programme Guide (EPG)')
    expect(text()).toContain('Review saved sources; re-enter the address if it was not added.')
    expect(native.fetchGuide).not.toHaveBeenCalled()
  })

  it('does not launch step guidance when the Home checklist checkpoint is refused', async () => {
    const key = 'kinora.onboarding.v2'
    localStorage.setItem(key, JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'advanced', interests: ['tv'],
      completedSteps: ['channels'], pendingOperations: [], unresolvedRequirements: [],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    await mount('/setup')
    await click('Save and leave')
    const before = localStorage.getItem(key)
    const original = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
      if (name === key && JSON.parse(value).step === 'guide') throw new DOMException('Fixture refusal', 'QuotaExceededError')
      original(name, value)
    })
    const tour = vi.fn()
    window.addEventListener('kinora:start-tour', tour)
    try {
      const guide = document.querySelector<HTMLButtonElement>('.setup-checklist--home [aria-label^="TV guide:"]')!
      expect(guide).not.toBeNull()
      await act(async () => { guide.click() })
      await settle()
      expect(localStorage.getItem(key)).toBe(before)
      expect(text()).toContain('Retry saving progress')
      expect(tour).not.toHaveBeenCalled()
    } finally {
      write.mockRestore()
      window.removeEventListener('kinora:start-tour', tour)
    }
  })

  it('writes the selected Studio checklist step exactly once before launching guidance', async () => {
    const key = 'kinora.onboarding.v2'
    localStorage.setItem(key, JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'advanced', interests: ['tv'],
      completedSteps: ['channels'], pendingOperations: [], unresolvedRequirements: [],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    await mount('/setup')
    const write = vi.spyOn(localStorage, 'setItem')
    const tour = vi.fn()
    window.addEventListener('kinora:start-tour', tour)
    try {
      const guide = document.querySelector<HTMLButtonElement>('.setup-checklist--studio [aria-label^="TV guide:"]')!
      expect(guide).not.toBeNull()
      await act(async () => { guide.click() })
      await settle()
      expect(write.mock.calls.filter(([name, value]) => name === key && JSON.parse(value).step === 'guide')).toHaveLength(1)
      expect(tour).toHaveBeenCalledTimes(1)
      expect(document.querySelector('h1')?.textContent).toBe('Electronic Programme Guide (EPG)')
    } finally {
      write.mockRestore()
      window.removeEventListener('kinora:start-tour', tour)
    }
  })

  it('keeps source form drafts across Save and leave without persisting credential URLs', async () => {
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await setInput('input[placeholder*="channels.m3u"]', 'https://lists.example.com/channels.m3u?token=private-draft')
    await setInput('input[placeholder="My Live TV"]', 'Household TV')
    await click('Skip this step')
    await setInput('input[placeholder="https://example.com/epg.xml.gz"]', 'https://guides.example.com/epg.xml?token=guide-draft')

    await click('Save and leave')
    expect(localStorage.getItem('kinora.onboarding.v2')).not.toContain('private-draft')
    expect(localStorage.getItem('kinora.onboarding.v2')).not.toContain('guide-draft')
    expect(localStorage.getItem('kinora.onboarding.v2')).not.toContain('lists.example.com')
    expect(localStorage.getItem('kinora.onboarding.v2')).not.toContain('guides.example.com')
    expect(document.querySelector('[aria-label="TV guide: Paused. Open this step and highlight its next action."]')).not.toBeNull()
    await click('Resume setup')

    expect(text()).toContain('Electronic Programme Guide (EPG)')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').status).toBe('in_progress')
    expect((document.querySelector('input[placeholder="https://example.com/epg.xml.gz"]') as HTMLInputElement).value)
      .toBe('https://guides.example.com/epg.xml?token=guide-draft')

    await click('Back')
    expect((document.querySelector('input[placeholder*="channels.m3u"]') as HTMLInputElement).value)
      .toBe('https://lists.example.com/channels.m3u?token=private-draft')
    expect((document.querySelector('input[placeholder="My Live TV"]') as HTMLInputElement).value)
      .toBe('Household TV')
  })

  it('keeps in-session drafts with their profile when switching away and back', async () => {
    await mount('/setup', true)
    const primaryId = profileControls!.activeProfile.id
    await click('TV')
    await click('Easy Setup')
    await setInput('input[placeholder*="channels.m3u"]', 'https://lists.example.com/channels.m3u?token=primary-only')

    let otherProfileId = ''
    await act(async () => { otherProfileId = profileControls!.addProfile('Household 2').id })
    await act(async () => { profileControls!.switchProfile(otherProfileId) })
    await settle()
    expect(document.querySelector('h1')?.textContent).toBe('Welcome to Kinora')
    expect(document.querySelector('input[placeholder*="channels.m3u"]')).toBeNull()

    await act(async () => { profileControls!.switchProfile(primaryId) })
    await settle()
    expect((document.querySelector('input[placeholder*="channels.m3u"]') as HTMLInputElement).value)
      .toBe('https://lists.example.com/channels.m3u?token=primary-only')
    expect(localStorage.getItem('kinora.onboarding.v2')).not.toContain('primary-only')
  })

  it.each([
    ['Cancel setup', 'cancelled'],
    ['Set up later', 'deferred'],
    ['Go to Home', 'completed'],
    ['Save and leave', 'paused'],
    ['Reset setup progress', 'not_started'],
    ['Retry reset', 'not_started'],
  ] as const)('retires only the current private draft after confirmed recovery of %s', async (action, status) => {
    seedProfileRegistryFixture('second')
    await mount('/setup', true, true)
    const key = 'kinora.onboarding.v2'
    const input = 'input[placeholder*="channels.m3u"]'
    const draft = () => document.querySelector('[data-setup-draft]')?.getAttribute('data-setup-draft')
    const enter = async (owner: string) => {
      await click('TV')
      await click('Easy Setup')
      await setInput(input, `https://fixture.invalid/channels.m3u?draft=${owner}`)
      expect(draft()).toBe('present')
    }
    const switchTo = async (id: string) => {
      await act(async () => { profileControls!.switchProfile(id) })
      await settle()
      expect(profileControls!.activeProfile.id).toBe(id)
    }
    if (status === 'cancelled') {
      await switchTo('second')
      await enter('second')
      await switchTo('default')
      expect(draft()).toBe('empty')
    }
    await enter('default')
    if (status === 'deferred') await click('Back')
    if (status === 'completed') {
      await click('Skip this step')
      await click('Skip guide')
      await click('Continue setup')
      await click('Continue without configuring')
    }
    const before = localStorage.getItem(key)
    const write = localStorage.setItem.bind(localStorage)
    let silent = false
    const refusal = vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
      if (name !== key) return write(name, value)
      if (!silent) throw new Error('Fixture storage unavailable')
    })
    try {
      await click(status === 'not_started' ? 'Cancel setup' : action)
      expect(text()).toContain('Setup needs attention')
      expect(draft()).toBe('present')
      if (action === 'Retry reset') await click('Reset setup progress')
      // Retain the ordinary thrown refusal for terminal cases so the
      // original implementation reaches the stale-draft assertion.
      silent = status === 'paused' || action === 'Retry reset'
      await click('Retry saving progress')
      expect(text()).toContain('Setup needs attention')
      expect(localStorage.getItem(key)).toBe(before)
      expect(draft()).toBe('present')
    } finally {
      refusal.mockRestore()
    }
    await click(action === 'Reset setup progress' ? action : 'Retry saving progress')
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ status, persistence: 'durable' })
    expect(localStorage.getItem(key)).not.toContain('fixture.invalid')
    expect(draft()).toBe(status === 'paused' ? 'present' : 'empty')
    if (status === 'cancelled' || status === 'paused') {
      expect(document.querySelector<HTMLInputElement>(input)!.value).toBe(status === 'paused' ? 'https://fixture.invalid/channels.m3u?draft=default' : '')
    }
    if (status === 'cancelled') {
      await switchTo('second')
      expect(document.querySelector<HTMLInputElement>(input)!.value).toBe('https://fixture.invalid/channels.m3u?draft=second')
      expect(localStorage.getItem(key + '.second')).not.toContain('fixture.invalid')
    }
  })

  it.each([
    ['Cancel setup', 'cancelled', 'ignored write'],
    ['Cancel setup', 'cancelled', 'denied readback'],
    ['Save and leave', 'paused', 'ignored write'],
    ['Save and leave', 'paused', 'denied readback'],
  ] as const)('keeps Setup and its draft on an unconfirmed first %s (%s, %s)', async (action, status, failure) => {
    await mount('/setup', true, true)
    await click('TV')
    await click('Easy Setup')
    const input = 'input[placeholder*="channels.m3u"]'
    const url = 'https://fixture.invalid/channels.m3u?draft=first'
    await setInput(input, url)
    const key = 'kinora.onboarding.v2'
    const draft = () => document.querySelector('[data-setup-draft]')?.getAttribute('data-setup-draft')
    const read = localStorage.getItem.bind(localStorage)
    const write = localStorage.setItem.bind(localStorage)
    const before = read(key)
    expect(JSON.parse(before!).status).toBe('in_progress')
    expect(draft()).toBe('present')
    let attempted = false
    let checked = false
    const writer = vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
      if (name !== key) return write(name, value)
      attempted = true
      if (failure === 'denied readback') write(name, value)
    })
    const reader = vi.spyOn(localStorage, 'getItem').mockImplementation((name) => {
      if (name === key && attempted) {
        checked = true
        if (failure === 'denied readback') throw new Error('Fixture checkpoint unavailable')
      }
      return read(name)
    })
    try {
      await click(action)
      expect(attempted).toBe(true)
      expect(checked).toBe(true)
      expect(document.querySelector('#setup-recovery-title')?.textContent).toBe('Setup needs attention')
      expect(draft()).toBe('present')
      if (failure === 'ignored write') expect(read(key)).toBe(before)
      else expect(JSON.parse(read(key)!).status).toBe(status)
      expect(read(key)).not.toContain('fixture.invalid')
    } finally {
      reader.mockRestore()
      writer.mockRestore()
    }
    await click('Retry saving progress')
    expect(document.querySelector('#setup-recovery-title')).toBeNull()
    expect(JSON.parse(read(key)!)).toMatchObject({ status, persistence: 'durable', recoveryIssue: null })
    expect(read(key)).not.toContain('fixture.invalid')
    expect(draft()).toBe(status === 'paused' ? 'present' : 'empty')
    expect(document.querySelector<HTMLInputElement>(input)!.value).toBe(status === 'paused' ? url : '')
  })

  it('stays in Setup recovery when saving before leave fails', async () => {
    await mount('/setup')
    await click('Easy Setup')
    const originalSetItem = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(function (key, value) {
      if (key === 'kinora.onboarding.v2') throw new Error('storage unavailable')
      return originalSetItem(key, value)
    })

    try {
      await click('Save and leave')
      expect(text()).toContain('Setup needs attention')
      expect(text()).not.toContain('Connect a Live TV source')
      expect(document.activeElement).toBe(document.querySelector('#setup-recovery-title'))
    } finally {
      write.mockRestore()
    }

    await click('Retry saving progress')
    expect(document.activeElement?.textContent).toBe('Make Kinora yours')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ status: 'paused', step: 'appearance' })
  }, 15_000)

  it.each(['Retry saving progress', 'Reset setup progress'])('explains a changed migration checkpoint on %s without offering to overwrite it', async (action) => {
    const key = 'kinora.onboarding.v2'
    localStorage.setItem('kinora.setup.v1', '{"done":true}')
    const write = localStorage.setItem.bind(localStorage)
    const dropped = vi.spyOn(localStorage, 'setItem').mockImplementation((name, raw) => {
      if (name !== key) write(name, raw)
    })
    try {
      await mount('/setup')
      expect(text()).toContain('Retry saving progress')
    } finally { dropped.mockRestore() }
    const newer = JSON.stringify({version:2, status:'paused', path:'easy', step:'guide'})
    localStorage.setItem(key, newer)
    await click(action)
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Setup progress changed elsewhere')
    expect(text()).not.toContain('Retry saving progress')
    expect(text()).not.toContain('Reset setup progress')
    expect(localStorage.getItem(key)).toBe(newer)
  })

  it.each(['Retry saving progress', 'Reset setup progress', 'repaired record'])('does not overwrite a newer checkpoint on %s after recovery opens', async (action) => {
    const key = 'kinora.onboarding.v2'
    if (action === 'repaired record') localStorage.setItem(key, '{corrupt')
    await mount('/setup')
    if (action !== 'repaired record') {
      const write = localStorage.setItem.bind(localStorage)
      const blocked = vi.spyOn(localStorage, 'setItem').mockImplementation((name, raw) => {
        if (name !== key) write(name, raw)
      })
      try { await click('Set up later') } finally { blocked.mockRestore() }
      expect(text()).toContain('Retry saving progress')
    }
    const newer = JSON.stringify({version:2, status:'paused', path:'advanced', step:'books'})
    localStorage.setItem(key, newer)
    await click(action === 'repaired record' ? 'Reset setup progress' : action)
    expect(localStorage.getItem(key)).toBe(newer)
    expect(text()).toContain('Setup progress changed elsewhere')
    expect(text()).not.toContain('Reset setup progress')
  })

  it('stays in Setup recovery when deferring Setup fails', async () => {
    await mount('/setup')
    const originalSetItem = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(function (key, value) {
      if (key === 'kinora.onboarding.v2') throw new Error('storage unavailable')
      return originalSetItem(key, value)
    })

    try {
      await click('Set up later')
      expect(text()).toContain('Setup needs attention')
    } finally {
      write.mockRestore()
    }
  })

  it('keeps a setup destination open when saving the checkpoint fails', async () => {
    await mount('/setup')
    await click('Music & Radio')
    await click('Easy Setup')
    const originalSetItem = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(function (key, value) {
      if (key === 'kinora.onboarding.v2') throw new Error('storage unavailable')
      return originalSetItem(key, value)
    })

    try {
      await click('Choose a music catalogue or archive')
      expect(text()).toContain('Setup needs attention')
      expect(text()).not.toContain('Music Discovery & Archives')
    } finally {
      write.mockRestore()
    }
  })

  it('shows a status-aware checklist that jumps to and highlights a chosen step', async () => {
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    const checklist = document.querySelector<HTMLElement>('.setup-checklist')
    expect(checklist).not.toBeNull()
    expect(checklist?.textContent).toContain('Live TV sources')
    expect(checklist?.textContent).toContain('TV guide')

    await click('TV guide')
    expect(text()).toContain('Electronic Programme Guide')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').step).toBe('guide')
    expect(document.querySelector('[data-tour="setup-current-action"]')).not.toBeNull()
  })

  it('pauses setup when leaving to manage source indexes', async () => {
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await click('Manage source indexes in Discovery')

    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').status).toBe('paused')
  })

  it('shows an error alert when a playlist fetch fails and keeps the step usable', async () => {
    native.fetchPlaylist.mockRejectedValueOnce(new Error('offline'))
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await setInput('input[placeholder*="channels.m3u"]', 'https://lists.example.com/my-tv.m3u')
    await click('Add Playlist')
    expect(document.querySelector('[role="alert"]')).not.toBeNull()
    await click('Add Playlist')
    expect(text()).toContain('Added Sources (1)')
  })

  it('publishes a direct Setup playlist only after save acknowledgement and keeps unrelated edits', async () => {
    const address = 'https://lists.example.com/owned.m3u'
    const name = 'New Owned'
    let finishSave: ((success: boolean) => void) | undefined
    const snapshots: Array<Array<{ name: string; url: string | null }>> = []
    native.saveSources.mockImplementation((draft) => {
      snapshots.push(draft.sources.map(({ name, url }: { name: string; url: string | null }) => ({ name, url })))
      if (!finishSave && draft.sources.some((source: { url: string | null }) => source.url === address) &&
        snapshots.filter((sources) => sources.some((source) => source.url === address)).length <= 2) {
        return new Promise<void>((resolve, reject) => {
          finishSave = (success) => { finishSave = undefined; if (success) resolve(); else reject(new Error('fixture save refused')) }
        })
      }
      return Promise.resolve()
    })
    await mount('/setup', false, true)
    await click('TV')
    await click('Easy Setup')
    const playlistInput = 'input[placeholder*="channels.m3u"]'
    const nameInput = 'input[placeholder="My Live TV"]'
    await setInput(playlistInput, address)
    await setInput(nameInput, name)
    await click('Add Playlist')
    expect(finishSave).toBeTypeOf('function')
    expect(native.saveSources.mock.calls.at(-1)).toEqual([expect.objectContaining({sources:[expect.objectContaining({url:address})]}),undefined,true,expect.objectContaining({sources:expect.any(Array),guides:expect.any(Array),mappings:expect.any(Array)})])
    expect(text()).not.toContain('Playlist - New Owned')
    expect(document.querySelector<HTMLInputElement>(playlistInput)?.value).toBe(address)
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe(name)
    await act(async () => finishSave!(false))
    await settle()
    expect(text()).toContain('Kinora read the playlist but could not save it')
    expect(text()).not.toContain('Playlist - New Owned')
    expect(document.querySelector<HTMLInputElement>(playlistInput)?.value).toBe(address)
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe(name)

    await click('Add Playlist')
    expect(finishSave).toBeTypeOf('function')
    await click('Fixture add unrelated playlist')
    expect(text()).toContain('Concurrent Owned')
    expect(text()).not.toContain('Playlist - New Owned')
    await act(async () => finishSave!(true))
    await settle()
    expect(text()).toContain('Playlist - New Owned')
    expect(text()).toContain('Concurrent Owned')
    expect(document.querySelector<HTMLInputElement>(playlistInput)?.value).toBe('')
    expect(document.querySelector<HTMLInputElement>(nameInput)?.value).toBe('')
    expect(snapshots.filter((sources) => sources.some((source) => source.url === address))).toEqual([
      [{ name: 'Playlist - New Owned', url: address }],
      [{ name: 'Playlist - New Owned', url: address }],
      [{ name: 'Concurrent Owned', url: null }, { name: 'Playlist - New Owned', url: address }],
    ])
    expect(native.fetchPlaylist).toHaveBeenCalledTimes(2)
  })

  it('names XMLTV in the browser guide refusal and retains the unsaved draft', async () => {
    native.fetchGuide.mockResolvedValueOnce(null)
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await click('Skip this step')
    const address = 'https://guides.example.com/epg.xml.gz'
    await setInput('input[placeholder="https://example.com/epg.xml.gz"]', address)
    await click('Add XMLTV Guide')
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Importing XMLTV guides needs the Kinora desktop app. This browser preview cannot fetch or read XMLTV guides.')
    expect((document.querySelector('input[placeholder="https://example.com/epg.xml.gz"]') as HTMLInputElement).value).toBe(address)
    expect(document.querySelector('h1')?.textContent).toBe('Electronic Programme Guide (EPG)')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').pendingOperations).toEqual([])
    expect(native.saveSources.mock.calls.every(([saved]) => !saved?.guides?.length)).toBe(true)
  })

  it('keeps a missing file cache distinct from an empty published guide', async () => {
    native.loadSources.mockResolvedValueOnce({
      sources: [], mappings: [], notice: null,
      guides: [{ id: 'gd-offline', name: 'Offline', origin: 'file', url: null, label: 'offline.xml', addedAt: 1, lastSuccess: 1, playlists: [] }],
    })
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await click('Skip this step')
    expect(text()).toContain('Offline (Listings unavailable)')
    expect(text()).not.toContain('0 programmes listed')
    native.fetchGuide.mockResolvedValueOnce({
      publication: 'b'.repeat(32), channels: 1, programmes: 0, first: null, last: null, fetchedAt: 1, skipped: 0, duplicates: 0, warnings: [],
    })
    await setInput('input[placeholder*="epg.xml.gz"]', 'https://guide.example/guide.xml')
    await click('Add XMLTV Guide')
    await click('Back')
    expect(text()).toContain('Custom Guide (No programmes listed)')
    expect(text()).toContain('Offline (Listings unavailable)')
  })

  it('keeps the address and asks for a new read when the native preview changed before save', async () => {
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await click('Skip this step')
    const address = 'https://guide.example/guide.xml'
    const field = 'input[placeholder*="epg.xml.gz"]'
    await setInput(field, address)
    native.saveSources.mockRejectedValueOnce(new IngestError('cancelled', 'Retired preview'))
    await click('Add XMLTV Guide')
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('guide changed')
    expect((document.querySelector(field) as HTMLInputElement).value).toBe(address)
    expect(native.removeGuide).toHaveBeenCalledExactlyOnceWith(native.fetchGuide.mock.calls.at(-1)![0], 'a'.repeat(32))
    await click('Add XMLTV Guide')
    expect(document.querySelector('h1')?.textContent).toBe('Logos & Artwork Privacy')
  })

  it('keeps Setup guide step and cache pending until checked acknowledgement; safely refused cache is retired before retry', async () => {
    await mount('/setup')
    await click('TV');await click('Easy Setup');await click('Skip this step')
    const field='input[placeholder="https://example.com/epg.xml.gz"]'
    const address='https://guides.example.com/epg.xml.gz'
    await setInput(field,address)
    let reject!: (error:Error)=>void
    native.saveSources.mockReturnValueOnce(new Promise<void>((_resolve,fail)=>{reject=fail}))
    await click('Add XMLTV Guide')
    const [first]=native.fetchGuide.mock.calls.at(-1)!
    expect(document.querySelector('h1')?.textContent).toBe('Electronic Programme Guide (EPG)')
    expect((document.querySelector(field) as HTMLInputElement).value).toBe(address)
    expect(native.removeGuide.mock.calls.some(([target])=>target===first)).toBe(false)
    expect(native.saveSources.mock.calls.at(-1)).toEqual([expect.objectContaining({guides:[expect.objectContaining({id:first,url:address})]}),undefined,true,expect.objectContaining({sources:expect.any(Array),guides:expect.any(Array),mappings:expect.any(Array)}),{id:first,publication:'a'.repeat(32)}])
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2')??'{}').completedSteps).not.toContain('guide')
    native.loadSources.mockResolvedValueOnce({...native.saveSources.mock.calls.at(-1)![3],notice:null})
    await act(async()=>reject(new Error('Authored storage refusal')));await settle()
    expect(text()).toContain('Kinora read the guide but could not save it')
    expect((document.querySelector(field) as HTMLInputElement).value).toBe(address)
    expect(native.removeGuide).toHaveBeenCalledExactlyOnceWith(first,'a'.repeat(32))
    let accept!: ()=>void
    native.saveSources.mockReturnValueOnce(new Promise<void>(resolve=>{accept=resolve}))
    await click('Add XMLTV Guide')
    const [second]=native.fetchGuide.mock.calls.at(-1)!
    expect(second).not.toBe(first)
    expect(native.removeGuide.mock.calls.some(([target])=>target===second)).toBe(false)
    expect(document.querySelector('h1')?.textContent).toBe('Electronic Programme Guide (EPG)')
    await act(async()=>accept());await settle()
    expect(document.querySelector('h1')?.textContent).toBe('Logos & Artwork Privacy')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2')??'{}').completedSteps).toContain('guide')
    expect(native.removeGuide.mock.calls.some(([target])=>target===second)).toBe(false)
  })

  it('keeps a failed guide address available for retry and advances only after a successful read and save', async () => {
    native.fetchGuide.mockRejectedValueOnce(new Error('offline'))
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await click('Skip this step')
    await setInput('input[placeholder="https://example.com/epg.xml.gz"]', 'https://guides.example.com/epg.xml.gz')

    await click('Add XMLTV Guide')

    expect(document.querySelector('[role="alert"]')).not.toBeNull()
    expect((document.querySelector('input[placeholder="https://example.com/epg.xml.gz"]') as HTMLInputElement).value)
      .toBe('https://guides.example.com/epg.xml.gz')
    expect(document.querySelector('h1')?.textContent).toBe('Electronic Programme Guide (EPG)')

    await click('Add XMLTV Guide')

    expect(native.fetchGuide).toHaveBeenCalledTimes(2)
    expect(document.querySelector('h1')?.textContent).toBe('Logos & Artwork Privacy')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').pendingOperations).toEqual([])
  })

  it('saves only the selected Artwork privacy preference, preserves newer peers and refuses false completion', async () => {
    const metadataKey = 'kinora.metadataConfig.v1'
    const prefsKey = 'kinora.prefs.v2'
    localStorage.setItem(metadataKey, JSON.stringify({ autoEnrichEpg: false, tvmazeEnabled: false, language: 'en' }))
    localStorage.setItem(prefsKey, JSON.stringify({ guideArt: true, showArtworkBackgrounds: true, keepHistory: false }))
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'easy', step: 'artwork', interests: ['tv'],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    await mount('/setup')
    expect(document.querySelector('h1')?.textContent).toBe('Logos & Artwork Privacy')
    const toggle = (label: string) => document.querySelector<HTMLButtonElement>(`button[role="switch"][aria-label="${label}"]`)!
    const activate = async (label: string) => {
      await act(async () => toggle(label).click())
      await settle()
    }
    const next = () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent?.includes('Continue setup'))!
    const newestPublic = { autoEnrichEpg: false, tvmazeEnabled: true, language: 'fr', seriesProviderPriority: ['tvmaze', 'tmdb', 'tvdb'] }
    // Independent metadata owner changed sibling settings after Setup mounted.
    localStorage.setItem(metadataKey, JSON.stringify(newestPublic))
    native.saveMetadataCredentialsVault.mockClear()
    const original = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation((key, val) => {
      if (key === prefsKey || key === metadataKey) throw new DOMException('Fixture refusal', 'QuotaExceededError')
      original(key, val)
    })
    const previousPrefs = localStorage.getItem(prefsKey)
    try {
      await activate('Show Programme Artwork')
      await activate('Cinematic Artwork Backgrounds')
      await activate('Open Metadata Enrichment')
      expect(localStorage.getItem(prefsKey)).toBe(previousPrefs)
      expect(JSON.parse(localStorage.getItem(metadataKey)!)).toEqual(newestPublic)
      expect(toggle('Show Programme Artwork').getAttribute('aria-checked')).toBe('true')
      expect(toggle('Cinematic Artwork Backgrounds').getAttribute('aria-checked')).toBe('true')
      expect(toggle('Open Metadata Enrichment').getAttribute('aria-checked')).toBe('false')
      expect(next().disabled).toBe(true)
      expect(text()).toContain('could not save your programme artwork setting')
      expect(text()).toContain('could not save your cinematic artwork setting')
      expect(text()).toContain('could not save your metadata enrichment preference')
      await click('Continue setup')
      expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2')!)).toMatchObject({ step: 'artwork' })
    } finally { write.mockRestore() }
    await activate('Show Programme Artwork')
    expect(next().disabled).toBe(true) // the other refused writes remain unresolved
    await activate('Cinematic Artwork Backgrounds')
    expect(next().disabled).toBe(true)
    await activate('Open Metadata Enrichment')
    expect(next().disabled).toBe(false)
    expect(JSON.parse(localStorage.getItem(prefsKey)!)).toMatchObject({ guideArt: false, showArtworkBackgrounds: false, keepHistory: false })
    expect(JSON.parse(localStorage.getItem(metadataKey)!)).toEqual({ ...newestPublic, autoEnrichEpg: true })
    expect(native.saveMetadataCredentialsVault).not.toHaveBeenCalled()
    await click('Continue setup')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2')!)).toMatchObject({ step: 'appearance' })
  })

  it('recovers the Setup screen after progress persistence fails', async () => {
    await mount('/setup')
    const originalSetItem = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(function (key, value) {
      if (key === 'kinora.onboarding.v2') throw new Error('storage unavailable')
      return originalSetItem(key, value)
    })

    try {
      await click('Easy Setup')
      expect(text()).toContain('Setup needs attention')
      expect(text()).toContain('Your changes are still available in this session')
    } finally {
      write.mockRestore()
    }

    await click('Retry saving progress')
    expect(text()).toContain('Appearance and accessibility')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ status: 'in_progress', path: 'easy', step: 'appearance' })
  }, 15_000)

  it('continues into the app from setup recovery without replacing the unreadable record', async () => {
    localStorage.setItem('kinora.onboarding.v2', '{damaged')
    await mount('/setup')

    expect(text()).toContain('Setup needs attention')
    expect(document.querySelector('.setup-recovery .setup-actions button')?.textContent).toBe('Continue this session')
    expect(document.querySelector('#setup-reset-scope')?.textContent).toContain('does not delete media')
    await click('Continue this session')

    expect(text()).not.toContain('Setup needs attention')
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe('{damaged')
  })

  it('sample data is a choice, labelled, and opens a sample title', async () => {
    await mount('/setup')
    await click('Explore sample content')
    await click('Low Orbit')
    expect(text()).toContain('Sample title route')
    expect(text()).not.toContain('Welcome to Kinora')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').status).toBe('deferred')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}').demoMode).toBe(true)
    expect(JSON.parse(localStorage.getItem('kinora.library.v2') ?? '{}').favourites).toEqual([])
  })

  it('opens sample content from within the Advanced Studio, not ordinary Home', async () => {
    await mount('/setup')
    await click('TV')
    await click('Advanced Setup')
    await click('Continue setup')
    await setInput('input[placeholder*="channels.m3u"]', 'https://sample-draft.invalid/owned.m3u')
    await setInput('input[placeholder="My Live TV"]', 'Unsubmitted local draft')
    await click('Back')
    expect(text()).toContain('Spatial Configuration Studio')
    const checkpoint = localStorage.getItem('kinora.onboarding.v2')
    await click('Explore sample content')
    expect(localStorage.getItem('kinora.onboarding.v2')).toBe(checkpoint)
    await click('The Ninth Ward')
    expect(text()).toContain('Sample series route')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({
      status: 'paused', step: 'advanced', path: 'advanced', interests: ['tv'],
    })
    expect(localStorage.getItem('kinora.onboarding.v2')).not.toContain('sample-draft.invalid')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}').demoMode).toBe(true)
    expect(JSON.parse(localStorage.getItem('kinora.library.v2') ?? '{}').favourites).toEqual([])
    await click('Resume setup')
    expect(text()).toContain('Spatial Configuration Studio')
    await click('Continue setup')
    expect((document.querySelector('input[placeholder*="channels.m3u"]') as HTMLInputElement).value)
      .toBe('https://sample-draft.invalid/owned.m3u')
    expect((document.querySelector('input[placeholder="My Live TV"]') as HTMLInputElement).value)
      .toBe('Unsubmitted local draft')
  })

  it('offers appearance, household and device settings when no media interest is selected', async () => {
    await mount('/setup')
    await click('Easy Setup')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ path: 'easy', step: 'appearance' })
    expect(text()).toContain('Appearance and accessibility')
    await click('Continue without configuring')
    expect(text()).toContain('Profiles and household')
    await click('Continue without configuring')
    expect(text()).toContain('Devices and controls')
    await click('Continue without configuring')
    expect(text()).toContain('Setup review')
  }, 15_000)

  it('keeps music and radio as separate downstream configuration steps', async () => {
    await mount('/setup')
    await click('Music & Radio')
    await click('Easy Setup')
    expect(text()).toContain('Music')
    await click('Choose a music catalogue or archive')
    expect(text()).toContain('Music Discovery & Archives')
    expect(text()).toContain('Return to setup')
    await click('Return to setup')
    expect(text()).toContain('I have finished this step')
    await click('I have finished this step')
    expect(text()).toContain('Radio')
    await click('Browse radio stations')
    expect(text()).toContain('Internet Radio & Broadcasters')
    expect(text()).toContain('Return to setup')
    await click('Return to setup')
    expect(text()).toContain('I have finished this step')
    await click('I have finished this step')
    expect(document.querySelector('h1')?.textContent).toBe('Make Kinora yours')
    await click('Continue without configuring')
    expect(document.querySelector('h1')?.textContent).toBe('Setup review')
  })

  it('cancels the current journey without recording successful completion', async () => {
    await mount('/setup')
    await click('TV')
    await click('Easy Setup')
    await click('Cancel setup')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}')).toMatchObject({ status: 'cancelled', path: 'easy', step: 'channels', completedAt: null })
  })

  it('previews, reverts, and applies Make Kinora Yours appearance settings to the active profile', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'appearance', interests: [],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    await mount('/setup', false, false, 1)
    expect(text()).toContain('Make Kinora yours')

    // Live preview Classic without persisting yet
    await click('Kinora Classic', 1)
    expect(document.documentElement.dataset.materialStyle).toBe('solid')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}').material?.preset).not.toBe('matte')

    // Revert restores Spatial Glass preview
    await click('Revert preview', 1)
    expect(document.documentElement.dataset.materialStyle).toBe('optical')

    // Choose Classic + Teal accent and apply atomically to this profile
    await click('Kinora Classic', 1)
    const tealSwatch = document.querySelector<HTMLButtonElement>('button[aria-label="Accent teal"]')
    expect(tealSwatch).not.toBeNull()
    await act(async () => { tealSwatch!.click() })
    await settle(1)
    await click('Apply to this profile & Continue', 1)

    const savedPrefs = JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}')
    expect(savedPrefs.accent).toBe('teal')
    expect(savedPrefs.material?.preset).toBe('matte')
    expect(document.documentElement.dataset.materialStyle).toBe('solid')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').completedSteps).toContain('appearance')
  }, 20_000)

  it('keeps an unsaved appearance draft on system media changes before restoring saved ownership', async () => {
    const originalMatchMedia = window.matchMedia.bind(window)
    const forced = Object.assign(new EventTarget(), { matches: false })
    const media = vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
      query === '(forced-colors: active)' ? forced as unknown as MediaQueryList : originalMatchMedia(query))
    const prefs = JSON.stringify({ theme: 'dark', themeMode: 'dark', accent: 'red' })
    localStorage.setItem('kinora.prefs.v2', prefs)
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'appearance', interests: [],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    const html = document.documentElement
    // Represent the application's later persisted-token subscriber. The real
    // root subscriber/event interaction is also exercised in the browser.
    const persistedSubscriber = () => {
      html.dataset.materialStyle = 'optical'
      html.style.setProperty('--accent', '#e50d24')
    }
    try {
      await mount('/setup', false, false, 1)
      await click('Kinora Classic', 1)
      await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Accent green"]')!.click())
      await settle(1)
      expect(html.dataset.materialStyle).toBe('solid')
      expect(html.style.getPropertyValue('--accent')).toBe('#22c55e')
      forced.addEventListener('change', persistedSubscriber)
      for (const active of [true, false]) {
        await act(async () => {
          forced.matches = active
          forced.dispatchEvent(new Event('change'))
          await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
        })
        expect(html.dataset.materialStyle).toBe('solid')
        expect(html.style.getPropertyValue('--accent')).toBe('#22c55e')
        expect(localStorage.getItem('kinora.prefs.v2')).toBe(prefs)
      }
      await click('Revert preview', 1)
      expect(html.dataset.materialStyle).toBe('optical')
      expect(localStorage.getItem('kinora.prefs.v2')).toBe(prefs)
    } finally {
      forced.removeEventListener('change', persistedSubscriber)
      media.mockRestore()
    }
  }, 20_000)

  it('reports a blocked gamepad check separately from an empty result and recovers without an extra probe', async () => {
    const old = Object.getOwnPropertyDescriptor(navigator, 'getGamepads')
    const getPads = vi.fn().mockImplementationOnce(() => { throw new DOMException('private detail', 'SecurityError') })
      .mockReturnValueOnce([]).mockReturnValueOnce([{ connected: true, index: 0, id: 'Xbox', axes: [], buttons: [] }])
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: getPads })
    const controller = new GamepadController({ onAction: vi.fn() })
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'devices', interests: [],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    try {
      controller.syncConnectedSnapshot()
      await mount('/setup')
      expect(getPads).toHaveBeenCalledTimes(1)
      expect(text()).toContain('Controller detection could not be checked')
      expect(text()).not.toMatch(/private detail|has not detected a controller/)
      act(() => { controller.syncConnectedSnapshot() })
      expect(text()).toContain('has not detected a controller')
      act(() => { controller.syncConnectedSnapshot() })
      expect(text()).toContain('1 controller detected')
      expect(getPads).toHaveBeenCalledTimes(3)
    } finally {
      act(() => setConnectedGamepadsSnapshot([]))
      if (old) Object.defineProperty(navigator, 'getGamepads', old)
      else Reflect.deleteProperty(navigator, 'getGamepads')
    }
  })

  it('presents truthful capability-gated Devices and controls setup without auto-probing', async () => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'devices', interests: [],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    await mount('/setup')
    expect(text()).toContain('Devices and controls')
    expect(text()).toContain('Nothing scans your network, starts a remote server, or opens your microphone during setup.')
    expect(text()).toContain('Fire TV / Firestick remotes may work as keyboard or gamepad input when connected to this host.')
    expect(text()).toContain('Setup does not install a Fire TV app or verify a physical remote.')
    expect(text()).toContain('Amazon Alexa and other external voice assistants are not connected or configured by this setup.')
    expect(text()).toContain('Voice search here does not link an assistant account.')

    await click('TV Mode (10ft)')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}').viewMode).toBe('tv')

    await click('I have reviewed devices & controls')
    expect(JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? '{}').completedSteps).toContain('devices')
  })

  it('does not treat a browser speech constructor as microphone permission during actual device setup',async()=>{
    const prior=Object.getOwnPropertyDescriptor(window,'SpeechRecognition')
    const constructed=vi.fn()
    native.inNativeShell.mockReturnValue(false)
    Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:class{constructor(){constructed()}}})
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({
      version:2,status:'in_progress',path:'advanced',step:'devices',interests:[],startedAt:1,updatedAt:1,completedAt:null,legacyConfigured:false,
    }))
    try{
      await mount('/setup')
      expect(text()).toContain('This browser exposes a speech recognition API, but microphone permission and recognition are not verified.')
      expect(text()).toContain('Each capture requires opt-in and separate consent')
      expect(constructed).not.toHaveBeenCalled()
    }finally{
      if(prior)Object.defineProperty(window,'SpeechRecognition',prior);else Reflect.deleteProperty(window,'SpeechRecognition')
    }
  })

  it('preserves the desktop layout and blocks reviewing a refused device mode', async () => {
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ viewMode: 'desktop', layoutMode: 'compact', desktopLayoutMode: 'compact', keepHistory: false }))
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'in_progress', path: 'advanced', step: 'devices', interests: [],
      startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
    }))
    await mount('/setup')
    const before = localStorage.getItem('kinora.prefs.v2')
    await click('Desktop')
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(before)
    const original = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation((key, val) => {
      if (key === 'kinora.prefs.v2') throw new DOMException('Fixture refusal', 'QuotaExceededError')
      original(key, val)
    })
    try {
      await click('TV Mode (10ft)')
      expect(localStorage.getItem('kinora.prefs.v2')).toBe(before)
      expect(text()).toContain('Kinora could not save the viewing mode.')
      const review = [...document.querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent?.includes('I have reviewed devices & controls'))!
      expect(review.disabled).toBe(true)
    } finally { write.mockRestore() }
    await click('TV Mode (10ft)')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!)).toMatchObject({viewMode:'tv',layoutMode:'tv',desktopLayoutMode:'compact',keepHistory:false})
    await click('Desktop')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!)).toMatchObject({viewMode:'desktop',layoutMode:'compact',desktopLayoutMode:'compact',keepHistory:false})
    const remote = [...document.querySelectorAll<HTMLAnchorElement>('a')].find(el=>el.textContent?.trim()==='Remote')
    expect(remote?.getAttribute('href')).toBe('/settings/data?highlight=set-connected-devices-hub')
  })

})

describe('Watching follows the player, not the selection', () => {
  it('a new Live TV page marks nothing, and choosing a channel is not watching until media plays', async () => {
    localStorage.setItem('kinora.setup.v1', JSON.stringify({ done: true }))
    native.loadSources.mockResolvedValue({
      sources: [{ id: 'pl-a', name: 'A', origin: 'url', url: 'https://x.example/a.m3u', label: 'x', addedAt: 1, lastSuccess: 1, skipped: 0, duplicates: 0, channels: [{ key: 'tvg:one', tvgId: 'one', name: 'Real One', group: 'News', chno: null }] }],
      guides: [], mappings: [], notice: null,
    })
    native.openStream.mockReturnValue(new Promise(() => undefined))
    await mount('/live')
    expect(text()).not.toContain('Watching')
    expect(document.querySelector('[aria-current="true"]')).toBeNull()
    await settle()
    const tune = document.querySelector<HTMLElement>('.guide-channel-tune')!
    await act(async () => { tune.click() })
    await settle()
    expect(document.querySelector('[aria-current="true"]')).not.toBeNull()
    expect(text()).not.toContain('Watching')
    expect(text()).not.toContain('Now Playing')
    const dock = document.querySelector('.pip-dock-container')
    expect(dock?.textContent).toContain('Real One')
    expect(dock?.textContent).toContain('Loading stream')
  })
})
