import { reserveProfilePreferenceMutation } from './profilePreferenceAuthority'
import type { ProgrammeCandidate, SeriesEvaluationReceipt } from '../lib/native'

let active = false
export const isSeriesEvaluationActive = () => active

type SeriesTransport = {
  begin: () => Promise<number | null>
  evaluate: (rows: ProgrammeCandidate[], ticket: number) => Promise<SeriesEvaluationReceipt>
  retire: (ticket: number) => Promise<boolean>
}

// The preference writer lease excludes other cooperating processes. Registry
// transitions also check active until native retirement confirms the drain.
export async function runOwnedSeriesEvaluation(
  rows: ProgrammeCandidate[], current: () => boolean, transport: SeriesTransport,
): Promise<SeriesEvaluationReceipt> {
  const lease = reserveProfilePreferenceMutation()
  if (!lease || active || !current()) {
    lease?.release()
    throw new Error('Series owner unavailable.')
  }
  active = true
  let ticket: number | null = null
  try {
    // A late allocation is inert. Only a returned ticket can be submitted.
    ticket = await transport.begin()
    if (ticket === null) throw new Error('Series admission unavailable.')
    if (!lease.isHeld() || !current()) throw new Error('Series owner changed.')
    const result = await transport.evaluate(rows, ticket)
    if (!current()) throw new Error('Series owner changed.')
    return result
  } finally {
    // A rejected IPC can still have reached Rust. Retain the lease until
    // retirement acknowledges that no admitted mutation remains in flight.
    if (ticket !== null) {
      for (;;) {
        try { if (await transport.retire(ticket)) break } catch { /* Retry the drain. */ }
        await new Promise(resolve => setTimeout(resolve, 5000))
      }
    }
    active = false
    lease.release()
  }
}

/** Bound repeated storage or transport failures without a tight retry loop. */
export function seriesRetryDelay(attempt: number): number {
  return Math.min(60_000, 5_000 * 2 ** Math.min(4, Math.max(0, attempt)))
}
