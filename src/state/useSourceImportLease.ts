import { useLayoutEffect, useRef } from 'react'

/** A single explicit import, scoped to this mounted view and exact live owner. */
export function useSourceImportLease(owner: object, canWrite: () => boolean, allowed: boolean) {
  const latest = useRef({ owner, allowed })
  latest.current = { owner, allowed }
  const mounted = useRef(false)
  const pending = useRef<{ owner: object; allowed: boolean } | null>(null)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; pending.current = null }
  }, [])
  useLayoutEffect(() => {
    // Bind the pending token to the immutable render owner, not just the
    // current permission predicate. This retires A on A→B and A→B→A even when
    // both owners are permitted to write.
    const active = pending.current
    if (active && (active.owner !== owner || active.allowed !== allowed || !allowed || !canWrite())) pending.current = null
  }, [owner, allowed, canWrite])
  return () => {
    if (!mounted.current || pending.current || !allowed || !canWrite()) return null
    const operation = { owner, allowed }
    pending.current = operation
    return {
      current: () => mounted.current && pending.current === operation && latest.current.owner === owner && latest.current.allowed === allowed && allowed && canWrite(),
      finish: () => {
        if (pending.current !== operation) return false
        pending.current = null
        return mounted.current
      },
    }
  }
}
