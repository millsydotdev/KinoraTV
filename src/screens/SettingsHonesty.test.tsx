// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { StoreProvider, sanitizePrefs, defaultPrefs } from '../state/store'
import { createSource } from '../state/playlists'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { LocalMediaProvider } from '../state/localMedia'
import { Settings } from './Settings'
import { Sources } from './Sources'
import { LocalMediaTab } from './LocalMediaTab'
import * as native from '../lib/native'
import { clientSyncManager } from '../lib/clientSync'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import { THEME_PRESETS } from '../lib/theme'
import { classicMaterial } from '../lib/material'
import { defaultGeometry } from '../lib/geometry'
import { defaultTypography } from '../lib/typography'
import { defaultMotion } from '../lib/motion'
import { appearanceLookSettings, type AppearanceLookSettings } from '../lib/appearanceLooks'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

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
      commitHash: 'test-commit',
      dataDir: '/test/data',
    }),
    loadSources: vi.fn().mockResolvedValue({ sources: [], guides: [], mappings: [], notice: null }),
    saveSources: vi.fn().mockResolvedValue(undefined),
    getPlatformMode: vi.fn().mockResolvedValue({ mode: 'standalone' }),
    setPlatformMode: vi.fn().mockResolvedValue({ mode: 'standalone' }),
    startRemoteServer: vi.fn().mockResolvedValue({ running: true, serverUrl: 'https://localhost:5198' }),
    getArtworkCacheStats: vi.fn().mockResolvedValue({ totalCount: 12, totalSizeBytes: 1048576, failedCount: 0 }),
    clearArtworkCache: vi.fn().mockResolvedValue(0),
    retryFailedArtwork: vi.fn().mockResolvedValue(true),
    getLocalLibraries: vi.fn().mockResolvedValue([]),
    inNativeShell: vi.fn().mockReturnValue(false),
    selectLocalMediaFolder: vi.fn().mockResolvedValue({ status: 'cancelled' }),
    openLocalMediaFolder: vi.fn().mockResolvedValue(true),
    getLocalMediaCatalogue: vi.fn().mockResolvedValue({ movies: [], series: [], totalMediaBytes: 0 }),
    getStorageVolumesInfo: vi.fn().mockResolvedValue(null),
  }
})

let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  localStorage.clear()
  vi.mocked(native.getPlatformMode).mockResolvedValue({
    mode: 'standalone',
    serverUrl: null,
    isServerActive: false,
    trustedDevicesCount: 0,
    activeConnections: 0,
  })
  vi.mocked(native.setPlatformMode).mockImplementation(async (mode) => ({
    mode,
    serverUrl: null,
    isServerActive: mode === 'server',
    trustedDevicesCount: 0,
    activeConnections: 0,
  }))
  vi.mocked(native.getLocalLibraries).mockResolvedValue([])
  vi.mocked(native.inNativeShell).mockReturnValue(false)
  vi.mocked(native.selectLocalMediaFolder).mockReset()
  vi.mocked(native.selectLocalMediaFolder).mockResolvedValue({ status: 'cancelled' })
  vi.mocked(native.openLocalMediaFolder).mockReset()
  vi.mocked(native.openLocalMediaFolder).mockResolvedValue(true)
  vi.mocked(native.getLocalMediaCatalogue).mockResolvedValue({ movies: [], series: [], totalMediaBytes: 0 })
  vi.mocked(native.getStorageVolumesInfo).mockResolvedValue({
    volumes: [], totalDiskBytes: 0, availableDiskBytes: 0, usedDiskBytes: 0,
    percentUsed: 0, mediaIndexedBytes: 0, mediaItemCount: 0,
  })
  vi.mocked(native.startRemoteServer).mockResolvedValue({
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

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount()
    })
  }
  root = null
  if (host) {
    host.remove()
    host = null
  }
  document.body.replaceChildren()
  clientSyncManager.clearServerConfig()
  vi.restoreAllMocks()
})

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

async function renderSettingsLocalMediaFlow(initialPath: string) {
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[initialPath]}>
        <ProfileProvider>
          <ToastProvider>
            <StoreProvider>
              <LocalMediaProvider>
                <SettingsLocationProbe />
                <Routes>
                  <Route path="/settings/:section" element={<Settings />} />
                  <Route path="/library" element={<LocalMediaTab />} />
        <Route path="/sources" element={<LocalMediaTab manageFolders />} />
                </Routes>
              </LocalMediaProvider>
            </StoreProvider>
          </ToastProvider>
        </ProfileProvider>
      </MemoryRouter>
    )
  })
  await settle()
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
  return <output data-testid="settings-location">{location.pathname}{location.search}</output>
}

describe('Settings Honesty and Dead Toggle Audit (Finding 16)', () => {
  it('keeps ordinary preference reset open on storage failure and only acknowledges a saved retry', async () => {
    const key = 'kinora.prefs.v2'
    const peer = key + '.sibling'
    const library = 'kinora.library.v2'
    const initial = { ...defaultPrefs, autoplayNext: false, audioLanguage: 'Welsh', subtitles: true, guideZoom: 2 }
    const raw = JSON.stringify(initial)
    const sibling = JSON.stringify({ ...initial, audioLanguage: 'French' })
    localStorage.setItem(key, raw)
    localStorage.setItem(peer, sibling)
    localStorage.setItem(library, JSON.stringify({ favourites: ['movie:fixture-saved'] }))
    await renderSettingsLocalMediaFlow('/settings/data')
    const libraryBefore = localStorage.getItem(library)
    const write = localStorage.setItem.bind(localStorage)
    let deny = true
    let resetWrites = 0
    vi.spyOn(localStorage, 'setItem').mockImplementation((target, value) => {
      if (target === key && JSON.parse(value).autoplayNext === true) {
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
    expect(localStorage.getItem(key)).toBe(raw)
    expect(localStorage.getItem(peer)).toBe(sibling)
    expect(localStorage.getItem(library)).toBe(libraryBefore)
    expect(resetWrites).toBe(1)

    deny = false
    await act(async () => submit().click())
    expect(submit()).toBeUndefined()
    expect(document.body.textContent).toContain('Done')
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(sanitizePrefs(defaultPrefs))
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
      .toContain('Content & Libraries')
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
    await act(async () => fileInput!.dispatchEvent(new Event('change', { bubbles: true })))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))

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

  it.each(['route', 'profile', 'profile round trip', 'superseded'] as const)('does not apply a late JSON restore after %s changes', async (change) => {
    const original = { favourites: [], watchlist: ['movie:retained'], watched: [], history: [], progress: {}, collections: [], reminders: [], recentSearches: [] }
    const sibling = { ...original, watchlist: ['movie:sibling'] }
    localStorage.setItem('kinora.library.v2', JSON.stringify(original))
    localStorage.setItem('kinora.library.v2.sibling-fixture', JSON.stringify(sibling))
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Primary User', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'sibling-fixture', name: 'Sibling', avatarColor: '#123456', avatarIcon: 'star', isKids: false, createdAt: 2 },
    ]))
    function SessionControls() {
      const navigate = useNavigate()
      const profiles = useProfiles()
      return <>
        <button type="button" onClick={() => navigate('/help')}>Leave restore screen</button>
        <button type="button" onClick={() => profiles.switchProfile('sibling-fixture')}>Switch fixture profile</button>
        <button type="button" onClick={() => profiles.switchProfile('default')}>Return to fixture profile</button>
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
      const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
      const backup = new File([JSON.stringify({ library: { watchlist: [ref] } })], delayed ? 'fixture-delayed.json' : 'fixture-current.json')
      Object.defineProperty(input, 'files', { configurable: true, value: [backup] })
      await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    }

    await choose('movie:old-callback', true)
    expect(releaseDelayed).toBeTypeOf('function')
    if (change === 'superseded') {
      await choose('movie:new-restore')
      await vi.waitFor(() => expect(JSON.parse(localStorage.getItem('kinora.library.v2')!).watchlist).toEqual(['movie:new-restore']))
    } else {
      const targetLabel = change === 'route' ? 'Leave restore screen' : 'Switch fixture profile'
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
      'kinora.userPreferences.v1.default',
    ]
    const untouched = {
      'kinora.library.v2.sibling-fixture': '{"favourites":[],"watchlist":["movie:sibling"],"progress":{},"watched":[],"history":[],"collections":[],"reminders":[],"recentSearches":[]}',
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
    await act(async () => fileInput!.dispatchEvent(new Event('change', { bubbles: true })))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))

    expect(document.body.textContent).toContain('Could not restore user preferences to this profile')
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
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))

    expect(document.body.textContent).toContain('Invalid backup file: personal media')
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
    const key = 'kinora.prefs.v2'
    localStorage.setItem(key, JSON.stringify({ ...defaultPrefs, keepHistory: initial }))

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
      if (name === key && JSON.parse(value).keepHistory === !initial) {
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
      expect(JSON.parse(localStorage.getItem(key)!).keepHistory).toBe(initial)
      expect(document.body.textContent).toContain(initial ? 'Recording remains on.' : 'Recording remains paused.')
    } finally {
      writer.mockRestore()
    }
    await act(async () => control!.click())
    await settle()
    expect(control!.getAttribute('aria-checked')).toBe(String(!initial))
    expect(JSON.parse(localStorage.getItem(key)!).keepHistory).toBe(!initial)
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
    await act(async () => fileInput!.dispatchEvent(new Event('change', { bubbles: true })))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))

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
    await act(async () => fileInput!.dispatchEvent(new Event('change', { bubbles: true })))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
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
    await act(async () => fileInput!.dispatchEvent(new Event('change', { bubbles: true })))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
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

  it('keeps Sync Now available while syncing and reports an incomplete refresh', async () => {
    vi.mocked(native.getPlatformMode).mockResolvedValueOnce({
      mode: 'client', serverUrl: 'https://192.168.1.50:5198', isServerActive: false,
      trustedDevicesCount: 0, activeConnections: 0,
    })
    clientSyncManager.setServerConfig('https://192.168.1.50:5198', 'tok-abc', 'AA'.repeat(32))
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const body = url.endsWith('/api/info')
        ? { appName: 'Kinora', version: '0.6.2', mode: 'server' }
        : url.endsWith('/api/library') ? { favourites: [], watchlist: [], watchProgress: [] } : []
      return { ok: true, json: async () => body } as Response
    }) as typeof fetch
    expect(await clientSyncManager.connect()).toBe(true)

    await renderSettingsLocalMediaFlow('/settings/data')
    let resolveChannels!: (response: Response) => void
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/channels')) {
        return await new Promise<Response>((resolve) => { resolveChannels = resolve })
      }
      const body = url.endsWith('/api/library') ? { favourites: [], watchlist: [], watchProgress: [] } : []
      return { ok: true, json: async () => body } as Response
    }) as typeof fetch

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
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === 'kinora.sub_color.v1') throw new Error('Synthetic storage failure')
      originalSetItem(key, value)
    })

    const yellow = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Yellow'))
    expect(yellow).toBeDefined()
    await act(async () => yellow!.click())

    expect(yellow!.className).not.toContain('is-active')
    expect(document.body.textContent).toContain('Could not save subtitle appearance')
  })

  // Keep the real Appearance tree and focus checks. The full Happy DOM render
  // exceeds the default budget on a shared CPU, so scope extra time to this case.
  it('restores focus to the actual scoped material control when Reset removes its button', async () => {
    const key = 'kinora.prefs.v2'
    const keyPeer = key + '.sibling'
    const stored = JSON.stringify({ ...defaultPrefs, material: {
      ...defaultPrefs.material, surfaces: { ...defaultPrefs.material.surfaces, sidebar: { opacity: 1, blur: 0 } },
    } })
    const peer = JSON.stringify({ ...defaultPrefs, theme: 'light' })
    localStorage.setItem(key, stored)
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
    expect(localStorage.getItem(key)).toBe(stored)
    expect(localStorage.getItem(keyPeer)).toBe(peer)
  }, 15_000)

  const expectedClassicLook = (): AppearanceLookSettings => {
    const preset=THEME_PRESETS.find(item=>item.profile==='classic')!
    expect(preset).toBeDefined()
    return {
      theme:preset.theme,themeMode:preset.theme,accent:preset.accent,customAccent:preset.accentHex,
      appearance:{accentDistribution:'balanced',accentIntensity:0.55,secondaryAccentMode:'inherited',secondaryAccent:null,environmentTint:null,roleOverrides:{}},
      material:{...classicMaterial,values:{...classicMaterial.values,tier:defaultPrefs.material.values.tier}},
      geometry:defaultGeometry,typography:defaultTypography,motion:defaultMotion,
    }
  }
  const mountAppearanceHonesty = async () => {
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
  }
  const reopenAppearanceHonesty = async () => {
    await act(async () => { root!.unmount() })
    root = null
    host!.remove()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await mountAppearanceHonesty()
  }
  const appearanceButton = async (selector: string, label: string) => {
    const matches=[...document.querySelectorAll<HTMLButtonElement>(selector)].filter(button=>button.textContent?.trim()===label)
    expect(matches).toHaveLength(1)
    expect(matches[0]?.disabled).toBe(false)
    await act(async () => matches[0]!.click())
  }
  const saveAppearanceHonestyLook = async () => {
    const nameInput = document.querySelector<HTMLInputElement>('#set-save-this-preview input[aria-label="Name this look"]')!
    expect(nameInput).not.toBeNull()
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(nameInput, 'Night cinema')
      nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await appearanceButton('#set-save-this-preview button','Save look')
    await settle()
    const savedRaw=localStorage.getItem('kinora.appearance.looks.v1')!
    const savedLooks=JSON.parse(savedRaw)
    expect(savedLooks.version).toBe(1)
    expect(savedLooks.looks).toHaveLength(1)
    expect(savedLooks.looks[0].name).toBe('Night cinema')
    expect(JSON.stringify(savedLooks)).not.toContain('audioLanguage')
    expect(JSON.stringify(savedLooks)).not.toContain('streamUrl')
    return {savedRaw,savedLooks}
  }
  const assertReopenedAppearanceLook = (expectedCount: number) => {
    const groups=document.querySelectorAll<HTMLElement>('[role="region"][aria-label="My Looks"]')
    expect(groups).toHaveLength(1)
    const group=groups[0]!
    expect(group.textContent).toContain('Night cinema')
    expect(group.querySelectorAll('button[aria-label="Rename Night cinema"]')).toHaveLength(expectedCount)
    expect(group.querySelectorAll('button[aria-label="Preview Night cinema"]')).toHaveLength(expectedCount)
  }

  it('previews appearance, applies it atomically, saves a look and reopens it for this profile', async () => {
    const original = { ...defaultPrefs, reduceTransparency: true, audioLanguage: 'Welsh' }
    localStorage.setItem('kinora.prefs.v2', JSON.stringify(original))
    await mountAppearanceHonesty()
    const classic = [...document.querySelectorAll<HTMLButtonElement>('.appearance-product-presets button')]
      .find((button) => button.textContent?.includes('Kinora Classic'))
    expect(classic).toBeDefined()
    await act(async () => classic!.click())

    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).theme).toBe(original.theme)
    expect(document.querySelector('.appearance-draft-bar')?.textContent).toContain('Preview has unapplied changes')
    await appearanceButton('.appearance-draft-actions button','Apply changes')
    await settle()
    const appliedRaw=localStorage.getItem('kinora.prefs.v2')!
    const applied=JSON.parse(appliedRaw)
    expect(applied.theme).toBe('dark')
    expect(applied.reduceTransparency).toBe(true)
    expect(applied.audioLanguage).toBe('Welsh')
    expect(appearanceLookSettings(applied)).toEqual(expectedClassicLook())
    const {savedRaw,savedLooks}=await saveAppearanceHonestyLook()
    expect(savedLooks.looks[0].settings.theme).toBe(applied.theme)
    expect(savedLooks.looks[0].settings).toEqual(expectedClassicLook())
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(appliedRaw)

    const spatial = [...document.querySelectorAll<HTMLButtonElement>('.appearance-product-presets button')]
      .find((button) => button.textContent?.includes('Spatial Glass'))
    expect(spatial).toBeDefined()
    await act(async () => spatial!.click())
    expect(document.documentElement.dataset.theme).toBe('slate')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).theme).toBe('dark')
    await appearanceButton('button[aria-label="Preview Night cinema"]','Preview')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(JSON.parse(localStorage.getItem('kinora.prefs.v2')!).theme).toBe('dark')
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(appliedRaw)

    await reopenAppearanceHonesty()
    assertReopenedAppearanceLook(1)
    expect(localStorage.getItem('kinora.appearance.looks.v1')).toBe(savedRaw)
    expect(JSON.parse(localStorage.getItem('kinora.appearance.looks.v1')!).looks).toHaveLength(1)
  }, 30_000)

  it('exports and imports an actual saved profile look without private preferences and reopens both looks', async () => {
    // Independent exact authored Classic starting profile; Journey A verifies
    // this complete preset against the actual UI apply, not shared test state.
    const classic=expectedClassicLook()
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({...defaultPrefs,...classic,reduceTransparency:true,audioLanguage:'Welsh'}))
    await mountAppearanceHonesty()
    const profileRaw=localStorage.getItem('kinora.prefs.v2')!
    expect(appearanceLookSettings(JSON.parse(profileRaw))).toEqual(classic)
    const selectedClassic=document.querySelector<HTMLButtonElement>('.appearance-product-presets button.is-classic')
    expect(selectedClassic?.textContent).toContain('Kinora Classic')
    expect(selectedClassic?.getAttribute('aria-pressed')).toBe('true')
    const {savedLooks}=await saveAppearanceHonestyLook()
    expect(savedLooks.looks[0].settings.theme).toBe('dark')
    expect(savedLooks.looks[0].settings).toEqual(classic)
    const exports: Blob[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      if (!(blob instanceof Blob)) throw new Error('Expected an appearance-only JSON Blob')
      exports.push(blob)
      return 'blob:appearance-looks-test'
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    await appearanceButton('#set-import-or-export-looks button','Export JSON')
    expect(exports).toHaveLength(1)
    const exportedText = await exports[0]!.text()
    expect(exportedText).toContain('appearance-looks')
    expect(exportedText).not.toContain('audioLanguage')
    expect(exportedText).not.toContain('streamUrl')
    expect(JSON.parse(exportedText).looks).toEqual(savedLooks.looks)
    const importInput = document.querySelector<HTMLInputElement>('#set-import-or-export-looks input[type="file"][accept=".json,application/json"]')!
    expect(importInput).not.toBeNull()
    Object.defineProperty(importInput, 'files', { configurable: true, value: [new File([exportedText], 'looks.json', { type: 'application/json' })] })
    await act(async () => importInput.dispatchEvent(new Event('change', { bubbles: true })))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    const importedRaw=localStorage.getItem('kinora.appearance.looks.v1')!
    const imported=JSON.parse(importedRaw)
    expect(imported.looks).toHaveLength(2)
    expect(imported.looks[0]).toEqual(savedLooks.looks[0])
    expect(imported.looks[1].settings).toEqual(savedLooks.looks[0].settings)
    expect(imported.looks[1].name).toBe(savedLooks.looks[0].name)
    expect(imported.looks[1].id).not.toBe(savedLooks.looks[0].id)
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(profileRaw)

    await reopenAppearanceHonesty()
    assertReopenedAppearanceLook(2)
    expect(JSON.parse(localStorage.getItem('kinora.appearance.looks.v1')!).looks).toHaveLength(2)
    expect(localStorage.getItem('kinora.appearance.looks.v1')).toBe(importedRaw)
  }, 30_000)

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
    vi.mocked(native.clearArtworkCache).mockResolvedValue(null)
    await renderArtworkControls(section)

    const row = [...document.querySelectorAll('.set-row')]
      .find((item) => item.textContent?.includes(rowTitle))
    const clearButton = [...(row?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
      .find((button) => button.textContent?.trim() === 'Clear Cache')
    expect(clearButton).toBeDefined()
    await act(async () => clearButton!.click())

    expect(document.body.textContent).toContain('Could not clear the offline artwork cache')
    expect(document.body.textContent).toContain('In-memory artwork entries were cleared')
    expect(document.body.textContent).not.toContain('Artwork and session caches cleared')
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

    const row = [...document.querySelectorAll('.settings-toggle-row')]
      .find((item) => item.textContent?.includes('Reduce transparency'))
    const input = row?.querySelector('input[type="checkbox"]') as HTMLInputElement | null
    expect(input).not.toBeNull()
    expect(input?.getAttribute('aria-label')).toBe('Reduce transparency')
    expect(input?.checked).toBe(false)

    await act(async () => input!.click())
    await settle()

    expect(input?.checked).toBe(true)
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

    const expectedGroups = ['Experience & Controls', 'Content & Libraries', 'Recording & Household', 'System']
    const desktopGroups = [...document.querySelectorAll('.settings-nav-group')]
    expect(desktopGroups.map((group) => group.querySelector('h3')?.textContent)).toEqual(expectedGroups)
    expect(desktopGroups.flatMap((group) => [...group.querySelectorAll('.settings-nav-btn')])).toHaveLength(19)

    const select = document.querySelector<HTMLSelectElement>('.settings-mobile-section-select')!
    expect(document.querySelector('.settings-mobile-group-label > span')?.textContent).toBe('Experience & Controls')
    const optgroups = [...select.querySelectorAll('optgroup')]
    expect(optgroups.map((group) => group.label)).toEqual(expectedGroups)
    expect(select.querySelectorAll(':scope > option')).toHaveLength(0)
    const groupedValues = optgroups.flatMap((group) => [...group.querySelectorAll('option')].map((option) => option.value))
    expect(new Set(groupedValues).size).toBe(19)

    await act(async () => {
      select.value = 'storage'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await settle()
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/storage')
    expect(document.querySelector('.settings-mobile-group-label > span')?.textContent).toBe('Content & Libraries')
    expect(document.getElementById('set-local-folders')).not.toBeNull()
  }, 20_000)

  it('groups sections and opens the exact matching setting by keyboard without losing route state when cleared', async () => {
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

    expect([...document.querySelectorAll('.settings-nav-group h3')].map((heading) => heading.textContent)).toContain('Experience & Controls')
    expect([...document.querySelectorAll('.settings-nav-group h3')].map((heading) => heading.textContent)).toContain('Content & Libraries')
    const input = document.querySelector<HTMLInputElement>('.settings-nav-col input[aria-label="Find a setting"]')
    expect(input).not.toBeNull()
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'parental lockout')
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const result = [...document.querySelectorAll<HTMLButtonElement>('.settings-search-result')]
      .find((button) => button.textContent?.includes('Household profiles and parental PIN'))
    expect(result?.textContent).toContain('User Profile')
    expect(result?.tabIndex).toBe(-1)
    await act(async () => input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
    expect(input!.getAttribute('aria-activedescendant')).toBe(result?.id)

    await act(async () => input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
    await act(async () => input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    await settle()

    expect(document.getElementById('set-add-household-profile')).not.toBeNull()
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/profiles?highlight=set-add-household-profile')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '')
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/profiles?highlight=set-add-household-profile')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'no such control')
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(document.querySelector('.settings-search-results [role="status"]')?.textContent).toBe('No matching settings.')
    await act(async () => input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(input?.value).toBe('')
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/profiles?highlight=set-add-household-profile')

    const settingCases = [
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
    for (const [query, label, section, rowId] of settingCases) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query)
        input!.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const result = document.querySelector<HTMLButtonElement>('.settings-search-result')
      expect(result?.getAttribute('aria-label')).toBe(label)
      expect(result?.getAttribute('aria-description')).toBeTruthy()
      await act(async () => input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
      await settle()
      expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe(`/settings/${section}?highlight=${rowId}`)
      expect(document.activeElement?.id).toBe(rowId)
    }

    const mobileSection = document.querySelector<HTMLSelectElement>('select[aria-label="Settings category"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(mobileSection, 'storage')
      mobileSection.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await settle()
    expect(mobileSection.value).toBe('storage')
    expect(document.querySelector('[data-testid="settings-location"]')?.textContent).toBe('/settings/storage')
  }, 20_000)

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
          <MemoryRouter initialEntries={[`/settings/${section}`]}>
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

      const text = document.body.textContent || ''
      expect(text).not.toContain('\u2014')
    }
  }, 20_000)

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

  it('does not replace setup checkpoints or unreadable setup records when opening setup', async () => {
    const checkpoint = JSON.stringify({
      version: 2, status: 'paused', step: 'appearance', path: 'advanced', interests: ['live-tv'],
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
      expect(localStorage.getItem('kinora.onboarding.v2')).toBe(before)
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

  it('refreshes the mounted Appearance preview from real media-query change events while optics stay disabled', async () => {
    // Use actual DOM MediaQueryList/EventTarget objects. Happy DOM does not
    // implement every OS preference (contrast/transparency), so the authored
    // device fixture changes only the four live matches getters. The real
    // Settings subscription, resolver, CSSOM publication and render run.
    const queries = ['(prefers-color-scheme: dark)', '(forced-colors: active)', '(prefers-contrast: more)', '(prefers-reduced-transparency: reduce)']
    const values = new Map(queries.map((query) => [query, false]))
    const nativeMatch = window.matchMedia.bind(window)
    const lists = new Map(queries.map((query) => {
      const media = nativeMatch(query)
      Object.defineProperty(media, 'matches', { configurable: true, get: () => values.get(query) === true })
      return [query, media] as const
    }))
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => lists.get(query) ?? nativeMatch(query))
    const listeners = queries.map((query) => {
      const list = lists.get(query)!
      const originalAdd = list.addEventListener.bind(list)
      const add = vi.spyOn(list, 'addEventListener')
      const remove = vi.spyOn(list, 'removeEventListener')
      return { query, list, add, remove, originalAdd }
    })
    // Change the initial scheme during actual listener registration without
    // dispatching an event. Initial post-registration sync must catch it.
    const schemeListener = listeners[0]!
    schemeListener.add.mockImplementation((...args) => {
      values.set(schemeListener.query, true)
      return Reflect.apply(schemeListener.originalAdd, schemeListener.list, args)
    })
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs,
      themeMode: 'system', reduceTransparency: false,
      material: { ...defaultPrefs.material, values: { ...defaultPrefs.material.values, tier: 'lightweight' } },
    }))
    await mountAppearanceHonesty()
    const stored = localStorage.getItem('kinora.prefs.v2')
    expect(stored).not.toBeNull()
    const mini = document.querySelector<HTMLElement>('.settings-mini-preview-box')!
    const spatial = document.querySelector<HTMLElement>('.appearance-product-preset.is-spatial .appearance-preview')!
    const stage = document.querySelector('.appearance-studio-stage-panel small')!
    expect(mini.dataset.theme).toBe('dark')
    expect(spatial.style.getPropertyValue('--material-tier')).toBe('lightweight')
    expect(spatial.style.getPropertyValue('--material-tier-effective-global')).toBe('lightweight')
    expect(stage.textContent).toContain('lightweight')
    expect(document.querySelector('.appearance-stage-scenes[data-glass-host]')).toBeNull()
    const change = async (query: string, value: boolean) => {
      values.set(query, value)
      await act(async () => { lists.get(query)!.dispatchEvent(new Event('change')) })
      expect(localStorage.getItem('kinora.prefs.v2')).toBe(stored)
      expect(document.querySelector('.appearance-draft-bar')?.textContent).toContain('Current profile appearance')
      expect(document.querySelector('.appearance-product-preset.is-spatial .appearance-preview')).toBe(spatial)
      expect(document.querySelector('.settings-mini-preview-box')).toBe(mini)
    }
    await change(queries[0]!, false)
    expect(mini.dataset.theme).toBe('light')
    await change(queries[0]!, true)
    expect(mini.dataset.theme).toBe('dark')
    for (const query of queries.slice(1)) {
      await change(query, true)
      expect(spatial.style.getPropertyValue('--material-tier')).toBe('lightweight')
      expect(spatial.style.getPropertyValue('--material-tier-effective-global')).toBe('solid')
      expect(stage.textContent).toContain('solid')
      await change(query, false)
      expect(spatial.style.getPropertyValue('--material-tier-effective-global')).toBe('lightweight')
      expect(stage.textContent).toContain('lightweight')
    }
    await act(async () => root!.unmount())
    root = null
    for (const { add, remove } of listeners) {
      const callbacks = add.mock.calls.filter(([event]) => event === 'change').map(([, callback]) => callback)
      expect(callbacks).toHaveLength(1)
      expect(remove.mock.calls.some(([event, callback]) => event === 'change' && callback === callbacks[0])).toBe(true)
    }
    for (const { query, list } of listeners) {
      values.set(query, !values.get(query))
      await act(async () => list.dispatchEvent(new Event('change')))
    }
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(stored)
  }, 20_000)

  it('keeps the requested performance tier separate from coordinated appearance presets', async () => {
    await renderSettingsLocalMediaFlow('/settings/appearance')
    const tier = [...document.querySelectorAll<HTMLSelectElement>('select')].find((control) => control.closest('label')?.textContent?.startsWith('Performance tier'))!
    const classic = document.querySelector<HTMLButtonElement>('.appearance-product-preset.is-classic')!
    const spatial = document.querySelector<HTMLButtonElement>('.appearance-product-preset.is-spatial')!
    const previewTier = (button: HTMLButtonElement) => button.querySelector<HTMLElement>('.appearance-preview')!.style.getPropertyValue('--material-tier')
    expect(previewTier(classic)).toBe(tier.value)
    expect(previewTier(spatial)).toBe(tier.value)
    const apply = () => [...document.querySelectorAll<HTMLButtonElement>('.appearance-draft-bar button')].find((button) => button.textContent?.trim() === 'Apply changes')!.click()
    await act(async () => {
      tier.value = 'lightweight'
      tier.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => apply())
    const saved = localStorage.getItem('kinora.prefs.v2')
    expect(JSON.parse(saved!).material.values.tier).toBe('lightweight')
    expect(previewTier(classic)).toBe('lightweight')
    expect(previewTier(spatial)).toBe('lightweight')
    await act(async () => classic.click())
    expect(tier.value).toBe('lightweight')
    expect(document.documentElement.dataset.materialTier).toBe('solid')
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(saved)
    expect(classic.getAttribute('aria-pressed')).toBe('true')
    await act(async () => apply())
    await act(async () => spatial.click())
    expect(tier.value).toBe('lightweight')
    expect(document.documentElement.dataset.materialTier).toBe('lightweight')
    expect(previewTier(classic)).toBe('lightweight')
    expect(previewTier(spatial)).toBe('lightweight')
    expect(spatial.getAttribute('aria-pressed')).toBe('true')
  }, 20_000)

  it('edits a saved look in place without applying and restores the previous preview on cancel', async () => {
    await renderSettingsLocalMediaFlow('/settings/appearance')
    const all = () => JSON.parse(localStorage.getItem('kinora.appearance.looks.v1')!).looks
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Name this look"]')!
    const byText = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === name)!
    const edit = () => document.querySelector<HTMLButtonElement>('button[aria-label="Edit Night Cinema"]')!
    const saved = localStorage.getItem('kinora.prefs.v2')
    const selectClassic = () => document.querySelector<HTMLButtonElement>('.appearance-product-preset.is-classic')!.click()
    for (const name of ['Night Cinema', 'Reading Room']) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, name)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => byText('Save look').click())
    }
    const original = all()
    await act(async () => edit().click())
    expect(document.activeElement?.textContent?.trim()).toBe('Editing saved look: Night Cinema')
    expect(byText('Apply changes')).toBeUndefined()
    expect(document.querySelector('#set-display-options')).toBeNull()
    await act(async () => selectClassic())
    expect(document.documentElement.dataset.materialStyle).toBe('solid')
    expect(all()).toEqual(original)
    await act(async () => byText('Cancel editing').click())
    expect(document.activeElement).toBe(edit())
    expect(document.documentElement.dataset.materialStyle).toBe('optical')
    expect(all()).toEqual(original)

    await act(async () => edit().click())
    await act(async () => selectClassic())
    await act(async () => byText('Update saved look').click())
    const updated = all()
    expect(updated).toHaveLength(2)
    expect(updated[0]).toMatchObject({ id: original[0].id, createdAt: original[0].createdAt, name: 'Night Cinema' })
    expect(updated[0].settings.material.preset).toBe('matte')
    expect(updated[1]).toEqual(original[1])
    expect(localStorage.getItem('kinora.prefs.v2')).toBe(saved)
    expect(document.documentElement.dataset.materialStyle).toBe('optical')
    expect(document.activeElement).toBe(edit())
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
    await renderSettingsLocalMediaFlow('/settings/appearance')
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
    // The preview toast expires after 4.5 seconds by design. Keep this
    // mounted owner/dismissal test independent of host wall-clock rendering
    // contention, without replacing any actual toast or appearance action.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
    try {
      localStorage.setItem('kinora.prefs.v2', JSON.stringify({ ...defaultPrefs, theme: 'light' }))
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

      const clickButton = async (label: string) => {
        const button = [...document.querySelectorAll<HTMLButtonElement>('button')]
          .find((item) => item.textContent?.trim() === label)
        expect(button).toBeDefined()
        await act(async () => button!.click())
        await settle()
      }

      const previewClock = Date.now()
      await clickButton('Reset to defaults')
      expect(document.querySelector('.toasts')?.textContent).toContain('Previewing Kinora default appearance')
      await clickButton('Apply changes')
      expect(Date.now()).toBe(previewClock)

      const activeToasts = [...document.querySelectorAll('.toasts .toast')].map((toast) => toast.textContent?.trim())
      expect(activeToasts).toEqual(['Appearance applied to this profile'])

      // The old keyed preview is removed before its normal expiry. The
      // independent applied toast still expires through the real timer path.
      await act(async () => { await vi.advanceTimersByTimeAsync(4500) })
      expect(document.querySelectorAll('.toasts .toast')).toHaveLength(0)
    } finally {
      // Retire actual provider timers before restoring the real clock.
      try {
        if (root) await act(async () => root!.unmount())
      } finally {
        root = null
        vi.useRealTimers()
      }
    }
  }, 20_000)
})
