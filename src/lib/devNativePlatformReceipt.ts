// A bounded development-only observation seam. The caller opts in only in
// the disposable Vite native smoke build; no command, args or receipt can
// be injected and ordinary/production code never installs its control.
type ExpectedMode = 'standalone' | 'client'
type ProbeState = 'armed' | 'held' | 'released' | 'cancelled' | 'expired' | 'mismatch'
type QuietModeReceipt = {
  mode: unknown
  serverUrl?: unknown
  isServerActive: unknown
  trustedDevicesCount: unknown
  activeConnections: unknown
}
type Ticket = {
  id: number
  expected: ExpectedMode
  state: ProbeState
  timer: ReturnType<typeof setTimeout>
  promise: Promise<void>
  resolve: () => void
}

export function createDevNativePlatformReceiptProbe(enabled: boolean) {
  if (!enabled) return null
  let serial = 0
  let ticket: Ticket | null = null
  const pending = (value: Ticket) => value.state === 'armed' || value.state === 'held'
  const retire = (value: Ticket, state: Exclude<ProbeState, 'armed' | 'held'>) => {
    if (ticket !== value || !pending(value)) return false
    value.state = state
    clearTimeout(value.timer)
    value.resolve()
    return true
  }

  const control = Object.freeze({
    arm(expected: ExpectedMode): number | null {
      if ((expected !== 'standalone' && expected !== 'client') || (ticket && pending(ticket))) return null
      let resolve!: () => void
      const promise = new Promise<void>(complete => { resolve = complete })
      const next: Ticket = {
        id: ++serial, expected, state: 'armed', promise, resolve,
        timer: setTimeout(() => { retire(next, 'expired') }, 20_000),
      }
      ticket = next
      return next.id
    },
    status(id: number) {
      return ticket?.id === id ? {id: ticket.id, expected: ticket.expected, state: ticket.state} : null
    },
    release(id: number): boolean {
      return ticket?.id === id && ticket.state === 'held' ? retire(ticket, 'released') : false
    },
    cancel(id: number): boolean {
      return ticket?.id === id ? retire(ticket, 'cancelled') : false
    },
  })

  return {
    control,
    async hold<T extends QuietModeReceipt>(receipt: T): Promise<T> {
      const current = ticket
      if (!current || current.state !== 'armed') return receipt
      if (receipt?.mode !== current.expected || receipt.serverUrl !== null || receipt.isServerActive !== false ||
          receipt.trustedDevicesCount !== 0 || receipt.activeConnections !== 0) {
        retire(current, 'mismatch')
        return receipt
      }
      current.state = 'held'
      await current.promise
      return receipt
    },
  }
}
