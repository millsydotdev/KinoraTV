import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { Channel, Programme } from '../data/types'
import { startOfDay } from '../data/channels'
import { cleanChannelTitle } from '../lib/cleanTitle'
import { clock } from '../lib/time'
import { deriveChannelBadges } from '../lib/qualityBadges'
import type { BroadcastHubLevel } from '../lib/playerOverlayController'
import { Icon } from './Icon'
import { ChannelMark, ProgrammeArt, hasProgrammeArtwork } from './ui'
import { useArtworkRegistryRevision } from '../lib/useArtwork'
import { AgeRatingBadge, ratingSystemFromSource } from './AgeRatingBadge'
import { TechnicalBadge } from './TechnicalBadges'
import { isCatchupSupportedChannel } from '../lib/xtreamCatchup'
import { focusAndReveal } from '../lib/remoteNav'
import './BroadcastHub.css'

export type HubStreamStatus = 'playing' | 'paused' | 'connecting' | 'buffering' | 'reconnecting' | 'failed' | 'demo' | 'unconfirmed'

export interface BroadcastHubProps {
  level: Exclude<BroadcastHubLevel, 'hidden'>
  activeChannel: Channel
  channels: Channel[]
  recentChannelIds: string[]
  favouriteIds: string[]
  streamStatus?: HubStreamStatus
  livePositionKnown?: boolean
  isConnecting?: boolean
  isRecording?: boolean
  isDelayed?: boolean
  timeshiftOffsetLabel?: string
  pinned?: boolean
  panelSize?: 'compact' | 'standard' | 'wide'
  panelPosition?: 'start' | 'center' | 'end'
  showExtras?: boolean
  showProgrammeArt?: boolean
  showMediaRatings?: boolean
  panelDensity?: 'standard' | 'compact' | 'comfortable'
  compactDismissMs?: 3500 | 8000 | 0
  onCompactTimeout?: () => void
  now: number
  timeFormat: '24h' | '12h'
  programmeAt: (ch: Channel, at: number) => Programme | undefined
  nextProgramme: (ch: Channel, at: number) => Programme | undefined
  scheduleFor: (ch: Channel, dayStart: number) => Programme[]
  hasReminder?: (progId: string) => boolean
  onToggleReminder?: (ch: Channel, prog: Programme) => void
  onToggleFavourite?: (ch: Channel) => void
  onToggleRecord?: (ch: Channel, prog?: Programme) => void
  recordingActionFor?: (ch: Channel) => 'start' | 'stop' | 'unavailable'
  onTogglePin?: () => void
  onTuneChannel: (ch: Channel) => void
  onOpenFullGuide: (channel: Channel, programme?: Programme, query?: string) => void
  onOpenSources: () => void
  onOpenDiagnostics?: () => void
  onConfigureGuide?: () => void
  onSetLevel: (level: Exclude<BroadcastHubLevel, 'hidden'>) => void
  onClose: () => void
}

type BrowseFilter = 'all' | 'favourites' | 'recent' | 'catchup' | { group: string }
const builtinBrowseFilterLabels = new Set(['all', 'favourites', 'recent', 'catchup'])

function browseGroupLabel(group: string): string {
  const comparableLabel = group.trim().toLowerCase().replace(/[\s-]+/g, '')
  return builtinBrowseFilterLabels.has(comparableLabel) ? `Group: ${group}` : group
}

export function BroadcastHub({
  level,
  activeChannel,
  channels,
  recentChannelIds,
  favouriteIds,
  streamStatus,
  livePositionKnown = false,
  isConnecting = false,
  isRecording = false,
  isDelayed = false,
  timeshiftOffsetLabel,
  pinned = false,
  panelSize = 'standard',
  panelPosition = 'center',
  showExtras = true,
  showProgrammeArt = true,
  showMediaRatings = true,
  panelDensity = 'standard',
  compactDismissMs = 3500,
  onCompactTimeout,
  now,
  timeFormat,
  programmeAt,
  nextProgramme,
  scheduleFor,
  hasReminder,
  onToggleReminder,
  onToggleFavourite,
  onToggleRecord,
  recordingActionFor,
  onTogglePin,
  onTuneChannel,
  onOpenFullGuide,
  onOpenSources,
  onOpenDiagnostics,
  onConfigureGuide,
  onSetLevel,
  onClose,
}: BroadcastHubProps) {
  useArtworkRegistryRevision()
  const [previewChannelId, setPreviewChannelId] = useState<string>(activeChannel.id)
  const [selectedProgIndex, setSelectedProgIndex] = useState<number>(0)
  const [selectedProgramme, setSelectedProgramme] = useState<{ channelId: string; id: string; start: number; day: number } | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<BrowseFilter>('all')
  const [browseLimit, setBrowseLimit] = useState(16)
  const [miniGuideMode, setMiniGuideMode] = useState<'grid' | 'list'>('grid')
  const [gridOffsetHours, setGridOffsetHours] = useState<number>(0)
  const compactSection = useRef<HTMLElement>(null)
  const [bannerInteraction, setBannerInteraction] = useState(0)
  const restartCompactClock = () => {
    if (level === 'compact') setBannerInteraction(value => value + 1)
  }
  useEffect(() => {
    if (level !== 'compact' || !compactDismissMs || pinned || !onCompactTimeout) return
    const timer = window.setTimeout(() => {
      // Even a pending expiry must not remove a banner being activated.
      const banner = compactSection.current
      if (banner?.contains(document.activeElement) || banner?.matches(':hover')) return
      onCompactTimeout()
    }, compactDismissMs)
    return () => window.clearTimeout(timer)
  }, [activeChannel.id, level, pinned, bannerInteraction, compactDismissMs, onCompactTimeout])
  const nextDetailsRequested = useRef(false)
  const synopsisTitleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (level !== 'synopsis' || !nextDetailsRequested.current) return
    nextDetailsRequested.current = false
    synopsisTitleRef.current?.focus()
  }, [level])

  const resolvedStatus: HubStreamStatus = streamStatus ?? (isConnecting ? 'connecting' : 'unconfirmed')
  const actuallyPlaying = resolvedStatus === 'playing'
  const delayedPlayback = livePositionKnown && isDelayed && (actuallyPlaying || resolvedStatus === 'paused')
  const activeChannelName = activeChannel.cleanName || cleanChannelTitle(activeChannel.name)
  const activeChannelNote = actuallyPlaying
    ? `Currently ${delayedPlayback ? 'playing delayed' : 'watching'}: ${activeChannelName}`
    : resolvedStatus === 'paused' ? `Paused on: ${activeChannelName}`
      : resolvedStatus === 'demo' ? `Selected sample: ${activeChannelName}`
        : `Selected channel: ${activeChannelName}`

  // Keep preview synced when the active channel changes externally
  useEffect(() => {
    setPreviewChannelId(activeChannel.id)
    setSelectedProgIndex(0)
    setSelectedProgramme(null)
  }, [activeChannel.id])

  const previewChannel = useMemo(
    () => channels.find((c) => c.id === previewChannelId) ?? activeChannel,
    [channels, previewChannelId, activeChannel],
  )
  if (previewChannel.id !== previewChannelId) setPreviewChannelId(previewChannel.id)
  const isPreviewingOther = previewChannel.id !== activeChannel.id
  const previewRecordingAction = recordingActionFor?.(previewChannel)
    ?? (isRecording && !isPreviewingOther ? 'stop' : 'start')
  const previewIndex = useMemo(
    () => Math.max(0, channels.findIndex((c) => c.id === previewChannel.id)),
    [channels, previewChannel.id],
  )

  const currentProg = programmeAt(previewChannel, now)
  const upcomingProg = nextProgramme(previewChannel, now)
  const daySchedule = useMemo(
    () => scheduleFor(previewChannel, startOfDay(now)),
    [scheduleFor, previewChannel, now],
  )
  const upcomingList = useMemo(
    () => daySchedule.filter((p) => p.stop > now).slice(0, 6),
    [daySchedule, now],
  )
  // A selection is an exact airing identity, not a frozen programme payload.
  // Refresh corrections to the same airing are visible; a removed or replaced
  // row must never silently become a neighbouring current/upcoming programme.
  const selectedCurrent = selectedProgramme?.channelId === previewChannel.id
    ? scheduleFor(previewChannel, selectedProgramme.day).find(p =>
        p.id === selectedProgramme.id && p.channelId === selectedProgramme.channelId && p.start === selectedProgramme.start)
    : undefined
  const selectedRetired = Boolean(selectedProgramme && !selectedCurrent)
  const focusedProgrammeIndex = selectedProgramme
    ? selectedCurrent ? upcomingList.findIndex(p => p.id === selectedCurrent.id && p.channelId === selectedCurrent.channelId && p.start === selectedCurrent.start) : -1
    : selectedProgIndex
  const focusedProg = selectedProgramme ? selectedCurrent : upcomingList[selectedProgIndex] ?? currentProg
  const synopsisFocusOwner = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (level !== 'synopsis' || !selectedRetired) return
    const previous = synopsisFocusOwner.current
    const focused = document.activeElement
    if (previous && !previous.isConnected && (!focused || focused === document.body || !focused.isConnected)) {
      synopsisTitleRef.current?.focus()
    }
  }, [level, selectedRetired, previewChannel.id])

  const progPct = currentProg && currentProg.stop > currentProg.start
    ? Math.max(0, Math.min(100, Math.round(((now - currentProg.start) / (currentProg.stop - currentProg.start)) * 100)))
    : 0
  const minsRemaining = currentProg && currentProg.stop > now
    ? Math.max(1, Math.round((currentProg.stop - now) / 60000))
    : null

  function programmeWindow(programme: Programme): string {
    const day = startOfDay(programme.start) === startOfDay(now)
      ? ''
      : `${new Date(programme.start).toLocaleDateString(undefined, { weekday: 'short' })} · `
    return `${day}${clock(programme.start, timeFormat)} to ${clock(programme.stop, timeFormat)}`
  }


  const groups = useMemo(() => {
    const set = new Set<string>()
    for (const ch of channels) {
      if (ch.group) set.add(ch.group)
    }
    return Array.from(set)
  }, [channels])
  const favouriteSet = useMemo(() => new Set(favouriteIds), [favouriteIds])
  const recentSet = useMemo(() => new Set(recentChannelIds), [recentChannelIds])

  const filteredChannels = useMemo(() => {
    const q = query.trim().toLowerCase()
    return channels
      .filter((ch) => {
        if (filter === 'favourites' && !favouriteSet.has(`channel:${ch.id}`)) return false
        if (filter === 'recent' && !recentSet.has(ch.id)) return false
        if (filter === 'catchup' && !isCatchupSupportedChannel(ch)) return false
        if (typeof filter === 'object' && ch.group !== filter.group) return false
        if (!q) return true
        const name = cleanChannelTitle(ch.name).toLowerCase()
        const num = String(ch.number ?? '')
        const pTitle = (programmeAt(ch, now)?.title ?? '').toLowerCase()
        return name.includes(q) || num.includes(q) || pTitle.includes(q)
      })
  }, [channels, filter, favouriteSet, recentSet, query, programmeAt, now])
  const browseChannels = filteredChannels.slice(0, browseLimit)

  const stepPreview = (delta: number) => {
    if (channels.length <= 1) return
    const nextIdx = (previewIndex + delta + channels.length) % channels.length
    const nextCh = channels[nextIdx]
    if (nextCh) {
      setPreviewChannelId(nextCh.id)
      setSelectedProgIndex(0)
      setSelectedProgramme(null)
    }
  }

  const onPreviewKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const target = event.target instanceof HTMLElement ? event.target : null
    const tab = target?.closest<HTMLElement>('[role="tab"]')
    const tabList = tab?.closest<HTMLElement>('[role="tablist"]')
    if (tab && tabList && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      const tabs = [...tabList.querySelectorAll<HTMLElement>('[role="tab"]:not(:disabled)')]
      const index = tabs.indexOf(tab)
      if (index < 0) return
      const step = event.key === 'ArrowRight' ? 1 : -1
      const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + step + tabs.length) % tabs.length
      event.preventDefault()
      event.stopPropagation()
      // Browse and Info do not open (or tune) until the focused tab is activated.
      focusAndReveal(tabs[nextIndex]!, false, document.documentElement.dataset.mode === 'tv' ? 'remote' : 'keyboard')
      return
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    if (!target?.closest('[data-bh-preview-navigation]')) return
    event.preventDefault()
    event.stopPropagation()
    stepPreview(event.key === 'ArrowLeft' ? -1 : 1)
  }

  const displayName = previewChannel.cleanName || cleanChannelTitle(previewChannel.name)
  const isFav = favouriteIds.includes(`channel:${previewChannel.id}`)
  const techBadges = deriveChannelBadges(previewChannel).slice(0, 3)
  const serverCount = previewChannel.streamOptions?.length ?? (previewChannel.streamUrl ? 1 : 0)
  const isCompact = level === 'compact'
  const isExpanded = level === 'synopsis' || level === 'browse' || level === 'mini-grid' || level === 'context'

  // Mini grid window: 120m window anchored at floor(now / 30m) + user step offset
  const baseGridStart = Math.floor(now / (30 * 60000)) * (30 * 60000)
  const gridStart = baseGridStart + gridOffsetHours * 3600000
  const gridSpanMs = 120 * 60000
  const gridEnd = gridStart + gridSpanMs
  const firstGridDay = startOfDay(gridStart)
  const lastGridDay = startOfDay(gridEnd - 1)

  function gridSchedule(channel: Channel) {
    const entries = scheduleFor(channel, firstGridDay)
    if (firstGridDay === lastGridDay) {
      return entries.filter(p => p.stop > gridStart && p.start < gridEnd)
    }
    // A listing spanning midnight can appear in both local-day reads.
    const unique = new Map<string, Programme>()
    for (const programme of [...entries, ...scheduleFor(channel, lastGridDay)]) {
      if (programme.stop > gridStart && programme.start < gridEnd) unique.set(programme.id, programme)
    }
    return [...unique.values()].sort((a, b) => a.start - b.start)
  }
  const nowLinePct = ((now - gridStart) / gridSpanMs) * 100
  const showNowLine = nowLinePct >= 0 && nowLinePct <= 100
  const gridChannels = useMemo(() => {
    const slice = channels.slice(Math.max(0, previewIndex - 1), Math.max(0, previewIndex - 1) + 5)
    return slice.length > 0 ? slice : [previewChannel]
  }, [channels, previewIndex, previewChannel])

  const renderStatusBadge = () => {
    if (isPreviewingOther) {
      return (
        <span className="bh-pill bh-pill-preview" data-testid="bh-preview-badge">
          Previewing · Not Tuned
        </span>
      )
    }
    if (resolvedStatus === 'connecting') {
      return <span className="bh-pill bh-pill-info" data-testid="bh-status-connecting">Connecting</span>
    }
    if (resolvedStatus === 'buffering') {
      return <span className="bh-pill bh-pill-info" data-testid="bh-status-buffering">Buffering</span>
    }
    if (resolvedStatus === 'reconnecting') {
      return <span className="bh-pill bh-pill-warn" data-testid="bh-status-reconnecting">Reconnecting</span>
    }
    if (resolvedStatus === 'failed') {
      return <span className="bh-pill bh-pill-bad" data-testid="bh-status-failed">Offline</span>
    }
    if (delayedPlayback) {
      return (
        <span className="bh-pill bh-pill-warn" data-testid="bh-status-delayed">
          Delayed {timeshiftOffsetLabel ?? ''}{resolvedStatus === 'paused' ? ' · Paused' : ''}
        </span>
      )
    }
    if (resolvedStatus === 'paused') {
      return <span className="bh-pill bh-pill-info" data-testid="bh-status-paused">Paused</span>
    }
    if (resolvedStatus === 'demo') {
      return <span className="bh-pill bh-pill-neutral" data-testid="bh-status-sample">Sample</span>
    }
    if (actuallyPlaying) {
      return livePositionKnown
        ? <span className="badge-live" data-testid="bh-live-badge">Live</span>
        : <span className="bh-pill bh-pill-neutral" data-testid="bh-status-playing">Playing channel</span>
    }
    return <span className="bh-pill bh-pill-neutral" data-testid="bh-status-unconfirmed">Not confirmed</span>
  }

  return (
    <section
      ref={compactSection}
      className={`broadcast-hub material-surface is-level-${level}${isCompact ? ' is-compact' : ''}${isExpanded ? ' is-expanded' : ''}${!currentProg ? ' is-no-epg' : ''}`}
      data-material-surface="broadcastHub"
      role="region"
      aria-label="Now and Next Programme Mini Guide"
      data-testid="broadcast-hub"
      data-hub-level={level}
      data-hub-size={panelSize}
      data-hub-position={panelPosition}
      data-hub-density={panelDensity}
      onPointerLeave={(event) => { if (event.pointerType !== 'touch') restartCompactClock() }}
      onBlurCapture={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) restartCompactClock()
      }}
      onKeyDown={onPreviewKeyDown}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Level 1: Content-Aware Compact Channel Capsule */}
      {isCompact ? (
        <div className="bh-compact-bar" data-testid="bh-compact-banner">
          <div className="bh-compact-identity">
            <div className="bh-logo-badge">
              <ChannelMark channel={previewChannel} size={36} />
              {previewChannel.number > 0 && (
                <span className="bh-logo-num tnum">{String(previewChannel.number).padStart(3, '0')}</span>
              )}
            </div>
            <div className="bh-compact-copy">
              <div className="bh-compact-top">
                <strong className="bh-ch-name">{displayName}</strong>
                {renderStatusBadge()}
                {isRecording && !isPreviewingOther && <span className="badge-rec">REC</span>}
              </div>
              {currentProg ? (
                <div className="bh-compact-prog">
                  <span className="bh-compact-prog-title">{currentProg.title}</span>
                  <div className="bh-compact-micro-bar" aria-hidden="true">
                    <i style={{ width: `${progPct}%` }} />
                  </div>
                  {minsRemaining && <span className="bh-compact-rem tnum">{minsRemaining}m left</span>}
                </div>
              ) : (
                <div className="bh-compact-prog is-empty">
                  <span>{previewChannel.group ? `${previewChannel.group} · ` : ''}No current programme listing</span>
                </div>
              )}
            </div>
          </div>

          <div className="bh-compact-controls">
            {isPreviewingOther && (
              <button
                type="button"
                className="bh-tune-btn"
                data-testid="bh-tune-btn"
                onClick={() => onTuneChannel(previewChannel)}
              >
                <Icon name="play" size={13} />
                <span>Tune</span>
              </button>
            )}
            <div className="bh-seg-stepper" role="group" aria-label="Preview channels" data-bh-preview-navigation>
              <button
                type="button"
                className="bh-seg-btn"
                onClick={() => stepPreview(-1)}
                aria-label="Preview previous channel"
                title="Preview previous channel (Left Arrow)"
              >
                <Icon name="left" size={14} />
              </button>
              <button
                type="button"
                className="bh-seg-btn"
                onClick={() => stepPreview(1)}
                aria-label="Preview next channel"
                title="Preview next channel (Right Arrow)"
              >
                <Icon name="right" size={14} />
              </button>
            </div>
            <button
              type="button"
              className="bh-expand-pill"
              data-testid="bh-expand-btn"
              onClick={() => onSetLevel('now-next')}
              title="Expand Broadcast Hub (I)"
            >
              <span>Expand</span>
              <Icon name="up" size={13} />
            </button>
            <button
              type="button"
              className="bh-close-btn"
              onClick={onClose}
              aria-label="Dismiss channel banner"
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Levels 2-6: Unified Transforming Header */}
          <div className="bh-header">
            <div className="bh-identity">
              <div className="bh-logo-badge">
                <ChannelMark channel={previewChannel} size={38} />
                {previewChannel.number > 0 && (
                  <span className="bh-logo-num tnum">{String(previewChannel.number).padStart(3, '0')}</span>
                )}
              </div>
              <div className="bh-id-text">
                <div className="bh-id-top">
                  <strong className="bh-ch-name">{displayName}</strong>
                  <div className="bh-id-status">
                    {renderStatusBadge()}
                    {isRecording && !isPreviewingOther && <span className="badge-rec">REC</span>}
                  </div>
                </div>
                {(showExtras || isPreviewingOther) && (
                  <div className="bh-id-sub">
                    {showExtras && previewChannel.group && <span>{previewChannel.group}</span>}
                    {showExtras && techBadges.map((b) => (
                      <TechnicalBadge key={b} format={b} compact />
                    ))}
                    {isPreviewingOther && (
                      <span className="bh-undisturbed-note">
                        {activeChannelNote}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="bh-header-actions" role="group" aria-label="Broadcast Hub actions">
              {onTogglePin && (
                <button
                  type="button"
                  className={`bh-icon-pill${pinned ? ' is-pinned' : ''}`}
                  onClick={onTogglePin}
                  aria-pressed={pinned}
                  aria-label={pinned ? 'Unpin Broadcast Hub' : 'Pin Broadcast Hub'}
                  title={pinned ? 'Unpin from screen' : 'Pin Broadcast Hub open'}
                  data-testid="bh-pin-btn"
                >
                  <Icon name="bookmark" size={14} />
                </button>
              )}
              <button
                type="button"
                className="bh-icon-pill"
                onClick={() => onSetLevel('compact')}
                aria-label="Collapse to compact banner"
                title="Collapse to compact banner"
                data-testid="bh-collapse-btn"
              >
                <Icon name="down" size={14} />
              </button>
              <button type="button" className="bh-close-btn" onClick={onClose} aria-label="Close Broadcast Hub">
                <Icon name="close" size={14} />
              </button>
            </div>
            <div className="bh-mode-tabs" role="tablist" aria-label="Broadcast Hub levels">
              <button
                type="button"
                role="tab"
                aria-selected={level === 'now-next'}
                className={`bh-tab ${level === 'now-next' ? 'is-active' : ''}`}
                data-testid="bh-mode-now-next"
                onClick={() => onSetLevel('now-next')}
              >
                Now &amp; Next
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={level === 'synopsis'}
                className={`bh-tab ${level === 'synopsis' ? 'is-active' : ''}`}
                data-testid="bh-mode-synopsis"
                onClick={() => onSetLevel('synopsis')}
              >
                Info
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={level === 'browse'}
                className={`bh-tab ${level === 'browse' ? 'is-active' : ''}`}
                data-testid="bh-mode-browse"
                onClick={() => onSetLevel('browse')}
              >
                Browse
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={level === 'mini-grid'}
                className={`bh-tab ${level === 'mini-grid' ? 'is-active' : ''}`}
                data-testid="bh-mode-mini-grid"
                onClick={() => onSetLevel('mini-grid')}
              >
                Mini Guide
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={level === 'context'}
                className={`bh-tab ${level === 'context' ? 'is-active' : ''}`}
                data-testid="bh-mode-context"
                onClick={() => onSetLevel('context')}
              >
                Channel
              </button>
            </div>
          </div>

          {/* Level 2: Now & Next with Programme Artwork */}
          {level === 'now-next' && (
            <div className="bh-now-next-grid" data-testid="bh-level-now-next">
              <div className="bh-slot bh-slot-now">
                {currentProg ? (
                  <div className="bh-slot-media-row">
                    {showExtras && showProgrammeArt && hasProgrammeArtwork(currentProg, previewChannel, true) && (
                      <div className="bh-slot-thumb">
                        <ProgrammeArt programme={currentProg} channel={previewChannel} alt={currentProg.title} backdropOnly />
                      </div>
                    )}
                    <div className="bh-slot-details">
                      <div className="bh-slot-head">
                        <span className="badge-live">Now</span>
                        <span className="bh-slot-time tnum">
                          {programmeWindow(currentProg)}{minsRemaining ? ` · ${minsRemaining}m left` : ''}
                        </span>
                        {showMediaRatings && currentProg.rating && <AgeRatingBadge rating={currentProg.rating} system={ratingSystemFromSource(currentProg.ratingSystem)} showSourceLabel />}
                      </div>
                      <h3 className="bh-slot-title">{currentProg.title}</h3>
                      <div className="bh-progress-track">
                        <div className="bh-progress-fill" style={{ width: `${progPct}%` }} />
                      </div>
                      {showExtras && currentProg.desc && (
                        <p className="bh-slot-snippet">{currentProg.desc}</p>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="bh-empty-epg-card" data-testid="bh-missing-epg">
                    <div className="bh-empty-epg-copy">
                      <strong>Programme information unavailable</strong>
                      <span>No current listing is available for {displayName}. You can still browse channels or check the guide.</span>
                    </div>
                    {onConfigureGuide && (
                      <button type="button" className="bh-mini-action" onClick={onConfigureGuide}>
                        <Icon name="guide" size={12} />
                        <span>Guide settings</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="bh-slot bh-slot-next">
                {upcomingProg ? (
                  <div className="bh-slot-details">
                    <div className="bh-slot-head">
                      <span className="bh-pill bh-pill-neutral">Up Next</span>
                      <span className="bh-slot-time tnum">{programmeWindow(upcomingProg)}</span>
                    </div>
                    <h3 className="bh-slot-title">{upcomingProg.title}</h3>
                    <div className="bh-next-actions">
                      <button
                        type="button"
                        className="bh-mini-action bh-next-details"
                        onClick={() => {
                          nextDetailsRequested.current = true
                          setSelectedProgramme({ channelId: previewChannel.id, id: upcomingProg.id, start: upcomingProg.start, day: startOfDay(upcomingProg.start) })
                          onSetLevel('synopsis')
                        }}
                      >
                        Details
                      </button>
                      {onToggleReminder && (
                        <button
                          type="button"
                          className={`bh-mini-action ${hasReminder?.(upcomingProg.id) ? 'is-active' : ''}`}
                          onClick={() => onToggleReminder(previewChannel, upcomingProg)}
                        >
                          <Icon name="bell" size={12} />
                          <span>{hasReminder?.(upcomingProg.id) ? 'Reminder Set' : 'Set Reminder'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="bh-empty-epg-copy">
                    <strong>No upcoming listings</strong>
                    <span>Check Browse or Channel Info to switch streams or connect a guide.</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Level 3: Programme Information, Artwork & Upcoming Schedule */}
          {level === 'synopsis' && (
            <div className={`bh-synopsis-layout${showProgrammeArt && hasProgrammeArtwork(focusedProg, previewChannel, true) ? ' has-art' : ''}`} data-testid="bh-level-synopsis">
              {focusedProg && showProgrammeArt && hasProgrammeArtwork(focusedProg, previewChannel, true) && (
                <div className="bh-synopsis-art">
                  <ProgrammeArt programme={focusedProg} channel={previewChannel} alt={focusedProg.title} backdropOnly />
                </div>
              )}
              <div className="bh-synopsis-body material-surface" data-material-surface="guideInfo"
                onFocusCapture={event => { if (event.target instanceof HTMLElement) synopsisFocusOwner.current = event.target }}
                onBlurCapture={event => {
                  if (event.relatedTarget instanceof HTMLElement && event.relatedTarget !== document.body && !event.currentTarget.contains(event.relatedTarget)) synopsisFocusOwner.current = null
                }}>
                {focusedProg ? (
                  <>
                    <div className="bh-slot-head">
                      <span className="bh-pill bh-pill-neutral">
                        {focusedProg.stop <= now ? 'Past' : focusedProg.id === currentProg?.id ? 'Scheduled now' : 'Upcoming'}
                      </span>
                      <span className="bh-slot-time tnum">{programmeWindow(focusedProg)}</span>
                      {showMediaRatings && focusedProg.rating && <AgeRatingBadge rating={focusedProg.rating} system={ratingSystemFromSource(focusedProg.ratingSystem)} showSourceLabel />}
                    </div>
                    <h3 className="bh-synopsis-title" ref={synopsisTitleRef} tabIndex={-1}>{focusedProg.title}</h3>
                    <div className="bh-synopsis-meta-row">
                      {focusedProg.category && <span className="bh-pill bh-pill-neutral">{focusedProg.category}</span>}
                      {focusedProg.episode && <span className="bh-pill bh-pill-neutral">{focusedProg.episode}</span>}
                      {focusedProg.isNew && <span className="bh-pill bh-pill-ok">New</span>}
                      {focusedProg.isRepeat && <span className="bh-pill bh-pill-neutral">Repeat</span>}
                    </div>
                    <p className="bh-synopsis-copy">
                      {focusedProg.desc || 'No synopsis was provided for this broadcast.'}
                    </p>
                    {upcomingList.length > 1 && (
                      <div className="bh-upcoming-strip" role="list" aria-label="Upcoming programmes">
                        {upcomingList.map((p, idx) => (
                          <button
                            key={p.id}
                            type="button"
                            className={`bh-up-chip ${idx === focusedProgrammeIndex ? 'is-selected' : ''}`}
                            aria-pressed={idx === focusedProgrammeIndex}
                            onClick={() => {
                              setSelectedProgIndex(idx)
                              setSelectedProgramme({ channelId: previewChannel.id, id: p.id, start: p.start, day: startOfDay(now) })
                            }}
                          >
                            <span className="tnum">{clock(p.start, timeFormat)}</span>
                            <span>{p.title}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="bh-empty-epg-card">
                    <div className="bh-empty-epg-copy">
                      {selectedRetired ? (
                        <>
                          <h3 className="bh-synopsis-title" ref={synopsisTitleRef} tabIndex={-1}>Selected programme unavailable</h3>
                          <span>The guide no longer confirms this airing. Select a current listing to continue.</span>
                          <button type="button" className="bh-mini-action" onClick={() => {
                            nextDetailsRequested.current = false
                            setSelectedProgramme(null)
                            setSelectedProgIndex(0)
                            onSetLevel('now-next')
                          }}>Return to Now &amp; Next</button>
                        </>
                      ) : (
                        <>
                          <strong>No programme details available</strong>
                          <span>Choose a different broadcast or check the guide source for this channel.</span>
                        </>
                      )}
                    </div>
                    {onConfigureGuide && (
                      <button type="button" className="bh-mini-action" onClick={onConfigureGuide}>
                        <Icon name="guide" size={13} />
                        <span>Open Guide Settings</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Level 4: Undisturbed Channel Browsing & Search */}
          {level === 'browse' && (
            <div className="bh-browse-pane" data-testid="bh-level-browse">
              <div className="bh-browse-controls">
                <div className="bh-search-box">
                  <Icon name="search" size={14} />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value)
                      setBrowseLimit(16)
                    }}
                    placeholder="Search channels, numbers, or programmes..."
                    aria-label="Search channels or programmes"
                  />
                </div>
                <div className="bh-filter-pills" role="group" aria-label="Filter channels">
                  <button type="button" className={`bh-chip ${filter === 'all' ? 'is-active' : ''}`} aria-pressed={filter === 'all'} onClick={() => { setFilter('all'); setBrowseLimit(16) }}>All ({channels.length})</button>
                  <button type="button" className={`bh-chip ${filter === 'favourites' ? 'is-active' : ''}`} aria-pressed={filter === 'favourites'} onClick={() => { setFilter('favourites'); setBrowseLimit(16) }}>Favourites</button>
                  <button type="button" className={`bh-chip ${filter === 'recent' ? 'is-active' : ''}`} aria-pressed={filter === 'recent'} onClick={() => { setFilter('recent'); setBrowseLimit(16) }}>Recent</button>
                  <button type="button" className={`bh-chip ${filter === 'catchup' ? 'is-active' : ''}`} aria-pressed={filter === 'catchup'} onClick={() => { setFilter('catchup'); setBrowseLimit(16) }}>Catch-Up</button>
                  {groups.map((group) => {
                    const selected = typeof filter === 'object' && filter.group === group
                    return (
                      <button
                        key={group}
                        type="button"
                        className={`bh-chip ${selected ? 'is-active' : ''}`}
                        aria-label={`Group: ${group}`}
                        aria-pressed={selected}
                        onClick={() => { setFilter({ group }); setBrowseLimit(16) }}
                      >
                        {browseGroupLabel(group)}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="bh-channel-grid" role="list">
                {filteredChannels.length === 0 ? (
                  <div className="bh-empty-epg-copy">No channels match your current filter.</div>
                ) : (
                  browseChannels.map((ch) => {
                    const chProg = programmeAt(ch, now)
                    const isActiveChannel = ch.id === activeChannel.id
                    const isWatching = isActiveChannel && actuallyPlaying
                    const isSelected = ch.id === previewChannel.id
                    return (
                      <div
                        key={ch.id}
                        className={`bh-ch-card${isWatching ? ' is-watching' : ''}${isSelected ? ' is-previewed' : ''}`}
                      >
                        <button
                          type="button"
                          className="bh-ch-card-select"
                          onClick={() => { if (ch.id !== previewChannel.id) { setPreviewChannelId(ch.id); setSelectedProgramme(null); setSelectedProgIndex(0) } }}
                          onDoubleClick={() => onTuneChannel(ch)}
                        >
                          <ChannelMark channel={ch} size={30} />
                          <div className="bh-ch-card-meta">
                            <div className="bh-ch-card-top">
                              {ch.number > 0 && <span className="bh-ch-card-num tnum">{String(ch.number).padStart(3, '0')}</span>}
                              <strong>{ch.cleanName || cleanChannelTitle(ch.name)}</strong>
                              {isActiveChannel && (
                                <span className={`bh-pill ${isWatching && !delayedPlayback ? 'bh-pill-watching' : 'bh-pill-neutral'}`}>
                                  {isWatching ? delayedPlayback ? 'Delayed' : 'Watching' : resolvedStatus === 'paused' ? 'Paused' : resolvedStatus === 'demo' ? 'Sample' : 'Selected'}
                                </span>
                              )}
                            </div>
                            <span className="bh-ch-card-prog">{chProg?.title ?? 'No programme listings'}</span>
                          </div>
                        </button>
                        {!isActiveChannel && (
                          <button
                            type="button"
                            className="bh-ch-card-tune"
                            onClick={() => onTuneChannel(ch)}
                            aria-label={`Tune ${ch.cleanName || cleanChannelTitle(ch.name)}`}
                            title="Tune channel"
                          >
                            <Icon name="play" size={12} />
                          </button>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
              {filteredChannels.length > browseChannels.length && (
                <button
                  type="button"
                  className="bh-mini-action bh-browse-more"
                  data-testid="bh-browse-more"
                  onClick={() => setBrowseLimit((count) => count + 16)}
                >
                  Show {Math.min(16, filteredChannels.length - browseChannels.length)} more channels ({browseChannels.length} of {filteredChannels.length})
                </button>
              )}
            </div>
          )}

          {/* Level 5: Interactive Mini Guide (Schedule Grid + Channel List Toggle) */}
          {level === 'mini-grid' && (
            <div className="bh-mini-grid material-surface" data-material-surface="miniGuide" data-testid="bh-level-mini-grid">
              <div className="bh-mini-toolbar material-surface" data-material-surface="guideToolbar">
                <div className="bh-seg-toggle" role="group" aria-label="Mini Guide view style">
                  <button
                    type="button"
                    className={`bh-seg-opt${miniGuideMode === 'grid' ? ' is-active' : ''}`}
                    data-testid="bh-guide-mode-grid"
                    onClick={() => setMiniGuideMode('grid')}
                  >
                    Schedule Grid
                  </button>
                  <button
                    type="button"
                    className={`bh-seg-opt${miniGuideMode === 'list' ? ' is-active' : ''}`}
                    data-testid="bh-guide-mode-list"
                    onClick={() => setMiniGuideMode('list')}
                  >
                    Channel List
                  </button>
                </div>

                {miniGuideMode === 'grid' && (
                  <div className="bh-time-nav" role="group" aria-label="Schedule time window">
                    <button
                      type="button"
                      className="bh-mini-action"
                      onClick={() => setGridOffsetHours((h) => Math.max(-4, h - 2))}
                      aria-label="Earlier 2 hours"
                    >
                      <Icon name="left" size={12} />
                      <span>-2h</span>
                    </button>
                    {gridOffsetHours !== 0 && (
                      <button
                        type="button"
                        className="bh-mini-action is-active"
                        onClick={() => setGridOffsetHours(0)}
                      >
                        Now
                      </button>
                    )}
                    <button
                      type="button"
                      className="bh-mini-action"
                      onClick={() => setGridOffsetHours((h) => Math.min(12, h + 2))}
                      aria-label="Later 2 hours"
                    >
                      <span>+2h</span>
                      <Icon name="right" size={12} />
                    </button>
                  </div>
                )}
              </div>

              {miniGuideMode === 'grid' ? (
                <>
                  <div className="bh-grid-head">
                    <span>Channel</span>
                    <div className="bh-grid-times tnum">
                      <span>{clock(gridStart, timeFormat)}</span>
                      <span>{clock(gridStart + 30 * 60000, timeFormat)}</span>
                      <span>{clock(gridStart + 60 * 60000, timeFormat)}</span>
                      <span>{clock(gridStart + 90 * 60000, timeFormat)}</span>
                    </div>
                  </div>
                  <div className="bh-grid-rows">
                    {showNowLine && (
                      <div className="bh-grid-now-line" style={{ left: `calc(154px + (100% - 154px) * ${nowLinePct / 100})` }} />
                    )}
                    {gridChannels.map((ch) => {
                      const slots = gridSchedule(ch)
                      return (
                        <div key={ch.id} className={`bh-grid-row${ch.id === activeChannel.id && actuallyPlaying ? ' is-watching' : ''}`}>
                          <button
                            type="button"
                            className="bh-grid-ch-btn"
                            onClick={() => { if (ch.id !== previewChannel.id) { setPreviewChannelId(ch.id); setSelectedProgramme(null); setSelectedProgIndex(0) } }}
                            onDoubleClick={() => onTuneChannel(ch)}
                          >
                            <ChannelMark channel={ch} size={22} />
                            <span>{ch.cleanName || cleanChannelTitle(ch.name)}</span>
                          </button>
                          <div className="bh-grid-lane">
                            {slots.length === 0 ? (
                              <div className="bh-grid-slot is-empty" style={{ left: '0%', width: '100%' }}>
                                <span>No programme listings</span>
                              </div>
                            ) : (
                              slots.map((p) => {
                                const s = Math.max(p.start, gridStart)
                                const e = Math.min(p.stop, gridStart + gridSpanMs)
                                const leftPct = ((s - gridStart) / gridSpanMs) * 100
                                const widthPct = ((e - s) / gridSpanMs) * 100
                                const onAir = p.start <= now && p.stop > now
                                const isPlaying = onAir && ch.id === activeChannel.id && actuallyPlaying && livePositionKnown && !delayedPlayback
                                const currentPlaybackLabel = !onAir || ch.id !== activeChannel.id
                                  ? ''
                                  : actuallyPlaying
                                    ? !livePositionKnown ? '' : delayedPlayback ? ', playback delayed' : ', currently playing'
                                    : resolvedStatus === 'demo' ? ', sample channel' : `, playback ${resolvedStatus}`
                                const playbackClass = onAir && ch.id === activeChannel.id
                                  ? resolvedStatus === 'buffering' ? ' is-buffering' : resolvedStatus === 'paused' ? ' is-paused' : ''
                                  : ''
                                return (
                                  <button
                                    key={p.id}
                                    type="button"
                                    className={`bh-grid-slot${onAir ? ' is-on-air' : ''}${isPlaying ? ' is-playing' : ''}${playbackClass}`}
                                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                    aria-label={`${p.title}, ${ch.cleanName || cleanChannelTitle(ch.name)}${onAir ? ', scheduled now' : ''}${currentPlaybackLabel}`}
                                    onClick={() => {
                                      setPreviewChannelId(ch.id)
                                      setSelectedProgramme({ channelId: ch.id, id: p.id, start: p.start, day: startOfDay(Math.max(p.start, gridStart)) })
                                      onSetLevel('synopsis')
                                    }}
                                  >
                                    <span>{p.start < gridStart ? `< ${p.title}` : p.title}</span>
                                  </button>
                                )
                              })
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </>
              ) : (
                <div className="bh-list-view" data-testid="bh-guide-list-view">
                  {gridChannels.map((ch) => {
                    const chNow = programmeAt(ch, now)
                    const chNext = nextProgramme(ch, now)
                    const isActiveChannel = ch.id === activeChannel.id
                    const nowPlaybackLabel = !isActiveChannel
                      ? ''
                      : actuallyPlaying
                        ? delayedPlayback ? 'Currently playing, delayed' : 'Currently playing'
                        : resolvedStatus === 'demo' ? 'Sample channel'
                          : resolvedStatus === 'failed' ? 'Playback unavailable'
                            : `Playback ${resolvedStatus}`
                    return (
                      <div key={ch.id} className={`bh-list-row${isActiveChannel && actuallyPlaying ? ' is-watching' : ''}${ch.id === previewChannel.id ? ' is-previewed' : ''}`}>
                        <button
                          type="button"
                          className="bh-list-row-main"
                          aria-pressed={ch.id === previewChannel.id}
                          onClick={() => {
                            if (ch.id !== previewChannel.id) setSelectedProgramme(null)
                            setPreviewChannelId(ch.id)
                            setSelectedProgIndex(0)
                          }}
                        >
                          <ChannelMark channel={ch} size={26} />
                          <div className="bh-list-row-id">
                            <strong><span className="sr-only">Preview </span>{ch.cleanName || cleanChannelTitle(ch.name)}</strong>
                            <span>{ch.group || 'Broadcast'}</span>
                          </div>
                          <div className="bh-list-row-now">
                            <span className="bh-list-label">Now</span>
                            <strong>{chNow?.title ?? 'No programme listings'}{nowPlaybackLabel && <span className="sr-only">, {nowPlaybackLabel}</span>}</strong>
                          </div>
                          <div className="bh-list-row-next">
                            <span className="bh-list-label">Next</span>
                            <span>{chNext ? `${clock(chNext.start, timeFormat)} · ${chNext.title}` : 'Unavailable'}</span>
                          </div>
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* Level 6: Advanced Contextual Channel Hub */}
          {level === 'context' && (
            <div className="bh-context-grid" data-testid="bh-level-context">
              <div className="bh-context-card">
                <span className="bh-context-label">Channel Identity</span>
                <dl className="bh-context-dl">
                  <dt>Channel</dt>
                  <dd>{previewChannel.number > 0 ? `${String(previewChannel.number).padStart(3, '0')} · ` : ''}{displayName}</dd>
                  <dt>Category</dt>
                  <dd>{previewChannel.group || 'Uncategorised'}</dd>
                  <dt>Stream Feeds</dt>
                  <dd>{serverCount > 0 ? `${serverCount} configured feed${serverCount === 1 ? '' : 's'}` : 'Sample / single feed'}</dd>
                  <dt>Catch-Up Archive</dt>
                  <dd>{isCatchupSupportedChannel(previewChannel)
                    ? previewChannel.tvArchiveDuration && previewChannel.tvArchiveDuration > 0
                      ? `${previewChannel.tvArchiveDuration} days reported`
                      : 'Catch-up supported; window not reported'
                    : 'Not advertised'}</dd>
                </dl>
              </div>
              <div className="bh-context-card">
                <span className="bh-context-label">Channel Actions &amp; Recovery</span>
                {isPreviewingOther && (
                  <p className="bh-context-preview-note">
                    Tune {displayName} to switch its stream source{onOpenDiagnostics ? ' or view its stream diagnostics' : ''}.
                  </p>
                )}
                <div className="bh-context-actions">
                  {!isPreviewingOther && (
                    <button type="button" className="bh-mini-action" onClick={onOpenSources}>
                      <Icon name="sources" size={13} />
                      <span>Switch Stream Source</span>
                    </button>
                  )}
                  {!isPreviewingOther && onOpenDiagnostics && (
                    <button type="button" className="bh-mini-action" onClick={onOpenDiagnostics}>
                      <Icon name="activity" size={13} />
                      <span>Stream Diagnostics</span>
                    </button>
                  )}
                  {onConfigureGuide && (
                    <button type="button" className="bh-mini-action" onClick={onConfigureGuide}>
                      <Icon name="guide" size={13} />
                      <span>Guide &amp; EPG Settings</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Contextual Action Footer */}
          <div className="bh-footer">
            <div className="bh-footer-left">
              <div className="bh-seg-stepper" role="group" aria-label="Browse adjacent channels" data-bh-preview-navigation>
                <button
                  type="button"
                  className="bh-seg-btn"
                  onClick={() => stepPreview(-1)}
                  aria-label="Preview previous channel"
                  title="Preview previous channel (Left Arrow)"
                >
                  <Icon name="left" size={14} />
                </button>
                <button
                  type="button"
                  className="bh-seg-btn"
                  onClick={() => stepPreview(1)}
                  aria-label="Preview next channel"
                  title="Preview next channel (Right Arrow)"
                >
                  <Icon name="right" size={14} />
                </button>
              </div>
              {isPreviewingOther && (
                <button
                  type="button"
                  className="bh-tune-btn"
                  data-testid="bh-tune-btn"
                  onClick={() => onTuneChannel(previewChannel)}
                >
                  <Icon name="play" size={13} />
                  <span>Tune {displayName}</span>
                </button>
              )}
              {onToggleFavourite && (
                <button
                  type="button"
                  className={`bh-mini-action ${isFav ? 'is-active' : ''}`}
                  aria-pressed={isFav}
                  onClick={() => onToggleFavourite(previewChannel)}
                >
                  <Icon name="heart" size={13} />
                  <span>{isFav ? 'Favourited' : 'Favourite'}</span>
                </button>
              )}
              {onToggleRecord && previewRecordingAction !== 'unavailable' && (
                <button
                  type="button"
                  className={`bh-mini-action ${previewRecordingAction === 'stop' ? 'is-rec' : ''}`}
                  onClick={() => onToggleRecord(previewChannel, currentProg)}
                >
                  <Icon name="record" size={13} />
                  <span>{previewRecordingAction === 'stop' ? 'Stop REC' : 'Record'}</span>
                </button>
              )}
              {!isPreviewingOther && level !== 'context' && (
                <button type="button" className="bh-mini-action" onClick={onOpenSources}>
                  <Icon name="sources" size={13} />
                  <span>Sources{serverCount > 0 ? ` (${serverCount})` : ''}</span>
                </button>
              )}
            </div>
            <button type="button" className="bh-mini-action" onClick={() => onOpenFullGuide(previewChannel, focusedProg, query)}>
              <Icon name="guide" size={13} />
              <span>Full Guide</span>
            </button>
          </div>
        </>
      )}
    </section>
  )
}
