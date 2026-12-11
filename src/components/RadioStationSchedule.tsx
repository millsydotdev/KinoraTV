import { useEffect, useId, useRef, useState } from 'react'
import { inNativeShell } from '../lib/native'
import {
  formatRadioScheduleTime, loadRadioSchedule, radioScheduleEndpoint, radioShowScheduledAt,
  RADIO_SCHEDULE_FRESH_MS, resolveRadioSchedule, type RadioScheduleBinding, type RadioScheduledShow,
} from '../lib/radioSchedule'
import { useStore } from '../state/store'

export function RadioStationSchedule({ resourceId, editable = false }: { resourceId: string; editable?: boolean }) {
  const store = useStore()
  if (!store.restored || store.isKidsMode) return null
  const binding = resolveRadioSchedule(resourceId, store.mediaLibrary.mySources)
  if (!binding) return null
  // A changed selection gets a separate reader, so no snapshot or in-flight result can cross profiles or streams.
  const viewKey = JSON.stringify([
    store.activeProfile.id, resourceId, binding.kind, binding.kind === 'configured' ? [binding.endpoint, binding.streamAddress] : null,
  ])
  return <StationSchedule key={viewKey} binding={binding} editable={editable}
    onSave={(address) => store.mediaLibrary.setRadioScheduleBinding(resourceId, address)} />
}

function StationSchedule({ binding, editable, onSave }: {
  binding: RadioScheduleBinding
  editable: boolean
  onSave: (address: string | null) => 'saved' | 'duplicate' | 'failed'
}) {
  const id = useId()
  const request = useRef(0)
  const running = useRef(false)
  const active = useRef(false)
  const [draft, setDraft] = useState('')
  const [configuring, setConfiguring] = useState(false)
  const [formError, setFormError] = useState('')
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [snapshot, setSnapshot] = useState<{ checkedAt: number; shows: RadioScheduledShow[] } | null>(null)

  useEffect(() => {
    active.current = true
    return () => { active.current = false; request.current++ }
  }, [])
  useEffect(() => {
    if (!snapshot || failed || now - snapshot.checkedAt >= RADIO_SCHEDULE_FRESH_MS) return
    const remaining = RADIO_SCHEDULE_FRESH_MS - (now - snapshot.checkedAt)
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(15000, remaining))
    return () => window.clearTimeout(timer)
  }, [snapshot, failed, now])

  const stale = snapshot !== null && (failed || now - snapshot.checkedAt >= RADIO_SCHEDULE_FRESH_MS)
  const shows = snapshot?.shows.filter(show => stale || show.endMs > now) ?? []
  const stopWaiting = () => { request.current++; running.current = false; setPending(false) }
  const save = (address: string | null) => {
    const result = onSave(address)
    if (result !== 'saved') {
      setFormError(result === 'duplicate' ? 'This schedule is already linked to a station in this profile.'
        : 'Could not save the schedule for this station.')
      return
    }
    setDraft('')
    setConfiguring(false)
    setFormError('')
  }
  const refresh = async () => {
    if (binding.kind !== 'configured' || running.current || !inNativeShell()) return
    running.current = true
    const token = ++request.current
    setPending(true)
    try {
      const rows = await loadRadioSchedule(binding.endpoint)
      if (!active.current || token !== request.current) return
      const checkedAt = Date.now()
      setSnapshot({ checkedAt, shows: rows })
      setNow(checkedAt)
      setFailed(false)
    } catch {
      if (active.current && token === request.current) setFailed(true)
    } finally {
      if (active.current && token === request.current) { running.current = false; setPending(false) }
    }
  }
  return <section className="res-detail-section" aria-labelledby={id}>
    <h4 id={id} className="res-detail-sec-title">Station schedule</h4>
    <p className="faint">Shows listed by your configured schedule, not confirmation of what is playing. Times use your device time zone.</p>
    {binding.kind === 'disabled' && <p role="status">Schedule unavailable while this station is disabled.</p>}
    {binding.kind === 'unconfigured' && <p role="status">No schedule linked to this station.</p>}
    {binding.kind === 'unavailable' && <p role="status">The saved schedule is unavailable. Change it in My Sources.</p>}
    {binding.kind === 'configured' && <>
      <p className="faint">Source: {new URL(binding.endpoint).hostname}</p>
      {!inNativeShell() ? <p role="status">Loading this schedule requires the native Kinora app.</p> : <>
        {!snapshot && !pending && !failed && <p role="status">Schedule linked but not loaded.</p>}
        {pending && <p role="status">Loading station schedule…</p>}
        {failed && <p role="alert">{snapshot ? 'Refresh failed. Showing the last successful schedule as stale.'
          : 'Schedule unavailable. Check the address in My Sources and try again.'}</p>}
        {snapshot && <p className="faint">{stale ? 'Last successful schedule (stale): ' : 'Schedule loaded: '}
          <time dateTime={new Date(snapshot.checkedAt).toISOString()}>{formatRadioScheduleTime(snapshot.checkedAt)}</time></p>}
        {snapshot && !shows.length && <p>No upcoming programmes were returned.</p>}
        {shows.length > 0 && <ul className="res-detail-sec-body">
          {shows.map(show => <li key={show.key}>
            <strong>{show.title}</strong>{!stale && radioShowScheduledAt(show, now) && <> · Scheduled for this time</>}
            <div className="faint"><time dateTime={new Date(show.startMs).toISOString()}>{formatRadioScheduleTime(show.startMs)}</time>
              {' to '}<time dateTime={new Date(show.endMs).toISOString()}>{formatRadioScheduleTime(show.endMs)}</time></div>
          </li>)}
        </ul>}
        <div className="res-detail-notes-actions">
          <button type="button" className="btn btn-secondary btn-small" disabled={pending} onClick={() => void refresh()}>
            {snapshot ? 'Refresh schedule' : 'Load schedule'}
          </button>
          {pending && <button type="button" className="btn btn-secondary btn-small" onClick={stopWaiting}>Cancel schedule read</button>}
        </div>
      </>}
    </>}
    {editable && inNativeShell() && binding.kind !== 'disabled' && <>
      {configuring ? <form onSubmit={(event) => {
        event.preventDefault()
        const endpoint = radioScheduleEndpoint(draft)
        if (!endpoint) { setFormError('Enter the full public HTTPS AzuraCast station schedule URL, without a query, fragment or credentials.'); return }
        save(endpoint)
      }}>
        <label htmlFor={`${id}-endpoint`}>AzuraCast schedule URL</label>
        <input id={`${id}-endpoint`} type="url" className="input" value={draft} onChange={(event) => setDraft(event.target.value)}
          placeholder="https://station.example/api/station/my_station/schedule" autoComplete="off" />
        <div className="res-detail-notes-actions">
          <button type="submit" className="btn btn-primary btn-small">Save schedule link</button>
          <button type="button" className="btn btn-secondary btn-small" onClick={() => { setConfiguring(false); setDraft(''); setFormError('') }}>Cancel edit</button>
        </div>
      </form> : <div className="res-detail-notes-actions">
        <button type="button" className="btn btn-secondary btn-small" onClick={() => { setConfiguring(true); setFormError('') }}>
          {binding.kind === 'unconfigured' ? 'Link station schedule' : 'Change schedule link'}
        </button>
        {binding.kind !== 'unconfigured' && <button type="button" className="btn btn-secondary btn-small" onClick={() => save(null)}>Unlink schedule</button>}
      </div>}
      {formError && <p role="alert">{formError}</p>}
    </>}
  </section>
}
