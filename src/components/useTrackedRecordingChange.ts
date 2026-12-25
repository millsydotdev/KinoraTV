import { useCallback, useLayoutEffect, useRef } from 'react'
import type { Recording } from '../lib/native'
import type { TaskReceiptKind } from '../lib/taskReceipts'
import { useBackgroundTasks } from './BackgroundTaskCenter'

type RecordingExpectation = {
  action: 'start' | 'schedule' | 'stop' | 'cancel'
  channelId: string
  recordingId?: string
  programmeId?: string
  startTime?: number
}
const statuses = { start: 'recording', schedule: 'scheduled', stop: 'completed', cancel: 'cancelled' } as const
const names = { start: 'Start recording', schedule: 'Schedule recording', stop: 'Stop recording', cancel: 'Cancel scheduled recording' } as const
const receiptKinds = { start: 'recording-start', schedule: 'recording-schedule', stop: 'recording-stop', cancel: 'recording-cancel' } as const satisfies Record<RecordingExpectation['action'], TaskReceiptKind>
const results = { start: 'Recorder reports capture in progress.', schedule: 'Recording scheduled.', stop: 'Capture stopped.', cancel: 'Scheduled recording cancelled.' } as const

/** Connect one user action to one authoritative DVR response, never to another programme or profile. */
export function useTrackedRecordingChange(profileId: string) {
  const { startTask, completeTask, failTask, unconfirmTask } = useBackgroundTasks()
  const lifetime = useRef(0)
  useLayoutEffect(() => () => { lifetime.current++ }, [profileId])

  return useCallback(async (target: RecordingExpectation, action: () => Promise<Recording | void>) => {
    const view = lifetime.current
    const isCurrent = () => lifetime.current === view
    const task = startTask(names[target.action], 'Waiting for the recorder…', undefined, 'profile', receiptKinds[target.action])
    let report: Recording | void
    try {
      report = await action()
    } catch (error) {
      const message = 'The recorder could not complete this request.'
      failTask(task, message)
      return { ok: false as const, message, error, isCurrent }
    }
    const sameTarget = report && typeof report.id === 'string' && report.id.length > 0
      && report.channelId === target.channelId
      && (target.recordingId === undefined || report.id === target.recordingId)
      && (target.programmeId === undefined || report.programmeId === target.programmeId)
      && (target.startTime === undefined || report.startTime === target.startTime)
    if (report && sameTarget && report.status === statuses[target.action]) {
      completeTask(task, results[target.action])
      return { ok: true as const, isCurrent }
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
