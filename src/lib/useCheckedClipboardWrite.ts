import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useProfiles } from '../state/profiles'
import { writeClipboardText, getClipboardHostFlight, subscribeClipboardHost, tryAcquireClipboardHost, releaseClipboardHost } from './clipboard'
import { useProfileFeedbackOwner } from './useProfileFeedbackOwner'

type ClipboardStatus = 'idle' | 'pending' | 'blocked' | 'copied' | 'denied'
interface ClipboardScope {
  text: string | null | undefined
  scope: unknown
  enabled: boolean
  ownerHint?: string
}

/** One visible, exact clipboard attempt per current payload and profile. No receipt is stored. */
export function useCheckedClipboardWrite({ text, scope, enabled, ownerHint }: ClipboardScope) {
  const profiles = useProfiles()
  const captureOwner = useProfileFeedbackOwner()
  const snapshot = profiles.getProfileOwnershipSnapshot()
  const profileId = profiles.activeProfile.id
  const createdAt = profiles.activeProfile.createdAt
  const epoch = snapshot?.epoch ?? null
  const admitted = profiles.isProfileOwnershipCurrent() && (snapshot === null || snapshot.profileId === profileId)
    && (ownerHint === undefined || ownerHint === profileId)
  const generation = useMemo(() => Symbol('clipboard-view'), [scope, text, enabled, ownerHint, profileId, createdAt, epoch, admitted])
  const currentView = useRef<symbol | null>(generation)
  currentView.current = generation
  const operation = useRef<symbol | null>(null)
  const flight = useSyncExternalStore(subscribeClipboardHost, getClipboardHostFlight, () => null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [state, setState] = useState<{ generation: symbol; status: ClipboardStatus }>({ generation, status: 'idle' })
  const clearTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }, [])
  useLayoutEffect(() => {
    currentView.current = generation
    operation.current = null
    clearTimer()
    return () => {
      currentView.current = null
      operation.current = null
      clearTimer()
    }
  }, [generation, clearTimer])
  const retire = useCallback(() => {
    operation.current = null
    clearTimer()
    const view = currentView.current
    if (view !== null) setState({ generation: view, status: 'idle' })
  }, [clearTimer])

  const copy = useCallback(async (onOutcome?: (success: boolean) => void, onStarted?: () => void) => {
    if (!admitted || !enabled || typeof text !== 'string' || text.length === 0 || currentView.current !== generation || operation.current !== null) return
    const capturedOwner = captureOwner()
    const ownerIsCurrent=()=>{
      if(!capturedOwner())return false
      const latest=profiles.getProfileOwnershipSnapshot()
      return profiles.activeProfile.id===profileId&&profiles.activeProfile.createdAt===createdAt&&
        (epoch===null?latest===null:latest?.profileId===profileId&&latest.epoch===epoch)
    }
    if (!ownerIsCurrent()) return
    const lease = tryAcquireClipboardHost('copy')
    if (!lease) return
    const request = lease.token
    operation.current = request
    clearTimer()
    setState({ generation, status: 'pending' })
    try {
      // Start the actual host call directly from the same user gesture. A
      // subscription callback may have retired the owner during acquisition.
      if (!ownerIsCurrent() || currentView.current !== generation || operation.current !== request) return
      const outcome = writeClipboardText(text, lease)
      try { if (ownerIsCurrent() && currentView.current === generation) onStarted?.() } catch { /* Feedback cannot release a live host call. */ }
      const success = await outcome
      if (operation.current !== request || currentView.current !== generation) return
      operation.current = null
      if (!ownerIsCurrent()) {
        setState({ generation, status: 'idle' })
        return
      }
      setState({ generation, status: success ? 'copied' : 'denied' })
      if (success) {
        const expiry = setTimeout(() => {
          if (timer.current !== expiry) return
          timer.current = null
          if (currentView.current === generation && operation.current === null) setState({ generation, status: 'idle' })
        }, 2000)
        timer.current = expiry
      }
      // A global toast/sound is emitted only inside this checked result.
      if (ownerIsCurrent() && currentView.current === generation) onOutcome?.(success)
    } finally {
      if (operation.current === request) {
        operation.current = null
        if (currentView.current === generation) setState({ generation, status: 'idle' })
      }
      releaseClipboardHost(lease)
    }
  }, [admitted, enabled, text, generation, captureOwner, clearTimer, profiles, profileId, createdAt, epoch])
  const available = admitted && enabled && typeof text === 'string' && text.length > 0
  const blocked = !!flight && flight.token !== operation.current
  const status:ClipboardStatus = available ? blocked ? 'blocked' : state.generation===generation ? state.status : 'idle' : 'idle'
  return { status, available, blocked: available && blocked, copy, retire }
}
