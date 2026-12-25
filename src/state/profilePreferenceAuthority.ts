import { useLayoutEffect, useSyncExternalStore } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { openPreferenceWriteSession, type PreferenceLockManager, type PreferenceWriteSession, type ReservedPreferenceMutationLease } from './preferenceWriteAuthority'

type Status = 'pending' | 'ready' | 'unavailable'
let status: Status = 'pending'
let session: PreferenceWriteSession | null = null
let pending = false
let retainers = 0
let lifecycle = 0
const listeners = new Set<() => void>()
const reservations = new WeakSet<ReservedPreferenceMutationLease>()
let nativeHeld = false

// Native has a capability-scoped main window and process-lifetime OS lock.
// Browser windows instead share the origin's Web Locks. The same-realm lease
// coordinates multiple mounted consumers and all restore/delete/reset work.
const nativeManager: PreferenceLockManager = {
  async request(name, options, callback) {
    if (nativeHeld) return await callback(null)
    nativeHeld = true
    try {
      if (await invoke<boolean>('admit_profile_preference_writer') !== true) return await callback(null)
      return await callback({ name, mode: options.mode })
    } finally { nativeHeld = false }
  },
}
function lockManager(): PreferenceLockManager | null {
  // Unit harnesses use injected browser locks; the production build cannot
  // select that path based on runtime flags.
  if (import.meta.env.MODE !== 'test' && isTauri()) return nativeManager
  return typeof navigator === 'undefined' || !navigator.locks ? null : navigator.locks as unknown as PreferenceLockManager
}
function publish(next: Status) {
  if (status === next) return
  status = next
  for (const listener of listeners) listener()
}
function start() {
  if (retainers === 0 || pending || session) return
  pending = true
  const generation = lifecycle
  publish('pending')
  let manager: PreferenceLockManager | null = null
  try { manager = lockManager() } catch { /* Explicitly unavailable. */ }
  void openPreferenceWriteSession(manager).then(acquired => {
    pending = false
    if (generation !== lifecycle || retainers === 0) {
      if (acquired) {
        pending = true
        acquired.close()
        void acquired.whenReleased().then(() => { pending = false; if (retainers) start() })
      } else if (retainers) start()
      return
    }
    session = acquired
    publish(acquired ? 'ready' : 'unavailable')
  })
}
function retain() {
  retainers++
  start()
  let released = false
  return () => {
    if (released) return
    released = true
    if (--retainers === 0) {
      lifecycle++
      const old = session
      session = null
      if (old) {
        pending = true
        old.close()
        void old.whenReleased().then(() => { pending = false; if (retainers) start() })
      }
      publish('pending')
    }
  }
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const getStatus = () => status
export function useProfilePreferenceAuthority(): Status {
  const state = useSyncExternalStore(subscribe, getStatus, getStatus)
  useLayoutEffect(retain, [])
  return state
}
export function retryProfilePreferenceAuthority(): void { start() }
export function reserveProfilePreferenceMutation(): ReservedPreferenceMutationLease | null {
  const reserved = session?.reserve() ?? null
  if (!reserved) { start(); return null }
  let release = false
  const owned: ReservedPreferenceMutationLease = {
    isHeld: () => !release && reserved.isHeld(),
    release: () => {
      if (release) return
      release = true
      reservations.delete(owned)
      reserved.release()
    },
  }
  reservations.add(owned)
  return owned
}
export function ownsProfilePreferenceMutation(lease: ReservedPreferenceMutationLease | undefined): boolean {
  return Boolean(lease && reservations.has(lease) && lease.isHeld())
}
export function withProfilePreferenceMutation<T>(action: (lease: ReservedPreferenceMutationLease) => T, unavailable: T,
  existing?: ReservedPreferenceMutationLease): T {
  if (existing) return ownsProfilePreferenceMutation(existing) ? action(existing) : unavailable
  const lease = reserveProfilePreferenceMutation()
  if (!lease) return unavailable
  try { return action(lease) } finally { lease.release() }
}
