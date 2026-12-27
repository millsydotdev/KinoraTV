import type { GuideQuery } from '../lib/native'

export const GUIDE_MAX_NATIVE_READS = 2
export const GUIDE_MAX_WAITING_READS = 8

export class GuideReadCapacityError extends Error {
  constructor() {
    super('Local Guide read capacity reached; retry the current listing.')
    this.name = 'GuideReadCapacityError'
  }
}

/** The rendered rows are logical stations; requests must cover their owned raw members. */
export function guideMemberBatches(
  rows: readonly { id: string; memberIds?: string[] }[], start: number, end: number, size: number,
): string[][] {
  const seen = new Set<string>()
  const batches: string[][] = []
  let batch: string[] = []
  for (let index = start; index < Math.min(end, rows.length); index++) {
    const row = rows[index]!
    for (const id of row.memberIds?.length ? row.memberIds : [row.id]) {
      if (seen.has(id)) continue
      seen.add(id)
      batch.push(id)
      if (batch.length === size) {
        batches.push(batch)
        batch = []
      }
    }
  }
  if (batch.length) batches.push(batch)
  return batches
}

type Ticket = Set<string>
type Read<T> = {
  valid: () => boolean
  run: () => Promise<T | null>
  resolve: (value: T | null) => void
  reject: (reason: unknown) => void
}

function signature(queries: GuideQuery[]): string {
  return JSON.stringify(queries.map(({ guide, ids }) => [guide, [...new Set(ids)].sort()] as const)
    .sort(([left], [right]) => left.localeCompare(right)))
}

/** Bounded producer: wait for this batch's admitted owner promises before the next.
 * A replaced/unmounted viewport must not launch new work after its current batch settles.
 */
export async function runGuideBatches(
  batches: readonly string[][], days: readonly number[],
  read: (day: number, ids: string[]) => Promise<void> | undefined,
  valid: () => boolean,
): Promise<void> {
  if (days.length > GUIDE_MAX_NATIVE_READS) throw new Error('Guide batch exceeds native read slots.')
  for (const ids of batches) {
    if (!valid()) return
    await Promise.all(days.map((day) => read(day, ids)))
  }
}

/** Only local day-window reads. A retired read is no longer eligible to start. */
export function createGuideReadQueue<T>() {
  let active = 0
  let scheduled = false
  const waiting: Read<T>[] = []
  type SharedRead = { result: Promise<T | null>; owners: Map<Read<T>['valid'], readonly string[]> }
  const exactReads = new WeakMap<Ticket, Map<string, SharedRead>>()
  const ownerReads = new WeakMap<Ticket, Map<string, Promise<void>>>()

  const releaseInvalidated = () => {
    // Release invalidated jobs even while both launch slots are busy.
    for (let index = waiting.length - 1; index >= 0; index--) {
      const next = waiting[index]!
      if (!next.valid()) {
        waiting.splice(index, 1)
        next.resolve(null)
      }
    }
  }

  const pump = () => {
    scheduled = false
    releaseInvalidated()
    while (active < GUIDE_MAX_NATIVE_READS && waiting.length) {
      const next = waiting.shift()!
      if (!next.valid()) {
        next.resolve(null)
        continue
      }
      active++
      const done = () => {
        active--
        reconsider()
      }
      // Check the scope again immediately before IPC, not just at enqueue.
      void Promise.resolve().then(() => next.valid() ? next.run() : null).then(
        (value) => { done(); next.resolve(value) },
        (error: unknown) => { done(); next.reject(error) },
      )
    }
  }
  const reconsider = () => {
    if (scheduled) return
    scheduled = true
    queueMicrotask(pump)
  }

  return {
    reconsider,
    retireOwners(ticket: Ticket, ids: ReadonlySet<string>) {
      const reads = exactReads.get(ticket)
      if (reads) for (const [key, read] of reads) {
        for (const members of read.owners.values()) {
          if (members.some(id => ids.has(id))) {
            reads.delete(key)
            break
          }
        }
      }
      const owners = ownerReads.get(ticket)
      if (owners) for (const id of ids) owners.delete(id)
    },
    read(ticket: Ticket, queries: GuideQuery[], valid: Read<T>['valid'], run: Read<T>['run'], members: readonly string[] = []): Promise<T | null> {
      if (!valid()) return Promise.resolve(null)
      let table = exactReads.get(ticket)
      if (!table) {
        table = new Map()
        exactReads.set(ticket, table)
      }
      const key = signature(queries)
      const existing = table.get(key)
      if (existing) {
        existing.owners.set(valid, members)
        return existing.result
      }
      releaseInvalidated()
      // The pump runs in a microtask: reserve free launch slots for work it
      // can admit immediately, without exceeding two active plus eight waiting.
      // Never silently retire valid admitted work (including a joined Retry).
      // The caller handles capacity refusal as a failed current window, not
      // a confirmed empty or indefinitely loading listing.
      const availableSlots = GUIDE_MAX_NATIVE_READS - active
      if (waiting.length >= availableSlots + GUIDE_MAX_WAITING_READS) {
        return Promise.reject(new GuideReadCapacityError())
      }
      const owners = new Map([[valid, members]])
      const activeOwner = () => {
        for (const owns of owners.keys()) if (owns()) return true
        return false
      }
      const result = new Promise<T | null>((resolve, reject) => { waiting.push({ valid: activeOwner, run, resolve, reject }) })
      table.set(key, { result, owners })
      const clear = () => { if (table.get(key)?.result === result) table.delete(key) }
      void result.then(clear, clear)
      reconsider()
      return result
    },
    matchingOwners(ticket: Ticket, ids: string[]): Promise<void>[] {
      const table = ownerReads.get(ticket)
      if (!table) return []
      return [...new Set(ids.map((id) => table.get(id)).filter((item): item is Promise<void> => Boolean(item)))]
    },
    trackOwners(ticket: Ticket, ids: string[], result: Promise<void>): void {
      let table = ownerReads.get(ticket)
      if (!table) {
        table = new Map()
        ownerReads.set(ticket, table)
      }
      for (const id of ids) table.set(id, result)
      const clear = () => {
        for (const id of ids) if (table.get(id) === result) table.delete(id)
      }
      void result.then(clear, clear)
    },
  }
}
