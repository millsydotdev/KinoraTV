import type { Recording } from './native'

const SAVED_STATUSES = new Set(['completed', 'recording', 'failed'])
const PARTIAL_REASONS = new Set(['source_ended_early', 'stopped_early', 'started_late', 'capture_limit', 'interrupted', 'insufficient_media'])
const RECOVERED_PARTIAL = 'Recording was interrupted. Only the saved portion is available.'

export function recordingPartialReasonLabel(rec: Recording): string | null {
  switch (rec.partialReason) {
    case 'source_ended_early': return 'The source ended before the scheduled programme ended.'
    case 'stopped_early': return 'Stopped before the scheduled programme ended.'
    case 'started_late': return 'Capture started after the scheduled programme began.'
    case 'capture_limit': return 'The recording reached its capture limit.'
    case 'interrupted': return 'The capture was interrupted.'
    case 'insufficient_media': return 'Insufficient saved media for the scheduled programme.'
    default: return null
  }
}

/** Omitted/null is the legacy verified shape. Invalid non-boolean values fail closed. */
export function recordingFinishPending(rec: Recording | undefined): boolean {
  return Boolean(rec && rec.finishPending != null && rec.finishPending !== false)
}

/** A renderer eligibility check on a native recording row, not proof that its storage is readable. */
export function hasSavedRecordingMedia(rec: Recording | undefined): boolean {
  return Boolean(rec && !recordingFinishPending(rec) && typeof rec.id === 'string' && rec.id.trim() && rec.id === rec.id.trim() && SAVED_STATUSES.has(rec.status)
    && !(rec.status === 'completed' && rec.partialReason != null)
    // The new timed native contract certifies retained failed footage only
    // with a typed partial reason and measured saved bytes. Do not infer a
    // typed partial from stale/unconfirmed duration metadata. Legacy rows
    // retain their established playback compatibility.
    && (rec.scheduledCapture !== true ||
      (Number.isSafeInteger(rec.fileSizeBytes) && rec.fileSizeBytes > 0 &&
        (rec.status !== 'failed' || PARTIAL_REASONS.has(rec.partialReason ?? '') || rec.errorMessage === RECOVERED_PARTIAL)))
    && typeof rec.filePath === 'string' && rec.filePath.trim() && Number.isSafeInteger(rec.durationSecs) && rec.durationSecs > 0)
}

export function isSavedPartial(rec: Recording): boolean {
  return hasSavedRecordingMedia(rec) && rec.status === 'failed'
    && (rec.errorMessage === RECOVERED_PARTIAL || PARTIAL_REASONS.has(rec.partialReason ?? ''))
}

/** Legacy completed rows retain their existing protection eligibility. Timed rows
 * need a positively measured saved portion, as does a failed partial. */
export function canProtectRecording(rec: Recording): boolean {
  return !recordingFinishPending(rec) && ((rec.status === 'completed' && (rec.scheduledCapture !== true || hasSavedRecordingMedia(rec))) || isSavedPartial(rec))
}

/** Protect acknowledgment and readback must refer to the same retained owner,
 * not a replacement recording that happens to reuse the ID. */
export function sameRecordingProtectionOwner(a: Recording, b: Recording): boolean {
  return a.id === b.id && a.createdAt === b.createdAt && a.channelId === b.channelId
    && a.programmeId === b.programmeId && a.startTime === b.startTime
    && a.filePath === b.filePath && a.status === b.status
}

/** Resolve a unique exact owner; never choose by title/channel or guess between conflicting rows. */
export function recordingOwners(rows: readonly Recording[]): Map<string, Recording | null> {
  const owners = new Map<string, Recording | null>()
  for (const row of rows) {
    if (typeof row.id !== 'string' || !row.id.trim() || row.id !== row.id.trim()) continue
    owners.set(row.id, owners.has(row.id) ? null : row)
  }
  return owners
}

/** No inferred success from a transport acknowledgment or stale UI snapshot. */
export function confirmedRecordingProtection(
  before: Recording, acknowledged: Recording | null | undefined,
  readback: readonly Recording[] | undefined, requested: boolean,
): Recording | null {
  const current = readback && recordingOwners(readback).get(before.id)
  if (!acknowledged || !current || !sameRecordingProtectionOwner(before, acknowledged)
    || !sameRecordingProtectionOwner(before, current) || !canProtectRecording(current)
    || acknowledged.isProtected !== requested || current.isProtected !== requested) return null
  return current
}

export function recordingOutcomeFeedback(rec: Recording): {
  title: string; body: string; level: 'success' | 'warning' | 'error'; actionLabel: string; href: string
} | null {
  if (recordingFinishPending(rec)) return null
  if (rec.status === 'completed') {
    return hasSavedRecordingMedia(rec)
      ? { title: `Recording completed: ${rec.title}`, body: rec.channelName, level: 'success', actionLabel: 'Watch Now', href: `/watch/${encodeURIComponent(`recording:${rec.id}`)}` }
      : { title: `Recording unavailable: ${rec.title}`, body: 'No saved recording media is available.', level: 'warning', actionLabel: 'View Recordings', href: '/recordings' }
  }
  if (rec.status !== 'failed') return null
  if (isSavedPartial(rec)) {
    return {
      title: `Recording incomplete: ${rec.title}`,
      body: rec.errorMessage || recordingPartialReasonLabel(rec) || 'Only the saved portion is available.',
      level: 'warning', actionLabel: 'View saved portion', href: `/recordings?diagnostic=${encodeURIComponent(rec.id)}`,
    }
  }
  return {
    title: `Recording failed: ${rec.title}`, body: rec.errorMessage || rec.channelName,
    level: 'error', actionLabel: 'View Recordings', href: '/recordings',
  }
}

/** A failed unavailable projection and the later verified failed saved portion are distinct outcomes. */
export function recordingFeedbackKey(rec: Recording): string {
  if (recordingFinishPending(rec)) return 'finish-unconfirmed'
  if (rec.status === 'failed') return isSavedPartial(rec) ? 'failed:saved-partial' : 'failed'
  if (rec.status === 'completed') return hasSavedRecordingMedia(rec) ? 'completed:saved' : 'completed:unavailable'
  return rec.status
}
