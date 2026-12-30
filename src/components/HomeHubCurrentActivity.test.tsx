// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { Channel } from '../data/types'
import type { PlaybackState } from '../lib/playback'
import { ProfileProvider, useProfiles } from '../state/profiles'
import type { ActiveStreamItem } from '../state/playbackContext'
import { BackgroundTaskProvider, useBackgroundTasks } from './BackgroundTaskCenter'
import { HomeHubCurrentActivity, HomeHubLivePlaybackBadge, presentHomeHubLivePlayback } from './HomeHubCurrentActivity'

const decoder = {
  activeStream: null as ActiveStreamItem | null,
  playbackState: { status: 'idle', message: null, canRetry: false } as PlaybackState,
  ready: false,
  hasCurrentTrackReport: false,
  telemetryStateCurrent: true,
  lineup: new Map<string, Channel>(),
}

const labels = { title: 'Current activity', playbackLabel: 'Live TV playback', tasksLabel: 'Background tasks' }
const owned: Channel = {
  id: 'authored:activity', number: 9, name: 'Owned station', group: 'fixture', categories: ['fixture'], logoUrl: null,
  mark: { text: 'TV', tone: '#222' },
  hd: false, sourceId: 'authored-source', tvgId: null, streamUrl: 'https://fixture.invalid/clip.webm',
}

it('uses only the current exact live video state, never a tune intent or an ineligible source', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const show = () => act(async () => root.render(
    <HomeHubCurrentActivity {...labels} activityStatus={presentHomeHubLivePlayback(decoder, id => decoder.lineup.get(id)).activityStatus} />,
  ))
  const state = () => host.querySelector('[aria-label="Live TV playback"] [role="status"]')?.textContent
  try {
    decoder.lineup.set(owned.id, owned)
    await show()
    expect(state()).toBe('No active live TV')
    decoder.activeStream = { channel: owned, title: 'Not the permission authority', streamUrl: owned.streamUrl!, isLive: true }
    decoder.playbackState = { status: 'loading', message: 'internal only', canRetry: false }
    await show()
    expect(state()).toBe('Owned station · Connecting')
    decoder.playbackState = { status: 'playing', message: null, canRetry: false }
    await show()
    expect(state()).toBe('Owned station · Connecting')
    decoder.ready = true
    await show()
    expect(state()).toBe('Owned station · Connecting')
    decoder.hasCurrentTrackReport = true
    await show()
    expect(state()).toBe('Owned station · Playing')
    const replacement = { ...owned, id: 'authored:replacement', name: 'Replacement station' }
    decoder.lineup.set(replacement.id, replacement)
    decoder.activeStream = { ...decoder.activeStream!, channel: replacement }
    decoder.hasCurrentTrackReport = false
    await show()
    expect(state()).toBe('Replacement station · Connecting')
    decoder.activeStream = { ...decoder.activeStream!, channel: owned }
    decoder.hasCurrentTrackReport = true
    decoder.playbackState = { status: 'paused', message: null, canRetry: false }
    await show()
    expect(state()).toBe('Owned station · Paused')
    // The retired non-live status can be rendered with a new live selection
    // before the real decoder starts. Do not report it under the new channel.
    decoder.activeStream = { ...decoder.activeStream!, channel: replacement }
    decoder.hasCurrentTrackReport = false
    decoder.playbackState = { status: 'ended', message: null, canRetry: false }
    await show()
    expect(state()).toBe('No active live TV')
    decoder.playbackState = { status: 'loading', message: null, canRetry: false }
    await show()
    expect(state()).toBe('Replacement station · Connecting')
    decoder.activeStream = { ...decoder.activeStream!, channel: owned }
    decoder.playbackState = { status: 'unsupported', message: 'internal only', canRetry: false }
    await show()
    expect(state()).toBe('Playback unavailable')
    expect(host.textContent).not.toContain('internal only')
    expect(host.textContent).not.toContain(owned.streamUrl)
    decoder.lineup.set(owned.id, { ...owned, streamUrl: 'https://fixture.invalid/a-different-clip.webm' })
    await show()
    expect(state()).toBe('No active live TV')
    decoder.lineup.set(owned.id, owned)
    decoder.activeStream = { ...decoder.activeStream!, isLive: false }
    await show()
    expect(state()).toBe('No active live TV')
    decoder.activeStream = null
    await show()
    expect(state()).toBe('No active live TV')
  } finally {
    await act(async () => root.unmount())
    host.remove()
    decoder.lineup.clear()
    decoder.activeStream = null
    decoder.ready = false
    decoder.hasCurrentTrackReport = false
    decoder.playbackState = { status: 'idle', message: null, canRetry: false }
    vi.unstubAllGlobals()
  }
})

it('does not attribute a retired terminal telemetry status to the newly selected live channel', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const next = { ...owned, id: 'authored:next', name: 'Next station' }
  const state = {
    activeStream: { channel: next, title: next.name, streamUrl: next.streamUrl!, isLive: true },
    playbackState: { status: 'unsupported', message: 'old decoder detail', canRetry: false } as PlaybackState,
    ready: false,
    hasCurrentTrackReport: false,
    telemetryStateCurrent: false,
  }
  try {
    for (const status of ['error', 'unsupported'] as const) {
      state.playbackState = { status, message: 'old decoder detail', canRetry: false }
      const { activityStatus } = presentHomeHubLivePlayback(state, id => id === next.id ? next : undefined)
      await act(async () => root.render(<HomeHubCurrentActivity {...labels} activityStatus={activityStatus} />))
      expect(host.querySelector('[aria-label="Live TV playback"] [role="status"]')?.textContent).toBe('Next station · Connecting')
      expect(host.textContent).not.toContain('Playback unavailable')
      expect(host.textContent).not.toContain('Playback failed')
      expect(host.textContent).not.toContain('old decoder detail')
    }
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it('renders one accessible decoder status in the matching preview and keeps distinct/paused detail in Activity', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const sameTitleOther = { ...owned, id: 'authored:other', sourceId: 'another-source' }
  const sameIdOtherSource = { ...owned, sourceId: 'another-source' }
  const state = {
    activeStream: { channel: owned, title: owned.name, streamUrl: owned.streamUrl!, isLive: true },
    playbackState: { status: 'playing', message: null, canRetry: false } as PlaybackState,
    ready: true,
    hasCurrentTrackReport: true,
    telemetryStateCurrent: true,
  }
  const show = (preview: Channel) => {
    const { previewPlayback, activityStatus } = presentHomeHubLivePlayback(state, id => id === owned.id ? owned : undefined, preview)
    return act(async () => root.render(<>
      <section aria-label="Live television preview">
        <HomeHubLivePlaybackBadge playback={previewPlayback} playbackLabel={labels.playbackLabel} scheduleText="On schedule" />
      </section>
      <HomeHubCurrentActivity {...labels} activityStatus={activityStatus} />
    </>))
  }
  const previewStatus = () => host.querySelector('[aria-label="Live television preview"] [role="status"]')
  const activity = () => host.querySelector('[aria-label="Live TV playback"][role="group"]')
  const task = () => host.querySelector('[aria-label="Background tasks"] [role="status"]')
  try {
    await show(owned)
    expect(previewStatus()?.getAttribute('aria-label')).toBe(labels.playbackLabel)
    expect(previewStatus()?.textContent).toBe('Owned station · Playing')
    expect(activity()).toBeNull()
    const tasks = task()
    expect(tasks?.textContent).toBe('No tasks running')

    state.playbackState = { status: 'buffering', message: null, canRetry: false }
    await show(owned)
    expect(previewStatus()?.textContent).toBe('Owned station · Buffering')
    expect(activity()).toBeNull()
    state.hasCurrentTrackReport = false
    await show(owned)
    expect(previewStatus()?.textContent).toBe('Owned station · Connecting')
    expect(activity()).toBeNull()

    state.hasCurrentTrackReport = true
    state.playbackState = { status: 'playing', message: null, canRetry: false }
    for (const preview of [sameTitleOther, sameIdOtherSource]) {
      await show(preview)
      expect(previewStatus()).toBeNull()
      expect(activity()?.querySelector('[role="status"]')?.textContent).toBe('Owned station · Playing')
      expect(host.querySelector('[aria-label="Live television preview"]')?.textContent).toBe('On schedule')
    }
    state.activeStream.streamUrl = 'https://fixture.invalid/other-source-variant.webm'
    await show(owned)
    expect(previewStatus()).toBeNull()
    expect(activity()?.querySelector('[role="status"]')?.textContent).toBe('Owned station · Playing')
    state.activeStream.streamUrl = owned.streamUrl!
    state.playbackState = { status: 'paused', message: null, canRetry: false }
    await show(owned)
    expect(previewStatus()).toBeNull()
    expect(activity()?.querySelector('[role="status"]')?.textContent).toBe('Owned station · Paused')
    state.playbackState = { status: 'unsupported', message: 'internal only', canRetry: false }
    await show(owned)
    expect(previewStatus()).toBeNull()
    expect(activity()?.querySelector('[role="status"]')?.textContent).toBe('Playback unavailable')
    expect(task()).toBe(tasks)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it('reads real task-provider lifecycle and keeps the scoped view truthful after profile switch and return', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const profilesKey = 'kinora.profiles.v1'
  const activeKey = 'kinora.active_profile.v1'
  const prior = [localStorage.getItem(profilesKey), localStorage.getItem(activeKey)]
  localStorage.setItem(profilesKey, JSON.stringify([
    { id: 'default', name: 'Owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 },
    { id: 'activity_guest', name: 'Guest', avatarColor: '#2580cb', avatarIcon: 'user', isKids: false, createdAt: 2 },
  ]))
  localStorage.setItem(activeKey, 'default')
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  let taskId = ''
  function Fixture() {
    const [showTasks, setShowTasks] = useState(true)
    const [showPlayback, setShowPlayback] = useState(true)
    const { startTask, failTask, completeTask, clearCompleted } = useBackgroundTasks()
    const { switchProfile } = useProfiles()
    return <>
      <button type="button" id="start" onClick={() => { taskId = startTask('Authored scan', 'Tracking actual work') }}>Start</button>
      <button type="button" id="fail" onClick={() => failTask(taskId, 'Authored failure detail')}>Fail</button>
      <button type="button" id="complete" onClick={() => completeTask(taskId, '0 indexed', 1)}>Finish</button>
      <button type="button" id="clear" onClick={clearCompleted}>Clear</button>
      <button type="button" id="guest" onClick={() => switchProfile('activity_guest')}>Guest</button>
      <button type="button" id="owner" onClick={() => switchProfile('default')}>Owner</button>
      <button type="button" id="toggle-tasks" onClick={() => setShowTasks(value => !value)}>Toggle tasks</button>
      <button type="button" id="toggle-playback" onClick={() => setShowPlayback(value => !value)}>Toggle playback</button>
      <HomeHubCurrentActivity {...labels} activityStatus="No active live TV" visibility={{ playback: showPlayback, tasks: showTasks }} />
    </>
  }
  const click = (id: string) => act(async () => host.querySelector<HTMLButtonElement>('#' + id)!.click())
  const state = () => host.querySelector('[aria-label="Background tasks"] [role="status"]')?.textContent
  try {
    await act(async () => root.render(<ProfileProvider><BackgroundTaskProvider><Fixture /></BackgroundTaskProvider></ProfileProvider>))
    expect(state()).toBe('No tasks running')
    await click('start')
    expect(state()).toBe('1 running')
    await click('toggle-tasks')
    expect(state()).toBeUndefined()
    expect(host.textContent).toContain('No active live TV')
    await click('toggle-playback')
    expect(host.querySelector('section.home-library-hud')).toBeNull()
    await click('toggle-tasks')
    expect(state()).toBe('1 running')
    expect(host.textContent).not.toContain('No active live TV')
    await click('toggle-playback')
    await click('guest')
    expect(state()).toBe('No tasks running')
    await click('owner')
    expect(state()).toBe('1 running')
    await click('fail')
    expect(state()).toBe('No tasks running · Last task: Failed')
    expect(host.textContent).not.toContain('Authored failure detail')
    await click('clear')
    await click('start')
    await click('complete')
    expect(state()).toBe('No tasks running · Last task: Finished with warnings')
    expect(host.textContent).not.toContain(taskId)
    await click('guest')
    expect(state()).toBe('No tasks running')
  } finally {
    await act(async () => root.unmount())
    host.remove()
    ;[profilesKey, activeKey].forEach((key, i) => prior[i] === null ? localStorage.removeItem(key) : localStorage.setItem(key, prior[i]!))
    vi.unstubAllGlobals()
  }
})
