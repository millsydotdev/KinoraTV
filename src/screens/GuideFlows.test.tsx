// @vitest-environment happy-dom
// XMLTV guides end to end through the real screens, with the native commands mocked as if inside the
// desktop app: Live TV listings, the player, startup with a slow or unreachable guide, Add Source,
// matching by hand, removal and saving. Times are relative to now; the zone is fixed so the
// clock-change test is deterministic (this file runs in its own process).
process.env.TZ = 'Europe/London'

import { act, useLayoutEffect, type ComponentType, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { ToastProvider } from '../components/Toast'
import { NotificationProvider, useNotifications } from '../components/Notifications'
import { PageHeader } from '../components/PageHeader'
import { BackgroundTaskProvider, useBackgroundTasks } from '../components/BackgroundTaskCenter'
import {
  GuideFileAdmissionRetired, IngestError, parseGuideAnswers, type GuideAnswer, type GuideProgramme, type GuideQuery, type GuideSummary, type PlaylistChannel, type PlaylistReport, type Recording, type SeriesRule, type SavedGuide,
  type SavedMapping, type SavedSource, type SavedState,
} from '../lib/native'
import * as preferenceAuthority from '../state/profilePreferenceAuthority'
import { useUniversalPlayback } from '../state/playbackContext'
import { addMirror } from '../lib/xtreamFallback'
import { StoreProvider, useStore } from '../state/store'
import { ProfileProvider, useProfiles, type ProfileRestoreLease } from '../state/profiles'
import { executeInputAction } from '../lib/remoteNav'
import { resetInputModality } from '../lib/inputManager'
import { installContextMenuLayoutFixture } from '../lib/testFixtures/contextMenuLayout'
import { setFeatureFlag } from '../lib/featureFlags'
import * as guideMatching from '../state/guides'
import { runGuideBatches } from '../state/guideReadQueue'
import { Home } from './Home'
import { LiveTV } from './LiveTV'
import { WhatsOn } from './WhatsOn'
import { Search } from './Search'
import { Player } from './Player'
import { Settings } from './Settings'
import { AddSource, Sources } from './Sources'
import { Recordings } from './Recordings'

const native = vi.hoisted(() => ({
  isXtreamConnected: vi.fn(), loadXtreamCatalogue: vi.fn(), refreshXtream: vi.fn(),
  isTauri: vi.fn(() => false), inNativeShell: vi.fn(() => true), loadSources: vi.fn(), saveSources: vi.fn(), fetchPlaylist: vi.fn(), readPlaylistFile: vi.fn(),
  openStream: vi.fn(), closeStream: vi.fn(),
  loadGuide: vi.fn(), fetchGuide: vi.fn(), readGuideFile: vi.fn(), guideProgrammes: vi.fn(), guideChannels: vi.fn(), removeGuide: vi.fn(), removeSavedGuide: vi.fn(),
  dvrSaveRule: vi.fn(), dvrDeleteRule: vi.fn(),
  beginSeriesEvaluation: vi.fn(), retireSeriesEvaluation: vi.fn(), dvrGetRecordings: vi.fn(), dvrEvaluateSeriesRules: vi.fn(), dvrGetRules: vi.fn(), dvrGetConfig: vi.fn(), dvrGetStorageInfo: vi.fn(), dvrScheduleRecording: vi.fn(), dvrStartRecording: vi.fn(), dvrCancelRecording: vi.fn(), dvrStopRecording: vi.fn(), dvrProtectRecording: vi.fn(),
}))
vi.mock('../lib/native', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/native')>()), ...native }))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ isFullscreen: async () => false, onResized: async () => () => {} }),
}))
vi.mock('hls.js', () => ({
  default: class FakeGuideHls { static isSupported = () => true; static Events = {}; static ErrorTypes = {}; static sequence=0; on() {} attachMedia(video: HTMLVideoElement) { video.src='blob:https://fixture.invalid/guide-'+(++FakeGuideHls.sequence) } loadSource() {} destroy() {} },
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const MIN = 60_000
const GUIDE_URL = 'https://guides.example/epg.xml.gz?token=GUIDETOKEN'
const STREAM = 'https://cdn.example/live/1.m3u8?token=STREAMTOKEN'
const SECRETS = ['GUIDETOKEN', 'STREAMTOKEN', 'cdn.example', 'epg.xml.gz']
const DVR_CONFIG = {
  storagePath: '/fixture/recordings', maxStorageBytes: 10_000_000, minFreeDiskSpaceBytes: 1000,
  defaultPaddingStartMins: 2, defaultPaddingEndMins: 5, retentionDays: 30, autoDeleteUnprotected: true, timeshiftBufferMins: 60,
}

const playlist: SavedSource = {
  id: 'pl-url1', name: 'Web lineup', origin: 'url', url: 'https://playlists.example/list.m3u', label: 'https://playlists.example/…', addedAt: 1000, lastSuccess: 2000,
  skipped: 0, duplicates: 0, channels: [
    { key: 'tvg:one', tvgId: 'One.uk', name: 'Channel One', group: 'News', chno: 1 },
    { key: 'tvg:gone', tvgId: 'gone.uk', name: 'Gone Channel', group: 'News', chno: 2 },
    { key: 'name:abc#1', tvgId: null, name: 'No Id Channel', group: 'News', chno: 3 },
  ],
}
const savedGuide: SavedGuide = {
  id: 'gd-g1', name: 'UK guide', origin: 'url', url: GUIDE_URL, label: 'https://guides.example/…', addedAt: 1000, lastSuccess: 2000, playlists: ['pl-url1'],
}
const channelId = (key: string) => `pl-url1~${key.replace(':', '_3a_').replace('#', '_23_')}`
const entry = (key: string, tvgId: string | null, name: string): PlaylistChannel => ({
  key, tvgId, name, group: 'News', logo: null, language: null, country: null, chno: null, streamUrl: STREAM, streamDisplay: 'https://cdn.example/…',
})
const fresh: PlaylistReport = {
  channels: [entry('tvg:one', 'One.uk', 'Channel One'), entry('tvg:gone', 'gone.uk', 'Gone Channel'), entry('name:abc#1', null, 'No Id Channel')],
  skipped: 0, duplicates: 0, warnings: [], host: 'playlists.example',
}

let now = Date.now()
const show = (title: string, from: number, to: number, extra: Partial<GuideProgramme> = {}): GuideProgramme =>
  ({ channel: '', start: now + from * MIN, stop: now + to * MIN, stopEstimated: false, title, subtitle: null, desc: null, category: null, episode: null, ...extra })
/** The guide's channels by normalised id, as Rust would match them. */
let listings: Record<string, { id: string; programmes: GuideProgramme[] }> = {}
const summary = (over: Partial<GuideSummary> = {}): GuideSummary =>
  ({ publication:'a'.repeat(32), channels: 2, programmes: 3, first: now - 90 * MIN, last: now + 90 * MIN, fetchedAt: 5000, skipped: 0, duplicates: 0, warnings: [], ...over })
const answerWith = (titleOf: (p: GuideProgramme) => string) => async (queries: GuideQuery[], from: number, to: number): Promise<GuideAnswer[]> => queries.map((q) => ({
  guide: q.guide,
  loaded: true,
  matches: q.ids.map((id) => ({ id, channel: listings[id.trim().toLowerCase()]?.id ?? null })),
  programmes: q.ids.flatMap((id) => {
    const ch = listings[id.trim().toLowerCase()]
    return ch ? ch.programmes.filter((p) => p.stop > from && p.start < to).map((p) => ({ ...p, channel: ch.id, title: titleOf(p) })) : []
  }),
}))

function deferred<T>() {
  let settle!: { resolve: (v: T) => void; reject: (e: unknown) => void }
  const promise = new Promise<T>((resolve, reject) => { settle = { resolve, reject } })
  return { promise, ...settle }
}

let root: Root | null = null
let host: HTMLDivElement
let go: NavigateFunction
let locationKey = ''
let activeStore: ReturnType<typeof useStore>
function Navigator() {
  go = useNavigate()
  const location = useLocation()
  locationKey = `${location.pathname}${location.search}`
  activeStore = useStore()
  return null
}
let acquireRecordingRestore: (() => ProfileRestoreLease | null) | null = null
function RecordingProfileProbe() {
  const profiles = useProfiles()
  acquireRecordingRestore = () => profiles.acquireProfileRestoreLease(profiles.getProfileOwnershipSnapshot())
  return <button data-recording-owner-cycle onClick={() => { profiles.switchProfile('guest'); profiles.switchProfile('default') }}>Cycle recording owner</button>
}
function ReminderProbe() {
  const { notifications } = useNotifications()
  return <>
    <PageHeader title="Fixture" search={false} />
    {notifications.map(n => n.action?.label === 'Tune In' &&
      <button key={n.id} data-reminder-action onClick={n.action.run}>Use saved reminder</button>)}
    <output data-reminder-alerts>{notifications.filter(n => n.title.startsWith('Upcoming:')).map(n => n.title).join('|')}</output>
  </>
}
function TaskProbe() {
  const { tasks } = useBackgroundTasks()
  return <output data-recording-tasks hidden>{JSON.stringify(tasks)}</output>
}
type GuideFixture = {root: Root; host: HTMLDivElement}
async function mount(path: string, withProfile = false, withTasks = false, initialGuides: guideMatching.GuideSource[] = [],
  afterCommit: (fixture: GuideFixture) => Promise<void> = settle, CommittedProbe?: ComponentType<{fixture: GuideFixture}>) {
  host = document.createElement('div')
  document.body.append(host)
  const fixture = { root: createRoot(host), host }
  root = fixture.root
  const Wrapper = withProfile ? ProfileProvider : ({ children }: { children: ReactNode }) => children
  const Tasks = withTasks ? BackgroundTaskProvider : ({ children }: { children: ReactNode }) => children
  await act(async () => {
    fixture.root.render(
      <MemoryRouter initialEntries={[path]}><Wrapper>
        <StoreProvider initialGuides={initialGuides}>
          <Tasks><ToastProvider>
            {withTasks && <TaskProbe />}
            {withProfile && <RecordingProfileProbe />}
            <Navigator />
            {CommittedProbe && <CommittedProbe fixture={fixture} />}
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/recordings" element={<Recordings />} />
              <Route path="/sources" element={<Sources />} />
              <Route path="/sources/add" element={<AddSource />} />
              <Route path="/live" element={<LiveTV />} />
              <Route path="/reminder-fixture" element={<NotificationProvider><ReminderProbe /></NotificationProvider>} />
              <Route path="/live/whats-on" element={<WhatsOn />} />
              <Route path="/live/now-next" element={<WhatsOn nowNext />} />
              <Route path="/search" element={<Search />} />
              <Route path="/watch/:ref" element={<Player />} />
              <Route path="/settings/:section" element={<Settings />} />
            </Routes>
          </ToastProvider></Tasks>
        </StoreProvider>
      </Wrapper></MemoryRouter>,
    )
  })
  await afterCommit(fixture)
  return fixture
}
async function unmount() {
  if (!root) return
  await act(async () => root!.unmount())
  root = null
  host.remove()
}
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve() }) }
const text = () => document.body.textContent ?? ''
const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click() }); await settle() }
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim().includes(label))!
const navigate = async (to: string) => { await act(async () => { go(to) }); await settle() }
const typeInto = async (el: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const row = (name: string) => [...document.querySelectorAll('.guide-row')].find((r) => r.textContent?.includes(name))!
const lastState = (): SavedState => native.saveSources.mock.calls.at(-1)?.[0]
const loaded = (guides: SavedGuide[] = [savedGuide], mappings: SavedMapping[] = []) => ({ sources: [playlist], guides, mappings, notice: null })
const openSource = (name: string) => click([...document.querySelectorAll('.source-main')].find((b) => b.textContent?.includes(name))!)

beforeEach(() => {
  native.isTauri.mockReturnValue(false)
  // Fixed midday: the listings below span three hours around now and must not cross a local midnight.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 9, 20, 11) })
  now = Date.now()
  listings = {
    'one.uk': { id: 'One.uk', programmes: [
      show('Earlier Show', -90, -30),
      show('Current Show', -30, 30, { subtitle: 'Midday edition', desc: 'The headlines, then the weather.', category: 'News', episode: 'S2 E5' }),
      show('Next Show', 30, 90, { stopEstimated: true }),
    ] },
  }
  localStorage.clear()
  for (const fn of Object.values(native)) fn.mockReset()
  native.inNativeShell.mockReturnValue(true)
  native.saveSources.mockResolvedValue(undefined)
  native.loadSources.mockResolvedValue(loaded())
  native.fetchPlaylist.mockResolvedValue(fresh)
  native.loadGuide.mockResolvedValue(summary())
  native.fetchGuide.mockResolvedValue(summary({ fetchedAt: 6000 }))
  native.guideProgrammes.mockImplementation(answerWith((p) => p.title))
  native.guideChannels.mockResolvedValue([{ id: 'One.uk', name: 'One' }, { id: 'Gone.Real', name: 'Gone (real id)' }])
  native.removeGuide.mockResolvedValue(undefined)
  native.removeSavedGuide.mockResolvedValue('removed')
  native.dvrGetRecordings.mockResolvedValue([])
  native.dvrGetRules.mockResolvedValue([])
  native.beginSeriesEvaluation.mockResolvedValue(1)
  native.retireSeriesEvaluation.mockResolvedValue(true)
  native.dvrEvaluateSeriesRules.mockImplementation(async rows => ({
    recordings: [], noMatch: rows.map((_: unknown, index: number) => index), existingPartial: [], rejected: [], retryable: [],
    retentionPending: false, retentionChanged: false,
  }))
  native.dvrGetConfig.mockResolvedValue(DVR_CONFIG)
  native.dvrGetStorageInfo.mockResolvedValue(null)
  native.dvrScheduleRecording.mockResolvedValue({ id: 'rec-fixture', status: 'scheduled' })
  native.dvrStartRecording.mockImplementation(async (id, _name, _title, opts) => ({
    id: 'rec-live-fixture', channelId: id, programmeId: opts?.programmeId ?? null, status: 'recording',
  }))
  native.openStream.mockResolvedValue({ url: `kstream://localhost/${'1'.repeat(32)}`, session: 1 })
  native.closeStream.mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype,'currentSrc','get').mockImplementation(function(this:HTMLMediaElement){return this.getAttribute('src')??''})
  vi.spyOn(HTMLMediaElement.prototype,'readyState','get').mockImplementation(function(this:HTMLMediaElement){return this.getAttribute('src')?4:0})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
})
afterEach(async () => {
  await unmount()
  document.body.replaceChildren()
  resetInputModality()
  vi.useRealTimers()
  vi.restoreAllMocks()
})


describe('scoped Guide requests through StoreProvider', () => {
  const oneId = channelId('tvg:one')
  const goneId = channelId('tvg:gone')

  function captureFutureDay(offset = 4) {
    // Use a day outside the store's automatic today/tomorrow warmup.
    const date = new Date(now)
    date.setDate(date.getDate() + offset)
    date.setHours(0, 0, 0, 0)
    const day = date.getTime()
    const requests: Array<{ queries: GuideQuery[]; result: ReturnType<typeof deferred<GuideAnswer[] | null>> }> = []
    const warmupAnswer = answerWith((p) => p.title)
    native.guideProgrammes.mockImplementation((queries: GuideQuery[], from: number, to: number) => {
      if (from !== day) return warmupAnswer(queries, from, to)
      const result = deferred<GuideAnswer[] | null>()
      requests.push({ queries, result })
      return result.promise
    })
    return {
      day,requests,
      request: async (id: string, retry = false) => { await act(async () => activeStore.requestGuideDay(day, [id], retry)) },
      failed: (id: string) => activeStore.guideDayFailed(day, activeStore.findChannel(id)!),
      readiness: (id: string) => activeStore.guideWindowReadiness(day, activeStore.findChannel(id)!),
      titles: (id: string) => activeStore.schedule(activeStore.findChannel(id)!, day).map((p) => p.title),
      loadedAnswer: (xmlId: string, title: string, channel = xmlId): GuideAnswer => ({
        guide: savedGuide.id, loaded: true, matches: [{ id: xmlId, channel }],
        programmes: [show(title, 0, 0, { channel, start: day + MIN, stop: day + 10 * MIN })],
      }),
    }
  }

  it('keeps member-owned Guide point lookups in the displayed channel identity across local midnight', async () => {
    const next = new Date(now)
    next.setHours(0, 0, 0, 0)
    next.setDate(next.getDate() + 1)
    const midnight = next.getTime()
    listings['one.uk']!.programmes.push(show('Next day listing', 0, 0, {
      start: midnight + 5 * MIN,
      stop: midnight + 30 * MIN,
    }))
    await mount('/live')
    const raw = activeStore.findChannel(oneId)!
    const display = { ...raw, id: 'fixture-canonical-one', memberIds: [raw.id] }

    const current = activeStore.programmeAt(display, now)!
    expect(current).toMatchObject({ title: 'Current Show', channelId: display.id, id: display.id + '@' + (now - 30 * MIN) })
    expect(activeStore.schedule(display, new Date(now).setHours(0, 0, 0, 0)).find((item) => item.id === current.id)).toEqual(current)
    const query = vi.fn(({ title }: { title: string }) => title === 'Current Show')
    expect(activeStore.schedule(display, new Date(now).setHours(0, 0, 0, 0), query)).toEqual([current])
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ channelId: raw.id, title: 'Current Show' }))
    const upcoming = activeStore.nextProgramme(display, now)
    expect(upcoming).toMatchObject({ title: 'Next Show', channelId: display.id, stopEstimated: true })
    expect(activeStore.nextProgramme(display, midnight - MIN)).toMatchObject({
      title: 'Next day listing', channelId: display.id, id: display.id + '@' + (midnight + 5 * MIN),
    })
    expect(activeStore.programmeAt(raw, now)?.channelId).toBe(raw.id)
  })

  it.each(['rejection', 'partial answer'] as const)('retries only after a %s releases the scope', async (failure) => {
    const secondGuide = { ...savedGuide, id: 'gd-g2', name: 'Second guide' }
    native.loadSources.mockResolvedValue(loaded([savedGuide, secondGuide]))
    await mount('/sources')
    const probe = captureFutureDay()

    await probe.request(oneId)
    await probe.request(oneId)
    expect(probe.requests).toHaveLength(1)
    await act(async () => {
      const { result } = probe.requests[0]!
      if (failure === 'rejection') result.reject(new Error('Fixture request failed'))
      else result.resolve([
        probe.loadedAnswer('One.uk', 'Usable partial listing'),
        { guide: secondGuide.id, loaded: false, matches: [], programmes: [] },
      ])
    })
    expect(probe.titles(oneId)).toEqual(failure === 'rejection' ? [] : ['Usable partial listing'])

    await probe.request(oneId, failure === 'rejection')
    expect(probe.requests).toHaveLength(2)
    expect(probe.requests[1]?.queries).toEqual(probe.requests[0]?.queries)
    await act(async () => probe.requests[1]!.result.resolve([
      probe.loadedAnswer('One.uk', 'Listing after retry'),
      { guide: secondGuide.id, loaded: true, matches: [{ id: 'One.uk', channel: null }], programmes: [] },
    ]))
    expect(probe.titles(oneId)).toEqual(['Listing after retry'])
    await probe.request(oneId)
    expect(probe.requests).toHaveLength(2)
  })

  it('keeps only the latest usable day when a different Guide owner answers a partial retry', async () => {
    const secondGuide = { ...savedGuide, id: 'gd-g2', name: 'Second guide' }
    native.loadSources.mockResolvedValue(loaded([savedGuide, secondGuide]))
    await mount('/sources')
    const probe = captureFutureDay()
    const missing = (guide: string): GuideAnswer => ({
      guide, loaded: false, matches: [{ id: 'One.uk', channel: null }], programmes: [],
    })
    await probe.request(oneId)
    await act(async () => probe.requests[0]!.result.resolve([
      missing(savedGuide.id),
      { ...probe.loadedAnswer('One.uk', 'Fallback listing'), guide: secondGuide.id },
    ]))
    expect(probe.titles(oneId)).toEqual(['Fallback listing'])
    expect(probe.readiness(oneId)).toBe('failed')

    const primary = probe.loadedAnswer('One.uk', 'Shifted listing')
    await probe.request(oneId, true)
    await act(async () => probe.requests[1]!.result.resolve([
      { ...primary, programmes: primary.programmes.map((p) => ({ ...p, start: p.start + MIN })) },
      missing(secondGuide.id),
    ]))
    expect(probe.titles(oneId)).toEqual(['Shifted listing'])
    expect(activeStore.programmeAt(activeStore.findChannel(oneId)!, probe.day + MIN)).toBeUndefined()
    expect(probe.readiness(oneId)).toBe('failed')

    await probe.request(oneId, true)
    await act(async () => probe.requests[2]!.result.resolve([
      { ...primary, programmes: [] }, missing(secondGuide.id),
    ]))
    expect(probe.titles(oneId)).toEqual(['Shifted listing'])
    expect(probe.readiness(oneId)).toBe('failed')
  })

  it('replaces provisional same-member listings when all Guide owners later confirm an empty window', async () => {
    const secondGuide = { ...savedGuide, id: 'gd-g2', name: 'Second guide' }
    native.loadSources.mockResolvedValue(loaded([savedGuide, secondGuide]))
    await mount('/sources')
    const probe = captureFutureDay()
    await probe.request(oneId)
    const omittedBySecond = { guide: secondGuide.id, loaded: true, matches: [], programmes: [] }
    await act(async () => probe.requests[0]!.result.resolve([
      probe.loadedAnswer('One.uk', 'Provisional listing'),
      omittedBySecond,
    ]))
    expect(probe.titles(oneId)).toEqual(['Provisional listing'])
    expect(probe.readiness(oneId)).toBe('failed')

    await probe.request(oneId, true)
    expect(probe.requests[1]?.queries).toEqual(probe.requests[0]?.queries)
    const acknowledged = { id: 'One.uk', channel: 'One.uk' }
    await act(async () => probe.requests[1]!.result.resolve([
      { guide: savedGuide.id, loaded: true, matches: [acknowledged], programmes: [] },
      { ...omittedBySecond, matches: [acknowledged] },
    ]))
    expect(probe.titles(oneId)).toEqual([])
    expect(probe.readiness(oneId)).toBe('ready')
  })

  it('retires a held old Guide producer across committed mapping A-B-A even when its raw IDs and date return unchanged',async()=>{
    await mount('/sources')
    const probe=captureFutureDay()
    const oldRequest=activeStore.requestGuideWindow,oldEpoch=activeStore.guideAuthorityEpoch
    const second=channelId('tvg:gone')
    let running!:Promise<void>
    await act(async()=>{
      // Keep the old producer's validity callback deliberately alive. Store
      // authority itself must prevent reacquiring a fresh same-fingerprint Set.
      running=runGuideBatches([[oneId],[second]],[probe.day],(date,ids)=>oldRequest(date,ids,true),()=>true)
    })
    expect(probe.requests).toHaveLength(1)
    const held=probe.requests[0]!
    await act(async()=>activeStore.setMapping(oneId,savedGuide.id,'gone.uk'))
    await settle()
    expect(activeStore.guideAuthorityEpoch).toBeGreaterThan(oldEpoch)
    const middle=activeStore.guideAuthorityEpoch
    await act(async()=>activeStore.clearMapping(oneId))
    await settle()
    expect(activeStore.guideAuthorityEpoch).toBeGreaterThan(middle)
    expect(activeStore.mappings).toEqual([])
    await act(async()=>{held.result.resolve([probe.loadedAnswer('One.uk','Retired A result')]);await running})
    expect(probe.requests).toHaveLength(1)
    expect(probe.titles(oneId)).not.toContain('Retired A result')
    await probe.request(second,true)
    expect(probe.requests).toHaveLength(2)
    expect(probe.requests[1]?.queries).toEqual([{guide:savedGuide.id,ids:['gone.uk']}])
    await act(async()=>probe.requests[1]!.result.resolve([probe.loadedAnswer('gone.uk','Current authority listing')]))
    expect(probe.titles(second)).toEqual(['Current authority listing'])
  })

  it.each(['duplicate guide', 'duplicate match', 'unloaded duplicate'] as const)(
    'excludes a %s from partial listings and keeps the independently confirmed fallback retryable',
    async (conflict) => {
      const fallback = { ...savedGuide, id: 'gd-g2', name: 'Second guide' }
      native.loadSources.mockResolvedValue(loaded([savedGuide, fallback]))
      await mount('/sources')
      const probe = captureFutureDay()
      const first = probe.loadedAnswer('One.uk', 'First listing')
      const other = probe.loadedAnswer('One.uk', 'Conflicting listing', 'Other.uk')
      const ambiguous = conflict === 'duplicate match'
        ? [{ ...other, matches: [...first.matches, ...other.matches] }]
        : conflict === 'unloaded duplicate'
          ? [first, { ...probe.loadedAnswer('One.uk', 'Unloaded listing'), loaded: false }]
          : [first, other]
      const sibling = { ...probe.loadedAnswer('One.uk', 'Fallback listing'), guide: fallback.id }

      await probe.request(oneId)
      await act(async () => probe.requests[0]!.result.resolve([...ambiguous, sibling]))
      expect(probe.titles(oneId)).toEqual(['Fallback listing'])
      expect(activeStore.guideMatch(activeStore.findChannel(oneId)!)).toMatchObject({ state: 'matched', guide: fallback.id })
      expect(probe.readiness(oneId)).toBe('failed')

      await probe.request(oneId, true)
      expect(probe.requests[1]?.queries).toEqual(probe.requests[0]?.queries)
      await act(async () => probe.requests[1]!.result.resolve([first, sibling]))
      expect(probe.titles(oneId)).toEqual(['First listing'])
      expect(probe.readiness(oneId)).toBe('ready')
    },
  )

  it('bounds current Guide admission without silently dropping an owned request and retries the refused row', async () => {
    const channels = Array.from({ length: 11 }, (_, i) => entry('tvg:capacity-' + i, 'capacity-' + i, 'Capacity ' + i))
    // Warmup must establish real channel matches for all eleven fixture rows.
    // Without these XMLTV entries, guideDayFailed intentionally excludes unmatched
    // channels even when the scoped read was refused.
    for (let i = 0; i < channels.length; i++) {
      const xmlId = 'capacity-' + i
      listings[xmlId] = { id: xmlId, programmes: [] }
    }
    native.loadSources.mockResolvedValue({ ...loaded(), sources: [{ ...playlist, channels }] })
    native.fetchPlaylist.mockResolvedValue({ ...fresh, channels })
    await mount('/sources')
    const probe = captureFutureDay()
    const ids = channels.map(({ key }) => channelId(key))
    for (const id of ids) expect(activeStore.guideMatch(activeStore.findChannel(id)!)?.state).toBe('matched')
    for (const id of ids) await probe.request(id)
    expect(probe.requests).toHaveLength(2)
    expect(probe.failed(ids[10]!)).toBe(true)
    expect(probe.readiness(ids[10]!)).toBe('failed')
    expect(probe.failed(ids[0]!)).toBe(false)
    for (let i = 0; i < 10; i++) {
      expect(probe.requests[i]?.queries).toEqual([{ guide: savedGuide.id, ids: ['capacity-' + i] }])
      await act(async () => probe.requests[i]!.result.resolve([probe.loadedAnswer('capacity-' + i, 'Actual receipt ' + i)]))
    }
    expect(probe.requests).toHaveLength(10)
    expect(probe.titles(ids[0]!)).toEqual(['Actual receipt 0'])
    expect(probe.readiness(ids[9]!)).toBe('ready')
    expect(probe.titles(ids[10]!)).toEqual([])
    await probe.request(ids[10]!, true)
    expect(probe.requests).toHaveLength(11)
    expect(probe.requests[10]?.queries).toEqual([{ guide: savedGuide.id, ids: ['capacity-10'] }])
    await act(async () => probe.requests[10]!.result.resolve([probe.loadedAnswer('capacity-10', 'Recovered capacity row')]))
    expect(probe.readiness(ids[10]!)).toBe('ready')
    expect(probe.failed(ids[10]!)).toBe(false)
    expect(probe.titles(ids[10]!)).toEqual(['Recovered capacity row'])
    expect(probe.titles(ids[0]!)).toEqual(['Actual receipt 0'])
  })

  it('does not alert or evaluate series rules from retained data, then admits an equal-count replacement', async () => {
    const lease = vi.spyOn(preferenceAuthority, 'reserveProfilePreferenceMutation').mockReturnValue({ isHeld: () => true, release: () => {} })
    const start = now + 2 * MIN
    const id = `${oneId}@${start}`
    listings['one.uk'] = { id: 'One.uk', programmes: [show('Fixture prior', 2, 20)] }
    await mount('/reminder-fixture')
    const alerts = () => document.querySelector('[data-reminder-alerts]')?.textContent
    const channel = activeStore.findChannel(oneId)!
    const day = new Date(now).setHours(0, 0, 0, 0)
    expect(activeStore.programmeAt(channel, start)?.title).toBe('Fixture prior')
    const held = deferred<GuideAnswer[]>()
    const replacement = answerWith(() => 'Fixture replacement')
    native.guideProgrammes.mockImplementation((queries: GuideQuery[], from: number, to: number) =>
      from === day ? held.promise : replacement(queries, from, to))
    native.fetchGuide.mockResolvedValueOnce(summary({ fetchedAt: 6000, publication: 'c'.repeat(32) }))
    await act(async () => { await activeStore.refreshGuide(activeStore.guides[0]!) })
    await settle()
    expect(activeStore.guideWindowReadiness(day, channel)).toBe('loading')
    expect(activeStore.programmeAt(channel, start)?.title).toBe('Fixture prior')
    native.dvrGetRules.mockResolvedValue([{
      id: 'rule-1', title: 'Fixture', channelId: oneId, recordType: 'all_episodes',
      paddingStartMins: 0, paddingEndMins: 0, retentionDays: null, keepMaxEpisodes: null, isActive: true, createdAt: 1,
    }])
    await act(async () => {
      activeStore.toggleReminder(id)
      await activeStore.refreshDvrState()
    })
    await settle()
    expect(activeStore.library.reminders).toContain(id)
    expect(alerts()).toBe('')
    expect(native.dvrEvaluateSeriesRules).not.toHaveBeenCalled()
    await act(async () => held.reject(new Error('Local day unavailable')))
    await settle()
    expect(activeStore.guideWindowReadiness(day, channel)).toBe('failed')
    expect(alerts()).toBe('')
    expect(native.dvrEvaluateSeriesRules).not.toHaveBeenCalled()

    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now })
    native.dvrEvaluateSeriesRules.mockRejectedValueOnce(new Error('Unconfirmed native response'))
      .mockResolvedValueOnce({ recordings: [], noMatch: [], existingPartial: [], rejected: [], retryable: [0], retentionPending: false, retentionChanged: false })
      .mockResolvedValueOnce({ recordings: [], noMatch: [], existingPartial: [], rejected: [{ index: 0, reason: 'owner_mismatch' }], retryable: [], retentionPending: true, retentionChanged: false })
      .mockResolvedValueOnce({ recordings: [], noMatch: [], existingPartial: [], rejected: [], retryable: [], retentionPending: false, retentionChanged: true })
    native.guideProgrammes.mockImplementation(replacement)
    await act(async () => { await activeStore.requestGuideWindow(day, [oneId], true) })
    await settle()
    expect(alerts()).toBe('Upcoming: Fixture replacement')
    expect(native.dvrEvaluateSeriesRules).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ channelId: oneId, programmeId: id, title: 'Fixture replacement' }),
    ], expect.any(Number))
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    await settle()
    expect(native.dvrEvaluateSeriesRules).toHaveBeenCalledTimes(2)
    expect(activeStore.seriesEvaluationNotice?.retrying).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    await settle()
    expect(native.dvrEvaluateSeriesRules).toHaveBeenCalledTimes(3)
    expect(activeStore.seriesEvaluationNotice).toEqual({ rejected: 1, retrying: true })
    const readsBeforeCleanup = native.dvrGetRecordings.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    await settle()
    expect(native.dvrEvaluateSeriesRules).toHaveBeenLastCalledWith([], expect.any(Number))
    expect(native.dvrGetRecordings.mock.calls.length).toBeGreaterThan(readsBeforeCleanup)
    expect(activeStore.seriesEvaluationNotice).toEqual({ rejected: 1, retrying: false })
    lease.mockRestore()
    await act(async () => { await activeStore.refreshDvrState() })
    await settle()
    expect(native.dvrEvaluateSeriesRules).toHaveBeenCalledTimes(4)
    expect(alerts()).toBe('Upcoming: Fixture replacement')
  })

  it('clears retry feedback when the pending programme disappears from the Guide', async () => {
    const lease = vi.spyOn(preferenceAuthority, 'reserveProfilePreferenceMutation').mockReturnValue({ isHeld: () => true, release: () => {} })
    listings['one.uk'] = { id: 'One.uk', programmes: [show('Fixture pending', 2, 20)] }
    await mount('/reminder-fixture')
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now })
    native.dvrGetRules.mockResolvedValue([{
      id: 'rule-1', title: 'Fixture', channelId: oneId, recordType: 'all_episodes',
      paddingStartMins: 0, paddingEndMins: 0, retentionDays: null, keepMaxEpisodes: null, isActive: true, createdAt: 1,
    }])
    native.dvrEvaluateSeriesRules.mockResolvedValueOnce({
      recordings: [], noMatch: [], existingPartial: [], rejected: [], retryable: [0], retentionPending: false, retentionChanged: false,
    })
    await act(async () => { await activeStore.refreshDvrState() })
    await settle()
    expect(activeStore.seriesEvaluationNotice).toEqual({ rejected: 0, retrying: true })
    listings['one.uk'] = { id: 'One.uk', programmes: [] }
    native.fetchGuide.mockResolvedValue(summary({ fetchedAt: 6000, publication: 'd'.repeat(32) }))
    await act(async () => { await activeStore.refreshGuide(activeStore.guides[0]!) })
    await settle()
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    await settle()
    expect(activeStore.seriesEvaluationNotice).toBeNull()
    expect(native.dvrEvaluateSeriesRules).toHaveBeenCalledTimes(1)
    lease.mockRestore()
  })

  it('retires the previous Tune In action even when the same profile returns in one event', async () => {
    const user = { avatarColor: '#123abc', avatarIcon: 'user', isKids: false, createdAt: now }
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { ...user, id: 'default', name: 'Owner' }, { ...user, id: 'guest', name: 'Guest', createdAt: now + 1 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    listings['one.uk'] = { id: 'One.uk', programmes: [show('Reminder fixture', 2, 20)] }
    await mount('/reminder-fixture', true)
    await act(async () => { activeStore.toggleReminder(`${oneId}@${now + 2 * MIN}`) })
    await settle()
    const original = document.querySelector('[data-reminder-action]')!
    expect(original).toBeTruthy()
    await click(document.querySelector('[data-recording-owner-cycle]')!)
    expect(original.isConnected).toBe(true)
    await click(original)
    expect(locationKey).toBe('/reminder-fixture')
    const current = document.querySelector('[data-reminder-action]')!
    expect(current).not.toBe(original)
    await click(current)
    const destination = new URL(locationKey, 'https://fixture.example')
    expect(destination.pathname).toBe('/live')
    expect(destination.searchParams.get('channel')).toBe(oneId)
  })

  it('distinguishes repeated autumn EPG times on What’s On while preserving UTC instants', async () => {
    vi.setSystemTime(Date.UTC(2026, 9, 25, 0, 35))
    now = Date.now()
    const firstStart = Date.UTC(2026, 9, 25, 0, 30)
    const firstStop = Date.UTC(2026, 9, 25, 0, 45)
    const secondStart = Date.UTC(2026, 9, 25, 1, 30)
    const secondStop = Date.UTC(2026, 9, 25, 1, 45)
    listings = { 'one.uk': { id: 'One.uk', programmes: [
      show('First repeated-hour programme', 0, 0, { start: firstStart, stop: firstStop }),
      show('Second repeated-hour programme', 0, 0, { start: secondStart, stop: secondStop }),
    ] } }

    await mount('/live/whats-on')
    await settle()
    const programmeRow = (title: string) => [...document.querySelectorAll<HTMLElement>('.whats-on-item')]
      .find(item => item.textContent?.includes(title))!
    const firstTimes = [...programmeRow('First repeated-hour programme').querySelectorAll('time')]
    const secondTimes = [...programmeRow('Second repeated-hour programme').querySelectorAll('time')]
    expect(firstTimes.map(time => time.textContent)).toEqual(['01:30 UTC+1', '01:45 UTC+1'])
    expect(secondTimes.map(time => time.textContent)).toEqual(['01:30 UTC+0', '01:45 UTC+0'])
    expect(firstTimes.map(time => time.dateTime)).toEqual([
      '2026-10-25T00:30:00.000Z', '2026-10-25T00:45:00.000Z',
    ])
    expect(secondTimes.map(time => time.dateTime)).toEqual([
      '2026-10-25T01:30:00.000Z', '2026-10-25T01:45:00.000Z',
    ])

    await unmount()
    await mount('/live/now-next')
    await settle()
    const nowNextTimes = [...document.querySelectorAll<HTMLTimeElement>('.now-next-list time')]
    expect(nowNextTimes.map(time => time.textContent)).toEqual(['01:30 UTC+1', '01:30 UTC+0'])
    expect(nowNextTimes.map(time => time.dateTime)).toEqual([
      '2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z',
    ])
  })

  it('keeps What’s On details through a sibling remap but retires them when the selected member changes owner', async () => {
    await mount('/live/whats-on')
    const current = [...document.querySelectorAll('.whats-on-details')]
      .find(button => button.getAttribute('aria-label')?.includes('Current Show'))!
    await click(current)
    expect(document.querySelector('dialog[open] .panel-title')?.textContent).toBe('Current Show')
    await act(async () => activeStore.setMapping(goneId, savedGuide.id, 'Gone.Real'))
    await settle()
    expect(document.querySelector('dialog[open] .panel-title')?.textContent).toBe('Current Show')
    await act(async () => activeStore.setMapping(oneId, savedGuide.id, 'One.uk'))
    await settle()
    expect(document.querySelector('dialog[open] .panel-title')).toBeNull()
    expect(document.querySelector('.whats-on-list')?.textContent).toContain('Current Show')
  })

  it('routes now-next through current and tomorrow guide coverage and keeps current listings visible on a tomorrow read failure', async () => {
    const today = new Date(now)
    today.setHours(0, 0, 0, 0)
    const tomorrow = new Date(today)
    tomorrow.setDate(tomorrow.getDate() + 1)
    const todayStart = today.getTime()
    const tomorrowStart = tomorrow.getTime()
    listings['one.uk'] = { id: 'One.uk', programmes: [
      show('Current Show', -30, 30),
      show('Tomorrow Show', 780, 810),
    ] }
    let allowTomorrowRead = false
    native.guideProgrammes.mockImplementation((queries: GuideQuery[], from: number, to: number) => {
      if (from === tomorrowStart && !allowTomorrowRead) return Promise.reject(new Error('Synthetic tomorrow guide refusal'))
      return Promise.resolve(answerWith((programme) => programme.title)(queries, from, to))
    })

    await mount('/live/now-next')

    const requests = native.guideProgrammes.mock.calls as [GuideQuery[], number, number][]
    expect(requests.some(([, from]) => from === todayStart)).toBe(true)
    expect(requests.some(([, from]) => from === tomorrowStart)).toBe(true)
    expect(host.querySelector('.page.now-next')).not.toBeNull()
    expect(host.querySelector('h2')?.textContent).toBe('On now and coming up')
    const station = host.querySelector<HTMLElement>('.now-next-station')!
    expect(station.textContent).toContain('On now')
    expect(station.textContent).toContain('Current Show')
    expect(station.textContent).toContain('Next')
    expect(station.textContent).toContain('Could not check this listing')
    expect(host.querySelector('[data-testid="whats-on-listing-status"]')?.textContent).toContain('Could not confirm the next listing for some channels.')
    const retry = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === 'Retry listings')
    expect(retry).toBeDefined()
    expect(retry?.disabled).toBe(false)

    const beforeRetry = native.guideProgrammes.mock.calls.filter(([, from]) => from === tomorrowStart).length
    allowTomorrowRead = true
    await click(retry!)
    const afterRetry = native.guideProgrammes.mock.calls.filter(([, from]) => from === tomorrowStart).length
    expect(afterRetry).toBeGreaterThan(beforeRetry)
    expect(host.querySelector('.now-next-station')?.textContent).toContain('Tomorrow Show')
    expect(host.querySelector('[data-testid="whats-on-listing-status"]')?.textContent).not.toContain('Could not confirm the next listing for some channels.')
  })

  it.each(['profile cycle', 'date navigation', 'publication replacement'] as const)(
    'retires What’s On details across %s even when the channel and start time are reused', async (change) => {
      const user = { avatarColor: '#123abc', avatarIcon: 'user', isKids: false, createdAt: now }
      localStorage.setItem('kinora.profiles.v1', JSON.stringify([
        { ...user, id: 'default', name: 'Owner' }, { ...user, id: 'guest', name: 'Guest', createdAt: now + 1 },
      ]))
      localStorage.setItem('kinora.active_profile.v1', 'default')
      await mount('/live/whats-on', true)
      const details = (title: string) => [...document.querySelectorAll('.whats-on-details')]
        .find(button => button.getAttribute('aria-label')?.includes(title))!
      await click(details('Current Show'))
      expect(document.querySelector('dialog[open] .panel-title')?.textContent).toBe('Current Show')
      if (change === 'profile cycle') {
        await click(document.querySelector('[data-recording-owner-cycle]')!)
      } else if (change === 'date navigation') {
        await navigate('/live/whats-on?day=1')
        expect(document.querySelector('dialog[open] .panel-title')).toBeNull()
        await navigate('/live/whats-on')
      } else {
        native.fetchGuide.mockResolvedValueOnce(summary({ fetchedAt: 6000, publication: 'c'.repeat(32) }))
        native.guideProgrammes.mockImplementation(answerWith(p => 'Replacement ' + p.title))
        await act(async () => { await activeStore.refreshGuide(activeStore.guides[0]!) })
        await settle()
      }
      expect(document.querySelector('dialog[open] .panel-title')).toBeNull()
      const current = change === 'publication replacement' ? 'Replacement Current Show' : 'Current Show'
      await click(details(current))
      expect(document.querySelector('dialog[open] .panel-title')?.textContent).toBe(current)
    },
  )

  it('keeps selected-day fallback until the refreshed publication confirms an empty day', async () => {
    await mount('/sources')
    const probe = captureFutureDay()
    const original = probe.loadedAnswer('One.uk', 'Last confirmed listing')
    await probe.request(oneId)
    await act(async () => probe.requests[0]!.result.resolve([original]))
    expect(probe.readiness(oneId)).toBe('ready')

    const publication = 'b'.repeat(32)
    native.fetchGuide.mockResolvedValueOnce(summary({ fetchedAt: 6000, publication }))
    await act(async () => { await activeStore.refreshGuide(activeStore.guides[0]!) })
    await settle()
    expect(probe.readiness(oneId)).toBe('loading')
    expect(probe.titles(oneId)).toEqual(['Last confirmed listing'])
    const empty = { ...original, programmes: [] }
    for (const [index, received] of ['a'.repeat(32), publication].entries()) {
      await probe.request(oneId, true)
      const call = native.guideProgrammes.mock.calls.filter(([, day]) => day === probe.day).at(-1)!
      const expected = call[3] as ReadonlyMap<string, string | undefined>
      expect(expected.get(savedGuide.id)).toBe(publication)
      const answer = parseGuideAnswers([{ ...empty, publication: received }], expected)
      await act(async () => probe.requests[index + 1]!.result.resolve(answer))
      expect(probe.readiness(oneId)).toBe(index ? 'ready' : 'failed')
      expect(probe.titles(oneId)).toEqual(index ? [] : ['Last confirmed listing'])
    }
  })

  it('does not leave a current null Guide receipt loading, and permits an explicit retry', async () => {
    await mount('/sources')
    const probe = captureFutureDay()
    await probe.request(oneId)
    await act(async () => probe.requests[0]!.result.resolve(null))
    expect(probe.readiness(oneId)).toBe('failed')
    await probe.request(oneId, true)
    await act(async () => probe.requests[1]!.result.resolve([probe.loadedAnswer('One.uk', 'Recovered listing')]))
    expect(probe.readiness(oneId)).toBe('ready')
    expect(probe.titles(oneId)).toEqual(['Recovered listing'])
  })

  it('marks a rejected channel request failed, then clears it when retrying successfully', async () => {
    await mount('/sources')
    const probe = captureFutureDay()
    await probe.request(oneId)
    await act(async () => probe.requests[0]!.result.reject(new Error('Fixture request failed')))
    await settle()
    expect(probe.failed(oneId)).toBe(true)

    await probe.request(oneId, true)
    await settle()
    expect(probe.requests).toHaveLength(2)
    expect(probe.failed(oneId)).toBe(true)
    await act(async () => probe.requests[1]!.result.resolve([probe.loadedAnswer('One.uk', 'Recovered listing')]))
    expect(probe.titles(oneId)).toEqual(['Recovered listing'])
    expect(probe.failed(oneId)).toBe(false)
  })

  it('rebinds a stable Xtream member across A-B-A without retiring the unchanged sibling', async () => {
    const source = 'xt-fixture'
    const target = source + '~101', sibling = source + '~102'
    const catalogue = (xmlId: string, revision: string) => {
      const playbackPublication = revision.repeat(32)
      const liveStreams = [xmlId, 'Sibling.uk'].map((epgChannelId, index) => ({
        id: String(101 + index), num: 101 + index, name: 'Fixture ' + index, streamType: 'live',
        epgChannelId, playbackPublication, tvArchive: 0, tvArchiveDuration: 0,
        categoryId: null, categoryIds: [], streamIcon: null, artworkKey: 'fixture-' + index,
      }))
      return { playbackPublication, liveStreams, movies: [], series: [] }
    }
    native.loadSources.mockResolvedValue({
      ...loaded([{ ...savedGuide, playlists: [playlist.id, source] }]),
      xtreamSources: [{ id: source, name: 'Fixture', enabled: true, addedAt: 1, lastSuccess: 1, movies: 0, series: 0 }],
    })
    native.isXtreamConnected.mockResolvedValue(true)
    native.loadXtreamCatalogue.mockResolvedValue(catalogue('One.uk', 'a'))
    native.refreshXtream.mockResolvedValueOnce(catalogue('gone.uk', 'b')).mockResolvedValueOnce(catalogue('One.uk', 'c'))
    await mount('/sources')
    const raw = (id: string) => ({ ...activeStore.findChannel(id)!, id, memberIds: [id] })
    const probe = captureFutureDay()
    const titles = (id: string) => activeStore.schedule(raw(id), probe.day).map(p => p.title)
    await probe.request(target)
    await act(async () => probe.requests[0]!.result.resolve([probe.loadedAnswer('One.uk', 'Original A')]))
    await probe.request(sibling)
    await act(async () => probe.requests[1]!.result.resolve([probe.loadedAnswer('Sibling.uk', 'Unchanged')]))
    expect(titles(target)).toEqual(['Original A'])
    const held = captureFutureDay(5)
    const oldRequest = activeStore.requestGuideWindow
    const before = activeStore.guideAuthorityEpoch
    let running!: Promise<void>
    await act(async () => {
      running = runGuideBatches([[target], [sibling]], [held.day], (day, ids) => oldRequest(day, ids, true), () => true)
    })
    expect(held.requests).toHaveLength(1)
    await act(async () => { await activeStore.refreshXtreamSource(source) })
    const middle = activeStore.guideAuthorityEpoch
    expect(middle).toBeGreaterThan(before)
    expect(titles(target)).toEqual([])
    expect(activeStore.guideWindowReadiness(probe.day, raw(target))).toBe('loading')
    expect(titles(sibling)).toEqual(['Unchanged'])
    expect(activeStore.guideWindowReadiness(probe.day, raw(sibling))).toBe('ready')
    await act(async () => { await activeStore.refreshXtreamSource(source) })
    expect(activeStore.guideAuthorityEpoch).toBeGreaterThan(middle)
    expect(titles(target)).toEqual([])
    expect(titles(sibling)).toEqual(['Unchanged'])
    await held.request(target)
    expect(held.requests[1]?.queries).toEqual(held.requests[0]?.queries)
    await act(async () => held.requests[1]!.result.resolve([held.loadedAnswer('One.uk', 'Current A')]))
    await act(async () => {
      held.requests[0]!.result.resolve([held.loadedAnswer('One.uk', 'Retired A')])
      await running
    })
    expect(held.requests).toHaveLength(2)
    expect(activeStore.schedule(raw(target), held.day).map(p => p.title)).toEqual(['Current A'])
    expect(activeStore.guideWindowReadiness(held.day, raw(target))).toBe('ready')
  })

  it('retires cached listings across a manual remap and back while keeping the sibling ready', async () => {
    listings['gone.uk'] = { id: 'gone.uk', programmes: [show('Sibling listing', -10, 20)] }
    await mount('/sources')
    const one = activeStore.findChannel(oneId)!
    const sibling = activeStore.findChannel(goneId)!
    const day = new Date(now).setHours(0, 0, 0, 0)
    expect(activeStore.programmeAt(one, now)?.title).toBe('Current Show')
    const held = deferred<GuideAnswer[]>()
    native.guideProgrammes.mockReturnValue(held.promise)

    await act(async () => activeStore.setMapping(oneId, savedGuide.id, 'Other.uk'))
    await settle()
    expect(activeStore.guideMatch(one)?.state).toBe('no-data')
    expect(activeStore.schedule(one, day)).toEqual([])
    expect(activeStore.programmeAt(one, now)).toBeUndefined()
    expect(activeStore.nextProgramme(one, now)).toBeUndefined()
    expect(activeStore.programmeAt(sibling, now)?.title).toBe('Sibling listing')
    expect(activeStore.guideWindowReadiness(day, sibling)).toBe('ready')

    await act(async () => activeStore.clearMapping(oneId))
    await settle()
    expect(activeStore.schedule(one, day)).toEqual([])
    expect(activeStore.programmeAt(sibling, now)?.title).toBe('Sibling listing')
    native.guideProgrammes.mockImplementation(answerWith((p) => 'New ' + p.title))
    await act(async () => held.resolve([]))
    await settle()
    expect(activeStore.programmeAt(one, now)?.title).toBe('New Current Show')
    expect(activeStore.guideWindowReadiness(day, one)).toBe('ready')
  })

  it('ignores the original in-flight A result after a replacement A has published', async () => {
    await mount('/sources')
    const probe = captureFutureDay()
    await probe.request(oneId)

    await act(async () => activeStore.setGuidePlaylists(savedGuide.id, []))
    await act(async () => activeStore.setGuidePlaylists(savedGuide.id, savedGuide.playlists))
    await probe.request(oneId)
    expect(probe.requests).toHaveLength(2)
    expect(probe.requests[1]?.queries).toEqual(probe.requests[0]?.queries)

    await act(async () => probe.requests[1]!.result.resolve([probe.loadedAnswer('One.uk', 'Replacement listing')]))
    await act(async () => probe.requests[0]!.result.resolve([probe.loadedAnswer('One.uk', 'Stale original listing')]))
    expect(probe.titles(oneId)).toEqual(['Replacement listing'])
    await probe.request(oneId)
    expect(probe.requests).toHaveLength(2)
  })

  it('retains both disjoint scopes when the later request completes first', async () => {
    await mount('/sources')
    const probe = captureFutureDay()
    const resolveSpy = vi.spyOn(guideMatching, 'resolveMatches')
    await probe.request(oneId)
    await probe.request(goneId)
    expect(probe.requests.map(({ queries }) => queries)).toEqual([
      [{ guide: savedGuide.id, ids: ['One.uk'] }],
      [{ guide: savedGuide.id, ids: ['gone.uk'] }],
    ])

    await act(async () => probe.requests[1]!.result.resolve([probe.loadedAnswer('gone.uk', 'Second scope')]))
    expect(probe.titles(goneId)).toEqual(['Second scope'])
    expect(probe.titles(oneId)).toEqual([])
    await act(async () => probe.requests[0]!.result.resolve([probe.loadedAnswer('One.uk', 'First scope')]))
    expect(probe.titles(oneId)).toEqual(['First scope'])
    expect(probe.titles(goneId)).toEqual(['Second scope'])
    const responseScopes = resolveSpy.mock.calls
      .filter(([, , , answers]) => answers.some((answer) => answer.programmes.some((p) => p.title.endsWith('scope'))))
      .map(([channels]) => channels.map((channel) => channel.id))
    expect(responseScopes).toEqual([[goneId], [oneId]])
    resolveSpy.mockRestore()
  })

  it('publishes another day without rebuilding the channel catalogue when Guide identities are unchanged', async () => {
    await mount('/sources')
    const first = captureFutureDay(4)
    await first.request(oneId)
    await act(async () => first.requests[0]!.result.resolve([first.loadedAnswer('One.uk', 'First day listing')]))
    expect(first.titles(oneId)).toEqual(['First day listing'])
    const previousCatalogue = activeStore.channels

    const next = captureFutureDay(5)
    await next.request(oneId)
    await act(async () => next.requests[0]!.result.resolve([next.loadedAnswer('One.uk', 'Second day listing')]))
    expect(next.titles(oneId)).toEqual(['Second day listing'])
    expect(first.titles(oneId)).toEqual(['First day listing'])
    expect(activeStore.channels === previousCatalogue).toBe(true)
  })

  it('rebuilds the channel catalogue when the same Guide id resolves to a changed channel identity', async () => {
    await mount('/sources')
    const first = captureFutureDay(4)
    await first.request(oneId)
    await act(async () => first.requests[0]!.result.resolve([first.loadedAnswer('One.uk', 'First day listing', 'One.uk (original)')]))
    const previousCatalogue = activeStore.channels
    expect(activeStore.guideMatch(activeStore.findChannel(oneId)!)).toMatchObject({ state: 'matched', channel: 'One.uk (original)' })
    expect(first.titles(oneId)).toEqual(['First day listing'])

    const next = captureFutureDay(5)
    await next.request(oneId)
    await act(async () => next.requests[0]!.result.resolve([next.loadedAnswer('One.uk', 'Second day listing', 'One.uk (updated)')]))

    expect(activeStore.channels).not.toBe(previousCatalogue)
    expect(activeStore.guideMatch(activeStore.findChannel(oneId)!)).toMatchObject({ state: 'matched', channel: 'One.uk (updated)' })
    expect(first.titles(oneId)).toEqual(['First day listing'])
    expect(next.titles(oneId)).toEqual(['Second day listing'])
  })
})

describe('Live TV with a guide', () => {
  it('keeps deep-link focus available but lets Guide search produce and clear a true no-match state', async () => {
    const channel = channelId('tvg:one')
    await mount('/live?guideDay=0&focusChannel=' + encodeURIComponent(channel))
    expect(document.getElementById('guide-row-' + channel)).not.toBeNull()
    expect(document.querySelectorAll('.guide-row')).toHaveLength(3)

    const filter = document.querySelector<HTMLInputElement>('[aria-label="Filter channels or programmes"]')!
    await act(async () => filter.focus())
    await typeInto(filter, 'no-such-guide-result')
    expect(document.querySelectorAll('.guide-row')).toHaveLength(0)
    expect(document.querySelector('.live-empty-state')?.textContent ?? document.body.textContent).toContain('No matching channels')
    expect(document.activeElement).toBe(filter)
    expect(new URLSearchParams(locationKey.split('?')[1]).get('focusChannel')).toBe(channel)

    await typeInto(filter, '')
    expect(document.querySelectorAll('.guide-row')).toHaveLength(3)
    expect(document.getElementById('guide-row-' + channel)).not.toBeNull()
    expect(document.activeElement).toBe(filter)
    expect(new URLSearchParams(locationKey.split('?')[1]).get('focusChannel')).toBe(channel)
  })

  it('keeps the coarse-pointer favourite visible and outside the tuning button before the first tap', async () => {
    vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(5)
    expect(window.matchMedia('(pointer: coarse)').matches).toBe(true)
    expect(window.matchMedia('(max-width: 640px)').matches).toBe(false)
    const style = document.createElement('style')
    style.textContent = readFileSync('src/screens/LiveTV.css', 'utf8')
    document.head.append(style)
    try {
      await mount('/live')
      const id = channelId('tvg:one')
      const row = document.getElementById('guide-row-' + id)!
      const heart = row.querySelector<HTMLButtonElement>('.fav-btn')!
      expect(heart.parentElement).toBe(row.querySelector('.guide-channel-tune')?.parentElement)
      expect(heart.getAttribute('aria-pressed')).toBe('false')
      const css = getComputedStyle(heart)
      expect(css.opacity).toBe('1')
      expect(css.position).toBe('static')
      expect(css.minWidth).toBe('44px')
      expect(css.minHeight).toBe('44px')
      await click(heart)
      expect(heart.getAttribute('aria-pressed')).toBe('true')
      expect(JSON.parse(localStorage.getItem('kinora.library.v2')!).favourites).toEqual([`channel:${id}`])
      expect(native.openStream).not.toHaveBeenCalled()
    } finally {
      style.remove()
    }
  })

  it('projects local favourites onto the exact current merged primary without writing another alias or tuning', async () => {
    const second = {...playlist,id:'pl-mirror',name:'Mirror lineup'}
    const firstId = channelId('tvg:one'), secondId='pl-mirror~tvg_3a_one'
    const original = JSON.stringify({favourites:[`channel:${firstId}`]})
    localStorage.setItem('kinora.library.v2',original)
    localStorage.setItem('kinora.userPreferences.v1.default',JSON.stringify({version:1,hiddenItems:[]}))
    for (const [sources,primary] of [[[second,playlist],secondId],[[playlist,second],firstId],[[second,playlist],secondId]] as const) {
      native.loadSources.mockResolvedValue({sources:[...sources],guides:[],mappings:[],notice:null})
      await mount('/live?group=Favourites')
      expect(activeStore.channels.find(c=>c.memberIds?.includes(firstId))?.id).toBe(primary)
      const visible = document.getElementById(`guide-row-${primary}`)!
      expect(visible).not.toBeNull()
      expect(document.querySelectorAll('.guide-row')).toHaveLength(1)
      const heart=visible.querySelector<HTMLButtonElement>('.fav-btn')!
      expect(heart.getAttribute('aria-pressed')).toBe('true')
      expect(heart.disabled).toBe(primary!==firstId)
      if (primary!==firstId) {
        await click(heart)
        await click(document.querySelector('[aria-label="Edit favourites"]')!)
        const choice=document.querySelector<HTMLInputElement>('input[data-favourite-choice="'+primary+'"]')!
        expect(choice.checked).toBe(true)
        expect(choice.disabled).toBe(true)
        await click(choice)
        await click(button('Done'))
      } else {
        await click(heart)
        expect(JSON.parse(localStorage.getItem('kinora.library.v2')!).favourites).toEqual([])
        await navigate('/live?group=All')
        await click(document.getElementById('guide-row-'+primary)!.querySelector('.fav-btn')!)
      }
      expect(JSON.parse(localStorage.getItem('kinora.library.v2')!).favourites).toEqual([`channel:${firstId}`])
      expect(native.openStream).not.toHaveBeenCalled()
      await unmount()
    }
    // A raw hidden ref follows the merged row only for read-only presentation.
    localStorage.setItem('kinora.userPreferences.v1.default',JSON.stringify({version:1,hiddenItems:[`channel:${firstId}`]}))
    native.loadSources.mockResolvedValue({sources:[second,playlist],guides:[],mappings:[],notice:null})
    await mount('/live?group=Favourites')
    expect(document.querySelectorAll('.guide-row')).toHaveLength(0)
    expect(native.openStream).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem('kinora.library.v2')!).favourites).toEqual([`channel:${firstId}`])
  })
  it.each([1,4])('retries both failed later days in order only if the confirmed first day has fewer than four items (%s)',async(count)=>{
    const primary=new Date(now);primary.setHours(0,0,0,0);primary.setDate(primary.getDate()+1)
    const following=new Date(primary);following.setDate(following.getDate()+1)
    const primaryDay=primary.getTime(),followingDay=following.getTime()
    const current=listings['one.uk']!.programmes[1]!
    current.stop=primaryDay+MIN
    listings['one.uk']!.programmes=[listings['one.uk']!.programmes[0]!,current,
      show('Following recovered',0,0,{start:followingDay+MIN,stop:followingDay+20*MIN})]
    const sourceAnswer=answerWith(p=>p.title),held=deferred<GuideAnswer[]>()
    let retrying=false
    native.guideProgrammes.mockImplementation((queries:GuideQuery[],from:number,to:number)=>{
      if(from===primaryDay)return retrying?held.promise:Promise.reject(new Error('Authored first-day refusal'))
      if(from===followingDay&&!retrying)return Promise.reject(new Error('Authored second-day refusal'))
      return sourceAnswer(queries,from,to)
    })
    const channel=channelId('tvg:one'),id=`${channel}@${now-30*MIN}`
    await mount('/live?guideDay=0&group=News&focusChannel='+encodeURIComponent(channel)+'&programme='+encodeURIComponent(id))
    const later=()=>document.querySelector('.panel-inner .later')
    expect(document.querySelector('.panel-title')?.textContent).toBe('Current Show')
    expect(native.guideProgrammes.mock.calls.some(([,from])=>from===followingDay)).toBe(true)
    expect(later()?.textContent).toContain('Could not check all later listings')
    const before=native.guideProgrammes.mock.calls.length
    retrying=true
    await click([...later()!.querySelectorAll('button')].find(b=>b.textContent==='Retry later listings')!)
    expect(native.guideProgrammes.mock.calls.slice(before).filter(([,from])=>from===followingDay)).toHaveLength(0)
    expect(later()?.textContent).toContain('Checking later listings')
    const recovered=Array.from({length:count},(_,i)=>show('First confirmed '+i,0,0,{channel:'One.uk',start:primaryDay+(2+i*20)*MIN,stop:primaryDay+(22+i*20)*MIN}))
    await act(async()=>held.resolve([{guide:savedGuide.id,loaded:true,matches:[{id:'One.uk',channel:'One.uk'}],programmes:recovered}]))
    await settle()
    const followingCalls=native.guideProgrammes.mock.calls.slice(before).filter(([,from])=>from===followingDay)
    expect(followingCalls).toHaveLength(count<4?1:0)
    if(count<4){
      expect(followingCalls[0]?.[0]).toEqual([{guide:savedGuide.id,ids:['One.uk']}])
      expect(later()?.textContent).toContain('Following recovered')
    }else expect(later()?.textContent).not.toContain('Following recovered')
    expect(later()?.textContent).toContain('First confirmed 0')
    expect(later()?.textContent).not.toContain('Checking later listings')
  })

  it('retains confirmed following-day rows while a failed primary day retry is held',async()=>{
    const primary=new Date(now);primary.setHours(0,0,0,0);primary.setDate(primary.getDate()+1)
    const following=new Date(primary);following.setDate(following.getDate()+1)
    const primaryDay=primary.getTime(),followingDay=following.getTime()
    const current=listings['one.uk']!.programmes[1]!
    current.stop=primaryDay+MIN
    listings['one.uk']!.programmes=[listings['one.uk']!.programmes[0]!,current,
      show('Following already confirmed',0,0,{start:followingDay+MIN,stop:followingDay+20*MIN})]
    const sourceAnswer=answerWith(p=>p.title),held=deferred<GuideAnswer[]>()
    let retrying=false
    native.guideProgrammes.mockImplementation((queries:GuideQuery[],from:number,to:number)=>{
      if(from===primaryDay)return retrying?held.promise:Promise.reject(new Error('Authored first-day refusal'))
      return sourceAnswer(queries,from,to)
    })
    const channel=channelId('tvg:one'),id=`${channel}@${now-30*MIN}`
    await mount('/live?guideDay=0&group=News&focusChannel='+encodeURIComponent(channel)+'&programme='+encodeURIComponent(id))
    const later=()=>document.querySelector('.panel-inner .later')
    expect(later()?.textContent).toContain('Following already confirmed')
    expect(later()?.textContent).toContain('Could not check all later listings')
    retrying=true
    const before=native.guideProgrammes.mock.calls.length
    await click([...later()!.querySelectorAll('button')].find(b=>b.textContent==='Retry later listings')!)
    expect(later()?.textContent).toContain('Following already confirmed')
    expect(later()?.textContent).toContain('Checking later listings')
    await act(async()=>held.resolve([{guide:savedGuide.id,loaded:true,matches:[{id:'One.uk',channel:'One.uk'}],programmes:[
      show('First day recovered',0,0,{channel:'One.uk',start:primaryDay+2*MIN,stop:primaryDay+20*MIN})
    ]}]))
    await settle()
    expect(later()?.textContent).toContain('First day recovered')
    expect(later()?.textContent).toContain('Following already confirmed')
    expect(native.guideProgrammes.mock.calls.slice(before).filter(([,from])=>from===followingDay)).toHaveLength(0)
  })

  it('shows rejected later Guide reads and retries the exact failed day while retaining ready listings',async()=>{
    const tomorrow=new Date(now)
    tomorrow.setHours(0,0,0,0);tomorrow.setDate(tomorrow.getDate()+1)
    const day=tomorrow.getTime()
    listings['one.uk']!.programmes.push(show('Recovered tomorrow listing',0,0,{start:day+MIN,stop:day+30*MIN}))
    const answer=answerWith(p=>p.title)
    let refused=true
    native.guideProgrammes.mockImplementation((queries:GuideQuery[],from:number,to:number)=>{
      if(from===day&&refused)return Promise.reject(new Error('Authored capacity refusal'))
      return answer(queries,from,to)
    })
    const channel=channelId('tvg:one')
    const id=`${channel}@${now-30*MIN}`
    await mount('/live?guideDay=0&group=News&focusChannel='+encodeURIComponent(channel)+'&programme='+encodeURIComponent(id))
    expect(document.querySelector('.panel-title')?.textContent).toBe('Current Show')
    const later=()=>document.querySelector('.panel-inner .later')
    expect(later()?.textContent).toContain('Next Show')
    expect(later()?.textContent).toContain('Could not check all later listings')
    expect(later()?.textContent).not.toContain('Recovered tomorrow listing')
    const before=native.guideProgrammes.mock.calls.length
    refused=false
    const retry=[...later()!.querySelectorAll('button')].find(b=>b.textContent==='Retry later listings')!
    await click(retry)
    expect(native.guideProgrammes.mock.calls.slice(before).some(([queries,from])=>from===day&&queries.some((q:GuideQuery)=>q.ids.includes('One.uk')))).toBe(true)
    expect(later()?.textContent).toContain('Next Show')
    expect(later()?.textContent).toContain('Recovered tomorrow listing')
    expect(later()?.textContent).not.toContain('Could not check all later listings')
  })

  it('retires the old airing when a new Guide link cannot resolve its owner', async () => {
    const channel = channelId('tvg:one')
    const at = now - 30 * MIN
    const route = (id: string, start: number) => '/live?' + new URLSearchParams({
      guideDay: '0', focusChannel: id, programme: id + '@' + start,
    })
    const original = route(channel, at)
    await mount(original)
    expect(document.querySelector('.panel-title')?.textContent).toBe('Current Show')
    expect(button('Watch Channel One')).toBeTruthy()
    for (const next of [route(channelId('tvg:gone'), at), route(channel, at + MIN), route('pl-removed~one', at)]) {
      await navigate(next)
      expect.soft(document.querySelector('.panel-title')?.textContent).toBeUndefined()
      expect.soft(Boolean(button('Watch Channel One'))).toBe(false)
      expect.soft(Boolean(button('Record Now'))).toBe(false)
      await navigate(original)
      expect(document.querySelector('.panel-title')?.textContent).toBe('Current Show')
    }
    expect(native.openStream).not.toHaveBeenCalled()
    expect(native.dvrStartRecording).not.toHaveBeenCalled()
  })

  it('routes a single upcoming search hit to its own Guide details instead of the live channel', async () => {
    await mount('/search?q=Next+Show')
    const hit = document.querySelector<HTMLAnchorElement>('[aria-labelledby="group-tv"] a[data-result]')!
    const target = new URLSearchParams(hit.search)
    expect(target.has('channel')).toBe(false)
    expect(target.get('programme')).toBe(channelId('tvg:one') + '@' + (now + 30 * MIN))
    await click(hit)
    expect(document.querySelector('.panel-title')?.textContent).toBe('Next Show')
    expect(native.openStream).not.toHaveBeenCalled()
  })

  it('opens the exact later airing from Guide search without starting the current stream', async () => {
    const channel = channelId('tvg:one')
    listings['one.uk']!.programmes.push(
      show('Harbour Bulletin', 90, 120, { subtitle: 'Early edition' }),
      show('Harbour Bulletin', 120, 150, { subtitle: 'Late edition' }),
    )
    await mount('/search?q=Harbour+Bulletin')
    const hits = [...document.querySelectorAll<HTMLAnchorElement>('[aria-labelledby="group-tv"] a[data-result]')]
    expect(hits).toHaveLength(2)
    expect(hits[0]!.href).not.toBe(hits[1]!.href)
    await click(hits[1]!)
    const params = new URLSearchParams(locationKey.split('?')[1])
    expect(params.get('focusChannel')).toBe(channel)
    expect(params.get('programme')).toBe(channel + '@' + (now + 120 * MIN))
    expect(params.has('channel')).toBe(false)
    expect(document.querySelector('.panel-title')?.textContent).toContain('Harbour Bulletin')
    expect(document.querySelector('dialog.sheet[open]')?.textContent).toContain('Late edition')
    expect(native.openStream).not.toHaveBeenCalled()
    expect(native.dvrStartRecording).not.toHaveBeenCalled()
    for (const secret of SECRETS) expect(locationKey).not.toContain(secret)
  })

  it.each(['Back to guide', 'Close'])('drops only a dismissed Guide programme from a direct link via %s', async (label) => {
    const channel = channelId('tvg:one')
    const id = `${channel}@${now - 30 * MIN}`
    const scoped = '/live?guideDay=0&group=News&q=Channel&focusChannel=' + encodeURIComponent(channel)
    const exact = scoped + '&programme=' + encodeURIComponent(id)
    await mount(exact)
    expect(document.querySelector('.panel-title')?.textContent).toBe('Current Show')
    const details = document.querySelector('dialog.sheet')!
    const action = [...details.querySelectorAll('button')].find((b) => label === 'Close'
      ? b.getAttribute('aria-label') === 'Close' : b.textContent?.trim() === label)
    expect(action).toBeTruthy()
    await click(action!)
    const closedLocation = locationKey
    const params = new URLSearchParams(closedLocation.split('?')[1])
    expect(params.has('programme')).toBe(false)
    expect(params.get('guideDay')).toBe('0')
    expect(params.get('group')).toBe('News')
    expect(params.get('q')).toBe('Channel')
    expect(params.get('focusChannel')).toBe(channel)

    await unmount()
    await mount(closedLocation)
    expect(document.querySelector('.panel-title')).toBeNull()
    await navigate(exact)
    expect(document.querySelector('.panel-title')?.textContent).toBe('Current Show')
  })

  it('returns to Guide tools when a direct-linked programme is not in the visible lineup', async () => {
    const channel = channelId('tvg:one')
    const id = `${channel}@${now - 30 * MIN}`
    await mount('/live?group=Favourites&focusChannel=' + encodeURIComponent(channel) + '&programme=' + encodeURIComponent(id))
    expect(document.querySelector('.guide-row')).toBeNull()
    expect(document.querySelector('.panel-title')?.textContent).toBe('Current Show')
    await click(button('Back to guide'))
    await act(async () => { await new Promise<void>((resolve) => requestAnimationFrame(() => resolve())) })
    expect(document.activeElement).toBe(document.querySelector('[aria-label="Live TV tools"]'))
  })

  it('moves real programme focus before keyboard activation without claiming toolbar keys', async () => {
    await mount('/live')
    const nextProgramme = Array.from(row('Channel One').querySelectorAll<HTMLButtonElement>('.prog')).find((item) => item.textContent?.includes('Next Show'))!
    const current = Array.from(row('Channel One').querySelectorAll<HTMLButtonElement>('.prog')).find((item) => item.textContent?.includes('Current Show'))!
    const arrow = (target: HTMLElement) => act(async () => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    })
    await act(async () => current.focus())
    expect(document.activeElement).toBe(current)
    await arrow(current)
    expect(document.activeElement).toBe(nextProgramme)
    expect(nextProgramme.tabIndex).toBe(0)
    expect(current.tabIndex).toBe(-1)
    expect(nextProgramme.hasAttribute('data-tv-focused')).toBe(false)
    expect(document.querySelector('dialog[open][data-input-scope="live-guide-programme"]')).toBeNull()
    expect(new URLSearchParams(locationKey.split('?')[1]).has('programme')).toBe(false)
    expect(native.openStream).not.toHaveBeenCalled()
    // The DOM fixture does not simulate Enter's default button click; activate the actual focused button.
    await click(document.activeElement!)
    expect(new URLSearchParams(locationKey.split('?')[1]).get('programme')).toBe(nextProgramme.dataset.pid)
    expect(document.querySelector('dialog.guide-programme-preview[open] .panel-title')?.textContent).toBe('Next Show')
    expect(button('More details')).toBeTruthy()
    await click(button('Back to guide'))
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))) })
    expect(document.activeElement).toBe(nextProgramme)
    const filter = document.querySelector<HTMLInputElement>('[aria-label="Filter channels or programmes"]')!
    await act(async () => filter.focus())
    await arrow(filter)
    expect(document.activeElement).toBe(filter)
  })

  it.each(['remote', 'gamepad'] as const)('routes the mapped %s D-pad and Select to the next Guide programme', async (source) => {
    await mount('/live')
    const cells = Array.from(row('Channel One').querySelectorAll<HTMLButtonElement>('.prog'))
    const current = cells.find((item) => item.textContent?.includes('Current Show'))!
    const nextProgramme = cells.find((item) => item.textContent?.includes('Next Show'))!
    await act(async () => current.focus())
    await act(async () => {
      expect(executeInputAction('right', { source, trusted: true })).toBe(true)
    })
    expect(document.activeElement).toBe(nextProgramme)
    expect(nextProgramme.getAttribute('data-tv-focused')).toBe('true')
    await act(async () => {
      expect(executeInputAction('select', { source, trusted: true })).toBe(true)
    })
    await settle()
    expect(new URLSearchParams(locationKey.split('?')[1]).get('programme')).toBe(nextProgramme.dataset.pid)
    expect(document.querySelector('dialog.guide-programme-preview[open]')).not.toBeNull()
    expect(button('More details')).toBeTruthy()
    expect(native.openStream).not.toHaveBeenCalled()
  })

  function seedDeepReminder() {
    const channels = Array.from({ length: 132 }, (_, i) => ({
      ...entry(`tvg:reminder-${i}`, `reminder-${i}`, `Reminder channel ${i}`), chno: i + 1,
    }))
    native.loadSources.mockResolvedValue({ ...loaded(), sources: [{ ...playlist, channels }] })
    native.fetchPlaylist.mockResolvedValue({ ...fresh, channels })
    const selectedDay = new Date(now).setHours(0, 0, 0, 0) + 2 * 24 * 60 * MIN
    const targeted = 'reminder-109'
    const title = 'The Saved Future Broadcast'
    const programme = show(title, (selectedDay - now) / MIN, (selectedDay - now) / MIN + 24 * 60)
    listings = { [targeted]: { id: targeted, programmes: [programme] } }
    const id = `${channelId('tvg:reminder-109')}@${programme.start}`
    return { id, selectedDay, targeted, title }
  }

  it('shows a newly saved XMLTV reminder under Reminders on its selected date', async () => {
    const { id, title } = seedDeepReminder()
    await mount('/live?guideDay=2')
    const guide = document.querySelector<HTMLDivElement>('.guide-scroll')!
    Object.defineProperties(guide, { clientHeight: { value: 640 }, clientWidth: { value: 1280 } })
    await act(async () => {
      guide.scrollTop = 106 * Number.parseInt(guide.style.getPropertyValue('--row-h'), 10)
      guide.dispatchEvent(new Event('scroll'))
    })
    await settle()
    const getProgramme = () => Array.from(document.querySelectorAll<HTMLElement>('button.prog[data-pid]')).find((p) => p.dataset.pid === id)
    expect(getProgramme()?.textContent).toContain(title)
    await click(getProgramme()!)
    await click(button('More details'))
    await click(button('Remind me'))
    expect(activeStore.library.reminders).toContain(id)
    expect(JSON.parse(localStorage.getItem('kinora.library.v2') ?? '{}').reminders).toContain(id)
    await click(button('Back to guide'))
    await click(document.querySelector('[aria-label="Open Category Drawer"]')!)
    await click([...document.querySelectorAll('.category-item-btn')].find((el) => el.textContent?.includes('Reminders'))!)
    expect(locationKey).toContain('guideDay=2')
    expect(getProgramme()?.getAttribute('aria-label') ?? '').toContain('reminder set')
    expect(document.querySelectorAll('.guide-row')).toHaveLength(1)
  })

  it('reloads only the deep saved XMLTV reminder rows for the selected date and the active profile', async () => {
    const { id, selectedDay, targeted, title } = seedDeepReminder()
    localStorage.setItem('kinora.library.v2', JSON.stringify({ reminders: [id] }))
    const releaseListings = deferred<void>()
    const getAnswer = answerWith((p) => p.title)
    native.guideProgrammes.mockImplementation(async (queries: GuideQuery[], from: number, to: number) => {
      if (from === selectedDay && queries.some((q) => q.ids.includes(targeted))) await releaseListings.promise
      return getAnswer(queries, from, to)
    })
    await mount('/live?group=Reminders&guideDay=2')
    expect(document.querySelector('.guide-row')?.textContent ?? '').toContain('Reminder channel 109')
    expect(text()).not.toContain('No programme reminders set')
    await act(async () => releaseListings.resolve(undefined))
    await settle()
    expect(document.querySelector('.guide-row')?.textContent ?? '').toContain(title)
    expect(document.querySelector('.guide-row .prog')?.getAttribute('aria-label')).toContain('reminder set')
    const calls = native.guideProgrammes.mock.calls as [GuideQuery[], number, number][]
    expect(calls.some(([queries, from]) => from === selectedDay && queries.some((q) => q.ids.includes(targeted)))).toBe(true)
    for (const [queries] of calls) {
      const ids = queries.flatMap((q) => q.ids)
      expect(ids.length).toBeLessThanOrEqual(100)
      expect(ids.every((key) => key === targeted || Number(key.split('-').at(-1)) < 100)).toBe(true)
    }

    await click(document.querySelector('[aria-label="Previous day"]')!)
    expect(locationKey).toContain('guideDay=1')
    expect(document.querySelector('.guide-row')).toBeNull()
    expect(text()).toContain('No programme reminders for this day')
    expect(activeStore.library.reminders).toContain(id)

    await unmount()
    native.loadSources.mockResolvedValue({ ...loaded(), sources: [] })
    await mount('/live?group=Reminders&guideDay=2')
    expect(text()).toContain('Saved reminder channels unavailable')
    expect(activeStore.library.reminders).toContain(id)
    expect(document.querySelector('.guide-row')).toBeNull()
    await unmount()
    seedDeepReminder()
    const user = { avatarColor: '#123abc', avatarIcon: 'user', isKids: false, createdAt: now }
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([{ ...user, id: 'default', name: 'Owner' }, { ...user, id: 'guest', name: 'Guest' }]))
    localStorage.setItem('kinora.active_profile.v1', 'guest')
    await mount('/live?group=Reminders&guideDay=2', true)
    expect(activeStore.library.reminders).toEqual([])
    expect(text()).toContain('No programme reminders set')
    expect(document.querySelector('.guide-row')).toBeNull()
  })

  it('keeps the deep Guide Source Order viewport anchored when listings arrive', async () => {
    const total = 1010
    const channels = Array.from({ length: total }, (_, i) => ({
      ...entry(`tvg:deep-${i}`, `deep-${i}`, `Fixture ${String((i + 11) % total).padStart(4, '0')}`), chno: total - i,
    }))
    const duplicate = { ...channels[0]!, key: 'tvg:replica-of-first', streamUrl: 'https://backup.example/1.m3u8' }
    const restored = [...channels, duplicate]
    native.loadSources.mockResolvedValue({ ...loaded(), sources: [{ ...playlist, channels: restored }] })
    native.fetchPlaylist.mockResolvedValue({ ...fresh, channels: restored })
    const release = deferred<void>()
    const getAnswer = answerWith((p) => p.title)
    const midnight = new Date(now).setHours(0, 0, 0, 0)
    const dayStartMins = (midnight - now) / MIN
    listings = Object.fromEntries(channels.flatMap(({ tvgId }, i) => {
      const id = tvgId!
      return i < 100 || (i >= 400 && i < 600)
        ? [[id, { id, programmes: [show(`Programme ${i}.`, dayStartMins, dayStartMins + 1440)] }]]
        : []
    }))
    native.guideProgrammes.mockImplementation(async (queries: GuideQuery[], from: number, to: number) => {
      if (queries.some((q) => q.ids.includes('deep-500'))) await release.promise
      return getAnswer(queries, from, to)
    })

    await mount('/live')
    const guide = document.querySelector<HTMLDivElement>('.guide-scroll')!
    Object.defineProperties(guide, { clientHeight: { value: 640 }, clientWidth: { value: 1280 } })
    const guideRow = (index: number) => document.querySelector(`.guide-row[aria-rowindex="${index + 2}"]`)
    const scrollToRow = async (index: number) => {
      await act(async () => {
        guide.scrollTop = index * Number.parseInt(guide.style.getPropertyValue('--row-h'), 10)
        guide.dispatchEvent(new Event('scroll'))
      })
      await settle()
    }
    const idAt = (index: number) => guideRow(index)?.id
    const guideId = (index: number) => `guide-row-${channelId(`tvg:deep-${index}`)}`
    await scrollToRow(500)
    expect(idAt(500)).toBe(guideId(500))
    expect(guideRow(500)?.textContent).not.toContain('Programme 500.')
    await act(async () => release.resolve(undefined))
    await settle()
    expect(idAt(500)).toBe(guideId(500))
    expect(guideRow(500)?.textContent).toContain('Programme 500.')
    expect(idAt(499)).toBe(guideId(499))
    expect(document.querySelector('.guide-inner')?.getAttribute('aria-rowcount')).toBe(String(total + 1))
    expect(activeStore.findChannel(channelId('tvg:replica-of-first'))?.id).toBe(channelId('tvg:deep-0'))

    await scrollToRow(0)
    await click(document.querySelector('[aria-label="Open channel filters"]')!)
    const sort = document.querySelector<HTMLSelectElement>('[aria-label="Sort channels"]')!
    async function choose(value: string) {
      await act(async () => {
        sort.value = value
        sort.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await settle()
    }
    expect(idAt(0)).toBe(guideId(0))
    await choose('number')
    expect(idAt(0)).toBe(guideId(1009))
    await choose('name-asc')
    expect(idAt(0)).toBe(guideId(999))
    await choose('default')
    expect(idAt(0)).toBe(guideId(0))
  })

  it('loads matching listings across both sides of a virtual page boundary for each guide day', async () => {
    const channels = Array.from({ length: 310 }, (_, i) => ({
      ...entry(`tvg:lineup-${i}`, `lineup-${i}`, `Lineup ${i}`), chno: i + 1,
    }))
    native.loadSources.mockResolvedValue({ ...loaded(), sources: [{ ...playlist, channels }] })
    native.fetchPlaylist.mockResolvedValue({ ...fresh, channels })
    const lineupRow = (index: number) => document.getElementById(`guide-row-${channelId(`tvg:lineup-${index}`)}`)
    const midnight = new Date(now).setHours(0, 0, 0, 0)
    const dayStartMins = (midnight - now) / MIN
    listings = Object.fromEntries(channels.map((channel, i) => {
      const id = channel.tvgId!
      return [id, { id, programmes: [
        show(`Today listing ${i}.`, dayStartMins, dayStartMins + 1440),
        show(`Tomorrow listing ${i}.`, dayStartMins + 1440, dayStartMins + 2880),
      ] }]
    }))
    await mount('/live')
    expect(lineupRow(0)?.textContent ?? '').toContain('Today listing 0.')
    const guide = document.querySelector<HTMLDivElement>('.guide-scroll')!
    // Keep the genuine zero-height test fixture until we explicitly measure it
    // below: a large Guide must not create a transient 100-row calendar.
    expect(guide.clientHeight).toBe(0)
    const rowHeight = Number.parseInt(guide.style.getPropertyValue('--row-h'), 10)
    const provisionalRows = Math.ceil((window.innerHeight || 768) / rowHeight) + 16
    expect(guide.querySelector('[role="grid"]')?.getAttribute('aria-rowcount')).toBe('311')
    expect(guide.querySelectorAll('.guide-row')).toHaveLength(provisionalRows)
    expect(lineupRow(100)).toBeNull()
    Object.defineProperties(guide, { clientHeight: { value: 640 }, clientWidth: { value: 1280 } })
    const scrollToRow = async (index: number) => {
      await act(async () => {
        guide.scrollTop = index * Number.parseInt(guide.style.getPropertyValue('--row-h'), 10)
        guide.dispatchEvent(new Event('scroll'))
      })
      await settle()
    }
    await scrollToRow(97)
    expect(lineupRow(100)).toBeTruthy()
    expect(lineupRow(99)?.textContent).toContain('Today listing 99.')
    expect(lineupRow(100)?.textContent).toContain('Today listing 100.')
    expect(lineupRow(100)?.textContent).not.toContain('Tomorrow listing')
    expect(document.querySelectorAll('.guide-row').length).toBeLessThan(40)

    await click(document.querySelector('[aria-label="Next day"]')!)
    expect(lineupRow(100)?.textContent).toContain('Tomorrow listing 100.')
    expect(lineupRow(100)?.textContent).not.toContain('Today listing')
    await scrollToRow(195)
    expect(lineupRow(200)?.textContent).toContain('Tomorrow listing 200.')
    await scrollToRow(97)
    await click(document.querySelector('[aria-label="Previous day"]')!)
    expect(lineupRow(100)?.textContent).toContain('Today listing 100.')
    expect(lineupRow(100)?.textContent).not.toContain('Tomorrow listing')

    const calls = native.guideProgrammes.mock.calls as [GuideQuery[], number, number][]
    expect(calls.length).toBeLessThanOrEqual(10)
    for (const [queries] of calls) {
      const ids = queries.flatMap((q) => q.ids)
      expect(ids.length).toBeLessThanOrEqual(100)
      expect(ids.every((id) => Number(id.split('-').at(-1)) < 300)).toBe(true)
    }
  })

  it('requests today and tomorrow for every shown Channel card, including the paged tail', async () => {
    const channels = Array.from({ length: 245 }, (_, i) => ({
      ...entry(`tvg:cards-${i}`, `cards-${i}`, `Schedule Channel ${String(i).padStart(3, '0')}`), chno: i + 1,
    }))
    native.loadSources.mockResolvedValue({ ...loaded(), sources: [{ ...playlist, channels }] })
    native.fetchPlaylist.mockResolvedValue({ ...fresh, channels })
    listings = Object.fromEntries(channels.map((c, i) => [c.tvgId!, { id: c.tvgId!, programmes: [
      show(`Current Schedule ${i}`, -10, 10),
      show(`Next Schedule ${i}`, 10, 20),
    ] }]))
    const calls = () => native.guideProgrammes.mock.calls as [GuideQuery[], number, number][]
    const today = new Date(now).setHours(0, 0, 0, 0)
    const tomorrow = new Date(now).setHours(24, 0, 0, 0)
    // Dedicated test-local layout receipt; the suite Navigator publishes
    // during render and is not a committed owner for this readiness assertion.
    let committed: {fixture: GuideFixture; store: ReturnType<typeof useStore>} | null = null
    function PageProbe({fixture}: {fixture: GuideFixture}) {
      const store = useStore()
      useLayoutEffect(() => {
        const receipt = {fixture, store}
        committed = receipt
        return () => { if (committed === receipt) committed = null }
      }, [fixture, store])
      return null
    }
    // Wait for the actual committed per-member readiness from both days, not
    // a fixed number of no-op React acts. Retain the same maximum ten extra
    // flushes, never proceed with pending/unavailable/failed receipts.
    const assertFixtureCurrent = (fixture: GuideFixture) => {
      if (root !== fixture.root || host !== fixture.host || !fixture.host.isConnected ||
          (committed !== null && committed.fixture !== fixture)) {
        throw new Error('Paged Guide fixture retired before readiness/action.')
      }
    }
    const pageReady = (count: number, fixture: GuideFixture) => {
      assertFixtureCurrent(fixture)
      const receipt = committed
      if (!receipt) return false
      const store = receipt.store
      // Paged requests admit the new tail last. Test that tail first so
      // pending flushes do not repeatedly walk the previously settled prefix.
      // A successful receipt still verifies every current card.
      for (let index = count - 1; index >= 0; index--) {
        const id = channelId(`tvg:cards-${index}`)
        const channel = store.findChannel(id)
        const ready = channel?.id === id && store.guideWindowReadiness(today,channel) === 'ready' &&
          store.guideWindowReadiness(tomorrow,channel) === 'ready'
        assertFixtureCurrent(fixture)
        if (committed !== receipt || !ready) return false
      }
      return true
    }
    const settlePage = (count: number) => async (fixture: GuideFixture) => {
      let ready = pageReady(count,fixture)
      for (let remaining = 10; !ready && remaining > 0; remaining--) {
        assertFixtureCurrent(fixture)
        await act(async () => {
          assertFixtureCurrent(fixture)
          await Promise.resolve()
          assertFixtureCurrent(fixture)
        })
        assertFixtureCurrent(fixture)
        ready = pageReady(count,fixture)
      }
      // Use the successful synchronous scan of this same committed receipt,
      // rather than repeating every checked owner before the assertion.
      assertFixtureCurrent(fixture)
      expect(ready, `all ${count} exact card owners settled for both days`).toBe(true)
    }
    const fixture = await mount('/live?view=channels&guideDay=2', false, false, [], settlePage(120), PageProbe)
    const nextPage = async (count: number) => {
      assertFixtureCurrent(fixture)
      const more = fixture.host.querySelector<HTMLElement>('.live-more')
      expect(more).not.toBeNull()
      await act(async () => {
        assertFixtureCurrent(fixture)
        expect(more!.isConnected && fixture.host.contains(more)).toBe(true)
        more!.click()
      })
      assertFixtureCurrent(fixture)
      await settlePage(count)(fixture)
      assertFixtureCurrent(fixture)
    }
    const verifyPage = (count: number) => {
      assertFixtureCurrent(fixture)
      // One real mounted DOM inventory per page. The old helper walked all
      // cards and queried each wordmark separately for every tail assertion
      // (1,210+ redundant selector walks for the three pages).
      const cards = fixture.host.querySelectorAll<HTMLElement>('.channel-card')
      expect(cards).toHaveLength(count)
      const index = count - 1
      const tail = cards[index]!
      expect(tail.querySelector('.channel-wordmark')?.textContent).toBe(`Schedule Channel ${String(index).padStart(3, '0')}`)
      const rendered = tail.textContent
      expect(rendered).toContain(`Current Schedule ${index}`)
      expect(rendered).toContain(`Next Schedule ${index}`)

      // For each actual day, every admitted card must be covered and no
      // future page ID may appear early. Do not infer coverage from the tail.
      const expected = new Set(Array.from({length:count},(_,id)=>`cards-${id}`))
      const byDay = new Map([[today,new Set<string>()],[tomorrow,new Set<string>()]])
      for (const [queries, from] of calls()) {
        const ids = byDay.get(from)
        expect(ids).toBeDefined()
        for (const query of queries) for (const id of query.ids) ids!.add(id)
      }
      for (const ids of byDay.values()) expect(ids).toEqual(expected)
      assertFixtureCurrent(fixture)
    }
    verifyPage(120)
    await nextPage(240)
    verifyPage(240)
    await nextPage(245)
    verifyPage(245)
    expect(native.openStream).not.toHaveBeenCalled()
    for (const [queries, from] of calls()) {
      expect(queries.flatMap(q => q.ids).length).toBeLessThanOrEqual(100)
      expect([new Date(now).setHours(0, 0, 0, 0), new Date(now).setHours(24, 0, 0, 0)]).toContain(from)
    }
  })

  it('lists real programmes for matched channels, marks only the one airing now, and labels the rest honestly', async () => {
    await mount('/live')
    const one = row('Channel One')
    const current = [...one.querySelectorAll('.prog')].find((p) => p.textContent?.includes('Current Show'))!
    expect(current.className).toContain('is-now')
    expect(current.getAttribute('aria-label')).toContain(', scheduled now')
    const next = [...one.querySelectorAll('.prog')].find((p) => p.textContent?.includes('Next Show'))!
    expect(next.className).not.toContain('is-now')
    expect(next.getAttribute('aria-label')).not.toContain('scheduled now')
    expect([...one.querySelectorAll('.prog')].find((p) => p.textContent?.includes('Earlier Show'))?.className).toContain('is-past')
    expect(document.querySelector('.guide-current-time-note')?.textContent).toMatch(/^Current time /)
    expect(document.querySelector('.guide-now-indicator')?.getAttribute('aria-hidden')).toBe('true')
    expect(row('Gone Channel').textContent).toContain('Not found in its guide; match it in Sources')
    expect(row('No Id Channel').textContent).toContain('No guide id; match it in Sources')
    expect(text()).toContain('Europe/London')
    expect(text()).not.toContain('Now Playing') // nothing is tuned until the user chooses a channel
    for (const s of SECRETS) expect(document.documentElement.outerHTML).not.toContain(s)
  })

  it('moves the Guide date when jumping to tomorrow prime time', async () => {
    await mount('/live')
    await click(document.querySelector('[aria-label="Time jump and timeline zoom"]')!)
    await click(button('Tomorrow Prime Time'))

    const params = new URLSearchParams(locationKey.split('?')[1])
    expect(params.get('guideDay')).toBe('1')
    expect(document.querySelector('[aria-label="Guide day"]')?.textContent).toContain('Tomorrow')
  })

  it.each([
    { scene: '23:10 near midnight', date: Date.UTC(2026, 11, 12, 23, 10), route: '/live', offset: '1', expectedDay: 'Tomorrow' },
    { scene: 'noon while browsing yesterday', date: Date.UTC(2026, 11, 12, 12), route: '/live?guideDay=-1', offset: '0', expectedDay: 'Today' },
  ])('jumps two hours from the current time on the correct day: $scene', async ({ date, route, offset, expectedDay }) => {
    vi.setSystemTime(date)
    await mount(route)
    const trigger = document.querySelector<HTMLButtonElement>('[aria-label="Time jump and timeline zoom"]')!
    await click(trigger)
    await click(button('In 2 hours'))
    expect(new URLSearchParams(locationKey.split('?')[1]).get('guideDay')).toBe(offset)
    expect(document.querySelector('[aria-label="Guide day"]')?.textContent).toContain(expectedDay)
    expect(document.querySelector('.guide-time-popover')).toBeNull()
    expect(native.openStream).not.toHaveBeenCalled()
  })

  it('uses Now to return from a selected day and closes the separate Time panel', async () => {
    await mount('/live?guideDay=1')
    await click(document.querySelector('[aria-label="Time jump and timeline zoom"]')!)
    await click(document.querySelector('[aria-label="Jump to current time"]')!)

    expect(document.querySelector('.guide-time-popover')).toBeNull()
    expect(new URLSearchParams(locationKey.split('?')[1]).get('guideDay')).toBe('0')
  })

  it('exposes the Time panel as a disclosure and closes it when keyboard focus leaves', async () => {
    await mount('/live')
    const trigger = document.querySelector('[aria-label="Time jump and timeline zoom"]')!
    await click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(trigger.getAttribute('aria-controls')!)?.getAttribute('aria-label')).toBe('Timeline controls')

    const lastTimeControl = document.querySelector<HTMLButtonElement>('.live-zoom-seg-btn:last-child')!
    const nextControl = document.querySelector<HTMLButtonElement>('[aria-label="Open channel filters"]')!
    await act(async () => lastTimeControl.focus())
    await act(async () => nextControl.focus())

    expect(document.activeElement).toBe(nextControl)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('.guide-time-popover')).toBeNull()
  })

  it('moves keyboard focus to Guide filters and returns it on Escape without stealing pointer focus', async () => {
    await mount('/live')
    const trigger = document.querySelector<HTMLButtonElement>('[aria-label="Open channel filters"]')!
    const search = document.querySelector<HTMLInputElement>('[aria-label="Filter channels or programmes"]')!
    await act(async () => {
      search.focus()
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    })
    expect(document.activeElement).toBe(search)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const filtersId = trigger.getAttribute('aria-controls')!
    expect(document.getElementById(filtersId)?.getAttribute('aria-label')).toBe('Channel and guide filters')
    await act(async () => {
      trigger.focus()
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    })
    expect(document.getElementById(filtersId)).toBeNull()
    await act(async () => trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })))
    expect(document.getElementById(filtersId)?.contains(document.activeElement)).toBe(true)
    expect(document.activeElement?.tagName).toBe('SELECT')
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    expect(document.getElementById(filtersId)).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it.each([
    ['PageUp', 'Channel One', 'tvg:one'],
    ['PageDown', 'No Id Channel', 'name:abc#1'],
    ['p', 'Channel One', 'tvg:one'],
  ])('keeps %s inside Guide Categories until Escape restores focus', async (key, destination, destId) => {
    native.fetchPlaylist.mockResolvedValueOnce({
      ...fresh,
      channels: fresh.channels.map((channel, index) => ({ ...channel, streamUrl: `https://cdn.example/owned-${index}.m3u8` })),
    })
    await mount('/live')
    const tune = (name: string) => click(row(name).querySelector('.guide-channel-tune')!)
    await tune('Channel One')
    await tune('Gone Channel')
    const active = () => new URLSearchParams(locationKey.split('?')[1]).get('channel')
    expect(active()).toBe(channelId('tvg:gone'))
    const opens = native.openStream.mock.calls.length
    const trigger = document.querySelector<HTMLButtonElement>('[aria-label="Open Category Drawer"]')!
    await act(async () => trigger.focus())
    await click(trigger)
    await vi.waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Search categories and bouquets'))
    const categoryButton = document.querySelector<HTMLButtonElement>('.category-drawer-panel .category-item-btn')!
    await act(async () => categoryButton.focus())
    const send = async (target: Element, name: string) => {
      await act(async () => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })))
      await settle()
    }
    await send(categoryButton, key)
    expect(active()).toBe(channelId('tvg:gone'))
    expect(document.activeElement).toBe(categoryButton)
    expect(native.openStream).toHaveBeenCalledTimes(opens)

    await send(categoryButton, 'Escape')
    expect(document.querySelector('.category-drawer-panel')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    await send(trigger, key)
    expect(active()).toBe(channelId(destId))
    expect(row(destination).querySelector('.guide-channel-tune')?.getAttribute('aria-current')).toBe('true')
    expect(native.openStream.mock.calls.length).toBeGreaterThan(opens)
  })

  it('owns semantic channel actions while Guide Categories is the top overlay', async () => {
    await mount('/live')
    const trigger = document.querySelector<HTMLButtonElement>('[aria-label="Open Category Drawer"]')!
    const dispatch = async (action: string) => {
      const ev = new CustomEvent('kinora:input-action', { cancelable: true, detail: { action, source: 'remote' } })
      await act(async () => window.dispatchEvent(ev))
      return ev.defaultPrevented
    }
    await click(trigger)
    for (const action of ['channelUp', 'channelDown', 'recall']) expect(await dispatch(action)).toBe(true)
    expect(await dispatch('down')).toBe(false)
    await click(document.querySelector('[aria-label="Close categories drawer"]')!)
    for (const action of ['channelUp', 'channelDown', 'recall']) expect(await dispatch(action)).toBe(false)
  })

  it('enters Guide Tools on keyboard activation, moves across groups and restores the exact trigger', async () => {
    await mount('/live')
    const trigger = document.querySelector<HTMLButtonElement>('[aria-label="Live TV tools"]')!
    await act(async () => {
      trigger.focus()
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    })
    const tools = document.getElementById(trigger.getAttribute('aria-controls')!)!
    expect(tools.getAttribute('role')).toBe('menu')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Search guide schedule')
    const last = [...tools.querySelectorAll('[role="menuitem"]')].at(-1)
    expect(last?.textContent).toContain('Manage Channels')
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true })))
    expect(document.activeElement).toBe(last)
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })))
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Search guide schedule')
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
    expect(document.getElementById(tools.id)).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('clears a programme selection when moving to another Guide day', async () => {
    await mount('/live')
    const current = [...row('Channel One').querySelectorAll('.prog')]
      .find((programme) => programme.textContent?.includes('Current Show'))!
    await click(current)
    expect(document.querySelector('dialog[open]')?.textContent).toContain('Current Show')

    await click(document.querySelector('[aria-label="Next day"]')!)

    expect(document.querySelector('dialog[open]')).toBeNull()
    const params = new URLSearchParams(locationKey.split('?')[1])
    expect(params.get('guideDay')).toBe('1')
    expect(params.has('programme')).toBe(false)
  })

  it('shows rejected programme requests separately and retries them without masking missing IDs', async () => {
    await mount('/live')
    const tomorrow = new Date(now)
    tomorrow.setHours(0, 0, 0, 0)
    tomorrow.setDate(tomorrow.getDate() + 1)
    native.guideProgrammes.mockImplementation((queries: GuideQuery[], from: number, to: number) =>
      from > tomorrow.getTime() ? Promise.reject(new Error('synthetic Guide failure')) : answerWith((p) => p.title)(queries, from, to))
    await click(document.querySelector('[aria-label="Next day"]')!)
    await click(document.querySelector('[aria-label="Next day"]')!)

    expect(row('Channel One').textContent).toContain('Guide request failed')
    expect(row('Channel One').querySelector('[aria-label="Retry guide for Channel One"]')).toBeTruthy()
    expect(row('No Id Channel').textContent).toContain('No guide id; match it in Sources')

    native.guideProgrammes.mockImplementation(answerWith((p) => p.title))
    await click(row('Channel One').querySelector('[aria-label="Retry guide for Channel One"]')!)

    expect(row('Channel One').textContent).toContain('No listings in this period')
    expect(row('Channel One').textContent).not.toContain('Guide request failed')
    expect(row('Channel One').querySelector('[aria-label="Retry guide for Channel One"]')).toBeNull()
  })

  it('hides schedule actions while DVR status is unavailable and reports a failed schedule attempt', async () => {
    native.dvrGetConfig.mockRejectedValueOnce(new Error('synthetic DVR status failure'))
    await mount('/live')
    await click([...row('Channel One').querySelectorAll('.prog')].find((cell) => cell.textContent?.includes('Next Show'))!)

    expect(text()).toContain('DVR status unavailable.')
    expect(button('Schedule Recording')).toBeUndefined()
    await click(document.querySelector('[aria-label="Retry DVR status check"]')!)
    expect(button('Schedule Recording')).toBeTruthy()

    native.dvrScheduleRecording.mockRejectedValueOnce(new Error('synthetic schedule failure'))
    await click(button('Schedule Recording'))
    expect(document.querySelector('.panel-actions [role="alert"]')?.textContent).toContain('The recorder could not complete this request.')
    expect(text()).not.toContain('synthetic schedule failure')
    expect(text()).not.toContain('Scheduled recording for "Next Show"')
    expect(native.dvrScheduleRecording).toHaveBeenCalledTimes(1)
    expect(button('Schedule Recording').disabled).toBe(false)
  })

  it.each(['Remind me', 'Schedule Recording', 'Record Now'])('rechecks the exact airing boundary before %s between Guide ticks', async label => {
    const channel = channelId('tvg:one')
    const boundary = now + 1000
    const first = show('Outgoing bulletin', -20, 0, { stop: boundary })
    const next = show('Incoming bulletin', 0, 30, { start: boundary })
    listings['one.uk']!.programmes = [first, next]
    const target = label === 'Record Now' ? first : next
    const id = channel + '@' + target.start
    await mount('/live?' + new URLSearchParams({ focusChannel: channel, programme: id }))
    expect(document.querySelector('.panel-title')?.textContent).toBe(target.title)
    const action = button(label)
    expect(action.disabled).toBe(false)
    vi.setSystemTime(boundary)
    await click(action)
    expect(native.dvrStartRecording.mock.calls.length).toBe(0)
    expect(native.dvrScheduleRecording.mock.calls.length).toBe(0)
    expect(activeStore.library.reminders).not.toContain(id)
    expect(text()).toContain(label === 'Record Now' ? 'This programme has ended.' : 'This programme has started.')
    expect(button(label)).toBeUndefined()
    if (label !== 'Record Now') {
      await click(button('Record Now'))
      expect(native.dvrStartRecording).toHaveBeenCalledTimes(1)
      expect(native.dvrStartRecording.mock.calls[0]!.slice(0, 3)).toEqual([channel, 'Channel One', next.title])
      expect(native.dvrStartRecording.mock.calls[0]![3]).toMatchObject({ programmeId: id, durationSecs: 1799 })
    }
  })

  it('rechecks the start time on Schedule Anyway and leaves the other recording alone', async () => {
    const channel = channelId('tvg:one')
    const boundary = now + 1000
    listings['one.uk']!.programmes = [show('Incoming bulletin', 0, 30, { start: boundary })]
    const other: Recording = {
      id: 'other', channelId: 'other-channel', channelName: 'Other channel', channelLogo: null,
      programmeId: 'other-programme', title: 'Neighbour', description: null,
      startTime: boundary / 1000, endTime: boundary / 1000 + 600, durationSecs: 600,
      paddingStartMins: 0, paddingEndMins: 0, status: 'scheduled', errorMessage: null, filePath: null,
      fileSizeBytes: 0, isProtected: false, seriesRuleId: null, createdAt: now / 1000,
    }
    native.dvrGetRecordings.mockResolvedValue([other])
    await mount('/live?' + new URLSearchParams({ focusChannel: channel, programme: channel + '@' + boundary }))
    await click(button('Schedule Recording'))
    expect(document.querySelector('.guide-overlap-review')?.textContent).toContain('Neighbour')
    expect(native.dvrScheduleRecording.mock.calls.length).toBe(0)
    vi.setSystemTime(boundary)
    await click(button('Schedule Anyway'))
    expect(native.dvrScheduleRecording.mock.calls.length).toBe(0)
    expect(native.dvrCancelRecording.mock.calls.length).toBe(0)
    expect(native.dvrStartRecording.mock.calls.length).toBe(0)
    expect(document.querySelector('.guide-overlap-review')).toBeNull()
    expect(button('Record Now')).toBeTruthy()
  })

  it('measures remaining recording time at activation rather than the last Guide tick', async () => {
    const channel = channelId('tvg:one')
    const id = channel + '@' + (now - 30 * MIN)
    await mount('/live?' + new URLSearchParams({ focusChannel: channel, programme: id }))
    vi.setSystemTime(now + 8000)
    await click(button('Record Now'))
    expect(native.dvrStartRecording).toHaveBeenCalledTimes(1)
    expect(native.dvrStartRecording.mock.calls[0]![3]).toMatchObject({ programmeId: id, durationSecs: 1792 })
  })

  it.each([true, false])('records the live channel with fresh metadata between Player ticks, incoming listing %s', async hasNext => {
    const channel = channelId('tvg:one')
    const boundary = now + 1000
    listings['one.uk']!.programmes = [
      show('Outgoing bulletin', -20, 0, { stop: boundary, desc: 'Stale description' }),
      ...(hasNext ? [show('Incoming bulletin', 0, 30, { start: boundary, desc: 'New description' })] : []),
    ]
    native.isTauri.mockReturnValue(true)
    await mount('/watch/' + encodeURIComponent('channel:' + channel))
    expect(activeStore.programmeAt(activeStore.findChannel(channel)!, now)?.title).toBe('Outgoing bulletin')
    const action = document.querySelector<HTMLButtonElement>('[aria-label="Record live TV"]')!
    expect(action.disabled).toBe(false)
    vi.setSystemTime(boundary)
    await click(action)
    expect(native.dvrStartRecording.mock.calls.length).toBe(1)
    const [owner, name, title, options] = native.dvrStartRecording.mock.calls[0]!
    expect([owner, name]).toEqual([channel, 'Channel One'])
    expect(title).toBe(hasNext ? 'Incoming bulletin' : 'Channel One Live Broadcast')
    expect(options.programmeId).toBe(hasNext ? channel + '@' + boundary : undefined)
    expect(options.description).toBe(hasNext ? 'New description' : undefined)
  })

  it('does not create a Now and Next reminder after the previewed airing starts', async () => {
    const channel = channelId('tvg:one')
    const boundary = now + 1000
    listings['one.uk']!.programmes = [
      show('Outgoing bulletin', -20, 0, { stop: boundary, rating: 'TV-PG', ratingSystem: 'US TV Parental Guidelines' }),
      show('Incoming bulletin', 0, 30, { start: boundary }),
    ]
    await mount('/watch/' + encodeURIComponent('channel:' + channel))
    await click(document.querySelector('[data-testid="dock-hub-btn"]')!)
    expect(document.querySelector('.bh-slot-next')?.textContent).toContain('Incoming bulletin')
    expect(document.querySelector('.bh-slot-now .age-rating-badge')?.textContent).toContain('TV-PG')
    const action = button('Set Reminder')
    expect(action.disabled).toBe(false)
    vi.setSystemTime(boundary)
    await click(action)
    expect(activeStore.library.reminders).not.toContain(channel + '@' + boundary)
    expect(text()).toContain('This programme has started.')
    expect(document.querySelector('.bh-slot-now')?.textContent).toContain('Incoming bulletin')
    expect(document.querySelector('.bh-slot-now .age-rating-badge')).toBeNull()
    expect(button('Set Reminder')).toBeUndefined()
  })

  it('records the preview channel’s current airing across a boundary without tuning away', async () => {
    native.isTauri.mockReturnValue(true)
    const active = channelId('tvg:one')
    const preview = channelId('tvg:gone')
    const boundary = now + 1000
    native.fetchPlaylist.mockResolvedValueOnce({ ...fresh, channels: fresh.channels.map(item =>
      item.key === 'tvg:gone' ? { ...item, streamUrl: 'https://fixture.invalid/other.m3u8' } : item) })
    listings['gone.uk'] = { id: 'Gone.uk', programmes: [
      show('Old preview', -20, 0, { stop: boundary }),
      show('New preview', 0, 30, { start: boundary }),
    ] }
    const path = '/watch/' + encodeURIComponent('channel:' + active)
    await mount(path)
    await click(document.querySelector('[data-testid="dock-hub-btn"]')!)
    await click(document.querySelector('[aria-label="Preview next channel"]')!)
    expect(document.querySelector('.bh-slot-now')?.textContent).toContain('Old preview')
    const record = [...document.querySelectorAll<HTMLButtonElement>('.bh-footer button')].find(el => el.textContent?.trim() === 'Record')!
    vi.setSystemTime(boundary)
    await click(record)
    expect(native.dvrStartRecording.mock.calls.length).toBe(1)
    const [owner, name, title, options] = native.dvrStartRecording.mock.calls[0]!
    expect([owner, name, title, options.programmeId]).toEqual([preview, 'Gone Channel', 'New preview', preview + '@' + boundary])
    expect(locationKey).toBe(path)
  })

  it('keeps Guide and Player recording feedback tied to the requested channel, programme and native outcome', async () => {
    await mount('/live', false, true)
    const task = () => JSON.parse(document.querySelector('[data-recording-tasks]')?.textContent ?? '[]')[0]
    const select = (title: string) => click([...row('Channel One').querySelectorAll('.prog')]
      .find((item) => item.textContent?.includes(title))!)
    const recording = { id: 'authored-test-recording', channelId: channelId('tvg:one') }
    const alert = () => document.querySelector('.panel-actions [role="alert"]')?.textContent
    const held = deferred<Recording>()
    native.dvrScheduleRecording.mockReturnValueOnce(held.promise)
    await select('Next Show')
    await click(button('Schedule Recording'))
    expect(task()).toMatchObject({ name: 'Schedule recording', visibility: 'profile', status: 'running' })
    expect(task()).not.toHaveProperty('progress')
    const [, , , requested, , options] = native.dvrScheduleRecording.mock.calls.at(-1)!
    await act(async () => held.resolve({
      ...recording, programmeId: options.programmeId, startTime: requested + 60, status: 'scheduled',
    } as Recording))
    expect(task()).toMatchObject({ status: 'unconfirmed' })
    expect(alert()).toContain('did not confirm')
    expect(text()).not.toContain('Scheduled recording for "Next Show"')
    native.dvrScheduleRecording.mockResolvedValueOnce({
      ...recording, programmeId: options.programmeId, startTime: requested, status: 'failed',
    } as Recording)
    await click(button('Schedule Recording'))
    expect(task()).toMatchObject({ status: 'failed' })
    expect(alert()).toContain('capture failure')
    native.dvrScheduleRecording.mockResolvedValueOnce({
      ...recording, programmeId: options.programmeId, startTime: requested, status: 'scheduled',
    } as Recording)
    await click(button('Schedule Recording'))
    expect(task()).toMatchObject({ status: 'completed', result: 'Recording scheduled.' })
    expect(alert()).toBeUndefined()

    await select('Current Show')
    native.dvrStartRecording.mockImplementationOnce(async (_channel, _name, _title, opts) => ({
      ...recording, programmeId: opts.programmeId, status: 'failed',
    } as Recording))
    await click(button('Record Now'))
    expect(task()).toMatchObject({ name: 'Start recording', status: 'failed' })
    expect(alert()).toContain('capture failure')
    expect(text()).not.toContain('Recording "Current Show" on Channel One')

    native.isTauri.mockReturnValue(true)
    await navigate('/watch/' + encodeURIComponent('channel:' + recording.channelId))
    const record = document.querySelector('[data-testid="player-record-btn"]')
    expect(record).not.toBeNull()
    native.dvrStartRecording.mockImplementationOnce(async (_channel, _name, _title, opts) => ({
      ...recording, channelId: 'unrelated-channel', programmeId: opts.programmeId, status: 'recording',
    } as Recording))
    await click(record!)
    expect(task()).toMatchObject({ name: 'Start recording', status: 'unconfirmed' })
    expect(text()).not.toContain('Started recording "Current Show"')
  })

  it('keeps Guide recording actions available when only disk telemetry fails to load', async () => {
    native.dvrGetStorageInfo.mockRejectedValueOnce(new Error('synthetic disk telemetry failure'))
    await mount('/live')
    await click([...row('Channel One').querySelectorAll('.prog')].find((cell) => cell.textContent?.includes('Next Show'))!)
    expect(activeStore.dvrAvailability).toBe('available')
    expect(activeStore.dvrStorageInfo).toBeNull()
    expect(button('Schedule Recording')).toBeTruthy()
    expect(text()).not.toContain('DVR status unavailable.')
  })

  it('keeps a pending recording request and its failure scoped to the originating programme', async () => {
    await mount('/live')
    const select = (title: string) => click([...row('Channel One').querySelectorAll('.prog')]
      .find((item) => item.textContent?.includes(title))!)
    const pending = deferred<Recording>()
    native.dvrScheduleRecording.mockReturnValueOnce(pending.promise)
    await select('Next Show')
    await click(button('Schedule Recording'))
    expect(button('Schedule Recording').disabled).toBe(true)
    await select('Current Show')
    expect(button('Record Now').disabled).toBe(false)
    await act(async () => { pending.reject(new Error('Next Show fixture failure')) })
    expect(document.querySelector('.panel-actions [role="alert"]')).toBeNull()
    expect(text()).not.toContain('Next Show fixture failure')
    await select('Next Show')
    expect(document.querySelector('.panel-actions [role="alert"]')).toBeNull()
    expect(text()).not.toContain('Next Show fixture failure')
    expect(text()).not.toContain('Scheduled recording for "Next Show"')
    expect(native.dvrScheduleRecording).toHaveBeenCalledTimes(1)
    expect(native.dvrStartRecording).not.toHaveBeenCalled()
    expect(button('Schedule Recording').disabled).toBe(false)
  })

  it('projects a saved bouquet, refuses unqualified local bulk hiding and retires a hidden selected programme', async () => {
    const second={...playlist,id:'pl-mirror',name:'Mirror lineup'}
    const firstId=channelId('tvg:one'), primary='pl-mirror~tvg_3a_one'
    const bouquet=JSON.stringify({version:1,hiddenCategories:[],categoryOrder:[],bouquets:[
      {id:'fixture',name:'Fixture bouquet',channelIds:[firstId],createdAt:1,updatedAt:1}
    ]})
    localStorage.setItem('kinora.bouquets.v1.default',bouquet)
    localStorage.setItem('kinora.userPreferences.v1.default',JSON.stringify({version:1,hiddenItems:[]}))
    native.loadSources.mockResolvedValue({sources:[second,playlist],guides:[{...savedGuide,playlists:[second.id,playlist.id]}],mappings:[],notice:null})
    await mount('/live?group=bouquet%3Afixture')
    expect(document.querySelectorAll('.guide-row')).toHaveLength(1)
    const visible=document.getElementById('guide-row-'+primary)!
    expect(visible).not.toBeNull()
    expect(localStorage.getItem('kinora.bouquets.v1.default')).toBe(bouquet)
    await click(document.querySelector('[aria-label="Live TV tools"]')!)
    await click(button('Manage Channels'))
    await click(document.querySelector('[aria-label="Select all visible channels"]')!)
    const hide=[...document.querySelectorAll<HTMLButtonElement>('.live-manage-bar button')].find(b=>b.textContent?.trim()==='Hide')!
    expect(hide.disabled).toBe(true)
    await click(hide)
    expect(activeStore.userPreferences.preferences.hiddenItems).toEqual([])
    await click(document.querySelector('[aria-label="Live TV tools"]')!)
    await click(button('Done Managing Channels'))
    const programme=[...visible.querySelectorAll<HTMLButtonElement>('.prog')].find(p=>p.textContent?.includes('Current Show'))!
    await click(programme)
    expect(document.querySelector('.panel-title')?.textContent).toBe('Current Show')
    await act(async()=>{expect(activeStore.userPreferences.hideItem(`channel:${firstId}`)).toBe(true)})
    await settle()
    expect(document.querySelector('.panel-title')).toBeNull()
    expect(new URLSearchParams(locationKey.split('?')[1]).has('programme')).toBe(false)
    expect(native.openStream).not.toHaveBeenCalled()
    expect(localStorage.getItem('kinora.bouquets.v1.default')).toBe(bouquet)
  })

  it('refuses a retired local channel context while keeping the already active decoder unchanged', async () => {
    installContextMenuLayoutFixture()
    const second={...playlist,id:'pl-mirror',name:'Mirror lineup'}
    const firstId=channelId('tvg:one'), primary='pl-mirror~tvg_3a_one'
    localStorage.setItem('kinora.library.v2',JSON.stringify({favourites:[`channel:${firstId}`]}))
    localStorage.setItem('kinora.userPreferences.v1.default',JSON.stringify({version:1,hiddenItems:[]}))
    native.loadSources.mockResolvedValue({sources:[second,playlist],guides:[],mappings:[],notice:null})
    await mount('/live')
    const current=document.getElementById('guide-row-'+primary)!
    expect(current).not.toBeNull()
    await click(current.querySelector('.guide-channel-tune')!)
    const video=document.querySelector<HTMLVideoElement>('.player-video')!
    Object.defineProperty(video,'paused',{configurable:true,get:()=>false})
    await act(async()=>{video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing'))})
    const decoder=video.currentSrc
    expect(decoder).toContain('blob:https://fixture.invalid/guide-')
    const opened=native.openStream.mock.calls.length,closed=native.closeStream.mock.calls.length
    await act(async()=>current.querySelector('.guide-channel')!.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:40,clientY:40})))
    const favourite=document.querySelector<HTMLButtonElement>('[data-menu-item-id="favourite"]')!
    const oldPlay=document.querySelector<HTMLButtonElement>('[data-menu-item-id="play"]')!
    expect(favourite.disabled).toBe(true)
    expect(favourite.textContent).toContain('another or multiple channel sources')
    await click(favourite)
    expect(JSON.parse(localStorage.getItem('kinora.library.v2')!).favourites).toEqual([`channel:${firstId}`])
    await act(async()=>{
      expect(activeStore.userPreferences.hideItem(`channel:${firstId}`)).toBe(true)
      // Invoke the still-mounted old action before React commits new visibility.
      oldPlay.click()
    })
    await settle()
    expect(document.getElementById('guide-row-'+primary)).toBeNull()
    expect(document.querySelector('[data-menu-item-id="play"]')).toBeNull()
    await click(oldPlay)
    expect(native.openStream).toHaveBeenCalledTimes(opened)
    expect(native.closeStream).toHaveBeenCalledTimes(closed)
    expect(video.currentSrc).toBe(decoder)
    expect(JSON.parse(localStorage.getItem('kinora.library.v2')!).favourites).toEqual([`channel:${firstId}`])
  })

  it('keeps delayed decoding at channel scope instead of claiming the scheduled programme', async () => {
    await mount('/live')
    await click(row('Channel One').querySelector('.guide-channel-tune')!)
    const video = document.querySelector<HTMLVideoElement>('.player-video')!
    // The authored playing/timeupdate events represent a running native media element.
    Object.defineProperty(video,'paused',{configurable:true,get:()=>false})
    Object.defineProperty(video, 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 120 } })
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 119 })
    const current = () => [...row('Channel One').querySelectorAll<HTMLElement>('.prog')]
      .find((programme) => programme.textContent?.includes('Current Show'))!
    const refreshTime = () => act(async () => { video.dispatchEvent(new Event('timeupdate')) })
    await act(async () => { expect(video.currentSrc).toContain('blob:https://fixture.invalid/guide-');video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing')) })
    await refreshTime()
    expect(current().getAttribute('aria-label')).toContain('currently playing')
    await click(current())
    video.currentTime = 90
    await refreshTime()
    expect(current().getAttribute('aria-label')).toContain('scheduled now')
    expect(current().getAttribute('aria-label')).not.toContain('currently playing')
    expect(current().getAttribute('aria-selected')).toBe('true')
    expect(current().classList.contains('is-playing')).toBe(false)
    expect(row('Channel One').querySelector('.guide-channel-tune')?.getAttribute('aria-label')).toContain('watching delayed playback')

    video.currentTime = 119
    await refreshTime()
    expect(current().getAttribute('aria-label')).toContain('currently playing')
    expect(current().getAttribute('aria-selected')).toBe('true')
  })

  it('keeps selected, scheduled-now, and actually-playing states distinct when tuning another channel', async () => {
    const otherStream = 'https://cdn.example/live/2.m3u8?token=STREAMTOKEN'
    native.fetchPlaylist.mockResolvedValueOnce({
      ...fresh,
      channels: fresh.channels.map((channel) => channel.key === 'tvg:gone' ? { ...channel, streamUrl: otherStream } : channel),
    })
    native.openStream.mockResolvedValueOnce({ url: `kstream://localhost/${'2'.repeat(32)}`, session: 2 })
      .mockResolvedValueOnce({ url: `kstream://localhost/${'3'.repeat(32)}`, session: 3 })
    await mount('/live')
    const currentProgramme = () => [...row('Channel One').querySelectorAll<HTMLElement>('.prog')]
      .find((programme) => programme.textContent?.includes('Current Show'))!

    expect(currentProgramme().className).toContain('is-now')
    expect(currentProgramme().className).not.toContain('is-selected')
    expect(currentProgramme().className).not.toContain('is-playing')
    expect(currentProgramme().getAttribute('aria-label')).toContain('scheduled now')
    expect(currentProgramme().getAttribute('aria-label')).not.toContain('currently playing')

    await click(currentProgramme())
    expect(currentProgramme().getAttribute('aria-selected')).toBe('true')
    expect(currentProgramme().className).toContain('is-selected')
    expect(currentProgramme().className).not.toContain('is-playing')

    await click(button('Watch Channel One'))
    const video = document.querySelector<HTMLVideoElement>('.player-video')!
    let paused=false
    Object.defineProperty(video,'paused',{configurable:true,get:()=>paused})
    await act(async () => { expect(video.currentSrc).toContain('blob:https://fixture.invalid/guide-');video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing')) })
    expect(currentProgramme().className).toContain('is-now')
    expect(currentProgramme().className).not.toContain('is-playing')
    expect(currentProgramme().getAttribute('aria-label')).not.toContain('currently playing')
    expect(row('Channel One').querySelector('.guide-channel-tune')?.getAttribute('aria-label')).toContain('now watching')
    Object.defineProperty(video, 'seekable', { configurable: true, value: { length: 1, start: () => 0, end: () => 120 } })
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 119 })
    await act(async () => video.dispatchEvent(new Event('timeupdate')))
    expect(currentProgramme().className).toContain('is-playing')
    expect(currentProgramme().className).not.toContain('is-selected')
    expect(currentProgramme().getAttribute('aria-label')).toContain('currently playing')

    await act(async () => video.dispatchEvent(new Event('waiting')))
    expect(currentProgramme().className).not.toContain('is-playing')
    expect(currentProgramme().className).toContain('is-buffering')
    expect(currentProgramme().getAttribute('aria-label')).toContain('playback buffering')
    // Recovery must advance past the owned stall sample (119s), not rewind to 1s.
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 119.5 })
    await act(async () => video.dispatchEvent(new Event('timeupdate')))
    await act(async () => { expect(video.currentSrc).toContain('blob:https://fixture.invalid/guide-');video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing')) })
    expect(currentProgramme().className).toContain('is-playing')
    paused=true
    await act(async () => video.dispatchEvent(new Event('pause')))
    expect(currentProgramme().className).not.toContain('is-playing')
    expect(currentProgramme().className).toContain('is-paused')
    expect(currentProgramme().getAttribute('aria-label')).toContain('playback paused')
    paused=false
    await act(async () => { expect(video.currentSrc).toContain('blob:https://fixture.invalid/guide-');video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing')) })

    const otherTuneButton = [...row('Gone Channel').querySelectorAll<HTMLButtonElement>('.guide-channel-tune')][0]!
    await click(otherTuneButton)
    await act(async () => { expect(video.currentSrc).toContain('blob:https://fixture.invalid/guide-');video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing')) })
    expect(row('Channel One').className).not.toContain('is-playing')
    expect(currentProgramme().className).toContain('is-now')
    expect(currentProgramme().className).not.toContain('is-playing')
    expect(currentProgramme().getAttribute('aria-label')).not.toContain('currently playing')
    expect(row('Gone Channel').className).toContain('is-playing')
    expect(native.openStream).toHaveBeenCalledWith(STREAM)
    expect(native.openStream).toHaveBeenCalledWith(otherStream)
  })

  it('states when the catch-up window is unknown and lets the user try the advertised adapter', async () => {
    native.fetchPlaylist.mockResolvedValueOnce({
      ...fresh,
      channels: fresh.channels.map((channel) => channel.key === 'tvg:one'
        ? { ...channel, catchup: 'default', catchupSource: '?start=${start}' }
        : channel),
    })
    await mount('/live')
    const earlier = [...row('Channel One').querySelectorAll<HTMLElement>('.prog')]
      .find((programme) => programme.textContent?.includes('Earlier Show'))!

    expect(earlier.getAttribute('aria-label')).toContain('catch-up window not reported by source')
    const unknown = earlier.querySelector('.prog-catchup-indicator.is-unknown')
    expect(unknown?.getAttribute('aria-hidden')).toBe('true')
    expect(unknown?.querySelector('svg')?.classList.contains('tabler-icon-info-circle')).toBe(true)
    expect(earlier.querySelector('.prog-catchup-indicator.is-available')).toBeNull()
    await click(earlier)
    expect([...document.querySelectorAll('a')].some((link) => link.textContent?.includes('Try Catch-up'))).toBe(false)
    await click(button('More details'))
    expect(text()).toContain('Catch-up window not reported by source')
    expect([...document.querySelectorAll('a')].some((link) => link.textContent?.includes('Try Catch-up'))).toBe(true)
    expect([...document.querySelectorAll('a')].some((link) => link.textContent?.includes('Watch on Catch-up'))).toBe(false)
    expect(text()).not.toContain('7 days available')
  })

  it('uses a separate replay glyph for a programme with a reported catch-up window', async () => {
    native.fetchPlaylist.mockResolvedValueOnce({
      ...fresh,
      channels: fresh.channels.map((channel) => channel.key === 'tvg:one'
        ? { ...channel, catchup: 'default', catchupSource: '?start=${start}', catchupDays: 1 }
        : channel),
    })
    await mount('/live')
    const earlier = [...row('Channel One').querySelectorAll<HTMLElement>('.prog')]
      .find((programme) => programme.textContent?.includes('Earlier Show'))!
    expect(earlier.getAttribute('aria-label')).toContain('catch-up available')
    const available = earlier.querySelector('.prog-catchup-indicator.is-available')
    expect(available?.getAttribute('aria-hidden')).toBe('true')
    expect(available?.querySelector('svg')?.classList.contains('tabler-icon-history')).toBe(true)
    await click(earlier)
    expect([...document.querySelectorAll('a')].some((link) => link.textContent?.includes('Watch on Catch-up'))).toBe(true)
    expect([...document.querySelectorAll('a')].some((link) => link.textContent?.includes('Try Catch-up'))).toBe(false)
  })

  it('offers Start Over for an in-progress programme with an active archive route', async () => {
    native.fetchPlaylist.mockResolvedValueOnce({
      ...fresh,
      channels: fresh.channels.map((channel) => channel.key === 'tvg:one'
        ? { ...channel, catchup: 'default', catchupSource: '?start=${start}&duration=${duration}', catchupDays: 1 }
        : channel),
    })
    await mount('/live')
    await click([...row('Channel One').querySelectorAll<HTMLElement>('.prog')]
      .find((programme) => programme.textContent?.includes('Current Show'))!)
    await click(button('More details'))

    expect(text()).toContain('Start Over available')
    expect([...document.querySelectorAll<HTMLAnchorElement>('a')].some((link) => link.textContent?.includes('Start Over'))).toBe(true)
  })

  it('keeps a failed recording visible in programme detail with a route to its diagnostics', async () => {
    await mount('/live')
    const channel = activeStore.findChannel(channelId('tvg:one'))!
    const day = new Date(now)
    day.setHours(0, 0, 0, 0)
    const programme = activeStore.schedule(channel, day.getTime()).find((item) => item.title === 'Earlier Show')!
    const failed: Recording = {
      id: 'rec-failed-fixture', channelId: channel.id, channelName: channel.name, channelLogo: null,
      programmeId: programme.id, title: programme.title, description: null,
      startTime: Math.floor(programme.start / 1000), endTime: Math.floor(programme.stop / 1000),
      durationSecs: 3600, paddingStartMins: 0, paddingEndMins: 0,
      status: 'failed', errorMessage: 'Fixture recording failure', filePath: null, fileSizeBytes: 0,
      isProtected: false, seriesRuleId: null, createdAt: Math.floor(now / 1000),
    }
    native.dvrGetRecordings.mockResolvedValueOnce([failed])
    await act(async () => activeStore.refreshDvrState())
    await click([...row('Channel One').querySelectorAll('.prog')].find((cell) => cell.textContent?.includes('Earlier Show'))!)
    await click(button('More details'))

    expect(text()).toContain('Recording failed: Fixture recording failure')
    expect([...document.querySelectorAll('a')].some((link) =>
      link.textContent?.includes('View recording diagnostics') &&
      link.getAttribute('href') === `/recordings?diagnostic=${encodeURIComponent(failed.id)}`,
    )).toBe(true)
  })

  function savedBulletin(): Recording {
    const start = (now + 30 * MIN) / 1000
    return {
      id: 'saved-bulletin', channelId: channelId('tvg:one'), channelName: 'Channel One', channelLogo: null,
      programmeId: null, title: 'News Brief', description: null, startTime: start, endTime: start + 60,
      durationSecs: 60, paddingStartMins: 0, paddingEndMins: 0, status: 'scheduled', errorMessage: null,
      filePath: null, fileSizeBytes: 0, isProtected: false, seriesRuleId: null, createdAt: now / 1000,
    }
  }

  it.each(['adjacent repeat', 'replacement title', 'ambiguous schedules', 'duplicate programme owners'])(
    'never offers another recording for cancellation (%s)', async (scenario) => {
      const saved = savedBulletin()
      const start = now + (scenario === 'adjacent repeat' ? 31 : 30) * MIN
      const title = scenario === 'replacement title' ? 'Weather report' : saved.title
      listings['one.uk']!.programmes = [
        show('Current Show', -30, 30),
        ...(scenario === 'adjacent repeat' ? [show(saved.title, 30, 31)] : []),
        show(title, (start - now) / MIN, 90),
      ]
      const ambiguous = scenario === 'ambiguous schedules' || scenario === 'duplicate programme owners'
      const owner = scenario === 'duplicate programme owners' ? { ...saved, programmeId: saved.channelId + '@' + start } : saved
      const rows = ambiguous ? [owner, { ...owner, id: 'other-bulletin' }] : [owner]
      native.dvrGetRecordings.mockResolvedValue(rows)
      native.dvrCancelRecording.mockResolvedValueOnce({ ...saved, status: 'cancelled' })
      await mount('/live')
      const cell = [...row('Channel One').querySelectorAll<HTMLElement>('button.prog[data-pid]')]
        .find(el => el.dataset.pid === saved.channelId + '@' + start)!
      expect(cell.getAttribute('aria-label')).toContain(title)
      const label = cell.getAttribute('aria-label')
      await click(cell)
      const cancel = button('Cancel Recording')
      if (cancel) await click(cancel)
      expect(native.dvrCancelRecording.mock.calls.map(([target]) => target.id)).toEqual([])
      expect(cancel).toBeUndefined()
      expect(label).not.toContain('recording scheduled')
      if (ambiguous) {
        expect(button('Schedule Recording')).toBeUndefined()
        const review = document.querySelector('a[href="/recordings"]')!
        expect(review.textContent).toContain('Review recordings')
        await click(review)
        expect(locationKey).toBe('/recordings')
        expect(document.querySelectorAll('.recording-card')).toHaveLength(2)
      } else {
        expect(button('Schedule Recording')).toBeTruthy()
      }
    },
  )

  it('keeps the saved schedule cancellable in Recordings after removing its source', async () => {
    const saved = savedBulletin()
    const programmeId = saved.channelId + '@' + saved.startTime * 1000
    const scheduled = { ...saved, programmeId, scheduledCapture: true }
    listings['one.uk']!.programmes = [show('Current Show', -30, 30), show(saved.title, 30, 31)]
    native.dvrGetRecordings.mockResolvedValue([scheduled])
    const owner = { id: 'default', name: 'Owner', avatarColor: '#123abc', avatarIcon: 'user', isKids: false, createdAt: now }
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([owner]))
    localStorage.setItem('kinora.active_profile.v1', owner.id)
    localStorage.setItem('kinora.notifications.v1', '[]')
    localStorage.setItem('kinora.library.v2', JSON.stringify({ reminders: [programmeId] }))
    await mount('/live', true, true)
    expect(row('Channel One')).toBeTruthy()
    expect(activeStore.library.reminders).toContain(programmeId)
    const reminders = () => document.querySelector('.header-notif-btn')?.getAttribute('aria-label')
    expect(reminders()).toBe('Notifications and reminders, 1 unread')
    let result!: ReturnType<typeof activeStore.removePlaylist>
    await act(async () => { result = activeStore.removePlaylist(playlist.id) })
    await settle()
    expect(await result).toBe('saved')
    expect(activeStore.findChannel(saved.channelId)).toBeUndefined()
    expect(reminders()).toBe('Notifications and reminders, 0 unread')
    expect(lastState().sources).toHaveLength(0)
    expect(native.dvrCancelRecording).not.toHaveBeenCalled()
    await navigate('/live?group=Reminders')
    expect(document.querySelector('.guide-row')).toBeNull()
    expect(button('Cancel Recording')).toBeUndefined()
    native.isTauri.mockReturnValue(true)
    await navigate('/recordings')
    await click(button('Scheduled'))
    const card = () => document.querySelector('[data-testid="recording-card-saved-bulletin"]')
    expect(card()?.textContent).toContain(saved.title)
    const cancel = [...card()!.querySelectorAll('button')].find(el => el.textContent?.trim() === 'Cancel')!
    const cancelled = { ...scheduled, status: 'cancelled' as const }
    native.dvrGetRecordings.mockResolvedValueOnce([scheduled]).mockResolvedValue([cancelled])
    native.dvrCancelRecording.mockResolvedValueOnce(cancelled)
    await click(cancel)
    expect(native.dvrCancelRecording).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      id: saved.id, channelId: saved.channelId, programmeId, startTime: saved.startTime, scheduledCapture: true,
    }))
    expect(card()).toBeNull()
    await click(button('Failed / Cancelled'))
    expect(card()?.textContent).toContain(saved.title)
  })

  it('shows or cancels only a recording belonging to the selected channel and programme', async () => {
    await mount('/live')
    const channel = activeStore.findChannel(channelId('tvg:one'))!
    const other = { id: channelId('tvg:two'), name: 'Channel Two' }
    const day = new Date(now)
    day.setHours(0, 0, 0, 0)
    const p = activeStore.schedule(channel, day.getTime()).find((item) => item.title === 'Next Show')!
    const scheduled: Recording = {
      id: 'another-channel-same-id', channelId: other.id, channelName: other.name, channelLogo: null,
      programmeId: p.id, title: p.title, description: null,
      startTime: Math.floor(p.start / 1000), endTime: Math.floor(p.stop / 1000),
      durationSecs: 3600, paddingStartMins: 0, paddingEndMins: 0, status: 'scheduled',
      errorMessage: null, filePath: null, fileSizeBytes: 0, isProtected: false, seriesRuleId: null,
      createdAt: Math.floor(now / 1000),
    }
    const differentProgramme = { ...scheduled, id: 'different-programme', programmeId: 'other-episode', channelId: channel.id }
    const own = { ...scheduled, id: 'correct-channel', channelId: channel.id, channelName: channel.name }
    const cell = [...row('Channel One').querySelectorAll('.prog')].find((item) => item.textContent?.includes('Next Show'))!
    native.dvrGetRecordings.mockResolvedValueOnce([scheduled, differentProgramme])
    await act(async () => activeStore.refreshDvrState())
    await click(cell)
    expect(cell.getAttribute('aria-label')).not.toContain('recording scheduled')
    expect(button('Schedule Recording')).toBeTruthy()
    expect(button('Cancel Recording')).toBeUndefined()

    const legacy = { ...own, id: 'legacy-channel', programmeId: null }
    native.dvrGetRecordings.mockResolvedValueOnce([legacy, scheduled, own])
    await act(async () => activeStore.refreshDvrState())
    expect(activeStore.getRecordingForProgramme(p, channel.id)?.id).toBe(own.id)
    expect(button('Cancel Recording')).toBeTruthy()

    native.dvrCancelRecording.mockResolvedValueOnce({ ...own, status: 'cancelled' })
    native.dvrGetRecordings.mockResolvedValueOnce([legacy, scheduled, own])
      .mockResolvedValueOnce([legacy, {...own,status:'cancelled'}])
    await click(button('Cancel Recording'))
    expect(native.dvrCancelRecording).toHaveBeenCalledExactlyOnceWith({
      id: own.id, channelId: own.channelId, programmeId: own.programmeId,
      startTime: own.startTime, endTime: own.endTime, createdAt: own.createdAt,
      paddingStartMins: own.paddingStartMins, paddingEndMins: own.paddingEndMins,
      seriesRuleId: own.seriesRuleId, scheduledCapture: own.scheduledCapture ?? null,
    })
    expect(activeStore.getRecordingForProgramme(p, channel.id)?.id).toBe(legacy.id)
  })

  it('holds an unconfirmed capture request across surfaces until an explicit checked read admits a new action', async () => {
    const recording: Recording = {
      id:'shared-review',channelId:'source-owned',channelName:'Authored',channelLogo:null,programmeId:'same',title:'Authored',description:null,
      startTime:1800000000,endTime:1800003600,durationSecs:15,paddingStartMins:0,paddingEndMins:0,
      scheduledCapture:true,captureStartedAt:1800000000,status:'recording',errorMessage:null,
      filePath:'/fixture/playlist.m3u8',fileSizeBytes:100,isProtected:false,seriesRuleId:null,createdAt:1799999999,
    }
    const complete = {...recording,status:'completed' as const}
    native.dvrGetRecordings.mockResolvedValue([recording])
    await mount('/live')
    native.dvrStopRecording.mockResolvedValueOnce(complete)
    native.dvrGetRecordings.mockResolvedValueOnce([recording]).mockRejectedValueOnce(new Error('authored read refusal'))
    await act(async()=>{ await activeStore.changeRecordingCapture(recording,'stop') })
    expect(activeStore.recordingCaptureReviewIds.has(recording.id)).toBe(true)
    expect(native.dvrStopRecording).toHaveBeenCalledOnce()
    await act(async()=>{
      await expect(activeStore.changeRecordingCapture(recording,'stop')).rejects.toThrow('Check the current recording state')
      await expect(activeStore.protectRecording(recording.id,true)).rejects.toThrow('Check the current recording state')
    })
    expect(native.dvrStopRecording).toHaveBeenCalledOnce()
    // Native read returns a pending failed projection, not a committed end.
    native.dvrGetRecordings.mockResolvedValueOnce([{...recording,status:'failed',finishPending:true,durationSecs:0}])
    await act(async()=>{ expect(await activeStore.reviewRecordingCapture(recording,'stop')).toMatchObject({retry:false,resolved:false}) })
    expect(activeStore.recordingCaptureReviewIds.has(recording.id)).toBe(true)
    await act(async()=>{
      await expect(activeStore.changeRecordingCapture(recording,'stop')).rejects.toThrow('Check the current recording state')
      await expect(activeStore.startRecording(recording.channelId,recording.channelName,recording.title)).rejects.toThrow('Check the previous recording state')
      await expect(activeStore.scheduleRecording(recording.channelId,recording.channelName,recording.title,recording.startTime,recording.endTime)).rejects.toThrow('Check the previous recording state')
    })
    expect(native.dvrStopRecording).toHaveBeenCalledOnce()
    expect(native.dvrStartRecording).not.toHaveBeenCalled()
    expect(native.dvrScheduleRecording).not.toHaveBeenCalled()
    await act(async()=>{ expect(await activeStore.reviewRecordingCapture(recording,'stop')).toMatchObject({retry:true}) })
    expect(activeStore.recordingCaptureReviewIds.has(recording.id)).toBe(false)
    expect(native.dvrStopRecording).toHaveBeenCalledOnce()
    native.dvrGetRecordings.mockResolvedValueOnce([recording]).mockResolvedValueOnce([complete])
    native.dvrStopRecording.mockResolvedValueOnce(complete)
    await act(async()=>{await activeStore.changeRecordingCapture(recording,'stop')})
    expect(native.dvrStopRecording).toHaveBeenCalledTimes(2)
    expect(native.dvrStopRecording).toHaveBeenLastCalledWith({
      schedule: {id:recording.id, channelId:recording.channelId, programmeId:recording.programmeId,
        startTime:recording.startTime,endTime:recording.endTime,paddingStartMins:0,paddingEndMins:0,
        seriesRuleId:null,createdAt:recording.createdAt,scheduledCapture:true},
      captureStartedAt:recording.captureStartedAt,
    })
    expect(activeStore.recordingCaptureReviewIds.has(recording.id)).toBe(false)
  })

  it('does not dispatch typed DVR stop after the admitted profile retired during held preflight', async () => {
    const user = {avatarColor:'#123abc',avatarIcon:'user',isKids:false,createdAt:now}
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{...user,id:'default',name:'Owner'},{...user,id:'guest',name:'Guest',createdAt:now+1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    const recording: Recording = {
      id:'held-preflight',channelId:'source-owned',channelName:'Authored',channelLogo:null,programmeId:'one',title:'Authored',description:null,
      startTime:1800000000,endTime:1800003600,durationSecs:15,paddingStartMins:0,paddingEndMins:0,
      status:'recording',errorMessage:null,filePath:'/fixture/playlist.m3u8',fileSizeBytes:100,isProtected:false,seriesRuleId:null,createdAt:1799999999,
    }
    native.dvrGetRecordings.mockResolvedValue([recording])
    await mount('/live',true)
    const held = deferred<Recording[]>()
    native.dvrGetRecordings.mockReturnValueOnce(held.promise)
    let request!: Promise<unknown>
    await act(async()=>{request=activeStore.changeRecordingCapture(recording,'stop').catch(error=>error)})
    await click(document.querySelector('[data-recording-owner-cycle]')!)
    await act(async()=>{held.resolve([recording]);await request})
    expect(await request).toBeInstanceOf(Error)
    expect(native.dvrStopRecording).not.toHaveBeenCalled()
  })

  it('refuses DVR capture dispatch if a profile restoration lease starts during held preflight', async () => {
    const user={avatarColor:'#123abc',avatarIcon:'user',isKids:false,createdAt:now}
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{...user,id:'default',name:'Owner'}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    const recording: Recording={id:'lease-held',channelId:'source-owned',channelName:'Authored',channelLogo:null,programmeId:'one',title:'Authored',description:null,
      startTime:1800000000,endTime:1800003600,durationSecs:15,paddingStartMins:0,paddingEndMins:0,status:'recording',
      errorMessage:null,filePath:'/fixture/playlist.m3u8',fileSizeBytes:100,isProtected:false,seriesRuleId:null,createdAt:1799999999}
    native.dvrGetRecordings.mockResolvedValue([recording])
    await mount('/live',true)
    const held=deferred<Recording[]>()
    native.dvrGetRecordings.mockReturnValueOnce(held.promise)
    let pending!:Promise<unknown>
    await act(async()=>{pending=activeStore.changeRecordingCapture(recording,'stop').catch(error=>error)})
    const lease=acquireRecordingRestore?.()
    expect(lease).toBeTruthy()
    try {
      await act(async()=>{held.resolve([recording]);await pending})
      expect(await pending).toBeInstanceOf(Error)
      expect(native.dvrStopRecording).not.toHaveBeenCalled()
      await act(async()=>{
        await expect(activeStore.startRecording(recording.channelId,recording.channelName,recording.title)).rejects.toThrow('owner is no longer current')
        await expect(activeStore.scheduleRecording(recording.channelId,recording.channelName,recording.title,recording.startTime,recording.endTime)).rejects.toThrow('owner is no longer current')
      })
      expect(native.dvrStartRecording).not.toHaveBeenCalled()
      expect(native.dvrScheduleRecording).not.toHaveBeenCalled()
    } finally {lease?.release()}
  })

  it('uses actual DVR status on both sides of the broadcast window, including padding', async () => {
    await mount('/live')
    const channel = activeStore.findChannel(channelId('tvg:one'))!
    const day = new Date(now)
    day.setHours(0, 0, 0, 0)
    const names = ['Earlier Show', 'Current Show', 'Next Show']
    const fixture = names.map((title): Recording => {
      const p = activeStore.schedule(channel, day.getTime()).find((item) => item.title === title)!
      return {
        id: 'recording-' + title, channelId: channel.id, channelName: channel.name, channelLogo: null,
        programmeId: p.id, title, description: null,
        startTime: Math.floor(p.start / 1000), endTime: Math.floor(p.stop / 1000), durationSecs: 3600,
        paddingStartMins: 35, paddingEndMins: 35, status: title === 'Current Show' ? 'scheduled' : 'recording',
        errorMessage: null, filePath: null, fileSizeBytes: 0, isProtected: false, seriesRuleId: null,
        createdAt: Math.floor(now / 1000),
      }
    })
    native.dvrGetRecordings.mockResolvedValueOnce(fixture)
    await act(async () => activeStore.refreshDvrState())
    const select = (title: string) => click([...row('Channel One').querySelectorAll('.prog')]
      .find((item) => item.textContent?.includes(title))!)
    await select('Next Show')
    expect(button('Stop Recording')).toBeTruthy()
    expect(button('Schedule Recording')).toBeUndefined()
    await select('Earlier Show')
    expect(button('Stop Recording')).toBeTruthy()
    await select('Current Show')
    expect(button('Cancel Recording')).toBeTruthy()
    expect(button('Record Now')).toBeUndefined()
  })

  it('tracks private Guide rule submissions through exact native replies without leaking rejected responses', async () => {
    await mount('/live', false, true)
    const task = () => JSON.parse(document.querySelector('[data-recording-tasks]')?.textContent ?? '[]')[0]
    const held = deferred<SeriesRule>()
    native.dvrSaveRule.mockReturnValueOnce(held.promise)
    await click([...row('Channel One').querySelectorAll('.prog')].find(cell => cell.textContent?.includes('Next Show'))!)
    await click(button('More details'))
    await click(button('Record Series'))
    expect(native.dvrSaveRule).toHaveBeenCalledOnce()
    const submitted = native.dvrSaveRule.mock.calls[0]![0] as SeriesRule
    expect(submitted).toMatchObject({ title: 'Next Show', channelId: channelId('tvg:one') })
    expect(task()).toMatchObject({ status: 'running', visibility: 'profile' })
    expect(task()).not.toHaveProperty('progress')
    expect(JSON.stringify(task())).not.toContain(submitted.title)
    await act(async () => held.resolve({ ...submitted, channelId: null }))
    expect(task()).toMatchObject({ status: 'unconfirmed' })
    expect(text()).not.toContain('Created series recording rule for "Next Show"')
    expect(document.querySelector('.panel-actions [role="alert"]')?.textContent).toContain('Could not confirm')

    native.dvrSaveRule.mockImplementationOnce(async (rule: SeriesRule) => {
      native.dvrGetRules.mockResolvedValue([rule])
      return rule
    })
    await click(button('Record Series'))
    expect(task()).toMatchObject({ status: 'completed' })
    const saved = native.dvrSaveRule.mock.calls.at(-1)![0] as SeriesRule
    native.dvrDeleteRule.mockRejectedValueOnce(new Error('Sensitive transport detail'))
    await click(button('Series Rule Active'))
    expect(native.dvrDeleteRule).toHaveBeenCalledExactlyOnceWith(saved.id)
    expect(task()).toMatchObject({ status: 'unconfirmed' })
    expect(text()).not.toContain('Sensitive transport detail')
    expect(text()).not.toContain('Removed series rule for "Next Show"')
  })

  it('keeps channel-specific and all-channel series rules from becoming an unrelated deletion action', async () => {
    await mount('/live')
    const channel = activeStore.findChannel(channelId('tvg:one'))!
    const initialRule = {
      id: 'unrelated-channel-rule', title: 'Next Show', channelId: channelId('tvg:other'),
      recordType: 'all_episodes', paddingStartMins: 0, paddingEndMins: 0,
      retentionDays: 30, keepMaxEpisodes: null, isActive: true, createdAt: Math.floor(now / 1000),
    }
    native.dvrGetRules.mockResolvedValue([initialRule])
    await act(async () => activeStore.refreshDvrState())
    await click([...row('Channel One').querySelectorAll('.prog')].find((cell) => cell.textContent?.includes('Next Show'))!)
    await click(button('More details'))
    expect(button('Record Series')).toBeTruthy()
    expect(button('Series Rule Active')).toBeUndefined()

    const global = { ...initialRule, id: 'all-channels-rule', channelId: null }
    native.dvrGetRules.mockResolvedValue([initialRule, global])
    await act(async () => activeStore.refreshDvrState())
    expect(button('Record Series')).toBeUndefined()
    expect(button('Series Rule Active')).toBeUndefined()
    expect([...document.querySelectorAll('a')].find((link) => link.textContent?.includes('Manage All-Channel Series Rule'))?.getAttribute('href')).toBe('/recordings')

    native.dvrGetRules.mockResolvedValue([initialRule, { ...initialRule, id: 'exact-rule', channelId: channel.id }])
    await act(async () => activeStore.refreshDvrState())
    expect(button('Series Rule Active')).toBeTruthy()
  })

  it('announces a scheduled recording in the guide programme label', async () => {
    await mount('/live')
    const channel = activeStore.findChannel(channelId('tvg:one'))!
    const day = new Date(now)
    day.setHours(0, 0, 0, 0)
    const programme = activeStore.schedule(channel, day.getTime()).find((item) => item.title === 'Next Show')!
    const scheduled: Recording = {
      id: 'rec-scheduled-fixture', channelId: channel.id, channelName: channel.name, channelLogo: null,
      programmeId: programme.id, title: programme.title, description: null,
      startTime: Math.floor(programme.start / 1000), endTime: Math.floor(programme.stop / 1000),
      durationSecs: 3600, paddingStartMins: 0, paddingEndMins: 0,
      status: 'scheduled', errorMessage: null, filePath: null, fileSizeBytes: 0,
      isProtected: false, seriesRuleId: null, createdAt: Math.floor(now / 1000),
    }
    native.dvrGetRecordings.mockResolvedValueOnce([scheduled])
    await act(async () => activeStore.refreshDvrState())

    const cell = [...row('Channel One').querySelectorAll<HTMLElement>('.prog')]
      .find((item) => item.textContent?.includes('Next Show'))!
    expect(cell.getAttribute('aria-label')).toContain('recording scheduled')
  })

  it('opens a compact programme preview first, expands the same dialog on demand, and preserves tune ownership', async () => {
    await mount('/live')
    // Each action awaits React's actual recursive async act flush. The assertions
    // below witness each committed phase; do not add ten empty act turns per click.
    // Keep the real focus animation frames and native player navigation settle.
    const clickCommitted = async (element: Element) => {
      expect(element).toBeTruthy()
      await act(async () => { (element as HTMLElement).click() })
    }
    const guide = document.querySelector<HTMLDivElement>('.guide-scroll')!
    const current = [...row('Channel One').querySelectorAll<HTMLButtonElement>('.prog')].find(p => p.textContent?.includes('Current Show'))!
    const originalScroll = [guide.scrollLeft, guide.scrollTop]
    await act(async () => document.querySelector<HTMLElement>('[aria-label="Live TV tools"]')?.focus())
    await clickCommitted(current)
    const selector = 'dialog[open][data-input-scope="live-guide-programme"]'
    const dialog = document.querySelector(selector)!
    expect(dialog.classList.contains('guide-programme-preview')).toBe(true)
    expect(dialog.querySelector('.panel-title')?.textContent).toBe('Current Show')
    expect(dialog.querySelector('.panel-time-pill')).not.toBeNull()
    expect(dialog.textContent).toContain('The headlines, then the weather.')
    expect(dialog.textContent).not.toContain('S2 E5')
    expect(dialog.querySelector('.later')).toBeNull()
    expect(button('Watch Channel One')).toBeTruthy()
    expect(button('Record Now')).toBeTruthy()
    expect(native.openStream).not.toHaveBeenCalled()
    expect(native.dvrStartRecording).not.toHaveBeenCalled()
    expect([guide.scrollLeft, guide.scrollTop]).toEqual(originalScroll)
    const selectedUrl = locationKey
    await clickCommitted(button('More details'))
    expect(document.querySelector(selector)).toBe(dialog)
    expect(dialog.classList.contains('sheet')).toBe(true)
    expect(locationKey).toBe(selectedUrl)
    expect(dialog.textContent).toContain('Midday edition')
    expect(dialog.textContent).toContain('S2 E5')
    expect(dialog.querySelector('.panel-badges')?.textContent).not.toContain('Live')
    await clickCommitted(button('Back to guide'))
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))) })
    expect(document.activeElement).toBe(current)
    expect([guide.scrollLeft, guide.scrollTop]).toEqual(originalScroll)
    const next = [...row('Channel One').querySelectorAll<HTMLButtonElement>('.prog')].find(p => p.textContent?.includes('Next Show'))!
    await clickCommitted(next)
    expect(document.querySelector(selector)?.classList.contains('guide-programme-preview')).toBe(true)
    expect(text()).toContain('The guide gives no end time; this is when the next programme starts.')
    expect(button('Watch Channel One')).toBeUndefined()
    await clickCommitted(button('Back to guide'))
    await clickCommitted(current)
    await clickCommitted(button('Watch Channel One'))
    await clickCommitted(current)
    const open = [...document.querySelectorAll('a')].find(a => a.textContent?.includes('Open player'))!
    expect(open.getAttribute('href')).toBe(`/watch/${encodeURIComponent(`channel:${channelId('tvg:one')}`)}`)
    await navigate(open.getAttribute('href')!)
    expect(text()).toContain('Current Show · until')
    expect(native.openStream).toHaveBeenCalledWith(STREAM)
  })

  it('keeps retained Guide preview and expanded details read-only while a replacement query is pending', async () => {
    const refresh = deferred<GuideSummary>()
    native.fetchGuide.mockReturnValue(refresh.promise)
    await mount('/live')
    const nextQuery = deferred<GuideAnswer[]>()
    native.guideProgrammes.mockImplementation(() => nextQuery.promise)
    await act(async () => { refresh.resolve(summary({ fetchedAt: 8000 })) })
    await settle()
    const cell = [...row('Channel One').querySelectorAll<HTMLButtonElement>('.prog.is-retained')].find(p => p.textContent?.includes('Current Show'))!
    expect(cell).toBeTruthy()
    await click(cell)
    const dialog = document.querySelector('dialog.guide-programme-preview[open]')!
    expect(dialog.textContent).toContain('Last available listing')
    expect(dialog.textContent).toContain('Programme actions are unavailable')
    expect(button('Watch Channel One')).toBeUndefined()
    expect(button('Record Now')).toBeUndefined()
    await click(button('More details'))
    expect(document.querySelector('dialog.sheet[open]')).toBe(dialog)
    expect(button('Watch Channel One')).toBeUndefined()
    expect(button('Record Now')).toBeUndefined()
    expect(native.openStream).not.toHaveBeenCalled()
    expect(native.dvrStartRecording).not.toHaveBeenCalled()
    await click(button('Back to guide'))
    const updated = answerWith(p => `Refreshed ${p.title}`)
    await act(async () => nextQuery.resolve(await updated([{ guide: 'gd-g1', ids: ['One.uk'] }], now - 86_400_000, now + 86_400_000)))
    await settle()
  })

  it('carries a searched Hub preview into the exact Guide programme, tunes, and restores that Guide context', async () => {
    const otherStream = 'https://cdn.example/live/2.m3u8?token=SECOND'
    native.fetchPlaylist.mockResolvedValueOnce({
      ...fresh,
      channels: fresh.channels.map((item) => item.key === 'tvg:gone' ? { ...item, streamUrl: otherStream } : item),
    })
    listings['gone.uk'] = { id: 'Gone.uk', programmes: [
      show('Other Earlier Show', -90, -30),
      show('Other Current Show', -30, 30, { subtitle: 'Local bulletin', desc: 'A second channel fixture.', category: 'News' }),
      show('Other Next Show', 30, 90),
    ] }
    const activeId = channelId('tvg:one')
    const previewId = channelId('tvg:gone')
    const activeRef = `channel:${activeId}`
    let playback!: ReturnType<typeof useUniversalPlayback>
    function PlaybackProbe() { playback = useUniversalPlayback(); return null }
    await mount(`/watch/${encodeURIComponent(activeRef)}`, false, false, [], settle, PlaybackProbe)
    await click(document.querySelector('[data-testid="dock-hub-btn"]')!)
    await click(document.querySelector('[data-testid="bh-mode-browse"]')!)
    await typeInto(document.querySelector<HTMLInputElement>('.bh-search-box input')!, 'Gone')
    await settle()
    await click(document.querySelector('.bh-ch-card-select')!)
    expect(document.querySelector('.bh-id-text')?.textContent).toContain('Gone Channel')
    expect(text()).toContain('Selected channel: Channel One')
    expect(text()).not.toContain('Currently watching: Channel One')

    await click(document.querySelector('[data-testid="bh-mode-mini-grid"]')!)
    const miniSlot = [...document.querySelectorAll<HTMLButtonElement>('.bh-grid-slot:not(.is-empty)')]
      .find((slot) => slot.textContent?.includes('Other Current Show'))!
    await click(miniSlot)
    expect(document.querySelector('.bh-synopsis-title')?.textContent).toBe('Other Current Show')
    expect(document.querySelector('.bh-synopsis-layout')?.textContent).toContain('Scheduled now')
    expect(document.querySelector('.bh-synopsis-layout .badge-live')).toBeNull()
    const opensBeforeGuide = native.openStream.mock.calls.length
    const closesBeforeGuide = native.closeStream.mock.calls.length
    expect(playback.activeStream?.ref).toBe(activeRef)
    expect(playback.activeStream?.sourceAdmission?.()).toBe(true)
    await click(button('Full Guide'))

    expect(locationKey).toContain('/live?')
    let guideParams = new URLSearchParams(locationKey.split('?')[1])
    expect(guideParams.get('channel')).toBe(activeId)
    expect(guideParams.get('focusChannel')).toBe(previewId)
    expect(guideParams.get('q')).toBe('Gone')
    expect(native.openStream).toHaveBeenCalledTimes(opensBeforeGuide)
    expect(native.closeStream).toHaveBeenCalledTimes(closesBeforeGuide)
    expect(playback.activeStream?.ref).toBe(activeRef)
    expect(playback.activeStream?.sourceAdmission?.()).toBe(true)
    expect(text()).toContain('A second channel fixture.')
    const selectedCell = [...document.querySelectorAll<HTMLElement>('.prog')]
      .find((cell) => cell.textContent?.includes('Other Current Show'))!
    expect(selectedCell.className).toContain('is-selected')
    expect(selectedCell.getAttribute('aria-label')).toContain('scheduled now')
    expect(selectedCell.getAttribute('aria-label')).not.toContain('currently playing')
    expect(button('Record Now')).toBeTruthy()
    expect(text()).not.toContain('Catch-up available')
    expect([...document.querySelectorAll('a')].some((link) => link.textContent?.includes('Catch-up'))).toBe(false)

    await click(button('Record Now'))
    expect(native.dvrStartRecording).toHaveBeenCalledTimes(1)
    expect(text()).toContain('Recording "Other Current Show" on Gone Channel')
    await click(button('Watch Gone Channel'))
    guideParams = new URLSearchParams(locationKey.split('?')[1])
    expect(guideParams.get('channel')).toBe(previewId)
    expect(guideParams.get('programme')).toBeTruthy()
    expect(native.openStream.mock.calls.length).toBeGreaterThan(opensBeforeGuide)
    expect(native.openStream).toHaveBeenLastCalledWith(otherStream)
    const opensAfterTune = native.openStream.mock.calls.length
    const closesAfterTune = native.closeStream.mock.calls.length
    const tuned = playback.activeStream
    expect(tuned?.channel?.id).toBe(previewId)
    expect(tuned?.sourceAdmission?.()).toBe(true)

    await click([...document.querySelectorAll<HTMLAnchorElement>('a')]
      .find((link) => link.textContent?.includes('Return to Player'))!)
    expect(locationKey).toContain(`/watch/${encodeURIComponent(`channel:${previewId}`)}`)
    expect(native.openStream).toHaveBeenCalledTimes(opensAfterTune)
    await act(async () => go(-1))
    await settle()
    expect(locationKey).toContain('/live?')
    guideParams = new URLSearchParams(locationKey.split('?')[1])
    expect(guideParams.get('channel')).toBe(previewId)
    expect(guideParams.get('focusChannel')).toBe(previewId)
    expect(guideParams.get('programme')).toBeTruthy()
    expect(guideParams.get('q')).toBe('Gone')
    expect(guideParams.get('guideDay')).toBe('0')
    expect(text()).toContain('Other Current Show')
    expect(text()).toContain('Return to Player')
    expect(playback.activeStream?.channel).toBe(tuned?.channel)
    expect(playback.activeStream?.sourceAdmission?.()).toBe(true)
    expect(native.openStream).toHaveBeenCalledTimes(opensAfterTune)
    expect(native.closeStream).toHaveBeenCalledTimes(closesAfterTune)

    // A stale history Return must never mount PlayerScreen with a new owner.
    await act(async () => playback.stopPlayback())
    await settle()
    expect(text()).not.toContain('Return to Player')
    const view = vi.spyOn(activeStore, 'recordView')
    const stoppedOpens = native.openStream.mock.calls.length
    try {
      await act(async () => go(1))
      await settle()
      expect(text()).toContain('This channel session has ended')
      expect(native.openStream).toHaveBeenCalledTimes(stoppedOpens)
      expect(view).not.toHaveBeenCalled()
    } finally {
      view.mockRestore()
    }
  })

  it.each(['manual', 'automatic'] as const)('keeps the original Guide return through a %s switch between two merged playlist members', async (mode) => {
    const primaryId = channelId('tvg:one')
    const mirrorId = 'pl-mirror~tvg_3a_one'
    const primary = { ...playlist, channels: [playlist.channels[0]!] }
    const mirror: SavedSource = { ...primary, id: 'pl-mirror', name: 'Mirror lineup', url: 'https://playlists.example/mirror.m3u' }
    const mirrorStream = 'https://fixture.invalid/mirror.webm'
    const firstStream = 'https://fixture.invalid/first.webm'
    native.loadSources.mockResolvedValue({ sources: [primary, mirror], guides: [], mappings: [], notice: null })
    native.fetchPlaylist.mockImplementation(async (url: string) => ({
      ...fresh, channels: [{ ...fresh.channels[0]!, streamUrl: url === mirror.url ? mirrorStream : firstStream }],
    }))
    const automatic = mode === 'automatic'
    const preferences = 'kinora.userPreferences.v1.default'
    localStorage.setItem(preferences, JSON.stringify({ version: 1, autoFallbackEnabled: automatic }))
    const first = deferred<void>()
    const second = deferred<void>()
    const direct = (session: number) => ({
      session, format: 'direct' as const, url: 'http://kstream.localhost/' + String(session).repeat(32),
    })
    native.openStream.mockImplementation(async (url: string) => {
      if (url === firstStream) {
        await first.promise
        if (automatic) throw new IngestError('network', 'Fixture primary unavailable')
        return direct(1)
      }
      if (url !== mirrorStream) throw new Error('Unexpected fixture source')
      await second.promise
      return direct(2)
    })
    const returnLink = () => [...host.querySelectorAll('a')].find(link => link.textContent?.includes('Return to Player'))
    const selector = () => host.querySelector<HTMLButtonElement>('[aria-label="Server selector: 2 available"]')!
    const card = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('.server-card-header-btn')]
      .find(el => el.textContent?.includes('Provider: ' + name))!
    const video = () => host.querySelector<HTMLVideoElement>('.player-video')!
    const playAttached = async (session: number) => {
      const node = video()
      expect(node.currentSrc).toBe(direct(session).url)
      Object.defineProperty(node, 'paused', { configurable: true, get: () => false })
      await act(async () => {
        node.dispatchEvent(new Event('loadedmetadata'))
        node.dispatchEvent(new Event('playing'))
      })
      await settle()
    }
    const watch = '/watch/' + encodeURIComponent('channel:' + primaryId)
    try {
      await mount('/live?' + new URLSearchParams({ fromPlayer: '1', channel: primaryId }))
      expect(host.querySelectorAll('.guide-row')).toHaveLength(1)
      expect(returnLink()).toBeUndefined()
      expect(native.openStream).not.toHaveBeenCalled()
      await click(row('Channel One').querySelector('.guide-channel-tune')!)
      expect(native.openStream.mock.calls).toEqual([[firstStream]])
      if (!automatic) {
        await act(async () => { first.resolve(); await first.promise })
        await settle()
        await playAttached(1)
      }
      const retained = video()
      const before = localStorage.getItem(preferences)
      await click(returnLink()!)
      expect(locationKey).toBe(watch)
      expect(video()).toBe(retained)
      expect(native.openStream.mock.calls).toEqual([[firstStream]])
      expect(native.closeStream).not.toHaveBeenCalled()
      await click(selector())
      expect(host.querySelectorAll('.server-card-header-btn')).toHaveLength(2)
      expect(card(primary.name).getAttribute('aria-pressed')).toBe('true')
      expect(card(mirror.name).getAttribute('aria-pressed')).toBe('false')
      if (automatic) {
        // The pending primary fails after Return. No Mirror click authorises this recovery.
        await act(async () => { first.resolve(); await first.promise })
        await settle()
      } else {
        expect(card(primary.name).querySelector('.server-badge')?.textContent).toBe('Playing')
        await click(card(mirror.name))
      }
      expect(native.openStream.mock.calls).toEqual([[firstStream], [mirrorStream]])
      expect(native.closeStream.mock.calls).toEqual(automatic ? [] : [[1]])
      expect(text()).not.toContain('This channel session has ended')
      expect(card(mirror.name).getAttribute('aria-pressed')).toBe('true')
      expect(card(mirror.name).querySelector('.server-badge')?.textContent).not.toBe('Playing')
      expect(localStorage.getItem(preferences)).toBe(before)
      await act(async () => { second.resolve(); await second.promise })
      await settle()
      await playAttached(2)
      expect(card(mirror.name).querySelector('.server-badge')?.textContent).toBe('Playing')
      expect(card(primary.name).getAttribute('aria-pressed')).toBe('false')
      if (automatic) expect(localStorage.getItem(preferences)).toBe(before)
      else expect(JSON.parse(localStorage.getItem(preferences)!).preferredServers).toEqual({
        [primaryId]: mirror.id + ':' + mirrorId,
      })

      // Revisit the original history entry, not a new link carrying a replacement token.
      await act(async () => go(-1))
      await settle()
      expect(locationKey).toContain('/live?')
      expect(returnLink()).toBeDefined()
      await act(async () => go(1))
      await settle()
      expect(locationKey).toBe(watch)
      expect(text()).not.toContain('This channel session has ended')
      expect(video()).toBe(retained)
      expect(video().currentSrc).toBe(direct(2).url)
      await click(selector())
      expect(card(mirror.name).getAttribute('aria-pressed')).toBe('true')
      expect(card(mirror.name).querySelector('.server-badge')?.textContent).toBe('Playing')
      expect(native.openStream.mock.calls).toEqual([[firstStream], [mirrorStream]])
      expect(native.closeStream.mock.calls).toEqual(automatic ? [] : [[1]])
    } finally {
      // Let both native-open continuations reach their terminal UI state
      // before afterEach unmounts the shared fixture.
      await act(async () => {
        first.resolve()
        second.resolve()
        await Promise.all([first.promise, second.promise])
      })
      await settle()
    }
  })

  it('returns fullscreen to the selected peer mirror without using the primary account or reopening', async () => {
    let playback!: ReturnType<typeof useUniversalPlayback>
    function Probe() { playback = useUniversalPlayback(); return null }
    const primary = { ...playlist, channels: [playlist.channels[0]!] }
    const peer: SavedSource = { ...primary, id: 'pl-peer', name: 'Peer', url: 'https://playlists.example/peer.m3u' }
    const original = 'https://first.invalid/one.webm'
    const alternate = 'https://second.invalid/two.webm'
    const mirror = 'https://peer-mirror.invalid/two.webm'
    native.loadSources.mockResolvedValue({ sources: [primary, peer], guides: [], mappings: [], notice: null })
    native.fetchPlaylist.mockImplementation(async (url: string) => ({
      ...fresh, channels: [{ ...fresh.channels[0]!, streamUrl: url === peer.url ? alternate : original }],
    }))
    localStorage.setItem('kinora.userPreferences.v1.default', JSON.stringify({ version: 1, autoFallbackEnabled: true }))
    addMirror(primary.id, 'https://wrong-account.invalid', 'Original account')
    addMirror(peer.id, 'https://peer-mirror.invalid', 'Peer account')
    const direct = 'http://kstream.localhost/' + '3'.repeat(32)
    const first = deferred<void>()
    const second = deferred<void>()
    native.openStream.mockImplementation(async (url: string) => {
      if (url === original) await first.promise
      if (url === alternate) await second.promise
      if (url !== mirror) throw new IngestError('network', 'Fixture unavailable')
      return { session: 3, format: 'direct' as const, url: direct }
    })
    try {
      await mount('/live?' + new URLSearchParams({ fromPlayer: '1', channel: channelId('tvg:one') }),
        false, false, [], settle, Probe)
      await click(row('Channel One').querySelector('.guide-channel-tune')!)
      expect(native.openStream.mock.calls).toEqual([[original]])
      await act(async () => { first.resolve(); await first.promise })
      await settle()
      expect(native.openStream.mock.calls).toEqual([[original], [alternate]])
      // The peer has not answered. A stale primary error must not advance
      // this new attempt to its mirror or mark the peer as failed.
      expect(playback.activeStream?.streamUrl).toBe(alternate)
      expect(playback.playbackState.status).toBe('loading')
      expect(playback.telemetryStateCurrent).toBe(true)
      expect(playback.activeStream?.selectedServerId).toBe('pl-peer:pl-peer~tvg_3a_one')
      expect(playback.attemptedServers).toEqual(new Set([primary.id + ':' + channelId('tvg:one')]))
      await act(async () => { second.resolve(); await second.promise })
      await settle()
      const node = host.querySelector<HTMLVideoElement>('.player-video')!
      expect(node.currentSrc).toBe(direct)
      expect(playback.pipMode).toBe('docked')
      await click([...host.querySelectorAll('a')].find(link => link.textContent?.includes('Return to Player'))!)
      expect(playback.pipMode).toBe('fullscreen')
      expect(host.querySelector('.player-video')).toBe(node)
      expect(node.currentSrc).toBe(direct)
      expect(playback.activeStream?.streamUrl).toBe(mirror)
      expect(native.openStream.mock.calls).toEqual([[original], [alternate], [mirror]])
      expect(native.closeStream).not.toHaveBeenCalled()
    } finally {
      // Let both native-open continuations reach their terminal UI state
      // before afterEach unmounts the shared fixture.
      await act(async () => {
        first.resolve()
        second.resolve()
        await Promise.all([first.promise, second.promise])
      })
      await settle()
    }
  })

  it('leaves a context-only channel untuned until the same Channels card is explicitly opened', async () => {
    const id = channelId('tvg:one')
    await mount('/live?' + new URLSearchParams({ view: 'channels', channel: id, fromPlayer: '1' }))
    expect(text()).not.toContain('Return to Player')
    expect(native.openStream).not.toHaveBeenCalled()
    const card = [...document.querySelectorAll('.channel-card')].find(c => c.textContent?.includes('Channel One'))!
    await click(card.querySelector('.channel-card-primary')!)
    await settle()
    expect(new URLSearchParams(locationKey.split('?')[1]).get('fromPlayer')).toBeNull()
    expect(native.openStream).toHaveBeenCalledTimes(1)
  })

  it('channels view and other days use the same guide data', async () => {
    await mount('/live?view=channels')
    expect(text()).toContain('Current Show')
    await unmount()
    await mount('/live')
    const days = native.guideProgrammes.mock.calls.length
    // The current page is requested for two days ahead; each next-day step adds one new day.
    for (let i = 0; i < 2; i++) await click(document.querySelector('[aria-label="Next day"]')!)
    expect(native.guideProgrammes.mock.calls.length).toBe(days + 2)
    expect(row('Channel One').textContent).toContain('No listings in this period')
  })

  it('a day with a clock change is 25 hours long and programmes crossing midnight are cut at the edge', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 9, 25, 10) }) // the UK clocks went back at 01:00 UTC
    now = Date.now()
    // 22:00 to 00:00 UTC is 23:00 to 01:00 BST: it starts before local midnight (23:00 UTC) and ends after it.
    listings = { 'one.uk': { id: 'One.uk', programmes: [show('Late Film', -12 * 60, -10 * 60)] } }
    await mount('/live')
    expect(document.querySelectorAll('.guide-ticks .tick').length).toBeGreaterThan(50)
    const film = [...row('Channel One').querySelectorAll('.prog')].find((p) => p.textContent?.includes('Late Film')) as HTMLElement
    expect(film.style.left).toBe('0px')
  })

  it('opens EPG Health modal and shows diagnostic status', async () => {
    await mount('/live')
    const toolsBtn = document.querySelector('[aria-label="Live TV tools"]') as HTMLButtonElement
    expect(toolsBtn).toBeTruthy()
    await click(toolsBtn)
    const epgBtn = document.querySelector('[aria-label="View EPG guide diagnostics and channel mapping"]') as HTMLButtonElement
    expect(epgBtn).toBeTruthy()
    await click(epgBtn)
    expect(document.querySelector('.epg-status-card')).toBeTruthy()
    expect(text()).toContain('EPG Guide Health & Diagnostics')
    const closeBtn = document.querySelector('[aria-label="Close EPG diagnostics"]') as HTMLButtonElement
    expect(closeBtn).toBeTruthy()
    await click(closeBtn)
    expect(document.querySelector('.epg-status-card')).toBeNull()
  })
})

describe('startup', () => {
  it('refreshes an ended or stale cache independently of a recent source save and preserves valid siblings', async () => {
    const saved = { ...savedGuide, lastSuccess: now - MIN }
    const guides = ['ended', 'old', 'current', 'empty'].map(name => ({
      ...saved, id: 'gd-' + name, name, url: 'https://guides.example/' + name + '.xml',
    }))
    native.loadSources.mockResolvedValue(loaded(guides))
    native.loadGuide.mockImplementation(async (id: string) => summary({
      fetchedAt: id === 'gd-old' ? now - 120 * MIN : now - MIN,
      ...(id === 'gd-ended' ? { last: now } : {}),
      ...(id === 'gd-empty' ? { first: null, last: null, programmes: 0 } : {}),
    }))
    native.fetchGuide.mockRejectedValue(new IngestError('network', 'Offline.'))
    await mount('/sources')
    expect(native.fetchGuide.mock.calls).toEqual(guides.slice(0, 2).map(g => [g.id, g.url, undefined, g.addedAt]))
    expect(activeStore.guides.map(g => g.status)).toEqual(['failed', 'failed', 'saved', 'saved'])
    expect(text()).toContain('Refresh failed · Listings have ended')
    expect(text()).toContain('No programmes listed')
    await openSource('ended')
    expect(text()).toContain('Offline.')
    expect(text()).not.toContain('are still shown')
  })

  it('does not submit an old startup URL after removal and checked replacement with the same ID', async () => {
    const cache = deferred<GuideSummary>()
    native.loadSources.mockResolvedValue({ ...loaded(), sources: [] })
    native.loadGuide.mockReturnValue(cache.promise)
    await mount('/sources')
    expect(native.loadGuide).toHaveBeenCalledWith(savedGuide.id)
    await act(async () => { void activeStore.removeGuide(savedGuide.id) })
    await settle()
    expect(activeStore.guides).toHaveLength(0)
    const replacement = summary({ publication: 'b'.repeat(32), fetchedAt: now })
    await act(async () => {
      void activeStore.addCheckedGuide(savedGuide.id, {
        name: 'Replacement', origin: 'url', label: 'Replacement', url: 'https://guides.example/new.xml', playlists: [],
      }, replacement, () => true)
    })
    await settle()
    expect(activeStore.guides[0]).toMatchObject({ name: 'Replacement', summary: replacement })
    await act(async () => cache.resolve(summary()))
    await settle()
    expect(native.fetchGuide).not.toHaveBeenCalled()
    expect(activeStore.guides[0]).toMatchObject({ name: 'Replacement', status: 'ready', summary: replacement })
  })

  it.each(['cache first', 'selection first'])('keeps the original file cache after a retired selection, %s', async order => {
    const original = { ...savedGuide, origin: 'file' as const, url: null, label: 'original.xml' }
    native.loadSources.mockResolvedValue(loaded([original]))
    const cache = deferred<GuideSummary>()
    const selection = deferred<GuideSummary>()
    native.loadGuide.mockReturnValue(cache.promise)
    native.readGuideFile.mockReturnValue(selection.promise)
    await mount('/sources')
    await act(async () => { void activeStore.reimportGuide(original.id, new File(['<tv/>'], 'retired.xml')) })
    expect(activeStore.guides[0]?.status).toBe('importing')
    const restore = () => act(async () => cache.resolve(summary()))
    const retire = () => act(async () => selection.reject(new GuideFileAdmissionRetired()))
    if (order === 'cache first') { await restore(); await retire() }
    else { await retire(); await restore() }
    await settle()
    expect(activeStore.guides[0]).toMatchObject({
      status: 'saved', label: original.label, lastSuccess: original.lastSuccess, summary: summary(),
    })
    expect(native.fetchGuide).not.toHaveBeenCalled()
  })

  it('does not claim a missing file cache contains saved programmes', async () => {
    native.loadSources.mockResolvedValue(loaded([{ ...savedGuide, origin: 'file', url: null, label: 'offline.xml' }]))
    const cache = deferred<GuideSummary | null>()
    native.loadGuide.mockReturnValue(cache.promise)
    await mount('/sources')
    await openSource(savedGuide.name)
    expect(text()).toContain('Loading saved listings…')
    expect(text()).not.toContain('Listings unavailable')
    await act(async () => cache.resolve(null))
    await settle()
    expect(text()).toContain('Listings unavailable · choose the file again')
    expect(text()).not.toContain('On this device, with its programmes')
    expect(native.fetchGuide).not.toHaveBeenCalled()
  })

  it('a slow guide does not hold the app: cached programmes show while it updates', async () => {
    native.fetchGuide.mockReturnValue(new Promise(() => {}))
    await mount('/live?view=channels')
    expect(text()).toContain('Current Show')
    await navigate('/sources')
    expect(text()).toContain('Updating guide…')
  })

  it('an unreachable guide keeps its last programmes and says the refresh failed', async () => {
    native.fetchGuide.mockRejectedValue(new IngestError('network', 'Could not connect to guides.example.'))
    await mount('/sources')
    expect(native.fetchGuide).toHaveBeenCalledWith('gd-g1', GUIDE_URL, undefined, savedGuide.addedAt)
    expect(text()).toContain('Refresh failed · 3 programmes kept')
    await openSource('UK guide')
    expect(text()).toContain('Could not connect to guides.example.')
    expect(text()).toContain('Refresh failed · 3 programmes kept')
    await navigate('/live')
    expect(row('Channel One').textContent).toContain('Current Show')
  })

  it('an answer to an older question never replaces a newer one', async () => {
    const stale = [deferred<GuideAnswer[]>(), deferred<GuideAnswer[]>()]
    const refresh = deferred<GuideSummary>()
    native.fetchGuide.mockReturnValue(refresh.promise)
    native.guideProgrammes.mockImplementationOnce(() => stale[0]!.promise).mockImplementationOnce(() => stale[1]!.promise)
    await mount('/live')
    native.guideProgrammes.mockImplementation(answerWith((p) => `New ${p.title}`))
    await act(async () => { refresh.resolve(summary({ fetchedAt: 7000 })) })
    await settle()
    const old = answerWith((p) => `Old ${p.title}`)
    await act(async () => { for (const d of stale) d.resolve(await old([{ guide: 'gd-g1', ids: ['One.uk'] }], now - 86_400_000, now + 86_400_000)) })
    await settle()
    expect(row('Channel One').textContent).toContain('New Current Show')
    expect(text()).not.toContain('Old ')
  })

  it('previously loaded guide listings remain visible while a refreshed guide query is in flight', async () => {
    const refresh = deferred<GuideSummary>()
    native.fetchGuide.mockReturnValue(refresh.promise)
    await mount('/live?view=channels')
    const channelOneCard = () => [...document.querySelectorAll('.channel-card')].find((c) => c.textContent?.includes('Channel One'))!
    expect(channelOneCard().textContent).toContain('Current Show')
    expect(channelOneCard().textContent).toContain('Scheduled')
    expect(channelOneCard().querySelector('.channel-card-primary')?.getAttribute('href')).toContain('/live?channel=')

    // When the background guide refresh completes (changing fetchedAt and epgKey), the next guideProgrammes call is slow:
    const nextQuery = deferred<GuideAnswer[]>()
    native.guideProgrammes.mockImplementation(() => nextQuery.promise)
    await act(async () => { refresh.resolve(summary({ fetchedAt: 8000 })) })
    await settle()

    // Previously loaded programmes on Channel One stay visible instead of flashing back to "No guide information"
    expect(channelOneCard().textContent).toContain('Current Show')
    expect(channelOneCard().textContent).not.toContain('No guide information')
    expect(channelOneCard().textContent).toContain('Last known')
    expect(channelOneCard().textContent).not.toContain('Scheduled')
    expect(channelOneCard().textContent).not.toContain('min left')
    expect(channelOneCard().querySelector('[role="progressbar"]')).toBeNull()
    expect(channelOneCard().querySelector('.channel-card-primary')?.getAttribute('aria-label')).not.toContain('next at')
    expect(channelOneCard().querySelector('.channel-card-primary')?.getAttribute('href')).toContain('/live?channel=')

    // Once the new query resolves, the updated programme title replaces the previous one
    const updated = answerWith((p) => `Refreshed ${p.title}`)
    await act(async () => {
      nextQuery.resolve(await updated([{ guide: 'gd-g1', ids: ['One.uk'] }], now - 86_400_000, now + 86_400_000))
    })
    await settle()
    expect(channelOneCard().textContent).toContain('Refreshed Current Show')
    expect(channelOneCard().textContent).toContain('Scheduled')
    expect(channelOneCard().textContent).not.toContain('Last known')
    expect(channelOneCard().querySelector('[role="progressbar"]')).not.toBeNull()
  })

  it('RealHero on Home prefers a current programme with genuine EPG artwork and valid title over a placeholder slot', async () => {
    listings = {
      'one.uk': {
        id: 'One.uk',
        programmes: [show('.programmes start at 7.00am', -30, 30)],
      },
      'gone.uk': {
        id: 'gone.uk',
        programmes: [show('Evening Drama', -30, 30, { icon: 'https://images.metadata.sky.com/drama.jpg', desc: 'A detective story set in Yorkshire.' })],
      },
    }
    await mount('/')
    const heroTitle = document.querySelector('#hero-title')?.textContent?.trim()
    expect(heroTitle).toBe('Evening Drama')
    expect(document.querySelector('.hero')?.textContent).toContain('Now on Gone Channel')
    expect(document.querySelector('.hero')?.textContent).toContain('A detective story set in Yorkshire.')
  })
})

describe('adding a guide', () => {
  const chooseGuideType = () => click(button('XMLTV Guide'))

  it('by address: read through Rust under its own id, matched, associated and saved without programmes', async () => {
    native.loadSources.mockResolvedValue(loaded([]))
    await mount('/sources/add')
    await chooseGuideType()
    expect(text()).toContain('Paste a guide URL')
    await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!, GUIDE_URL)
    await click(button('Scan & Validate'))
    const [id, url] = native.fetchGuide.mock.calls[0] ?? []
    expect(id).toMatch(/^gd-[a-z0-9-]+$/)
    expect(url).toBe(GUIDE_URL)
    expect(text()).toContain('Guide read: 2 channels, 3 programmes')
    expect(text()).toContain('1 of 2 guide ids in your playlists are in this guide')
    expect(text()).toContain('The scan skips artwork. Kinora can load programme artwork when you view listings.')
    await typeInto(document.querySelector<HTMLInputElement>('.add-form input.input')!, 'My guide')
    await click(button('Continue'))
    expect(text()).toContain('Web lineup')
    await click([...document.querySelectorAll('.add-actions button')].find((b) => b.textContent?.includes('Add Source'))!)
    const saved = lastState()
    expect(saved.guides).toEqual([expect.objectContaining({ id, name: 'My guide', origin: 'url', url: GUIDE_URL, playlists: ['pl-url1'] })])
    expect(JSON.stringify(saved)).not.toMatch(/Current Show|programmes":/)
    expect(native.removeGuide.mock.calls.some(([target])=>target===id)).toBe(false)
    expect(text()).toContain('My guide')
  })

  it.each(['unloaded', 'foreign', 'duplicate', 'omitted', 'old publication'] as const)(
    'does not report playlist coverage from an %s Guide receipt', async (fault) => {
      native.loadSources.mockResolvedValue(loaded([]))
      await mount('/sources/add')
      await chooseGuideType()
      await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!, GUIDE_URL)
      native.guideProgrammes.mockImplementationOnce(async ([query]: GuideQuery[], _from, _to, expected) => {
        const { guide, ids } = query!
        const matches = ids.map(id => ({ id, channel: id }))
        const response = {
          guide: fault === 'foreign' ? 'gd-other' : guide, loaded: fault !== 'unloaded',
          publication: (fault === 'old publication' ? 'b' : 'a').repeat(32), programmes: [],
          matches: fault === 'duplicate' ? [matches[0]!, matches[0]!] : fault === 'omitted' ? matches.slice(1) : matches,
        }
        return parseGuideAnswers([response], expected)
      })
      await click(button('Scan & Validate'))
      expect(text()).toContain('Kinora could not verify playlist matches for this guide.')
      expect(text()).not.toContain('guide ids in your playlists are in this guide')
      expect(text()).toContain('Guide read: 2 channels')
    },
  )

  it('retires a held XMLTV preview after a batched owner round trip, and only admits a fresh review', async () => {
    const user={avatarColor:'#123abc',avatarIcon:'user',isKids:false,createdAt:now}
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{...user,id:'default',name:'Owner'},{...user,id:'guest',name:'Guest',createdAt:now+1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    native.loadSources.mockResolvedValue(loaded([]))
    await mount('/sources/add',true)
    await chooseGuideType()
    await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!, GUIDE_URL)
    const held=deferred<GuideSummary>()
    native.fetchGuide.mockReturnValueOnce(held.promise)
    await click(button('Scan & Validate'))
    const [id]=native.fetchGuide.mock.calls.at(-1)!
    const owner=activeStore.sourceEditOwner
    await click(document.querySelector('[data-recording-owner-cycle]')!)
    expect(activeStore.activeProfile.id).toBe('default')
    expect(activeStore.sourceEditOwner).not.toBe(owner)
    await act(async()=>held.resolve(summary({programmes:999})))
    await settle()
    expect(text()).not.toContain('999 programmes')
    expect(button('Scan & Validate').disabled).toBe(false)
    expect(native.saveSources.mock.calls.every(([saved])=>!saved.guides.some((guide:SavedGuide)=>guide.id===id))).toBe(true)
    expect(native.removeGuide.mock.calls.some(([target])=>target===id)).toBe(false)
    await click(button('Scan & Validate'))
    expect(native.fetchGuide.mock.calls.at(-1)?.[0]).toBe(id)
    expect(text()).toContain('Guide read: 2 channels, 3 programmes')
    await click(button('Continue'))
    await click(button('Add Source'))
    expect(lastState().guides.some(guide=>guide.id===id)).toBe(true)
    expect(native.removeGuide.mock.calls.some(([target])=>target===id)).toBe(false)
    expect(text()).toContain('Added guides.example: 3 programmes.')
  })

  it('refuses a held playlist completion when the durable profile changes before any profile render', async () => {
    const user={avatarColor:'#123abc',avatarIcon:'user',isKids:false,createdAt:now}
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{...user,id:'default',name:'Owner'},{...user,id:'guest',name:'Guest',createdAt:now+1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    native.loadSources.mockResolvedValue(loaded([]))
    await mount('/sources/add',true)
    const url='https://owner-retired.example/list.m3u'
    await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!,url)
    const held=deferred<PlaylistReport>()
    native.fetchPlaylist.mockReturnValueOnce(held.promise)
    await click(button('Scan & Validate'))
    const owner=activeStore.sourceEditOwner
    // Same-document durable mutation emits no StorageEvent and the old
    // component has not re-rendered. The live owner guard must still refuse.
    await act(async()=>{
      localStorage.setItem('kinora.active_profile.v1','guest')
      expect(activeStore.sourceEditOwner).toBe(owner)
      held.resolve(fresh)
    })
    await settle()
    expect(text()).toContain('Household profiles unavailable')
    expect(text()).not.toContain('Playlist read: 3 channels')
    expect(native.saveSources.mock.calls.every(([saved])=>!saved.sources.some((source:SavedSource)=>source.url===url))).toBe(true)
  })

  it('requires a new playlist review after an already visible preview owner round trip', async () => {
    const user={avatarColor:'#123abc',avatarIcon:'user',isKids:false,createdAt:now}
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{...user,id:'default',name:'Owner'},{...user,id:'guest',name:'Guest',createdAt:now+1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    native.loadSources.mockResolvedValue(loaded([]))
    await mount('/sources/add',true)
    const url='https://owner-cycle.example/list.m3u'
    await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!,url)
    await click(button('Scan & Validate'))
    expect(text()).toContain('Playlist read: 3 channels')
    await click(button('Continue'))
    const owner=activeStore.sourceEditOwner
    await click(document.querySelector('[data-recording-owner-cycle]')!)
    expect(activeStore.activeProfile.id).toBe('default')
    expect(activeStore.sourceEditOwner).not.toBe(owner)
    await click(button('Add Source'))
    expect(text()).toContain('The active profile changed or source editing is unavailable. Review the source again.')
    expect(native.saveSources.mock.calls.every(([saved])=>!saved.sources.some((source:SavedSource)=>source.url===url))).toBe(true)
    expect(text()).not.toContain('Added owner-cycle.example')
    await click(button('Scan & Validate'))
    await click(button('Continue'))
    await click(button('Add Source'))
    expect(lastState().sources.some(source=>source.url===url)).toBe(true)
    expect(text()).toContain('Added owner-cycle.example: 3 channels.')
  })

  it('retains preview cache while a checked source commit is pending and after acknowledged save', async () => {
    native.loadSources.mockResolvedValue(loaded([]))
    native.fetchGuide.mockResolvedValueOnce(summary({ programmes: 0, first: null, last: null }))
    await mount('/sources/add')
    await chooseGuideType()
    await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!, GUIDE_URL)
    await click(button('Scan & Validate'))
    expect(text()).toContain('No programmes listed')
    const [id]=native.fetchGuide.mock.calls[0]!
    await click(button('Continue'))
    const pending=deferred<void>()
    native.saveSources.mockReturnValueOnce(pending.promise)
    await click(button('Add Source'))
    expect(button('Saving…').disabled).toBe(true)
    expect(text()).toContain('Save location')
    expect(text()).not.toContain('On this device, with its programmes')
    expect(text()).not.toContain('Added ')
    await navigate('/sources')
    expect(native.removeGuide.mock.calls.some(([target])=>target===id)).toBe(false)
    await act(async()=>pending.resolve())
    await settle()
    expect(native.removeGuide.mock.calls.some(([target])=>target===id)).toBe(false)
    expect(lastState().guides.some(g=>g.id===id)).toBe(true)
    expect(text()).not.toContain('Added ')
  })

  it('cleans only the exact uncommitted guide after a held native read settles following route exit', async () => {
    native.loadSources.mockResolvedValue(loaded([]))
    await mount('/sources/add')
    await chooseGuideType()
    await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!, GUIDE_URL)
    const pending = deferred<GuideSummary>()
    native.fetchGuide.mockReturnValueOnce(pending.promise)
    await click(button('Scan & Validate'))
    const [id] = native.fetchGuide.mock.calls[0]!
    expect(id).toMatch(/^gd-[a-z0-9-]+$/)
    expect(native.removeGuide).not.toHaveBeenCalled()
    await navigate('/sources')
    expect(native.removeGuide).not.toHaveBeenCalled()
    expect(native.saveSources.mock.calls.every(([saved]) => (saved as SavedState).guides.length === 0)).toBe(true)
    await act(async () => pending.resolve(summary()))
    await settle()
    expect(native.removeGuide).toHaveBeenCalledExactlyOnceWith(id,'a'.repeat(32))
    expect(native.saveSources.mock.calls.every(([saved]) => (saved as SavedState).guides.length === 0)).toBe(true)
    expect(locationKey).toBe('/sources')
    expect(text()).not.toContain('Guide read:')
  })

  it('preserves a confirmed guide after leaving setup without announcing a new Add', async () => {
    native.loadSources.mockResolvedValue(loaded([]))
    await mount('/sources/add')
    await chooseGuideType()
    await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!, GUIDE_URL)
    await click(button('Scan & Validate'))
    const [id] = native.fetchGuide.mock.calls[0]!
    await click(button('Continue'))
    const pending = deferred<void>()
    native.saveSources.mockReturnValueOnce(pending.promise)
    await click(button('Add Source'))
    const attempted = lastState()
    expect(attempted.guides).toEqual([expect.objectContaining({ id })])
    await navigate('/sources')
    await act(async () => pending.resolve())
    await settle()
    expect(native.removeGuide).not.toHaveBeenCalled()
    expect(text()).not.toContain('Added ')
    expect(text()).not.toContain('The source save could not be verified.')
  })

  it.each(['guide', 'playlist'] as const)('fences a late confirmed %s when the profile owner cycled', async kind => {
    const user={avatarColor:'#123abc',avatarIcon:'user',isKids:false,createdAt:now}
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{...user,id:'default',name:'Owner'},{...user,id:'guest',name:'Guest',createdAt:now+1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    native.loadSources.mockResolvedValue(loaded([]))
    await mount('/sources/add',true)
    if (kind === 'guide') await chooseGuideType()
    await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!,
      kind === 'guide' ? GUIDE_URL : 'https://fixture.example/lineup.m3u')
    await click(button('Scan & Validate'))
    await click(button('Continue'))
    const pending = deferred<void>()
    native.saveSources.mockReturnValueOnce(pending.promise)
    await click(button('Add Source'))
    const attempted = lastState()
    expect((kind === 'guide' ? attempted.guides : attempted.sources).length).toBeGreaterThan(0)
    await click(document.querySelector('[data-recording-owner-cycle]')!)
    await act(async () => pending.resolve())
    await settle()
    expect(native.removeGuide).not.toHaveBeenCalled()
    expect(text()).not.toContain('Added ')
    expect(text()).toContain('The source save could not be verified.')
  })

  it.each(['guide', 'playlist'] as const)('preserves a confirmed %s after same-owner route exit', async kind => {
    native.loadSources.mockResolvedValue(loaded([]))
    await mount('/sources/add')
    if (kind === 'guide') await chooseGuideType()
    await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!,
      kind === 'guide' ? GUIDE_URL : 'https://fixture.example/lineup.m3u')
    await click(button('Scan & Validate'))
    await click(button('Continue'))
    const pending = deferred<void>()
    native.saveSources.mockReturnValueOnce(pending.promise)
    await click(button('Add Source'))
    const attempted = lastState()
    expect((kind === 'guide' ? attempted.guides : attempted.sources).length).toBeGreaterThan(0)
    await navigate('/sources')
    await act(async () => pending.resolve())
    await settle()
    expect(native.removeGuide).not.toHaveBeenCalled()
    expect(text()).not.toContain('The source save could not be verified.')
    const savedId = kind === 'guide' ? attempted.guides.at(-1)!.id : attempted.sources.at(-1)!.id
    const visible = kind === 'guide' ? activeStore.guides : activeStore.playlists
    expect(visible.some(row => row.id === savedId)).toBe(true)
    expect(native.saveSources.mock.calls.some(([saved]) => saved === attempted)).toBe(true)
  })

  it.each(['changed', 'failed', 'superseded', 'other-owner', 'ack-replaced'] as const)(
    'does not confirm protection with %s readback', async mode => {
      const before: Recording = {
        id:'protect-owner',channelId:'source-owned',channelName:'Authored',channelLogo:null,programmeId:'same',title:'Authored',description:null,
        startTime:1800000000,endTime:1800003600,durationSecs:71,paddingStartMins:0,paddingEndMins:0,
        scheduledCapture:true,status:'completed',errorMessage:null,filePath:'/fixture/playlist.m3u8',
        fileSizeBytes:100,isProtected:false,seriesRuleId:null,createdAt:1799999999,
      }
      const changed = { ...before, isProtected: true }
      native.dvrGetRecordings.mockResolvedValue([before])
      await mount('/recordings')
      if (mode === 'ack-replaced') native.dvrProtectRecording.mockResolvedValueOnce(changed)
      else native.dvrProtectRecording.mockRejectedValueOnce(new Error('Authored lost reply'))
      if (mode === 'failed') native.dvrGetRecordings.mockRejectedValueOnce(new Error('Authored read failure'))
      else if (mode === 'other-owner' || mode === 'ack-replaced') native.dvrGetRecordings.mockResolvedValueOnce([{ ...changed, createdAt: 42 }])
      else if (mode === 'superseded') {
        const held = deferred<Recording[]>()
        native.dvrGetRecordings.mockReturnValueOnce(held.promise).mockResolvedValue([changed])
        let result!: Promise<Recording | null>
        await act(async () => { result = activeStore.protectRecording(before.id, true) })
        expect(activeStore.recordingScheduleChangeIds.has(before.id)).toBe(true)
        await act(async () => { await expect(activeStore.protectRecording(before.id, true)).rejects.toThrow('already pending') })
        await act(async () => { await activeStore.refreshDvrState(); held.resolve([changed]); expect(await result).toBeNull() })
        expect(native.dvrProtectRecording).toHaveBeenCalledOnce()
        return
      } else native.dvrGetRecordings.mockResolvedValueOnce([changed])
      await act(async () => { expect(await activeStore.protectRecording(before.id, true)).toBeNull() })
      expect(native.dvrProtectRecording).toHaveBeenCalledExactlyOnceWith(before.id, true)
      if (mode === 'failed') expect(activeStore.dvrAvailability).toBe('unavailable')
      else {
        expect(activeStore.recordings[0]?.isProtected).toBe(true)
        expect(activeStore.recordings[0]?.createdAt).toBe(mode === 'other-owner' || mode === 'ack-replaced' ? 42 : before.createdAt)
      }
    },
  )

  it('retains the exact guide cache and fences further source writes after route exit and an uncertain checked commit', async () => {
    native.loadSources.mockResolvedValue(loaded([]))
    await mount('/sources/add')
    await chooseGuideType()
    await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!, GUIDE_URL)
    await click(button('Scan & Validate'))
    const [id] = native.fetchGuide.mock.calls[0]!
    await click(button('Continue'))
    const pending = deferred<void>()
    native.saveSources.mockReturnValueOnce(pending.promise)
    await click(button('Add Source'))
    expect(button('Saving…').disabled).toBe(true)
    const attempted = lastState()
    expect(attempted.guides).toEqual([expect.objectContaining({ id })])
    expect(native.saveSources).toHaveBeenLastCalledWith(attempted, undefined, true, expect.objectContaining({guides:[]}),{id,publication:'a'.repeat(32)})
    const writes = native.saveSources.mock.calls.length
    const reads = native.loadSources.mock.calls.length
    await navigate('/sources')
    expect(native.removeGuide).not.toHaveBeenCalled()
    // Native may already have persisted this exact row despite losing the IPC
    // reply. Its checked receipt must not be treated as a safe refusal.
    native.loadSources.mockResolvedValueOnce({ ...attempted, notice: null })
    await act(async () => pending.reject(new Error('Authored checked commit receipt lost')))
    await settle()
    expect(native.loadSources).toHaveBeenCalledTimes(reads + 1)
    expect(native.loadSources).toHaveBeenLastCalledWith({ receiptOnly: true, sourceOperation: true })
    expect(native.saveSources).toHaveBeenCalledTimes(writes)
    expect(native.removeGuide).not.toHaveBeenCalled()
    expect(text()).toContain('The source save could not be verified.')
    expect(button('Restart Kinora')).toBeDefined()
    expect(text()).not.toContain('Added ')
    await act(async () => {
      expect(await activeStore.addCheckedGuide('gd-after-uncertain', {
        name: 'Other guide', origin: 'url', url: 'https://guides.example/other.xml', label: 'Other guide', playlists: ['pl-url1'],
      }, summary(), () => true)).toEqual({ status: 'failed' })
    })
    expect(native.saveSources).toHaveBeenCalledTimes(writes)
    expect(native.removeGuide).not.toHaveBeenCalled()
  })

  it('fences a lost checked Add reply when its ID is absent but an unrelated durable guide changed', async () => {
    native.loadSources.mockResolvedValue(loaded([]))
    await mount('/sources/add')
    await chooseGuideType()
    await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!, GUIDE_URL)
    await click(button('Scan & Validate'))
    const [id]=native.fetchGuide.mock.calls.at(-1)!
    await click(button('Continue'))
    const pending=deferred<void>()
    native.saveSources.mockReturnValueOnce(pending.promise)
    await click(button('Add Source'))
    expect(button('Saving…').disabled).toBe(true)
    const [attempted,_lease,checked,expected]=native.saveSources.mock.calls.at(-1)!
    expect(checked).toBe(true)
    expect(attempted.guides).toEqual([expect.objectContaining({id})])
    expect(expected.guides).toEqual([])
    const peer={...expected,guides:[{...savedGuide,id:'gd-peer',name:'Peer guide',url:'https://peer.example/guide.xml'}],notice:null}
    expect(peer.guides.every((row:SavedGuide)=>row.id!==id)).toBe(true)
    native.loadSources.mockResolvedValueOnce(peer)
    const writes=native.saveSources.mock.calls.length
    await act(async()=>pending.reject(new Error('Authored peer write before checked acknowledgement')));await settle()
    expect(native.loadSources).toHaveBeenLastCalledWith({receiptOnly:true,sourceOperation:true})
    expect(text()).toContain('The source save could not be verified.')
    expect(text()).not.toContain('Added ')
    expect(native.removeGuide.mock.calls.some(([target])=>target===id)).toBe(false)
    expect(native.saveSources.mock.calls.length).toBe(writes)
    await act(async()=>{
      expect(await activeStore.addCheckedGuide('gd-after-peer',{name:'Another',origin:'url',url:'https://guides.example/other.xml',label:'Other',playlists:[]},summary(),()=>true)).toEqual({status:'failed'})
    })
    expect(native.saveSources.mock.calls.length).toBe(writes)
  })

  it('retires a stale exact guide preview at conditional Add without publishing success', async () => {
    native.loadSources.mockResolvedValue(loaded([]))
    await mount('/sources/add')
    await chooseGuideType()
    await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!, GUIDE_URL)
    await click(button('Scan & Validate'))
    const [id]=native.fetchGuide.mock.calls.at(-1)!
    await click(button('Continue'))
    native.saveSources.mockRejectedValueOnce(new IngestError('cancelled','Exact native guide generation retired'))
    await click(button('Add Source'))
    await settle()
    expect(native.saveSources.mock.calls.at(-1)?.[4]).toEqual({id,publication:'a'.repeat(32)})
    expect(activeStore.guides.some(row=>row.id===id)).toBe(false)
    expect(text()).toContain('This guide preview is no longer current. Read the guide again.')
    expect(text()).not.toContain('Added ')
    expect(button('Scan & Validate')).toBeDefined()
    // A genuinely new publication may be explicitly read again.
    native.fetchGuide.mockResolvedValueOnce(summary({publication:'b'.repeat(32)}))
    await click(button('Scan & Validate'))
    await click(button('Continue'));await click(button('Add Source'));await settle()
    expect(native.saveSources.mock.calls.at(-1)?.[4]).toEqual({id,publication:'b'.repeat(32)})
    expect(activeStore.guides.some(row=>row.id===id)).toBe(true)
  })

  it('a guide read but not added is forgotten by Rust', async () => {
    native.loadSources.mockResolvedValue(loaded([]))
    await mount('/sources/add')
    await chooseGuideType()
    await typeInto(document.querySelector<HTMLInputElement>('input[type=url]')!, GUIDE_URL)
    await click(button('Scan & Validate'))
    const [id] = native.fetchGuide.mock.calls[0] ?? []
    await navigate('/sources')
    expect(native.removeGuide).toHaveBeenCalledWith(id,'a'.repeat(32))
    expect(native.saveSources.mock.calls.every(([saved]) => (saved as SavedState).guides.length === 0)).toBe(true)
  })

  it('from a file: the file goes to Rust (never a path), and errors are shown as Rust wrote them', async () => {
    native.loadSources.mockResolvedValue(loaded([]))
    native.readGuideFile.mockRejectedValueOnce(new IngestError('not-guide', 'The guide declares its own XML entities, which Kinora does not allow.'))
    await mount('/sources/add')
    await chooseGuideType()
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!
    expect(input.accept).toContain('.gz')
    const file = new File(['<tv/>'], 'uk-guide.xml.gz')
    Object.defineProperty(input, 'files', { configurable: true, value: [file] })
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
    await settle()
    expect(text()).toContain('The guide declares its own XML entities, which Kinora does not allow.')
    native.readGuideFile.mockResolvedValueOnce(summary())
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
    await settle()
    const [id, sent] = native.readGuideFile.mock.calls.at(-1) ?? []
    expect(id).toMatch(/^gd-/)
    expect(sent).toBe(file)
    expect((document.querySelector<HTMLInputElement>('.add-form input.input'))?.value).toBe('uk-guide')
  })
})

describe('managing a guide', () => {
  it('keeps EPG diagnostics read-only when manual XMLTV mapping is disabled', async () => {
    const mapped = { channel: channelId('tvg:one'), guide: savedGuide.id, xmltvId: 'One.uk' }
    native.loadSources.mockResolvedValue(loaded([savedGuide], [mapped]))
    setFeatureFlag('epgChannelMapping', false)
    await mount('/live')
    expect(activeStore.mappings).toEqual([mapped])
    expect(document.querySelector('button[aria-label^="Match "][aria-label$=" to an XMLTV guide"]')).toBeNull()
    const openDiagnostics = async () => {
      await click(document.querySelector('button[aria-label="Live TV tools"]')!)
      await click(document.querySelector('button[aria-label="View EPG guide diagnostics and channel mapping"]')!)
    }
    await openDiagnostics()
    expect(document.querySelector('.epg-channel-info')).not.toBeNull()
    expect(document.querySelector('button[title="Map or edit XMLTV match"]')).toBeNull()
    expect(document.querySelector('button[title="Clear manual mapping"]')).toBeNull()
    expect(text()).not.toContain('Auto-Match')
    await act(async () => { setFeatureFlag('epgChannelMapping', true) })
    await settle()
    expect(document.querySelector('button[title="Map or edit XMLTV match"]')).not.toBeNull()
    expect(document.querySelector('button[title="Clear manual mapping"]')).not.toBeNull()
    expect(activeStore.mappings).toEqual([mapped])
  })
  it('refreshes match metadata when a channel is hand-mapped to its existing guide id', async () => {
    listings['gone.uk'] = { id: 'gone.uk', programmes: [show('Gone Channel Listing', -10, 20)] }
    await mount('/live')
    const channel = activeStore.findChannel(channelId('tvg:gone'))!
    expect(activeStore.guideMatch(channel)).toMatchObject({ state: 'matched', manual: false })
    native.guideProgrammes.mockClear()

    await act(async () => activeStore.setMapping(channel.id, savedGuide.id, 'gone.uk'))
    await settle()

    expect(activeStore.guideMatch(channel)).toMatchObject({ state: 'matched', manual: true })
    expect(native.guideProgrammes.mock.calls.some((call) => {
      const [queries, from, to] = call as unknown as [GuideQuery[], number, number]
      return from <= now && now < to && queries.some((query) => query.guide === savedGuide.id && query.ids.includes('gone.uk'))
    })).toBe(true)
  })

  it('updates programme selection when a playlist leaves a guide but native query IDs do not change', async () => {
    const primary = { ...playlist, channels: playlist.channels.slice(0, 1) }
    const other: SavedSource = {
      ...primary, id: 'pl-other', name: 'Sibling lineup', origin: 'file', url: null, label: 'sibling.m3u',
      channels: primary.channels.map((channel) => ({ ...channel, name: 'Sibling channel' })),
    }
    const guideA = { ...savedGuide, playlists: [primary.id, other.id] }
    const guideB = { ...savedGuide, id: 'gd-g2', name: 'Second guide', playlists: [primary.id] }
    native.loadSources.mockResolvedValue({ sources: [primary, other], guides: [guideA, guideB], mappings: [], notice: null })
    native.fetchPlaylist.mockResolvedValue({ ...fresh, channels: fresh.channels.slice(0, 1) })
    native.fetchGuide.mockResolvedValue(summary())
    native.guideProgrammes.mockImplementation(async (queries: GuideQuery[], from: number, to: number): Promise<GuideAnswer[]> =>
      queries.map(({ guide, ids }) => {
        const firstGuide = guide === guideA.id
        const xmlId = firstGuide ? 'Station.First' : 'Station.Second'
        return {
          guide, loaded: true, matches: ids.map((id) => ({ id, channel: xmlId })),
          programmes: ids.length > 0 && from <= now && now < to
            ? [show(firstGuide ? 'First guide listing' : 'Second guide listing', -20, 20, { channel: xmlId })] : [],
        }
      }),
    )
    await mount('/sources')

    const primaryChannelId = channelId('tvg:one')
    const otherChannelId = primaryChannelId.replace(primary.id, other.id)
    const title = (id: string) => activeStore.programmeAt(activeStore.findChannel(id)!, now)?.title
    const currentDayQueries = () => native.guideProgrammes.mock.calls
      .filter(([, from, to]) => from <= now && now < to).at(-1)?.[0]
    const unchangedQueries = [{ guide: guideA.id, ids: ['One.uk'] }, { guide: guideB.id, ids: ['One.uk'] }]
    expect(currentDayQueries()).toEqual(unchangedQueries)
    expect(title(primaryChannelId)).toBe('First guide listing')
    expect(title(otherChannelId)).toBe('First guide listing')
    native.guideProgrammes.mockClear()

    await act(async () => activeStore.setGuidePlaylists(guideA.id, [other.id]))
    await settle()

    expect(lastState().guides.find((guide) => guide.id === guideA.id)?.playlists).toEqual([other.id])
    expect(title(primaryChannelId)).toBe('Second guide listing')
    expect(title(otherChannelId)).toBe('First guide listing')
    expect(currentDayQueries()).toEqual([{ guide: guideB.id, ids: ['One.uk'] }])
  })

  const openMissingPicker = async () => {
    await mount('/sources')
    await openSource('UK guide')
    const row = [...document.querySelectorAll('.guide-missing li')].find(node => node.textContent?.includes('Gone Channel'))!
    await click(row.querySelector('button')!)
  }

  it('keeps the search through failed and short native indexes and only offers verified matches', async () => {
    native.guideChannels.mockRejectedValueOnce(new Error('Private failure'))
      .mockResolvedValueOnce([{ id: 'partial', name: 'Gone' }])
      .mockResolvedValueOnce([{ id: 'Gone.Real', name: 'Gone (real id)' }, { id: 'One.uk', name: 'One' }])
    await openMissingPicker()
    const picker = () => document.querySelector('.match-picker')!
    expect(picker().textContent).toContain('Could not read')
    expect(picker().textContent).not.toMatch(/No guide channel|Private failure|Loading/)
    await typeInto(picker().querySelector('input')!, 'gone')
    await click(picker().querySelector('button')!)
    expect(picker().querySelector('li')).toBeNull()
    await click(picker().querySelector('button')!)
    expect(picker().querySelector('input')?.value).toBe('gone')
    expect(picker().querySelectorAll('li')).toHaveLength(1)
    expect(native.guideChannels).toHaveBeenCalledTimes(3)
    expect(activeStore.mappings).toEqual([])
  })

  it('retires an index when the same guide gets a new publication with the same channel count', async () => {
    const held = deferred<{ id: string; name: string }[]>()
    native.guideChannels.mockReturnValueOnce(held.promise)
    await openMissingPicker()
    expect(document.querySelector('.match-picker')?.textContent).toContain('Loading')
    native.fetchGuide.mockResolvedValueOnce(summary({ publication: 'c'.repeat(32) }))
    await act(async () => { await activeStore.refreshGuide(activeStore.guides[0]!) })
    await settle()
    await act(async () => held.resolve([{ id: 'stale', name: 'Old' }, { id: 'old', name: 'Old' }]))
    await settle()
    expect(native.guideChannels).toHaveBeenLastCalledWith('gd-g1', 'c'.repeat(32))
    expect(document.querySelector('.match-picker')?.textContent).toContain('Gone.Real')
    expect(document.querySelector('.match-picker')?.textContent).not.toContain('stale')
    expect(activeStore.mappings).toEqual([])
  })

  it('keeps a previous index out of edit controls after a failed refresh', async () => {
    native.fetchGuide.mockRejectedValue(new Error('Unavailable'))
    await openMissingPicker()
    expect(document.querySelector('.match-picker')?.textContent).toContain('Refresh this guide')
    expect(document.querySelector('.match-picker li')).toBeNull()
    expect(native.guideChannels).not.toHaveBeenCalled()
  })

  it('shows an unconfirmed mapping when the programme read fails after selection', async () => {
    await openMissingPicker()
    native.guideProgrammes.mockRejectedValue(new Error('Unavailable'))
    await click(document.querySelectorAll('.match-picker li button')[1]!)
    expect(text()).toContain('Unconfirmed manual mapping to Gone.Real')
    expect(text()).not.toContain('Matched by hand to Gone.Real')
    expect(text()).not.toContain('Checking which channels')
  })

  it('matching a channel by hand: searched, chosen, saved and used', async () => {
    listings['gone.real'] = { id: 'Gone.Real', programmes: [show('Found Show', -10, 50)] }
    await mount('/sources')
    await openSource('UK guide')
    expect(text()).toContain('1 of 3 channels matched to this guide by guide id')
    expect(text()).toContain('2 not matched, so they show no programmes')
    const goneRow = [...document.querySelectorAll('.guide-missing li')].find((l) => l.textContent?.includes('Gone Channel'))!
    expect(goneRow.textContent).toContain('Its guide id is not in this guide')
    await click([...goneRow.querySelectorAll('button')].find((b) => b.textContent?.includes('Match by hand'))!)
    expect(native.guideChannels).toHaveBeenCalledWith('gd-g1', 'a'.repeat(32))
    expect(document.querySelectorAll('.match-picker li')).toHaveLength(2) // nothing is suggested from the name: the list starts unfiltered
    await typeInto(document.querySelector<HTMLInputElement>('.match-picker input')!, 'gone')
    expect(document.querySelectorAll('.match-picker li')).toHaveLength(1)
    await click(document.querySelector('.match-picker li button')!)
    expect(lastState().mappings).toEqual([{ channel: channelId('tvg:gone'), guide: 'gd-g1', xmltvId: 'Gone.Real' }])
    expect(text()).toContain('Matched by hand to Gone.Real')
    await navigate('/live')
    expect(row('Gone Channel').textContent).toContain('Found Show')
  })

  it('choosing which playlists use a guide is saved', async () => {
    await mount('/sources')
    await openSource('UK guide')
    await click(document.querySelector('[aria-label="Use UK guide for Web lineup"]')!)
    expect(lastState().guides[0]?.playlists).toEqual([])
    await navigate('/live')
    expect(row('Channel One').textContent).toContain('No guide for this playlist')
  })

  it('removing a guide forgets its programmes and hand matches, and nothing else', async () => {
    native.loadSources.mockResolvedValue(loaded([savedGuide], [{ channel: channelId('tvg:gone'), guide: 'gd-g1', xmltvId: 'Gone.Real' }]))
    localStorage.setItem('kinora.library.v1', JSON.stringify({ favourites: [`channel:${channelId('tvg:one')}`], history: [] }))
    await mount('/sources')
    await openSource('UK guide')
    await click(button('Remove'))
    expect(text()).toContain('Your channels, favourites and history are not affected.')
    // Mount refreshed the URL guide and persisted its newer success timestamp.
    const durableBefore = lastState()
    expect(durableBefore.guides).toEqual([{ ...savedGuide, lastSuccess: now }])
    await click(button('Remove source'))
    expect(native.removeGuide).not.toHaveBeenCalled()
    expect(native.removeSavedGuide).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({guides:[],mappings:[],sources:[expect.objectContaining({id:'pl-url1'})]}),durableBefore,'gd-g1')
    expect(JSON.parse(localStorage.getItem('kinora.library.v1') ?? '{}').favourites).toEqual([`channel:${channelId('tvg:one')}`])
  })

  it('shows pending orphan cleanup without hiding verified saved sources', async () => {
    native.loadSources.mockResolvedValue({ ...loaded([savedGuide]), guideCleanupPending: true })
    await mount('/sources')
    expect(activeStore.guideCleanupPending).toBe(true)
    expect(activeStore.storageNotice).toBeNull()
    expect(activeStore.guides.map(guide => guide.id)).toEqual([savedGuide.id])
    expect(text()).toContain('could not finish removing old unowned guide cache data')
    await openSource(savedGuide.name)
    expect(native.removeGuide).not.toHaveBeenCalled()
  })

  it('keeps XMLTV cache and hand matches until the shared writer acknowledges a retry', async () => {
    const target = { ...savedGuide, origin: 'file' as const, url: null, label: 'cached.xml' }
    const sibling = { ...target, id: 'gd-sibling', name: 'Sibling guide' }
    const mappings = [
      { channel: channelId('tvg:gone'), guide: target.id, xmltvId: 'Gone.Real' },
      { channel: channelId('tvg:one'), guide: sibling.id, xmltvId: 'One.uk' },
    ]
    localStorage.setItem('kinora.library.v2', JSON.stringify({ favourites: [`channel:${channelId('tvg:one')}`] }))
    native.loadSources.mockResolvedValue(loaded([target, sibling], mappings))
    await mount('/sources')
    const libraryBefore = localStorage.getItem('kinora.library.v2')
    const durableBefore = lastState()
    const rejection = deferred<'removed'|'cache-pending'>()
    native.removeSavedGuide.mockReturnValueOnce(rejection.promise)
    await openSource(target.name)
    await click(button('Remove'))
    await click(button('Remove source'))
    expect(text()).toContain('Saving this change')
    expect(activeStore.mappings).toEqual(mappings)
    expect(activeStore.guides.some((guide) => guide.id === target.id)).toBe(true)
    expect(native.removeGuide).not.toHaveBeenCalled()
    // A rejected invocation may have committed. Model an exact independent
    // durable read of the last acknowledged document, not the stale boot fixture.
    expect(native.removeSavedGuide.mock.calls[0]?.[1]).toEqual(durableBefore)
    native.loadSources.mockResolvedValueOnce({ ...durableBefore, notice: null })
    await act(async () => rejection.reject(new Error('Fixture write denied')))
    await settle()
    expect(native.loadSources).toHaveBeenLastCalledWith({receiptOnly:true,sourceOperation:true})
    expect(text()).toContain('The guide and saved listings are unchanged.')
    expect(activeStore.mappings).toEqual(mappings)
    expect(native.removeGuide).not.toHaveBeenCalled()
    expect(localStorage.getItem('kinora.library.v2')).toBe(libraryBefore)

    const accepted = deferred<'removed'|'cache-pending'>()
    native.removeSavedGuide.mockReturnValueOnce(accepted.promise)
    await click(button('Retry removal'))
    await act(async () => activeStore.setGuidePlaylists(sibling.id, []))
    expect(native.removeGuide).not.toHaveBeenCalled()
    await act(async () => accepted.resolve('cache-pending'))
    await settle()
    expect(native.removeGuide).not.toHaveBeenCalled()
    expect(native.removeSavedGuide).toHaveBeenCalledTimes(2)
    expect(native.removeSavedGuide.mock.calls.at(-1)?.[2]).toBe(target.id)
    expect(lastState()).toMatchObject({ guides: [{ id: sibling.id, playlists: [] }], mappings: [mappings[1]] })
    expect(activeStore.mappings).toEqual([mappings[1]])
    expect(localStorage.getItem('kinora.library.v2')).toBe(libraryBefore)
    expect(text()).toContain('Removed UK guide from Sources. Saved listings cleanup could not be confirmed.')
    expect(text()).not.toContain('Removed UK guide and its programmes')
  })

  it('fences removal retries when rejected native removal has no exact durable outcome', async () => {
    const target = { ...savedGuide, origin: 'file' as const, url: null, label: 'cached.xml' }
    const mapping = { channel: channelId('tvg:gone'), guide: target.id, xmltvId: 'Gone.Real' }
    native.loadSources.mockResolvedValue(loaded([target], [mapping]))
    await mount('/sources')
    const before = lastState()
    const pending = deferred<'removed'|'cache-pending'>()
    native.removeSavedGuide.mockReturnValueOnce(pending.promise)
    await openSource(target.name)
    await click(button('Remove'))
    await click(button('Remove source'))
    const writes = native.saveSources.mock.calls.length
    expect(native.removeSavedGuide.mock.calls[0]?.[1]).toEqual(before)
    // A conflicting durable document is neither the pre-image nor the proposed
    // removal. It must not be overwritten or presented as unchanged.
    native.loadSources.mockResolvedValueOnce({ ...before, guides: before.guides.map(guide => ({ ...guide, name: 'Independent change' })), notice: null })
    await act(async () => pending.reject(new Error('Fixture receipt lost')))
    await settle()
    expect(native.loadSources).toHaveBeenLastCalledWith({receiptOnly:true,sourceOperation:true})
    expect(text()).toContain('Guide removal could not be verified.')
    expect(text()).not.toContain('The guide and saved listings are unchanged.')
    expect(button('Restart Kinora')).toBeDefined()
    expect(button('Retry removal')).toBeUndefined()
    expect(activeStore.guides.some(guide => guide.id === target.id)).toBe(true)
    expect(activeStore.mappings).toEqual([mapping])
    expect(native.removeGuide).not.toHaveBeenCalled()
    expect(native.saveSources).toHaveBeenCalledTimes(writes)
  })

  it('hides a bridge-free session guide without claiming persisted removal or native cache cleanup', async () => {
    native.inNativeShell.mockReturnValue(false)
    native.loadSources.mockResolvedValue(null)
    localStorage.setItem('kinora.library.v2', JSON.stringify({ favourites: ['movie:harbour-lights'] }))
    const initialGuides = [
      guideMatching.createGuide('gd-session', { name: 'Session guide', origin: 'file', url: null, label: 'session.xml', playlists: [] }, summary(), Date.now()),
      guideMatching.createGuide('gd-other', { name: 'Other guide', origin: 'file', url: null, label: 'other.xml', playlists: [] }, summary(), Date.now()),
    ]
    await mount('/sources', false, false, initialGuides)
    const storedLibrary = localStorage.getItem('kinora.library.v2')
    await openSource('Session guide')
    await click(button('Remove'))
    await click(button('Remove source'))
    expect(text()).toContain('Hidden Session guide for this session. Saved listings were not changed.')
    expect(activeStore.guides.map((guide) => guide.id)).toEqual(['gd-other'])
    expect(localStorage.getItem('kinora.library.v2')).toBe(storedLibrary)
    expect(native.saveSources).not.toHaveBeenCalled()
    expect(native.removeGuide).not.toHaveBeenCalled()
  })

  it('removing a playlist takes it out of its guides and drops its hand matches', async () => {
    native.loadSources.mockResolvedValue(loaded([savedGuide], [{ channel: channelId('tvg:gone'), guide: 'gd-g1', xmltvId: 'Gone.Real' }]))
    await mount('/sources')
    await openSource('Web lineup')
    await click(button('Remove'))
    await click(button('Remove source'))
    expect(lastState()).toEqual({ xtreamSources: [], sources: [], guides: [expect.objectContaining({ id: 'gd-g1', playlists: [] })], mappings: [] })
  })

  it('the data export holds no guide address or token', async () => {
    const exported: Blob[] = []
    Object.assign(URL, { createObjectURL: vi.fn((b: Blob) => { exported.push(b); return 'blob:x' }), revokeObjectURL: vi.fn() })
    await mount('/settings/data')
    await click(button('Export'))
    const json = await exported[0]!.text()
    for (const s of [...SECRETS, 'guides.example']) expect(json).not.toContain(s)
  })
})
