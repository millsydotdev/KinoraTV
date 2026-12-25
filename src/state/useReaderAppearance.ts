import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { isProfileStoreMutationAllowed, useProfiles } from './profiles'
import { DEFAULT_READER_PREFERENCES, readReaderPreferences, writeReaderPreferences, type ReaderPreferences, type ReaderPreferencesRead } from '../lib/readerPreferences'

const unavailable: ReaderPreferencesRead = { status: 'unavailable' }
const read = (profileId: string): ReaderPreferencesRead => {
  try { return readReaderPreferences(localStorage, profileId) } catch { return unavailable }
}

export function useReaderAppearance(profileId: string, isOpen: boolean) {
  const { getProfileOwnershipSnapshot, isProfileOwnershipCurrent } = useProfiles()
  const admitted = getProfileOwnershipSnapshot()
  // The standalone-reader fixture has no registry provider. The actual app
  // always has one; an invalid active provider refuses its ownership check.
  const standalone = admitted === null && profileId === 'default' && isProfileOwnershipCurrent()
  const owner = admitted?.profileId === profileId ? JSON.stringify(admitted) : standalone ? 'standalone:default' : null
  const sameOwner = useCallback(() => {
    const current = getProfileOwnershipSnapshot()
    return owner !== null && isProfileOwnershipCurrent() &&
      (standalone ? current === null : current?.profileId === profileId && JSON.stringify(current) === owner)
  }, [owner, standalone, profileId, getProfileOwnershipSnapshot, isProfileOwnershipCurrent])
  const ownerCurrent = () => sameOwner() && isProfileStoreMutationAllowed()
  const [state, setState] = useState(() => ({ owner, generation: 0, receipt: ownerCurrent() ? read(profileId) : unavailable, error: false }))
  const latest = useRef(state)
  const alive = useRef(false)
  const generation = useRef(0)
  const publish = (receipt: ReaderPreferencesRead, error = false, view = latest.current.generation) => {
    const next = { owner, generation: view, receipt, error }
    latest.current = next
    setState(next)
  }
  useLayoutEffect(() => {
    alive.current = true
    const view = ++generation.current
    publish(ownerCurrent() ? read(profileId) : unavailable, false, view)
    return () => { alive.current = false; generation.current += 1 }
  }, [owner, profileId, isOpen])

  // A previously captured control callback can outlive close/reopen even
  // while the profile owner and durable preference bytes remain identical.
  // Admit only callbacks belonging to this committed, currently open view.
  const viewCurrent = () => isOpen && alive.current && latest.current.owner === owner &&
    latest.current.generation === state.generation && generation.current === state.generation
  const canCommit = () => viewCurrent() && ownerCurrent()
  const reload = () => { if (canCommit()) publish(read(profileId)) }
  const commit = (update: (current: ReaderPreferences) => ReaderPreferences) => {
    const before = latest.current
    if (!viewCurrent() || !sameOwner() || before.error || before.receipt.status !== 'ready') return false
    if (!ownerCurrent()) { publish(before.receipt, true); return false }
    let next: ReaderPreferencesRead
    try { next = writeReaderPreferences(localStorage, profileId, before.receipt, update(before.receipt.value), canCommit) } catch { next = unavailable }
    if (!canCommit()) return false
    if (next.status !== 'ready') {
      publish(before.receipt, true)
      return false
    }
    publish(next)
    return true
  }
  const receipt = state.owner === owner && owner !== null ? state.receipt : unavailable
  const error = state.owner === owner && state.error
  return {
    appearance: receipt.status === 'ready' ? receipt.value : DEFAULT_READER_PREFERENCES,
    available: receipt.status === 'ready' && !error,
    error: error ? 'Reader appearance could not be saved or confirmed. The last confirmed appearance is shown. Reload appearance before trying again.'
      : receipt.status === 'unavailable' ? 'Reader appearance could not be read. Defaults are shown, not saved. Reload appearance to retry.' : null,
    commit, reload,
  }
}
