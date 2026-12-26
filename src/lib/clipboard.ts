/** One actual host clipboard/share operation per renderer. No payload is
 * retained in this admission slot and no timeout can invent host cancellation.
 * Other documents/processes and OS-level writes are outside its authority.
 */
export interface ClipboardHostLease {
  readonly token: symbol
  readonly kind: 'copy' | 'share'
}
let flight: ClipboardHostLease | null = null
let writing = false
let used = false
const listeners = new Set<() => void>()
function publish(next: ClipboardHostLease | null) {
  flight = next
  for (const listener of listeners) listener()
}
export function getClipboardHostFlight() { return flight }
export function subscribeClipboardHost(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function tryAcquireClipboardHost(kind: ClipboardHostLease['kind']): ClipboardHostLease | null {
  if (flight) return null
  const lease = Object.freeze({token:Symbol(kind),kind})
  used = false
  publish(lease)
  return lease
}
export function releaseClipboardHost(lease: ClipboardHostLease) {
  if (flight === lease && !writing) publish(null)
}

export async function writeClipboardText(text: string, admitted?: ClipboardHostLease): Promise<boolean> {
  const lease = admitted ?? tryAcquireClipboardHost('copy')
  if (!lease || lease !== flight || lease.kind !== 'copy' || used || writing) return false
  used = true
  writing = true
  try {
    if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') return false
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  } finally {
    writing = false
    if (!admitted) releaseClipboardHost(lease)
  }
}

export async function readClipboardText(): Promise<string | null> {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.clipboard?.readText !== 'function') return null
    return await navigator.clipboard.readText()
  } catch {
    return null
  }
}
