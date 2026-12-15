import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { getTopOverlay } from '../lib/overlayFocus'
import { DEFAULT_TASK_FEEDBACK_DETAIL, type TaskFeedbackDetail } from '../lib/taskFeedback'
import { useProfiles } from '../state/profiles'
import { Icon } from './Icon'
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

  if (tasks.length === 0 && !keepTrigger) return null

  return (
    <div className={`ds-task-center${open ? ' is-open' : ''}`} ref={box}>
      <button
        ref={trigger}
        type="button"
        className={`icon-btn ds-task-btn ${activeTasks.length > 0 ? 'is-active' : ''}`}
        aria-label={`Background tasks, ${activeTasks.length} running`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name="radar" size={18} className={activeTasks.length > 0 ? 'ds-task-spin' : ''} />
        {activeTasks.length > 0 && <span className="ds-task-badge">{activeTasks.length}</span>}
      </button>

      {open && (
        <div className="ds-task-pop material-surface" data-material-surface="task" role="group" aria-label="Background Tasks">
          <div className="ds-task-pop-header">
            <strong>Background Tasks</strong>
            {tasks.some((t) => t.status !== 'running') && (
              <button type="button" className="ds-task-clear-btn" onClick={() => {
                if (activeTasks.length === 0) {
                  // Preserve the return point without showing a task button before any actual work.
                  setKeepTrigger(true)
                  setOpen(false)
                }
                trigger.current?.focus()
                clearCompleted()
              }}>
                Clear finished
              </button>
            )}
          </div>

          {tasks.length === 0 && <p className="ds-task-list">No background tasks.</p>}
          {tasks.length > 0 && <ul className="ds-task-list">
            {tasks.map((t) => {
              const message = t.status === 'running' ? t.stage : t.status === 'failed' ? t.error : t.result
              const warningCount = t.status === 'completed' ? t.warningCount ?? 0 : 0
              return (
                <li key={t.id} className={`ds-task-item ds-task-item-${t.status}`}>
                  <div className="ds-task-item-header">
                    <span className="ds-task-item-name">{t.name}</span>
                    <span className={`ds-task-status-pill ds-task-pill-${warningCount ? 'warning' : t.status}`}>
                      {t.status === 'running' ? 'Active' : t.status === 'completed' ? (warningCount ? 'Done with warnings' : 'Done') : t.status === 'failed' ? 'Failed' : t.status === 'unconfirmed' ? 'Not confirmed' : 'Cancelled'}
                    </span>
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
