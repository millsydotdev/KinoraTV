import { useCallback, useEffect, useRef, useState } from 'react'
import { NotificationProvider, useNotifications } from '../Notifications'
import { PrismButton, PrismButtonGroup, PrismCard } from './PrismControls'

type UploadState = 'idle' | 'pending' | 'success' | 'error'
export type ToastCaptureState = 'success' | 'info' | 'warning' | 'error'

function ToastTypesControls({ initialToast }: { initialToast?: ToastCaptureState }) {
  const { push, updateByKey } = useNotifications()
  const [uploadState, setUploadState] = useState<UploadState>('idle')
  const attempts = useRef(0)
  const invocations = useRef(0)
  const generation = useRef(0)
  const latestRun = useRef(0)
  const cancelPending = useRef(new Set<() => void>())
  const runRef = useRef<(key: string) => void>(() => {})
  const captureShown = useRef(false)

  useEffect(() => {
    const owner = ++generation.current
    return () => {
      if (generation.current === owner) generation.current += 1
      for (const cancel of cancelPending.current) cancel()
      cancelPending.current.clear()
    }
  }, [])

  useEffect(() => {
    if (!initialToast || captureShown.current) return
    captureShown.current = true
    const capture = {
      success: { title: 'Changes saved', level: 'success' as const },
      info: { title: 'A new version is ready', description: 'Reload the page to use it.', level: 'info' as const },
      warning: { title: 'Storage is almost full', level: 'warning' as const },
      error: { title: 'Changes not saved', description: 'You are offline. Reconnect, then try again.', level: 'error' as const },
    }[initialToast]
    push(capture.title, capture.description ?? '', { level: capture.level, inAppOnly: true, duration: 30_000 })
  }, [initialToast, push])

  const uploadPhotos = useCallback(() => {
    const attempt = ++attempts.current
    return new Promise<void>((resolve, reject) => {
      let timer = 0
      const cancel = () => {
        window.clearTimeout(timer)
        cancelPending.current.delete(cancel)
        reject(new Error('Upload cancelled'))
      }
      timer = window.setTimeout(() => {
        cancelPending.current.delete(cancel)
        if (attempt % 2 === 1) resolve()
        else reject(new Error('Network error'))
      }, 2_000)
      cancelPending.current.add(cancel)
    })
  }, [])

  const startUpload = useCallback(async (key: string) => {
    const owner = generation.current
    const run = ++latestRun.current
    setUploadState('pending')
    updateByKey(key, 'Uploading photos…', '12 photos added to Summer trip', {
      level: 'info', duration: 30_000,
    })
    try {
      await uploadPhotos()
      if (generation.current !== owner) return
      if (latestRun.current === run) setUploadState('success')
      updateByKey(key, 'Photos uploaded', '12 photos added to Summer trip', {
        level: 'success', duration: 5_000,
      })
    } catch {
      if (generation.current !== owner) return
      if (latestRun.current === run) setUploadState('error')
      updateByKey(key, 'Upload failed', 'Check your connection and try again.', {
        level: 'error', duration: 30_000,
        action: { label: 'Retry', keepToast: true, run: () => runRef.current(key) },
      })
    }
  }, [updateByKey, uploadPhotos])
  runRef.current = (key) => { void startUpload(key) }
  const send = () => runRef.current(`toast-types-upload-${++invocations.current}`)

  return <PrismCard data-sample="toast-types">
    <h2>Toast types</h2>
    <PrismButtonGroup aria-label="Toast types">
      <PrismButton onClick={() => push('Changes saved', '', { level: 'success', inAppOnly: true })}>Success</PrismButton>
      <PrismButton onClick={() => push('A new version is ready', 'Reload the page to use it.', { level: 'info', inAppOnly: true })}>Info</PrismButton>
      <PrismButton onClick={() => push('Storage is almost full', '', { level: 'warning', inAppOnly: true })}>Warning</PrismButton>
      <PrismButton onClick={() => push('Changes not saved', 'You are offline. Reconnect, then try again.', { level: 'error', inAppOnly: true })}>Error</PrismButton>
      <PrismButton onClick={send}>Promise</PrismButton>
    </PrismButtonGroup>
    <output aria-label="Upload state" data-toast-upload-state={uploadState}>{uploadState}</output>
  </PrismCard>
}

/** A separate comparison fixture: app notifications keep their existing bottom slot. */
export function ToastTypesParityFixture({ initialToast }: { initialToast?: ToastCaptureState }) {
  return <section aria-label="Toast Types parity fixture" data-toast-capture={initialToast}>
    <NotificationProvider toastPlacement="bottom-end"><ToastTypesControls initialToast={initialToast} /></NotificationProvider>
  </section>
}
