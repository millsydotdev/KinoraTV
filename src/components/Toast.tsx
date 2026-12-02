import { createContext, useCallback, useContext, type ReactNode } from 'react'
import { NotificationContext, NotificationProvider } from './Notifications'

type ToastAction = { label: string; run: () => void }
export const ToastContext = createContext<((message: string, action?: ToastAction) => void) | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const notifications = useContext(NotificationContext)
  const push = useCallback((message: string, action?: ToastAction) => {
    if (!notifications) return
    const lower = message.toLowerCase()
    const level = lower.includes('fail') || lower.includes('error') || lower.includes('could not')
      ? 'error'
      : lower.includes('warn')
        ? 'warning'
        : lower.includes('added') || lower.includes('saved') || lower.includes('ready') || lower.includes('updated')
          ? 'success'
          : 'info'
    notifications.push('Kinora', message, { level, action, inAppOnly: true, toastStyle: 'legacy' })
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
