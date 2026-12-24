import type { AudioTrackState } from '../state/mediaLibrary'

export type QueueMove = -1 | 1
export interface StoredAudioQueueTrack extends AudioTrackState {
  _kinoraQueueRevision?: string
}

export interface AudioQueueOrder {
  revision: string
  slots: string
}

const REVISION = /^[0-9a-f]{32}$/
const MAX_SLOTS = 10_000

export const isAudioQueueRevision = (value: unknown): value is string => typeof value === 'string' && REVISION.test(value)

export function newAudioQueueRevision(): string | undefined {
  try {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
  } catch { return undefined }
}

export function moveAudioQueueOccurrence(
  queue: AudioTrackState[], position: number, direction: QueueMove,
): AudioTrackState[] {
  const destination = position + direction
  if (!Number.isSafeInteger(position) || (direction !== -1 && direction !== 1) ||
      position < 0 || position >= queue.length || destination < 0 || destination >= queue.length) return queue
  const next = [...queue]
  const [track] = next.splice(position, 1)
  next.splice(destination, 0, track!)
  return next
}

export function prepareAudioQueueOrder(queue: AudioTrackState[], revision?: string): {
  ordinary: StoredAudioQueueTrack[]
  layout: AudioQueueOrder | null
} {
  const ordinary = queue.filter((track) => track.mediaType !== 'podcast')
  if (!isAudioQueueRevision(revision) || ordinary.length === 0 || ordinary.length === queue.length || queue.length > MAX_SLOTS) {
    return { ordinary, layout: null }
  }
  return {
    ordinary: ordinary.map((track) => ({ ...track, _kinoraQueueRevision: revision })),
    layout: { revision, slots: queue.map((track) => track.mediaType === 'podcast' ? 'p' : 'a').join('') },
  }
}

export function parseAudioQueueOrder(raw: string | null): AudioQueueOrder | null {
  if (raw === null || raw.length > MAX_SLOTS + 120) return null
  try {
    const value = JSON.parse(raw) as Partial<AudioQueueOrder> | null
    if (!value || !isAudioQueueRevision(value.revision) || typeof value.slots !== 'string' ||
        value.slots.length > MAX_SLOTS || !/^[ap]+$/.test(value.slots) ||
        !value.slots.includes('a') || !value.slots.includes('p')) return null
    return { revision: value.revision, slots: value.slots }
  } catch { return null }
}

function matchingOrdinaryRevision(ordinary: StoredAudioQueueTrack[], layout: AudioQueueOrder): boolean {
  const count = layout.slots.split('a').length - 1
  return ordinary.length > 0 && ordinary.length === count &&
    ordinary.every((track) => track?._kinoraQueueRevision === layout.revision && track.mediaType !== 'podcast')
}

/** Publish order metadata only after the same opaque revision is confirmed in both stores. */
export function publishAudioQueueOrder(storage: Pick<Storage, 'getItem' | 'setItem'>, ordinaryKey: string,
  layoutKey: string, layout: AudioQueueOrder, podcastRevision: string | null): boolean {
  if (podcastRevision !== layout.revision) return false
  try {
    const ordinary: unknown = JSON.parse(storage.getItem(ordinaryKey) ?? 'null')
    if (!Array.isArray(ordinary) || !matchingOrdinaryRevision(ordinary, layout)) return false
    const serialized = JSON.stringify(layout)
    storage.setItem(layoutKey, serialized)
    return storage.getItem(layoutKey) === serialized
  } catch { return false }
}

export function hasConfirmedAudioQueueOrder(ordinary: StoredAudioQueueTrack[], podcast: AudioTrackState[], podcastRevision: string | null, layout: AudioQueueOrder | null): boolean {
  return Boolean(layout && layout.revision === podcastRevision && matchingOrdinaryRevision(ordinary, layout) &&
    layout.slots.length === ordinary.length + podcast.length)
}

export function restoreAudioQueueOrder(
  ordinary: StoredAudioQueueTrack[], podcast: AudioTrackState[], podcastRevision: string | null, layout: AudioQueueOrder | null,
): AudioTrackState[] {
  const tracks = ordinary.map(({ _kinoraQueueRevision: _revision, ...track }) => track)
  if (!layout || layout.revision !== podcastRevision || !matchingOrdinaryRevision(ordinary, layout) ||
      layout.slots.length !== tracks.length + podcast.length) return [...tracks, ...podcast]
  let a = 0
  let p = 0
  return Array.from(layout.slots, (slot) => slot === 'p' ? podcast[p++]! : tracks[a++]!)
}
