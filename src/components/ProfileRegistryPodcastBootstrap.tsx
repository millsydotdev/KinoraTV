import { useEffect, useState, type ReactNode } from 'react'
import { inNativeShell } from '../lib/native'
import { initializePodcastStorage } from '../state/podcastSubscriptions'
import type { ProfileRegistryRead } from '../state/profileRegistry'
import { ProfileRegistryOpening, ProfileRegistryUnavailable } from './ProfileRegistryUnavailable'

type ReadyRegistry = Extract<ProfileRegistryRead, { status: 'ready' }>
type Flight = { key: string; promise: Promise<boolean> }
let pending: Flight | null = null

// StrictMode can restart an effect without waiting for the native receipt.
// Share exactly one operation for its registry; serialize a different owner.
function initializeOnce(receipt: ReadyRegistry): Promise<boolean> {
  const key = JSON.stringify([receipt.registryRaw, receipt.activeRaw])
  if (pending?.key === key) return pending.promise
  const previous = pending?.promise ?? Promise.resolve(true)
  const promise = previous.catch(() => false).then(() => initializePodcastStorage(receipt))
  const flight = { key, promise }
  pending = flight
  void promise.finally(() => { if (pending === flight) pending = null }).catch(() => {})
  return promise
}

/** Native migration must settle under the admitted owner before any consumer mounts. */
export function ProfileRegistryPodcastBootstrap({ receipt, onRetry, children }: {
  receipt: ReadyRegistry
  onRetry: () => void
  children: ReactNode
}) {
  const native = inNativeShell()
  const [attempt, setAttempt] = useState(0)
  const key = JSON.stringify([receipt.registryRaw, receipt.activeRaw, attempt])
  const [result, setResult] = useState<{ key: string; ok: boolean } | null>(null)
  useEffect(() => {
    if (!native) return
    let current = true
    void initializeOnce(receipt).then(ok => {
      if (current) setResult({ key, ok })
    }).catch(() => {
      if (current) setResult({ key, ok: false })
    })
    return () => { current = false }
  }, [native, key])
  if (!native) return children
  if (result?.key === key && result.ok) return children
  if (result?.key === key && !result.ok) return <ProfileRegistryUnavailable onRetry={() => {
    onRetry()
    setAttempt(previous => previous + 1)
  }} />
  return <ProfileRegistryOpening nativeMigration />
}
