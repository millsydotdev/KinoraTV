import { getTopOverlay } from '../lib/overlayFocus'
import { useBackdropDismiss } from '../lib/useBackdropDismiss'
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'
import { APP_VERSION } from '../lib/native'
import { useOptionalUIState } from '../state/uiState'
import './Notifications.css'

export type NotificationLevel = 'info' | 'success' | 'warning' | 'error'
export type NotificationCategory = 'playback' | 'sources' | 'epg' | 'library' | 'system'
export type ToastStyle = 'standard' | 'legacy'
type ToastPauseReason = 'hover' | 'focus'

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
  transientKey?: string
  dismissible?: boolean
  dismissFocus?: () => HTMLElement | null
  action?: {
    label: string
    run: () => void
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
      transientKey?: string
      dismissible?: boolean
      dismissFocus?: () => HTMLElement | null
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

const historyUnavailable = 'Saved notifications are unavailable. New notifications will only appear in this session.'
const historyChanged = 'Saved notifications changed elsewhere. Reopen the app to reload them.'
const historyUnverified = 'Could not verify the change. Reopen the app to check saved notifications.'
const historyRefused = 'Could not save notification changes. Check storage and try again.'

function loadHistory(): { raw: string | null | undefined; items: AppNotification[] } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) {
      return { raw, items: [{
        id: 'notif-welcome', category: 'system', level: 'info', title: 'Welcome to Kinora',
        message: 'Your personal media platform is ready. Press ? for keyboard shortcuts.',
        timestamp: Date.now() - 3600000, read: false,
      }] }
    }
    const items = JSON.parse(raw) as AppNotification[]
    if (Array.isArray(items) && items.every(n =>
      typeof n?.id === 'string' && typeof n.title === 'string' && typeof n.message === 'string' &&
      typeof n.read === 'boolean' && Number.isFinite(n.timestamp) &&
      ['info', 'success', 'warning', 'error'].includes(n.level) &&
      ['playback', 'sources', 'epg', 'library', 'system'].includes(n.category))) {
      return { raw, items: items.filter(n => {
        const match = n.message.match(/up to date \(v([^)]+)\)/i)
        return !match || match[1] === APP_VERSION
      }).map(n => ({ ...n, action: undefined })) }
    }
  } catch {}
  return { raw: undefined, items: [] }
}

function saveHistory(before: string | null | undefined, items: AppNotification[]) {
  if (before === undefined) return { error: historyUnavailable }
  let attempted = false
  try {
    if (localStorage.getItem(STORAGE_KEY) !== before) return { error: historyChanged }
    const raw = JSON.stringify(items.slice(0, 50).map(({ action, transientKey, dismissible, dismissFocus, ...receipt }) => receipt))
    attempted = true
    try { localStorage.setItem(STORAGE_KEY, raw) } catch {}
    const after = localStorage.getItem(STORAGE_KEY)
    if (after === raw) return { raw }
    return { error: after === before ? historyRefused : historyChanged }
  } catch {
    return { error: attempted ? historyUnverified : historyRefused }
  }
}

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [initial] = useState(loadHistory)
  const savedHistory = useRef(initial.raw)
  const [notifications, setNotifications] = useState(initial.items)
  const [historyError, setHistoryError] = useState(initial.raw === undefined ? historyUnavailable : '')
  const [historyStatus, setHistoryStatus] = useState('')
  const [toasts, setToasts] = useState<AppNotification[]>([])
  const [isCenterOpen, setIsCenterOpen] = useState(false)
  const timers = useRef(new Map<string, { timer: number | null; deadline: number; remaining: number; pausedBy: Set<ToastPauseReason> }>())
  const consumedActions = useRef(new Set<string>())
  const notificationsRef = useRef<AppNotification[]>(notifications)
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

  const publishHistory = useCallback((items: AppNotification[], confirmation?: string) => {
    const result = saveHistory(savedHistory.current, items)
    if (result.raw === undefined) {
      setHistoryError(result.error)
      setHistoryStatus('')
      if (confirmation !== undefined) return false
    } else {
      savedHistory.current = result.raw
      setHistoryError('')
      setHistoryStatus(confirmation ?? '')
    }
    notificationsRef.current = items
    setNotifications(items)
    return true
  }, [])

  useEffect(() => {
    if (savedHistory.current === null && notificationsRef.current === initial.items) publishHistory(initial.items)
  }, [initial, publishHistory])

  const dismissToast = useCallback((id: string) => {
    const entry = timers.current.get(id)
    if (entry?.timer !== null && entry?.timer !== undefined) window.clearTimeout(entry.timer)
    timers.current.delete(id)
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const setToastPaused = useCallback((id: string, reason: ToastPauseReason, paused: boolean) => {
    const entry = timers.current.get(id)
    if (!entry) return
    const wasPaused = entry.pausedBy.size > 0
    if (paused) entry.pausedBy.add(reason)
    else entry.pausedBy.delete(reason)
    const isPaused = entry.pausedBy.size > 0
    if (wasPaused === isPaused) return

    if (isPaused) {
      if (entry.timer === null) return
      window.clearTimeout(entry.timer)
      entry.timer = null
      entry.remaining = Math.max(0, entry.deadline - Date.now())
    } else if (entry.remaining <= 0) {
      dismissToast(id)
    } else {
      scheduleDismiss(id, entry.remaining)
    }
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
        action?: { label: string; run: () => void }
        duration?: number
        silent?: boolean
        inAppOnly?: boolean
        toastStyle?: ToastStyle
        dedupeKey?: string
        transientKey?: string
        dismissible?: boolean
        dismissFocus?: () => HTMLElement | null
      },
    ) => {
      const dedupeKey = options?.dedupeKey?.trim() || undefined
      const transientKey = options?.transientKey?.trim() || undefined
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
        transientKey,
        dismissible: options?.dismissible,
        dismissFocus: options?.dismissFocus,
      }

      const previous = notificationsRef.current
      const filtered = dedupeKey ? previous.filter((item) => item.dedupeKey !== dedupeKey) : previous
      publishHistory([notif, ...filtered.slice(0, 49)])

      if (!options?.silent) {
        const duration = options?.duration ?? 4500
        setToasts((prev) => {
          // Scoped outcomes replace only matching passive visuals. Never cancel an
          // unconsumed action merely to make room for a new status.
          const withoutDupes = prev.filter((item) => {
            const isDuplicate = transientKey
              ? item.transientKey === transientKey && (!item.action || consumedActions.current.has(item.id))
              : dedupeKey
                ? item.dedupeKey === dedupeKey
                : (!item.transientKey && item.title === title && item.message === message)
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
        timers.current.set(notif.id, { timer: null, deadline: 0, remaining: duration, pausedBy: new Set() })
        scheduleDismiss(notif.id, duration)

        // Trigger native desktop notification if supported and granted
        if (!options?.inAppOnly && typeof window !== 'undefined') {
          try {
            if (typeof window.Notification === 'function' && window.Notification.permission === 'granted') {
              new window.Notification(title, { body: message })
            }
          } catch {}
        }
      }
    },
    [scheduleDismiss, publishHistory],
  )

  const runAction = useCallback((id: string) => {
    const notification =
      notificationsRef.current.find((n) => n.id === id) ??
      toastsRef.current.find((n) => n.id === id)
    if (!notification?.action || typeof notification.action.run !== 'function' || consumedActions.current.has(id)) return
    consumedActions.current.add(id)
    const next = notificationsRef.current.map((n) => n.id === id ? { ...n, action: undefined } : n)
    notificationsRef.current = next
    setNotifications(next)
    dismissToast(id)
    notification.action.run()
  }, [dismissToast])

  const markRead = useCallback((id: string) => {
    const items = notificationsRef.current
    if (!items.some(n => n.id === id && !n.read)) return false
    return publishHistory(items.map(n => n.id === id ? { ...n, read: true } : n), 'Notification marked as read.')
  }, [publishHistory])

  const markAllRead = useCallback(() => {
    return publishHistory(notificationsRef.current.map(n => ({ ...n, read: true })), 'All notifications marked as read.')
  }, [publishHistory])

  const clear = useCallback((id: string) => {
    const items = notificationsRef.current
    const next = items.filter(n => n.id !== id)
    if (next.length === items.length || !publishHistory(next, 'Notification dismissed.')) return false
    dismissToast(id)
    return true
  }, [dismissToast, publishHistory])

  const clearAll = useCallback(() => {
    if (!publishHistory([], 'Notifications cleared.')) return false
    for (const id of timers.current.keys()) dismissToast(id)
    return true
  }, [dismissToast, publishHistory])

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

  const closeCenter = useCallback(() => {
    setHistoryStatus('')
    setIsCenterOpen(false)
  }, [])

  const unreadCount = notifications.filter((n) => !n.read).length

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        unreadCount,
        push,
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

      <div className="ds-toast-stack" role="status" aria-live="polite" aria-atomic="false">
        <div className="toasts">
          {toasts.filter((t) => t.toastStyle === 'legacy').map((t) => (
            <div
              key={t.id}
              className={`toast toast-${t.level} material-surface kinora-glass-notice kinora-notice-${t.level}`}
              data-material-surface="notification"
              data-transient-undo={t.action?.label === 'Undo' ? '' : undefined}
              data-passive-dismiss={!t.action && t.dismissible ? '' : undefined}
              onMouseEnter={() => setToastPaused(t.id, 'hover', true)}
              onMouseLeave={() => setToastPaused(t.id, 'hover', false)}
              onFocus={() => setToastPaused(t.id, 'focus', true)}
              onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setToastPaused(t.id, 'focus', false) }}
            >
              <NoticeIcon level={t.level} />
              <span className="kinora-notice-message">{t.message}</span>
              {t.action && <button type="button" onClick={() => runAction(t.id)}>{t.action.label}</button>}
              {t.dismissible && (
                <button type="button" className="ds-toast-close-btn" aria-label="Dismiss toast"
                  onClick={(event) => {
                    if (document.activeElement === event.currentTarget) {
                      const target = t.dismissFocus?.()
                      if (target?.isConnected) target.focus({ preventScroll: true })
                    }
                    dismissToast(t.id)
                  }}>
                  <Icon name="close" size={14} />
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
              data-material-surface="notification"
              data-transient-undo={t.action?.label === 'Undo' ? '' : undefined}
              role={t.level === 'error' ? 'alert' : undefined}
              aria-live={t.level === 'error' ? 'assertive' : undefined}
              onMouseEnter={() => setToastPaused(t.id, 'hover', true)}
              onMouseLeave={() => setToastPaused(t.id, 'hover', false)}
              onFocus={() => setToastPaused(t.id, 'focus', true)}
              onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setToastPaused(t.id, 'focus', false) }}
            >
              <NoticeIcon level={t.level} />
              <div className="ds-toast-content">
                <strong className="ds-toast-title">{t.title}</strong>
                <span className="ds-toast-msg">{t.message}</span>
              </div>
              {t.action && (
                <button
                  type="button"
                  className="ds-toast-action-btn"
                  onClick={() => runAction(t.id)}
                >
                  {t.action.label}
                </button>
              )}
              <button
                type="button"
                className="ds-toast-close-btn"
                aria-label="Dismiss toast"
                onClick={() => dismissToast(t.id)}
              >
                <Icon name="close" size={14} />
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
        historyError={historyError}
        historyStatus={historyStatus}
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
  return <span className="kinora-notice-icon" aria-hidden="true"><Icon name={noticeIcons[level]} size={18} /></span>
}

const defaultNotificationContext: NotificationContextType = {
  notifications: [],
  unreadCount: 0,
  push: () => {},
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
  historyError,
  historyStatus,
  onMarkRead,
  onMarkAllRead,
  onClear,
  onClearAll,
  onAction,
}: {
  open: boolean
  onClose: () => void
  notifications: AppNotification[]
  historyError: string
  historyStatus: string
  onMarkRead: (id: string) => boolean
  onMarkAllRead: () => void
  onClear: (id: string) => boolean
  onClearAll: () => boolean
  onAction: (id: string) => void
}) {
  const [filter, setFilter] = useState<NotificationCategory | 'all'>('all')
  const errorId = useId()
  const drawerRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  const lastDrawerFocus = useRef<HTMLElement | null>(null)
  const setDrawerOpen = useOptionalUIState()?.setDrawerOpen
  // The visible scrim is the physical backdrop, but the actual modal owner
  // is its current drawer child. A higher overlay cannot lend its gesture
  // to this lower owner when it later disappears.
  const resolveNotificationBackdropOwner = useCallback((element: HTMLElement) => {
    const drawer = drawerRef.current
    return drawer?.isConnected && drawer.parentElement === element && getTopOverlay() === drawer ? drawer : null
  }, [])
  const { handlers: backdrop } = useBackdropDismiss<HTMLDivElement>({
    enabled: open,
    resolveBackdropOwner: resolveNotificationBackdropOwner,
    onDismiss: admitted => {
      const physical = admitted?.parentElement
      if (physical && resolveNotificationBackdropOwner(physical) === admitted) onClose()
    },
  })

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
    const drawer = drawerRef.current
    const isEligibleFocus = (target: EventTarget | null): target is HTMLElement => {
      if (!(target instanceof HTMLElement) || !drawer || !drawer.contains(target) || !target.isConnected || target.tabIndex < 0 ||
          target.matches(':disabled') || target.closest('[hidden], [inert], [aria-hidden="true"]')) return false
      for (let node: HTMLElement | null = target; node && drawer.contains(node); node = node.parentElement) {
        const style = window.getComputedStyle(node)
        if (style.display === 'none' || style.visibility === 'hidden') return false
        if (node === drawer) break
      }
      return true
    }
    const onFocusIn = (event: FocusEvent) => {
      if (drawer && getTopOverlay() === drawer && isEligibleFocus(event.target)) lastDrawerFocus.current = event.target
    }
    document.addEventListener('focusin', onFocusIn, true)
    // Opening history should land on its non-mutating Close control, even when receipts are unread.
    if (closeRef.current) lastDrawerFocus.current = closeRef.current
    closeRef.current?.focus({ preventScroll: true })
    const onFocusOut = (event: FocusEvent) => {
      if (!drawer || !(event.target instanceof Node) || !drawer.contains(event.target)) return
      const next = event.relatedTarget
      if (next instanceof Node && drawer.contains(next)) return
      // Some touch browsers clear focus to the document when a user taps a
      // non-interactive part of a custom modal. Restore only that document
      // root state, and only while this drawer remains the top overlay. Keep
      // real focus on controls, including a newly opened higher overlay.
      queueMicrotask(() => {
        if (!drawer.isConnected || getTopOverlay() !== drawer) return
        if (document.activeElement !== document.body && document.activeElement !== document.documentElement) return
        const target = isEligibleFocus(lastDrawerFocus.current) ? lastDrawerFocus.current : closeRef.current
        if (isEligibleFocus(target)) target.focus({ preventScroll: true })
      })
    }
    const onKey = (e: KeyboardEvent) => {
      if (!drawer || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || getTopOverlay() !== drawer) return
      if (e.key === 'Escape') {
        // Consume Back before a Player or global navigation listener can also
        // act. A higher modal remains the sole keyboard owner.
        e.preventDefault()
        e.stopPropagation()
        onClose()
        return
      }
      if (e.key === 'Tab') {
        const focusable = [...drawer.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
          .filter(el => el.tabIndex >= 0 && !el.closest('[hidden], [inert], [aria-hidden="true"]'))
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        // A visible desktop toast or removed action can leave focus outside
        // this custom modal. Re-enter the actual topmost drawer on either Tab.
        const outside = !drawer.contains(document.activeElement)
        if (!first || !last) {
          e.preventDefault()
        } else if (e.shiftKey && (outside || document.activeElement === first)) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && (outside || document.activeElement === last)) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('focusout', onFocusOut, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
      window.removeEventListener('keydown', onKey, true)
      const opener = previousFocus.current
      const top = getTopOverlay()
      // A receipt action may launch another overlay before history closes.
      // Do not steal focus from that new owner or from an inert invoker.
      if (opener?.isConnected && !opener.closest('[hidden], [inert], [aria-hidden="true"]') &&
          (!top || top === drawer || top.contains(opener))) opener.focus({ preventScroll: true })
      previousFocus.current = null
      lastDrawerFocus.current = null
    }
  }, [open, onClose])

  if (!open) return null

  const filtered = filter === 'all' ? notifications : notifications.filter((n) => n.category === filter)

  function dismissNotification(id: string, button: HTMLButtonElement) {
    if (!onClear(id)) return
    // Move focus before removing the current control. Only rendered rows belong
    // to the active category, so the target cannot come from a hidden filter.
    if (document.activeElement === button) {
      const row = button.closest('li')
      const next = row?.nextElementSibling?.querySelector<HTMLButtonElement>('.ds-notif-item-dismiss')
      const previous = row?.previousElementSibling?.querySelector<HTMLButtonElement>('.ds-notif-item-dismiss')
      const target = next ?? previous ?? closeRef.current
      target?.focus()
    }
  }

  const levelIcon: Record<NotificationLevel, IconName> = {
    info: 'info',
    success: 'check',
    warning: 'warning',
    error: 'warning',
  }

  const unreadCount = notifications.filter((n) => !n.read).length

  return (
    <div className="ds-notif-backdrop" {...backdrop}>
      <aside
        className="ds-notif-drawer material-surface"
        data-material-surface="drawer"
        ref={drawerRef}
        role="dialog"
        aria-label="Notification Center"
        aria-describedby={historyError ? errorId : undefined}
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
          <button
            ref={closeRef}
            type="button"
            className="icon-btn ds-notif-close-btn"
            aria-label="Close notification center"
            onClick={onClose}
          >
            <Icon name="close" size={16} />
          </button>
          {notifications.length > 0 && (
            <div className="ds-notif-header-actions">
              <button type="button" className="ds-notif-text-btn" onClick={onMarkAllRead}>
                Mark all read
              </button>
              <button type="button" className="ds-notif-text-btn" onClick={(event) => {
                if (onClearAll() && document.activeElement === event.currentTarget) closeRef.current?.focus()
              }}>
                Clear all
              </button>
            </div>
          )}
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
          {historyError && <p id={errorId} className="field-error" role="alert">{historyError}</p>}
          <span className="sr-only" role="status">{historyStatus}</span>
          {filtered.length === 0 && historyError ? null : filtered.length === 0 ? (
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
                    {(!n.read || (n.action && typeof n.action.run === 'function')) && (
                      <div className="ds-notif-item-controls">
                        {!n.read && (
                          <button type="button" className="ds-notif-item-mark-read"
                            aria-label={`Mark notification read: ${n.title}: ${n.message}`}
                            onClick={(event) => {
                              event.stopPropagation()
                              if (onMarkRead(n.id) && document.activeElement === event.currentTarget) {
                                event.currentTarget.closest('li')?.querySelector<HTMLButtonElement>('.ds-notif-item-dismiss')?.focus()
                              }
                            }}>
                            Mark read
                          </button>
                        )}
                        {n.action && typeof n.action.run === 'function' && (
                          <button
                            type="button"
                            className="ds-notif-item-action"
                            aria-label={`${n.action.label}: ${n.title}: ${n.message}`}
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
                    )}
                  </div>
                  <button
                    type="button"
                    className="ds-notif-item-dismiss"
                    aria-label={`Dismiss notification: ${n.title}: ${n.message}`}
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
