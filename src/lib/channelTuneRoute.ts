import type { Channel } from '../data/types'

let pending: { token: string; resolve: () => Channel | undefined } | null = null

// History stores only the token. A reload or a later tune retires the old intent.
export function issueChannelTuneRoute(resolve: () => Channel | undefined): string {
  const channel = resolve()
  if (channel && pending?.resolve() === channel) return pending.token
  const token = crypto.randomUUID()
  pending = { token, resolve }
  return token
}

export function readChannelTuneRoute(token: string): (() => Channel | undefined) | undefined {
  const owner = pending
  if (!owner || owner.token !== token) return undefined
  return () => pending === owner ? owner.resolve() : undefined
}

export function retireChannelTuneRoute(token: string) {
  if (pending?.token === token) pending = null
}
