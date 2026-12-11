import type { Resolved } from '../data/refs'
import type { AudioTrackState } from '../state/mediaLibrary'
import { getOfflinePlaybackUrl } from './downloader'
import type { DownloadItem } from './native'

type DownloadVideo = Extract<Resolved, { kind: 'movie' }>

export function parseSavedVideoRef(ref: string): { id: string; extension: string } | null {
  const result = /^download:([A-Za-z0-9_-]+)\/video\.([A-Za-z0-9]+)$/.exec(ref)
  return result ? { id: result[1]!, extension: result[2]!.toLowerCase() } : null
}

function storedExtension(item: DownloadItem): string {
  return item.extension.replace(/^\./, '').toLowerCase()
}

export function findSavedVideo(ref: string, items: readonly DownloadItem[]): DownloadItem | null {
  const identity = parseSavedVideoRef(ref)
  if (!identity) return null
  const item = items.find((candidate) => candidate.id === identity.id)
  return item && item.status === 'completed' && storedExtension(item) === identity.extension
    && (item.kind === 'movie' || item.kind === 'episode' || item.kind === 'video') ? item : null
}

export function describeSavedVideo(ref: string, item?: DownloadItem): DownloadVideo | undefined {
  const identity = parseSavedVideoRef(ref)
  if (!identity || (item && !findSavedVideo(ref, [item]))) return undefined
  const title = item?.title || 'Saved video'
  return {
    kind: 'movie',
    ref,
    title,
    meta: 'Offline playback',
    art: '',
    focus: 50,
    href: '/library',
    play: `/watch/${encodeURIComponent(ref)}`,
    // History can describe a saved reference, but only native metadata enables playback.
    streamUrl: item ? getOfflinePlaybackUrl(item) : null,
    item: { name: title, year: null, artworkKey: null, extension: identity.extension },
  }
}

export function offlineAudioTrack(item: DownloadItem): AudioTrackState | null {
  if (item.kind !== 'audio' || item.status !== 'completed'
    || !/^[A-Za-z0-9_-]+$/.test(item.id) || !/^[a-z0-9]+$/.test(storedExtension(item))) return null
  return {
    id: `download:${item.id}`,
    name: item.title || 'Saved audio',
    provider: 'Saved download',
    streamUrl: getOfflinePlaybackUrl(item),
    mediaType: 'stream',
  }
}
