/** Local XMLTV windows only; paired server data keeps its own authority. */
export const GUIDE_RESIDENT_DAY_LIMIT = 7

type RequestWindowOptions = {
  calendarDays: readonly [number, number]
  onEvict: (days: readonly number[]) => void
}

/** Apply the same date eviction to listings and all authority/absence indexes. */
export function withoutGuideDays<T>(index: Map<number, T>, evicted: readonly number[]): Map<number, T> {
  if (!evicted.some((day) => index.has(day))) return index
  const next = new Map(index)
  for (const day of evicted) next.delete(day)
  return next
}

export function createGuideRequestTracker() {
  let generation: string | undefined
  // Insertion order is LRU. Keep slot dates across catalogue changes so a
  // bounded last-good snapshot can stay read-only while new data is fetched.
  const windows = new Map<number, Set<string> | null>()
  const leases = new Map<symbol, ReadonlySet<number>>()
  const advanceGeneration = (key: string) => {
    if (key === generation) return
    generation = key
    // Keep bounded dates, never the old receipts. This must run on a
    // committed scope change even when that scope could not issue any IPC.
    for (const existing of windows.keys()) windows.set(existing, null)
  }

  return {
    advanceGeneration,
    rebind(key: string, changed: ReadonlySet<string>, retire: (ticket: Set<string>, ids: ReadonlySet<string>) => void) {
      generation = key
      for (const ticket of windows.values()) {
        if (!ticket) continue
        for (const id of changed) ticket.delete(id)
        retire(ticket, changed)
      }
    },
    retainDays(days: readonly number[]): () => void {
      const owner = Symbol()
      leases.set(owner, new Set(days))
      return () => { leases.delete(owner) }
    },
    hasDay(key: string, day: number): boolean {
      return generation === key && windows.get(day) instanceof Set
    },
    forDay(key: string, day: number, options?: RequestWindowOptions): Set<string> {
      advanceGeneration(key)
      const channels = windows.get(day) ?? new Set<string>()
      windows.delete(day)
      windows.set(day, channels)

      if (windows.size > GUIDE_RESIDENT_DAY_LIMIT) {
        const calendar: readonly number[] = options?.calendarDays ?? []
        const dates = [...windows.keys()]
        const optional = dates.filter((value) => value !== day && !calendar.includes(value))
        const active = [...leases.values()]
        // Current screens keep at most four extra distinct dates. If a future
        // caller leases more, evict the oldest optional slot rather than
        // silently break the cap or drop the new request/today/tomorrow.
        const victim = optional.find((value) => active.every((days) => !days.has(value))) ?? optional[0] ?? dates[0]!
        windows.delete(victim)
        options?.onEvict([victim])
      }
      return channels
    },
    isCurrent(key: string, day: number, channels: Set<string>): boolean {
      return generation === key && windows.get(day) === channels
    },
  }
}
