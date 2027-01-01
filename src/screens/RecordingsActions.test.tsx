// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { BackgroundTaskProvider, BackgroundTaskTrigger } from '../components/BackgroundTaskCenter'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Recording, SeriesRule } from '../lib/native'
import { StoreContext } from '../state/store'
import { recheckRecordingCapture, type RecordingCaptureAction } from '../lib/recordingCaptureFeedback'
import { Recordings } from './Recordings'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const { toast, isTauri } = vi.hoisted(() => ({ toast: vi.fn(), isTauri: vi.fn(() => false) }))
vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  isTauri,
  // The synthetic native recorder has no published media. Explicitly
  // acknowledge only the revocation before the household handoff.
  bindRemoteMediaOwner: async (owner: string | null) => owner === null ? 0 : null,
}))
vi.mock('../components/Toast', () => ({ useToast: () => toast }))
vi.mock('../components/PageHeader', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }))

const recording: Recording = {
  id: 'rec-fixture', channelId: 'channel-fixture', channelName: 'Fixture Channel', channelLogo: null,
  programmeId: 'programme-fixture', title: 'Fixture Programme', description: null,
  startTime: 1_800_000_000, endTime: 1_800_003_600, durationSecs: 3600,
  paddingStartMins: 0, paddingEndMins: 0, status: 'scheduled', errorMessage: null,
  filePath: null, fileSizeBytes: 0, isProtected: false, seriesRuleId: null, createdAt: 1_799_000_000,
}

function deferred<T>() {
  let reject!: (error: Error) => void
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise })
  return { promise, reject, resolve }
}

function mount(store: Record<string, unknown>, useTaskProjection = false) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  function ProfileControls() {
    const { switchProfile } = useProfiles()
    return <>
      <button id="guest-rec-profile" onClick={() => switchProfile('qa_guest')}>Guest</button>
      <button id="owner-rec-profile" onClick={() => switchProfile('default')}>Owner</button>
      <BackgroundTaskTrigger />
    </>
  }
  const app = (
    <MemoryRouter initialEntries={['/recordings']}>
      <StoreContext.Provider value={store as never}>
        <Routes><Route path="/recordings" element={<Recordings />} /><Route path="/watch/:ref" element={<p>Opened recording playback</p>} /></Routes>
      </StoreContext.Provider>
    </MemoryRouter>
  )
  act(() => root.render(useTaskProjection
    ? <ProfileProvider><BackgroundTaskProvider><ProfileControls />{app}</BackgroundTaskProvider></ProfileProvider> : app))

  return { host, unmount: () => { act(() => root.unmount()); host.remove() } }
}

function storeWith(recordings: Recording[]) {
  const refreshDvrState = vi.fn()
  return {
    recordings,
    seriesRules: [],
    prefs: { demoMode: false },
    dvrStorageInfo: null,
    dvrConfig: null,
    findChannel: vi.fn(),
    recordingScheduleChangeIds: new Set<string>(),
    changeRecordingCapture: vi.fn(),
    dvrAvailability: 'available',
    deleteRecording: vi.fn(),
    recordingCaptureReviewIds: new Set<string>(),
    refreshDvrState,
    reviewRecordingCapture: vi.fn(async (expected: Recording, action: RecordingCaptureAction) => recheckRecordingCapture(expected, action, await refreshDvrState())),
  }
}

afterEach(() => {
  document.body.replaceChildren()
  toast.mockReset()
  isTauri.mockReturnValue(false)
  vi.useRealTimers()
})

describe('Recordings action recovery', () => {
  it('puts the nearest padded future capture first without hiding older schedules', async () => {
    const now = Math.floor(Date.now() / 1000)
    const { host, unmount } = mount(storeWith([
      { ...recording, id: 'later', startTime: now + 3600 },
      { ...recording, id: 'next-padded', startTime: now + 3720, paddingStartMins: 5 },
      { ...recording, id: 'stale', startTime: now - 700 },
    ]))
    const scheduled = [...host.querySelectorAll('button')].find(button => /^Scheduled/.test(button.textContent?.trim() ?? ''))!
    await act(async () => scheduled.click())
    expect([...host.querySelectorAll<HTMLElement>('[data-testid^="recording-card-"]')].map(card => card.dataset.testid)).toEqual([
      'recording-card-next-padded', 'recording-card-later', 'recording-card-stale',
    ])
    expect(host.querySelector('.recording-duration')).toBeNull()
    unmount()
  })

  it('keeps actual schedule timestamps and does not label a failed start as a recording', async () => {
    const scheduledStart = '2026-10-25T00:30:00.000Z'
    const failedStart = '2026-10-25T01:30:00.000Z'
    const { host, unmount } = mount(storeWith([
      { ...recording, id: 'earlier', startTime: Date.parse(scheduledStart) / 1000 },
      { ...recording, id: 'later', startTime: Date.parse(failedStart) / 1000, status: 'failed', scheduledCapture: false, captureStartedAt: null, captureEndedAt: null },
      { ...recording, id: 'unknown', startTime: 0 },
    ]))
    try {
      const first = host.querySelector('[data-testid="recording-card-earlier"]')!
      const later = host.querySelector('[data-testid="recording-card-later"]')!
      const unknown = host.querySelector('[data-testid="recording-card-unknown"]')!
      expect(first.querySelector('time')?.dateTime).toBe(scheduledStart)
      expect(later.querySelector('time')?.dateTime).toBe(failedStart)
      expect(later.querySelector('[data-testid="recording-capture-start"]')).toBeNull()
      expect(unknown.querySelector('time')).toBeNull()
      expect(unknown.textContent).toContain('Start time unavailable')
      const failure = later.querySelector<HTMLButtonElement>('button.rec-badge-action')!
      await act(async () => failure.click())
      const diagnostics = host.querySelector('[aria-label="Recording Failure Diagnostics"]')!
      expect(diagnostics.querySelector('time')?.dateTime).toBe(failedStart)
      expect(diagnostics.textContent).toContain('Requested start:')
      expect(diagnostics.textContent).not.toContain('Recorded:')
    } finally {
      unmount()
    }
  })

  it('recovers a search miss in recordings and rules without leaving or claiming rules are absent', async () => {
    const rule: SeriesRule = {
      id: 'rule-1', title: 'Saved Rule', channelId: null, recordType: 'all_episodes', paddingStartMins: 0,
      paddingEndMins: 0, retentionDays: 30, keepMaxEpisodes: null, isActive: true, createdAt: 1_799_000_000,
    }
    const { host, unmount } = mount({ ...storeWith([recording]), seriesRules: [rule] })
    const search = host.querySelector<HTMLInputElement>('input[type="search"]')!
    const namedButton = (name: string) => [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === name)
    const noMatch = () => act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(search, 'not present')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await noMatch()
    expect(host.textContent).toContain('No matching recordings')
    expect(namedButton('Browse Live TV Guide')).toBeUndefined()
    await act(async () => namedButton('Clear search')!.click())
    expect(host.textContent).toContain(recording.title)
    expect(document.activeElement).toBe(search)

    await noMatch()
    await act(async () => namedButton('Series Rules (1)')!.click())
    expect(host.textContent).toContain('No matching series rules')
    expect(host.textContent).not.toContain('No series rules configured')
    await act(async () => namedButton('Clear search')!.click())
    expect(host.textContent).toContain(rule.title)
    expect(document.activeElement).toBe(search)
    expect(search.getAttribute('aria-label')).toBe('Filter series rules')
    unmount()
  })

  const privateRule: SeriesRule = {
    id: 'owner-rule', title: 'Private family programme', channelId: null, recordType: 'all_episodes',
    paddingStartMins: 1, paddingEndMins: 2, retentionDays: 7, keepMaxEpisodes: 3, isActive: true, createdAt: 42,
  }

  it.each(['pause', 'edit', 'delete', 'rejected deletion'])(
    'retires late series-rule %s feedback across an owner change', async operation => {
      isTauri.mockReturnValue(true)
      const profileKey = 'kinora.profiles.v1', activeKey = 'kinora.active_profile.v1'
      const profiles = localStorage.getItem(profileKey), active = localStorage.getItem(activeKey)
      localStorage.setItem(profileKey, JSON.stringify([
        { id: 'default', name: 'Owner', avatarColor: '#234567', avatarIcon: 'user', isKids: false, createdAt: 1 },
        { id: 'qa_guest', name: 'Guest', avatarColor: '#345678', avatarIcon: 'user', isKids: false, createdAt: 2 },
      ]))
      localStorage.setItem(activeKey, 'default')
      const previous = new Set(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)))
      const receiptKeys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
        .filter(key => key.startsWith('kinora.task_receipt.v1.') && !previous.has(key))
      const request = deferred<SeriesRule | void>()
      const submit = vi.fn(() => request.promise)
      const { host, unmount } = mount({ ...storeWith([]), channels: [], seriesRules: [privateRule],
        saveSeriesRule: submit, deleteSeriesRule: submit }, true)
      const click = (label: string) => act(async () => {
        ;[...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!.click()
      })
      try {
        await click('Series Rules (1)')
        if (operation === 'edit') {
          await click('Edit Rule')
          await click('Save Changes')
        } else await click(operation === 'pause' ? 'Pause Rule' : 'Delete Rule')
        expect(submit).toHaveBeenCalledOnce()
        expect(receiptKeys()).toHaveLength(1)
        const raw = localStorage.getItem(receiptKeys()[0]!)!
        expect(JSON.parse(raw)).toMatchObject({ profileId: 'default', status: 'running',
          kind: operation === 'edit' || operation === 'pause' ? 'recording-rule-save' : 'recording-rule-delete' })
        expect(raw).not.toContain(privateRule.title)
        expect(raw).not.toContain(privateRule.id)
        await click('Guest')
        expect(localStorage.getItem(activeKey)).toBe('qa_guest')
        expect(host.querySelector('[data-testid="series-rules-grid"]')).toBeNull()
        if (operation === 'pause') await click('Owner')
        await act(async () => {
          if (operation === 'rejected deletion') request.reject(new Error('Lost response'))
          else request.resolve(operation === 'pause' ? { ...privateRule, isActive: false }
            : operation === 'edit' ? privateRule : undefined)
        })
        expect(toast).not.toHaveBeenCalled()
      } finally {
        unmount()
        for (const key of receiptKeys()) localStorage.removeItem(key)
        if (profiles === null) localStorage.removeItem(profileKey)
        else localStorage.setItem(profileKey, profiles)
        if (active === null) localStorage.removeItem(activeKey)
        else localStorage.setItem(activeKey, active)
      }
    },
  )

  it('serializes conflicting rule actions and requires an exact pause acknowledgement', async () => {
    const pending = deferred<SeriesRule>()
    const paused = { ...privateRule, isActive: false }
    const save = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(paused)
    const remove = vi.fn()
    const { host, unmount } = mount({ ...storeWith([]), channels: [], seriesRules: [privateRule],
      saveSeriesRule: save, deleteSeriesRule: remove })
    const button = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === name)!
    try {
      await act(async () => button('Series Rules (1)').click())
      const pause = button('Pause Rule'), edit = button('Edit Rule'), del = button('Delete Rule')
      await act(async () => { pause.click(); del.click(); edit.click(); pause.click() })
      expect(save).toHaveBeenCalledExactlyOnceWith(paused)
      expect(remove).not.toHaveBeenCalled()
      expect(host.querySelector('[role="dialog"]')).toBeNull()
      expect([pause, edit, del].every(b => b.disabled)).toBe(true)
      expect(host.querySelector('.recording-card [role="status"]')?.textContent).toContain('Pausing')
      await act(async () => pending.resolve({ ...paused, createdAt: paused.createdAt + 1 }))
      expect(toast).toHaveBeenCalledExactlyOnceWith('Could not confirm the series rule change. Check the current rule before trying again.')
      expect([pause, edit, del].some(b => b.disabled)).toBe(false)
      await act(async () => pause.click())
      expect(toast).toHaveBeenLastCalledWith(`Paused series rule "${privateRule.title}"`)
    } finally {
      unmount()
    }
  })

  it('keeps the draft after a wrong retention acknowledgement and prevents edits while saving', async () => {
    const pending = deferred<SeriesRule>()
    const save = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(privateRule)
    const { host, unmount } = mount({ ...storeWith([]), channels: [], seriesRules: [privateRule], saveSeriesRule: save })
    const button = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === name)!
    try {
      await act(async () => button('Series Rules (1)').click())
      await act(async () => button('Edit Rule').click())
      await act(async () => button('Save Changes').click())
      expect(save).toHaveBeenCalledExactlyOnceWith(privateRule)
      const retention = host.querySelector<HTMLInputElement>('#rule-retention')!
      expect(retention.disabled).toBe(true)
      await act(async () => pending.resolve({ ...privateRule, retentionDays: 1 }))
      expect(host.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain('Could not confirm')
      expect(toast).not.toHaveBeenCalled()
      expect(retention.disabled).toBe(false)
      expect(retention.value).toBe('7')
      await act(async () => button('Save Changes').click())
      expect(host.querySelector('[role="dialog"]')).toBeNull()
      expect(toast).toHaveBeenCalledExactlyOnceWith(`Updated series rule for "${privateRule.title}"`)
    } finally {
      unmount()
    }
  })

  it('discloses independent age and episode limits and their effect on saved recordings', async () => {
    const rule: SeriesRule = {
      id: 'retention-rule', title: 'Saved Rule', channelId: null, recordType: 'all_episodes', paddingStartMins: 1,
      paddingEndMins: 2, retentionDays: null, keepMaxEpisodes: 3, isActive: true, createdAt: 1_799_000_000,
    }
    const { host, unmount } = mount({ ...storeWith([recording]), seriesRules: [rule], channels: [] })
    const namedButton = (name: string) => [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === name)!
    try {
      await act(async () => namedButton('Series Rules (1)').click())
      const card = host.querySelector('[data-testid="series-rule-card-retention-rule"]')!
      expect(card.textContent).toContain('Age retention: No age limit')
      expect(card.textContent).toContain('Episode limit: Latest 3 unprotected completed episodes')
      expect(card.textContent).not.toContain('Keep forever')
      await act(async () => namedButton('Edit Rule').click())
      const dialog = host.querySelector('[aria-label="Edit Series Recording Rule"]')!
      expect(dialog.textContent).toContain('updated retention and episode limits can affect saved recordings')
      expect(dialog.textContent).toContain('Protected recordings are excluded from automatic cleanup')
      expect(dialog.textContent).not.toContain('Existing scheduled and saved recordings stay as they are')
      expect(dialog.querySelector<HTMLInputElement>('#rule-retention')?.value).toBe('0')
      expect(dialog.querySelector<HTMLInputElement>('#rule-keep-max')?.value).toBe('3')
    } finally {
      unmount()
    }
  })

  it('reports a native DVR read failure instead of a browser empty state and offers retry', async () => {
    isTauri.mockReturnValue(true)
    const store = { ...storeWith([]), dvrAvailability: 'unavailable' }
    store.refreshDvrState.mockResolvedValue(undefined)
    const { host, unmount } = mount(store)
    expect(host.textContent).toContain('Could not refresh DVR status or storage.')
    expect(host.textContent).not.toContain('No recordings in this view')
    expect(host.textContent).not.toContain('browser preview')
    const button = [...host.querySelectorAll('button')].find((el) => el.textContent?.includes('Refresh recordings'))!
    await act(async () => button.click())
    expect(store.refreshDvrState).toHaveBeenCalledOnce()
    unmount()
  })

  it('refreshes a pending schedule without overlapping requests and stops when the screen closes', async () => {
    isTauri.mockReturnValue(true)
    vi.useFakeTimers()
    const store = { ...storeWith([recording]), dvrAvailability: 'available' }
    let done!: () => void
    const refresh = new Promise<void>((resolve) => { done = resolve })
    store.refreshDvrState.mockReturnValue(refresh)
    const { unmount } = mount(store)
    await act(async () => vi.advanceTimersByTime(30_000))
    expect(store.refreshDvrState).toHaveBeenCalledOnce()
    await act(async () => done())
    unmount()
    await act(async () => vi.advanceTimersByTime(15_000))
    expect(store.refreshDvrState).toHaveBeenCalledOnce()
  })

  it('shows readable recordings when only native disk telemetry is unavailable', () => {
    isTauri.mockReturnValue(true)
    const store = { ...storeWith([recording]), dvrAvailability: 'available' }
    const { host, unmount } = mount(store)
    expect(host.textContent).toContain('DVR disk capacity is unavailable.')
    expect(host.textContent).not.toContain('Reading local recording and storage details.')
    expect(host.querySelector('[data-testid="recording-card-rec-fixture"]')?.textContent).toContain('Fixture Programme')
    const cancel = [...host.querySelectorAll('button')].find((el) => el.textContent?.trim() === 'Cancel')
    expect(cancel).toBeTruthy()
    expect(cancel?.disabled).toBe(false)
    unmount()
  })

  it('keeps the stop action but waits for saved media before allowing watch during capture', async () => {
    const capturing = { ...recording, status: 'recording' as const, filePath: '/fixture/playlist.m3u8' }
    const initial = mount(storeWith([{ ...capturing, durationSecs: 0 }]))
    expect(initial.host.textContent).toContain('Watch becomes available after the first segment is saved.')
    expect([...initial.host.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Stop')).toBeTruthy()
    expect([...initial.host.querySelectorAll('button')].some(button => button.textContent?.trim().startsWith('Watch'))).toBe(false)
    initial.unmount()

    const ready = mount(storeWith([{ ...capturing, durationSecs: 6 }]))
    const button = [...ready.host.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Watch recording in progress')!
    await act(async () => button.click())
    expect(ready.host.textContent).toContain('Opened recording playback')
    ready.unmount()
  })

  it('offers only the saved portion of a failed capture and keeps empty failures honest', async () => {
    const partial = { ...recording, status: 'failed' as const, filePath: '/fixture/playlist.m3u8', durationSecs: 25 }
    const empty = { ...partial, id: 'rec-empty', durationSecs: 0 }
    const { host, unmount } = mount(storeWith([partial, empty]))
    const failure = host.querySelector('[data-testid="recording-card-rec-fixture"]')!
    const play = [...failure.querySelectorAll('button')].find(button => button.textContent?.includes('Watch saved portion'))!
    expect(failure.textContent).toContain('failed')
    expect(failure.querySelector('.recording-duration')?.textContent).toBe('25s')
    expect(host.querySelector('[data-testid="recording-card-rec-empty"] .recording-duration')).toBeNull()
    expect(host.querySelector('[data-testid="recording-card-rec-empty"]')?.textContent).not.toContain('Watch')
    await act(async () => play.click())
    expect(host.textContent).toContain('Opened recording playback')
    unmount()
  })

  it('keeps typed scheduled programme times distinct from actual capture and exposes the exact saved portion', async () => {
    const typed: Recording = {
      ...recording, status: 'failed', scheduledCapture: true, partialReason: 'source_ended_early',
      captureStartedAt: recording.startTime - 120, captureEndedAt: recording.startTime - 48,
      durationSecs: 71, filePath: '/fixture/playlist.m3u8', fileSizeBytes: 2048,
      errorMessage: 'Source ended before the requested programme finished.',
    }
    const { host, unmount } = mount(storeWith([typed, {
      ...typed, id: 'unknown', captureStartedAt: null, captureEndedAt: null, durationSecs: 0,
    }, {
      ...typed, id: 'invalid', durationSecs: Infinity,
    }]))
    try {
      const card = host.querySelector('[data-testid="recording-card-rec-fixture"]')!
      const stamp = (parent: Element, name: string) => parent.querySelector<HTMLTimeElement>(`time[data-testid="recording-${name}"]`)?.dateTime
      expect(stamp(card, 'planned-start')).toBe(new Date(typed.startTime * 1000).toISOString())
      expect(stamp(card, 'planned-end')).toBe(new Date(typed.endTime * 1000).toISOString())
      expect(stamp(card, 'capture-start')).toBe(new Date(typed.captureStartedAt! * 1000).toISOString())
      expect(stamp(card, 'capture-end')).toBe(new Date(typed.captureEndedAt! * 1000).toISOString())
      expect(card.textContent).toContain('Incomplete')
      expect(card.textContent).toContain(typed.errorMessage)
      expect(card.querySelector('.recording-duration')?.textContent).toBe('1m 11s')
      expect(card.textContent).toContain('Watch saved portion')
      expect(card.textContent).toContain('Protect')
      for (const id of ['unknown', 'invalid']) {
        const unavailable = host.querySelector(`[data-testid="recording-card-${id}"]`)!
        expect(unavailable.querySelector('.recording-duration')).toBeNull()
        expect(unavailable.textContent).not.toContain('Watch saved portion')
        expect(unavailable.textContent).not.toContain('Protect')
      }
      const unknown = host.querySelector('[data-testid="recording-card-unknown"]')!
      expect(stamp(unknown, 'capture-start')).toBeUndefined()
      expect(stamp(unknown, 'capture-end')).toBeUndefined()
      expect(unknown.querySelector('[data-testid="recording-capture-start"]')?.textContent).toBe('Unknown')
      expect(unknown.querySelector('[data-testid="recording-capture-end"]')?.textContent).toBe('Unknown')
      await act(async () => card.querySelector<HTMLButtonElement>('button.rec-badge-action')!.click())
      const diag = host.querySelector('[aria-label="Recording Failure Diagnostics"]')!
      expect(stamp(diag, 'planned-end')).toBe(stamp(card, 'planned-end'))
      expect(stamp(diag, 'capture-end')).toBe(stamp(card, 'capture-end'))
      expect(diag.textContent).toContain('Saved media duration: 1m 11s')
      expect(diag.textContent).toContain(typed.errorMessage)
      expect(diag.textContent).toContain('Watch saved portion')
    } finally { unmount() }
  })

  it('shows native pending finish as unconfirmed and offers checked review without capture replay', async () => {
    isTauri.mockReturnValue(true)
    const pending:Recording={...recording,status:'failed',finishPending:true,durationSecs:0,errorMessage:'Finish pending'}
    const store=storeWith([pending])
    store.refreshDvrState.mockResolvedValue([pending])
    const {host,unmount}=mount(store)
    try {
      expect(host.textContent).toContain('Finish not confirmed')
      const check=()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(btn=>btn.textContent==='Check recording state')!
      const remove=host.querySelector<HTMLButtonElement>('[aria-label="Delete Fixture Programme"]')!
      expect(remove.disabled).toBe(true)
      expect(host.textContent).not.toContain('Watch saved portion')
      await act(async()=>check().click())
      expect(host.textContent).toContain('Recording finish is not yet saved')
      expect(remove.disabled).toBe(true)
      expect(store.changeRecordingCapture).not.toHaveBeenCalled()
      expect(store.reviewRecordingCapture).toHaveBeenCalledOnce()
    } finally {unmount()}
  })

  it('shows held Stop state and requires an exact successful current read before retrying a wrong-owner receipt', async () => {
    isTauri.mockReturnValue(true)
    const active: Recording = { ...recording, status: 'recording', scheduledCapture: true }
    const acknowledged: Recording = { ...active, status: 'completed', fileSizeBytes: 2000, filePath: '/fixture/playlist.m3u8', durationSecs: 15 }
    const action = deferred<{ acknowledged: Recording; readback: Recording[] }>()
    const store = storeWith([active])
    store.changeRecordingCapture.mockReturnValueOnce(action.promise).mockResolvedValueOnce({acknowledged,readback:[acknowledged]})
    store.refreshDvrState.mockResolvedValueOnce([{ ...active, createdAt: active.createdAt + 1 }]).mockResolvedValueOnce([active])
    const {host,unmount} = mount(store)
    const stop = () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(btn=>/^(Stop|Stopping…)$/.test(btn.textContent?.trim() ?? ''))!
    const check = () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(btn=>btn.textContent==='Check recording state')!
    try {
      await act(async()=>{stop().click();stop().click()})
      expect(stop().disabled).toBe(true);expect(stop().getAttribute('aria-busy')).toBe('true')
      expect(store.changeRecordingCapture).toHaveBeenCalledExactlyOnceWith(active,'stop')
      await act(async()=>action.resolve({acknowledged,readback:[{ ...acknowledged, createdAt: active.createdAt+1 }]}))
      expect(stop().disabled).toBe(true);expect(host.textContent).toContain('did not confirm this request')
      await act(async()=>check().click());expect(stop().disabled).toBe(true)
      await act(async()=>check().click());expect(stop().disabled).toBe(false)
      await act(async()=>stop().click());expect(toast).toHaveBeenLastCalledWith('Capture stopped.')
      expect(store.changeRecordingCapture).toHaveBeenCalledTimes(2)
    } finally {unmount()}
  })

  it('reports typed manual early stop as saved partial and requires exact protection acknowledgment', async () => {
    const active: Recording = { ...recording, status: 'recording', scheduledCapture: true }
    const stopped: Recording = {
      ...active, status: 'failed', partialReason: 'stopped_early', filePath: '/fixture/playlist.m3u8',
      durationSecs: 17, fileSizeBytes: 2048, errorMessage: 'Capture stopped early.',
    }
    isTauri.mockReturnValue(true)
    const stop = vi.fn().mockResolvedValue({ acknowledged: stopped, readback: [stopped] })
    const initial = mount({ ...storeWith([active]), changeRecordingCapture: stop })
    try {
      await act(async () => [...initial.host.querySelectorAll('button')].find(el => el.textContent?.trim() === 'Stop')!.click())
      expect(stop).toHaveBeenCalledExactlyOnceWith(active, 'stop')
      expect(toast).toHaveBeenCalledWith('Capture stopped early. Only the saved portion is available.')
      expect(toast).not.toHaveBeenCalledWith('Stopped recording "Fixture Programme"')
    } finally { initial.unmount() }

    const protect = vi.fn()
      .mockResolvedValueOnce({ ...stopped, id: 'wrong', isProtected: true })
      .mockResolvedValueOnce({ ...stopped, isProtected: false })
      .mockResolvedValueOnce({ ...stopped, isProtected: true })
    const partial = mount({ ...storeWith([stopped]), protectRecording: protect })
    try {
      const action = [...partial.host.querySelectorAll('button')].find(el => el.textContent?.trim() === 'Protect')!
      await act(async () => action.click())
      await act(async () => action.click())
      expect(toast.mock.calls.filter(args => args[0] === 'Could not confirm recording protection.')).toHaveLength(2)
      expect(toast).not.toHaveBeenCalledWith('"Fixture Programme" is now protected from auto-cleanup')
      await act(async () => action.click())
      expect(toast).toHaveBeenCalledWith('"Fixture Programme" is now protected from auto-cleanup')
    } finally { partial.unmount() }
  })

  it.each(['protect', 'unprotect', 'replacement', 'lost reply', 'switch owner'])(
    'tracks a private protection request through its actual readback: %s', async operation => {
      isTauri.mockReturnValue(true)
      const profileKey = 'kinora.profiles.v1', activeKey = 'kinora.active_profile.v1'
      const profiles = localStorage.getItem(profileKey), active = localStorage.getItem(activeKey)
      localStorage.setItem(profileKey, JSON.stringify([
        { id: 'default', name: 'Owner', avatarColor: '#234567', avatarIcon: 'user', isKids: false, createdAt: 1 },
        { id: 'qa_guest', name: 'Guest', avatarColor: '#345678', avatarIcon: 'user', isKids: false, createdAt: 2 },
      ]))
      localStorage.setItem(activeKey, 'default')
      const keys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
      const previous = new Set(keys())
      const receipts = () => keys().filter(key => key.startsWith('kinora.task_receipt.v1.') && !previous.has(key))
      const protect = operation !== 'unprotect'
      const completed: Recording = { ...recording, status: 'completed', filePath: '/fixture/private.m3u8', isProtected: !protect }
      const request = deferred<Recording>()
      const save = vi.fn(() => request.promise)
      const { host, unmount } = mount({ ...storeWith([completed]), protectRecording: save }, true)
      try {
        const action = [...host.querySelectorAll('button')].find(el => el.textContent?.trim() === (protect ? 'Protect' : 'Unprotect'))!
        await act(async () => { action.click(); action.click() })
        expect(save).toHaveBeenCalledExactlyOnceWith(completed.id, protect)
        expect(receipts()).toHaveLength(1)
        const key = receipts()[0]!
        const raw = localStorage.getItem(key)!
        expect(JSON.parse(raw)).toMatchObject({ profileId: 'default', status: 'running',
          kind: protect ? 'recording-protect' : 'recording-unprotect' })
        await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
        const panel = () => host.querySelector('.ds-task-list')
        expect(panel()?.textContent).toContain(protect ? 'Protect recording' : 'Remove recording protection')
        expect(panel()?.querySelector('[role="progressbar"]')?.hasAttribute('aria-valuenow')).toBe(false)
        if (operation === 'switch owner') await act(async () => host.querySelector<HTMLButtonElement>('#guest-rec-profile')!.click())
        await act(async () => {
          if (operation === 'lost reply') request.reject(new Error('private transport detail'))
          else request.resolve({ ...completed, createdAt: completed.createdAt + Number(operation === 'replacement'), isProtected: protect })
        })
        const receipt = localStorage.getItem(key)!
        expect(receipts()).toHaveLength(1)
        expect(raw + receipt + (panel()?.textContent ?? '')).not.toMatch(/Fixture Programme|rec-fixture|private/)
        if (operation === 'switch owner') {
          expect(toast).not.toHaveBeenCalled()
          expect(receipt).toBe(raw)
          expect(host.textContent).not.toContain('Protect recording')
        } else {
          const success = operation === 'protect' || operation === 'unprotect'
          expect(JSON.parse(receipt).status).toBe(success ? 'completed' : 'unconfirmed')
          expect(panel()?.textContent).toContain(success ? 'Done' : 'Not confirmed')
          expect(panel()?.querySelector('[role="progressbar"]')).toBeNull()
          if (!success) expect(toast).toHaveBeenCalledExactlyOnceWith('Could not confirm recording protection.')
        }
      } finally {
        unmount()
        for (const key of receipts()) localStorage.removeItem(key)
        if (profiles === null) localStorage.removeItem(profileKey)
        else localStorage.setItem(profileKey, profiles)
        if (active === null) localStorage.removeItem(activeKey)
        else localStorage.setItem(activeKey, active)
      }
    },
  )

  it('reports a lost protection reply without claiming success', async () => {
    const completed: Recording = { ...recording, status: 'completed', filePath: '/fixture/playlist.m3u8', durationSecs: 71 }
    const protect = vi.fn().mockRejectedValue(new Error('Authored lost reply'))
    const view = mount({ ...storeWith([completed]), dvrAvailability: 'available', protectRecording: protect })
    try {
      const button = [...view.host.querySelectorAll('button')].find(el => el.textContent?.trim() === 'Protect')!
      await act(async () => button.click())
      expect(protect).toHaveBeenCalledExactlyOnceWith(completed.id, true)
      expect(toast).toHaveBeenCalledWith('Could not confirm recording protection.')
      expect(toast).not.toHaveBeenCalledWith('"' + completed.title + '" is now protected from auto-cleanup')
    } finally { view.unmount() }
  })

  it('disables protection until the native receipt is readable and serializes duplicate clicks', async () => {
    isTauri.mockReturnValue(true)
    const partial: Recording = { ...recording, status: 'failed', scheduledCapture: true,
      partialReason: 'source_ended_early', fileSizeBytes: 200, durationSecs: 17, filePath: '/fixture/playlist.m3u8' }
    const held = deferred<Recording | null>()
    const protect = vi.fn().mockReturnValue(held.promise)
    for (const [availability, pending] of [['checking', false], ['unavailable', false], ['available', true]] as const) {
      const view = mount({ ...storeWith([partial]), dvrAvailability: availability,
        recordingScheduleChangeIds: new Set(pending ? [partial.id] : []), protectRecording: protect })
      try {
        const button = [...view.host.querySelectorAll('button')].find(el => el.textContent?.trim() === 'Protect')!
        expect(button.disabled).toBe(true)
        await act(async () => button.click())
        expect(protect).not.toHaveBeenCalled()
      } finally { view.unmount() }
    }
    const view = mount({ ...storeWith([partial]), dvrAvailability: 'available', protectRecording: protect })
    try {
      const button = [...view.host.querySelectorAll('button')].find(el => el.textContent?.trim() === 'Protect')!
      await act(async () => { button.click(); button.click() })
      expect(protect).toHaveBeenCalledExactlyOnceWith(partial.id, true)
      await act(async () => held.resolve(null))
      expect(toast).toHaveBeenCalledWith('Could not confirm recording protection.')
      expect(toast).not.toHaveBeenCalledWith('"' + partial.title + '" is now protected from auto-cleanup')
      expect(button.textContent?.trim()).toBe('Protect')
    } finally { view.unmount() }
  })

  it('does not offer playback for invalid media or a conflicting owner ID', () => {
    const valid: Recording = { ...recording, status: 'completed', durationSecs: 71, filePath: '/fixture/playlist.m3u8' }
    const { host, unmount } = mount(storeWith([
      { ...valid, id: 'bad-duration', durationSecs: 1.5 },
      { ...valid, id: 'blank-path', filePath: '  ' },
      { ...valid, id: 'duplicate' },
      { ...valid, id: 'duplicate', title: 'Conflicting row' },
    ]))
    try {
      expect([...host.querySelectorAll('button')].some(button => button.textContent?.trim().startsWith('Watch'))).toBe(false)
      for (const card of host.querySelectorAll('[data-testid="recording-card-duplicate"]')) {
        expect(card.textContent).toContain('Recording identity unconfirmed')
        expect(card.querySelector<HTMLButtonElement>('button[aria-label^="Delete"]')?.disabled).toBe(true)
      }
    } finally { unmount() }
  })

  it('labels a reached recording quota separately from low free disk space', () => {
    const store = storeWith([{ ...recording, status: 'completed', fileSizeBytes: 1024 }])
    Object.assign(store, {
      dvrStorageInfo: {
        storagePath: '/fixture', totalDiskBytes: 10_000, availableDiskBytes: 5_000,
        usedByRecordingsBytes: 1024, recordingCount: 1, isLowDisk: true,
      },
      dvrConfig: {
        storagePath: '/fixture', maxStorageBytes: 1024, minFreeDiskSpaceBytes: 512,
        defaultPaddingStartMins: 0, defaultPaddingEndMins: 0, retentionDays: 30,
        autoDeleteUnprotected: true, timeshiftBufferMins: 10,
      },
    })
    const { host, unmount } = mount(store)
    const note = host.querySelector('.recordings-low-disk-note')
    expect(note?.textContent).toContain('DVR storage quota reached.')
    expect(note?.textContent).not.toContain('Low disk space detected.')
    unmount()
  })

  it('retires a private cancellation after A-B-A and accepts only a fresh same-owner acknowledgment', async () => {
    isTauri.mockReturnValue(true)
    const action = deferred<{acknowledged: Recording; readback: Recording[]}>()
    const unrelated = { ...recording, id: 'rec-other', status: 'cancelled' as const }
    const store = storeWith([recording])
    const cancelled = { ...recording, status: 'cancelled' as const }
    store.changeRecordingCapture.mockReturnValueOnce(action.promise)
      .mockResolvedValueOnce({ acknowledged: unrelated, readback: [unrelated] })
      .mockResolvedValueOnce({ acknowledged: cancelled, readback: [cancelled] })
    store.refreshDvrState.mockResolvedValue([recording])
    const profileKey = 'kinora.profiles.v1'
    const activeKey = 'kinora.active_profile.v1'
    const profiles = localStorage.getItem(profileKey)
    const active = localStorage.getItem(activeKey)
    const previouslyStored = new Set(Array.from({length: localStorage.length}, (_, i) => localStorage.key(i)!))
    localStorage.setItem(profileKey, JSON.stringify([
      { id: 'default', name: 'Owned recorder', avatarColor: '#234567', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'qa_guest', name: 'Guest recorder', avatarColor: '#345678', avatarIcon: 'user', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem(activeKey, 'default')
    const { host, unmount } = mount(store, true)
    const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
    const row = () => host.querySelector('.ds-task-item')
    const cancel = '[data-testid="recording-card-rec-fixture"] .recording-actions button'
    try {
      await click(cancel)
      await click('.ds-task-btn')
      expect(row()?.textContent).toContain('Active')
      expect(row()?.querySelector('[role="progressbar"]')?.hasAttribute('aria-valuenow')).toBe(false)
      expect(row()?.textContent).not.toContain(recording.title)
      await click('#guest-rec-profile')
      expect(localStorage.getItem(activeKey)).toBe('qa_guest')
      expect(host.querySelector('.ds-task-btn')).toBeNull()
      await act(async () => action.resolve({ acknowledged: cancelled, readback: [cancelled] }))
      expect(host.querySelector('.ds-task-btn')).toBeNull()
      expect(toast).not.toHaveBeenCalled()
      await click('#owner-rec-profile')
      const taskTrigger = host.querySelector('.ds-task-btn')!
      if (taskTrigger.getAttribute('aria-expanded') !== 'true') await click('.ds-task-btn')
      expect(row()?.textContent).toContain('Not confirmed')
      expect(row()?.textContent).not.toContain('Scheduled recording cancelled.')
      expect(row()?.textContent).toContain('receipt is kept')
      const receipts = () => Array.from({length: localStorage.length}, (_, i) => localStorage.key(i)!)
        .filter(key => key.startsWith('kinora.task_receipt.v1.') && !previouslyStored.has(key))
        .map(key => JSON.parse(localStorage.getItem(key)!))
      expect(receipts().map(value => value.status)).toEqual(['running'])
      await click(cancel)
      expect(row()?.textContent).toContain('Not confirmed')
      expect(row()?.textContent).not.toContain('Scheduled recording cancelled.')
      expect(receipts().map(value => value.status).sort()).toEqual(['running','unconfirmed'])
      // The older request was unconfirmed, so only an explicit current read
      // may admit a new same-owner action.
      expect(host.querySelector<HTMLButtonElement>(cancel)?.disabled).toBe(true)
      const check = [...host.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent === 'Check recording state')!
      await act(async () => check.click())
      expect(host.querySelector<HTMLButtonElement>(cancel)?.disabled).toBe(false)
      await click(cancel)
      expect(row()?.textContent).toContain('Scheduled recording cancelled.')
      expect(receipts().map(value => value.status).sort()).toEqual(['completed','running','unconfirmed'])
    } finally {
      unmount()
      for (const key of Array.from({length: localStorage.length}, (_, i) => localStorage.key(i)!)) {
        if (key.startsWith('kinora.task_receipt.v1.') && !previouslyStored.has(key)) localStorage.removeItem(key)
      }
      if (profiles === null) localStorage.removeItem(profileKey)
      else localStorage.setItem(profileKey, profiles)
      if (active === null) localStorage.removeItem(activeKey)
      else localStorage.setItem(activeKey, active)
    }
  })

  it('prevents duplicate cancellation while the backend is pending and restores the action after failure', async () => {
    const action = deferred<Recording>()
    const store = storeWith([recording])
    isTauri.mockReturnValue(true)
    store.changeRecordingCapture.mockReturnValue(action.promise)
    store.refreshDvrState.mockResolvedValue([recording])
    const { host, unmount } = mount(store)
    const cancel = host.querySelector<HTMLButtonElement>('[data-testid="recording-card-rec-fixture"] .recording-actions button')!

    await act(async () => { cancel.click() })
    expect(cancel.disabled).toBe(true)
    expect(cancel.textContent).toContain('Cancelling…')
    await act(async () => { cancel.click() })
    expect(store.changeRecordingCapture).toHaveBeenCalledTimes(1)

    await act(async () => { action.reject(new Error('fixture cancellation failure')); await action.promise.catch(() => undefined) })
    expect(cancel.disabled).toBe(true)
    expect(cancel.textContent?.trim()).toBe('Cancel')
    expect(toast).toHaveBeenCalledWith('Could not cancel the recording.')
    const check = [...host.querySelectorAll<HTMLButtonElement>('button')].find(btn=>btn.textContent==='Check recording state')!
    await act(async()=>check.click())
    expect(cancel.disabled).toBe(false)
    unmount()
  })

  it('refetches the same recording after a rejected delete and requires fresh confirmation for retry', async () => {
    const action = deferred<void>()
    const active: Recording = { ...recording, status: 'recording', filePath: '/fixture/playlist.m3u8', durationSecs: 17, fileSizeBytes: 17 }
    const decoy: Recording = { ...recording, id: 'rec-decoy', title: 'Untouched recording' }
    const store = storeWith([active, decoy])
    store.deleteRecording.mockReturnValueOnce(action.promise).mockImplementationOnce(async () => {
      store.recordings = [decoy]
      return [decoy]
    })
    store.refreshDvrState.mockImplementation(async () => {
      store.recordings = [{ ...active, status: 'failed', errorMessage: 'Fixture capture stopped while deleting' }, decoy]
      return store.recordings
    })
    const { host, unmount } = mount(store)
    const deleteButton = () => host.querySelector<HTMLButtonElement>('[aria-label="Delete Fixture Programme"]')!
    const dialog = () => host.querySelector('[aria-label="Confirm Delete Recording"]')
    const dialogButton = (text: string) => [...(dialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
      .find(button => button.textContent?.trim() === text)!
    const exactCard = () => host.querySelector('[data-testid="recording-card-rec-fixture"]')
    const exactControls = () => [...(exactCard()?.querySelectorAll('button') ?? [])].map(button => button.textContent?.trim())

    deleteButton().focus()
    await act(async () => deleteButton().click())
    expect(document.activeElement).toBe(dialogButton('Cancel'))
    expect(dialog()?.textContent).toContain('stop the capture')
    await act(async () => dialogButton('Cancel').click())
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(deleteButton())
    expect(store.deleteRecording).not.toHaveBeenCalled()

    await act(async () => deleteButton().click())
    const confirm = dialogButton('Delete Permanently')
    await act(async () => confirm.click())
    expect(confirm.disabled).toBe(true)
    expect(confirm.textContent).toContain('Deleting...')
    await act(async () => confirm.click())
    expect(store.deleteRecording).toHaveBeenCalledExactlyOnceWith(recording.id, true)

    await act(async () => { action.reject(new Error('fixture delete failure')); await action.promise.catch(() => undefined) })
    expect(dialog()).toBeNull()
    expect(store.refreshDvrState).toHaveBeenCalledOnce()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not delete “Fixture Programme”.')
    expect(exactControls()).toContain('Watch saved portion')
    expect(exactControls()).not.toContain('Stop')
    expect(exactCard()?.textContent).toContain('Fixture capture stopped while deleting')
    expect(toast).not.toHaveBeenCalledWith('Deleted "Fixture Programme"')
    expect(store.deleteRecording).toHaveBeenCalledTimes(1)

    await act(async () => deleteButton().click())
    expect(store.deleteRecording).toHaveBeenCalledTimes(1)
    await act(async () => dialogButton('Delete Permanently').click())
    expect(store.deleteRecording).toHaveBeenCalledTimes(2)
    expect(store.deleteRecording).toHaveBeenLastCalledWith(recording.id, true)
    expect(toast).toHaveBeenCalledWith('Deleted "Fixture Programme"')
    expect(exactCard()).toBeNull()
    expect(host.textContent).toContain('Untouched recording')
    unmount()
  })

  it('withholds definitive failure and retry while readback is pending, and reports removed when readback shows recording gone', async () => {
    const deleteAction = deferred<Recording[] | undefined>()
    const readbackAction = deferred<Recording[] | undefined>()
    const decoy: Recording = { ...recording, id: 'rec-decoy', title: 'Untouched recording' }
    const store = storeWith([recording, decoy])
    store.deleteRecording.mockReturnValueOnce(deleteAction.promise)
    store.refreshDvrState.mockReturnValueOnce(readbackAction.promise)
    const { host, unmount } = mount(store, true)
    const oldReceipts = new Set(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!))
    try {
      await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Delete Fixture Programme"]')!.click())
      const confirm = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Confirm Delete Recording"] button')]
        .find(b => b.textContent?.trim() === 'Delete Permanently')!
      await act(async () => confirm.click())

      await act(async () => {
        deleteAction.reject(new Error('IPC timeout after delete'))
        await deleteAction.promise.catch(() => undefined)
      })

      expect(host.querySelector('[aria-label="Confirm Delete Recording"]')).toBeNull()
      expect(host.querySelector('[role="alert"]')).toBeNull()
      expect(host.querySelector('[aria-label="Recording deletion"]')?.textContent).toContain('Checking “Fixture Programme”…')
      expect(host.querySelector<HTMLButtonElement>('[aria-label="Delete Fixture Programme"]')?.disabled).toBe(true)
      expect(host.querySelector('[data-testid="recording-card-rec-fixture"]')?.textContent).toContain('Status unconfirmed')

      await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
      const taskItem = () => host.querySelector('.ds-task-item')!
      expect(taskItem().textContent).toContain('Active')
      expect(taskItem().textContent).not.toContain('Failed')

      store.recordings = [decoy]
      await act(async () => readbackAction.resolve([decoy]))

      expect(host.querySelector('[role="alert"]')).toBeNull()
      expect(host.querySelector('[aria-label="Recording deletion"]')?.textContent).toContain('“Fixture Programme” is no longer in Recordings.')
      expect(host.querySelector('[data-testid="recording-card-rec-fixture"]')).toBeNull()
      expect(taskItem().textContent).toContain('Not confirmed')
      expect(taskItem().textContent).not.toContain('Failed')
      expect(store.deleteRecording).toHaveBeenCalledTimes(1)
    } finally {
      unmount()
      for (const key of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)) {
        if (key.startsWith('kinora.task_receipt.v1.') && !oldReceipts.has(key)) localStorage.removeItem(key)
      }
    }
  })

  it('keeps retry blocked during unknown delete readback and unlocks only after fresh readback confirms the same recording', async () => {
    const deleteAction = deferred<Recording[] | undefined>()
    const saved: Recording = { ...recording, status: 'completed', filePath: '/fixture/saved.mp4', durationSecs: 45, fileSizeBytes: 4096 }
    const store = storeWith([saved])
    store.deleteRecording.mockReturnValueOnce(deleteAction.promise).mockImplementationOnce(async () => {
      store.recordings = []
      return []
    })
    store.refreshDvrState
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce([saved])
    const { host, unmount } = mount(store, true)
    const oldReceipts = new Set(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!))
    try {
      const deleteBtn = () => host.querySelector<HTMLButtonElement>('[aria-label="Delete Fixture Programme"]')!
      await act(async () => deleteBtn().click())
      const confirmBtn = () => [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Confirm Delete Recording"] button')]
        .find(b => b.textContent?.trim() === 'Delete Permanently')!
      await act(async () => confirmBtn().click())

      await act(async () => {
        deleteAction.reject(new Error('transport failed'))
        await deleteAction.promise.catch(() => undefined)
      })

      expect(host.querySelector('[role="alert"]')).toBeNull()
      const notice = () => host.querySelector('[aria-label="Recording deletion"]')!
      expect(notice().textContent).toContain('Deletion of “Fixture Programme” could not be confirmed.')
      expect(deleteBtn().disabled).toBe(true)
      expect(host.querySelector('[data-testid="recording-card-rec-fixture"]')?.textContent).toContain('Status unconfirmed')
      expect([...host.querySelectorAll('button')].some(b => b.textContent?.trim() === 'Watch')).toBe(false)

      await act(async () => deleteBtn().click())
      expect(host.querySelector('[aria-label="Confirm Delete Recording"]')).toBeNull()
      expect(store.deleteRecording).toHaveBeenCalledTimes(1)

      await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
      expect(host.querySelector('.ds-task-item')?.textContent).toContain('Not confirmed')
      expect(host.querySelector('.ds-task-item')?.textContent).not.toContain('Failed')

      const refreshBtn = [...notice().querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === 'Refresh DVR status')!
      await act(async () => refreshBtn.click())

      expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not delete “Fixture Programme”.')
      expect(deleteBtn().disabled).toBe(false)

      await act(async () => deleteBtn().click())
      await act(async () => confirmBtn().click())
      expect(store.deleteRecording).toHaveBeenCalledTimes(2)
      expect(toast).toHaveBeenCalledWith('Deleted "Fixture Programme"')
    } finally {
      unmount()
      for (const key of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)) {
        if (key.startsWith('kinora.task_receipt.v1.') && !oldReceipts.has(key)) localStorage.removeItem(key)
      }
    }
  })

  it('reports changed owner truthfully without reporting definitive failure or retrying the old delete', async () => {
    const deleteAction = deferred<Recording[] | undefined>()
    const replacement: Recording = {
      ...recording,
      createdAt: recording.createdAt + 500,
      title: 'Replacement Programme',
      filePath: '/fixture/replacement.mp4',
    }
    const store = storeWith([recording])
    store.deleteRecording.mockReturnValueOnce(deleteAction.promise)
    store.refreshDvrState.mockImplementationOnce(async () => {
      store.recordings = [replacement]
      return [replacement]
    })
    const { host, unmount } = mount(store, true)
    const oldReceipts = new Set(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!))
    try {
      await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Delete Fixture Programme"]')!.click())
      const confirm = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Confirm Delete Recording"] button')]
        .find(b => b.textContent?.trim() === 'Delete Permanently')!
      await act(async () => confirm.click())

      await act(async () => {
        deleteAction.reject(new Error('delete interrupted'))
        await deleteAction.promise.catch(() => undefined)
      })

      expect(host.querySelector('[role="alert"]')).toBeNull()
      const notice = host.querySelector('[aria-label="Recording deletion"]')!
      expect(notice.textContent).toContain('“Fixture Programme” changed before deletion was confirmed.')
      expect(notice.textContent).not.toContain('Could not delete')
      expect(host.textContent).toContain('Replacement Programme')

      await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
      const taskText = host.querySelector('.ds-task-item')?.textContent ?? ''
      expect(taskText).toContain('Not confirmed')
      expect(taskText).not.toContain('Failed')
    } finally {
      unmount()
      for (const key of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)) {
        if (key.startsWith('kinora.task_receipt.v1.') && !oldReceipts.has(key)) localStorage.removeItem(key)
      }
    }
  })

  it('retires a rejected delete cleanly on stale owner (profile switch and view unmount)', async () => {
    const profileKey = 'kinora.profiles.v1'
    const activeKey = 'kinora.active_profile.v1'
    const profiles = localStorage.getItem(profileKey)
    const active = localStorage.getItem(activeKey)
    const previouslyStored = new Set(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!))
    localStorage.setItem(profileKey, JSON.stringify([
      { id: 'default', name: 'Owned recorder', avatarColor: '#234567', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'qa_guest', name: 'Guest recorder', avatarColor: '#345678', avatarIcon: 'user', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem(activeKey, 'default')

    const deleteAction = deferred<Recording[] | undefined>()
    const store = storeWith([recording])
    store.deleteRecording.mockReturnValueOnce(deleteAction.promise)
    const { host, unmount } = mount(store, true)
    try {
      await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Delete Fixture Programme"]')!.click())
      const confirm = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Confirm Delete Recording"] button')]
        .find(b => b.textContent?.trim() === 'Delete Permanently')!
      await act(async () => confirm.click())

      await act(async () => host.querySelector<HTMLButtonElement>('#guest-rec-profile')!.click())
      expect(host.querySelector('.ds-task-btn')).toBeNull()

      await act(async () => {
        deleteAction.reject(new Error('late delete failure'))
        await deleteAction.promise.catch(() => undefined)
      })

      expect(store.refreshDvrState).not.toHaveBeenCalled()
      expect(toast).not.toHaveBeenCalled()
      expect(host.querySelector('.ds-task-btn')).toBeNull()

      await act(async () => host.querySelector<HTMLButtonElement>('#owner-rec-profile')!.click())
      await act(async () => host.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
      const taskText = host.querySelector('.ds-task-item')?.textContent ?? ''
      expect(taskText).toContain('Not confirmed')
      expect(taskText).not.toContain('Failed')
      expect(host.querySelector('[aria-label="Recording deletion"]')).toBeNull()
    } finally {
      unmount()
      for (const key of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)) {
        if (key.startsWith('kinora.task_receipt.v1.') && !previouslyStored.has(key)) localStorage.removeItem(key)
      }
      if (profiles === null) localStorage.removeItem(profileKey)
      else localStorage.setItem(profileKey, profiles)
      if (active === null) localStorage.removeItem(activeKey)
      else localStorage.setItem(activeKey, active)
    }

    // Same-profile route unmount while post-reject readback is in flight must also settle as Not confirmed.
    const secondDelete = deferred<Recording[] | undefined>()
    const secondReadback = deferred<Recording[] | undefined>()
    const secondStore = storeWith([recording])
    secondStore.deleteRecording.mockReturnValueOnce(secondDelete.promise)
    secondStore.refreshDvrState.mockReturnValueOnce(secondReadback.promise)
    const host2 = document.createElement('div')
    document.body.appendChild(host2)
    const root2 = createRoot(host2)
    let showRecordings = true
    function Harness() {
      return (
        <ProfileProvider>
          <BackgroundTaskProvider>
            <BackgroundTaskTrigger />
            {showRecordings && (
              <MemoryRouter initialEntries={['/recordings']}>
                <StoreContext.Provider value={secondStore as never}>
                  <Routes><Route path="/recordings" element={<Recordings />} /></Routes>
                </StoreContext.Provider>
              </MemoryRouter>
            )}
          </BackgroundTaskProvider>
        </ProfileProvider>
      )
    }
    try {
      await act(async () => root2.render(<Harness />))
      await act(async () => host2.querySelector<HTMLButtonElement>('[aria-label="Delete Fixture Programme"]')!.click())
      const confirm = [...host2.querySelectorAll<HTMLButtonElement>('[aria-label="Confirm Delete Recording"] button')]
        .find(b => b.textContent?.trim() === 'Delete Permanently')!
      await act(async () => confirm.click())
      await act(async () => {
        secondDelete.reject(new Error('rejected before unmount'))
        await secondDelete.promise.catch(() => undefined)
      })
      showRecordings = false
      await act(async () => root2.render(<Harness />))
      await act(async () => secondReadback.resolve([recording]))
      await act(async () => host2.querySelector<HTMLButtonElement>('.ds-task-btn')!.click())
      const text = host2.querySelector('.ds-task-item')?.textContent ?? ''
      expect(text).toContain('Not confirmed')
      expect(text).not.toContain('Failed')
      expect(toast).not.toHaveBeenCalled()
    } finally {
      await act(async () => root2.unmount())
      host2.remove()
    }
  })
})
