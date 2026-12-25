import { useLayoutEffect, useRef } from 'react'

/** A single explicit import, scoped to this mounted view and exact live owner. */
export function useSourceImportLease(owner: object, canWrite: () => boolean, allowed: boolean) {
  const latest = useRef({ owner, allowed })
  latest.current = { owner, allowed }
  const mounted = useRef(false)
  const pending = useRef<object | null>(null)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; pending.current = null }
  }, [])
  return () => {
    if (!mounted.current || pending.current || !allowed || !canWrite()) return null
    const operation = {}
    pending.current = operation
    return {
      current: () => mounted.current && pending.current === operation && latest.current.owner === owner && latest.current.allowed && canWrite(),
      finish: () => {
        if (pending.current !== operation) return false
        pending.current = null
        return mounted.current
      },
    }
  }
}
