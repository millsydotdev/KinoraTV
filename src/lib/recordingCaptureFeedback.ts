import type { Recording } from './native'
import { hasSavedRecordingMedia, isSavedPartial, recordingFinishPending, recordingOwners } from './recordingPlayback'

export type RecordingCaptureAction = 'stop' | 'cancel'

function sameRecordingStableId(a: Recording, b: Recording): boolean {
  return a.id === b.id && a.createdAt === b.createdAt && a.channelId === b.channelId
    && a.programmeId === b.programmeId && a.startTime === b.startTime && a.seriesRuleId === b.seriesRuleId
}

/** The original logical row may acquire its first capture start or owned path.
 * Once observed, a different non-null capture start/path is not the original. */
export function sameRecordingLogicalOwner(a: Recording, b: Recording): boolean {
  return sameRecordingStableId(a, b)
    && ((a.scheduledCapture ?? null) === (b.scheduledCapture ?? null)
      || (a.status === 'scheduled' && a.scheduledCapture == null && b.scheduledCapture === true && b.status !== 'scheduled'))
    && (a.captureStartedAt == null || a.captureStartedAt === b.captureStartedAt)
    && (a.filePath == null || a.filePath === b.filePath)
}

/** Exact dispatch/acknowledgement identity deliberately does not infer a
 * newly observed capture-start timestamp from the earlier user selection. */
export function sameRecordingCaptureOwner(a: Recording, b: Recording): boolean {
  return sameRecordingStableId(a, b)
    && (a.scheduledCapture ?? null) === (b.scheduledCapture ?? null)
    && (a.captureStartedAt ?? null) === (b.captureStartedAt ?? null)
}

export function captureActionEligible(expected: Recording, current: Recording | null | undefined, action: RecordingCaptureAction): boolean {
  return Boolean(current && !recordingFinishPending(expected) && !recordingFinishPending(current) && sameRecordingCaptureOwner(expected, current)
    && current.status === (action === 'stop' ? 'recording' : 'scheduled')
    && expected.endTime === current.endTime
    && expected.paddingStartMins === current.paddingStartMins && expected.paddingEndMins === current.paddingEndMins)
}

export type RecordingCaptureReceipt = { acknowledged: Recording; readback: readonly Recording[] | undefined }
type Feedback = { status: 'completed' | 'warning' | 'failed' | 'unconfirmed'; message: string }

function currentOwner(expected: Recording, rows: readonly Recording[] | undefined): Recording | null {
  const current = rows && recordingOwners(rows).get(expected.id)
  return current && sameRecordingCaptureOwner(expected, current) ? current : null
}

/** A successful transport write is not a confirmed recorder outcome without an exact independent readback. */
export function recordingCaptureFeedback(expected: Recording, action: RecordingCaptureAction, receipt: RecordingCaptureReceipt): Feedback {
  const current = currentOwner(expected, receipt.readback)
  const ack = receipt.acknowledged
  if (!current || !ack || recordingFinishPending(expected) || recordingFinishPending(ack) || recordingFinishPending(current) || !sameRecordingCaptureOwner(expected, ack) || current.status !== ack.status) {
    return { status: 'unconfirmed', message: 'The recorder did not confirm this request. Check the current recording state before retrying.' }
  }
  if (action === 'cancel' && current.status === 'cancelled') {
    if (![ack, current].every(row => captureActionEligible(expected, { ...row, status: 'scheduled' }, 'cancel'))) {
      return { status: 'unconfirmed', message: 'The recording schedule changed. Check the current recording state.' }
    }
    return { status: 'completed', message: 'Scheduled recording cancelled.' }
  }
  if (action === 'stop') {
    if (current.status === 'completed') {
      if (!hasSavedRecordingMedia(current) || !hasSavedRecordingMedia(ack)) {
        return { status: 'warning', message: 'Capture stopped, but no saved media was confirmed.' }
      }
      return { status: 'completed', message: 'Capture stopped.' }
    }
    if (current.status === 'failed') {
      if (current.partialReason === 'stopped_early' && ack.partialReason === 'stopped_early'
        && isSavedPartial(current) && isSavedPartial(ack)) {
        return { status: 'warning', message: 'Capture stopped early. Only the saved portion is available.' }
      }
      return { status: 'failed', message: isSavedPartial(current) && isSavedPartial(ack) && current.partialReason === ack.partialReason
        ? 'The recorder reported a capture failure. Only the saved portion is available. Check Recording diagnostics.'
        : 'The recorder reported a capture failure. Check Recording diagnostics.' }
    }
  }
  return { status: 'unconfirmed', message: 'The recorder did not confirm this request. Check the current recording state before retrying.' }
}

export function recheckRecordingCapture(expected: Recording, action: RecordingCaptureAction, rows: readonly Recording[] | undefined) {
  const row = rows && recordingOwners(rows).get(expected.id)
  const current = row && sameRecordingLogicalOwner(expected, row) ? row : null
  if (!current) {
    if (rows !== undefined && !rows.some(row => row.id === expected.id)) return {
      retry: false, resolved: true, message: 'The original recording is no longer present. The earlier request remains unconfirmed.',
    }
    return { retry: false, resolved: false, message: 'The original recording could not be confirmed. Refresh and check Recordings before making another request.' }
  }
  if (recordingFinishPending(current)) return { retry: false, resolved: false, message: 'Recording finish is not yet saved. Check storage and check recording state again before a new request.' }
  if (captureActionEligible(expected, current, action)) {
    return { retry: true, resolved: true, message: 'The recorder still reports the original recording. You can retry the request.' }
  }
  if (current.status === 'recording' || current.status === 'scheduled') {
    // The original acquired new capture details or the chosen schedule is no
    // longer actionable. Clear only the replay fence after this explicit read;
    // a new click still requires its own fresh exact selected generation.
    return { retry: false, resolved: true, message: 'The original recording progressed or its schedule changed. The earlier request remains unconfirmed. Review the current recording and choose a fresh action.' }
  }
  return { retry: false, resolved: true, message: 'The recorder now reports this recording as ' + current.status + '. The earlier request remains unconfirmed.' }
}
