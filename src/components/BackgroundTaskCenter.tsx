import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getTopOverlay } from '../lib/overlayFocus'
import { DEFAULT_TASK_FEEDBACK_DETAIL, type TaskFeedbackDetail } from '../lib/taskFeedback'
import { useProfiles } from '../state/profiles'
import { TASK_RECEIPT_LABELS, readTaskReceipts, writeTaskReceipt, removeTaskReceipt, receiptRecovery, parseTaskReceipt, taskReceiptKey, type TaskReceipt, type TaskReceiptKind } from '../lib/taskReceipts'
import { Icon } from './Icon'
import { Button } from './design-system/Button'
import { Badge } from './design-system/Badge'
import { ProgressBar } from './design-system/Feedback'
import './BackgroundTaskCenter.css'

export interface BackgroundTask {
  id: string
  actorId: string
  actorCreatedAt?: number
  visibility?: 'profile'
  name: string
  stage: string
  result?: string
  warningCount?: number
  progress?: number // 0-100 or undefined for indeterminate
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'unconfirmed'
  startedAt: number
  completedAt?: number
  error?: string
  receiptKind?: TaskReceiptKind
  receiptSaved?: boolean
  restored?: boolean
  pendingReceipt?: boolean
  receiptNotice?: string
}

interface BackgroundTaskContextType {
  tasks: BackgroundTask[]
  activeTasks: BackgroundTask[]
  startTask: (name: string, initialStage: string, progress?: number, visibility?: 'profile', receiptKind?: TaskReceiptKind) => string
  updateTask: (id: string, updates: { stage?: string; progress?: number }) => void
  completeTask: (id: string, result?: string, warningCount?: number) => void
  failTask: (id: string, error: string) => void
  unconfirmTask: (id: string, result: string) => void
  cancelTask: (id: string) => void
  clearCompleted: () => boolean
  recheckPendingReceipt: (id: string) => boolean
  forgetPendingReceipt: (id: string) => boolean
  historyUnavailable: boolean
}

const BackgroundTaskContext = createContext<BackgroundTaskContextType | null>(null)
function safeTaskStorage(): Storage | null {
  try { return typeof window !== 'undefined' ? window.localStorage : null } catch { return null }
}
type TaskOwner = { profileId: string; createdAt: number; epoch: number | null }
function retiredTask(task: BackgroundTask): BackgroundTask {
  return { ...task, name: task.receiptKind ? TASK_RECEIPT_LABELS[task.receiptKind] : 'Background request',
    stage: '', progress: undefined, status: 'unconfirmed', completedAt: Math.max(task.startedAt, Date.now()),
    result: 'The originating profile changed before this window confirmed the outcome.',
    error: undefined, warningCount: undefined, receiptSaved: task.receiptKind ? false : undefined }
}

export function BackgroundTaskProvider({ children }: { children: ReactNode }) {
  const profiles = useProfiles()
  const { id: profileId, createdAt } = profiles.activeProfile
  const [tasks, setTasks] = useState<BackgroundTask[]>([])
  const [historyUnavailable, setHistoryUnavailable] = useState(false)
  const tasksRef = useRef<BackgroundTask[]>([])
  const mounted = useRef(true)
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const profileRef = useRef(profiles)
  profileRef.current = profiles
  const receipts = useRef(new Map<string, { receipt: TaskReceipt; raw: string }>())
  const publish = useCallback((rows: BackgroundTask[]) => {
    if (!mounted.current) return
    tasksRef.current = rows
    setTasks(rows)
  }, [])
  const ownerIsCurrent = useCallback((receipt: Pick<TaskReceipt, 'profileId' | 'profileCreatedAt'>) => {
    const current = profileRef.current
    const snapshot = current.getProfileOwnershipSnapshot()
    return snapshot?.profileId === receipt.profileId && current.activeProfile.createdAt === receipt.profileCreatedAt
  }, [])
  const owners = useRef(new Map<string, TaskOwner>())
  const captureOwner = useCallback((): TaskOwner | null => {
    const current = profileRef.current
    if (!current.isProfileOwnershipCurrent()) return null
    const snapshot = current.getProfileOwnershipSnapshot()
    return { profileId: current.activeProfile.id, createdAt: current.activeProfile.createdAt, epoch: snapshot?.epoch ?? null }
  }, [])
  const sameOwner = useCallback((owner: TaskOwner | undefined) => {
    const current = captureOwner()
    return Boolean(owner && current && owner.profileId === current.profileId && owner.createdAt === current.createdAt && owner.epoch === current.epoch)
  }, [captureOwner])
  const viewOwner = useMemo(() => captureOwner(), [profiles, captureOwner])
  // A registry change from another renderer or focus return must invalidate
  // the visible view even when the context's last published id is unchanged.
  const [, recheckAdmission] = useState(0)
  useEffect(() => {
    const wake = () => recheckAdmission(value => value + 1)
    const storageChanged = (event: StorageEvent) => {
      if (event.key === null || event.key === 'kinora.profiles.v1' || event.key === 'kinora.active_profile.v1') wake()
    }
    window.addEventListener('storage', storageChanged)
    window.addEventListener('focus', wake)
    return () => { window.removeEventListener('storage', storageChanged); window.removeEventListener('focus', wake) }
  }, [])

  // Restore only the active, admitted profile. A prior renderer's active row is
  // historical/unconfirmed, never a running native job or an implicit cancel.
  useLayoutEffect(() => {
    setHistoryUnavailable(false)
    const retired = tasksRef.current.map(t => t.visibility === 'profile' && t.status === 'running' && !sameOwner(owners.current.get(t.id)) ? retiredTask(t) : t)
    if (retired.some((t, i) => t !== tasksRef.current[i])) publish(retired)
    if (!ownerIsCurrent({ profileId, profileCreatedAt: createdAt })) return
    const storage = safeTaskStorage()
    if (!storage) { setHistoryUnavailable(true); return }
    const loaded = readTaskReceipts(storage, profileId, createdAt)
    setHistoryUnavailable(loaded.unavailable)
    if (loaded.unavailable) return
    const existing = new Set(tasksRef.current.map(t => t.id))
    const additions: BackgroundTask[] = []
    for (const { receipt, raw } of loaded.rows) {
      if (existing.has(receipt.id)) continue
      receipts.current.set(receipt.id, { receipt, raw })
      additions.push({
        id: receipt.id, actorId: profileId, actorCreatedAt: createdAt, visibility: 'profile',
        name: TASK_RECEIPT_LABELS[receipt.kind], stage: '', receiptKind: receipt.kind, receiptSaved: true, restored: true, pendingReceipt: receipt.status === 'running',
        status: receipt.status === 'running' ? 'unconfirmed' : receipt.status,
        startedAt: receipt.startedAt, completedAt: receipt.completedAt,
        warningCount: receipt.warningCount,
        result: receipt.status === 'running' ? 'Previous request outcome is not confirmed in this window.' : undefined,
      })
    }
    if (additions.length) publish([...tasksRef.current, ...additions].sort((a, b) => b.startedAt - a.startedAt))
  }, [profileId, createdAt, publish, ownerIsCurrent, sameOwner, viewOwner?.epoch])

  const startTask = useCallback((name: string, initialStage: string, progress?: number, visibility?: 'profile', receiptKind?: TaskReceiptKind): string => {
    const salt = typeof globalThis.crypto?.randomUUID === 'function' ? globalThis.crypto.randomUUID() : Math.random().toString(36).slice(2, 14).padEnd(4, '0')
    const id = `task-${Date.now()}-${salt}`
    if (!mounted.current) return id
    const owner = captureOwner()
    if (!owner || !viewOwner || !sameOwner(viewOwner) || owner.profileId !== profileId || owner.createdAt !== createdAt) return id
    owners.current.set(id, owner)
    const startedAt = Date.now()
    const newTask: BackgroundTask = {
      id, actorId: profileId, actorCreatedAt: createdAt, visibility: receiptKind ? 'profile' : visibility, name, stage: initialStage,
      progress: typeof progress === 'number' && Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : undefined,
      status: 'running', startedAt, receiptKind,
    }
    if (receiptKind) {
      const storage = safeTaskStorage()
      const receipt: TaskReceipt = { id, profileId, profileCreatedAt: createdAt, kind: receiptKind, status: 'running', startedAt }
      const raw = owner.epoch !== null && storage && sameOwner(owner) && ownerIsCurrent(receipt)
        ? writeTaskReceipt(storage, receipt, null) : null
      newTask.receiptSaved = raw !== null
      newTask.pendingReceipt = raw !== null
      if (raw !== null) receipts.current.set(id, { receipt, raw })
    }
    publish([newTask, ...tasksRef.current])
    return id
  }, [profileId, createdAt, publish, ownerIsCurrent, captureOwner, sameOwner, viewOwner])

  const updateTask = useCallback((id: string, updates: { stage?: string; progress?: number }) => {
    if (!mounted.current) return
    publish(tasksRef.current.map(t => {
      if (t.id !== id || t.status !== 'running') return t
      if (t.visibility === 'profile' && !sameOwner(owners.current.get(id))) return retiredTask(t)
      return { ...t, ...updates, ...('progress' in updates ? {
        progress: typeof updates.progress === 'number' && Number.isFinite(updates.progress) ? Math.max(0, Math.min(100, updates.progress)) : undefined,
      } : {}) }
    }))
  }, [publish, sameOwner])
  const settleTask = useCallback((id: string, updates: Partial<BackgroundTask> & { status: Exclude<BackgroundTask['status'], 'running'> }) => {
    if (!mounted.current) return
    const previous = tasksRef.current.find(t => t.id === id)
    if (!previous || previous.status !== 'running') return
    if (previous.visibility === 'profile' && !sameOwner(owners.current.get(id))) {
      publish(tasksRef.current.map(t => t.id === id ? retiredTask(t) : t))
      return
    }
    const completedAt = Math.max(previous.startedAt, Date.now())
    const next = { ...previous, ...updates, completedAt }
    const known = receipts.current.get(id)
    if (next.receiptKind && known) {
      const storage = safeTaskStorage()
      const receipt: TaskReceipt = { ...known.receipt, status: updates.status, completedAt,
        ...(updates.status === 'completed' && typeof updates.warningCount === 'number' && Number.isSafeInteger(updates.warningCount) && updates.warningCount >= 0
          ? { warningCount: updates.warningCount } : {}) }
      const raw = storage && sameOwner(owners.current.get(id)) && ownerIsCurrent(receipt)
        ? writeTaskReceipt(storage, receipt, known.raw) : null
      next.receiptSaved = raw !== null
      next.pendingReceipt = raw === null
      if (raw !== null) receipts.current.set(id, { receipt, raw })
    }
    publish(tasksRef.current.map(t => t.id === id ? next : t))
  }, [publish, ownerIsCurrent, sameOwner])
  const completeTask = useCallback((id: string, result?: string, warningCount?: number) => {
    settleTask(id, { status: 'completed', result, warningCount })
  }, [settleTask])
  const failTask = useCallback((id: string, error: string) => {
    settleTask(id, { status: 'failed', error })
  }, [settleTask])
  const cancelTask = useCallback((id: string) => {
    settleTask(id, { status: 'cancelled', error: 'Cancelled' })
  }, [settleTask])
  const unconfirmTask = useCallback((id: string, result: string) => {
    settleTask(id, { status: 'unconfirmed', result })
  }, [settleTask])
  const clearCompleted = useCallback(() => {
    const active = captureOwner()
    if (!mounted.current || !active || !viewOwner || !sameOwner(viewOwner) || active.profileId !== profileId || active.createdAt !== createdAt) return false
    let cleared = true
    const kept = tasksRef.current.filter(t => {
      // A stored-running row may still belong to another live renderer.
      if (t.status === 'running' || t.pendingReceipt || (t.visibility === 'profile' && (t.actorId !== profileId || t.actorCreatedAt !== createdAt))) return true
      const known = receipts.current.get(t.id)
      if (!known) { owners.current.delete(t.id); return false }
      const storage = safeTaskStorage()
      if (known.receipt.status === 'running' || !ownerIsCurrent(known.receipt) || !storage ||
          !removeTaskReceipt(storage, known.receipt, known.raw)) { cleared = false; return true }
      receipts.current.delete(t.id)
      owners.current.delete(t.id)
      return false
    })
    publish(kept)
    if (!cleared) setHistoryUnavailable(true)
    else if (ownerIsCurrent({ profileId, profileCreatedAt: createdAt })) {
      // A checked retry clears its warning only after the current actor's
      // remaining history is readable. Do not hide a different storage fault.
      const storage = safeTaskStorage()
      setHistoryUnavailable(!storage || readTaskReceipts(storage, profileId, createdAt).unavailable)
    }
    return cleared
  }, [profileId, createdAt, publish, ownerIsCurrent, captureOwner, sameOwner, viewOwner])

  const pendingReceiptAction = useCallback((id: string, forget: boolean) => {
    if (!mounted.current || !viewOwner || !sameOwner(viewOwner)) return false
    const task = tasksRef.current.find(t => t.id === id)
    const known = receipts.current.get(id)
    if (!task || !known || task.status === 'running' || !task.pendingReceipt ||
        task.actorId !== profileId || task.actorCreatedAt !== createdAt ||
        known.receipt.status !== 'running' || !ownerIsCurrent(known.receipt)) return false
    const storage = safeTaskStorage()
    const notice = (message: string) => publish(tasksRef.current.map(t => t.id === id ? { ...t, receiptNotice: message } : t))
    if (!storage) { notice('Saved receipt could not be read. Nothing was removed.'); return false }
    if (forget) {
      if (!removeTaskReceipt(storage, known.receipt, known.raw)) {
        notice('Saved receipt changed or removal could not be verified. Recheck it first.')
        return false
      }
      receipts.current.delete(id)
      owners.current.delete(id)
      publish(tasksRef.current.filter(t => t.id !== id))
      return true
    }
    try {
      const raw = storage.getItem(taskReceiptKey(known.receipt))
      const fresh = raw === null ? null : parseTaskReceipt(raw, profileId, createdAt)
      if (!fresh || fresh.id !== id || fresh.kind !== known.receipt.kind || fresh.startedAt !== known.receipt.startedAt) {
        notice('Saved receipt could not be verified. Check the current operation in its own screen.')
        return false
      }
      if (fresh.status === 'running') {
        notice('Saved receipt still has no confirmed outcome. Check the current operation in its own screen.')
        return false
      }
      receipts.current.set(id, { receipt: fresh, raw: raw! })
      publish(tasksRef.current.map(t => t.id === id ? {
        ...t, name: TASK_RECEIPT_LABELS[fresh.kind], stage: '', result: undefined, error: undefined,
        status: fresh.status, completedAt: fresh.completedAt, warningCount: fresh.warningCount,
        restored: true, pendingReceipt: false, receiptSaved: true,
        receiptNotice: 'A terminal request receipt is now saved. Check the current service state separately.',
      } : t))
      return true
    } catch { notice('Saved receipt could not be read. Nothing was removed.'); return false }
  }, [viewOwner, sameOwner, profileId, createdAt, ownerIsCurrent, publish])
  const recheckPendingReceipt = useCallback((id: string) => pendingReceiptAction(id, false), [pendingReceiptAction])
  const forgetPendingReceipt = useCallback((id: string) => pendingReceiptAction(id, true), [pendingReceiptAction])
  const admittedView = viewOwner !== null && sameOwner(viewOwner)

  const visibleTasks = admittedView ? tasks.filter(t => t.visibility !== 'profile' || (t.actorId === profileId && t.actorCreatedAt === createdAt)) : []
  const activeTasks = visibleTasks.filter((t) => t.status === 'running')

  return (
    <BackgroundTaskContext.Provider
      value={{
        tasks: visibleTasks,
        activeTasks,
        startTask,
        updateTask,
        completeTask,
        failTask,
        cancelTask,
        unconfirmTask,
        clearCompleted,
        recheckPendingReceipt,
        forgetPendingReceipt,
        historyUnavailable: admittedView && historyUnavailable,
      }}
    >
      {children}
    </BackgroundTaskContext.Provider>
  )
}

const defaultBackgroundTaskContext: BackgroundTaskContextType = {
  tasks: [],
  activeTasks: [],
  startTask: () => 'stub',
  updateTask: () => {},
  completeTask: () => {},
  failTask: () => {},
  cancelTask: () => {},
  unconfirmTask: () => {},
  clearCompleted: () => true,
  recheckPendingReceipt: () => false,
  forgetPendingReceipt: () => false,
  historyUnavailable: false,
}

export function useBackgroundTasks() {
  const ctx = useContext(BackgroundTaskContext)
  return ctx ?? defaultBackgroundTaskContext
}

export function BackgroundTaskTrigger({ detail = DEFAULT_TASK_FEEDBACK_DETAIL }: { detail?: TaskFeedbackDetail } = {}) {
  const { activeProfile: { id: profileId } } = useProfiles()
  const { tasks, activeTasks, clearCompleted, recheckPendingReceipt, forgetPendingReceipt, historyUnavailable } = useBackgroundTasks()
  const [open, setOpen] = useState(false)
  const [keepTrigger, setKeepTrigger] = useState(false)
  const [forgetId, setForgetId] = useState<string | null>(null)
  useEffect(() => { setForgetId(null) }, [profileId, open])
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const hasTrigger = tasks.length > 0 || keepTrigger || historyUnavailable

  useLayoutEffect(() => {
    if (!open || !hasTrigger) return
    const owner = box.current
    const anchor = trigger.current
    const surface = panel.current
    if (!owner || !anchor || !surface) return
    const viewport = window.visualViewport
    const place = () => {
      const gap = 8
      const app = getComputedStyle(document.documentElement)
      const safe = (edge: string) => Number.parseFloat(app.getPropertyValue('--safe-' + edge)) || 0
      const viewLeft = viewport?.offsetLeft ?? 0
      const viewTop = viewport?.offsetTop ?? 0
      const left = viewLeft + gap + safe('left')
      const right = viewLeft + (viewport?.width ?? window.innerWidth) - gap - safe('right')
      const top = viewTop + gap + safe('top')
      const bottom = viewTop + (viewport?.height ?? window.innerHeight) - gap - safe('bottom')
      const enclosing = owner.getBoundingClientRect()
      const button = anchor.getBoundingClientRect()
      surface.style.setProperty('--task-available-width', Math.max(0, right - left) + 'px')
      const width = surface.getBoundingClientRect().width
      const preferred = getComputedStyle(owner).direction === 'rtl' ? button.left : button.right - width
      const x = Math.max(left, Math.min(preferred, right - width))
      const below = Math.max(0, bottom - button.bottom - gap)
      const above = Math.max(0, button.top - gap - top)
      // A notification-sized list belongs below its trigger unless the other
      // edge offers more room. Its own scroll area, not the header, shrinks.
      const headerHeight = surface.firstElementChild?.getBoundingClientRect().height ?? 0
      const listHeight = surface.lastElementChild?.scrollHeight ?? 0
      const placeAbove = below < Math.min(160, headerHeight + listHeight) && above > below
      surface.style.setProperty('--task-panel-left', (x - enclosing.left) + 'px')
      surface.style.setProperty('--task-panel-top', placeAbove ? 'auto' : (button.bottom - enclosing.top + gap) + 'px')
      surface.style.setProperty('--task-panel-bottom', placeAbove ? (enclosing.bottom - button.top + gap) + 'px' : 'auto')
      surface.style.setProperty('--task-available-height', (placeAbove ? above : below) + 'px')
    }
    place()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    observer?.observe(anchor)
    if (owner.parentElement) observer?.observe(owner.parentElement)
    const header = owner.closest('.page-header')
    if (header) observer?.observe(header)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      viewport?.removeEventListener('resize', place)
      viewport?.removeEventListener('scroll', place)
    }
  }, [open, hasTrigger, tasks.length])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== 'Escape' || getTopOverlay() !== box.current) return
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (!hasTrigger) return null

  return (
    <div className={`ds-task-center${open ? ' is-open' : ''}`} ref={box}>
      <button
        ref={trigger}
        type="button"
        className={`icon-btn ds-task-btn ${activeTasks.length > 0 ? 'is-active' : ''}`}
        aria-label={`Background tasks, ${activeTasks.length} running`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
      >
        <Icon name="radar" size={18} className={activeTasks.length > 0 ? 'ds-task-spin' : ''} />
        {activeTasks.length > 0 && <span className="ds-task-badge">{activeTasks.length}</span>}
      </button>

      {open && (
        <div ref={panel} id={panelId} className="ds-task-pop material-surface" data-material-surface="task" role="group" aria-label="Background Tasks">
          <div className="ds-task-pop-header">
            <strong>Background Tasks</strong>
            {tasks.some(t => t.status !== 'running' && !t.pendingReceipt) && (
              <Button variant="ghost" size="small" className="ds-task-clear-btn" onClick={() => {
                if (clearCompleted() && activeTasks.length === 0) {
                  // Preserve the return point without showing a task button before any actual work.
                  setKeepTrigger(true)
                  setOpen(false)
                }
                trigger.current?.focus()
              }}>
                Clear finished
              </Button>
            )}
          </div>

          {historyUnavailable && <p className="ds-task-history-notice" role="status">Some task history could not be read or cleared. Check storage before trying again.</p>}
          {tasks.length === 0 && <p className="ds-task-list">No background tasks.</p>}
          {tasks.length > 0 && <ul className="ds-task-list">
            {tasks.map((t) => {
              const message = t.status === 'running' ? t.stage : t.status === 'failed' ? t.error : t.result
              const warningCount = t.status === 'completed' ? t.warningCount ?? 0 : 0
              const tone = warningCount || t.status === 'unconfirmed' ? 'amber' : t.status === 'running' ? 'blue' : t.status === 'completed' ? 'emerald' : t.status === 'failed' ? 'crimson' : 'slate'
              return (
                <li key={t.id} className={`ds-task-item ds-task-item-${t.status}`}>
                  <div className="ds-task-item-header">
                    <span className="ds-task-item-name">{t.name}</span>
                    <Badge tone={tone} variant="tag" className="ds-task-status-pill">
                      {t.status === 'running' ? 'Active' : t.status === 'completed' ? (warningCount ? 'Done with warnings' : 'Done') : t.status === 'failed' ? 'Failed' : t.status === 'unconfirmed' ? 'Not confirmed' : 'Cancelled'}
                    </Badge>
                  </div>
                  {detail !== 'essential' && warningCount > 0 && (
                    <span className="ds-task-item-stage">{warningCount} {t.receiptKind === 'recording-stop' ? 'recording' : 'import'} {warningCount === 1 ? 'warning' : 'warnings'}. {t.receiptKind === 'recording-stop' ? 'See Recordings.' : 'See source details.'}</span>
                  )}
                  {detail !== 'essential' && message && <span className="ds-task-item-stage">{message}</span>}
                  {t.receiptKind && t.receiptSaved === false && <span className="ds-task-item-stage" role="status">This outcome is session only. Task history could not be saved.</span>}
                  {t.pendingReceipt && t.status !== 'running' && <>
                    <span className="ds-task-item-stage">This request is not confirmed finished. Its receipt is kept.</span>
                    <div className="ds-task-receipt-actions">
                      <Button size="small" variant="ghost" onClick={() => { setForgetId(null); recheckPendingReceipt(t.id) }}>Check saved receipt</Button>
                      <Button size="small" variant="ghost" onClick={() => setForgetId(t.id)}>Forget receipt</Button>
                    </div>
                    {forgetId === t.id && <div className="ds-task-receipt-confirm">
                      <p>Only remove this history receipt? This does not stop or cancel any operation.</p>
                      <div className="ds-task-receipt-actions">
                        <Button size="small" variant="ghost" onClick={() => setForgetId(null)}>Keep receipt</Button>
                        <Button size="small" variant="ghost" onClick={() => {
                          if (forgetPendingReceipt(t.id)) {
                            setForgetId(null)
                            if (tasks.length === 1) { setKeepTrigger(true); setOpen(false) }
                            trigger.current?.focus()
                          }
                        }}>Confirm forget receipt</Button>
                      </div>
                    </div>}
                  </>}
                  {t.receiptNotice && <span className="ds-task-item-stage" role="status">{t.receiptNotice}</span>}
                  {t.restored && t.receiptKind && <span className="ds-task-item-stage">Prior session receipt. {receiptRecovery(t.receiptKind)}</span>}
                  {detail === 'technical' && t.actorId === profileId && (
                    <span className="ds-task-item-stage">Operation ID: <code>{t.id}</code></span>
                  )}
                  {t.status === 'running' && (
                    <ProgressBar progress={typeof t.progress === 'number' && Number.isFinite(t.progress) ? t.progress : undefined} className="ds-task-progress" />
                  )}
                </li>
              )
            })}
          </ul>}
        </div>
      )}
    </div>
  )
}
