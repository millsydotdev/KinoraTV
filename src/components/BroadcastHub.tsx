import { useEffect, useMemo, useState } from 'react'
import type { Channel, Programme } from '../data/types'
import { startOfDay } from '../data/channels'
import { cleanChannelTitle } from '../lib/cleanTitle'
import { clock } from '../lib/time'
import { deriveChannelBadges } from '../lib/qualityBadges'
import type { BroadcastHubLevel } from '../lib/playerOverlayController'
import { Icon } from './Icon'
import { ChannelMark, ProgrammeArt } from './ui'
import { AgeRatingBadge } from './AgeRatingBadge'
import { TechnicalBadge } from './TechnicalBadges'
import './BroadcastHub.css'

export interface BroadcastHubProps {
  level: Exclude<BroadcastHubLevel, 'hidden'>
  activeChannel: Channel
  channels: Channel[]
  recentChannelIds: string[]
  favouriteIds: string[]
  isConnecting?: boolean
  isRecording?: boolean
  isDelayed?: boolean
  timeshiftOffsetLabel?: string
  now: number
  timeFormat: '24h' | '12h'
  programmeAt: (ch: Channel, at: number) => Programme | undefined
  nextProgramme: (ch: Channel, at: number) => Programme | undefined
  scheduleFor: (ch: Channel, dayStart: number) => Programme[]
  hasReminder?: (progId: string) => boolean
  onToggleReminder?: (ch: Channel, prog: Programme) => void
  onToggleFavourite?: (ch: Channel) => void
  onToggleRecord?: (ch: Channel, prog?: Programme) => void
  onTuneChannel: (ch: Channel) => void
  onOpenFullGuide: () => void
  onOpenSources: () => void
  onSetLevel: (level: Exclude<BroadcastHubLevel, 'hidden'>) => void
  onClose: () => void
}

type BrowseFilter = 'all' | 'favourites' | 'recent' | 'catchup' | string

export function BroadcastHub({
  level,
  activeChannel,
  channels,
  recentChannelIds,
  favouriteIds,
  isConnecting = false,
  isRecording = false,
  isDelayed = false,
  timeshiftOffsetLabel,
  now,
  timeFormat,
  programmeAt,
  nextProgramme,
  scheduleFor,
  hasReminder,
  onToggleReminder,
  onToggleFavourite,
  onToggleRecord,
  onTuneChannel,
  onOpenFullGuide,
  onOpenSources,
  onSetLevel,
  onClose,
}: BroadcastHubProps) {
  const [previewChannelId, setPreviewChannelId] = useState<string>(activeChannel.id)
  const [selectedProgIndex, setSelectedProgIndex] = useState<number>(0)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<BrowseFilter>('all')

  // Keep preview synced when the active channel changes externally
  useEffect(() => {
    setPreviewChannelId(activeChannel.id)
    setSelectedProgIndex(0)
  }, [activeChannel.id])

  const previewChannel = useMemo(
    () => channels.find((c) => c.id === previewChannelId) ?? activeChannel,
    [channels, previewChannelId, activeChannel],
  )
  const isPreviewingOther = previewChannel.id !== activeChannel.id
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
    () => daySchedule.filter((p) => p.stop > now).slice(0, 5),
    [daySchedule, now],
  )
  const focusedProg = upcomingList[selectedProgIndex] ?? currentProg

  const progPct = currentProg && currentProg.stop > currentProg.start
    ? Math.max(0, Math.min(100, Math.round(((now - currentProg.start) / (currentProg.stop - currentProg.start)) * 100)))
    : 0
  const minsRemaining = currentProg && currentProg.stop > now
    ? Math.max(1, Math.round((currentProg.stop - now) / 60000))
    : null

  const groups = useMemo(() => {
    const set = new Set<string>()
    for (const ch of channels) {
      if (ch.group) set.add(ch.group)
    }
    return Array.from(set).slice(0, 6)
  }, [channels])

  const filteredChannels = useMemo(() => {
    const q = query.trim().toLowerCase()
    return channels
      .filter((ch) => {
        if (filter === 'favourites' && !favouriteIds.includes(`channel:${ch.id}`)) return false
        if (filter === 'recent' && !recentChannelIds.includes(ch.id)) return false
        if (filter === 'catchup' && ch.tvArchive !== 1) return false
        if (!['all', 'favourites', 'recent', 'catchup'].includes(filter) && ch.group !== filter) return false
        if (!q) return true
        const name = cleanChannelTitle(ch.name).toLowerCase()
        const num = String(ch.number ?? '')
        const pTitle = (programmeAt(ch, now)?.title ?? '').toLowerCase()
        return name.includes(q) || num.includes(q) || pTitle.includes(q)
      })
      .slice(0, 12)
  }, [channels, filter, favouriteIds, recentChannelIds, query, programmeAt, now])

  const stepPreview = (delta: number) => {
    if (channels.length <= 1) return
    const nextIdx = (previewIndex + delta + channels.length) % channels.length
    const nextCh = channels[nextIdx]
    if (nextCh) {
      setPreviewChannelId(nextCh.id)
      setSelectedProgIndex(0)
    }
  }

  // Keyboard navigation inside the hub: Left/Right browse channels without tuning; Enter confirms tune
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        stepPreview(-1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        stepPreview(1)
      } else if (e.key === 'Enter' && isPreviewingOther) {
        e.preventDefault()
        onTuneChannel(previewChannel)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const displayName = previewChannel.cleanName || cleanChannelTitle(previewChannel.name)
  const isFav = favouriteIds.includes(`channel:${previewChannel.id}`)
  const techBadges = deriveChannelBadges(previewChannel).slice(0, 3)
  const serverCount = previewChannel.streamOptions?.length ?? 0
  const isExpanded = level === 'synopsis' || level === 'browse' || level === 'mini-grid'

  // Mini grid window: 120m window anchored at floor(now / 30m)
  const gridStart = Math.floor(now / (30 * 60000)) * (30 * 60000)
  const gridSpanMs = 120 * 60000
  const nowLinePct = Math.max(0, Math.min(100, ((now - gridStart) / gridSpanMs) * 100))
  const gridChannels = useMemo(() => {
    const slice = channels.slice(Math.max(0, previewIndex - 1), Math.max(0, previewIndex - 1) + 4)
    return slice.length > 0 ? slice : [previewChannel]
  }, [channels, previewIndex, previewChannel])

  return (
    <section
      className={`broadcast-hub is-level-${level}${isExpanded ? ' is-expanded' : ''}`}
      role="region"
      aria-label="Now and Next Programme Mini Guide"
      data-testid="broadcast-hub"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Top Identity & Mode Switcher Row */}
      <div className="bh-header">
        <div className="bh-identity">
          <button
            type="button"
            className="bh-step-btn"
            onClick={() => stepPreview(-1)}
            aria-label="Preview previous channel"
            title="Preview previous channel (Left Arrow)"
          >
            <Icon name="left" size={15} />
          </button>
          <ChannelMark channel={previewChannel} size={40} />
          <div className="bh-id-text">
            <div className="bh-id-top">
              {previewChannel.number != null && (
                <span className="bh-ch-num tnum">{String(previewChannel.number).padStart(3, '0')}</span>
              )}
              <strong className="bh-ch-name">{displayName}</strong>
              {isConnecting ? (
                <span className="bh-pill bh-pill-warn">Connecting...</span>
              ) : isPreviewingOther ? (
                <span className="bh-pill bh-pill-preview" data-testid="bh-preview-badge">
                  Previewing · Not Tuned
                </span>
              ) : (
                <span className="bh-pill bh-pill-watching" data-testid="bh-watching-badge">
                  Watching
                </span>
              )}
              {!isPreviewingOther && isDelayed && timeshiftOffsetLabel ? (
                <span className="badge-delay tnum">{timeshiftOffsetLabel}</span>
              ) : (
                <span className="badge-live">Live</span>
              )}
              {isRecording && !isPreviewingOther && (
                <span className="badge-rec">REC</span>
              )}
            </div>
            <div className="bh-id-sub">
              {isPreviewingOther ? (
                <span>
                  Playing: <strong>{activeChannel.cleanName || cleanChannelTitle(activeChannel.name)}</strong> (undisturbed)
                </span>
              ) : (
                <>
                  <span>{previewChannel.group || 'Live Television'}</span>
                  {serverCount > 1 && <span>· {serverCount} servers</span>}
                  {previewChannel.tvArchive === 1 && <span className="bh-pill bh-pill-ok">Catch-Up</span>}
                </>
              )}
              {techBadges.map((b) => (
                <TechnicalBadge key={b} format={b} compact />
              ))}
            </div>
          </div>
          <button
            type="button"
            className="bh-step-btn"
            onClick={() => stepPreview(1)}
            aria-label="Preview next channel"
            title="Preview next channel (Right Arrow)"
          >
            <Icon name="right" size={15} />
          </button>
        </div>

        <div className="bh-header-actions">
          {isPreviewingOther && (
            <button
              type="button"
              className="bh-tune-btn"
              onClick={() => onTuneChannel(previewChannel)}
              data-testid="bh-tune-btn"
            >
              <Icon name="play" size={13} />
              <span>Tune {displayName}</span>
            </button>
          )}
          <div className="bh-mode-tabs" role="tablist" aria-label="Broadcast Hub views">
            <button
              type="button"
              role="tab"
              aria-selected={level === 'now-next' || level === 'compact'}
              className={`bh-tab ${level === 'now-next' || level === 'compact' ? 'is-active' : ''}`}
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
              Mini Grid
            </button>
          </div>
          <button type="button" className="bh-close-btn" onClick={onClose} aria-label="Close Broadcast Hub">
            <Icon name="close" size={15} />
          </button>
        </div>
      </div>

      {/* L2: Now & Next View */}
      {(level === 'compact' || level === 'now-next') && (
        <div className="bh-now-next-grid">
          <div className="bh-slot bh-slot-now">
            {currentProg ? (
              <>
                <div className="bh-slot-head">
                  <span className="badge-live">Now</span>
                  <strong className="bh-slot-title">{currentProg.title}</strong>
                  {currentProg.rating && <AgeRatingBadge rating={currentProg.rating} />}
                  <span className="bh-slot-time tnum">
                    {clock(currentProg.start, timeFormat)} - {clock(currentProg.stop, timeFormat)}
                    {minsRemaining ? ` · ${minsRemaining}m left` : ''}
                  </span>
                </div>
                <div className="bh-progress-track">
                  <div className="bh-progress-fill" style={{ width: `${progPct}%` }} />
                </div>
              </>
            ) : (
              <div className="bh-empty-epg">
                <span>No programme listings attached for this channel. Live stream continues normally.</span>
              </div>
            )}
          </div>

          <div className="bh-slot bh-slot-next">
            {upcomingProg ? (
              <div className="bh-slot-head">
                <span className="bh-pill bh-pill-neutral">Next</span>
                <span className="bh-slot-title">{upcomingProg.title}</span>
                <span className="bh-slot-time tnum">
                  {clock(upcomingProg.start, timeFormat)} - {clock(upcomingProg.stop, timeFormat)}
                </span>
                {onToggleReminder && (
                  <button
                    type="button"
                    className={`bh-mini-action ${hasReminder?.(upcomingProg.id) ? 'is-active' : ''}`}
                    onClick={() => onToggleReminder(previewChannel, upcomingProg)}
                  >
                    <Icon name="bell" size={12} />
                    <span>{hasReminder?.(upcomingProg.id) ? 'Reminded' : 'Remind'}</span>
                  </button>
                )}
              </div>
            ) : (
              <span className="bh-empty-epg">No upcoming schedule data available.</span>
            )}
          </div>
        </div>
      )}

      {/* L3a: Programme Synopsis, Artwork & Upcoming Schedule */}
      {level === 'synopsis' && (
        <div className="bh-synopsis-layout">
          <div className="bh-synopsis-art">
            {focusedProg && (focusedProg.art || focusedProg.icon) ? (
              <ProgrammeArt programme={focusedProg} channel={previewChannel} alt={focusedProg.title} backdropOnly />
            ) : (
              <div className="bh-art-fallback">
                <ChannelMark channel={previewChannel} size={48} />
                <span>{displayName}</span>
              </div>
            )}
          </div>
          <div className="bh-synopsis-body">
            {focusedProg ? (
              <>
                <div className="bh-slot-head">
                  <span className={focusedProg.id === currentProg?.id ? 'badge-live' : 'bh-pill bh-pill-neutral'}>
                    {focusedProg.id === currentProg?.id ? 'On Now' : 'Upcoming'}
                  </span>
                  <strong className="bh-synopsis-title">{focusedProg.title}</strong>
                  {focusedProg.rating && <AgeRatingBadge rating={focusedProg.rating} />}
                  <span className="bh-slot-time tnum">
                    {clock(focusedProg.start, timeFormat)} - {clock(focusedProg.stop, timeFormat)}
                  </span>
                </div>
                <p className="bh-synopsis-copy">
                  {focusedProg.desc || 'No extended synopsis provided by the attached XMLTV guide.'}
                </p>
                {upcomingList.length > 1 && (
                  <div className="bh-upcoming-strip" role="list" aria-label="Upcoming programmes">
                    {upcomingList.map((p, idx) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`bh-up-chip ${idx === selectedProgIndex ? 'is-selected' : ''}`}
                        onClick={() => setSelectedProgIndex(idx)}
                      >
                        <span className="tnum">{clock(p.start, timeFormat)}</span>
                        <span>{p.title}</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="bh-empty-epg">
                <strong>No Programme Guide Attached</strong>
                <p>Connect an XMLTV feed in Sources to inspect synopses, episode details, and set reminders.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* L3b: Channel & Programme Search + Groups + Favourites + History */}
      {level === 'browse' && (
        <div className="bh-browse-pane">
          <div className="bh-browse-controls">
            <div className="bh-search-box">
              <Icon name="search" size={14} />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search channels or programmes..."
                aria-label="Search channels or programmes"
              />
            </div>
            <div className="bh-filter-pills">
              <button type="button" className={`bh-chip ${filter === 'all' ? 'is-active' : ''}`} onClick={() => setFilter('all')}>All ({channels.length})</button>
              <button type="button" className={`bh-chip ${filter === 'favourites' ? 'is-active' : ''}`} onClick={() => setFilter('favourites')}>Favourites</button>
              <button type="button" className={`bh-chip ${filter === 'recent' ? 'is-active' : ''}`} onClick={() => setFilter('recent')}>Recent</button>
              <button type="button" className={`bh-chip ${filter === 'catchup' ? 'is-active' : ''}`} onClick={() => setFilter('catchup')}>Catch-Up</button>
              {groups.map((g) => (
                <button key={g} type="button" className={`bh-chip ${filter === g ? 'is-active' : ''}`} onClick={() => setFilter(g)}>{g}</button>
              ))}
            </div>
          </div>

          <div className="bh-channel-grid" role="list">
            {filteredChannels.length === 0 ? (
              <div className="bh-empty-epg">No channels match your current filter.</div>
            ) : (
              filteredChannels.map((ch) => {
                const chProg = programmeAt(ch, now)
                const isWatching = ch.id === activeChannel.id
                const isSelected = ch.id === previewChannel.id
                return (
                  <button
                    key={ch.id}
                    type="button"
                    className={`bh-ch-card${isWatching ? ' is-watching' : ''}${isSelected ? ' is-previewed' : ''}`}
                    onClick={() => setPreviewChannelId(ch.id)}
                    onDoubleClick={() => onTuneChannel(ch)}
                  >
                    <ChannelMark channel={ch} size={30} />
                    <div className="bh-ch-card-meta">
                      <div className="bh-ch-card-top">
                        <strong>{ch.cleanName || cleanChannelTitle(ch.name)}</strong>
                        {isWatching && <span className="bh-pill bh-pill-watching">Watching</span>}
                      </div>
                      <span className="bh-ch-card-prog">{chProg?.title ?? 'Live Broadcast'}</span>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* L4: Mini Proportional Schedule Grid */}
      {level === 'mini-grid' && (
        <div className="bh-mini-grid">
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
            <div className="bh-grid-now-line" style={{ left: `calc(150px + (100% - 150px) * ${nowLinePct / 100})` }} />
            {gridChannels.map((ch) => {
              const slots = scheduleFor(ch, startOfDay(now)).filter(
                (p) => p.stop > gridStart && p.start < gridStart + gridSpanMs,
              )
              return (
                <div key={ch.id} className={`bh-grid-row${ch.id === activeChannel.id ? ' is-watching' : ''}`}>
                  <button
                    type="button"
                    className="bh-grid-ch-btn"
                    onClick={() => setPreviewChannelId(ch.id)}
                    onDoubleClick={() => onTuneChannel(ch)}
                  >
                    <ChannelMark channel={ch} size={22} />
                    <span>{ch.cleanName || cleanChannelTitle(ch.name)}</span>
                  </button>
                  <div className="bh-grid-lane">
                    {slots.length === 0 ? (
                      <div className="bh-grid-slot" style={{ left: '0%', width: '100%' }}>
                        <span>No listings</span>
                      </div>
                    ) : (
                      slots.map((p) => {
                        const s = Math.max(p.start, gridStart)
                        const e = Math.min(p.stop, gridStart + gridSpanMs)
                        const leftPct = ((s - gridStart) / gridSpanMs) * 100
                        const widthPct = Math.max(4, ((e - s) / gridSpanMs) * 100)
                        const onAir = p.start <= now && p.stop > now
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={`bh-grid-slot${onAir ? ' is-on-air' : ''}`}
                            style={{ left: `${leftPct}%`, width: `calc(${widthPct}% - 3px)` }}
                            onClick={() => {
                              setPreviewChannelId(ch.id)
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
        </div>
      )}

      {/* Contextual Action Footer */}
      <div className="bh-footer">
        <div className="bh-footer-left">
          {onToggleFavourite && (
            <button
              type="button"
              className={`bh-mini-action ${isFav ? 'is-active' : ''}`}
              onClick={() => onToggleFavourite(previewChannel)}
            >
              <Icon name="heart" size={13} />
              <span>{isFav ? 'Favourited' : 'Favourite'}</span>
            </button>
          )}
          {onToggleRecord && (
            <button
              type="button"
              className={`bh-mini-action ${isRecording && !isPreviewingOther ? 'is-rec' : ''}`}
              onClick={() => onToggleRecord(previewChannel, currentProg)}
            >
              <Icon name="record" size={13} />
              <span>{isRecording && !isPreviewingOther ? 'Stop REC' : 'Record'}</span>
            </button>
          )}
          <button type="button" className="bh-mini-action" onClick={onOpenSources}>
            <Icon name="sources" size={13} />
            <span>Sources{serverCount > 0 ? ` (${serverCount})` : ''}</span>
          </button>
        </div>
        <button type="button" className="bh-mini-action" onClick={onOpenFullGuide}>
          <Icon name="guide" size={13} />
          <span>Full Mini Guide (G)</span>
        </button>
      </div>
    </section>
  )
}
