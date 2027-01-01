import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { addDays, GUIDE_DAYS, startOfDay } from '../data/channels'
import { channelRef } from '../data/refs'
import type { Channel, Programme } from '../data/types'
import { missingEpgSlot, presentOwnedEpgWindow } from '../lib/epgWidgetPresentation'
import { Dialog } from '../components/Dialog'
import { NOW_NEXT_EPG_WIDGET } from '../lib/contentWidgetRegistry'
import { Icon } from '../components/Icon'
import { PageHeader } from '../components/PageHeader'
import { ChannelMark, StateBlock } from '../components/ui'
import { guideDetailClock, useNow } from '../lib/time'
import { cleanChannelTitle } from '../state/playlists'
import { useUniversalPlayback } from '../state/playbackContext'
import { useProfiles } from '../state/profiles'
import { useStore } from '../state/store'
import type { GuideWindowReadiness } from '../state/guideScope'
import { runGuideBatches } from '../state/guideReadQueue'
import { guideRetryScopeKey, useGuideRetryScope } from '../state/useGuideRetryScope'
import { ProgrammePanel } from './LiveTV'
import './WhatsOn.css'

const CHANNELS_PER_PAGE = 36
const PROGRAMMES_PER_PAGE = 30

/** Keep the originating Guide query on explicit Back, never accept an unrelated route. */
function guideReturn(raw: unknown): string {
  if (typeof raw === 'string' && raw.startsWith('/live?')) {
    const parsed = new URLSearchParams(raw.slice(6))
    parsed.delete('programme')
    return parsed.size > 0 ? `/live?${parsed.toString()}` : '/live'
  }
  return '/live'
}

export function WhatsOn({ nowNext = false }: { nowNext?: boolean } = {}) {
  const {
    channels, channelMode, guideWindowReadiness, guideAuthorityEpoch, guideMemberOwner, library, orderGuideChannelsBySource,
    playlists, prefs, requestGuideWindow, retainGuideDays, schedule, storageNotice, userPreferences,
  } = useStore()
  const { activeProfile,getProfileOwnershipSnapshot } = useProfiles()
  const { activeStream, playbackState, ready } = useUniversalPlayback()
  const { state } = useLocation()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const now = useNow(15_000)
  const today = startOfDay(now)
  const requested = Number(params.get('day') ?? 0)
  const offset = !nowNext && Number.isInteger(requested) ? Math.max(-6, Math.min(GUIDE_DAYS - 1, requested)) : 0
  const day = addDays(today, offset)
  const nextDay = addDays(day, 1)
  useLayoutEffect(() => retainGuideDays?.(nowNext ? [day, nextDay] : [day]), [retainGuideDays, day, nextDay, nowNext])
  const favouritesOnly = params.get('channels') === 'favourites'
  const actor = JSON.stringify([activeProfile?.id ?? 'default', activeProfile?.createdAt ?? null, getProfileOwnershipSnapshot()?.epoch ?? null])
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [shown, setShown] = useState(PROGRAMMES_PER_PAGE)
  const [selection, setSelection] = useState<{
    scope: string
    channelId: string
    programme: Programme
    members: { id: string; owner: object | undefined }[]
  } | null>(null)

  const opener = useRef<HTMLButtonElement | null>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const resultsTitle = useRef<HTMLHeadingElement>(null)
  const selectedRef = useRef(false)
  const channelList = useMemo(() => {
    const hidden = new Set(userPreferences?.preferences.hiddenItems ?? [])
    const favourites = new Set(library.favourites)
    return orderGuideChannelsBySource(channels.filter((channel) => {
      const ref = channelRef(channel.id)
      return !hidden.has(ref) && (!favouritesOnly || favourites.has(ref))
    }))
  }, [channels, favouritesOnly, library.favourites, orderGuideChannelsBySource, userPreferences?.preferences.hiddenItems])
  const pageCount = Math.max(1, Math.ceil(channelList.length / CHANNELS_PER_PAGE))
  const pageIndex = Math.min(page, pageCount - 1)
  const start = pageIndex * CHANNELS_PER_PAGE
  const pageChannels = useMemo(() => channelList.slice(start, start + CHANNELS_PER_PAGE), [channelList, start])
  const scopeIds = useMemo(() => [...new Set(pageChannels.flatMap((channel) => channel.memberIds ?? [channel.id]))], [pageChannels])
  const selectionScope = JSON.stringify([actor, nowNext, day, favouritesOnly, pageIndex])
  const retryIdentity=JSON.stringify([actor,nowNext,guideAuthorityEpoch])
  const guideRetry=useGuideRetryScope(guideRetryScopeKey(retryIdentity,nowNext?[day,nextDay]:[day],scopeIds))
  const retry=guideRetry.pending
  // Each visible channel page owns its own bounded set, allowing every source to be reached
  // without auto-scanning thousands of unrelated channels.
  useEffect(() => {
    let active = true
    const batches = Array.from({ length: Math.ceil(scopeIds.length / 100) }, (_, i) => scopeIds.slice(i * 100, (i + 1) * 100))
    void runGuideBatches(batches, nowNext ? [day, nextDay] : [day], requestGuideWindow, () => active)
    return () => { active = false }
  }, [day, nextDay, nowNext, requestGuideWindow, scopeIds])
  useEffect(() => { title.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    setPage(0)
    setShown(PROGRAMMES_PER_PAGE)
    setSearch('')
    setSelection(null)
    guideRetry.retire()
  }, [actor, nowNext])
  const statuses = new Map(pageChannels.map((channel) => [channel.id, guideWindowReadiness(day, channel)]))
  const tomorrowStatuses = new Map<string, GuideWindowReadiness>(nowNext ? pageChannels.map((channel) => [channel.id, guideWindowReadiness(nextDay, channel)] as const) : [])
  const totals = { loading: 0, ready: 0, failed: 0, unavailable: 0 }
  statuses.forEach((status) => { totals[status]++ })
  const needle = search.trim().toLocaleLowerCase()
  const allNowNextRows = nowNext ? pageChannels.map((channel) => {
    const todayState = statuses.get(channel.id) ?? 'unavailable'
    const upcomingState = tomorrowStatuses.get(channel.id) ?? 'unavailable'
    // Never make a retained or missing hit under the wrong guide actionable.
    const programmes = todayState === 'ready' ? schedule(channel, day) : []
    const current = programmes.find((p) => p.start <= now && now < p.stop)
    const sameDay = programmes.filter(p => p.start > now && p.start < nextDay).sort((a, b) => a.start - b.start)[0]
    const next = sameDay ?? (todayState === 'ready' && upcomingState === 'ready'
      ? schedule(channel, nextDay).filter(p => p.start >= nextDay && p.start < addDays(nextDay, 1)).sort((a, b) => a.start - b.start)[0]
      : undefined)
    return { channel, ...presentOwnedEpgWindow({
      at: now, nextDay, todayState, tomorrowState: upcomingState,
      currentCandidate: current, nextCandidate: next,
    }) }
  }) : []
  const nowNextRows = allNowNextRows.filter(({ channel, current, next }) =>
    !needle || `${channel.name} ${channel.number} ${current?.title ?? ''} ${next?.title ?? ''}`.toLocaleLowerCase().includes(needle),
  )
  const listings = useMemo(() => !nowNext ? pageChannels.flatMap((channel) =>
    schedule(channel, day)
      .filter((item) => item.start < nextDay && item.stop > day)
      .filter((item) => !needle || `${item.title} ${channel.name} ${item.category ?? ''}`.toLocaleLowerCase().includes(needle))
      .map((item) => ({ channel, item })),
  ).sort((a, b) => a.item.start - b.item.start || a.channel.number - b.channel.number || a.channel.id.localeCompare(b.channel.id)) : [],
  [day, needle, nextDay, nowNext, pageChannels, schedule])
  const selectedChannel = selection?.scope === selectionScope && pageChannels.find((channel) => {
    if (channel.id !== selection.channelId) return false
    const ids = channel.memberIds ?? [channel.id]
    return ids.length === selection.members.length && selection.members.every(
      ({ id, owner }, index) => ids[index] === id && guideMemberOwner(id) === owner,
    )
  })
  useLayoutEffect(() => {
    if (!selection || selectedChannel) return
    selectedRef.current = false
    opener.current = null
    setSelection(null)
  }, [selection, selectedChannel])
  const selectionDay = selection && (selection.programme.start >= nextDay || selection.programme.stop <= day)
    ? startOfDay(selection.programme.start)
    : day
  const selected = selectedChannel && selection && guideWindowReadiness(selectionDay, selectedChannel) === 'ready' &&
    schedule(selectedChannel, selectionDay).find((programme) => programme.id === selection.programme.id && programme.start === selection.programme.start)

  const changeDay = (value: number) => {
    const next = new URLSearchParams(params)
    if (value === 0) next.delete('day')
    else next.set('day', String(value))
    setParams(next, { replace: true, state })
    setShown(PROGRAMMES_PER_PAGE)
    setSelection(null)
    guideRetry.retire()
  }
  const setScope = (value: boolean) => {
    const next = new URLSearchParams(params)
    if (value) next.set('channels', 'favourites')
    else next.delete('channels')
    setParams(next, { replace: true, state })
    setPage(0)
    setShown(PROGRAMMES_PER_PAGE)
    setSelection(null)
    guideRetry.retire()
  }
  const changePage = (value: number) => {
    setPage(value)
    setShown(PROGRAMMES_PER_PAGE)
    setSelection(null)
    guideRetry.retire()
    resultsTitle.current?.focus()
  }
  const retryFailed = async () => {
    if (guideRetry.pending) return
    const failedIds = (states: Map<string, GuideWindowReadiness>) => [...new Set(pageChannels.filter(channel => states.get(channel.id) === 'failed')
      .flatMap(channel => channel.memberIds ?? [channel.id]))]
    const windows: Array<[number, string[]]> = [[day, failedIds(statuses)]]
    if (nowNext) windows.push([nextDay, failedIds(tomorrowStatuses)])
    const ticket=guideRetry.start()
    if(!ticket)return
    resultsTitle.current?.focus({ preventScroll: true })
    try {
      for (const [date, ids] of windows) {
        const batches = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, (i + 1) * 100))
        await runGuideBatches(batches, [date], (day, members) => requestGuideWindow(day, members, true),
          () => guideRetry.current(ticket))
      }
    } finally {
      guideRetry.finish(ticket)
    }
  }
  const close = () => {
    if (!selectedRef.current) return
    selectedRef.current = false
    setSelection(null)
    requestAnimationFrame(() => {
      if (opener.current?.isConnected && !opener.current.disabled) opener.current.focus({ preventScroll: true })
      else resultsTitle.current?.focus({ preventScroll: true })
      opener.current = null
    })
  }
  const select = (channel: Channel, programme: Programme) => {
    const members = (channel.memberIds ?? [channel.id]).map(id => ({ id, owner: guideMemberOwner(id) }))
    setSelection({ scope: selectionScope, channelId: channel.id, programme, members })
    selectedRef.current = true
  }
  const returnTo = guideReturn(typeof state === 'object' && state ? (state as { returnTo?: unknown }).returnTo : undefined)
  const readableDay = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(day)
  const sourceReadUnavailable = storageNotice === 'unreadable' || storageNotice === 'newer-version'
  const activeImport = channelList.length === 0 && channels.length === 0 && playlists.some((playlist) => playlist.status === 'importing')
  const completePage = pageChannels.length > 0 && totals.ready === pageChannels.length
  const describe = (item: Programme, readiness: GuideWindowReadiness | undefined) => readiness !== 'ready'
    ? 'Last available listing'
    : (item.start <= now && now < item.stop ? 'Scheduled now' : item.stop <= now ? 'Earlier' : 'Upcoming')

  const tomorrowFailed = allNowNextRows.some(row => row.todayState === 'ready' && !row.next && row.nextState === 'failed')
  const tomorrowLoading = allNowNextRows.some(row => row.todayState === 'ready' && !row.next && row.nextState === 'loading')
  const tomorrowUnavailable = allNowNextRows.some(row => row.todayState === 'ready' && !row.next && row.nextState === 'unavailable')
  const lowerCoverage = tomorrowFailed || tomorrowLoading || tomorrowUnavailable
  const showRetry = totals.failed > 0 || tomorrowFailed

  return (
    <>
      <PageHeader title={nowNext ? NOW_NEXT_EPG_WIDGET.title : 'What’s On'} search={false} />
      <div className={`page whats-on${nowNext ? ' now-next' : ''}`}>
        <div className="whats-on-overview">
          <div>
            <Link className="text-link whats-on-back" to={returnTo} data-preserve-route-focus>
              <Icon name="left" size={16} /> TV Guide
            </Link>
            <h2 ref={title} tabIndex={-1} data-preserve-route-focus>{nowNext ? 'On now and coming up' : 'Programme listings'}</h2>
            <p className="faint">{nowNext
              ? 'Check the current and next listings by channel without changing what’s playing.'
              : 'Browse programmes by time, without changing what’s playing.'}</p>
          </div>
          {channelMode === 'demo' && <span className="live-sample-label" title="Fictional demonstration channels and schedules">Demo</span>}
        </div>
        <div className="whats-on-tools" role="group" aria-label="Filter programme listings">
          {!nowNext && <label><span>Day</span>
            <select value={offset} onChange={(e) => changeDay(Number(e.target.value))}>
              {Array.from({ length: GUIDE_DAYS + 6 }, (_, index) => index - 6).map((value) => (
                <option key={value} value={value}>
                  {value === 0 ? 'Today' : new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(addDays(today, value))}
                </option>
              ))}
            </select>
          </label>}
          <label><span>Channels</span>
            <select value={favouritesOnly ? 'favourites' : 'all'} onChange={(e) => setScope(e.target.value === 'favourites')}>
              <option value="all">All channels</option>
              <option value="favourites">Favourites</option>
            </select>
          </label>
          <label><span>Search this channel page</span>
            <input type="search" value={search} onChange={(e) => {
              setSearch(e.target.value)
              setShown(PROGRAMMES_PER_PAGE)
            }} placeholder={nowNext ? 'Programme title or channel' : 'Programme, channel or category'} />
          </label>
        </div>
        <section className="whats-on-results" aria-labelledby="whats-on-day">
          <div className="whats-on-section-title">
            <h3 id="whats-on-day" tabIndex={-1} ref={resultsTitle} data-preserve-route-focus>{readableDay}</h3>
            {pageChannels.length > 0 && (
              <p className="faint">Channels {start + 1}–{start + pageChannels.length} of {channelList.length}
                {' · '}Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
            )}
          </div>
          {activeImport ? (
            <StateBlock title="Loading channels">Listings become available after your channel import.</StateBlock>
          ) : channels.length === 0 && sourceReadUnavailable ? (
            <StateBlock title="Could not read channel sources" action={<Link className="btn btn-secondary" to="/sources">Open Sources</Link>}>
              Existing saved sources have not been confirmed. Check their status in Sources.
            </StateBlock>
          ) : channelList.length === 0 ? (
            <StateBlock
              title={favouritesOnly ? 'No favourite channels' : 'No channels available'}
              action={favouritesOnly
                ? <button type="button" className="btn btn-secondary" onClick={() => setScope(false)}>Show all channels</button>
                : <Link className="btn btn-secondary" to="/sources">Open Sources</Link>}
            >
              {favouritesOnly ? 'Favourite a channel in TV Guide to include it here.' : 'Connect a channel source to browse its programme listings.'}
            </StateBlock>
          ) : (
            <>
              {(!completePage || lowerCoverage) && (
                <div className="whats-on-status" role="status" data-testid="whats-on-listing-status">
                  {totals.loading > 0 && <span>Loading listings for {totals.loading} {totals.loading === 1 ? 'channel' : 'channels'}…</span>}
                  {retry ? <span>Checking failed listings again…</span> : totals.failed > 0 && <span>Could not check listings for {totals.failed} {totals.failed === 1 ? 'channel' : 'channels'}.</span>}
                  {totals.unavailable > 0 && <span>Guide listings unavailable for {totals.unavailable} {totals.unavailable === 1 ? 'channel' : 'channels'}.</span>}
                  {tomorrowLoading && <span>Checking next listings…</span>}
                  {tomorrowFailed && !retry && <span>Could not confirm the next listing for some channels.</span>}
                  {tomorrowUnavailable && <span>Next listings unavailable for some channels.</span>}
                  {showRetry && <button type="button" className="btn btn-secondary" disabled={retry} onClick={() => { void retryFailed() }}>Retry listings</button>}
                  {(totals.unavailable > 0 || tomorrowUnavailable) && <Link className="text-link" to="/sources">Manage guides</Link>}
                </div>
              )}
              {nowNext && nowNextRows.length > 0 && (
                <ul className="whats-on-list now-next-list" aria-label={NOW_NEXT_EPG_WIDGET.listLabel}>
                  {nowNextRows.map(({ channel, current, next, todayState, nextState }) => {
                    const name = cleanChannelTitle(channel.name)
                    const actuallyPlaying = ready && playbackState.status === 'playing' &&
                      activeStream?.isLive && activeStream.ref === channelRef(channel.id)
                    return <li className="now-next-station" key={channel.id}>
                      <div className="now-next-channel">
                        <ChannelMark channel={channel} size={23} />
                        <strong>{channel.number} {name}</strong>
                        {actuallyPlaying && <span className="now-next-active">Playing channel</span>}
                      </div>
                      {([
                        ['now', 'On now', current, todayState],
                        ['next', 'Next', next, nextState],
                      ] as const).map(([slot, label, programme, status]) => (
                        <div className="now-next-slot" key={slot}>
                          <span className="now-next-label">{label}</span>
                          {programme ? (
                            <button type="button" className="now-next-details"
                              aria-label={`Details: ${programme.title} on ${name}`}
                              onClick={event => { opener.current = event.currentTarget; select(channel, programme) }}>
                              <span className="now-next-detail-copy">
                                <strong>{programme.title}</strong>
                                <span className="now-next-time tnum">
                                  {programme.start >= nextDay && <span>Tomorrow · </span>}
                                  <time dateTime={new Date(programme.start).toISOString()}>{guideDetailClock(programme.start, prefs.timeFormat)}</time>
                                  {programme.stopEstimated ? ' · End estimated' : ''}
                                </span>
                              </span>
                              <Icon name="right" size={14} />
                            </button>
                          ) : <span className="faint">{missingEpgSlot(status, slot)}</span>}
                        </div>
                      ))}
                    </li>
                  })}
                </ul>
              )}
              {nowNext && nowNextRows.length === 0 && completePage && !lowerCoverage && (
                <StateBlock icon="search" title="No channels or listings match this search"
                  action={<button type="button" className="btn btn-secondary" onClick={() => setSearch('')}>Clear programme search</button>}>
                  Try another channel name or programme title.
                </StateBlock>
              )}
              {!nowNext && listings.length === 0 && completePage && (
                <StateBlock
                  icon={needle ? 'search' : 'calendar'}
                  title={needle ? 'No programmes match this search' : 'No programmes listed for this day'}
                  action={needle ? <button type="button" className="btn btn-secondary" onClick={() => setSearch('')}>Clear programme search</button> : undefined}
                >
                  {needle ? 'Try another query or a different channel page.' : 'The connected guides returned no entries for these channels.'}
                </StateBlock>
              )}
              {listings.length > 0 && (
                <ol className="whats-on-list" aria-label="Programme schedule">
                  {listings.slice(0, shown).map(({ channel, item }) => {
                    const readiness = statuses.get(channel.id)
                    const status = describe(item, readiness)
                    const name = cleanChannelTitle(channel.name)
                    const scheduledNow = readiness === 'ready' && item.start <= now && now < item.stop
                    return (
                      <li className="whats-on-item" key={`${channel.id}:${item.id}`}>
                        <span className="whats-on-clock tnum">
                          <time dateTime={new Date(item.start).toISOString()}>{guideDetailClock(item.start, prefs.timeFormat)}</time>
                          <span aria-hidden="true">–</span>
                          <time dateTime={new Date(item.stop).toISOString()}>{guideDetailClock(item.stop, prefs.timeFormat)}</time>
                        </span>
                        <div className="whats-on-identity">
                          <strong>{item.title}</strong>
                          <span><ChannelMark channel={channel} size={20} /> {name}{item.category ? ` · ${item.category}` : ''}</span>
                        </div>
                        <span className="whats-on-state" data-scheduled-now={scheduledNow || undefined}>{status}{item.stopEstimated ? ' · End estimated' : ''}</span>
                        {readiness === 'ready' && <button type="button" className="btn btn-secondary whats-on-details"
                          aria-label={`Details: ${item.title} on ${name}`}
                          onClick={(e) => { opener.current = e.currentTarget; select(channel, item) }}>
                          Details <Icon name="right" size={14} />
                        </button>}
                      </li>
                    )
                  })}
                </ol>
              )}
              {listings.length > shown && (
                <button type="button" className="btn btn-secondary" onClick={() => setShown(shown + PROGRAMMES_PER_PAGE)}>
                  Show more programmes
                </button>
              )}
            </>
          )}
          {pageCount > 1 && (
            <nav className="whats-on-pagination" aria-label="Channel pages">
              <button type="button" className="btn btn-secondary" disabled={pageIndex === 0} onClick={() => changePage(pageIndex - 1)}>Previous channels</button>
              <span className="faint tnum">{pageIndex + 1} of {pageCount}</span>
              <button type="button" className="btn btn-secondary" disabled={pageIndex + 1 >= pageCount} onClick={() => changePage(pageIndex + 1)}>Next channels</button>
            </nav>
          )}
        </section>
      </div>
      <Dialog open={Boolean(selected)} onClose={close} title="Programme details" variant="sheet">
        {selected && selectedChannel && (
          <ProgrammePanel
            programme={selected}
            channel={selectedChannel}
            now={now}
            hasActiveStreamSession={activeStream?.ref === channelRef(selectedChannel.id)}
            isSelection={false}
            onClear={close}
            onSelect={(item) => select(selectedChannel, item)}
            onTune={(channel) => navigate(`/watch/${encodeURIComponent(channelRef(channel.id))}`)}
          />
        )}
      </Dialog>
    </>
  )
}
