import { useSyncExternalStore } from 'react'

/** Cross-origin browser artwork needs a network connection. Local data,
 * same-origin assets and native guarded/cached artwork do not. */
export function requiresBrowserArtworkNetwork(src: string | undefined): boolean {
  if (!src || typeof window === 'undefined') return false
  try {
    const address = new URL(src, window.location.href)
    return (address.protocol === 'http:' || address.protocol === 'https:') && address.origin !== window.location.origin
  } catch { return false }
}
const readBrowserOnline = () => typeof navigator !== 'undefined' && navigator.onLine !== false
const browserOfflineSnapshot = () => false
const alwaysAvailableSnapshot = () => true
const subscribeNoNetwork = () => () => {}
const listeners = new Set<() => void>()
const notify = () => { for (const listener of listeners) listener() }
function subscribeBrowserNetwork(listener: () => void) {
  if (!listeners.size) {
    window.addEventListener('online', notify)
    window.addEventListener('offline', notify)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      window.removeEventListener('online', notify)
      window.removeEventListener('offline', notify)
    }
  }
}

export function useBrowserArtworkConnection(candidates: readonly (string | undefined)[], nativeShell: boolean): boolean {
  const observesNetwork = !nativeShell && candidates.some(requiresBrowserArtworkNetwork)
  return useSyncExternalStore(
    observesNetwork ? subscribeBrowserNetwork : subscribeNoNetwork,
    observesNetwork ? readBrowserOnline : alwaysAvailableSnapshot,
    observesNetwork ? browserOfflineSnapshot : alwaysAvailableSnapshot,
  )
}
