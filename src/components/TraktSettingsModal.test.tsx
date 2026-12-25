// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TraktSettingsModal } from './TraktSettingsModal'
import * as traktModule from '../lib/trakt'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const storeFixture = vi.hoisted(() => ({ profileId: 'default', importTraktWatchedChecked: vi.fn(() => true) }))
vi.mock('../state/store', () => ({
  useStore: () => ({
    activeProfile: { id: storeFixture.profileId },
    importTraktWatchedChecked: storeFixture.importTraktWatchedChecked,
    setWatched: vi.fn(),
    recordView: vi.fn(),
  }),
}))

// The isolated Store fixture represents these same admitted profiles.
vi.mock('../state/profiles', async (importOriginal) => ({
  ...await importOriginal<typeof import('../state/profiles')>(),
  useProfiles: () => ({
    activeProfile: { id: storeFixture.profileId, createdAt: storeFixture.profileId === 'default' ? 1 : 2 },
    isProfileOwnershipCurrent: () => true,
    getProfileOwnershipSnapshot: () => ({ profileId: storeFixture.profileId, epoch: storeFixture.profileId === 'default' ? 1 : 2 }),
  }),
}))

vi.mock('../lib/trakt', async (importOriginal) => {
  const actual = await importOriginal<typeof traktModule>()
  return {
    ...actual,
    loadTraktConfig: vi.fn(),
    hydrateTraktConfig: vi.fn(),
    getTraktCredentialStatus: vi.fn(() => 'not_configured'),
    saveTraktCredentials: vi.fn(),
    saveTraktConfig: vi.fn(),
    saveTraktPlaybackPreference: vi.fn(),
    clearTraktTokens: vi.fn(),
    requestDeviceCode: vi.fn(),
    pollDeviceToken: vi.fn(),
    performTraktSync: vi.fn(),
  }
})

describe('TraktSettingsModal', () => {
  let root: Root
  let host: HTMLDivElement

  const disconnectedConfig: traktModule.TraktConfig = {
    enabled: false,
    autoScrobble: true,
    syncOnStartup: false,
    clientId: 'test-client',
    accessToken: '',
    refreshToken: '',
    expiresAt: 0,
    user: null,
  }

  const connectedConfig: traktModule.TraktConfig = {
    enabled: true,
    autoScrobble: true,
    syncOnStartup: true,
    clientId: 'test-client',
    accessToken: 'test-token',
    refreshToken: 'test-refresh',
    expiresAt: Date.now() + 100000,
    user: {
      username: 'kinorauser',
      name: 'Kinora Viewer',
      vip: true,
    },
    lastSyncAt: '2026-11-21T10:00:00Z',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    storeFixture.profileId = 'default'
    storeFixture.importTraktWatchedChecked.mockReturnValue(true)
    vi.mocked(traktModule.loadTraktConfig).mockReturnValue(disconnectedConfig)
    vi.mocked(traktModule.hydrateTraktConfig).mockResolvedValue(disconnectedConfig)
    vi.mocked(traktModule.clearTraktTokens).mockResolvedValue(disconnectedConfig)

    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it.each([
    ['autoScrobble', 'Auto-Scrobble Playback', 'syncOnStartup'],
    ['syncOnStartup', 'Sync on Application Startup', 'autoScrobble'],
  ] as const)('retains %s when saving fails and accepts a retry', async (key, label, sibling) => {
    let saved = { ...connectedConfig }
    const guest = { ...disconnectedConfig }
    let refuses = true
    vi.mocked(traktModule.loadTraktConfig).mockImplementation((id) => id === 'guest' ? guest : saved)
    vi.mocked(traktModule.hydrateTraktConfig).mockImplementation(async () => saved)
    vi.mocked(traktModule.saveTraktPlaybackPreference).mockImplementation((name, value, id) => {
      expect(id).toBe('default')
      if (refuses) return false
      saved = { ...saved, [name]: value }
      return true
    })
    const render = async (open: boolean) => {
      await act(async () => root.render(<TraktSettingsModal open={open} onClose={() => {}} />))
    }
    const input = () => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
    await render(true)
    expect(input().checked).toBe(true)
    await act(async () => input().click())
    expect(input().checked).toBe(true)
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not save this Trakt preference')
    expect(saved[key]).toBe(true)
    expect(saved[sibling]).toBe(true)
    refuses = false
    await act(async () => input().click())
    expect(input().checked).toBe(false)
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(saved[key]).toBe(false)
    expect(saved[sibling]).toBe(true)
    expect(traktModule.loadTraktConfig('guest')).toEqual(disconnectedConfig)
    await render(false)
    await render(true)
    expect(input().checked).toBe(false)
    expect(traktModule.requestDeviceCode).not.toHaveBeenCalled()
    expect(traktModule.pollDeviceToken).not.toHaveBeenCalled()
    expect(traktModule.performTraktSync).not.toHaveBeenCalled()
  })

  it('renders nothing when closed', async () => {
    await act(async () => {
      root.render(<TraktSettingsModal open={false} onClose={() => {}} />)
    })
    expect(host.innerHTML).toBe('')
  })

  it('renders connect screen when disconnected', async () => {
    await act(async () => {
      root.render(<TraktSettingsModal open={true} onClose={() => {}} />)
    })

    expect(host.textContent).toContain('Trakt.tv Scrobbler & Sync')
    expect(host.textContent).toContain('Connect with Trakt')
  })

  it('retires a held code write on pairing cancellation and profile change, then reports denied and confirmed fresh copies', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const code = (userCode: string) => ({ deviceCode: 'fixture-'+userCode, userCode, verificationUrl: 'https://trakt.tv/activate', expiresIn: 60, interval: 5 })
    vi.mocked(traktModule.requestDeviceCode).mockResolvedValueOnce(code('FIRST')).mockResolvedValueOnce(code('SECOND')).mockResolvedValueOnce(code('THIRD'))
    let first: (() => void) | undefined
    let third: (() => void) | undefined
    const write = vi.fn()
      .mockImplementationOnce(() => new Promise<void>(resolve => { first = resolve }))
      .mockRejectedValueOnce(new Error('denied'))
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => new Promise<void>(resolve => { third = resolve }))
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } })
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === label)!
    const render = () => act(async () => root.render(<TraktSettingsModal open onClose={() => {}} />))
    try {
      await render()
      await act(async () => button('Connect with Trakt').click())
      await act(async () => button('Copy Code').click())
      expect(button('Copying…').disabled).toBe(true)
      await act(async () => button('Cancel').click())
      await act(async () => button('Connect with Trakt').click())
      await act(async () => first?.())
      expect(host.textContent).not.toContain('Copied')
      expect(host.textContent).toContain('SECOND')
      await act(async () => button('Copy Code').click())
      expect(host.textContent).toContain('Clipboard access unavailable')
      await act(async () => button('Copy Code').click())
      expect(host.textContent).toContain('Copied')
      expect(host.textContent).not.toContain('Clipboard access unavailable')
      expect(write.mock.calls.slice(0, 3)).toEqual([['FIRST'], ['SECOND'], ['SECOND']])
      await act(async () => button('Copied').click())
      storeFixture.profileId = 'guest'
      await render()
      await act(async () => third?.())
      await act(async () => button('Connect with Trakt').click())
      expect(host.textContent).toContain('THIRD')
      expect(host.textContent).not.toContain('Copied')
      expect(host.textContent).not.toContain('Clipboard access unavailable')
    } finally {
      if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

  it('starts device pairing and displays user code', async () => {
    vi.mocked(traktModule.requestDeviceCode).mockResolvedValue({
      deviceCode: 'dev-code-123',
      userCode: 'ABCD-1234',
      verificationUrl: 'https://trakt.tv/activate',
      expiresIn: 600,
      interval: 5,
    })

    await act(async () => {
      root.render(<TraktSettingsModal open={true} onClose={() => {}} />)
    })

    const connectBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Connect with Trakt')
    )
    expect(connectBtn).toBeDefined()

    await act(async () => {
      connectBtn?.click()
    })

    expect(traktModule.requestDeviceCode).toHaveBeenCalled()
    expect(host.textContent).toContain('ABCD-1234')
    expect(host.textContent).toContain('https://trakt.tv/activate')
  })

  it('ignores a deferred device code after closing the real dialog', async () => {
    let settle!: (code: traktModule.TraktDeviceCode) => void
    vi.mocked(traktModule.requestDeviceCode).mockImplementationOnce(() => new Promise(resolve => { settle = resolve }))
    const close = vi.fn()
    const button = (name: string) => [...host.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent)?.trim() === name)!
    await act(async () => root.render(<TraktSettingsModal open onClose={close} />))
    await act(async () => button('Connect with Trakt').click())
    await act(async () => button('Close').click())
    expect(close).toHaveBeenCalledTimes(1)
    await act(async () => root.render(<TraktSettingsModal open={false} onClose={close} />))
    await act(async () => settle({deviceCode:'owned-fixture',userCode:'TEST-ONLY',verificationUrl:'https://trakt.tv/activate',expiresIn:60,interval:5}))
    expect(host.textContent).not.toContain('TEST-ONLY')
    expect(traktModule.pollDeviceToken).not.toHaveBeenCalled()
    expect(traktModule.saveTraktCredentials).not.toHaveBeenCalled()
  })

  it('serializes polls and ignores a successful response after explicit Cancel', async () => {
    vi.useFakeTimers()
    try {
      let settle!: (result: Awaited<ReturnType<typeof traktModule.pollDeviceToken>>) => void
      vi.mocked(traktModule.requestDeviceCode).mockResolvedValueOnce({deviceCode:'owned-fixture',userCode:'TEST-ONLY',verificationUrl:'https://trakt.tv/activate',expiresIn:60,interval:5})
      vi.mocked(traktModule.pollDeviceToken).mockImplementationOnce(() => new Promise(resolve => { settle = resolve }))
      const button = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === name)!
      await act(async () => root.render(<TraktSettingsModal open onClose={() => {}} />))
      await act(async () => button('Connect with Trakt').click())
      await act(async () => { await vi.advanceTimersByTimeAsync(15000) })
      expect(traktModule.pollDeviceToken).toHaveBeenCalledTimes(1)
      await act(async () => button('Cancel').click())
      await act(async () => settle({status:'success',accessToken:'fixture-A',refreshToken:'fixture-R',expiresAt:1}))
      expect(traktModule.saveTraktCredentials).not.toHaveBeenCalled()
      expect(traktModule.saveTraktConfig).not.toHaveBeenCalled()
      expect(host.textContent).toContain('Trakt pairing cancelled.')
      expect(button('Connect with Trakt').disabled).toBe(false)
    } finally { vi.useRealTimers() }
  })

  it('expires a held poll without storing a late authorization', async () => {
    vi.useFakeTimers()
    try {
      let settle!: (result: Awaited<ReturnType<typeof traktModule.pollDeviceToken>>) => void
      vi.mocked(traktModule.requestDeviceCode).mockResolvedValueOnce({deviceCode:'owned-expiring',userCode:'TEST-ONLY',verificationUrl:'https://trakt.tv/activate',expiresIn:8,interval:5})
      vi.mocked(traktModule.pollDeviceToken).mockImplementationOnce(() => new Promise(resolve => { settle = resolve }))
      const button = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === name)!
      await act(async () => root.render(<TraktSettingsModal open onClose={() => {}} />))
      await act(async () => button('Connect with Trakt').click())
      await act(async () => { await vi.advanceTimersByTimeAsync(8100) })
      expect(traktModule.pollDeviceToken).toHaveBeenCalledTimes(1)
      expect(host.textContent).toContain('Device code has expired. Please try again.')
      await act(async () => settle({status:'success',accessToken:'fixture-A',refreshToken:'fixture-R',expiresAt:1}))
      expect(traktModule.saveTraktCredentials).not.toHaveBeenCalled()
      expect(button('Connect with Trakt').disabled).toBe(false)
    } finally { vi.useRealTimers() }
  })

  it('renders user details and triggers manual sync when connected', async () => {
    vi.mocked(traktModule.loadTraktConfig).mockReturnValue(connectedConfig)
    vi.mocked(traktModule.hydrateTraktConfig).mockResolvedValue(connectedConfig)
    vi.mocked(traktModule.performTraktSync).mockResolvedValue({
      moviesImported: 12,
      episodesImported: 45,
      moviesExported: 0,
      episodesExported: 0,
      unmatchedMovies:0, unmatchedEpisodes:0, unmatchedLocal:0, timestamp: '2026-11-22T12:00:00Z',
    })

    await act(async () => {
      root.render(<TraktSettingsModal open={true} onClose={() => {}} />)
    })

    expect(host.textContent).toContain('Kinora Viewer')
    expect(host.textContent).toContain('@kinorauser')
    expect(host.textContent).toContain('VIP')

    const syncBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Sync History Now')
    )
    expect(syncBtn).toBeDefined()

    await act(async () => {
      syncBtn?.click()
    })

    expect(traktModule.performTraktSync).toHaveBeenCalled()
    expect(host.textContent).toContain('12 movies and 45 episodes synchronized')
  })

  it('shows an honest generic sync failure even with a connected account, then retries', async () => {
    vi.mocked(traktModule.loadTraktConfig).mockReturnValue(connectedConfig)
    vi.mocked(traktModule.hydrateTraktConfig).mockResolvedValue(connectedConfig)
    const sync = vi.mocked(traktModule.performTraktSync)
    sync.mockRejectedValueOnce(new Error('raw-provider-secret'))
    sync.mockResolvedValueOnce({ moviesImported: 0, episodesImported: 0, moviesExported: 0, episodesExported: 0, unmatchedMovies:0, unmatchedEpisodes:0, unmatchedLocal:0, timestamp: '2026-11-22T12:00:00Z' })
    await act(async () => root.render(<TraktSettingsModal open onClose={() => {}} />))
    const syncBtn = () => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Sync History Now')!
    await act(async () => syncBtn().click())
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Trakt history sync did not complete')
    expect(host.textContent).not.toContain('raw-provider-secret')
    expect(host.textContent).not.toContain('Sync complete')
    expect(host.textContent).toContain('Last synchronized:')
    await act(async () => syncBtn().click())
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.textContent).toContain('Sync complete: 0 movies and 0 episodes synchronized')
  })

  it.each(['close', 'profile', 'disconnect'] as const)('rejects late sync imports and results after %s', async (transition) => {
    vi.mocked(traktModule.loadTraktConfig).mockReturnValue(connectedConfig)
    vi.mocked(traktModule.hydrateTraktConfig).mockImplementation(async id => id === 'default' ? connectedConfig : disconnectedConfig)
    const sync = vi.mocked(traktModule.performTraktSync)
    let finish!: (value: traktModule.TraktSyncSummary) => void
    sync.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const close = vi.fn()
    const render = async (open = true) => act(async () => root.render(<TraktSettingsModal open={open} onClose={close} />))
    const button = (name: string) => [...host.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent)?.trim() === name)!
    await render()
    await act(async () => button('Sync History Now').click())
    const options = sync.mock.calls[0]![3]!
    const imports = [{ ref: 'movie:tmdb:123', title: 'Authored fixture', timestamp: 100 }]
    expect(options.isCurrent?.()).toBe(true)
    expect(await options.commitImports?.(imports)).toBe(true)
    expect(storeFixture.importTraktWatchedChecked).toHaveBeenCalledWith(imports, 'default')
    storeFixture.importTraktWatchedChecked.mockReturnValue(false)
    expect(await options.commitImports?.(imports)).toBe(false)
    storeFixture.importTraktWatchedChecked.mockReturnValue(true)
    storeFixture.importTraktWatchedChecked.mockClear()
    if (transition === 'close') {
      await act(async () => button('Close').click())
      await render(false)
      await render()
    } else if (transition === 'profile') {
      storeFixture.profileId = 'guest'
      await render()
    } else {
      await act(async () => button('Disconnect').click())
    }
    expect(options.isCurrent?.()).toBe(false)
    expect(await options.commitImports?.(imports)).toBe(false)
    expect(storeFixture.importTraktWatchedChecked).not.toHaveBeenCalled()
    await act(async () => finish({ moviesImported: 1, episodesImported: 0, moviesExported: 0, episodesExported: 0, unmatchedMovies:0, unmatchedEpisodes:0, unmatchedLocal:0, timestamp: '2026-11-22T12:00:00Z' }))
    expect(host.textContent).not.toContain('Sync complete')
  })

  it('does not collect or submit watched history when the current profile lacks a local-owner receipt', async () => {
    vi.mocked(traktModule.loadTraktConfig).mockReturnValue(connectedConfig)
    vi.mocked(traktModule.hydrateTraktConfig).mockResolvedValue(connectedConfig)
    storeFixture.importTraktWatchedChecked.mockReturnValue(false)
    await act(async () => root.render(<TraktSettingsModal open onClose={() => {}} />))
    const syncBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Sync History Now')!
    await act(async () => syncBtn.click())
    expect(storeFixture.importTraktWatchedChecked).toHaveBeenCalledWith([], 'default')
    expect(traktModule.performTraktSync).not.toHaveBeenCalled()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('No history was sent.')
    expect(syncBtn.disabled).toBe(false)
  })

  it('does not start sync with known expired authorization', async () => {
    const expired = { ...connectedConfig, expiresAt: Date.now() - 1000 }
    vi.mocked(traktModule.loadTraktConfig).mockReturnValue(expired)
    vi.mocked(traktModule.hydrateTraktConfig).mockResolvedValue(expired)
    await act(async () => root.render(<TraktSettingsModal open onClose={() => {}} />))
    expect(host.textContent).toContain('Trakt authorization has expired')
    const syncBtn = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Sync History Now')!
    expect(syncBtn.disabled).toBe(true)
    await act(async () => syncBtn.click())
    expect(traktModule.performTraktSync).not.toHaveBeenCalled()
  })

  it('disconnects user account when Disconnect is clicked', async () => {
    vi.mocked(traktModule.loadTraktConfig).mockReturnValue(connectedConfig)
    vi.mocked(traktModule.hydrateTraktConfig).mockResolvedValue(connectedConfig)

    await act(async () => {
      root.render(<TraktSettingsModal open={true} onClose={() => {}} />)
    })

    const disconnectBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Disconnect')
    )
    expect(disconnectBtn).toBeDefined()

    await act(async () => {
      disconnectBtn?.click()
    })

    expect(traktModule.clearTraktTokens).toHaveBeenCalled()
  })
})
