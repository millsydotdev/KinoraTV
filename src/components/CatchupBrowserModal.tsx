import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon } from './Icon'
import { StoreContext } from '../state/store'
import { startOfDay } from '../data/channels'
import type { Channel, Programme } from '../data/types'
import {
  collectCatchupProgrammes,
  getCatchupDayBuckets,
  isCatchupSupportedChannel,
  type CatchupProgrammeItem,
} from '../lib/xtreamCatchup'
import type { InputSourceKind } from '../lib/inputManager'
import { getTopOverlay } from '../lib/overlayFocus'
import { focusAndReveal } from '../lib/remoteNav'
import { useFocusTrap } from '../lib/useFocusTrap'
import './CatchupBrowserModal.css'

export interface CatchupBrowserModalProps {
  open: boolean
  onClose: () => void
  initialChannelId?: string
  onPlayCatchup?: (ref: string) => void
}

function formatClock(t: number, format: '24h' | '12h' = '24h'): string {
  const d = new Date(t)
  if (format === '12h') {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true })
  }
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
}

export function CatchupBrowserModal({
  open,
  onClose,
  initialChannelId,
  onPlayCatchup,
}: CatchupBrowserModalProps) {
  const store = useContext(StoreContext)
  const navigate = useNavigate()
  const dialogRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const dateRefs = useRef<Array<HTMLButtonElement | null>>([])
  useFocusTrap(dialogRef, open)

  const [selectedDayOffset, setSelectedDayOffset] = useState<number>(0)
  const [selectedChannelId, setSelectedChannelId] = useState<string>(initialChannelId || 'all')
  const [searchQuery, setSearchQuery] = useState('')

  useEffect(() => {
    if (initialChannelId) {
      setSelectedChannelId(initialChannelId)
    }
  }, [initialChannelId])

  const now = useMemo(() => Date.now(), [open])
  const dayBuckets = useMemo(() => getCatchupDayBuckets(7, now), [now])
  useEffect(() => {
    if (!open) return
    const onRemoteAction = (event: Event) => {
      if (event.defaultPrevented || getTopOverlay() !== dialogRef.current) return
      const detail = (event as CustomEvent<{ action?: string; source?: InputSourceKind }>).detail
      const action = detail?.action
      if (action !== 'left' && action !== 'right') return
      const index = dateRefs.current.findIndex((button) => button === document.activeElement)
      if (index < 0) return
      event.preventDefault()
      const step = action === 'left' ? -1 : 1
      const next = (index + step + dayBuckets.length) % dayBuckets.length
      setSelectedDayOffset(dayBuckets[next]!.dayOffset)
      const target = dateRefs.current[next]
      if (target) focusAndReveal(target, true, detail?.source)
    }
    window.addEventListener('kinora:input-action', onRemoteAction)
    return () => window.removeEventListener('kinora:input-action', onRemoteAction)
  }, [open, dayBuckets])

  const selectedBucket = useMemo(
    () =>
      dayBuckets.find((b) => b.dayOffset === selectedDayOffset) ??
      dayBuckets[0] ?? {
        dayOffset: 0,
        label: 'Today',
        dateString: '',
        startOfDay: Date.now(),
        endOfDay: Date.now(),
      },
    [dayBuckets, selectedDayOffset],
  )

  const allChannels: Channel[] = useMemo(() => store?.channels || [], [store?.channels])
  const catchupChannels = useMemo(
    () => allChannels.filter(isCatchupSupportedChannel),
    [allChannels],
  )

  const activeChannelId = catchupChannels.some((channel) => channel.id === selectedChannelId)
    ? selectedChannelId
    : 'all'
  const targetChannels = useMemo(() => catchupChannels.filter(
    (channel) => activeChannelId === 'all' || channel.id === activeChannelId,
  ), [catchupChannels, activeChannelId])
  const targetIds = useMemo(() => targetChannels.map((channel) => channel.id), [targetChannels])
  const dayStart = startOfDay(selectedBucket.startOfDay)
  const requestGuideDay = store?.requestGuideDay

  useEffect(() => {
    if (open && targetIds.length) requestGuideDay?.(dayStart, targetIds)
  }, [open, dayStart, targetIds, requestGuideDay])

  // Fetch schedules for eligible channels for the selected bucket day
  const schedulesByChannel = useMemo(() => {
    if (!store?.schedule) return {}
    const map: Record<string, Programme[]> = {}

    for (const ch of targetChannels) {
      try {
        map[ch.id] = store.schedule(ch, dayStart) || []
      } catch {
        map[ch.id] = []
      }
    }
    return map
  }, [store, targetChannels, dayStart])

  const programmes: CatchupProgrammeItem[] = useMemo(() => {
    return collectCatchupProgrammes(catchupChannels, schedulesByChannel, {
      dayOffset: selectedDayOffset,
      channelId: activeChannelId === 'all' ? undefined : activeChannelId,
      searchQuery,
      now,
    })
  }, [catchupChannels, schedulesByChannel, selectedDayOffset, activeChannelId, searchQuery, now])

  const failedChannels = targetChannels.filter((channel) => store?.guideDayFailed?.(dayStart, channel))
  const hasScopedGuide = targetChannels.some((channel) => {
    const match = store?.guideMatch?.(channel)
    return match?.state === 'matched' || match?.state === 'no-data'
  })
  const waiting = hasScopedGuide && store?.guideDayLoaded?.(dayStart) === false && failedChannels.length === 0
  const hasSearch = Boolean(searchQuery.trim())
  const emptyHeading = !catchupChannels.length
    ? 'No connected channels offer catch-up'
    : failedChannels.length ? 'Guide data could not be loaded'
      : waiting ? 'Checking replay listings' : hasSearch ? 'No matches' : 'No broadcasts to replay'
  const emptyText = !catchupChannels.length
    ? 'Replay listings appear here when a connected source advertises a catch-up channel.'
    : failedChannels.length ? 'Some listings for this date are unavailable. Try loading them again.'
      : waiting ? 'Loading programmes for this date.'
        : hasSearch ? 'Try a different search or clear the current search.'
          : 'This selection has no past programmes eligible for replay. Choose another date or channel.'

  if (!open) return null

  const handlePlay = (ref: string) => {
    onClose()
    if (onPlayCatchup) {
      onPlayCatchup(ref)
    } else {
      navigate(`/watch/${encodeURIComponent(ref)}`)
    }
  }

  return (
    <div
      className={`catchup-modal-backdrop${catchupChannels.length ? ' has-replay-channels' : ''}`}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="catchup-modal material-surface"
        data-material-surface="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="catchup-browser-heading"
        aria-describedby="catchup-browser-summary"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.defaultPrevented) return
          e.preventDefault()
          e.stopPropagation()
          onClose()
        }}
      >
        <header className="catchup-modal-header">
          <div>
            <div className="catchup-eyebrow"><Icon name="history" size={16} /> Live TV</div>
            <h2 id="catchup-browser-heading">Catch-up TV Hub</h2>
            <p id="catchup-browser-summary">Find past broadcasts your sources offer for replay.</p>
          </div>
          <button type="button" className="catchup-modal-close" onClick={onClose}
            data-autofocus="true" aria-label="Close Catch-up TV browser">
            <Icon name="close" size={20} />
          </button>
        </header>

        <div className="catchup-modal-content">
          {!!catchupChannels.length && (
              <div className="catchup-modal-days-nav" role="tablist" aria-label="Catch-up Broadcast Days">
                {dayBuckets.map((bucket, index) => {
                  const isActive = bucket.dayOffset === selectedDayOffset
                  return (
                    <button
                      key={bucket.dayOffset}
                      ref={(element) => { dateRefs.current[index] = element }}
                      id={`catchup-day-${bucket.dayOffset}`}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-controls="catchup-programmes"
                      tabIndex={isActive ? 0 : -1}
                      className="catchup-day-tab"
                      onClick={() => setSelectedDayOffset(bucket.dayOffset)}
                      onKeyDown={(e) => {
                        if (e.defaultPrevented) return
                        const last = dayBuckets.length - 1
                        const next = e.key === 'Home' ? 0 : e.key === 'End' ? last
                          : e.key === 'ArrowLeft' ? (index + last) % dayBuckets.length
                            : e.key === 'ArrowRight' ? (index + 1) % dayBuckets.length : null
                        if (next === null) return
                        e.preventDefault()
                        e.stopPropagation()
                        setSelectedDayOffset(dayBuckets[next]!.dayOffset)
                        dateRefs.current[next]?.focus()
                      }}
                    >
                      <span>{bucket.label}</span>
                      <span className="catchup-day-tab-date">{bucket.dateString}</span>
                    </button>
                  )
                })}
              </div>
          )}
          <section id="catchup-programmes"
            role={catchupChannels.length ? 'tabpanel' : undefined}
            aria-labelledby={catchupChannels.length ? `catchup-day-${selectedDayOffset}` : undefined}>
            {!!catchupChannels.length && (
              <div className="catchup-modal-filters">
                <input ref={searchRef} type="search" className="catchup-search-input"
                  placeholder="Find a programme or channel" value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)} aria-label="Search catch-up programmes" />
                <select className="catchup-select-filter" value={activeChannelId}
                  onChange={(e) => setSelectedChannelId(e.target.value)} aria-label="Filter catch-up by channel">
                  <option value="all">All catch-up channels ({catchupChannels.length})</option>
                  {catchupChannels.map((c) => (
                    <option key={c.id} value={c.id}>{c.number ? `${c.number}. ` : ''}{c.name}</option>
                  ))}
                </select>
              </div>
            )}
            {programmes.length === 0 ? (
              <div className="catchup-empty-state">
                <div role="status"><h3>{emptyHeading}</h3><p>{emptyText}</p></div>
                {failedChannels.length > 0 ? (
                  <button type="button" className="btn btn-secondary"
                    onClick={() => {
                      requestGuideDay?.(dayStart, failedChannels.map((channel) => channel.id), true)
                      dateRefs.current.find((button) => button?.tabIndex === 0)?.focus()
                    }}>
                    Retry guide
                  </button>
                ) : hasSearch && !waiting && catchupChannels.length > 0 && (
                  <button type="button" className="btn btn-secondary" onClick={() => {
                    setSearchQuery('')
                    searchRef.current?.focus()
                  }}>Clear search</button>
                )}
              </div>
            ) : (
              <div className="catchup-programme-list">
                {programmes.map((item) => {
                  const tf = store?.prefs?.timeFormat ?? '24h'
                  const timeRange = `${formatClock(item.start, tf)} to ${formatClock(item.stop, tf)}`
                  return (
                    <div key={`${item.channelId}-${item.programmeId}-${item.start}`} className="catchup-programme-card">
                      <div className="catchup-card-left">
                        <div className="catchup-card-channel-row">
                          <span className="catchup-channel-badge">{item.channelName}</span>
                          <span className="catchup-card-time">{timeRange} · {item.durationMins} min</span>
                          {item.category && <span>{item.category}</span>}
                        </div>
                        <h3 className="catchup-card-title">{item.title}</h3>
                        {item.description && (
                          <div className="catchup-card-desc">{item.description}</div>
                        )}
                        {item.availability === 'unknown' && (
                          <p className="catchup-card-unconfirmed">Catch-up window not reported by source</p>
                        )}
                      </div>

                      <div className="catchup-card-right">
                        <button
                          type="button"
                          className={`btn ${item.availability === 'unknown' ? 'btn-secondary' : 'btn-primary'} catchup-replay-button`}
                          onClick={() => handlePlay(item.ref)}
                        >
                          <Icon name="play" size={14} />
                          {item.availability === 'unknown' ? 'Try Replay' : 'Watch Replay'}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
