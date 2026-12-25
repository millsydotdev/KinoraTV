import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'

type SleepMode = 'minutes' | 'programme'
type SleepSchedule = { owner: string; deadline: number; minutes: number; mode: SleepMode; programmeKey?: string }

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
  const ownedSchedule = useRef<SleepSchedule | null>(null)
  const [reading, setReading] = useState<SleepReading | null>(null)
  const visible = reading?.schedule.owner === owner ? reading : null
  const schedule = visible?.schedule

  const arm = useCallback((seconds: number, minutes: number, mode: SleepMode, programmeKey?: string): boolean => {
    if (owner === null || !Number.isFinite(seconds) || seconds <= 0 || !Number.isFinite(minutes) || minutes <= 0) return false
    const next = { owner, deadline: performance.now() + seconds * 1000, minutes, mode, programmeKey }
    ownedSchedule.current = next
    setReading({ schedule: next, seconds: Math.ceil(seconds) })
    return true
  }, [owner])

  const cancel = useCallback(() => {
    if (owner === null || ownedSchedule.current?.owner !== owner) return false
    ownedSchedule.current = null
    setReading(null)
    return true
  }, [owner])

  useLayoutEffect(() => {
    // Stale work is revoked before the newly committed profile or title can own playback.
    if (ownedSchedule.current && ownedSchedule.current.owner !== owner) {
      ownedSchedule.current = null
      setReading((current) => current?.schedule.owner === owner ? current : null)
    }
  }, [owner])

  const check = useEffectEvent((current: SleepSchedule) => {
    if (ownedSchedule.current !== current || current.owner !== owner) return
    const seconds = Math.max(0, Math.ceil((current.deadline - performance.now()) / 1000))
    if (seconds > 0) {
      setReading((reading) => reading?.schedule !== current || reading.seconds === seconds ? reading : { schedule: current, seconds })
      return
    }
    ownedSchedule.current = null
    setReading(null)
    onElapsed()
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

  return { timer: visible ? { ...visible.schedule, seconds: visible.seconds } : null, arm, cancel }
}
