import { useCallback, useLayoutEffect, useRef } from 'react'
import type { Recording, SeriesRule } from '../lib/native'
import { TASK_RECEIPT_LABELS, type TaskReceiptKind } from '../lib/taskReceipts'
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
type RuleExpectation = { action: 'save-rule' | 'delete-rule'; rule: SeriesRule }
const receiptKinds = {
  start: 'recording-start', schedule: 'recording-schedule', stop: 'recording-stop', cancel: 'recording-cancel',
  'save-rule': 'recording-rule-save', 'delete-rule': 'recording-rule-delete',
} as const satisfies Record<RecordingExpectation['action'] | RuleExpectation['action'], TaskReceiptKind>
const ruleFields = ['id', 'createdAt', 'title', 'channelId', 'isActive', 'recordType',
  'paddingStartMins', 'paddingEndMins', 'retentionDays', 'keepMaxEpisodes'] as const satisfies readonly (keyof SeriesRule)[]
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

  return useCallback(async (target: RecordingExpectation | RuleExpectation, action: () => Promise<Recording | RecordingCaptureReceipt | SeriesRule | void>) => {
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
    const kind = receiptKinds[target.action]
    const task = startTask(TASK_RECEIPT_LABELS[kind], 'Waiting for the recorder…', undefined, 'profile', kind)
    const ruleUnconfirmed = 'Could not confirm the series rule change. Check the current rule before trying again.'
    let report: Recording | RecordingCaptureReceipt | SeriesRule | void
    try {
      report = await action()
    } catch (error) {
      if ('rule' in target) {
        unconfirmTask(task, ruleUnconfirmed)
        return { ok: false as const, message: ruleUnconfirmed, error, isCurrent }
      }
      const isCaptureChange = target.action === 'stop' || target.action === 'cancel'
      const message = isCaptureChange
        ? 'The recorder could not confirm this request. Check the current recording state before retrying.'
        : 'The recorder could not complete this request.'
      if (isCaptureChange) unconfirmTask(task, message)
      else failTask(task, message)
      return { ok: false as const, message, error, isCurrent }
    }
    if ('rule' in target) {
      // Removal acknowledges by resolving void. Saving returns the exact persisted rule.
      const saved = report
      const confirmed = target.action === 'delete-rule'
        ? saved === undefined
        : saved && typeof saved === 'object' && 'recordType' in saved
          && ruleFields.every(field => saved[field] === target.rule[field])
      if (!confirmed) {
        unconfirmTask(task, ruleUnconfirmed)
        return { ok: false as const, message: ruleUnconfirmed, error: null, isCurrent }
      }
      completeTask(task, target.action === 'delete-rule' ? 'Series rule removed.' : 'Series rule saved.')
      return { ok: true as const, warning: false as const, isCurrent }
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
    if (report && ('acknowledged' in report || 'recordType' in report)) report = undefined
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
