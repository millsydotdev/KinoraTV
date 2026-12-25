import { useCallback, useLayoutEffect, useRef } from 'react'
import { useProfiles } from '../state/profiles'

/** A late completion must not publish an old profile's text in a global toast. */
export function useProfileFeedbackOwner(): () => () => boolean {
  const profiles = useProfiles()
  const current = useRef(profiles)
  current.current = profiles
  const mounted = useRef(true)
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  return useCallback(() => {
    const owner = current.current
    const profileId = owner.activeProfile.id
    const createdAt = owner.activeProfile.createdAt
    const snapshot = owner.getProfileOwnershipSnapshot()
    const admitted = mounted.current && owner.isProfileOwnershipCurrent()
    return () => {
      if (!admitted || !mounted.current) return false
      const live = current.current
      const latest = live.getProfileOwnershipSnapshot()
      return live.isProfileOwnershipCurrent() && live.activeProfile.id === profileId && live.activeProfile.createdAt === createdAt
        && (snapshot === null ? latest === null : latest !== null && snapshot.epoch === latest.epoch && snapshot.profileId === latest.profileId)
    }
  }, [])
}
