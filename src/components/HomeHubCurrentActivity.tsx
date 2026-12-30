import { useId } from 'react'
import { DEFAULT_HOME_HUB_ACTIVITY_VISIBILITY, type HomeHubActivityVisibility } from '../lib/contentWidgetRegistry'
import type { Channel } from '../data/types'
import type { PlaybackStatus } from '../lib/playback'
import type { UniversalPlaybackContextValue } from '../state/playbackContext'
import { useProfiles } from '../state/profiles'
import { useBackgroundTasks, type BackgroundTask } from './BackgroundTaskCenter'

const liveStatus: Record<Exclude<PlaybackStatus, 'playing' | 'idle' | 'ended'>, string> = {
  loading: 'Connecting',
  buffering: 'Buffering',
  paused: 'Paused',
  error: 'Playback failed',
  unsupported: 'Playback unavailable',
}

const taskOutcome: Record<Exclude<BackgroundTask['status'], 'running'>, string> = {
  completed: 'Finished',
  failed: 'Failed',
  cancelled: 'Cancelled',
  unconfirmed: 'Not confirmed',
}

type PlaybackRead = Pick<UniversalPlaybackContextValue, 'activeStream' | 'playbackState' | 'ready' | 'hasCurrentTrackReport' | 'telemetryStateCurrent'>

type PreviewPlayback = {
  channelName: string
  text: string
  playing: boolean
}

type LivePlaybackPresentation =
  | { previewPlayback: PreviewPlayback; activityStatus: null }
  | { previewPlayback?: undefined; activityStatus: string }

/** A read from the existing player and current lineup; it starts no work. */
export function presentHomeHubLivePlayback(
  { activeStream, playbackState, ready, hasCurrentTrackReport, telemetryStateCurrent }: PlaybackRead,
  findChannel: (id: string) => Channel | undefined,
  previewChannel?: Channel,
): LivePlaybackPresentation {
  const selected = activeStream?.isLive ? activeStream.channel : undefined
  const channel = selected ? findChannel(selected.id) : undefined
  const status = playbackState.status
  const telemetryCurrent = telemetryStateCurrent === true
  // An ended status belongs to non-live playback, including during handoff.
  if (!channel || !selected || !channel.sourceId || channel.sourceId !== selected.sourceId ||
    !channel.streamUrl || channel.streamUrl !== selected.streamUrl || status === 'idle' || status === 'ended') {
    return { activityStatus: 'No active live TV' }
  }
  // A generic terminal report cannot honestly be attributed to a new title.
  if ((status === 'error' || status === 'unsupported') && telemetryCurrent) return { activityStatus: liveStatus[status] }

  // Readiness alone can still belong to the just-retired URL/attempt.
  const hasDecoder = telemetryCurrent && ready && hasCurrentTrackReport === true
  const label = !hasDecoder || status === 'loading' ? 'Connecting'
    : status === 'playing' ? 'Playing' : liveStatus[status]
  const channelName = channel.cleanName ?? channel.name
  const samePreview = previewChannel && previewChannel.id === channel.id &&
    previewChannel.sourceId === channel.sourceId && previewChannel.streamUrl === channel.streamUrl &&
    activeStream?.streamUrl === channel.streamUrl
  // The preview hosts the shared current status only where it would be a
  // duplicate. Keep Pause/detail in Activity rather than changing the CTA.
  if (samePreview && status !== 'paused') return {
    previewPlayback: { channelName, text: label, playing: label === 'Playing' },
    activityStatus: null,
  }
  return { activityStatus: `${channelName} · ${label}` }
}

export function HomeHubLivePlaybackBadge({ playback, playbackLabel, scheduleText }: {
  playback?: PreviewPlayback
  playbackLabel: string
  scheduleText: string
}) {
  return playback ? (
    <span className={`home-mini-schedule-status${playback.playing ? ' is-playing' : ''}`} role="status" aria-label={playbackLabel}>
      <span className="sr-only">{playback.channelName} · </span>{playback.text}
    </span>
  ) : <span className="home-mini-schedule-status">{scheduleText}</span>
}

interface CurrentActivityProps {
  title: string
  playbackLabel: string
  tasksLabel: string
  activityStatus: string | null
  visibility?: HomeHubActivityVisibility
}

/** Read-only composition for an already open host. It starts no work. */
export function HomeHubCurrentActivity({ title, playbackLabel, tasksLabel, activityStatus, visibility = DEFAULT_HOME_HUB_ACTIVITY_VISIBILITY }: CurrentActivityProps) {
  const id = useId()
  const { activeProfile: { id: profileId } } = useProfiles()
  const { tasks } = useBackgroundTasks()

  // The task provider keeps ownership, details and writes. This compact view
  // reports only this profile's own counts/outcomes; no operation metadata.
  let running = 0
  let latest: BackgroundTask | undefined
  for (const task of tasks) {
    if (task.actorId !== profileId) continue
    if (task.status === 'running') running += 1
    else if (!latest || (task.completedAt ?? 0) > (latest.completedAt ?? 0)) latest = task
  }
  const lastOutcome = latest && latest.status !== 'running'
    ? latest.status === 'completed' && (latest.warningCount ?? 0) > 0
      ? 'Finished with warnings' : taskOutcome[latest.status]
    : undefined

  const showPlayback = visibility.playback && activityStatus !== null
  if (!showPlayback && !visibility.tasks) return null

  return (
    <section className="home-library-hud" aria-labelledby={id}>
      <strong id={id}>{title}</strong>
      {showPlayback && (
        <div role="group" aria-label={playbackLabel}>
          <strong>{playbackLabel}</strong>
          <div role="status">{activityStatus}</div>
        </div>
      )}
      {visibility.tasks && <div role="group" aria-label={tasksLabel}>
        <strong>{tasksLabel}</strong>
        <div role="status">
          {running > 0 ? `${running} running` : 'No tasks running'}
          {lastOutcome ? ` · Last task: ${lastOutcome}` : ''}
        </div>
      </div>}
    </section>
  )
}
