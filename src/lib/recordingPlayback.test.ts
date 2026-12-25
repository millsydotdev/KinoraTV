import { describe, expect, it } from 'vitest'
import type { Recording } from './native'
import { canProtectRecording, confirmedRecordingProtection, hasSavedRecordingMedia, isSavedPartial, recordingFeedbackKey, recordingOutcomeFeedback, recordingOwners } from './recordingPlayback'

const rec: Recording = {
  id: 'rec-exact', channelId: 'channel', channelName: 'Channel', channelLogo: null,
  programmeId: 'programme', title: 'Programme', description: null, startTime: 1000, endTime: 1100,
  durationSecs: 71, paddingStartMins: 0, paddingEndMins: 0, status: 'completed',
  errorMessage: null, filePath: '/fixture/playlist.m3u8', fileSizeBytes: 100, isProtected: false,
  seriesRuleId: null, createdAt: 900,
}

describe('shared recording receipt eligibility', () => {
  it('withholds playback, protection and terminal feedback for typed pending native finishes',()=>{
    const pending={...rec,finishPending:true}
    expect(hasSavedRecordingMedia(pending)).toBe(false)
    expect(canProtectRecording(pending)).toBe(false)
    expect(recordingOutcomeFeedback(pending)).toBeNull()
    expect(recordingFeedbackKey(pending)).toBe('finish-unconfirmed')
    expect(recordingOutcomeFeedback({...pending,finishPending:false})).toMatchObject({level:'success'})
  })
  it('requires measured integer saved duration, nonblank media path, and an eligible status', () => {
    expect(hasSavedRecordingMedia(rec)).toBe(true)
    for (const durationSecs of [0, -1, Infinity, Number.NaN, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(hasSavedRecordingMedia({ ...rec, durationSecs })).toBe(false)
    }
    for (const filePath of ['', '   ', null]) expect(hasSavedRecordingMedia({ ...rec, filePath })).toBe(false)
    for (const status of ['scheduled', 'cancelled'] as const) expect(hasSavedRecordingMedia({ ...rec, status })).toBe(false)
    expect(hasSavedRecordingMedia(undefined)).toBe(false)
    expect(hasSavedRecordingMedia({ ...rec, partialReason: 'interrupted' })).toBe(false)
    const typedFailed: Recording = { ...rec, scheduledCapture: true, status: 'failed', partialReason: null }
    expect(hasSavedRecordingMedia(typedFailed)).toBe(false)
    expect(hasSavedRecordingMedia({ ...typedFailed, partialReason: 'source_ended_early', fileSizeBytes: 0 })).toBe(false)
    expect(hasSavedRecordingMedia({ ...typedFailed, partialReason: 'source_ended_early' })).toBe(true)
    expect(recordingOutcomeFeedback({ ...typedFailed, partialReason: 'source_ended_early' })).toMatchObject({ body: 'The source ended before the scheduled programme ended.' })
  })

  it('recognizes exact unique ownership only', () => {
    const sibling = { ...rec, id: 'sibling' }
    expect(recordingOwners([rec, sibling]).get('rec-exact')).toBe(rec)
    expect(recordingOwners([rec, { ...rec }]).get('rec-exact')).toBeNull()
    expect(recordingOwners([sibling]).get('rec-exact')).toBeUndefined()
    expect(recordingOwners([{ ...rec, id: ' rec-exact' }]).size).toBe(0)
  })

  it('requires matching acknowledged and current protection owner/value, including failed readback', () => {
    const before: Recording = { ...rec, status: 'failed', scheduledCapture: true, partialReason: 'source_ended_early' }
    const protectedRow = { ...before, isProtected: true }
    expect(confirmedRecordingProtection(before, protectedRow, [protectedRow], true)).toBe(protectedRow)
    expect(confirmedRecordingProtection(before, protectedRow, undefined, true)).toBeNull()
    expect(confirmedRecordingProtection(before, protectedRow, [before], true)).toBeNull()
    expect(confirmedRecordingProtection(before, protectedRow, [protectedRow, { ...protectedRow }], true)).toBeNull()
    expect(confirmedRecordingProtection(before, { ...protectedRow, id: 'other' }, [protectedRow], true)).toBeNull()
    expect(confirmedRecordingProtection(before, protectedRow, [{ ...protectedRow, createdAt: 901 }], true)).toBeNull()
    expect(confirmedRecordingProtection(before, protectedRow, [{ ...protectedRow, fileSizeBytes: 0 }], true)).toBeNull()
    expect(confirmedRecordingProtection(protectedRow, before, [before], false)).toBe(before)
  })

  it('distinguishes partial and unavailable results from completed capture and from pending refusal', () => {
    const incomplete: Recording = { ...rec, status: 'failed', partialReason: 'source_ended_early', errorMessage: 'Source ended early.' }
    const pending: Recording = { ...incomplete, durationSecs: 0, partialReason: null, errorMessage: 'Finalization could not be saved.' }
    expect(isSavedPartial(incomplete)).toBe(true)
    expect(isSavedPartial(pending)).toBe(false)
    expect(recordingFeedbackKey(incomplete)).not.toBe(recordingFeedbackKey(pending))
    expect(recordingOutcomeFeedback(incomplete)).toEqual({
      title: 'Recording incomplete: Programme', body: 'Source ended early.', level: 'warning', actionLabel: 'View saved portion', href: '/recordings?diagnostic=rec-exact',
    })
    expect(recordingOutcomeFeedback(pending)).toMatchObject({ level: 'error', title: 'Recording failed: Programme' })
    expect(recordingOutcomeFeedback({ ...rec, durationSecs: 0 })).toMatchObject({ level: 'warning', title: 'Recording unavailable: Programme' })
    expect(recordingOutcomeFeedback(rec)).toMatchObject({ level: 'success', title: 'Recording completed: Programme', href: '/watch/recording%3Arec-exact' })
    expect(isSavedPartial({ ...incomplete, partialReason: null, errorMessage: 'Recording was interrupted. Only the saved portion is available.' })).toBe(true)
  })
})
