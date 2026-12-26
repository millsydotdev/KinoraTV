import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'

type SleepMode = 'minutes' | 'programme'
type SleepOccurrence = Readonly<{ owner: string | null }>
type SleepSchedule = { owner: string; occurrence: SleepOccurrence; deadline: number; minutes: number; mode: SleepMode; programmeKey?: string }

type ScheduledProgramme = { id: string; start: number; stop: number; title: string; stopEstimated?: boolean }
export function programmeSleepTarget(programme: ScheduledProgramme | undefined, now: number) {
  if (!programme || programme.stopEstimated || !Number.isFinite(now) || !Number.isFinite(programme.start) ||
      !Number.isFinite(programme.stop) || programme.start > now || programme.stop <= now || !programme.title.trim()) return null
  return {
    key: JSON.stringify([programme.id, programme.start, programme.stop, programme.title]),
    title: programme.title,
    remaining: (programme.stop - now) / 1000,
    stop: programme.stop,
  }
}
type SleepReading = { schedule: SleepSchedule; seconds: number }

/** UI-scoped elapsed timer. Playback controls/media time never re-arm its deadline. */
export function useVideoSleepTimer(owner: string | null, onElapsed: () => void) {
  const [occurrence, setOccurrence] = useState<SleepOccurrence | null>(null)
  const committed = useRef<SleepOccurrence | null>(null)
  const ownedSchedule = useRef<SleepSchedule | null>(null)
  const [reading, setReading] = useState<SleepReading | null>(null)
  const visible = occurrence?.owner === owner && reading?.schedule.occurrence === occurrence ? reading : null
  const schedule = visible?.schedule

  const arm = useCallback((seconds: number, minutes: number, mode: SleepMode, programmeKey?: string): boolean => {
    if (!occurrence || committed.current !== occurrence || occurrence.owner !== owner || owner === null || !Number.isFinite(seconds) || seconds <= 0 || !Number.isFinite(minutes) || minutes <= 0) return false
    const before = ownedSchedule.current
    const deadline = performance.now() + seconds * 1000
    if (!Number.isFinite(deadline) || committed.current !== occurrence || ownedSchedule.current !== before) return false
    const next = { owner, occurrence, deadline, minutes, mode, programmeKey }
    ownedSchedule.current = next
    setReading({ schedule: next, seconds: Math.ceil(seconds) })
    return true
  }, [owner, occurrence])

  const cancel = useCallback(() => {
    if (!occurrence || committed.current !== occurrence || occurrence.owner !== owner || owner === null || ownedSchedule.current?.occurrence !== occurrence) return false
    ownedSchedule.current = null
    setReading(null)
    return true
  }, [owner, occurrence])

  useLayoutEffect(() => {
    // Every layout attachment gets a new ticket, including StrictMode and
    // Suspense reconnecting preserved state. An interruption deliberately
    // retires this UI-scoped timer; it must be explicitly armed again.
    const next: SleepOccurrence = { owner }
    committed.current = next
    setOccurrence(next)
    setReading(null)
    return () => {
      if (committed.current !== next) return
      committed.current = null
      if (ownedSchedule.current?.occurrence === next) ownedSchedule.current = null
    }
  }, [owner])

  const check = useEffectEvent((current: SleepSchedule) => {
    if (ownedSchedule.current !== current || committed.current !== current.occurrence) return
    const seconds = Math.max(0, Math.ceil((current.deadline - performance.now()) / 1000))
    if (ownedSchedule.current !== current || committed.current !== current.occurrence || !Number.isFinite(seconds)) return
    if (seconds > 0) {
      setReading((reading) => reading?.schedule !== current || reading.seconds === seconds ? reading : { schedule: current, seconds })
      return
    }
    ownedSchedule.current = null
    setReading(null)
    if (committed.current === current.occurrence && ownedSchedule.current === null) onElapsed()
  })

  useEffect(() => {
    if (!schedule) return
    // Background rendering and suspended/throttled timers can defer interval
    // callbacks. Reconcile the owned elapsed deadline when the page returns,
    // without interpreting a wall-clock adjustment as an elapsed duration.
    const reconcile = () => check(schedule)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') reconcile()
    }
    reconcile()
    if (ownedSchedule.current !== schedule) return
    const interval = window.setInterval(reconcile, 250)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', reconcile)
    window.addEventListener('pageshow', reconcile)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', reconcile)
      window.removeEventListener('pageshow', reconcile)
    }
  }, [schedule])

  return { timer: visible ? {
    owner: visible.schedule.owner,
    deadline: visible.schedule.deadline,
    minutes: visible.schedule.minutes,
    mode: visible.schedule.mode,
    programmeKey: visible.schedule.programmeKey,
    seconds: visible.seconds,
  } : null, arm, cancel }
}
