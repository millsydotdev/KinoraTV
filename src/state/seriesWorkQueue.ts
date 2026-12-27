import { seriesRetryDelay } from './seriesEvaluationOwner'

/** Acknowledged pages advance independently of retries and retention. */
export class SeriesWorkQueue<T extends object> {
  readonly seen = new WeakSet<T>()
  private readonly pending = new Map<T, { due: number; attempt: number }>()
  private retention: { due: number; attempt: number } | null = null

  isDue(row: T, now: number) { return (this.pending.get(row)?.due ?? Infinity) <= now }
  retentionDue(now: number) { return (this.retention?.due ?? Infinity) <= now }
  get hasRetention() { return this.retention !== null }
  get hasPending() { return this.pending.size > 0 || this.hasRetention }

  private defer(previous: { attempt: number } | undefined, now: number) {
    const attempt = previous?.attempt ?? 0
    return { due: now + seriesRetryDelay(attempt), attempt: attempt + 1 }
  }

  accept(rows: readonly T[], retryable: ReadonlySet<number>, retentionPending: boolean, now: number) {
    rows.forEach((row, index) => {
      this.seen.add(row)
      if (retryable.has(index)) this.pending.set(row, this.defer(this.pending.get(row), now))
      else this.pending.delete(row)
    })
    if (retentionPending) {
      if (!this.retention || this.retention.due <= now) this.retention = this.defer(this.retention ?? undefined, now)
    } else this.retention = null
  }

  fail(rows: readonly T[], now: number) {
    this.accept(rows, new Set(rows.map((_, index) => index)), true, now)
  }

  // Called only after a complete scan finds no due rows in the current guide.
  discardAbsentDue(now: number) {
    let discarded = false
    for (const [row, work] of this.pending) {
      if (work.due <= now) { this.pending.delete(row); discarded = true }
    }
    return discarded
  }

  nextWake(): number | null {
    let due = this.retention?.due ?? Infinity
    for (const work of this.pending.values()) due = Math.min(due, work.due)
    return Number.isFinite(due) ? due : null
  }
}
