// Unit-test-only deterministic Web Locks adapter. Real browser/native
// contention must be verified separately; this is not a production fallback.
if (typeof navigator !== 'undefined' && !navigator.locks) {
  const held = new Set<string>()
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    async request<T>(name: string, _options: unknown, callback: (lock: object | null) => T | PromiseLike<T>) {
      if (held.has(name)) return await callback(null)
      held.add(name)
      try { return await callback({ name }) }
      finally { held.delete(name) }
    },
  } })
}
