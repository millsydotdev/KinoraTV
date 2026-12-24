import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { getTopOverlay } from '../lib/overlayFocus'
import { DEFAULT_TASK_FEEDBACK_DETAIL, type TaskFeedbackDetail } from '../lib/taskFeedback'
import { useProfiles } from '../state/profiles'
import { Icon } from './Icon'
import { Button } from './design-system/Button'
import { Badge } from './design-system/Badge'
import { ProgressBar } from './design-system/Feedback'
import './BackgroundTaskCenter.css'

export interface BackgroundTask {
  id: string
  actorId: string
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
}

interface BackgroundTaskContextType {
  tasks: BackgroundTask[]
  activeTasks: BackgroundTask[]
  startTask: (name: string, initialStage: string, progress?: number, visibility?: 'profile') => string
  updateTask: (id: string, updates: { stage?: string; progress?: number }) => void
  completeTask: (id: string, result?: string, warningCount?: number) => void
  failTask: (id: string, error: string) => void
  unconfirmTask: (id: string, result: string) => void
  cancelTask: (id: string) => void
  clearCompleted: () => void
}

const BackgroundTaskContext = createContext<BackgroundTaskContextType | null>(null)

export function BackgroundTaskProvider({ children }: { children: ReactNode }) {
  const { activeProfile: { id: profileId } } = useProfiles()
  const [tasks, setTasks] = useState<BackgroundTask[]>([])

  const startTask = useCallback((name: string, initialStage: string, progress?: number, visibility?: 'profile'): string => {
    const id = `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const newTask: BackgroundTask = {
      id,
      actorId: profileId,
      visibility,
      name,
      stage: initialStage,
      progress,
      status: 'running',
      startedAt: Date.now(),
    }
    setTasks((prev) => [newTask, ...prev])
    return id
  }, [profileId])

  const updateTask = useCallback((id: string, updates: { stage?: string; progress?: number }) => {
    setTasks((prev) =>
      prev.map((t) => (t.id === id && t.status === 'running' ? { ...t, ...updates } : t)),
    )
  }, [])

  const completeTask = useCallback((id: string, result?: string, warningCount?: number) => {
    setTasks((prev) =>
      prev.map((t) => (t.id === id && t.status === 'running' ? { ...t, status: 'completed', completedAt: Date.now(), result, warningCount } : t)),
    )
  }, [])

  const failTask = useCallback((id: string, error: string) => {
    setTasks((prev) =>
      prev.map((t) => (t.id === id && t.status === 'running' ? { ...t, status: 'failed', completedAt: Date.now(), error } : t)),
    )
  }, [])

  const cancelTask = useCallback((id: string) => {
    setTasks((prev) => prev.map((t) => (t.id === id && t.status === 'running' ? { ...t, status: 'cancelled', completedAt: Date.now(), error: 'Cancelled' } : t)))
  }, [])

  const unconfirmTask = useCallback((id: string, result: string) => {
    setTasks((prev) => prev.map((t) => (t.id === id && t.status === 'running'
      ? { ...t, status: 'unconfirmed', completedAt: Date.now(), result }
      : t)))
  }, [])

  const clearCompleted = useCallback(() => {
    setTasks((prev) => prev.filter((t) =>
      t.status === 'running' || (t.visibility === 'profile' && t.actorId !== profileId)))
  }, [profileId])

  const visibleTasks = tasks.filter((t) => t.visibility !== 'profile' || t.actorId === profileId)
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
  clearCompleted: () => {},
}

export function useBackgroundTasks() {
  const ctx = useContext(BackgroundTaskContext)
  return ctx ?? defaultBackgroundTaskContext
}

export function BackgroundTaskTrigger({ detail = DEFAULT_TASK_FEEDBACK_DETAIL }: { detail?: TaskFeedbackDetail } = {}) {
  const { activeProfile: { id: profileId } } = useProfiles()
  const { tasks, activeTasks, clearCompleted } = useBackgroundTasks()
  const [open, setOpen] = useState(false)
  const [keepTrigger, setKeepTrigger] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const hasTrigger = tasks.length > 0 || keepTrigger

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
            {tasks.some((t) => t.status !== 'running') && (
              <Button variant="ghost" size="small" className="ds-task-clear-btn" onClick={() => {
                if (activeTasks.length === 0) {
                  // Preserve the return point without showing a task button before any actual work.
                  setKeepTrigger(true)
                  setOpen(false)
                }
                trigger.current?.focus()
                clearCompleted()
              }}>
                Clear finished
              </Button>
            )}
          </div>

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
                    <span className="ds-task-item-stage">{warningCount} import {warningCount === 1 ? 'warning' : 'warnings'}. See source details.</span>
                  )}
                  {detail !== 'essential' && message && <span className="ds-task-item-stage">{message}</span>}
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
