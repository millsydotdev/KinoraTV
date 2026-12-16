// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TraktSettingsModal } from './TraktSettingsModal'
import * as traktModule from '../lib/trakt'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../state/store', () => ({
  useStore: () => ({
    activeProfile: { id: 'default' },
    setWatched: vi.fn(),
    recordView: vi.fn(),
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

  it('renders user details and triggers manual sync when connected', async () => {
    vi.mocked(traktModule.loadTraktConfig).mockReturnValue(connectedConfig)
    vi.mocked(traktModule.hydrateTraktConfig).mockResolvedValue(connectedConfig)
    vi.mocked(traktModule.performTraktSync).mockResolvedValue({
      moviesImported: 12,
      episodesImported: 45,
      moviesExported: 0,
      episodesExported: 0,
      timestamp: '2026-11-22T12:00:00Z',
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
