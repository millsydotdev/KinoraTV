import { playProgrammeReminderSound } from '../lib/soundEffects'
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { movies, series } from '../data/catalog'
import { startOfDay } from '../data/channels'
import { clock, useNow } from '../lib/time'
import { recordingFeedbackKey, recordingOutcomeFeedback, recordingOwners } from '../lib/recordingPlayback'
import { useStore } from '../state/store'
import type { GuideSource } from '../state/guides'
import { useProfiles, type UserProfile } from '../state/profiles'
import { useHeaderNavigation } from './HeaderNavigation'
import { Icon } from './Icon'
import { Tooltip } from './design-system/Tooltip'
import { useNotifications } from './Notifications'
import { BackgroundTaskTrigger } from './BackgroundTaskCenter'
import { CastModal } from './CastModal'
import { useCasting } from '../lib/casting/manager'
import { useFeatureFlag } from '../lib/featureFlags'
import { VirtualKeyboard } from './VirtualKeyboard'
import { QuickSearchModal } from './QuickSearchModal'
import './PageHeader.css'

export const NavMenuContext = createContext<() => void>(() => undefined)

/** Reminder ids are XMLTV-style `<channelId>@<startMs>` programme ids. */
function parseReminder(
  id: string,
  now: number,
  { findChannel, guideWindowReadiness, programmeAt, schedule }: Pick<ReturnType<typeof useStore>, 'findChannel' | 'guideWindowReadiness' | 'programmeAt' | 'schedule'>,
) {
  const at = id.lastIndexOf('@')
  const start = Number(id.slice(at + 1))
  if (at <= 0 || !Number.isSafeInteger(start) || start < now - 2 * 60_000 || start > 8.64e15) return null
  const channel = findChannel(id.slice(0, at))
  if (!channel || guideWindowReadiness(startOfDay(start), channel) !== 'ready') return null
  const airing = programmeAt(channel, start)
  const programme = airing?.start === start ? airing :
    schedule(channel, startOfDay(start), row => row.start === start).find(row => row.id === id)
  if (!programme || programme.id !== id || programme.start !== start) return null
  return { id, start, title: programme.title, channelId: channel.id, label: `${channel.number} ${channel.name}` }
}

function NotificationsAndReminders() {
  const store = useStore()
  const { activeProfile, getProfileOwnershipSnapshot, isProfileOwnershipCurrent } = useProfiles()
  const snapshot = getProfileOwnershipSnapshot()
  const actor = JSON.stringify([activeProfile.id, activeProfile.createdAt, snapshot?.epoch ?? null])
  const navigate = useNavigate()
  const { unreadCount, openCenter, push } = useNotifications()
  const now = useNow()
  const reminderState = useRef({ actor, notified: new Map<string, number>(), armed: new Set<string>() })
  const { findChannel, guideWindowReadiness, programmeAt, schedule } = store
  const reminders = useMemo(() => store.library.reminders
    .map(id => parseReminder(id, now, { findChannel, guideWindowReadiness, programmeAt, schedule }))
    .filter((r): r is NonNullable<typeof r> => r !== null),
  [store.library.reminders, now, findChannel, guideWindowReadiness, programmeAt, schedule])

  const recordingStateRef = useRef<{ profile: string; rows: Map<string, string> }>({ profile: '', rows: new Map() })
  useEffect(() => {
    if (store.dvrAvailability !== 'available' || !isProfileOwnershipCurrent()) return
    const prevMap = recordingStateRef.current.profile === actor ? recordingStateRef.current.rows : new Map<string, string>()
    const owners = recordingOwners(store.recordings)
    if (store.prefs.recordingAlerts) {
      for (const rec of owners.values()) {
        if (!rec) continue
        const prev = prevMap.get(rec.id)
        if (prev && prev !== recordingFeedbackKey(rec)) {
          if (rec.status === 'recording') {
            push(`Recording started: ${rec.title}`, rec.channelName, {
              level: 'info',
              category: 'library',
              action: { label: 'Open Recordings', run: () => navigate('/recordings') },
            })
          } else {
            const outcome = recordingOutcomeFeedback(rec)
            if (outcome) push(outcome.title, outcome.body, {
              level: outcome.level, category: 'library',
              action: { label: outcome.actionLabel, run: () => navigate(outcome.href) },
            })
          }
        }
      }
    }
    const nextMap = new Map<string, string>()
    for (const rec of owners.values()) if (rec) nextMap.set(rec.id, recordingFeedbackKey(rec))
    recordingStateRef.current = { profile: actor, rows: nextMap }
  }, [actor, isProfileOwnershipCurrent, store.dvrAvailability, store.recordings, store.prefs.recordingAlerts, push, navigate])

  const sourceRefreshRef = useRef<Map<string, string>>(new Map())
  const guideRefreshRef = useRef<Map<string, GuideSource>>(new Map())
  useEffect(() => {
    const prevMap = sourceRefreshRef.current
    if (store.prefs.refreshAlerts) {
      for (const pl of store.playlists) {
        const prev = prevMap.get(`pl:${pl.id}`)
        if (prev === 'importing' && pl.status === 'parsed') {
          push(`Playlist updated: ${pl.name}`, `${pl.channels.length} channels ready`, {
            level: 'success',
            category: 'sources',
            action: { label: 'Open Live TV', run: () => navigate('/live') },
          })
        } else if (prev === 'importing' && pl.status === 'failed') {
          push(`Playlist refresh failed: ${pl.name}`, pl.error || 'Could not reach source', {
            level: 'warning',
            category: 'sources',
            action: { label: 'Inspect Sources', run: () => navigate('/sources') },
          })
        }
      }
      for (const gd of store.guides) {
        const previous = guideRefreshRef.current.get(gd.id)
        if (previous?.status !== 'importing' || previous.op !== gd.op) continue
        const inspect = { label: 'Inspect Sources', run: () => navigate('/sources') }
        const operation = `guide-refresh:${gd.id}:${gd.op}`
        if (gd.status === 'failed') {
          push(`TV Guide update failed: ${gd.name}`, gd.summary
            ? 'Previously loaded listings are still shown. Check Sources for the failure.'
            : 'No listings could be loaded. Check Sources for the failure.', {
            level: 'warning', category: 'epg', action: inspect, dedupeKey: operation,
          })
        } else if (gd.status === 'ready' && gd.summary && gd.summary !== previous.summary) {
          const { programmes, warnings } = gd.summary
          const listing = programmes === 0 ? 'No programmes were returned.' : `${programmes} ${programmes === 1 ? 'programme' : 'programmes'} loaded.`
          const hasWarnings = warnings.length > 0
          push(hasWarnings ? `TV Guide updated with warnings: ${gd.name}` : programmes === 0
            ? `TV Guide update returned no listings: ${gd.name}`
            : `TV Guide updated: ${gd.name}`,
          hasWarnings ? `${listing} ${warnings.length} import ${warnings.length === 1 ? 'warning' : 'warnings'}. Check Sources for details.` : listing, {
            level: hasWarnings ? 'warning' : programmes === 0 ? 'info' : 'success',
            category: 'epg',
            action: hasWarnings || programmes === 0 ? inspect : { label: 'Open TV Guide', run: () => navigate('/live') },
            dedupeKey: operation,
          })
        }
      }
    }
    const nextMap = new Map<string, string>()
    for (const pl of store.playlists) nextMap.set(`pl:${pl.id}`, pl.status)
    sourceRefreshRef.current = nextMap
    guideRefreshRef.current = new Map(store.guides.map((guide) => [guide.id, guide]))
  }, [store.playlists, store.guides, store.prefs.refreshAlerts, push, navigate])

  useEffect(() => {
    const previous = reminderState.current
    const notified = previous.actor === actor ? previous.notified : new Map<string, number>()
    for (const [id, start] of notified) if (start < now - 2 * 60_000) notified.delete(id)
    const armed = new Set<string>()
    reminderState.current = { actor, notified, armed }
    if (!store.prefs.reminderAlerts || !isProfileOwnershipCurrent()) return

    for (const r of reminders) {
      const diff = r.start - now
      if (diff > 5 * 60 * 1000) armed.add(r.id)
      // If reminder is within 5 minutes or starting now and hasn't been notified yet
      if (diff <= 5 * 60 * 1000 && diff >= -2 * 60 * 1000 && !notified.has(r.id)) {
        notified.set(r.id, r.start)
        if (previous.actor === actor && previous.armed.has(r.id)) playProgrammeReminderSound()
        const mins = Math.max(1, Math.round(diff / 60000))
        push(
          `Upcoming: ${r.title}`,
          diff > 30000 ? `Starts in ${mins} min on ${r.label}` : `Starting now on ${r.label}`,
          {
            level: 'info',
            category: 'epg',
            action: {
              label: 'Tune In',
              run: () => {
                const current = getProfileOwnershipSnapshot()
                if (isProfileOwnershipCurrent() && current?.profileId === snapshot?.profileId && current?.epoch === snapshot?.epoch) {
                  navigate(`/live?channel=${encodeURIComponent(r.channelId)}`)
                }
              },
            },
          },
        )
      }
    }
  }, [reminders, now, push, navigate, actor, getProfileOwnershipSnapshot, isProfileOwnershipCurrent, snapshot?.profileId, snapshot?.epoch, store.prefs.reminderAlerts])

  const futureReminders = reminders.filter((r) => r.start > now)
  const totalBadges = unreadCount + futureReminders.length

  return (
    <Tooltip content="Notifications and reminders" position="bottom">
      <button
        type="button"
        className="icon-btn header-notif-btn"
        aria-label={`Notifications and reminders, ${totalBadges} unread`}
        onClick={openCenter}
      >
        <Icon name="bell" />
        {totalBadges > 0 && (
          <span className="bell-dot" aria-hidden="true">
            {totalBadges > 9 ? '9+' : totalBadges}
          </span>
        )}
      </button>
    </Tooltip>
  )
}

function HeaderProfileMenu() {
  const { profiles, activeProfile, switchProfileWithPin, unlockProfile, requiresPinToSwitch, isKidsMode } = useProfiles()
  const [open, setOpen] = useState(false)
  const [pinTargetId, setPinTargetId] = useState<string | null>(null)
  const [enteredPin, setEnteredPin] = useState('')
  const [pinError, setPinError] = useState<string | null>(null)
  const [pinVkOpen, setPinVkOpen] = useState(false)
  const [pinPending,setPinPending]=useState(false)
  const [switchError,setSwitchError]=useState('')
  const switchTicket = useRef<symbol | null>(null)
  useEffect(() => () => { switchTicket.current = null }, [open])
  const pinRequest=useRef<symbol|null>(null)
  const pinPanelRef=useRef<HTMLDivElement>(null)
  const pinInputRef=useRef<HTMLInputElement>(null)
  const pinKeypadRef=useRef<HTMLButtonElement>(null)
  const pinDescriptionId=useId()
  const pinErrorId=useId()
  const cancelPin=()=>{
    pinRequest.current=null
    setPinPending(false)
    setPinTargetId(null)
    setEnteredPin('')
    setPinError(null)
    setPinVkOpen(false)
    triggerRef.current?.focus()
  }
  useEffect(()=>()=>{pinRequest.current=null},[])
  const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 64, right: 20 })
  const menuRef = useRef<HTMLDivElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (!rect) return
      setMenuPos({
        top: Math.round(rect.bottom + 8),
        right: Math.max(12, Math.round(window.innerWidth - rect.right)),
      })
    }
    updatePosition()
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (!menuRef.current?.contains(target) && !dropdownRef.current?.contains(target)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open])

  useEffect(() => {
    if (!pinTargetId) return
    const onKey = (e: KeyboardEvent) => {
      // The nested keypad owns Escape while it is open; do not also
      // cancel the parent PIN request. Only Tab boundaries are trapped.
      if (e.key === 'Escape' && !pinVkOpen) {
        e.preventDefault()
        e.stopPropagation()
        cancelPin()
        return
      }
      if(e.key!=='Tab'||e.defaultPrevented)return
      const scope=pinVkOpen
        ? document.querySelector<HTMLElement>('.virtual-kb-backdrop[aria-label="Enter Parental PIN"]')
        : pinPanelRef.current
      if(!scope)return
      const controls=[...scope.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]')]
        .filter(el=>!el.closest('[hidden],[inert],[aria-hidden="true"]'))
      const first=controls[0],last=controls.at(-1)
      if(!first||!last){e.preventDefault();return}
      const active=document.activeElement
      if(!scope.contains(active)||!controls.includes(active as HTMLElement)||(e.shiftKey?active===first:active===last)){
        e.preventDefault()
        e.stopPropagation()
        ;(e.shiftKey?last:first).focus()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [pinTargetId,pinVkOpen])

  const handleSelectProfile = async (p: UserProfile) => {
    setSwitchError('')
    if (p.id === activeProfile.id) {
      setOpen(false)
      triggerRef.current?.focus()
      return
    }

    if (requiresPinToSwitch(p.id)) {
      setPinTargetId(p.id)
      setEnteredPin('')
      setPinError(null)
      setOpen(false)
      return
    }

    const ticket = switchTicket.current = Symbol()
    const current = () => switchTicket.current === ticket
    const request = switchProfileWithPin(p.id)
    const result = request.requiresRetirement ? await unlockProfile(p.id, '', current) : request
    if (!current()) return
    switchTicket.current = null
    if(!result.success){
      if(!result.requiresPin){setSwitchError(result.error??'Could not switch profiles. Try again.');return}
      setPinTargetId(p.id)
      setEnteredPin('')
      setPinError(result.error??'Could not switch profiles. Try again.')
    }
    setOpen(false)
    triggerRef.current?.focus()
  }

  const submitPin=async()=>{
    if(!pinTargetId||pinRequest.current||!enteredPin.trim())return
    const ticket=Symbol()
    pinRequest.current=ticket
    setPinPending(true)
    setPinError(null)
    const current=()=>pinRequest.current===ticket
    try{
      const result=await unlockProfile(pinTargetId,enteredPin,current)
      if(!current())return
      if(result.success){cancelPin();return}
      setPinError(result.error??'Incorrect PIN. Please try again.')
    }finally{
      if(current()){pinRequest.current=null;setPinPending(false)}
    }
  }
  const handlePinSubmit=(e:React.FormEvent)=>{e.preventDefault();void submitPin()}

  const targetProfile = profiles.find((p) => p.id === pinTargetId)

  return (
    <div ref={menuRef} style={{ position: 'relative' }}>
      <button
        ref={triggerRef}
        type="button"
        className="header-profile-pill"
        onClick={() => {setSwitchError('');setOpen(!open)}}
        aria-label={`Profile: ${activeProfile.name}${isKidsMode ? ' (Kids Mode)' : ''}`}
        title={`Profile: ${activeProfile.name}`}
      >
        <span
          className="header-profile-avatar"
          style={{
            background: activeProfile.avatarColor,
            color: '#ffffff',
          }}
        >
          <Icon name={activeProfile.avatarIcon} size={14} />
        </span>
        <span className="header-profile-name">{activeProfile.name || 'My Profile'}</span>
        <Icon name="down" size={12} className="header-profile-chevron" />
        {isKidsMode && (
          <span
            style={{
              fontSize: '8px',
              fontWeight: 800,
              background: 'var(--accent)',
              color: 'var(--accent-ink, #ffffff)',
              padding: '1px 4px',
              borderRadius: '3px',
              letterSpacing: '0.5px',
            }}
          >
            KIDS
          </span>
        )}
      </button>

      {open && typeof document !== 'undefined' && createPortal(
        <div
          ref={dropdownRef}
          className="ds-context-menu header-profile-dropdown material-surface"
          data-material-surface="contextMenu"
          style={{
            position: 'fixed',
            top: `${menuPos.top}px`,
            right: `${menuPos.right}px`,
            width: '220px',
            zIndex: 'var(--z-popover, 120)',
          }}
          role="menu"
          aria-label="Profile Switcher"
        >
          <div className="ds-context-header" style={{ padding: '8px 12px', borderBottom: '1px solid var(--line)' }}>
            <div style={{ fontWeight: 600, fontSize: '0.875rem' }}>{activeProfile.name}</div>
            <div className="muted" style={{ fontSize: '0.75rem' }}>{isKidsMode ? 'Kids Profile' : 'Household Member'}</div>
          </div>
          {switchError&&<p role="alert" className="field-error" style={{padding:'4px 12px',margin:0}}>{switchError}</p>}
          <div className="ds-context-list" style={{ padding: '4px 0' }}>
            {profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                role="menuitem"
                className="ds-context-item"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  width: '100%',
                  padding: '8px 12px',
                  background: p.id === activeProfile.id ? 'var(--state-hover)' : 'transparent',
                }}
                onClick={() => handleSelectProfile(p)}
              >
                <span
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: '50%',
                    background: p.avatarColor,
                    display: 'grid',
                    placeItems: 'center',
                    color: '#fff',
                  }}
                >
                  <Icon name={p.avatarIcon} size={12} />
                </span>
                <span style={{ flex: 1, textAlign: 'left', fontWeight: p.id === activeProfile.id ? 600 : 400 }}>{p.name}</span>
                {p.isKids && <span className="pill" style={{ fontSize: '9px', padding: '1px 4px' }}>Kids</span>}
                {p.id === activeProfile.id && <Icon name="check" size={14} />}
              </button>
            ))}
            <div style={{ height: '1px', background: 'var(--line)', margin: '4px 0' }} />
            <Link
              to="/settings/profiles"
              className="ds-context-item"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '8px 12px',
                textDecoration: 'none',
                color: 'var(--text-2)',
              }}
              onClick={() => setOpen(false)}
            >
              <Icon name="cog" size={14} />
              <span>Manage Profiles</span>
            </Link>
          </div>
        </div>,
        document.body,
      )}

      {pinTargetId && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Parental Lock PIN Verification"
          aria-describedby={pinDescriptionId}
          className="header-profile-pin-overlay"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgb(var(--scrim) / 0.72)',
            backdropFilter: 'blur(4px)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 'var(--z-modal, 200)',
          }}
        >
          <div
            ref={pinPanelRef}
            className="header-profile-pin-panel"
            style={{
              background: 'var(--surface-modal, var(--surface))',
              border: '1px solid var(--line-strong)',
              borderRadius: '12px',
              boxShadow: 'var(--shadow-modal)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
              <Icon name="lock" size={20} />
              <h3 style={{ margin: 0, fontSize: '1.1rem', color: 'var(--text)' }}>Parental PIN Required</h3>
            </div>
            <p id={pinDescriptionId} style={{ fontSize: '0.875rem', color: 'var(--text-2)', marginBottom: '16px' }}>
              Switching from Kids Mode to <strong>{targetProfile?.name ?? 'profile'}</strong> requires the parental lock PIN.
            </p>
            <form onSubmit={handlePinSubmit}>
              <input
                ref={pinInputRef}
                aria-label="Enter parental PIN"
                aria-invalid={!!pinError}
                aria-describedby={pinError?pinErrorId:undefined}
                type="password"
                maxLength={8}
                pattern="[0-9]*"
                inputMode="numeric"
                autoFocus
                placeholder="Enter PIN"
                disabled={pinPending}
                value={enteredPin}
                onChange={(e) => {
                  setEnteredPin(e.target.value)
                  setPinError(null)
                }}
                style={{
                  width: '100%',
                  padding: '10px 14px',
                  borderRadius: '6px',
                  border: '1px solid var(--line-strong)',
                  background: 'var(--surface-input)',
                  color: 'var(--text)',
                  fontSize: '1.2rem',
                  letterSpacing: '4px',
                  textAlign: 'center',
                  marginBottom: '12px',
                }}
              />
              {pinError && (
                <div id={pinErrorId} role="alert" style={{ color: 'var(--bad)', fontSize: '0.8rem', marginBottom: '12px', textAlign: 'center' }}>
                  {pinError}
                </div>
              )}
              <div className="header-profile-pin-actions">
                <button
                  ref={pinKeypadRef}
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() => setPinVkOpen(true)}
                  disabled={pinPending}
                  title="Open On-Screen Number Keypad"
                >
                  <Icon name="keyboard" size={14} />
                  Keypad
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={cancelPin}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-small" disabled={pinPending||!enteredPin.trim()}>
                  {pinPending?'Verifying…':'Unlock & Switch'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body,
      )}

      {pinVkOpen && typeof document !== 'undefined' && createPortal(
        <VirtualKeyboard
          open={pinVkOpen}
          value={enteredPin}
          onChange={(val) => {
            setEnteredPin(val)
            setPinError(null)
          }}
          onSubmit={() => {
            setPinVkOpen(false)
            pinInputRef.current?.focus({preventScroll:true})
            void submitPin()
          }}
          onClose={() => {setPinVkOpen(false);pinKeypadRef.current?.focus({preventScroll:true})}}
          title="Enter Parental PIN"
          masked
          pinLength={4}
          placeholder="Enter 4-digit PIN..."
          urlMode={false}
        />,
        document.body,
      )}
    </div>
  )
}

interface SearchSuggestion {
  id: string
  title: string
  subtitle: string
  type: 'channel' | 'movie' | 'series' | 'live'
  to: string
  badge: string
}

function HeaderSearch({ placeholder, onOpenQuickSearch }: { placeholder: string; onOpenQuickSearch?: () => void }) {
  const navigate = useNavigate()
  const store = useStore()
  const now = useNow()
  const [query, setQuery] = useState('')
  const [isOpen, setIsOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [popoverPos, setPopoverPos] = useState({ top: 64, right: 24, maxHeight: 0 })
  const containerRef = useRef<HTMLDivElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const results: SearchSuggestion[] = []

    // 1. Live TV Channels (up to 3)
    for (const c of store.channels) {
      if (results.filter((r) => r.type === 'channel').length >= 3) break
      const name = (c.name || '').toLowerCase()
      const num = String(c.number || '')
      if (name.includes(q) || num === q) {
        results.push({
          id: `ch-${c.id}`,
          title: c.name,
          subtitle: `Channel ${c.number || ''} ${c.categories?.length ? `- ${c.categories[0]}` : ''}`,
          type: 'channel',
          to: `/live?channel=${encodeURIComponent(c.id)}`,
          badge: 'Live TV',
        })
      }
    }

    // 2. Movies (up to 3)
    for (const m of movies) {
      if (results.filter((r) => r.type === 'movie').length >= 3) break
      if (m.title.toLowerCase().includes(q) || m.genres?.some((g) => g.toLowerCase().includes(q))) {
        results.push({
          id: `movie-${m.id}`,
          title: m.title,
          subtitle: `${m.year} - ${m.genres?.slice(0, 2).join(', ') || 'Movie'}`,
          type: 'movie',
          to: `/movies/${encodeURIComponent(m.id)}`,
          badge: 'Movie',
        })
      }
    }

    // 3. Series (up to 3)
    for (const s of series) {
      if (results.filter((r) => r.type === 'series').length >= 3) break
      if (s.title.toLowerCase().includes(q) || s.genres?.some((g) => g.toLowerCase().includes(q))) {
        results.push({
          id: `series-${s.id}`,
          title: s.title,
          subtitle: `${s.seasons?.length || 1} ${(s.seasons?.length || 1) === 1 ? 'Season' : 'Seasons'} - ${s.genres?.slice(0, 2).join(', ') || 'Series'}`,
          type: 'series',
          to: `/series/${encodeURIComponent(s.id)}`,
          badge: 'Series',
        })
      }
    }

    // 4. Live Programmes (up to 2)
    for (const c of store.channels) {
      if (results.filter((r) => r.type === 'live').length >= 2) break
      const prog = store.programmeAt(c, now)
      if (prog && prog.title.toLowerCase().includes(q)) {
        results.push({
          id: `prog-${prog.id || c.id}`,
          title: prog.title,
          subtitle: `On now on ${c.name} (${c.number || ''})`,
          type: 'live',
          to: `/live?channel=${encodeURIComponent(c.id)}`,
          badge: 'On Now',
        })
      }
    }

    return results
  }, [query, store, now])

  useEffect(() => {
    if (!isOpen || !query.trim()) return
    const updatePosition = () => {
      const rect = containerRef.current?.getBoundingClientRect()
      if (!rect) return
      const top = Math.round(rect.bottom + 8)
      const viewport = window.visualViewport
      const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight
      setPopoverPos({
        top,
        right: Math.max(16, Math.round(window.innerWidth - rect.right)),
        maxHeight: Math.max(0, Math.floor(bottom - top - 12)),
      })
    }
    updatePosition()
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        containerRef.current && !containerRef.current.contains(target) &&
        (!dropdownRef.current || !dropdownRef.current.contains(target))
      ) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    const viewport = window.visualViewport
    viewport?.addEventListener('resize', updatePosition)
    viewport?.addEventListener('scroll', updatePosition)
    return () => {
      viewport?.removeEventListener('resize', updatePosition)
      viewport?.removeEventListener('scroll', updatePosition)
      document.removeEventListener('mousedown', handleClickOutside)
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [isOpen, query])

  useEffect(() => {
    const dropdown = dropdownRef.current
    if (!isOpen || activeIndex < 0 || !dropdown) return
    const item = dropdown.querySelector(`#header-search-option-${activeIndex}`)
    if (!item) return
    const box = dropdown.getBoundingClientRect()
    const option = item.getBoundingClientRect()
    // Move only the popup scrollport, which keeps the narrow-screen header in place.
    if (option.bottom > box.bottom) dropdown.scrollTop += option.bottom - box.bottom
    else if (option.top < box.top) dropdown.scrollTop += option.top - box.top
  }, [activeIndex, isOpen])

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    if (isOpen && activeIndex >= 0 && activeIndex < suggestions.length) {
      const selected = suggestions[activeIndex]
      if (selected) {
        setIsOpen(false)
        setQuery('')
        navigate(selected.to)
        return
      }
    }
    if (query.trim()) {
      setIsOpen(false)
      navigate(`/search?q=${encodeURIComponent(query.trim())}`)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!isOpen && query.trim()) {
        setIsOpen(true)
      } else {
        setActiveIndex((prev) => (prev < suggestions.length - 1 ? prev + 1 : 0))
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((prev) => (prev > 0 ? prev - 1 : suggestions.length - 1))
    } else if (e.key === 'Escape' && isOpen && query.trim()) {
      e.preventDefault()
      e.stopPropagation()
      setIsOpen(false)
      setActiveIndex(-1)
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      handleSubmit()
    }
  }

  return (
    <div className="header-search-container" ref={containerRef}>
      <form className="search-pill-form material-surface" data-material-surface="search" onSubmit={handleSubmit} role="search">
        <label htmlFor="header-search-input" className="sr-only">Search</label>
        <Icon name="search" size={16} />
        <input
          ref={inputRef}
          data-tour="global-search"
          id="header-search-input"
          type="search"
          className="search-pill-input"
          placeholder={placeholder}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setIsOpen(true)
            setActiveIndex(-1)
          }}
          onFocus={() => {
            if (query.trim()) setIsOpen(true)
          }}
          onKeyDown={handleKeyDown}
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-autocomplete="list"
          aria-controls={isOpen && query.trim() ? 'header-search-options' : undefined}
          aria-activedescendant={isOpen && suggestions[activeIndex] ? `header-search-option-${activeIndex}` : undefined}
          aria-expanded={isOpen && Boolean(query.trim())}
        />
        {query ? (
          <button
            type="button"
            className="search-pill-clear"
            onClick={() => {
              setQuery('')
              setIsOpen(false)
              inputRef.current?.focus()
            }}
            aria-label="Clear search"
          >
            <Icon name="close" size={14} />
          </button>
        ) : (
          <button
            type="button"
            className="search-pill-kbd"
            onClick={onOpenQuickSearch}
            title="Open Quick Search Modal"
            aria-label="Open Quick Search Modal"
          >
            /
          </button>
        )}
      </form>

      {isOpen && query.trim() && typeof document !== 'undefined' && createPortal(
        <div
          ref={dropdownRef}
          id="header-search-dropdown"
          className="header-search-popover material-surface"
          data-material-surface="search"
          style={{
            top: `${popoverPos.top}px`,
            right: `${popoverPos.right}px`,
            '--header-search-space': `${popoverPos.maxHeight}px`,
          } as React.CSSProperties}
        >
          <div id="header-search-options" role="listbox" aria-label="Quick search results" className="header-search-suggestions">
              {suggestions.map((item, idx) => {
                const isSelected = idx === activeIndex
                return (
                  <div
                    key={item.id}
                    id={`header-search-option-${idx}`}
                    role="option"
                    aria-selected={isSelected}
                    className={`header-search-item ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => {
                      setIsOpen(false)
                      setQuery('')
                      navigate(item.to)
                    }}
                    onMouseEnter={() => setActiveIndex(idx)}
                  >
                    <div className="header-search-item-info">
                      <span className="header-search-item-title">{item.title}</span>
                      <span className="header-search-item-sub">{item.subtitle}</span>
                    </div>
                    <span className={`header-search-badge badge-${item.type}`}>{item.badge}</span>
                  </div>
                )
              })}
          </div>
          {suggestions.length === 0 && (
            <div className="header-search-empty" role="status">
              <span>No quick results found</span>
            </div>
          )}

          <button
            type="button"
            className="header-search-footer"
            onClick={() => {
              setIsOpen(false)
              navigate(`/search?q=${encodeURIComponent(query.trim())}`)
            }}
          >
            <span>Search the full catalogue for &ldquo;{query.trim()}&rdquo;</span>
            <Icon name="right" size={14} />
          </button>
        </div>,
        document.body,
      )}
    </div>
  )
}

/** Per-screen header from the mockup: title and sub-tabs on the left, search, bell and clock on the right. */
export function PageHeader({
  title,
  tabs,
  search = true,
  searchPlaceholder = 'Search Kinora...',
  overlay = false,
  actions,
  leadingSystemControl,
}: {
  title?: ReactNode
  tabs?: ReactNode
  search?: boolean
  searchPlaceholder?: string
  overlay?: boolean
  actions?: ReactNode
  leadingSystemControl?: ReactNode
}) {
  const history = useHeaderNavigation()
  const now = useNow()
  const { prefs, setViewMode } = useStore()
  const openNav = useContext(NavMenuContext)
  const [castOpen, setCastOpen] = useState(false)
  const [quickSearchOpen, setQuickSearchOpen] = useState(false)
  const { isConnected, session } = useCasting()
  const isDlnaCastingEnabled = useFeatureFlag('dlnaCasting')

  const openPalette = () => {
    window.dispatchEvent(new CustomEvent('kinora:command-palette'))
  }

  const openShortcuts = () => {
    window.dispatchEvent(new CustomEvent('kinora:shortcuts'))
  }

  useEffect(() => {
    const handleOpenQuickSearch = () => setQuickSearchOpen(true)
    window.addEventListener('kinora:quick-search', handleOpenQuickSearch)
    return () => {
      window.removeEventListener('kinora:quick-search', handleOpenQuickSearch)
    }
  }, [])

  return (
    <header className={`page-header${overlay ? ' is-overlay material-surface' : ''}${tabs ? ' has-tabs' : ''}`} data-material-surface={overlay ? 'header' : undefined}>
      <div className="page-header-main-row">
      <button type="button" className="icon-btn menu-btn" aria-label="Open menu" onClick={openNav} data-tour="nav-toggle"><Icon name="menu" /></button>
      
      <div className={`header-history-nav${overlay ? '' : ' material-surface'}`} data-material-surface={overlay ? undefined : 'header'}>
        <button
          type="button"
          className="header-history-btn"
          disabled={!history.canBack}
          onClick={() => history.move(-1)}
          aria-label="Go back"
          title="Back"
        >
          <Icon name="left" size={16} />
        </button>
        <button
          type="button"
          className="header-history-btn"
          disabled={!history.canForward}
          onClick={() => history.move(1)}
          aria-label="Go forward"
          title="Forward"
        >
          <Icon name="right" size={16} />
        </button>
      </div>

      <div className="page-header-left">
        {title && <h1 className="page-title" data-tour="page-heading" tabIndex={-1}>{title}</h1>}
      </div>

      <div className="page-header-right">
        {search && <HeaderSearch placeholder={searchPlaceholder} onOpenQuickSearch={() => setQuickSearchOpen(true)} />}
        <div className={`header-system-controls${overlay ? '' : ' material-surface'}`} data-material-surface={overlay ? undefined : 'header'}>
          {leadingSystemControl}
          <BackgroundTaskTrigger detail={prefs.taskFeedbackDetail} />
          <NotificationsAndReminders />
          <button
            type="button"
            className={`icon-btn header-view-mode-btn ${prefs.viewMode === 'tv' ? 'is-tv-mode' : ''}`}
            aria-label={prefs.viewMode === 'tv' ? 'Switch to Desktop Mode (Ctrl+Shift+T)' : 'Switch to TV Box Mode (Ctrl+Shift+T)'}
            title={prefs.viewMode === 'tv' ? 'Switch to Desktop Mode (Ctrl+Shift+T)' : 'Switch to TV Box Mode (Ctrl+Shift+T)'}
            onClick={() => setViewMode()}
          >
            <Icon name="desktop" size={18} />
          </button>
          <button
            type="button"
            className="icon-btn header-grid-btn"
            aria-label="Command Palette (Ctrl+K)"
            title="Command Palette (Ctrl+K)"
            onClick={openPalette}
          >
            <Icon name="grid" size={18} />
          </button>
          {(isDlnaCastingEnabled || isConnected) && (
            <button
              type="button"
              className={`icon-btn header-cast-btn ${isConnected ? 'is-connected' : ''}`}
              aria-label={isConnected ? session?.state==='connected' ? `Cast request acknowledged by ${session.device.name}` : `Casting to ${session?.device.name}` : 'Cast to device'}
              title={isConnected ? session?.state==='connected' ? `Cast request acknowledged by ${session.device.name}` : `Casting to ${session?.device.name}` : 'Cast to device'}
              onClick={() => setCastOpen(true)}
            >
              <Icon name="cast" size={18} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn header-help-btn"
            aria-label="Keyboard shortcuts (?)"
            title="Keyboard shortcuts (?)"
            onClick={openShortcuts}
          >
            <Icon name="helpCircle" size={18} />
          </button>
        </div>
        {/* Profile avatar and household profile switcher */}
        <HeaderProfileMenu />
        <time className="header-clock tnum" dateTime={new Date(now).toISOString()}>{clock(now, prefs.timeFormat)}</time>
      </div>
      </div>
      {actions && <div className="header-page-actions" role="group" aria-label="Page actions">{actions}</div>}
      {tabs && <div className="page-header-tabs-row">{tabs}</div>}
      {(isDlnaCastingEnabled || isConnected) && castOpen && typeof document !== 'undefined' && createPortal(
        <CastModal open={castOpen} onClose={() => setCastOpen(false)} discoveryEnabled={isDlnaCastingEnabled} />,
        document.body,
      )}
      {quickSearchOpen && typeof document !== 'undefined' && createPortal(
        <QuickSearchModal open={quickSearchOpen} onClose={() => setQuickSearchOpen(false)} />,
        document.body,
      )}
    </header>
  )
}
