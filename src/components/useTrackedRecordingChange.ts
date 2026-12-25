import { useCallback, useLayoutEffect, useRef } from 'react'
import type { Recording } from '../lib/native'
import type { TaskReceiptKind } from '../lib/taskReceipts'
import { useProfiles } from '../state/profiles'
import { recordingCaptureFeedback, type RecordingCaptureReceipt } from '../lib/recordingCaptureFeedback'
import { useBackgroundTasks } from './BackgroundTaskCenter'

type RecordingExpectation = {
  action: 'start' | 'schedule' | 'stop' | 'cancel'
  channelId: string
  recordingId?: string
  programmeId?: string
  startTime?: number
  captureExpected?: Recording
}
const statuses = { start: 'recording', schedule: 'scheduled', stop: 'completed', cancel: 'cancelled' } as const
const names = { start: 'Start recording', schedule: 'Schedule recording', stop: 'Stop recording', cancel: 'Cancel scheduled recording' } as const
const receiptKinds = { start: 'recording-start', schedule: 'recording-schedule', stop: 'recording-stop', cancel: 'recording-cancel' } as const satisfies Record<RecordingExpectation['action'], TaskReceiptKind>
const results = { start: 'Recorder reports capture in progress.', schedule: 'Recording scheduled.', stop: 'Capture stopped.', cancel: 'Scheduled recording cancelled.' } as const

/** Connect one user action to one authoritative DVR response, never to another programme or profile. */
export function useTrackedRecordingChange(profileId: string) {
  const { startTask, completeTask, failTask, unconfirmTask } = useBackgroundTasks()
  const profiles = useProfiles()
  const latest = useRef(profiles)
  latest.current = profiles
  const lifetime = useRef(0)
  const epoch = profiles.getProfileOwnershipSnapshot()?.epoch
  useLayoutEffect(() => () => { lifetime.current++ }, [profileId, epoch, profiles.activeProfile.createdAt])

  return useCallback(async (target: RecordingExpectation, action: () => Promise<Recording | RecordingCaptureReceipt | void>) => {
    const view = lifetime.current
    const owner = latest.current
    const expected = owner.getProfileOwnershipSnapshot()
    const createdAt = owner.activeProfile.createdAt
    const isCurrent = () => {
      const current = latest.current
      const snapshot = current.getProfileOwnershipSnapshot()
      return lifetime.current === view && current.isProfileOwnershipCurrent()
        && current.activeProfile.id === owner.activeProfile.id && current.activeProfile.createdAt === createdAt
        && snapshot?.profileId === expected?.profileId && snapshot?.epoch === expected?.epoch
    }
    if (!isCurrent()) return { ok: false as const, message: 'Recording request ownership unavailable.', error: null, isCurrent }
    const task = startTask(names[target.action], 'Waiting for the recorder…', undefined, 'profile', receiptKinds[target.action])
    let report: Recording | RecordingCaptureReceipt | void
    try {
      report = await action()
    } catch (error) {
      const isCaptureChange = target.action === 'stop' || target.action === 'cancel'
      const message = isCaptureChange
        ? 'The recorder could not confirm this request. Check the current recording state before retrying.'
        : 'The recorder could not complete this request.'
      if (isCaptureChange) unconfirmTask(task, message)
      else failTask(task, message)
      return { ok: false as const, message, error, isCurrent }
    }
    if (target.action === 'stop' || target.action === 'cancel') {
      if (target.captureExpected && report && 'acknowledged' in report) {
        const result = recordingCaptureFeedback(target.captureExpected, target.action, report)
        if (result.status === 'completed') {
          completeTask(task, result.message)
          return { ok: true as const, warning: false as const, isCurrent }
        }
        if (result.status === 'warning') {
          completeTask(task, result.message, 1)
          return { ok: true as const, warning: true as const, message: result.message, isCurrent }
        }
        if (result.status === 'failed') failTask(task, result.message)
        else unconfirmTask(task, result.message)
        return { ok: false as const, message: result.message, error: null, isCurrent }
      }
      const message = 'The recorder did not confirm this request. Check the current recording state before retrying.'
      unconfirmTask(task, message)
      return { ok: false as const, message, error: null, isCurrent }
    }
    if (report && 'acknowledged' in report) report = undefined
    const sameTarget = report && typeof report.id === 'string' && report.id.length > 0
      && report.channelId === target.channelId
      && (target.recordingId === undefined || report.id === target.recordingId)
      && (target.programmeId === undefined || report.programmeId === target.programmeId)
      && (target.startTime === undefined || report.startTime === target.startTime)
    if (report && sameTarget && report.status === statuses[target.action]) {
      completeTask(task, results[target.action])
      return { ok: true as const, warning: false as const, isCurrent }
    }
    if (report && sameTarget && report.status === 'failed') {
      const message = 'The recorder reported a capture failure.'
      failTask(task, message)
      return { ok: false as const, message, error: null, isCurrent }
    }
    const message = 'The recorder did not confirm this request.'
    unconfirmTask(task, message)
    return { ok: false as const, message, error: null, isCurrent }
  }, [completeTask, failTask, startTask, unconfirmTask])
}
