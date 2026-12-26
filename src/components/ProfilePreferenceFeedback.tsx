import { useEffect } from 'react'
import { useStore } from '../state/store'
import { useToast } from './Toast'

// StoreProvider is outside ToastProvider in the real application. Bridge
// a current-owner, one-shot refusal here, never from a React state updater.
export function ProfilePreferenceFeedback() {
  const { preferenceWriteIssue, claimPreferenceWriteIssue } = useStore()
  const toast = useToast()
  useEffect(() => {
    if (preferenceWriteIssue === null) return
    const result = claimPreferenceWriteIssue(preferenceWriteIssue)
    if (!result) return
    toast(result === 'uncertain'
      ? 'Could not confirm the saved preference. Check storage and reopen Settings before retrying.'
      : 'Could not save this preference. Check storage and try again.',
    { level: 'error', dedupeKey: 'profile-preference-write' })
  }, [preferenceWriteIssue, claimPreferenceWriteIssue, toast])
  return null
}
