import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useProfiles } from '../state/profiles'
import { writeClipboardText } from './clipboard'
import { useProfileFeedbackOwner } from './useProfileFeedbackOwner'

type ClipboardStatus = 'idle' | 'pending' | 'copied' | 'denied'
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

  const copy = useCallback(async (onOutcome?: (success: boolean) => void) => {
    if (!admitted || !enabled || typeof text !== 'string' || text.length === 0 || currentView.current !== generation || operation.current !== null) return
    const ownerIsCurrent = captureOwner()
    if (!ownerIsCurrent()) return
    const request = Symbol('clipboard-write')
    operation.current = request
    clearTimer()
    setState({ generation, status: 'pending' })
    // Start the host clipboard call directly from the click, retaining the user gesture.
    const success = await writeClipboardText(text)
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
    // A global toast/sound, if requested, is emitted only inside this checked result.
    onOutcome?.(success)
  }, [admitted, enabled, text, generation, captureOwner, clearTimer])
  const available = admitted && enabled && typeof text === 'string' && text.length > 0
  return { status: available && state.generation === generation ? state.status : 'idle' as const, available, copy, retire }
}
