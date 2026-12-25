// A cooperating writer authority for Kinora's profile preference storage.
// All same-origin canonical/alias writes, imports, deletions and resets must
// acquire this authority. This is not a CAS for non-cooperating writers or a
// native cross-process storage lock. Do not install a localStorage fallback.
export const preferenceWriteLockName = 'kinora.profile-preferences.writer.v1'

export interface PreferenceLockManager {
  request<T>(name: string, options: { mode: 'exclusive'; ifAvailable: true },
    callback: (lock: object | null) => T | PromiseLike<T>): Promise<T>
}

export type PreferenceWriteResult<T> = { status: 'accepted'; value: T } | { status: 'unavailable' }
export interface PreferenceMutationLease {
  /** Retained during a closing session's in-flight transaction, including recovery. */
  isHeld(): boolean
}

export interface ReservedPreferenceMutationLease extends PreferenceMutationLease { release(): void }

export interface PreferenceWriteSession {
  isAvailable(): boolean
  reserve(): ReservedPreferenceMutationLease | null
  whenReleased(): Promise<void>
  /** Synchronous ordinary owner mutation. Callback must not schedule deferred writes. */
  run<T>(action: (lease: PreferenceMutationLease) => T): PreferenceWriteResult<T>
  /** Backup/import/delete/reset holds the same exclusive lease until all work returns. */
  runExclusive<T>(action: (lease: PreferenceMutationLease) => Promise<T>): Promise<PreferenceWriteResult<T>>
  /** Immediately stops new writes. In-flight work retains the lock until settled. */
  close(): void
}

export function openPreferenceWriteSession(manager: PreferenceLockManager | null | undefined): Promise<PreferenceWriteSession | null> {
  if (!manager) return Promise.resolve(null)
  return new Promise(resolve => {
    let admitted = false
    let open = false
    let held = false
    let busy = false
    let released = false
    let finishLock: (() => void) | undefined
    let finishRelease!: () => void
    const releaseReceipt = new Promise<void>(done => { finishRelease = done })
    const releaseIfIdle = () => {
      if (open || busy || released) return
      released = true
      held = false
      finishLock?.()
    }
    const begin = (): PreferenceMutationLease | null => {
      if (!open || !held || busy) return null
      busy = true
      let current = true
      const lease = { isHeld: () => current && held }
      activeLeaseEnd = () => { current = false; busy = false; releaseIfIdle() }
      return lease
    }
    let activeLeaseEnd: (() => void) | undefined
    const end = () => { const finish = activeLeaseEnd; activeLeaseEnd = undefined; finish?.() }
    const session: PreferenceWriteSession = {
      isAvailable: () => open && held && !busy,
      whenReleased: () => releaseReceipt,
      reserve: () => {
        const lease = begin()
        if (!lease) return null
        let done = false
        return { isHeld: lease.isHeld, release: () => { if (!done) { done = true; end() } } }
      },
      run: action => {
        const lease = begin()
        if (!lease) return { status: 'unavailable' }
        try { return { status: 'accepted', value: action(lease) } }
        finally { end() }
      },
      runExclusive: async action => {
        const lease = begin()
        if (!lease) return { status: 'unavailable' }
        try { return { status: 'accepted', value: await action(lease) } }
        finally { end() }
      },
      close: () => { open = false; releaseIfIdle() },
    }
    try {
      void manager.request(preferenceWriteLockName, { mode: 'exclusive', ifAvailable: true }, lock => {
        if (!lock) { resolve(null); return }
        admitted = true
        open = held = true
        return new Promise<void>(done => {
          finishLock = done
          resolve(session)
        })
      }).then(() => { finishRelease() }).catch(() => {
        // Browser rejection/loss is never treated as permission to write.
        open = held = false
        finishRelease()
        if (!admitted) resolve(null)
      })
    } catch { resolve(null) }
  })
}
