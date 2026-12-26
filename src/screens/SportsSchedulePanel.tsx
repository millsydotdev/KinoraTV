import { useEffect, useId, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { classifyChannelCategory } from '../data/channelCategories'
import { startOfDay } from '../data/channels'
import { channelRef } from '../data/refs'
import { clock, useNow } from '../lib/time'
import { useStore } from '../state/store'
import { runGuideBatches } from '../state/guideReadQueue'
import { guideRetryScopeKey, useGuideRetryScope } from '../state/useGuideRetryScope'
import { useProfiles } from '../state/profiles'
import './SportsSchedulePanel.css'

const CHANNEL_LIMIT = 12
const PROGRAMME_LIMIT = 6

/** A small, read-only window onto the real TV Guide, not a sports streaming provider. */
export function SportsSchedulePanel() {
  const { channels, guideWindowReadiness, guideAuthorityEpoch, isKidsMode, orderGuideChannelsBySource, prefs, requestGuideWindow,
    retainGuideDays, schedule, userPreferences } = useStore()
  const profiles=useProfiles()
  const heading = useId()
  const now = useNow(15_000)
  const day = startOfDay(now)
  const sports = useMemo(() => {
    if (isKidsMode) return []
    const hidden = new Set(userPreferences?.preferences.hiddenItems ?? [])
    return orderGuideChannelsBySource(channels.filter(channel =>
      channel.sourceId !== null && !hidden.has(channelRef(channel.id)) && classifyChannelCategory(channel).category === 'Sports'))
  }, [channels, isKidsMode, orderGuideChannelsBySource, userPreferences?.preferences.hiddenItems])
  const scoped = useMemo(() => sports.slice(0, CHANNEL_LIMIT), [sports])
  const scopedIds = useMemo(() => [...new Set(scoped.flatMap(channel => channel.memberIds ?? [channel.id]))], [scoped])
  const retryIdentity=JSON.stringify([profiles.activeProfile?.id??'default',profiles.activeProfile?.createdAt??null,profiles.getProfileOwnershipSnapshot()?.epoch??null,guideAuthorityEpoch])
  const guideRetry=useGuideRetryScope(guideRetryScopeKey(retryIdentity,[day],scopedIds))
  useEffect(() => {
    if (scopedIds.length === 0) return
    let active = true
    const release = retainGuideDays?.([day])
    const batches = Array.from({ length: Math.ceil(scopedIds.length / 100) }, (_, i) => scopedIds.slice(i * 100, (i + 1) * 100))
    void runGuideBatches(batches, [day], requestGuideWindow, () => active)
    return () => { active = false; release?.() }
  }, [day, requestGuideWindow, retainGuideDays, scopedIds])

  if (isKidsMode) return null
  const channelStates = scoped.map(channel => ({ channel, state: guideWindowReadiness(day, channel) }))
  const pending = channelStates.some(({ state }) => state === 'loading')
  const failed = channelStates.filter(({ state }) => state === 'failed')
  const checked = channelStates.filter(({ state }) => state === 'ready')
  const items = checked.flatMap(({ channel }) => {
    const listings = schedule(channel, day, p => p.stop > now)
    const current = listings.find(p => p.start <= now)
    const upcoming = listings.find(p => p.start > now)
    return [current, upcoming].flatMap(programme => programme ? [{ channel, programme }] : [])
  }).sort((a, b) => a.programme.start - b.programme.start || a.channel.number - b.channel.number)
    .slice(0, PROGRAMME_LIMIT)
  const retry = () => {
    if (guideRetry.pending) return
    const members = [...new Set(failed.flatMap(({ channel }) => channel.memberIds ?? [channel.id]))]
    const ticket=guideRetry.start()
    if(!ticket)return
    const batches = Array.from({ length: Math.ceil(members.length / 100) }, (_, i) => members.slice(i * 100, (i + 1) * 100))
    void runGuideBatches(batches, [day], (date, ids) => requestGuideWindow(date, ids, true),
      () => guideRetry.current(ticket)).finally(() => guideRetry.finish(ticket))
  }

  return <section className="sports-schedule material-surface" aria-labelledby={heading}>
    <header className="sports-schedule-head">
      <div>
        <h2 id={heading}>Sports on your TV Guide</h2>
        <p className="faint">Today’s current and upcoming listings from your configured sports channels. Times describe the schedule, not confirmed playback.</p>
      </div>
      <Link className="btn btn-secondary" to="/live?group=Sports">Browse TV Guide</Link>
    </header>
    {sports.length > scoped.length && <p className="faint">Showing a preview from {scoped.length} of {sports.length} sports channels. Open the TV Guide for the full list.</p>}
    {!scoped.length && <p className="faint">Add a TV source with sports channels to see its schedule here.</p>}
    {pending && <p role="status">Checking sports listings…</p>}
    {failed.length > 0 && <div className="sports-schedule-status">
      <p role="status">Could not check listings for {failed.length} {failed.length === 1 ? 'channel' : 'channels'}.</p>
      <button type="button" className="btn btn-secondary" disabled={pending||guideRetry.pending} onClick={retry}>{guideRetry.pending?'Retrying sports listings…':'Retry sports listings'}</button>
    </div>}
    {!items.length && !pending && checked.length > 0 && <p>No current or upcoming sports programmes in the checked listings for today.</p>}
    {!items.length && !pending && !failed.length && scoped.length > 0 && checked.length === 0 &&
      <p>No guide listings are available for these channels. Check the TV Guide source mapping.</p>}
    {items.length > 0 && <ul className="sports-schedule-list" aria-label="Checked sports programmes">
      {items.map(({ channel, programme }) => {
        const params = new URLSearchParams({ focusChannel: channel.id, programme: programme.id, guideDay: '0' })
        return <li key={programme.id}>
          <div>
            <p className="sports-schedule-time faint tnum"><span>{programme.start <= now ? 'Scheduled now' : 'Upcoming'}</span>
              <time dateTime={new Date(programme.start).toISOString()}>{clock(programme.start, prefs.timeFormat)}</time>
            </p>
            <h3>{programme.title}</h3>
            <p className="faint">{channel.cleanName || channel.name}</p>
          </div>
          <Link className="btn btn-secondary" to={`/live?${params}`} aria-label={`Open ${programme.title} in TV Guide`}>Programme details</Link>
        </li>
      })}
    </ul>}
  </section>
}
