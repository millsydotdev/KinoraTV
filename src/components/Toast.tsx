import { createContext, useCallback, useContext, type ReactNode } from 'react'
import { NotificationContext, NotificationProvider, type NotificationLevel } from './Notifications'

type ToastAction = { label: string; run: () => void }
export interface ToastOptions {
  action?: ToastAction
  dedupeKey?: string
  /** Replace only the matching active visual receipt; retain all center history. */
  transientKey?: string
  dismissible?: boolean
  dismissFocus?: () => HTMLElement | null
  duration?: number
  /** Record an outcome already presented inline without an overlapping toast. */
  silent?: boolean
  /** Explicit classification for outcomes whose prose may contain mixed cues. */
  level?: NotificationLevel
}
export type ToastPush = (message: string, actionOrOptions?: ToastAction | ToastOptions) => void

export const ToastContext = createContext<ToastPush | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const notifications = useContext(NotificationContext)
  const push = useCallback<ToastPush>((message, actionOrOptions) => {
    if (!notifications) return
    const isAction = Boolean(actionOrOptions && 'label' in actionOrOptions && 'run' in actionOrOptions)
    const action = isAction ? (actionOrOptions as ToastAction) : (actionOrOptions as ToastOptions | undefined)?.action
    const dedupeKey = isAction ? undefined : (actionOrOptions as ToastOptions | undefined)?.dedupeKey
    const duration = isAction ? undefined : (actionOrOptions as ToastOptions | undefined)?.duration
    const lower = message.toLowerCase()
    const level = lower.includes('fail') || lower.includes('error') || lower.includes('could not')
      ? 'error'
      : lower.includes('warn')
        ? 'warning'
        : lower.includes('added') || lower.includes('saved') || lower.includes('ready') || lower.includes('updated')
          ? 'success'
          : 'info'
    const options = isAction ? undefined : actionOrOptions as ToastOptions | undefined
    notifications.push('Kinora', message, { level: options?.level ?? level, action, dedupeKey, duration, transientKey: options?.transientKey, dismissible: options?.dismissible, dismissFocus: options?.dismissFocus, silent: options?.silent && !action, inAppOnly: true, toastStyle: 'legacy' })
  }, [notifications])

  if (!notifications) {
    return <NotificationProvider><ToastProvider>{children}</ToastProvider></NotificationProvider>
  }

  return <ToastContext.Provider value={push}>{children}</ToastContext.Provider>
}

export function useToast() {
  const push = useContext(ToastContext)
  if (!push) throw new Error('useToast must be used inside <ToastProvider>')
  return push
}
