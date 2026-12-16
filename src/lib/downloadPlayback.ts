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


// Linux's WebKit media loader won’t decode our private URI scheme directly. Keep the
// bridge specific to locally saved WAV and limit memory even when HTTP metadata lies.
const MAX_SAVED_WAV_PLAYBACK_BYTES = 32 * 1024 * 1024

type SavedWavIdentity = Pick<AudioTrackState, 'id' | 'mediaType' | 'streamUrl'>

export function isNativeSavedWav(track: SavedWavIdentity): boolean {
  const id = /^download:(dl-[a-f0-9]{12})$/.exec(track.id)?.[1]
  return track.mediaType === 'stream' && Boolean(id)
    && track.streamUrl === `kstream://localhost/downloads/${id}/video.wav`
}

export class SavedWavOpenError extends Error {}
const savedWavReadFailure = () => new SavedWavOpenError('Could not open this saved audio file. Check that the download is still available, then try again.')

export async function readNativeSavedWav(
  track: SavedWavIdentity,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<Blob> {
  if (!isNativeSavedWav(track)) throw savedWavReadFailure()
  const checkAbort = () => {
    if (signal.aborted) throw savedWavReadFailure()
  }
  const getLength = (response: Response): number | null => {
    const value = response.headers.get('content-length')
    if (!value || !/^[1-9][0-9]*$/.test(value)) return null
    const length = Number(value)
    return Number.isSafeInteger(length) && length >= 44 ? length : null
  }
  const wavResponse = (response: Response) => response.status === 200
    && response.headers.get('content-type')?.trim().toLowerCase() === 'audio/wav'
  const options = { cache: 'no-store', redirect: 'error', signal } as const
  checkAbort()
  try {
    const head = await request(track.streamUrl, { ...options, method: 'HEAD' })
    checkAbort()
    const length = getLength(head)
    if (!wavResponse(head) || length === null) throw savedWavReadFailure()
    if (length > MAX_SAVED_WAV_PLAYBACK_BYTES) {
      throw new SavedWavOpenError('This saved WAV is too large for the current player. Your download is still intact.')
    }
    const response = await request(track.streamUrl, options)
    if (!wavResponse(response) || getLength(response) !== length || !response.body || signal.aborted) {
      void response.body?.cancel().catch(() => {})
      throw savedWavReadFailure()
    }

    const reader = response.body.getReader()
    const abortRead = () => void reader.cancel().catch(() => {})
    signal.addEventListener('abort', abortRead, { once: true })
    let offset = 0
    let fullyRead = false
    try {
      const bytes = new Uint8Array(length)
      while (true) {
        checkAbort()
        const { done, value } = await reader.read()
        checkAbort()
        if (done) break
        if (value.byteLength > length - offset) throw savedWavReadFailure()
        bytes.set(value, offset)
        offset += value.byteLength
      }
      if (offset !== length) throw savedWavReadFailure()
      fullyRead = true
      return new Blob([bytes.buffer], { type: 'audio/wav' })
    } finally {
      signal.removeEventListener('abort', abortRead)
      if (!fullyRead) abortRead()
      reader.releaseLock()
    }
  } catch (error) {
    if (error instanceof SavedWavOpenError) throw error
    throw savedWavReadFailure()
  }
}
