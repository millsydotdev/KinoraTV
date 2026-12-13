import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon } from './Icon'
import { StoreContext } from '../state/store'
import { startOfDay } from '../data/channels'
import type { Channel, Programme } from '../data/types'
import { channelRef } from '../data/refs'
import type { GuideWindowReadiness } from '../state/guideScope'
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

const CHANNELS_PER_PAGE = 36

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
  const [channelPage, setChannelPage] = useState(0)
  const [retry, setRetry] = useState<symbol | null>(null)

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
      if (action === 'channelUp' || action === 'channelDown' || action === 'recall') {
        event.preventDefault()
        return
      }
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
  const hiddenItems = store?.userPreferences?.preferences.hiddenItems
  const orderGuideChannelsBySource = store?.orderGuideChannelsBySource
  const catchupChannels = useMemo(() => {
    const hidden = new Set(hiddenItems ?? [])
    const eligible = allChannels.filter(channel => !hidden.has(channelRef(channel.id)) && isCatchupSupportedChannel(channel))
    // An incomplete guide reply must not move its own channel off this page.
    return orderGuideChannelsBySource?.(eligible) ?? eligible
  }, [allChannels, hiddenItems, orderGuideChannelsBySource])

  const activeChannelId = catchupChannels.some((channel) => channel.id === selectedChannelId)
    ? selectedChannelId
    : 'all'
  const pageCount = Math.max(1, Math.ceil(catchupChannels.length / CHANNELS_PER_PAGE))
  const pageIndex = Math.min(channelPage, pageCount - 1)
  const pageStart = pageIndex * CHANNELS_PER_PAGE
  const targetChannels = useMemo(() => activeChannelId === 'all'
    ? catchupChannels.slice(pageStart, pageStart + CHANNELS_PER_PAGE)
    : catchupChannels.filter(channel => channel.id === activeChannelId),
  [activeChannelId, catchupChannels, pageStart])
  const targetScope = JSON.stringify([...new Set(targetChannels.flatMap(channel => channel.memberIds ?? [channel.id]))])
  const targetIds = useMemo(() => JSON.parse(targetScope) as string[], [targetScope])
  const dayStart = startOfDay(selectedBucket.startOfDay)
  const requestGuideDay = store?.requestGuideDay
  const requestGuideWindow = store?.requestGuideWindow
  const retainGuideDays = store?.retainGuideDays
  useLayoutEffect(() => {
    if (open) return retainGuideDays?.([dayStart])
  }, [open, dayStart, retainGuideDays])

  useEffect(() => {
    if (!open) return
    for (let i = 0; i < targetIds.length; i += 100) requestGuideDay?.(dayStart, targetIds.slice(i, i + 100))
  }, [open, dayStart, targetIds, requestGuideDay])
  useEffect(() => { setRetry(null) }, [open, dayStart, activeChannelId, pageIndex])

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

  const readiness = new Map(targetChannels.map(channel => [
    channel.id, store?.guideWindowReadiness(dayStart, channel) ?? 'unavailable',
  ] as const))
  const failedChannels = targetChannels.filter(channel => readiness.get(channel.id) === 'failed')
  const waiting = targetChannels.some(channel => readiness.get(channel.id) === 'loading')
  const unavailable = targetChannels.some(channel => readiness.get(channel.id) === 'unavailable')
  const hasSearch = Boolean(searchQuery.trim())
  const outcome = waiting || failedChannels.length > 0 || unavailable
  const emptyHeading = !catchupChannels.length
    ? 'No connected channels offer catch-up'
    : retry !== null ? 'Checking failed listings again…'
      : failedChannels.length ? 'Guide data could not be loaded'
        : waiting ? 'Checking replay listings'
          : unavailable ? 'Replay listings unavailable'
            : hasSearch ? 'No matches' : 'No broadcasts to replay'
  const emptyText = !catchupChannels.length
    ? 'Replay listings appear here when a connected source advertises a catch-up channel.'
    : failedChannels.length ? 'Some listings for this date are unavailable. Try loading them again.'
      : waiting ? 'Loading programmes for this date.'
        : unavailable ? 'A connected guide has not supplied verified listings for one or more selected channels.'
          : hasSearch ? 'Try a different search, another channel page or an individual channel.'
            : 'The checked listings on this channel page have no eligible past programmes.'
  const retryFailed = async () => {
    const ids = [...new Set(failedChannels.flatMap(channel => channel.memberIds ?? [channel.id]))]
    const ticket = Symbol('catch-up-retry')
    setRetry(ticket)
    dateRefs.current.find(button => button?.tabIndex === 0)?.focus({ preventScroll: true })
    try {
      const requests: (Promise<void> | undefined)[] = []
      for (let i = 0; i < ids.length; i += 100) requests.push(requestGuideWindow?.(dayStart, ids.slice(i, i + 100), true))
      await Promise.allSettled(requests)
    } finally {
      setRetry(current => current === ticket ? null : current)
    }
  }
  const retryControl = failedChannels.length > 0 && (
    <button type="button" className="btn btn-secondary" disabled={retry !== null} onClick={() => { void retryFailed() }}>
      Retry guide
    </button>
  )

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
                  placeholder={activeChannelId === 'all' ? 'Search this channel page' : 'Search this channel'} value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)} aria-label="Search catch-up programmes" />
                <select className="catchup-select-filter" value={activeChannelId}
                  onChange={(e) => { setSelectedChannelId(e.target.value); setChannelPage(0) }} aria-label="Filter catch-up by channel">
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
                {retryControl}
                {hasSearch && !outcome && catchupChannels.length > 0 && (
                  <button type="button" className="btn btn-secondary" onClick={() => {
                    setSearchQuery('')
                    searchRef.current?.focus()
                  }}>Clear search</button>
                )}
              </div>
            ) : (
              <div className="catchup-programme-list">
                {outcome && (
                  <div className="catchup-scope-status">
                    <div role="status">{emptyHeading}. {emptyText}</div>
                    {retryControl}
                  </div>
                )}
                {programmes.map((item) => {
                  const rowReadiness: GuideWindowReadiness = readiness.get(item.channelId) ?? 'unavailable'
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
                        {rowReadiness === 'ready' ? (
                          <button
                            type="button"
                            className={`btn ${item.availability === 'unknown' ? 'btn-secondary' : 'btn-primary'} catchup-replay-button`}
                            onClick={() => handlePlay(item.ref)}
                          >
                            <Icon name="play" size={14} />
                            {item.availability === 'unknown' ? 'Try Replay' : 'Watch Replay'}
                          </button>
                        ) : <span className="catchup-card-unconfirmed">Last known listing · Replay unchecked</span>}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            {pageCount > 1 && activeChannelId === 'all' && (
              <nav className="catchup-channel-pages" aria-label="Catch-up channel pages">
                <button type="button" className="btn btn-secondary" disabled={pageIndex === 0}
                  onClick={() => { dateRefs.current.find(button => button?.tabIndex === 0)?.focus(); setChannelPage(pageIndex - 1) }}>Previous channels</button>
                <span aria-live="polite">Channels {pageStart + 1}–{pageStart + targetChannels.length} of {catchupChannels.length}</span>
                <button type="button" className="btn btn-secondary" disabled={pageIndex + 1 >= pageCount}
                  onClick={() => { dateRefs.current.find(button => button?.tabIndex === 0)?.focus(); setChannelPage(pageIndex + 1) }}>Next channels</button>
              </nav>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
