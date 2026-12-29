import type { Channel, StreamVariant } from '../data/types'
import type { PlaylistSource } from '../state/playlists'
import { parseOwnedStalkerItemAddress, parseOwnedStalkerStreamUrl } from './native'

export type StalkerLiveTune = { state: 'ordinary' } | { state: 'refused' } |
  { state: 'waiting' | 'ready'; identity: string; publication?: number }

export function currentStalkerLiveStream(url: string, publication: (owner: string) => number | null): boolean {
  if (!url.startsWith('stalker-owned:')) return true
  const selected = parseOwnedStalkerStreamUrl(url)
  return Boolean(selected && selected.role === 'live' && publication(selected.ownerId) === selected.publication)
}

/** A cold restored Stalker channel has its exact owner-qualified guide ID,
 * but no admitted stream URL. Never fall through to another source's stream. */
export function assessStalkerLiveTune(
  channel: Channel, chosen: StreamVariant | undefined, sources: readonly PlaylistSource[],
  publication: (owner: string) => number | null,
): StalkerLiveTune {
  const owner = chosen?.sourceId ?? channel.sourceId
  const source = sources.find(row => row.id === owner)
  const typed = chosen?.streamUrl?.startsWith('stalker-owned:')
  const channelOwned = sources.some(row => row.id === channel.sourceId && row.label === 'Stalker Portal')
  if (source?.label !== 'Stalker Portal' && !typed && !channelOwned) return { state: 'ordinary' }
  if (!owner || !source || source.label !== 'Stalker Portal' || !chosen || chosen.sourceId !== owner) return { state: 'refused' }
  const rows = source.channels.filter(row => row.id === chosen.channelId)
  const row = rows.length === 1 ? rows[0] : undefined
  const prefix = `stalker:${owner}/`
  if (!row?.tvgId?.startsWith(prefix)) return { state: 'refused' }
  const address = `stalker-owned://${owner}/live/${row.tvgId.slice(prefix.length)}`
  const ref = parseOwnedStalkerItemAddress(address)
  if (!ref || ref.ownerId !== owner || ref.role !== 'live' || row.sourceId !== owner) return { state: 'refused' }
  // Added timestamp distinguishes a removed then newly added source with identical metadata.
  const identity = JSON.stringify([owner, source.addedAt, ref.itemId, chosen.channelId])
  if (!chosen.streamUrl && !row.streamUrl) return source.status === 'saved' || source.status === 'importing'
    ? { state: 'waiting', identity } : { state: 'refused' }
  const selected = parseOwnedStalkerStreamUrl(chosen.streamUrl ?? '')
  if (!selected || selected.ownerId !== owner || selected.role !== 'live' || selected.itemId !== ref.itemId || row.streamUrl !== chosen.streamUrl || source.stalkerPublication !== selected.publication) return { state: 'refused' }
  const current = publication(owner)
  // React commits the exact row just before its matching publication notification.
  if (current === null || current < selected.publication) return source.status === 'parsed' || source.status === 'importing'
    ? { state: 'waiting', identity, publication:selected.publication } : { state: 'refused' }
  if (current !== selected.publication) return { state: 'refused' }
  return { state: 'ready', identity, publication:selected.publication }
}
