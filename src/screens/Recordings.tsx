import { useBackdropDismiss } from '../lib/useBackdropDismiss'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Icon, type IconName } from '../components/Icon'
import { useBackgroundTasks } from '../components/BackgroundTaskCenter'
import { useTrackedRecordingChange } from '../components/useTrackedRecordingChange'
import { useProfiles } from '../state/profiles'
import { PageHeader } from '../components/PageHeader'
import { useToast } from '../components/Toast'
import { StateBlock } from '../components/ui'
import { recordingRef } from '../data/refs'
import { isTauri, type Recording, type SeriesRule } from '../lib/native'
import { guideDetailClock, useNow } from '../lib/time'
import { canProtectRecording, hasSavedRecordingMedia, isSavedPartial, recordingFinishPending, recordingOwners, recordingPartialReasonLabel, sameRecordingProtectionOwner } from '../lib/recordingPlayback'
import { TASK_RECEIPT_LABELS } from '../lib/taskReceipts'
import { recordingCaptureFeedback, sameRecordingLogicalOwner, type RecordingCaptureAction } from '../lib/recordingCaptureFeedback'
import { useFocusTrap } from '../lib/useFocusTrap'
import { useStore } from '../state/store'
import './Recordings.css'

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="chip" aria-pressed={active} onClick={onClick}>
      {children}
    </button>
  )
}

function EmptyState({ icon, title, body, action }: { icon: IconName; title: string; body: string; action?: ReactNode }) {
  return (
    <StateBlock icon={icon} title={title} action={action}>
      {body}
    </StateBlock>
  )
}

type TabKind = 'all' | 'recording' | 'scheduled' | 'completed' | 'failed' | 'rules'

function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const gb = bytes / (1024 * 1024 * 1024)
  if (gb >= 1) return `${gb.toFixed(1)} GB`
  const mb = bytes / (1024 * 1024)
  if (mb >= 1) return `${mb.toFixed(1)} MB`
  const kb = bytes / 1024
  if (kb >= 1) return `${kb.toFixed(1)} KB`
  return `${Math.round(bytes)} B`
}

function formatDuration(secs: number): string {
  // Native stores integral media seconds, independent of wall-clock span or programme length.
  const hours = Math.floor(secs / 3600)
  const mins = Math.floor((secs % 3600) / 60)
  const seconds = secs % 60
  return [hours && `${hours}h`, mins && `${mins}m`, seconds && `${seconds}s`].filter(Boolean).join(' ')
}

function captureStart(rec: Recording): number {
  const start = rec.startTime - Math.max(0, rec.paddingStartMins) * 60
  return Number.isFinite(start) && start > 0 ? start : Number.POSITIVE_INFINITY
}

function scheduledOrder(nowSecs: number) {
  return (a: Recording, b: Recording) => {
    const aStart = captureStart(a)
    const bStart = captureStart(b)
    const band = (time: number) => !Number.isFinite(time) ? 2 : time >= nowSecs ? 0 : 1
    const byBand = band(aStart) - band(bStart)
    if (byBand) return byBand
    if (aStart !== bStart) return aStart < bStart ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  }
}

function RecordingStart({ unixSecs, format, unavailable = 'Start time unavailable', testId }: {
  unixSecs?: number | null; format: '24h' | '12h'; unavailable?: string; testId?: string
}) {
  const instant = new Date((unixSecs ?? Number.NaN) * 1000)
  if (unixSecs == null || !Number.isFinite(unixSecs) || unixSecs <= 0 || !Number.isFinite(instant.getTime())) {
    return <span data-testid={testId}>{unavailable}</span>
  }
  const displayDate = instant.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return <time data-testid={testId} dateTime={instant.toISOString()}>{displayDate}, {guideDetailClock(instant.getTime(), format)}</time>
}

function RecordingTiming({ rec, format, diagnostics = false }: { rec: Recording; format: '24h' | '12h'; diagnostics?: boolean }) {
  // Old rows cannot safely establish whether their endTime was the programme or actual stop.
  if (rec.scheduledCapture !== true && rec.captureStartedAt == null && rec.captureEndedAt == null) {
    return <span>{diagnostics && <strong>Requested start: </strong>}<RecordingStart unixSecs={rec.startTime} format={format} /></span>
  }
  return <div className="recording-timing">
    {rec.scheduledCapture === true && <>
      <span>Programme start: <RecordingStart testId="recording-planned-start" unixSecs={rec.startTime} format={format} /></span>
      <span>Programme end: <RecordingStart testId="recording-planned-end" unixSecs={rec.endTime} format={format} unavailable="End time unavailable" /></span>
    </>}
    {rec.status !== 'scheduled' && rec.status !== 'cancelled' && <>
      <span>Capture started: <RecordingStart testId="recording-capture-start" unixSecs={rec.captureStartedAt} format={format} unavailable="Unknown" /></span>
      <span>Capture ended: <RecordingStart testId="recording-capture-end" unixSecs={rec.captureEndedAt} format={format} unavailable={rec.status === 'recording' ? 'In progress' : 'Unknown'} /></span>
    </>}
  </div>
}

type DeleteOutcome = 'checking' | 'still-present' | 'removed' | 'changed' | 'unknown'
type DeleteFeedback = {
  expected: Recording
  outcome: DeleteOutcome
  rejected: boolean
  awaitingAvailabilityChange: boolean
}

function classifyDeleteReadback(expected: Recording, rows: readonly Recording[] | undefined): Exclude<DeleteOutcome, 'checking'> {
  if (rows === undefined) return 'unknown'
  if (rows.every((entry) => Boolean(entry.id) && entry.id !== expected.id)) return 'removed'
  const current = recordingOwners(rows).get(expected.id)
  if (!current) return 'unknown'
  if (!sameRecordingLogicalOwner(expected, current) || expected.title !== current.title) return 'changed'
  return 'still-present'
}

export function Recordings() {
  const profiles = useProfiles()
  const { id, createdAt } = profiles.activeProfile
  const epoch = profiles.getProfileOwnershipSnapshot()?.epoch ?? 'preview'
  return <RecordingsView key={`${id}:${createdAt}:${epoch}`} />
}

function RecordingsView() {
  const store = useStore()
  const toast = useToast()
  const { startTask, updateTask, completeTask, failTask, unconfirmTask } = useBackgroundTasks()
  const profiles = useProfiles()
  const runRecording = useTrackedRecordingChange(profiles.activeProfile.id)
  const latestProfiles = useRef(profiles)
  latestProfiles.current = profiles
  const ownerAtMount = useRef({ id: profiles.activeProfile.id, createdAt: profiles.activeProfile.createdAt,
    epoch: profiles.getProfileOwnershipSnapshot()?.epoch ?? null })
  const visibleView = useRef(true)
  const currentView = () => {
    const latest = latestProfiles.current, expected = ownerAtMount.current
    const now = latest.getProfileOwnershipSnapshot()
    return visibleView.current && latest.isProfileOwnershipCurrent()
      && latest.activeProfile.id === expected.id && latest.activeProfile.createdAt === expected.createdAt
      && (now?.epoch ?? null) === expected.epoch
  }
  useLayoutEffect(() => {
    visibleView.current = true
    return () => { visibleView.current = false }
  }, [])
  const navigate = useNavigate()
  const nowSecs = Math.floor(useNow() / 1000)

  const [tab, setTab] = useState<TabKind>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const clearSearch = () => {
    setSearchQuery('')
    searchRef.current?.focus({ preventScroll: true })
  }
  const [ruleModalOpen, setRuleModalOpen] = useState(false)
  const ruleDialogRef = useRef<HTMLDivElement>(null)
  const [editingRule, setEditingRule] = useState<SeriesRule | null>(null)
  const [ruleSubmitting, setRuleSubmitting] = useState(false)
  const ruleSubmitLock = useRef(false)
  const [ruleSaveError, setRuleSaveError] = useState<string | null>(null)
  const ruleLocks = useRef(new Map<string, string>())
  const [pendingRules, setPendingRules] = useState(new Map<string, string>())
  const ruleFormTitle = editingRule ? 'Edit Series Recording Rule' : 'New Series Recording Rule'
  const [deleteTarget, setDeleteTarget] = useState<Recording | null>(null)
  const deleteDialogRef = useRef<HTMLDivElement>(null)
  const [manualDiagnosticId, setManualDiagnosticId] = useState<string | null>(null)
  const [routeParams, setRouteParams] = useSearchParams()
  const linkedDiagnosticId = routeParams.get('diagnostic')
  const diagnosticId = linkedDiagnosticId ?? manualDiagnosticId
  const diagnosticsDialogRef = useRef<HTMLDivElement>(null)
  const visibleDialog = diagnosticId !== null ? 'diagnostics' : deleteTarget ? 'delete' : ruleModalOpen ? 'rule' : null
  useFocusTrap(diagnosticsDialogRef, visibleDialog === 'diagnostics')
  useFocusTrap(deleteDialogRef, visibleDialog === 'delete')
  useFocusTrap(ruleDialogRef, visibleDialog === 'rule')
  const dismissDiagnostics = useCallback(() => {
    setManualDiagnosticId(null)
    if (linkedDiagnosticId !== null) {
      const next = new URLSearchParams(routeParams)
      next.delete('diagnostic')
      setRouteParams(next, { replace: true })
      requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }))
    }
  }, [linkedDiagnosticId, routeParams, setRouteParams])
  const [deletingRecordingId, setDeletingRecordingId] = useState<string | null>(null)
  const deleteLock = useRef(false)
  const deleteCheckSeq = useRef(0)
  const [deleteFeedback, setDeleteFeedback] = useState<DeleteFeedback | null>(null)
  const dismissDelete = () => {
    if (!deleteLock.current) setDeleteTarget(null)
  }
  type CaptureNotice = { expected: Recording; action: RecordingCaptureAction; message: string; reviewRequired: boolean; checkPending?: boolean }
  const captureLocks = useRef(new Set<string>())
  const [capturePending, setCapturePending] = useState<ReadonlySet<string>>(new Set())
  const [captureNotices, setCaptureNotices] = useState<Record<string, CaptureNotice>>({})

  // Shared create/edit form state
  const [ruleTitle, setRuleTitle] = useState('')
  const [ruleChannelId, setRuleChannelId] = useState<string>('all')
  const [ruleRecordType, setRuleRecordType] = useState<'all_episodes' | 'new_only'>('all_episodes')
  const [rulePadStart, setRulePadStart] = useState(store.dvrConfig?.defaultPaddingStartMins ?? 2)
  const [rulePadEnd, setRulePadEnd] = useState(store.dvrConfig?.defaultPaddingEndMins ?? 5)
  const [ruleRetention, setRuleRetention] = useState(store.dvrConfig?.retentionDays ?? 30)
  const [ruleKeepMax, setRuleKeepMax] = useState<number>(0)
  const [ruleChannelSearch, setRuleChannelSearch] = useState('')

  const recordings = store.recordings
  const owners = useMemo(() => recordingOwners(recordings), [recordings])
  const rules = store.seriesRules
  const nativeDvr = isTauri()
  const isCheckingDvr = nativeDvr && store.dvrAvailability === 'checking'
  const cannotReadDvr = nativeDvr && store.dvrAvailability === 'unavailable'
  const hasExactOwner = (rec: Recording) => owners.get(rec.id) === rec
  const canOpenRecording = (rec: Recording) => hasExactOwner(rec)
    && !isCheckingDvr && !cannotReadDvr && hasSavedRecordingMedia(rec)
  const scheduleChangePending = (id: string) => store.recordingScheduleChangeIds.has(id)
  const latestDeleteTarget = deleteTarget ? owners.get(deleteTarget.id) ?? undefined : undefined
  const deleteConsentChanged = Boolean(deleteTarget && (!latestDeleteTarget
    || latestDeleteTarget.status !== deleteTarget.status
    || latestDeleteTarget.createdAt !== deleteTarget.createdAt
    || latestDeleteTarget.channelId !== deleteTarget.channelId
    || latestDeleteTarget.programmeId !== deleteTarget.programmeId
    || latestDeleteTarget.startTime !== deleteTarget.startTime
    || latestDeleteTarget.filePath !== deleteTarget.filePath))
  const pendingDeleteTargetChange = deleteTarget ? scheduleChangePending(deleteTarget.id) : false
  const linkedAuthority = linkedDiagnosticId === null || (nativeDvr && store.dvrAvailability === 'available')
  const diagnosticRecording = diagnosticId !== null && linkedAuthority ? owners.get(diagnosticId) ?? undefined : undefined
  const diagnosticTarget = diagnosticRecording?.status === 'failed' ? diagnosticRecording : undefined
  const unknownDeleteStatus = deleteFeedback && (deleteFeedback.outcome === 'checking' || deleteFeedback.outcome === 'unknown')
    ? deleteFeedback.expected.id
    : null
  const pendingDvrUpdates = recordings.some((rec) => rec.status === 'scheduled' || rec.status === 'recording')
  const refreshInFlight = useRef(false)
  const reconcileDeleteReadback = useCallback((readback: Recording[] | undefined) => {
    if (!currentView() || readback === undefined) return
    setDeleteFeedback((previous) => {
      if (!previous || (previous.outcome !== 'unknown' && previous.outcome !== 'checking' && previous.outcome !== 'still-present')) {
        return previous
      }
      const nextOutcome = classifyDeleteReadback(previous.expected, readback)
      if (previous.outcome === 'still-present' && nextOutcome === 'still-present') return previous
      if (nextOutcome === 'unknown') return previous
      return { ...previous, outcome: nextOutcome, awaitingAvailabilityChange: false }
    })
  }, [])
  const refreshDvr = useCallback(async () => {
    if (!nativeDvr || refreshInFlight.current) return
    refreshInFlight.current = true
    try {
      const readback = await store.refreshDvrState()
      reconcileDeleteReadback(readback)
    } finally {
      refreshInFlight.current = false
    }
  }, [nativeDvr, store.refreshDvrState, reconcileDeleteReadback])
  const recheckDelete = useCallback(async () => {
    if (refreshInFlight.current || !deleteFeedback || deleteFeedback.outcome !== 'unknown') return
    const seq = ++deleteCheckSeq.current
    const expected = deleteFeedback.expected
    const wasRejected = deleteFeedback.rejected
    refreshInFlight.current = true
    setDeleteFeedback({ expected, outcome: 'checking', rejected: wasRejected, awaitingAvailabilityChange: false })
    try {
      const readback = await store.refreshDvrState()
      if (!currentView() || seq !== deleteCheckSeq.current) return
      const nextOutcome = classifyDeleteReadback(expected, readback)
      setDeleteFeedback({
        expected,
        outcome: nextOutcome,
        rejected: wasRejected,
        awaitingAvailabilityChange: nextOutcome === 'unknown' ? store.dvrAvailability !== 'available' : false,
      })
    } catch {
      if (!currentView() || seq !== deleteCheckSeq.current) return
      setDeleteFeedback({
        expected,
        outcome: 'unknown',
        rejected: wasRejected,
        awaitingAvailabilityChange: store.dvrAvailability !== 'available',
      })
    } finally {
      refreshInFlight.current = false
    }
  }, [deleteFeedback, store.refreshDvrState, store.dvrAvailability])

  useEffect(() => {
    if (!deleteFeedback) return
    if (deleteFeedback.outcome === 'unknown' && !deleteFeedback.awaitingAvailabilityChange && (isCheckingDvr || cannotReadDvr)) {
      setDeleteFeedback((previous) => previous && previous.outcome === 'unknown'
        ? { ...previous, awaitingAvailabilityChange: true }
        : previous)
      return
    }
    if (deleteFeedback.outcome === 'unknown' && deleteFeedback.awaitingAvailabilityChange && !isCheckingDvr && !cannotReadDvr) {
      const nextOutcome = classifyDeleteReadback(deleteFeedback.expected, recordings)
      setDeleteFeedback((previous) => previous && previous.outcome === 'unknown'
        ? { ...previous, outcome: nextOutcome, awaitingAvailabilityChange: false }
        : previous)
    }
  }, [deleteFeedback, isCheckingDvr, cannotReadDvr, recordings])

  useEffect(() => {
    if (!nativeDvr) return
    const refreshVisible = () => {
      if (!document.hidden) void refreshDvr()
    }
    document.addEventListener('visibilitychange', refreshVisible)
    const refreshInterval = pendingDvrUpdates && !cannotReadDvr ? window.setInterval(refreshVisible, 15000) : undefined
    return () => {
      document.removeEventListener('visibilitychange', refreshVisible)
      if (refreshInterval !== undefined) window.clearInterval(refreshInterval)
    }
  }, [nativeDvr, pendingDvrUpdates, cannotReadDvr, refreshDvr])

  useEffect(() => {
    if (!ruleModalOpen && !deleteTarget && diagnosticId === null) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      if (diagnosticId !== null) dismissDiagnostics()
      else if (deleteTarget) {
        if (!deleteLock.current) setDeleteTarget(null)
      }
      else if (ruleModalOpen && !ruleSubmitLock.current) setRuleModalOpen(false)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [ruleModalOpen, deleteTarget, diagnosticId, dismissDiagnostics])

  const settleRejectedDeleteReadback = (
    task: string,
    rec: Recording,
    outcome: Exclude<DeleteOutcome, 'checking'>,
    seq: number,
  ) => {
    if (!currentView() || seq !== deleteCheckSeq.current) {
      unconfirmTask(task, 'The originating view or profile changed before this deletion could be confirmed.')
      return
    }
    if (outcome === 'still-present') {
      failTask(task, 'Could not delete the recording.')
      setDeleteFeedback({ expected: rec, outcome: 'still-present', rejected: true, awaitingAvailabilityChange: false })
      toast(`Could not delete "${rec.title}"`)
      return
    }
    if (outcome === 'removed') {
      unconfirmTask(task, 'The recording is no longer present, though the delete request did not confirm cleanly.')
      setDeleteFeedback({ expected: rec, outcome: 'removed', rejected: true, awaitingAvailabilityChange: false })
      toast(`"${rec.title}" is no longer in Recordings.`)
      return
    }
    if (outcome === 'changed') {
      unconfirmTask(task, 'The recording changed before this deletion could be confirmed. Check Recordings before trying again.')
      setDeleteFeedback({ expected: rec, outcome: 'changed', rejected: true, awaitingAvailabilityChange: false })
      toast('Recording changed. Check Recordings before trying again.')
      return
    }
    unconfirmTask(task, 'Could not confirm whether the recording was deleted. Refresh Recordings to check.')
    setDeleteFeedback({ expected: rec, outcome: 'unknown', rejected: true, awaitingAvailabilityChange: false })
    toast('Deletion could not be confirmed. Refresh Recordings to check.')
  }

  const executeDelete = async (rec: Recording) => {
    if (!currentView() || !hasExactOwner(rec) || deleteLock.current || deleteConsentChanged || pendingDeleteTargetChange || isCheckingDvr || cannotReadDvr || unknownDeleteStatus === rec.id) return
    const seq = ++deleteCheckSeq.current
    deleteLock.current = true
    setDeletingRecordingId(rec.id)
    setDeleteFeedback(null)
    const task = startTask('Delete recording', 'Waiting for the recorder…', undefined, 'profile', 'recording-delete')
    let lockReleased = false
    const releaseLock = () => {
      if (lockReleased) return
      lockReleased = true
      deleteLock.current = false
      if (currentView()) setDeletingRecordingId(null)
    }
    try {
      const snapshot = await store.deleteRecording(rec.id, true)
      if (!currentView() || seq !== deleteCheckSeq.current) {
        unconfirmTask(task, 'The originating view or profile changed before this deletion could be confirmed.')
        return
      }
      const outcome = classifyDeleteReadback(rec, snapshot)
      if (outcome === 'removed') completeTask(task, 'Recording removed.')
      else if (outcome === 'changed') unconfirmTask(task, 'The recording changed before this deletion could be confirmed. Check Recordings before trying again.')
      else unconfirmTask(task, 'The recording list could not confirm the deletion. Open Recordings to check its current state.')
      requestAnimationFrame(() => {
        if (currentView() && document.activeElement === document.body) searchRef.current?.focus({ preventScroll: true })
      })
      toast(
        outcome === 'removed'
          ? `Deleted "${rec.title}"`
          : outcome === 'changed'
            ? 'Recording changed. Check Recordings before trying again.'
            : 'Deletion could not be confirmed. Refresh Recordings to check.',
      )
      setDeleteTarget(null)
      if (outcome !== 'removed') {
        setDeleteFeedback({ expected: rec, outcome, rejected: false, awaitingAvailabilityChange: false })
      }
    } catch {
      if (!currentView() || seq !== deleteCheckSeq.current) {
        unconfirmTask(task, 'The originating view or profile changed before this deletion could be confirmed.')
        return
      }
      updateTask(task, { stage: 'Checking current recording status…' })
      setDeleteTarget(null)
      releaseLock()
      setDeleteFeedback({ expected: rec, outcome: 'checking', rejected: true, awaitingAvailabilityChange: false })
      let readback: Recording[] | undefined
      let readbackFailed = false
      try {
        readback = await store.refreshDvrState()
      } catch {
        readbackFailed = true
      }
      if (!currentView() || seq !== deleteCheckSeq.current) {
        unconfirmTask(task, 'The originating view or profile changed before this deletion could be confirmed.')
        return
      }
      const outcome = readbackFailed ? 'unknown' : classifyDeleteReadback(rec, readback)
      settleRejectedDeleteReadback(task, rec, outcome, seq)
      requestAnimationFrame(() => {
        if (currentView() && document.activeElement === document.body) searchRef.current?.focus({ preventScroll: true })
      })
    } finally {
      releaseLock()
    }
  }
  const storage = store.dvrStorageInfo
  const config = store.dvrConfig

  const lastKnownUnconfirmed = unknownDeleteStatus ? owners.get(unknownDeleteStatus) ?? undefined : undefined
  const unconfirmedTab = lastKnownUnconfirmed?.status === 'cancelled' ? 'failed' : lastKnownUnconfirmed?.status
  const counts = useMemo(() => {
    const confirmed = recordings.filter(row=>!recordingFinishPending(row))
    return {
      all: recordings.length,
      recording: confirmed.filter((r) => r.status === 'recording').length,
      scheduled: confirmed.filter((r) => r.status === 'scheduled').length,
      completed: confirmed.filter((r) => r.status === 'completed').length,
      failed: confirmed.filter((r) => r.status === 'failed' || r.status === 'cancelled').length,
      rules: rules.length,
    }
  }, [recordings, rules])

  const filteredRecordings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const matches = recordings.filter((r) => {
      if (tab !== 'all' && recordingFinishPending(r)) return false
      if (tab === 'recording' && r.status !== 'recording') return false
      if (tab === 'scheduled' && r.status !== 'scheduled') return false
      if (tab === 'completed' && r.status !== 'completed') return false
      if (tab === 'failed' && r.status !== 'failed' && r.status !== 'cancelled') return false
      if (q) {
        const matchTitle = r.title.toLowerCase().includes(q)
        const matchChannel = r.channelName.toLowerCase().includes(q)
        if (!matchTitle && !matchChannel) return false
      }
      return true
    })
    return tab === 'scheduled' ? matches.sort(scheduledOrder(nowSecs)) : matches
  }, [recordings, tab, searchQuery, nowSecs])

  const filteredRules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return rules
    return rules.filter((r) => r.title.toLowerCase().includes(q))
  }, [rules, searchQuery])

  const showRules = tab === 'rules'
  const queryActive = Boolean(searchQuery.trim())
  const matchCount = showRules ? filteredRules.length : filteredRecordings.length
  const noSearchMatches = queryActive && counts[tab] > 0 && matchCount === 0

  const handlePlay = (rec: Recording) => {
    if (!canOpenRecording(rec) || unknownDeleteStatus === rec.id) return
    navigate(`/watch/${encodeURIComponent(recordingRef(rec.id))}`)
  }

  const noticeFor = (rec: Recording) => {
    const notice = captureNotices[rec.id]
    return notice && sameRecordingLogicalOwner(notice.expected, rec) ? notice : undefined
  }
  const requiresCaptureReview = (rec: Recording) => recordingFinishPending(rec) || noticeFor(rec)?.reviewRequired === true || store.recordingCaptureReviewIds?.has(rec.id) === true
  const captureBlocked = (rec: Recording) => capturePending.has(rec.id) || requiresCaptureReview(rec)
  const handleCaptureChange = async (rec: Recording, action: RecordingCaptureAction) => {
    if (!currentView() || !hasExactOwner(rec) || captureLocks.current.has(rec.id) || captureBlocked(rec)
      || isCheckingDvr || cannotReadDvr || scheduleChangePending(rec.id)) return
    captureLocks.current.add(rec.id)
    setCapturePending(new Set(captureLocks.current))
    const genericName = action === 'stop' ? 'Stop recording' : 'Cancel scheduled recording'
    const prefix = nativeDvr ? '' : 'Preview only: '
    const task = startTask(prefix + genericName, 'Waiting for the recorder…', undefined, 'profile',
      nativeDvr ? action === 'stop' ? 'recording-stop' : 'recording-cancel' : undefined)
    try {
      const receipt = await store.changeRecordingCapture(rec, action)
      const result = recordingCaptureFeedback(rec, action, receipt)
      const message = prefix + result.message
      if (result.status === 'completed') completeTask(task, message)
      else if (result.status === 'warning') completeTask(task, message, 1)
      else if (result.status === 'failed') failTask(task, message)
      else unconfirmTask(task, message)
      if (!currentView()) return
      setCaptureNotices(previous => ({ ...previous, [rec.id]: { expected: rec, action, message, reviewRequired: result.status === 'unconfirmed' } }))
      toast(message)
    } catch {
      const message = prefix + (action === 'stop' ? 'Could not stop the recording.' : 'Could not cancel the recording.')
      // A rejected transport may have acted before losing its response. The
      // current state must be checked before offering an explicit retry.
      unconfirmTask(task, message + ' Check current recording state before retrying.')
      if (currentView()) {
        setCaptureNotices(previous => ({ ...previous, [rec.id]: { expected: rec, action, message: message + ' Check current recording state before retrying.', reviewRequired: true } }))
        toast(message)
      }
    } finally {
      captureLocks.current.delete(rec.id)
      if (currentView()) setCapturePending(new Set(captureLocks.current))
    }
  }
  const checkCaptureState = async (rec: Recording) => {
    const notice = noticeFor(rec) ?? { expected: rec, action: rec.status === 'scheduled' ? 'cancel' as const : 'stop' as const,
      reviewRequired: true, message: 'A prior recording request needs a current state check.' }
    if (!currentView() || !requiresCaptureReview(rec) || captureLocks.current.has(rec.id) || scheduleChangePending(rec.id)) return
    captureLocks.current.add(rec.id)
    setCapturePending(new Set(captureLocks.current))
    setCaptureNotices(previous => ({ ...previous, [rec.id]: { ...notice, checkPending: true } }))
    try {
      const result = await store.reviewRecordingCapture(notice.expected, notice.action)
      if (currentView()) setCaptureNotices(previous => ({ ...previous, [rec.id]: {
        ...notice, message: result.message, reviewRequired: !result.resolved, checkPending: false,
      } }))
    } catch {
      if (currentView()) setCaptureNotices(previous => ({ ...previous, [rec.id]: { ...notice,
        message: 'Recording state could not be checked. Try checking again before retrying.', checkPending: false,
      } }))
    } finally {
      captureLocks.current.delete(rec.id)
      if (currentView()) setCapturePending(new Set(captureLocks.current))
    }
  }

  const protectionPending = useRef(new Set<string>())
  const canChangeProtection = (rec: Recording) => hasExactOwner(rec) && canProtectRecording(rec)
    && !isCheckingDvr && !cannotReadDvr && unknownDeleteStatus !== rec.id
    && !scheduleChangePending(rec.id) && !captureBlocked(rec)
  const handleProtect = async (rec: Recording) => {
    if (!currentView() || !canChangeProtection(rec) || protectionPending.current.has(rec.id)) return
    protectionPending.current.add(rec.id)
    const next = !rec.isProtected
    const kind = next ? 'recording-protect' : 'recording-unprotect'
    const prefix = nativeDvr ? '' : 'Preview only: '
    const task = startTask(prefix + TASK_RECEIPT_LABELS[kind], 'Waiting for the recorder…', undefined, 'profile',
      nativeDvr ? kind : undefined)
    const unconfirmed = 'Could not confirm recording protection.'
    try {
      const updated = await store.protectRecording(rec.id, next)
      if (updated && sameRecordingProtectionOwner(rec, updated) && canProtectRecording(updated) && updated.isProtected === next) {
        completeTask(task, prefix + (next ? 'Recording protected from auto-cleanup.' : 'Recording protection removed.'))
        if (currentView()) toast(next ? `"${rec.title}" is now protected from auto-cleanup` : `Removed protection from "${rec.title}"`)
        return
      }
    } catch {
      // A lost response may follow a committed write. Never infer a failure or retry automatically.
    } finally {
      protectionPending.current.delete(rec.id)
    }
    unconfirmTask(task, prefix + unconfirmed + ' Check the current recording before trying again.')
    if (currentView()) toast(unconfirmed)
  }

  const handleDelete = (rec: Recording) => {
    if (hasExactOwner(rec) && !cannotReadDvr && unknownDeleteStatus !== rec.id && !scheduleChangePending(rec.id) && !captureBlocked(rec)) {
      setDeleteTarget(rec)
    }
  }

  const openRuleForm = (rule: SeriesRule | null, opener: HTMLButtonElement) => {
    if (!currentView() || cannotReadDvr || isCheckingDvr || ruleSubmitLock.current || (rule && ruleLocks.current.has(rule.id))) return
    opener.focus({ preventScroll: true })
    setEditingRule(rule)
    setRuleTitle(rule?.title ?? '')
    setRuleChannelId(rule?.channelId ?? 'all')
    setRuleRecordType(rule?.recordType === 'new_only' ? 'new_only' : 'all_episodes')
    setRulePadStart(rule?.paddingStartMins ?? store.dvrConfig?.defaultPaddingStartMins ?? 2)
    setRulePadEnd(rule?.paddingEndMins ?? store.dvrConfig?.defaultPaddingEndMins ?? 5)
    setRuleRetention(rule ? rule.retentionDays ?? 0 : store.dvrConfig?.retentionDays ?? 30)
    setRuleKeepMax(rule?.keepMaxEpisodes ?? 0)
    setRuleChannelSearch('')
    setRuleSaveError(null)
    setRuleModalOpen(true)
  }

  const closeRuleForm = () => {
    if (!ruleSubmitLock.current) setRuleModalOpen(false)
  }
  const { handlers: ruleBackdrop } = useBackdropDismiss({
    onDismiss: closeRuleForm, enabled: visibleDialog === 'rule' && !ruleSubmitting,
    owner: editingRule?.id ?? null,
  })

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ruleTitle.trim() || ruleSubmitLock.current || cannotReadDvr || isCheckingDvr || !currentView()) return
    const now = Math.floor(Date.now() / 1000)
    const updated: SeriesRule = {
      id: editingRule?.id ?? `rule_${now}_${Math.random().toString(16).slice(2, 7)}`,
      title: ruleTitle.trim(),
      channelId: ruleChannelId === 'all' ? null : ruleChannelId,
      recordType: ruleRecordType,
      paddingStartMins: rulePadStart,
      paddingEndMins: rulePadEnd,
      retentionDays: ruleRetention > 0 ? ruleRetention : null,
      keepMaxEpisodes: ruleKeepMax > 0 ? ruleKeepMax : null,
      isActive: editingRule?.isActive ?? true,
      createdAt: editingRule?.createdAt ?? now,
    }
    ruleSubmitLock.current = true
    setRuleSubmitting(true)
    setRuleSaveError(null)
    try {
      const result = await runRecording({ action: 'save-rule', rule: updated }, () => store.saveSeriesRule(updated))
      if (!result.isCurrent() || !currentView()) return
      if (!result.ok) {
        setRuleSaveError(result.error ? 'Could not save the series rule. Check the current rule before trying again.' : result.message)
        return
      }
      toast(`${editingRule ? 'Updated' : 'Created'} series rule for "${updated.title}"`)
      setRuleModalOpen(false)
      setTab('rules')
    } finally {
      ruleSubmitLock.current = false
      if (currentView()) setRuleSubmitting(false)
    }
  }

  const ruleChannelQuery = ruleChannelSearch.trim().toLowerCase()
  const ruleChannels = ruleModalOpen ? store.channels
    .filter(c => c.id !== ruleChannelId && (!ruleChannelQuery || c.name.toLowerCase().includes(ruleChannelQuery)))
    .slice(0, 200) : []
  const selectedRuleChannel = ruleModalOpen && ruleChannelId !== 'all' ? store.findChannel(ruleChannelId) : undefined

  const changeRule = async (rule: SeriesRule, operation: 'toggle' | 'delete') => {
    if (!currentView() || cannotReadDvr || isCheckingDvr || ruleSubmitLock.current || ruleLocks.current.has(rule.id)) return
    const removing = operation === 'delete'
    ruleLocks.current.set(rule.id, removing ? 'Removing…' : rule.isActive ? 'Pausing…' : 'Resuming…')
    setPendingRules(new Map(ruleLocks.current))
    const updated = { ...rule, isActive: !rule.isActive }
    try {
      const result = removing
        ? await runRecording({ action: 'delete-rule', rule }, () => store.deleteSeriesRule(rule.id))
        : await runRecording({ action: 'save-rule', rule: updated }, () => store.saveSeriesRule(updated))
      if (!result.isCurrent() || !currentView()) return
      const verb = removing ? 'Removed' : rule.isActive ? 'Paused' : 'Resumed'
      toast(result.ok ? `${verb} series rule "${rule.title}"` : result.message)
    } finally {
      ruleLocks.current.delete(rule.id)
      if (currentView()) setPendingRules(new Map(ruleLocks.current))
    }
  }

  const maxCap = config?.maxStorageBytes && Number.isFinite(config.maxStorageBytes) && config.maxStorageBytes > 0
    ? config.maxStorageBytes
    : null
  const rawUsed = storage?.usedByRecordingsBytes ?? 0
  const usedBytes = Number.isFinite(rawUsed) && rawUsed > 0 ? rawUsed : 0
  const quotaReached = Boolean(maxCap && usedBytes >= maxCap)
  const usagePct = maxCap ? Math.min(100, Math.max(0, Math.round((usedBytes / maxCap) * 100))) : 0

  return (
    <>
      <PageHeader
        title="Recordings & DVR"
        actions={
          <div className="rec-header-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={(e) => openRuleForm(null, e.currentTarget)}
              disabled={cannotReadDvr || isCheckingDvr}
            >
              <Icon name="plus" size={16} /> New Series Rule
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => navigate('/live')}
            >
              <Icon name="guide" size={16} /> Open TV Guide
            </button>
          </div>
        }
      />

      <div className="page recordings-screen">
      <div className={`dvr-storage-banner ${storage?.isLowDisk ? 'is-low-disk' : ''}`} data-testid="dvr-storage-banner">
        {storage && !cannotReadDvr ? (
          <div className="dvr-storage-metrics">
            <div className="dvr-storage-row">
              <span>
                <strong>DVR quota:</strong> {formatBytes(usedBytes)} used{maxCap ? ` of ${formatBytes(maxCap)}` : ' · limit unavailable'}
              </span>
              <span>
                {storage.totalDiskBytes > 0 ? `${formatBytes(storage.availableDiskBytes)} free on disk` : 'Disk capacity unavailable'} ({storage.recordingCount} recordings)
              </span>
            </div>
            {maxCap && <div className="dvr-storage-bar-track">
              <div
                className={`dvr-storage-bar-fill ${storage.isLowDisk || usagePct > 85 ? 'is-warning' : ''}`}
                style={{ width: `${usedBytes > 0 ? Math.max(2, usagePct) : 0}%` }}
              />
            </div>}
            {storage.isLowDisk && (
              <div className="recordings-low-disk-note">
                <Icon name="warning" size={14} /> {quotaReached
                  ? 'DVR storage quota reached. Unprotected completed recordings may be removed to meet storage rules.'
                  : 'Low disk space detected. Unprotected completed recordings may be removed to meet storage rules.'}
              </div>
            )}
          </div>
        ) : (
          <div className="dvr-storage-metrics" role="status">
            <strong>{nativeDvr
              ? isCheckingDvr ? 'Checking DVR status…' : cannotReadDvr ? 'Could not refresh DVR status or storage.' : 'DVR disk capacity is unavailable.'
              : 'Actual disk capacity is unavailable in this browser preview.'}</strong>
            <span>{nativeDvr
              ? cannotReadDvr
                ? 'Any entries shown are from the last successful check. Refresh before changing recordings.'
                : isCheckingDvr
                  ? 'Reading local recording and storage details.'
                  : 'Recordings and rules are available. Refresh to check disk capacity again.'
              : store.prefs.demoMode
                ? 'Recording entries are sample data. Open Kinora desktop to inspect local DVR storage.'
                : 'Open Kinora desktop to inspect local DVR storage.'}</span>
          </div>
        )}
        <button
          type="button"
          className="btn btn-ghost btn-small"
          onClick={() => navigate('/settings/dvr')}
        >
          <Icon name="cog" size={15} /> Storage Settings
        </button>
      </div>

      <div className="recordings-toolbar">
        <div className="recordings-find">
          <div className="recordings-search">
            <Icon name="search" size={16} />
            <input
              ref={searchRef}
              type="search"
              className="recordings-search-input"
              placeholder={showRules ? 'Find a series rule' : 'Find a recording'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label={showRules ? 'Filter series rules' : 'Filter recordings'}
            />
            {queryActive && !noSearchMatches && (
              <button type="button" className="icon-btn" aria-label="Clear search" onClick={clearSearch}>
                <Icon name="close" size={15} />
              </button>
            )}
          </div>
          {nativeDvr && (
            <button type="button" className="btn btn-secondary btn-small recordings-refresh" disabled={isCheckingDvr}
              onClick={() => { void refreshDvr() }}>
              {isCheckingDvr ? 'Refreshing recordings…' : 'Refresh recordings'}
            </button>
          )}
        </div>
        <div className="recordings-tabs" role="group" aria-label="Recording filters">
          <Chip active={tab === 'all'} onClick={() => setTab('all')}>
            <span>All</span> <span className="recordings-tab-count tnum">({counts.all})</span>
          </Chip>
          <Chip active={tab === 'recording'} onClick={() => setTab('recording')}>
            <span>Recording</span> <span className="recordings-tab-count tnum">({Math.max(0, counts.recording - Number(unconfirmedTab === "recording"))}{unconfirmedTab === "recording" ? " + 1 unconfirmed" : ""})</span>
          </Chip>
          <Chip active={tab === 'scheduled'} onClick={() => setTab('scheduled')}>
            <span>Scheduled</span> <span className="recordings-tab-count tnum">({Math.max(0, counts.scheduled - Number(unconfirmedTab === "scheduled"))}{unconfirmedTab === "scheduled" ? " + 1 unconfirmed" : ""})</span>
          </Chip>
          <Chip active={tab === 'completed'} onClick={() => setTab('completed')}>
            <span>Completed</span> <span className="recordings-tab-count tnum">({Math.max(0, counts.completed - Number(unconfirmedTab === "completed"))}{unconfirmedTab === "completed" ? " + 1 unconfirmed" : ""})</span>
          </Chip>
          <Chip active={tab === 'failed'} onClick={() => setTab('failed')}>
            <span>Failed / Cancelled</span> <span className="recordings-tab-count tnum">({Math.max(0, counts.failed - Number(unconfirmedTab === "failed"))}{unconfirmedTab === "failed" ? " + 1 unconfirmed" : ""})</span>
          </Chip>
          <Chip active={tab === 'rules'} onClick={() => setTab('rules')}>
            <span>Series Rules</span> <span className="recordings-tab-count tnum">({counts.rules})</span>
          </Chip>
        </div>
      </div>

      {store.seriesEvaluationNotice && (
        <section className="recordings-delete-notice" aria-label="Series scheduling">
          <Icon name="warning" size={20} />
          <div role="status">
            <h2>Series scheduling</h2>
            {store.seriesEvaluationNotice.rejected > 0 && <p>Some matches were rejected. Review the source and series rule.</p>}
            {store.seriesEvaluationNotice.retrying && <p>Some scheduling or cleanup work could not be confirmed. Retrying automatically.</p>}
          </div>
        </section>
      )}

      {deleteFeedback && (
        <section className="recordings-delete-notice" aria-label="Recording deletion">
          <Icon name="warning" size={20} />
          <div role={deleteFeedback.outcome === 'still-present' && deleteFeedback.rejected ? 'alert' : 'status'}>
            <h2>
              {deleteFeedback.outcome === 'checking'
                ? `Checking “${deleteFeedback.expected.title}”…`
                : deleteFeedback.outcome === 'removed'
                  ? `“${deleteFeedback.expected.title}” is no longer in Recordings.`
                  : deleteFeedback.outcome === 'changed'
                    ? `“${deleteFeedback.expected.title}” changed before deletion was confirmed.`
                    : deleteFeedback.outcome === 'unknown'
                      ? `Deletion of “${deleteFeedback.expected.title}” could not be confirmed.`
                      : deleteFeedback.rejected
                        ? `Could not delete “${deleteFeedback.expected.title}”.`
                        : `Deletion of “${deleteFeedback.expected.title}” could not be confirmed.`}
            </h2>
            <p>
              {deleteFeedback.outcome === 'checking'
                ? 'The delete request did not confirm. Checking current DVR status before allowing retry.'
                : deleteFeedback.outcome === 'removed'
                  ? (deleteFeedback.rejected
                    ? 'The delete request did not return confirmation, but a fresh DVR check shows the recording is gone.'
                    : 'A fresh DVR check shows the recording is gone.')
                  : deleteFeedback.outcome === 'changed'
                    ? 'The current entry with this ID does not match the recording you selected. Review the current recording before taking any action.'
                    : deleteFeedback.outcome === 'unknown'
                      ? 'Current DVR status could not be checked. Refresh before trying again.'
                      : deleteFeedback.rejected
                        ? 'Fresh DVR status confirms this recording is still present. You can try deleting it again.'
                        : 'This recording is still present in Recordings. Check its current state before trying again.'}
            </p>
          </div>
          {deleteFeedback.outcome === 'unknown' && (
            <button type="button" className="btn btn-secondary btn-small" disabled={isCheckingDvr} onClick={() => { void recheckDelete() }}>
              Refresh DVR status
            </button>
          )}
        </section>
      )}

      {(isCheckingDvr || cannotReadDvr) && (showRules ? rules.length === 0 : recordings.length === 0) ? null : noSearchMatches ? (
        <section className="recordings-recovery" aria-labelledby="recordings-recovery-title">
          <div role="status">
            <h2 id="recordings-recovery-title">{showRules ? 'No matching series rules' : 'No matching recordings'}</h2>
            <p>Try a different {showRules ? 'series title' : 'title or channel'}, or clear your search.</p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={clearSearch}>Clear search</button>
        </section>
      ) : showRules ? (
        filteredRules.length === 0 ? (
          <EmptyState
            icon="record"
            title="No series rules configured"
            body="Use New Series Rule to automatically record future episodes of a programme when they appear in the TV guide."
          />
        ) : (
          <div className="recordings-grid" data-testid="series-rules-grid">
            {filteredRules.map((rule) => {
              const ch = rule.channelId ? store.findChannel(rule.channelId) : undefined
              const pending = pendingRules.get(rule.id)
              const disabled = !!pending || isCheckingDvr || cannotReadDvr || ruleSubmitting
              return (
                <article key={rule.id} className="recording-card" data-testid={`series-rule-card-${rule.id}`}>
                  <div>
                    <div className="recording-card-header">
                      <div className="recording-badges">
                        <span className={`rec-badge ${rule.isActive ? 'status-completed' : 'status-cancelled'}`}>
                          {rule.isActive ? 'Active Rule' : 'Paused'}
                        </span>
                        <span className="rec-badge status-scheduled">
                          {rule.recordType === 'new_only' ? 'New Episodes Only' : 'All Episodes'}
                        </span>
                      </div>
                    </div>
                    <h3 className="recording-title" style={{ marginTop: '10px' }}>{rule.title}</h3>
                    <div className="recording-channel" style={{ marginTop: '4px' }}>
                      Channel: {rule.channelId ? ch?.name ?? 'Saved channel unavailable' : 'All Channels'}
                    </div>
                    <div className="recording-meta" style={{ marginTop: '10px' }}>
                      <span>Padding: -{rule.paddingStartMins}m / +{rule.paddingEndMins}m</span>
                      <span>Age retention: {rule.retentionDays ? `${rule.retentionDays} days` : 'No age limit'}</span>
                      <span>Episode limit: {rule.keepMaxEpisodes ? `Latest ${rule.keepMaxEpisodes} unprotected completed episodes` : 'Unlimited'}</span>
                    </div>
                  </div>
                  {pending && <div role="status">{pending}</div>}
                  <div className="recording-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      disabled={disabled}
                      onClick={(e) => openRuleForm(rule, e.currentTarget)}
                    >
                      Edit Rule
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      disabled={disabled}
                      onClick={() => changeRule(rule, 'toggle')}
                    >
                      <Icon name={rule.isActive ? 'pause' : 'play'} size={14} />
                      {rule.isActive ? 'Pause Rule' : 'Resume Rule'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      disabled={disabled}
                      onClick={() => changeRule(rule, 'delete')}
                    >
                      <Icon name="trash" size={14} /> Delete Rule
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        )
      ) : filteredRecordings.length === 0 ? (
        <EmptyState
          icon="record"
          title="No recordings in this view"
          body={recordings.length ? 'There are no recordings in this status. Show all to see your other recordings.' : 'Start recording directly from any live channel player, or schedule upcoming broadcasts from the Live TV guide.'}
          action={recordings.length ? (
            <button type="button" className="btn btn-secondary" onClick={() => { setTab('all'); clearSearch() }}>Show all recordings</button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => navigate('/live')}>
              <Icon name="live" size={16} /> Browse Live TV Guide
            </button>
          )}
        />
      ) : (
        <div className="recordings-grid" data-testid="recordings-grid">
          {filteredRecordings.map((rec, index) => (
            <article key={hasExactOwner(rec) ? rec.id : `unconfirmed:${rec.id}:${index}`} className="recording-card" data-testid={`recording-card-${rec.id}`}>
              <div>
                <div className="recording-card-header">
                  <div className="recording-badges">
                    {!hasExactOwner(rec) ? (
                      <span className="rec-badge status-unconfirmed">Recording identity unconfirmed</span>
                    ) : recordingFinishPending(rec) ? (
                      <span className="rec-badge status-unconfirmed">Finish not confirmed</span>
                    ) : unknownDeleteStatus === rec.id ? (
                      <span className="rec-badge status-unconfirmed">Status unconfirmed</span>
                    ) : rec.status === 'failed' ? (
                      <button
                        type="button"
                        className="rec-badge status-failed rec-badge-action"
                        onClick={(e) => {
                          e.currentTarget.focus({ preventScroll: true })
                          setManualDiagnosticId(rec.id)
                        }}
                        title="Click to view failure diagnostics"
                      >
                        <Icon name="warning" size={11} /> {isSavedPartial(rec) ? 'Incomplete' : 'failed (Diagnostics)'}
                      </button>
                    ) : (
                      <span className={`rec-badge status-${rec.status}`}>
                        {rec.status === 'recording' && <span className="rec-dot-pulse" />}
                        {rec.status}
                      </span>
                    )}
                    {rec.isProtected && (
                      <span className="rec-badge protected" title="Protected from automatic cleanup">
                        <Icon name="lock" size={11} /> Protected
                      </span>
                    )}
                  </div>
                  {hasExactOwner(rec) && hasSavedRecordingMedia(rec) &&
                    (rec.status === 'completed' || rec.status === 'recording' || rec.status === 'failed') && (
                    <span className="recording-duration" aria-label={`Saved media duration: ${formatDuration(rec.durationSecs)}`}>{formatDuration(rec.durationSecs)}</span>
                  )}
                </div>

                <h3 className="recording-title" style={{ marginTop: '10px' }}>{rec.title}</h3>
                <div className="recording-channel" style={{ marginTop: '4px' }}>{rec.channelName}</div>

                {rec.description && (
                  <p className="recording-desc" style={{ marginTop: '8px' }}>{rec.description}</p>
                )}

                <div className="recording-meta" style={{ marginTop: '10px' }}>
                  <RecordingTiming rec={rec} format={store.prefs.timeFormat ?? '24h'} />
                  {rec.fileSizeBytes > 0 && <span>{formatBytes(rec.fileSizeBytes)}</span>}
                  {rec.status === 'scheduled' && (
                    <span>Padding: -{rec.paddingStartMins}m / +{rec.paddingEndMins}m</span>
                  )}
                </div>

                {(rec.errorMessage || recordingPartialReasonLabel(rec)) && (
                  <div className="recording-error-text">
                    {rec.errorMessage || recordingPartialReasonLabel(rec)}
                  </div>
                )}
              </div>

              <div className="recording-actions">
                {rec.status === 'recording' && !recordingFinishPending(rec) && !hasSavedRecordingMedia(rec) && (
                  <span className="recording-meta">Watch becomes available after the first segment is saved.</span>
                )}
                {rec.status === 'completed' && !hasSavedRecordingMedia(rec) && (
                  <span className="recording-meta">No saved media is available for this recording.</span>
                )}
                {canOpenRecording(rec) && unknownDeleteStatus !== rec.id && (
                  <button
                    type="button"
                    className="btn btn-primary btn-small"
                    onClick={() => handlePlay(rec)}
                  >
                    <Icon name="play" size={14} /> {rec.status === 'recording' ? 'Watch recording in progress' : rec.status === 'failed' ? 'Watch saved portion' : 'Watch'}
                  </button>
                )}

                {hasExactOwner(rec) && rec.status === 'recording' && unknownDeleteStatus !== rec.id && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    disabled={isCheckingDvr || cannotReadDvr || captureBlocked(rec) || scheduleChangePending(rec.id)}
                    aria-busy={capturePending.has(rec.id)}
                    onClick={() => handleCaptureChange(rec, 'stop')}
                  >
                    <Icon name="close" size={14} /> {noticeFor(rec)?.checkPending ? 'Checking…' : capturePending.has(rec.id) ? 'Stopping…' : 'Stop'}
                  </button>
                )}

                {hasExactOwner(rec) && rec.status === 'scheduled' && unknownDeleteStatus !== rec.id && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    disabled={isCheckingDvr || cannotReadDvr || captureBlocked(rec) || scheduleChangePending(rec.id)}
                    aria-busy={capturePending.has(rec.id)}
                    onClick={() => handleCaptureChange(rec, 'cancel')}
                  >
                    <Icon name="close" size={14} /> {noticeFor(rec)?.checkPending ? 'Checking…' : capturePending.has(rec.id) ? 'Cancelling…' : 'Cancel'}
                  </button>
                )}

                {(noticeFor(rec) || requiresCaptureReview(rec)) && <div className="recording-meta" role="status">
                  <span>{noticeFor(rec)?.message ?? 'A prior recording request needs a current state check.'}</span>
                  {requiresCaptureReview(rec) && <button type="button" className="btn btn-secondary btn-small"
                    disabled={capturePending.has(rec.id) || scheduleChangePending(rec.id)} onClick={() => checkCaptureState(rec)}>
                    {noticeFor(rec)?.checkPending ? 'Checking recording state…' : 'Check recording state'}
                  </button>}
                </div>}

                {hasExactOwner(rec) && canProtectRecording(rec) && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    disabled={!canChangeProtection(rec)}
                    aria-busy={scheduleChangePending(rec.id)}
                    onClick={() => handleProtect(rec)}
                  >
                    <Icon name="lock" size={14} /> {rec.isProtected ? 'Unprotect' : 'Protect'}
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  disabled={!hasExactOwner(rec) || isCheckingDvr || cannotReadDvr || unknownDeleteStatus === rec.id || scheduleChangePending(rec.id) || captureBlocked(rec)}
                  onClick={() => handleDelete(rec)}
                  aria-label={`Delete ${rec.title}`}
                >
                  <Icon name="trash" size={14} /> Delete
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {visibleDialog === 'rule' && (
        <div
          ref={ruleDialogRef}
          className="series-rule-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={ruleFormTitle}
          {...ruleBackdrop}
        >
          <form className="series-rule-modal" onSubmit={handleSaveRule}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0, fontSize: '1.2rem' }}>{ruleFormTitle}</h2>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={closeRuleForm}
                disabled={ruleSubmitting}
                aria-label="Close series rule modal"
                data-autofocus="true"
              >
                <Icon name="close" size={16} />
              </button>
            </div>

            <div className="series-rule-field">
              <label htmlFor="rule-title-input">Series or Programme Title</label>
              <input
                disabled={ruleSubmitting}
                id="rule-title-input"
                type="text"
                required
                placeholder="e.g. Planet Earth"
                value={ruleTitle}
                onChange={(e) => setRuleTitle(e.target.value)}
              />
            </div>

            <div className="series-rule-field">
              <label htmlFor="rule-channel-select">Channel Filter</label>
              <input
                disabled={ruleSubmitting}
                type="search"
                className="input"
                placeholder="Filter channels by name..."
                value={ruleChannelSearch}
                onChange={(e) => setRuleChannelSearch(e.target.value)}
                aria-label="Filter channels for series rule"
                style={{ marginBottom: 6 }}
              />
              <select
                disabled={ruleSubmitting}
                id="rule-channel-select"
                value={ruleChannelId}
                onChange={(e) => setRuleChannelId(e.target.value)}
              >
                <option value="all">All Channels</option>
                {ruleChannelId !== 'all' && (
                  <option value={ruleChannelId}>{selectedRuleChannel?.name ?? 'Saved channel unavailable'}</option>
                )}
                {ruleChannels.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>

            <div className="series-rule-field">
              <label htmlFor="rule-keep-max">Keep Latest Episodes (0 = unlimited)</label>
              <input
                disabled={ruleSubmitting}
                id="rule-keep-max"
                type="number"
                min={0}
                max={100}
                value={ruleKeepMax}
                onChange={(e) => setRuleKeepMax(Math.max(0, Number(e.target.value) || 0))}
              />
            </div>

            {ruleChannelId !== 'all' && rules.some((r) => r.id !== editingRule?.id && r.isActive && r.channelId === ruleChannelId) && (
              <div className="series-rule-overlap-notice">
                <span style={{ fontWeight: 600 }}>Existing rule:</span> Another active series rule targets this channel. Kinora coalesces duplicate programme IDs, but IPTV tuner capacity is not reported.
              </div>
            )}

            <div className="series-rule-field">
              <label htmlFor="rule-type-select">Episodes to Record</label>
              <select
                disabled={ruleSubmitting}
                id="rule-type-select"
                value={ruleRecordType}
                onChange={(e) => setRuleRecordType(e.target.value as 'all_episodes' | 'new_only')}
              >
                <option value="all_episodes">All Episodes (Including Repeats)</option>
                <option value="new_only">New Episodes Only</option>
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div className="series-rule-field">
                <label htmlFor="rule-pad-start">Start Early (Minutes)</label>
                <input
                  disabled={ruleSubmitting}
                  id="rule-pad-start"
                  type="number"
                  min={0}
                  max={30}
                  value={rulePadStart}
                  onChange={(e) => setRulePadStart(Number(e.target.value))}
                />
              </div>
              <div className="series-rule-field">
                <label htmlFor="rule-pad-end">End Late (Minutes)</label>
                <input
                  disabled={ruleSubmitting}
                  id="rule-pad-end"
                  type="number"
                  min={0}
                  max={60}
                  value={rulePadEnd}
                  onChange={(e) => setRulePadEnd(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="series-rule-field">
              <label htmlFor="rule-retention">Keep Recordings For (Days, 0 = No Age Limit)</label>
              <input
                disabled={ruleSubmitting}
                id="rule-retention"
                type="number"
                min={0}
                max={365}
                value={ruleRetention}
                onChange={(e) => setRuleRetention(Number(e.target.value))}
              />
            </div>

            <p>Age retention, episode limits and storage quota can remove eligible unprotected saved recordings. Protected recordings are excluded from automatic cleanup.</p>
            {editingRule && <p>Matching and padding changes apply to future matches. Existing scheduled recordings keep their current schedule, but updated retention and episode limits can affect saved recordings.</p>}
            {ruleSaveError && <p role="alert">{ruleSaveError} Your changes are still here.</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '8px' }}>
              <button type="button" className="btn btn-ghost" disabled={ruleSubmitting} onClick={closeRuleForm}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={ruleSubmitting || cannotReadDvr || isCheckingDvr}>
                {ruleSubmitting ? 'Saving…' : editingRule ? 'Save Changes' : 'Save Series Rule'}
              </button>
            </div>
          </form>
        </div>
      )}

      {visibleDialog === 'delete' && deleteTarget && (
        <div
          ref={deleteDialogRef}
          className="series-rule-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Delete Recording"
          onClick={dismissDelete}
        >
          <div className="series-rule-modal" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Icon name="trash" size={20} />
              <h3 style={{ margin: 0, fontSize: '1.125rem', fontWeight: 700 }}>
                Delete Recording
              </h3>
            </div>
            <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text)' }}>
              Are you sure you want to permanently delete <strong>{deleteTarget.title}</strong> from disk?
            </p>
            <p className="faint" style={{ margin: 0, fontSize: '0.8125rem' }}>
              {deleteTarget.status === 'recording'
                ? 'Deleting this active recording will try to stop the capture and permanently remove its saved files.'
                : deleteTarget.filePath
                  ? 'This will remove the file from your local storage. This action cannot be undone.'
                  : 'This will remove the entry from your DVR list. This action cannot be undone.'}
            </p>
            {!deletingRecordingId && (deleteConsentChanged && !isCheckingDvr && !cannotReadDvr ? (
              <p role="alert">
                {owners.get(deleteTarget.id) === undefined
                  ? 'This recording is no longer in Recordings. Close this dialog to view the current list.'
                  : owners.get(deleteTarget.id) === null
                    ? 'This recording identity could not be confirmed. Close this dialog and refresh Recordings.'
                    : 'This recording changed. Close this dialog and review the current recording before deleting it.'}
              </p>
            ) : cannotReadDvr ? (
              <p role="alert">The current DVR status could not be checked. Close this dialog and refresh Recordings before trying again.</p>
            ) : isCheckingDvr || pendingDeleteTargetChange ? (
              <p role="status">{isCheckingDvr ? 'Checking the recording’s current status…' : 'A change to this recording is still pending.'}</p>
            ) : null)}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-secondary" disabled={Boolean(deletingRecordingId)} onClick={dismissDelete} data-autofocus="true">
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={Boolean(deletingRecordingId) || deleteConsentChanged || pendingDeleteTargetChange || isCheckingDvr || cannotReadDvr}
                aria-busy={deletingRecordingId === deleteTarget.id}
                onClick={() => executeDelete(deleteTarget)}
              >
                {deletingRecordingId === deleteTarget.id ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {visibleDialog === 'diagnostics' && (
        <div
          ref={diagnosticsDialogRef}
          className="series-rule-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Recording Failure Diagnostics"
          onClick={dismissDiagnostics}
        >
          <div className="series-rule-modal" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '1.125rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Icon name="warning" size={20} /> Recording Diagnostics
              </h3>
              <button type="button" className="btn btn-ghost btn-small" onClick={dismissDiagnostics} data-autofocus="true" aria-label="Close diagnostics">
                <Icon name="close" size={16} />
              </button>
            </div>
            {diagnosticTarget ? <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.875rem' }}>
                <p style={{ margin: 0 }}>
                  <strong>Title:</strong> {diagnosticTarget.title}
                </p>
                <p style={{ margin: 0 }}>
                  <strong>Channel:</strong> {diagnosticTarget.channelName}
                </p>
                <RecordingTiming rec={diagnosticTarget} format={store.prefs.timeFormat ?? '24h'} diagnostics />
                {hasSavedRecordingMedia(diagnosticTarget) && <p style={{ margin: 0 }}>Saved media duration: {formatDuration(diagnosticTarget.durationSecs)}</p>}
              </div>
              <div className="recording-diagnostic-box">
                <strong className="recording-diagnostic-heading">
                  Diagnostic Failure Reason:
                </strong>
                <span style={{ fontSize: '0.875rem', color: 'var(--text)' }}>
                  {diagnosticTarget.errorMessage || recordingPartialReasonLabel(diagnosticTarget) || 'No specific error message was recorded by the recording backend.'}
                </span>
              </div>
              <p className="faint" style={{ margin: 0, fontSize: '0.8125rem' }}>
                Recommended Recovery: Check source connectivity in Sources, review DVR quota and free disk space, and confirm your provider allows concurrent recording streams.
              </p>
            </> : (
              <div role={cannotReadDvr ? 'alert' : 'status'}>
                {!nativeDvr ? 'Open this diagnostics link in the Kinora desktop app.'
                  : isCheckingDvr ? 'Checking the recording’s current status…'
                    : cannotReadDvr ? 'Could not verify the recording’s diagnostics.'
                      : diagnosticRecording ? 'This recording is no longer marked as failed.'
                        : 'This recording is no longer listed.'}
              </div>
            )}
            <div className="recording-diagnostics-actions">
              {linkedDiagnosticId !== null && cannotReadDvr && (
                <button type="button" className="btn btn-secondary" onClick={() => { void refreshDvr() }}>Retry diagnostics</button>
              )}
              {diagnosticTarget && canOpenRecording(diagnosticTarget) && unknownDeleteStatus !== diagnosticTarget.id && (
                <button type="button" className="btn btn-primary" onClick={() => handlePlay(diagnosticTarget)}>Watch saved portion</button>
              )}
              <button type="button" className="btn btn-secondary" onClick={dismissDiagnostics}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </>
  )
}
