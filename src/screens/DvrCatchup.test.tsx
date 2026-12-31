// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as native from '../lib/native'
import { ToastProvider } from '../components/Toast'
import { catchupRef, channelRef, m3uCatchupRef, recordingRef, resolve } from '../data/refs'
import { ProfileProvider } from '../state/profiles'
import { PlaybackProvider } from '../state/playbackContext'
import { StoreProvider } from '../state/store'
import type { PlaylistSource } from '../state/playlists'
import { LiveTV } from './LiveTV'
import { Player } from './Player'
import { Recordings } from './Recordings'
import { Settings } from './Settings'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function mount(initialEntry: string, initialPlaylists?: PlaylistSource[]) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)

  act(() => {
    root.render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <ToastProvider>
          <ProfileProvider>
            <StoreProvider initialDemo={!initialPlaylists} initialPlaylists={initialPlaylists}>
              <PlaybackProvider>
                <Routes>
                  <Route path="/recordings" element={<Recordings />} />
                  <Route path="/live" element={<LiveTV />} />
                  <Route path="/watch/:ref" element={<Player />} />
                  <Route path="/settings/:section" element={<Settings />} />
                </Routes>
              </PlaybackProvider>
            </StoreProvider>
          </ProfileProvider>
        </ToastProvider>
      </MemoryRouter>,
    )
  })

  return {
    host,
    unmount: () => {
      act(() => root.unmount())
      host.remove()
    },
  }
}

describe('DVR, Live TV Recording, Catch-up TV & Timeshift', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('resolves recording and catchup refs cleanly for HLS playback', () => {
    const recRef = recordingRef('rec_1731636000_abcd1234')
    expect(recRef).toBe('recording:rec_1731636000_abcd1234')

    const recResolved = resolve(recRef, Date.now(), undefined, undefined, false)
    expect(recResolved).toBeDefined()
    expect(recResolved?.kind).toBe('recording')
    if (recResolved?.kind === 'recording') {
      expect(recResolved.streamUrl).toBe('kstream://localhost/dvr/rec_1731636000_abcd1234/playlist.m3u8')
    }

    const cuRef = catchupRef('xt-src-1', '1001', 1731636000, 60)
    expect(cuRef).toBe('catchup:xt:xt-src-1:1001:1731636000:60')

    const cuResolved = resolve(cuRef, Date.now(), undefined, undefined, false)
    expect(cuResolved).toBeDefined()
    expect(cuResolved?.kind).toBe('catchup')
    if (cuResolved?.kind === 'catchup') {
      expect(cuResolved.streamUrl).toBe('') // stored archive never contains transport admission
      expect(cuResolved.item.durationMins).toBe(60)
      expect(cuResolved.item.startTimestamp).toBe(1731636000)
    }

    const m3uRef = m3uCatchupRef('ch-m3u-1', 1731636000, 60, 1731639600)
    expect(m3uRef).toBe('catchup:m3u:ch-m3u-1:1731636000:60:1731639600')

    const dummyChannel = {
      id: 'ch-m3u-1',
      number: 1,
      name: 'BBC One HD',
      group: 'General',
      categories: ['General'],
      logoUrl: null,
      mark: { text: 'BBC', tone: '#3d4650' },
      streamUrl: 'https://streams.example/bbc1.m3u8',
      hd: true,
      sourceId: 'src-m3u',
      tvgId: 'bbc1.uk',
      catchupType: 'append',
      catchupSource: '?playpath=${start}&duration=${duration}',
    }

    const m3uResolved = resolve(m3uRef, Date.now(), (id) => id === 'ch-m3u-1' ? dummyChannel as any : undefined, undefined, false)
    expect(m3uResolved).toBeDefined()
    expect(m3uResolved?.kind).toBe('catchup')
    if (m3uResolved?.kind === 'catchup') {
      expect(m3uResolved.title).toBe('BBC One HD (Catch-up)')
      expect(m3uResolved.streamUrl).toContain('catchup://m3u/?')
      expect(m3uResolved.streamUrl).toContain('url=https%3A%2F%2Fstreams.example%2Fbbc1.m3u8')
      expect(m3uResolved.streamUrl).toContain('start=1731636000')
      expect(m3uResolved.streamUrl).toContain('dur=60')
    }
  })

  it('does not offer manual recording for a sample channel in Player', async () => {
    const { host, unmount } = mount(`/watch/${encodeURIComponent(channelRef('northlight-one'))}`)

    await act(async () => {
      await new Promise((r) => setTimeout(r, 50))
    })

    const recordBtn = host.querySelector('[data-testid="player-record-btn"]') as HTMLButtonElement | null
    expect(recordBtn).toBeNull()
    unmount()
  })

  it('supports live TV timeshift rewind, delay indicator, and jump to live edge', async () => {
    // This mounted test owns media events; give the current session a real adapter
    // shape instead of attaching synthetic DVR ranges to an unsupported player.
    const streamHandle = 'http://kstream.localhost/' + 'd'.repeat(32)
    const open = vi.spyOn(native, 'openStream').mockResolvedValueOnce({ url: streamHandle, session: 76, format: 'direct' })
    const close = vi.spyOn(native, 'closeStream').mockResolvedValue(undefined)
    let unmountFixture: (() => void) | undefined
    onTestFinished(() => {
      try { unmountFixture?.() } finally { open.mockRestore(); close.mockRestore() }
    })
    const livePlaylist: PlaylistSource = {
      id: 'pl-dvr-test',
      name: 'Live DVR Source',
      origin: 'url',
      url: 'https://playlists.example/live.m3u',
      label: 'playlists.example',
      status: 'parsed',
      op: 1,
      addedAt: Date.now(),
      lastAttempt: Date.now(),
      lastSuccess: Date.now(),
      error: null,
      entries: [],
      duplicates: 0,
      skipped: 0,
      warnings: [],
      channels: [{
        id: 'pl-dvr-test~ch-1',
        number: 1,
        name: 'Northlight Live HD',
        group: 'News',
        categories: ['News'],
        logoUrl: null,
        mark: { text: 'NL', tone: '#3d4650' },
        streamUrl: 'https://streams.example/northlight.m3u8',
        hd: true,
        sourceId: 'pl-dvr-test',
        tvgId: 'northlight.uk',
      }],
    }
    const { host, unmount } = mount(`/watch/${encodeURIComponent(channelRef('pl-dvr-test~ch-1'))}`, [livePlaylist])
    unmountFixture = unmount

    await act(async () => {
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(open).toHaveBeenCalledTimes(1)
    expect(open.mock.calls[0]?.[0]).toBe('https://streams.example/northlight.m3u8')
    expect(host.querySelector('video')?.getAttribute('src')).toBe(streamHandle)

    // Initially no media position is known.
    expect(host.querySelector('[data-testid="timeshift-delay-badge"]')).toBeNull()

    // Without a seekable or buffered media window, live seek controls stay hidden
    expect(host.querySelector('[data-testid="timeshift-rewind-btn"]')).toBeNull()
    expect(host.querySelector('[data-testid="timeshift-delay-badge"]')).toBeNull()

    // With a real seekable live DVR window (0..120s), rewind appears, seeks the video element, and updates delay truthfully
    const videoEl = document.querySelector('video')
    expect(videoEl).not.toBeNull()
    if (videoEl) {
      Object.defineProperty(videoEl,'currentSrc',{configurable:true,get:()=>streamHandle})
      Object.defineProperty(videoEl,'readyState',{configurable:true,get:()=>4})
      // The authored playing event represents an actually running decoder;
      // HappyDOM cannot advance native media state itself.
      Object.defineProperty(videoEl,'paused',{configurable:true,get:()=>false})
      Object.defineProperty(videoEl, 'currentTime', { configurable: true, writable: true, value: 120 })
      Object.defineProperty(videoEl, 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 120 } })
      Object.defineProperty(videoEl, 'buffered', { configurable: true, value: { length: 1, start: () => 90, end: () => 120 } })
      await act(async () => {
        videoEl.dispatchEvent(new Event('loadedmetadata'))
        videoEl.dispatchEvent(new Event('progress'))
        videoEl.dispatchEvent(new Event('playing'))
      })
    }
    expect(host.querySelector('[data-testid="live-edge-badge"]')?.textContent).toBe('Live')

    const rewindBtn = host.querySelector('[data-testid="timeshift-rewind-btn"]') as HTMLButtonElement | null
    expect(rewindBtn).not.toBeNull()

    // Rewind 15s twice (-30s)
    await act(async () => {
      rewindBtn?.click()
      rewindBtn?.click()
      videoEl?.dispatchEvent(new Event('timeupdate'))
    })

    const delayBadge = host.querySelector('[data-testid="timeshift-delay-badge"]')
    expect(delayBadge).not.toBeNull()
    expect(delayBadge?.textContent).toContain('-0:30')
    expect(videoEl?.currentTime).toBe(90)

    // Jump to Live
    const jumpLiveBtn = host.querySelector('[data-testid="jump-to-live-btn"]') as HTMLButtonElement | null
    expect(jumpLiveBtn).not.toBeNull()
    await act(async () => {
      jumpLiveBtn?.click()
      videoEl?.dispatchEvent(new Event('timeupdate'))
    })

    expect(host.querySelector('[data-testid="timeshift-delay-badge"]')).toBeNull()
    expect(host.querySelector('[data-testid="live-edge-badge"]')?.textContent).toBe('Live')
    // Leave genuine contiguous buffered headroom rather than landing on the
    // rolling playlist tail; the position is still inside the live band.
    expect(videoEl?.currentTime).toBe(117.5)
    expect(120 - (videoEl?.currentTime ?? 0)).toBeGreaterThanOrEqual(1)
  })

  it('creates, pauses, and deletes recurring Series Rules in the Recordings screen', async () => {
    let rules: native.SeriesRule[] = []
    const reads = [
      vi.spyOn(native, 'dvrGetRecordings').mockResolvedValue([]),
      vi.spyOn(native, 'dvrGetRules').mockImplementation(async () => rules),
      vi.spyOn(native, 'dvrGetConfig').mockResolvedValue({
        storagePath: '/test/recordings', maxStorageBytes: 0, minFreeDiskSpaceBytes: 0,
        defaultPaddingStartMins: 0, defaultPaddingEndMins: 0, retentionDays: 7,
        autoDeleteUnprotected: false, timeshiftBufferMins: 0,
      }),
      vi.spyOn(native, 'dvrSaveRule').mockImplementation(async rule => {
        rules = [...rules.filter(item => item.id !== rule.id), rule]
        return rule
      }),
      vi.spyOn(native, 'dvrDeleteRule').mockImplementation(async id => {
        rules = rules.filter(rule => rule.id !== id)
      }),
    ]
    onTestFinished(() => reads.forEach(spy => spy.mockRestore()))

    const { host, unmount } = mount('/recordings')

    await act(async () => {
      await new Promise((r) => setTimeout(r, 50))
    })

    // Empty and populated views share the header action and its focus return target.
    const rulesTab = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Series Rules (0)')!
    await act(async () => rulesTab.click())
    expect(host.textContent).toContain('No series rules configured')
    const openers = [...host.querySelectorAll('button')].filter(b => /^(New|Create) Series Rule$/.test(b.textContent?.trim() ?? ''))
    expect(openers).toHaveLength(1)
    const opener = host.querySelector<HTMLButtonElement>('.rec-header-actions button.btn-primary')!
    expect(openers[0]).toBe(opener)
    await act(async () => opener.click())
    const ruleDialog = host.querySelector<HTMLElement>('[role="dialog"][aria-label="New Series Recording Rule"]')!
    expect(ruleDialog.contains(document.activeElement)).toBe(true)
    await act(async () => ruleDialog.querySelector<HTMLButtonElement>('[aria-label="Close series rule modal"]')!.click())
    expect(document.activeElement).toBe(opener)
    expect(host.querySelector('[role="dialog"]')).toBeNull()

    // Open New Series Rule modal
    const newRuleBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('New Series Rule'),
    )
    expect(newRuleBtn).toBeDefined()
    await act(async () => {
      newRuleBtn?.click()
    })

    const titleInput = host.querySelector('#rule-title-input') as HTMLInputElement | null
    expect(titleInput).not.toBeNull()

    await act(async () => {
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
      nativeSetter?.call(titleInput, 'Planet Earth')
      titleInput?.dispatchEvent(new Event('input', { bubbles: true }))
      titleInput?.dispatchEvent(new Event('change', { bubbles: true }))
    })

    const form = host.querySelector('form.series-rule-modal') as HTMLFormElement | null
    expect(form).not.toBeNull()
    await act(async () => {
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await new Promise((r) => setTimeout(r, 50))
    })

    // Should switch to Series Rules tab and display the new rule
    expect(host.textContent).toContain('Planet Earth')
    expect(host.textContent).toContain('Active Rule')
    expect(host.textContent).toContain('All Episodes')

    // Pause rule
    const pauseRuleBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Pause Rule'),
    )
    expect(pauseRuleBtn).toBeDefined()
    await act(async () => {
      pauseRuleBtn?.click()
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(host.textContent).toContain('Paused')

    // Delete rule
    const deleteRuleBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Delete Rule'),
    )
    expect(deleteRuleBtn).toBeDefined()
    await act(async () => {
      deleteRuleBtn?.click()
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(host.textContent).toContain('No series rules configured')

    unmount()
  })

  it('renders DVR & Recording settings section cleanly', async () => {
    const { host, unmount } = mount('/settings/dvr')

    await act(async () => {
      await new Promise((r) => setTimeout(r, 50))
    })

    expect(host.textContent).toContain('DVR & Recording')
    expect(host.textContent).toContain('Maximum storage allocation')
    expect(host.textContent).toContain('Default start padding')
    expect(host.textContent).toContain('Default end padding')
    expect(host.textContent).toContain('Timeshift buffer window')

    unmount()
  })

  it('does not offer recording controls for sample guide channels without a source', async () => {
    const { host, unmount } = mount('/live?q=Northlight%20One')

    await act(async () => {
      await new Promise((r) => setTimeout(r, 50))
    })

    // Find an upcoming programme cell in the EPG grid (one that is not past and not on now)
    let cells = Array.from(host.querySelectorAll('button.prog')) as HTMLButtonElement[]
    let futureCell = cells.find((c) => !c.classList.contains('is-past') && !c.classList.contains('is-now'))
    if (!futureCell) {
      // If running late in the day when all programmes have started, advance to next day
      const nextDayBtn = host.querySelector('button[aria-label="Next day"]') as HTMLButtonElement | null
      if (nextDayBtn) {
        await act(async () => {
          nextDayBtn.click()
          await new Promise((r) => setTimeout(r, 50))
        })
        cells = Array.from(host.querySelectorAll('button.prog')) as HTMLButtonElement[]
        futureCell = cells.find((c) => !c.classList.contains('is-past') && !c.classList.contains('is-now'))
      }
    }
    expect(futureCell).toBeDefined()

    // Select future programme to open detail sheet
    await act(async () => {
      futureCell?.click()
      await new Promise((r) => setTimeout(r, 50))
    })

    expect(host.textContent).toContain('Recording unavailable for this channel.')
    expect(Array.from(host.querySelectorAll('button')).some((b) => b.textContent?.includes('Schedule Recording'))).toBe(false)
    expect(Array.from(host.querySelectorAll('button')).some((b) => b.textContent?.includes('Record Series'))).toBe(false)

    unmount()
  })

  it('does not present mock DVR capacity as real browser disk storage', async () => {
    const { host, unmount } = mount('/recordings')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50))
    })

    const banner = host.querySelector('[data-testid="dvr-storage-banner"]')
    expect(banner).not.toBeNull()
    const text = banner?.textContent || ''
    expect(text).toContain('Actual disk capacity is unavailable in this browser preview.')
    expect(text).not.toContain('free on disk')
    expect(text).not.toContain('NaN')
    expect(text).not.toContain('NaN MB')
    expect(text).not.toContain('undefined')

    unmount()
  })
})
