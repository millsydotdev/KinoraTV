import { getTopOverlay } from '../lib/overlayFocus'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { OpticalNotificationLayer } from './OpticalNotificationLayer'
import type { PrismSceneOptions } from './prism-controls/PrismSceneDecoration'
import { Icon, type IconName } from './Icon'
import { IconCircleX } from '@tabler/icons-react'
import { APP_VERSION } from '../lib/native'
import { useOptionalUIState } from '../state/uiState'
import './Notifications.css'

export type NotificationLevel = 'info' | 'success' | 'warning' | 'error'
export type NotificationCategory = 'playback' | 'sources' | 'epg' | 'library' | 'system'
export type ToastStyle = 'standard' | 'legacy'

export interface AppNotification {
  id: string
  category: NotificationCategory
  level: NotificationLevel
  title: string
  message: string
  timestamp: number
  read: boolean
  toastStyle?: ToastStyle
  dedupeKey?: string
  action?: {
    label: string
    run: () => void
    /** Keep the toast mounted when an action updates its current lifecycle. */
    keepToast?: boolean
  }
}

interface NotificationContextType {
  notifications: AppNotification[]
  unreadCount: number
  push: (
    title: string,
    message: string,
    options?: {
      level?: NotificationLevel
      category?: NotificationCategory
      action?: { label: string; run: () => void }
      duration?: number
      silent?: boolean
      inAppOnly?: boolean
      toastStyle?: ToastStyle
      dedupeKey?: string
    },
  ) => void
  updateByKey: (
    dedupeKey: string,
    title: string,
    message: string,
    options?: {
      level?: NotificationLevel
      category?: NotificationCategory
      action?: { label: string; run: () => void; keepToast?: boolean }
      duration?: number
      toastStyle?: ToastStyle
    },
  ) => void
  markRead: (id: string) => void
  markAllRead: () => void
  clear: (id: string) => void
  clearAll: () => void
  dismissByKey: (dedupeKey: string) => void
  isCenterOpen: boolean
  openCenter: () => void
  closeCenter: () => void
}

const STORAGE_KEY = 'kinora.notifications.v1'

export const NotificationContext = createContext<NotificationContextType | null>(null)

// A persistent live region must exist before its text changes. Separate the
// clear/write tasks so identical consecutive notices are distinct mutations.
const ANNOUNCEMENT_CLEAR_MS = 100
const ANNOUNCEMENT_HOLD_MS = 1200
type Announcement = { text: string; assertive: boolean }

function useNotificationAnnouncements() {
  const politeRef = useRef<HTMLDivElement>(null)
  const assertiveRef = useRef<HTMLDivElement>(null)
  const owner = useRef({ queue: [] as Announcement[], active: false, disposed: false,
    generation: 0, timer: null as number | null, holdUntil: 0 })
  const pump = useCallback(function drain() {
    const state = owner.current
    if (!state.active || state.timer !== null) return
    const generation = state.generation
    const schedule = (delay: number, work: () => void) => {
      const timer = window.setTimeout(() => {
        if (!state.active || state.generation !== generation || state.timer !== timer) return
        state.timer = null
        work()
      }, delay)
      state.timer = timer
    }
    const remaining = state.holdUntil - performance.now()
    if (remaining > 0) { schedule(Math.ceil(remaining), drain); return }
    state.holdUntil = 0
    const polite = politeRef.current, assertive = assertiveRef.current
    if (!polite || !assertive) return
    // Removals are not live-region announcements. At most one lane has text.
    polite.textContent = ''; assertive.textContent = ''
    const next = state.queue[0]
    if (!next) return
    schedule(ANNOUNCEMENT_CLEAR_MS, () => {
      // A retired provider or replaced live node cannot consume this entry.
      if (politeRef.current !== polite || assertiveRef.current !== assertive || state.queue[0] !== next) {
        drain(); return
      }
      state.queue.shift()
      ;(next.assertive ? assertive : polite).textContent = next.text
      state.holdUntil = performance.now() + ANNOUNCEMENT_HOLD_MS
      drain()
    })
  }, [])
  useLayoutEffect(() => {
    const state = owner.current
    state.active = true; state.disposed = false; state.generation += 1
    pump()
    return () => {
      state.active = false
      const generation = ++state.generation
      if (state.timer !== null) window.clearTimeout(state.timer)
      state.timer = null
      // React's strict-effect cleanup/setup can retain this provider and its
      // queue. Preserve an unwritten entry and a written entry's hold; do not
      // replay either. A real unmount never reactivates this generation.
      queueMicrotask(() => {
        if (!state.active && state.generation === generation) {
          state.disposed = true; state.queue.length = 0; state.holdUntil = 0
        }
      })
    }
  }, [pump])
  const enqueue = useCallback((title: string, message: string, level: NotificationLevel) => {
    const state = owner.current
    if (state.disposed) return
    const text = [title.trim(), message.trim()].filter(Boolean).join('. ')
    if (!text) return
    // Enqueue from the push event, never a React state updater or history.
    // A visually deduplicated notice remains a distinct explicit push.
    state.queue.push({ text, assertive: level === 'error' })
    pump()
  }, [pump])
  return { politeRef, assertiveRef, enqueue }
}

/** An explicit paint slot can replace the default decoration. The queue
 * retains ownership of timing, focus recovery, announcements and actions. */
export function NotificationProvider({ children, toastDecoration, toastOptics, toastPlacement, persistHistory = true }: {
  children: ReactNode
  toastDecoration?: ReactNode
  /** Exact authorized stage publication and Appearance role for optional toast glass. */
  toastOptics?: PrismSceneOptions
  /** Placement used by a pinned reference fixture. App notices keep their shared bottom slot. */
  toastPlacement?: 'top-end' | 'bottom-end'
  /** Opt out of product notification history for isolated DEV comparison fixtures. */
  persistHistory?: boolean
}) {
  const [notifications, setNotifications] = useState<AppNotification[]>(() => {
    if (!persistHistory) return []
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved) {
        const parsed = JSON.parse(saved) as AppNotification[]
        if (Array.isArray(parsed)) {
          return parsed.filter((n) => {
            const match = typeof n?.message === 'string' && n.message.match(/up to date \(v([^)]+)\)/i)
            return !match || match[1] === APP_VERSION
          }).map((n) => ({ ...n, action: undefined }))
        }
      }
    } catch {
      // Storage unavailable
    }
    return [
      {
        id: 'notif-welcome',
        category: 'system',
        level: 'info',
        title: 'Welcome to Kinora',
        message: 'Your personal media platform is ready. Press ? for keyboard shortcuts.',
        timestamp: Date.now() - 3600000,
        read: false,
      },
    ]
  })

  const [toasts, setToasts] = useState<AppNotification[]>([])
  const { politeRef, assertiveRef, enqueue } = useNotificationAnnouncements()
  const [isCenterOpen, setIsCenterOpen] = useState(false)
  const timers = useRef(new Map<string, { timer: number | null; deadline: number; remaining: number; hover: boolean; focus: boolean; origin: HTMLElement | null }>())
  const stackRef = useRef<HTMLDivElement>(null)
  const pendingReturn = useRef<{ button: HTMLButtonElement; origin: HTMLElement | null } | null>(null)
  function rememberExit(event: React.MouseEvent<HTMLButtonElement>, id: string) {
    if (event.detail === 0 && document.activeElement === event.currentTarget) {
      pendingReturn.current = { button: event.currentTarget, origin: timers.current.get(id)?.origin ?? null }
    }
  }
  useLayoutEffect(() => {
    const pending = pendingReturn.current
    pendingReturn.current = null
    if (!pending || pending.button.isConnected || document.activeElement !== document.body) return
    if (pending.origin?.isConnected) pending.origin.focus()
    if (document.activeElement === document.body) {
      stackRef.current?.querySelector<HTMLButtonElement>('.ds-toast button:enabled, .toast button:enabled')?.focus()
    }
  }, [toasts])
  const consumedActions = useRef(new Set<string>())
  const notificationsRef = useRef<AppNotification[]>(notifications)
  notificationsRef.current = notifications
  const toastsRef = useRef<AppNotification[]>(toasts)
  toastsRef.current = toasts

  const scheduleDismiss = useCallback((id: string, remaining: number) => {
    const entry = timers.current.get(id)
    if (!entry) return
    if (entry.timer !== null) window.clearTimeout(entry.timer)
    entry.remaining = remaining
    entry.deadline = Date.now() + remaining
    entry.timer = window.setTimeout(() => dismissToast(id), remaining)
  }, [])

  // Sync notifications to storage
  useEffect(() => {
    if (!persistHistory) return
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(notifications.slice(0, 50)))
    } catch {
      // Ignore storage errors
    }
  }, [notifications, persistHistory])

  const dismissToast = useCallback((id: string) => {
    const entry = timers.current.get(id)
    if (entry?.timer !== null && entry?.timer !== undefined) window.clearTimeout(entry.timer)
    timers.current.delete(id)
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const setToastReadingHold = useCallback((id: string, axis: 'hover' | 'focus', active: boolean) => {
    const entry = timers.current.get(id)
    if (!entry) return
    entry[axis] = active
    if (entry.hover || entry.focus) {
      if (entry.timer !== null) {
        window.clearTimeout(entry.timer)
        entry.timer = null
        entry.remaining = Math.max(0, entry.deadline - Date.now())
      }
      return
    }
    if (entry.timer !== null) return
    if (entry.remaining <= 0) dismissToast(id)
    else scheduleDismiss(id, entry.remaining)
  }, [dismissToast, scheduleDismiss])

  useEffect(() => () => {
    for (const entry of timers.current.values()) {
      if (entry.timer !== null) window.clearTimeout(entry.timer)
    }
    timers.current.clear()
  }, [])

  const push = useCallback(
    (
      title: string,
      message: string,
      options?: {
        level?: NotificationLevel
        category?: NotificationCategory
        action?: { label: string; run: () => void; keepToast?: boolean }
        duration?: number
        silent?: boolean
        inAppOnly?: boolean
        toastStyle?: ToastStyle
        dedupeKey?: string
      },
    ) => {
      const dedupeKey = options?.dedupeKey?.trim() || undefined
      const notif: AppNotification = {
        id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title,
        message,
        level: options?.level ?? 'info',
        category: options?.category ?? 'system',
        timestamp: Date.now(),
        read: false,
        action: options?.action,
        toastStyle: options?.toastStyle,
        dedupeKey,
      }

      setNotifications((prev) => {
        const filtered = dedupeKey ? prev.filter((item) => item.dedupeKey !== dedupeKey) : prev
        const next = [notif, ...filtered.slice(0, 49)]
        notificationsRef.current = next
        return next
      })

      if (!options?.silent) {
        enqueue(notif.title, notif.message, notif.level)
        const duration = options?.duration ?? 4500
        setToasts((prev) => {
          // Deduplicate by explicit dedupeKey OR identical active title+message so duplicate pills never stack.
          const withoutDupes = prev.filter((item) => {
            const isDuplicate = dedupeKey
              ? item.dedupeKey === dedupeKey
              : (item.title === title && item.message === message)
            if (isDuplicate) {
              const existingTimer = timers.current.get(item.id)
              if (existingTimer?.timer !== null && existingTimer?.timer !== undefined) {
                window.clearTimeout(existingTimer.timer)
              }
              timers.current.delete(item.id)
              return false
            }
            return true
          })
          const overflowCount = Math.max(0, withoutDupes.length - 2)
          for (let i = 0; i < overflowCount; i += 1) {
            const evicted = withoutDupes[i]
            if (evicted) {
              const evictedTimer = timers.current.get(evicted.id)
              if (evictedTimer?.timer !== null && evictedTimer?.timer !== undefined) {
                window.clearTimeout(evictedTimer.timer)
              }
              timers.current.delete(evicted.id)
            }
          }
          const next = [...withoutDupes.slice(-2), notif]
          toastsRef.current = next
          return next
        })
        timers.current.set(notif.id, { timer: null, deadline: 0, remaining: duration, hover: false, focus: false,
          origin: typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
            && document.activeElement !== document.body ? document.activeElement : null })
        scheduleDismiss(notif.id, duration)

        // Trigger native desktop notification if supported and granted
        if (!options?.inAppOnly && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification(title, { body: message })
          } catch {}
        }
      }
    },
    [enqueue, scheduleDismiss],
  )

  const updateByKey = useCallback((
    dedupeKey: string,
    title: string,
    message: string,
    options?: {
      level?: NotificationLevel
      category?: NotificationCategory
      action?: { label: string; run: () => void; keepToast?: boolean }
      duration?: number
      toastStyle?: ToastStyle
    },
  ) => {
    const key = dedupeKey.trim()
    if (!key) return
    const currentToast = toastsRef.current.find((item) => item.dedupeKey === key)
    if (!currentToast) {
      push(title, message, { ...options, dedupeKey: key, inAppOnly: true })
      return
    }

    const updated: AppNotification = {
      ...currentToast,
      title,
      message,
      level: options?.level ?? currentToast.level,
      category: options?.category ?? currentToast.category,
      action: options?.action,
      toastStyle: options?.toastStyle ?? currentToast.toastStyle,
      timestamp: Date.now(),
      read: false,
    }
    setNotifications((prev) => {
      const next = [updated, ...prev.filter((item) => item.dedupeKey !== key).slice(0, 49)]
      notificationsRef.current = next
      return next
    })
    setToasts((prev) => {
      const next = prev.map((item) => item.dedupeKey === key ? updated : item)
      toastsRef.current = next
      return next
    })
    consumedActions.current.delete(currentToast.id)
    enqueue(updated.title, updated.message, updated.level)
    if (options?.duration !== undefined && timers.current.has(currentToast.id)) {
      scheduleDismiss(currentToast.id, options.duration)
    }
  }, [enqueue, push, scheduleDismiss])

  const runAction = useCallback((id: string) => {
    const notification =
      notificationsRef.current.find((n) => n.id === id) ??
      toastsRef.current.find((n) => n.id === id)
    if (!notification?.action || typeof notification.action.run !== 'function' || consumedActions.current.has(id)) return
    consumedActions.current.add(id)
    setNotifications((prev) => {
      const next = prev.map((n) => n.id === id ? { ...n, action: undefined } : n)
      notificationsRef.current = next
      return next
    })
    if (!notification.action.keepToast) dismissToast(id)
    notification.action.run()
  }, [dismissToast])

  const markRead = useCallback((id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)))
  }, [])

  const markAllRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
  }, [])

  const clear = useCallback((id: string) => {
    dismissToast(id)
    setNotifications((prev) => prev.filter((n) => n.id !== id))
  }, [dismissToast])

  const clearAll = useCallback(() => {
    for (const id of timers.current.keys()) dismissToast(id)
    setNotifications([])
  }, [dismissToast])

  const dismissByKey = useCallback((dedupeKey: string) => {
    const key = dedupeKey.trim()
    if (!key) return
    setToasts((prev) => {
      let changed = false
      const next = prev.filter((item) => {
        if (item.dedupeKey === key) {
          changed = true
          const existingTimer = timers.current.get(item.id)
          if (existingTimer?.timer !== null && existingTimer?.timer !== undefined) {
            window.clearTimeout(existingTimer.timer)
          }
          timers.current.delete(item.id)
          return false
        }
        return true
      })
      if (changed) toastsRef.current = next
      return changed ? next : prev
    })
  }, [])

  const closeCenter = useCallback(() => setIsCenterOpen(false), [])

  const unreadCount = notifications.filter((n) => !n.read).length

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        unreadCount,
        push,
        updateByKey,
        markRead,
        markAllRead,
        clear,
        clearAll,
        dismissByKey,
        isCenterOpen,
        openCenter: () => setIsCenterOpen(true),
        closeCenter,
      }}
    >
      {children}

      {/* Persistent, non-interactive announcement lanes. Do not put the
          visible action controls or history inside a live region. */}
      <div ref={politeRef} className="ds-notification-announcer" data-notification-announcer="polite" aria-live="polite" aria-atomic="true" aria-relevant="additions text" />
      <div ref={assertiveRef} className="ds-notification-announcer" data-notification-announcer="assertive" aria-live="assertive" aria-atomic="true" aria-relevant="additions text" />

      <div ref={stackRef} className="ds-toast-stack" data-toast-placement={toastPlacement}>
        <div className="toasts">
          {toasts.filter((t) => t.toastStyle === 'legacy').map((t) => (
            <div
              key={t.id}
              className={`toast toast-${t.level} material-surface kinora-glass-notice kinora-notice-${t.level}`}
              data-glass-host=""
              data-material-surface="notification"
              data-transient-undo={t.action?.label === 'Undo' ? '' : undefined}
              onMouseEnter={() => setToastReadingHold(t.id, 'hover', true)}
              onMouseLeave={() => setToastReadingHold(t.id, 'hover', false)}
              onFocus={() => setToastReadingHold(t.id, 'focus', true)}
              onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setToastReadingHold(t.id, 'focus', false) }}
            >
              {toasts.at(-1)?.id === t.id && (toastDecoration === undefined ? <OpticalNotificationLayer optical={toastOptics} /> : toastDecoration)}
              <NoticeIcon level={t.level} />
              <span data-glass-skip className="kinora-notice-message">{t.message}</span>
              {t.action && <button type="button" data-glass-skip onClick={event => { rememberExit(event, t.id); runAction(t.id) }}>{t.action.label}</button>}
              {/* Dismiss is independent of Undo and the lifetime of its paint.
                  Notices without an action remain pointer-transparent. */}
              {t.level === 'info' && t.action && (
                <button
                  type="button"
                  className="ds-toast-close-btn"
                  data-glass-skip
                  aria-label="Dismiss toast"
                  onClick={event => { rememberExit(event, t.id); dismissToast(t.id) }}
                >
                  <Icon name="close" size={16} stroke={2.2} />
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="ds-toast-container">
          {toasts.filter((t) => t.toastStyle !== 'legacy').map((t) => (
            <div
              key={t.id}
              className={`ds-toast ds-toast-${t.level} material-surface kinora-glass-notice kinora-notice-${t.level}`}
              data-glass-host=""
              data-material-surface="notification"
              data-transient-undo={t.action?.label === 'Undo' ? '' : undefined}
              onMouseEnter={() => setToastReadingHold(t.id, 'hover', true)}
              onMouseLeave={() => setToastReadingHold(t.id, 'hover', false)}
              onFocus={() => setToastReadingHold(t.id, 'focus', true)}
              onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setToastReadingHold(t.id, 'focus', false) }}
            >
              {toasts.at(-1)?.id === t.id && (toastDecoration === undefined ? <OpticalNotificationLayer optical={toastOptics} /> : toastDecoration)}
              <NoticeIcon level={t.level} />
              <div className="ds-toast-content" data-glass-skip>
                <strong className="ds-toast-title">{t.title}</strong>
                <span className="ds-toast-msg">{t.message}</span>
              </div>
              {t.action && (
                <button
                  type="button"
                  className="ds-toast-action-btn"
                  data-glass-skip
                  data-glass-pick=""
                  onClick={event => { rememberExit(event, t.id); runAction(t.id) }}
                >
                  {t.action.label}
                </button>
              )}
              <button
                type="button"
                className="ds-toast-close-btn"
                data-glass-skip
                data-glass-pick=""
                aria-label="Dismiss toast"
                onClick={event => { rememberExit(event, t.id); dismissToast(t.id) }}
              >
                <Icon name="close" size={16} stroke={2.2} />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Notification Center Drawer */}
      <NotificationCenterDrawer
        open={isCenterOpen}
        onClose={closeCenter}
        notifications={notifications}
        onMarkRead={markRead}
        onMarkAllRead={markAllRead}
        onClear={clear}
        onClearAll={clearAll}
        onAction={runAction}
      />
    </NotificationContext.Provider>
  )
}

const noticeIcons: Record<NotificationLevel, IconName> = {
  info: 'info', success: 'check', warning: 'alertCircle', error: 'alertCircle',
}

function NoticeIcon({ level }: { level: NotificationLevel }) {
  return <span className="kinora-notice-icon" aria-hidden="true" data-glass-skip>{level === 'error' ? <IconCircleX size={18} stroke={1.8} focusable="false" /> : <Icon name={noticeIcons[level]} size={18} />}</span>
}

const defaultNotificationContext: NotificationContextType = {
  notifications: [],
  unreadCount: 0,
  push: () => {},
  updateByKey: () => {},
  markRead: () => {},
  markAllRead: () => {},
  clear: () => {},
  clearAll: () => {},
  dismissByKey: () => {},
  isCenterOpen: false,
  openCenter: () => {},
  closeCenter: () => {},
}

export function useNotifications() {
  const ctx = useContext(NotificationContext)
  return ctx ?? defaultNotificationContext
}

function NotificationCenterDrawer({
  open,
  onClose,
  notifications,
  onMarkRead,
  onMarkAllRead,
  onClear,
  onClearAll,
  onAction,
}: {
  open: boolean
  onClose: () => void
  notifications: AppNotification[]
  onMarkRead: (id: string) => void
  onMarkAllRead: () => void
  onClear: (id: string) => void
  onClearAll: () => void
  onAction: (id: string) => void
}) {
  const [filter, setFilter] = useState<NotificationCategory | 'all'>('all')
  const drawerRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  const setDrawerOpen = useOptionalUIState()?.setDrawerOpen

  useLayoutEffect(() => {
    const drawer = drawerRef.current
    const backdrop = drawer?.parentElement
    if (!open || !setDrawerOpen || !drawer || !backdrop) return
    const publishReservation = () => {
      const placement = window.getComputedStyle(backdrop)
      // A bottom sheet is a modal over the canvas, not a right-hand strip.
      // Use layout width so the entrance transform cannot move the player.
      const inset = placement.alignItems === 'flex-end' ? 0
        : drawer.offsetWidth + (Number.parseFloat(placement.paddingRight) || 0)
      setDrawerOpen('notification-center', inset > 0, 'right', inset)
    }
    publishReservation()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(publishReservation)
    observer?.observe(drawer)
    observer?.observe(backdrop)
    window.addEventListener('resize', publishReservation)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', publishReservation)
      setDrawerOpen('notification-center', false)
    }
  }, [open, setDrawerOpen])

  useEffect(() => {
    if (!open) return
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    // Opening history should land on its non-mutating Close control, even when receipts are unread.
    closeRef.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (getTopOverlay() !== drawerRef.current) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
      if (e.key === 'Tab' && drawerRef.current) {
        const focusable = [...drawerRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last?.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first?.focus()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (previousFocus.current?.isConnected) previousFocus.current.focus({ preventScroll: true })
    }
  }, [open, onClose])

  if (!open) return null

  const filtered = filter === 'all' ? notifications : notifications.filter((n) => n.category === filter)

  function dismissNotification(id: string, button: HTMLButtonElement) {
    // Move focus before removing the current control. Only rendered rows belong
    // to the active category, so the target cannot come from a hidden filter.
    if (document.activeElement === button) {
      const row = button.closest('li')
      const next = row?.nextElementSibling?.querySelector<HTMLButtonElement>('.ds-notif-item-dismiss')
      const previous = row?.previousElementSibling?.querySelector<HTMLButtonElement>('.ds-notif-item-dismiss')
      const target = next ?? previous ?? closeRef.current
      target?.focus()
    }
    onClear(id)
  }

  const levelIcon: Record<NotificationLevel, IconName> = {
    info: 'info',
    success: 'check',
    warning: 'warning',
    error: 'warning',
  }

  const unreadCount = notifications.filter((n) => !n.read).length

  return (
    <div className="ds-notif-backdrop" onClick={onClose}>
      <aside
        className="ds-notif-drawer material-surface"
        data-material-surface="drawer"
        ref={drawerRef}
        role="dialog"
        aria-label="Notification Center"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ds-notif-header">
          <div className="ds-notif-header-title">
            <span className="ds-notif-header-icon" aria-hidden="true">
              <Icon name="bell" size={16} />
            </span>
            <h2>Notifications</h2>
            {unreadCount > 0 && (
              <span className="ds-notif-unread-badge tnum">
                {unreadCount} new
              </span>
            )}
          </div>
          <div className="ds-notif-header-actions">
            {notifications.length > 0 && (
              <>
                <button type="button" className="ds-notif-text-btn" onClick={onMarkAllRead}>
                  Mark all read
                </button>
                <button type="button" className="ds-notif-text-btn" onClick={(event) => {
                  if (document.activeElement === event.currentTarget) closeRef.current?.focus()
                  onClearAll()
                }}>
                  Clear all
                </button>
              </>
            )}
            <button
              ref={closeRef}
              type="button"
              className="icon-btn ds-notif-close-btn"
              aria-label="Close notification center"
              onClick={onClose}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        </div>

        {/* Filter categories */}
        <div className="ds-notif-filters" role="group" aria-label="Notification category">
          {(['all', 'sources', 'playback', 'epg', 'library', 'system'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              className={`ds-notif-filter-chip ${filter === cat ? 'is-active' : ''}`}
              aria-pressed={filter === cat}
              onClick={() => setFilter(cat)}
            >
              {cat[0]?.toUpperCase() + cat.slice(1)}
            </button>
          ))}
        </div>

        <div className="ds-notif-body">
          {filtered.length === 0 ? (
            <div className="ds-notif-empty">
              <Icon name="bell" size={28} />
              <strong>All caught up</strong>
              <p>No notifications in this category.</p>
            </div>
          ) : (
            <ul className="ds-notif-list">
              {filtered.map((n) => (
                <li
                  key={n.id}
                  className={`ds-notif-item ds-notif-item-${n.level} ${n.read ? 'is-read' : 'is-unread'}`}
                  onClick={() => !n.read && onMarkRead(n.id)}
                >
                  <div className="ds-notif-item-icon" aria-hidden="true">
                    <Icon name={levelIcon[n.level]} size={15} />
                  </div>
                  <div className="ds-notif-item-content">
                    <div className="ds-notif-item-top">
                      <span className="ds-notif-item-heading">
                        {!n.read && <span className="ds-notif-unread-dot" aria-label="Unread" />}
                        <strong className="ds-notif-item-title">{n.title}</strong>
                      </span>
                      <span className="ds-notif-item-time tnum">
                        {new Date(n.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <p className="ds-notif-item-msg">{n.message}</p>
                    {n.action && typeof n.action.run === 'function' && (
                      <button
                        type="button"
                        className="ds-notif-item-action"
                        onClick={(e) => {
                          e.stopPropagation()
                          onAction(n.id)
                          onClose()
                        }}
                      >
                        {n.action.label}
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    className="ds-notif-item-dismiss"
                    aria-label="Dismiss notification"
                    onClick={(e) => {
                      e.stopPropagation()
                      dismissNotification(n.id, e.currentTarget)
                    }}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  )
}
