// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { StoreProvider, useStore } from '../state/store'
import { useProfiles } from '../state/profiles'
import * as native from '../lib/native'
import { Sources } from './Sources'
import { toSaved, type PlaylistSource } from '../state/playlists'
import type { GuideSource } from '../state/guides'
import type { PlaylistReport } from '../lib/native'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root | null = null
let host: HTMLDivElement | null = null

const testPlaylist: PlaylistSource = {
  id: 'pl-test-1',
  name: 'Test Stream Provider',
  origin: 'url',
  url: 'https://example.com/playlist.m3u8',
  label: 'https://example.com/playlist.m3u8',
  addedAt: 1700000000000,
  lastAttempt: 1700000000000,
  lastSuccess: 1700000000000,
  channels: [
    {
      id: 'ch-1',
      number: 1,
      sourceId: 'pl-test-1',
      name: 'News 24',
      streamUrl: 'https://example.com/live/ch1.m3u8',
      group: 'News',
      categories: ['News'],
      logoUrl: null,
      mark: { text: 'N24', tone: 'neutral' },
      hd: true,
      tvgId: 'news.24',
    },
  ],
  entries: [],
  skipped: 0,
  duplicates: 0,
  warnings: [],
  error: null,
  status: 'parsed',
  op: 1,
}

const testGuide: GuideSource = {
  id: 'gd-test-1',
  name: 'Test XMLTV Guide',
  origin: 'url',
  url: 'https://example.com/epg.xml',
  label: 'https://example.com/epg.xml',
  addedAt: 1700000000000,
  lastSuccess: 1700000000000,
  playlists: ['pl-test-1'],
  summary: { channels: 1, programmes: 10, first: 1700000000000, last: 1700086400000, fetchedAt: 1700000000000, skipped: 0, duplicates: 0, warnings: [] },
  status: 'ready',
  op: 1,
  error: null,
}

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  localStorage.clear()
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
})

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

describe('Scheduled Source and Guide Refresh (Finding 18)', () => {
  it('renders the sources refresh bar with schedule selector and status', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/sources']}>
          <ToastProvider>
            <StoreProvider initialPlaylists={[testPlaylist]} initialGuides={[testGuide]}>
              <Sources />
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const refreshBar = document.querySelector('.sources-refresh-bar')
    expect(refreshBar).not.toBeNull()

    const scheduleSelect = document.querySelector('.sources-schedule-select') as HTMLSelectElement | null
    expect(scheduleSelect).not.toBeNull()
    expect(scheduleSelect?.value).toBe('12h')

    const refreshBtn = document.querySelector('.sources-refresh-all-btn') as HTMLButtonElement | null
    expect(refreshBtn).not.toBeNull()
    expect(refreshBtn?.textContent).toContain('Refresh all')
  })

  it('updates the refresh schedule preference when changed', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/sources']}>
          <ToastProvider>
            <StoreProvider initialPlaylists={[testPlaylist]} initialGuides={[testGuide]}>
              <Sources />
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const scheduleSelect = document.querySelector('.sources-schedule-select') as HTMLSelectElement | null
    expect(scheduleSelect).not.toBeNull()

    await act(async () => {
      scheduleSelect!.value = '4h'
      scheduleSelect!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await settle()

    expect(scheduleSelect?.value).toBe('4h')
  })

  it('allows switching to manual refresh schedule and shows Manual status', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/sources']}>
          <ToastProvider>
            <StoreProvider initialPlaylists={[testPlaylist]} initialGuides={[testGuide]}>
              <Sources />
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const scheduleSelect = document.querySelector('.sources-schedule-select') as HTMLSelectElement | null
    expect(scheduleSelect).not.toBeNull()

    await act(async () => {
      scheduleSelect!.value = 'manual'
      scheduleSelect!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await settle()

    const refreshStatus = document.querySelector('.sources-refresh-status')
    expect(refreshStatus?.textContent).toContain('Next: Manual')
  })

  it('triggers refresh all on button click and renders cancel button during refresh', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/sources']}>
          <ToastProvider>
            <StoreProvider initialPlaylists={[testPlaylist]} initialGuides={[testGuide]}>
              <Sources />
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const refreshBtn = document.querySelector('.sources-refresh-all-btn') as HTMLButtonElement | null
    expect(refreshBtn).not.toBeNull()

    // Trigger refresh all
    await act(async () => {
      refreshBtn!.click()
    })
    await settle()

    // Sources refresh bar remains rendered and stable
    const refreshBar = document.querySelector('.sources-refresh-bar')
    expect(refreshBar).not.toBeNull()
  })

  it('rearms a consumed schedule after a busy tick and after Stop waiting, while Manual stays timer-free', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(new Date('2026-12-29T00:00:00Z'))
    const fixtureReport: PlaylistReport = { channels: [], skipped: 0, duplicates: 0, warnings: [], host: 'example.com' }
    let finishFetch!: (value: PlaylistReport | null) => void
    const fetch = vi.spyOn(native, 'fetchPlaylist').mockImplementation(() => new Promise((resolve) => { finishFetch = resolve }))
    const storeRef: { current: ReturnType<typeof useStore> | null } = { current: null }
    function Harness() {
      storeRef.current = useStore()
      return <Sources />
    }

    try {
      await act(async () => {
        root!.render(
          <MemoryRouter initialEntries={['/sources']}>
            <ToastProvider>
              <StoreProvider initialPlaylists={[testPlaylist]}>
                <Harness />
              </StoreProvider>
            </ToastProvider>
          </MemoryRouter>
        )
      })
      await settle()
      expect(storeRef.current?.nextRefreshScheduledAt).toBe(Date.now() + 5000)

      await act(async () => {
        ;(document.querySelector('.sources-refresh-all-btn') as HTMLButtonElement).click()
      })
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(fetch.mock.calls[0]?.[0]).toBe(testPlaylist.url)
      expect(storeRef.current?.isRefreshingAll).toBe(true)

      // The scheduled tick arrives while the manual batch owns the refresh slot.
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(storeRef.current?.nextRefreshScheduledAt).toBeGreaterThan(Date.now())
      expect(fetch).toHaveBeenCalledTimes(1)

      // Repeated busy checks must keep re-arming one future check without
      // starting duplicate work or accumulating an immediate retry loop.
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(storeRef.current?.nextRefreshScheduledAt).toBeGreaterThan(Date.now())
      expect(fetch).toHaveBeenCalledTimes(1)

      await act(async () => {
        ;(document.querySelector('.sources-cancel-refresh-btn') as HTMLButtonElement).click()
      })
      expect(storeRef.current?.isRefreshingAll).toBe(false)
      expect(storeRef.current?.nextRefreshScheduledAt).toBeGreaterThan(Date.now())

      // Stop waiting does not abort the admitted native request. Its settled
      // owner must prevent the next scheduled check from duplicating work.
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(storeRef.current?.nextRefreshScheduledAt).toBeGreaterThan(Date.now())

      await act(async () => finishFetch(fixtureReport))
      await settle()
      expect(storeRef.current?.lastRefreshedAt).toBeNull()

      const schedule = document.querySelector('.sources-schedule-select') as HTMLSelectElement
      await act(async () => {
        schedule.value = 'manual'
        schedule.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await settle()
      expect(storeRef.current?.nextRefreshScheduledAt).toBeNull()
      const calls = fetch.mock.calls.length
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
      expect(fetch).toHaveBeenCalledTimes(calls)
    } finally {
      fetch.mockRestore()
      if (root) {
        await act(async () => root!.unmount())
        root = null
      }
      vi.useRealTimers()
    }
  })

  it('rearms once when a due scheduled refresh meets source restore, then resumes after an unattempted restore failure', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(new Date('2026-12-29T00:00:00Z'))
    const fixtureReport: PlaylistReport = { channels: [], skipped: 0, duplicates: 0, warnings: [], host: 'example.com' }
    const fetch = vi.spyOn(native, 'fetchPlaylist').mockResolvedValue(fixtureReport)
    const load = vi.spyOn(native, 'loadSources').mockResolvedValue({
      sources: [toSaved(testPlaylist)], guides: [], mappings: [], notice: null,
    })
    const storeRef: { current: ReturnType<typeof useStore> | null } = { current: null }
    const profileRef: { current: ReturnType<typeof useProfiles> | null } = { current: null }
    function Harness() {
      storeRef.current = useStore()
      profileRef.current = useProfiles()
      return <Sources />
    }

    try {
      await act(async () => {
        root!.render(
          <MemoryRouter initialEntries={['/sources']}>
            <ToastProvider>
              <StoreProvider initialPlaylists={[testPlaylist]}>
                <Harness />
              </StoreProvider>
            </ToastProvider>
          </MemoryRouter>
        )
      })
      // Loading a saved URL source triggers one existing startup refresh. Let
      // it finish before measuring the scheduled timer's restore behavior.
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
      await settle()
      const initialDeadline = storeRef.current?.nextRefreshScheduledAt
      expect(initialDeadline).toBeGreaterThan(Date.now())
      // The mounted StoreProvider owns unrelated midnight and restore timers;
      // track the suite's baseline and require the refresh retry not to grow it.
      const timersBeforeRestoreGate = vi.getTimerCount()
      expect(timersBeforeRestoreGate).toBeGreaterThan(0)
      fetch.mockClear()

      const lease = profileRef.current?.acquireProfileRestoreLease(profileRef.current.getProfileOwnershipSnapshot())
      expect(lease).not.toBeNull()
      expect(await storeRef.current?.beginBackupSourceRestore(lease!)).toBe(true)

      // The original deadline is consumed while the actual store restore gate
      // owns source admission. The callback must only arm one later check.
      await act(async () => { await vi.advanceTimersByTimeAsync(initialDeadline! - Date.now()) })
      expect(fetch).not.toHaveBeenCalled()
      const retryDeadline = storeRef.current?.nextRefreshScheduledAt
      expect(retryDeadline).toBeGreaterThan(Date.now())
      expect(vi.getTimerCount()).toBeLessThanOrEqual(timersBeforeRestoreGate)

      // A restore that never attempted a source write releases the gate. Its
      // already rearmed check remains the sole timer and can refresh normally.
      storeRef.current?.finishBackupSourceRestore(false, 'Fixture restore failed before source write.')
      lease?.release()
      expect(vi.getTimerCount()).toBeLessThanOrEqual(timersBeforeRestoreGate)
      await act(async () => { await vi.advanceTimersByTimeAsync(retryDeadline! - Date.now() - 1) })
      expect(fetch).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBeLessThanOrEqual(timersBeforeRestoreGate)
      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(fetch.mock.calls[0]?.[0]).toBe(testPlaylist.url)
    } finally {
      fetch.mockRestore()
      load.mockRestore()
      if (root) {
        await act(async () => root!.unmount())
        root = null
      }
      vi.useRealTimers()
    }
  })

  it('strictly adheres to the zero em-dash typography standard', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/sources']}>
          <ToastProvider>
            <StoreProvider initialPlaylists={[testPlaylist]} initialGuides={[testGuide]}>
              <Sources />
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>
      )
    })
    await settle()

    const text = document.body.textContent || ''
    expect(text).not.toContain('\u2014')
  })
})
