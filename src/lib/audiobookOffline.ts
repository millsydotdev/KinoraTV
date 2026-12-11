import type { AudiobookChapter } from './audiobookFeed'
import { getOfflinePlaybackUrl } from './downloader'
import type { DownloadItem } from './native'

export type AudiobookDownloadBindings = Readonly<Record<string, string>>
const chapterKey = /^ab-[0-9a-f]{64}$/
const downloadKey = /^[A-Za-z0-9_-]{1,64}$/
const profileKey = (profileId: string) => `kinora.audiobook_offline_ids.v1.${profileId}`
const MAX_BINDINGS = 24 * 150

/** Formats for which the existing native offline protocol sends a direct audio MIME type. */
export function audiobookOfflineExtension(address: string): 'mp3' | 'm4a' | null {
  try {
    const url = new URL(address)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
    const ext = /\.(mp3|m4a)$/i.exec(url.pathname)?.[1]?.toLowerCase()
    return ext === 'mp3' || ext === 'm4a' ? ext : null
  } catch {
    return null
  }
}

export function loadAudiobookDownloadBindings(storage: Pick<Storage, 'getItem'>, profileId: string): AudiobookDownloadBindings {
  const raw = storage.getItem(profileKey(profileId))
  if (raw === null) return {}
  if (raw.length > 512 * 1024) throw new Error('Saved audiobook links are not readable.')
  const saved: unknown = JSON.parse(raw)
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Saved audiobook links are not readable.')
  const records = Object.entries(saved)
  const seen = new Set<string>()
  if (records.length > MAX_BINDINGS || records.some(([chapterId, id]) => {
    if (!chapterKey.test(chapterId) || typeof id !== 'string' || !downloadKey.test(id) || seen.has(id)) return true
    seen.add(id)
    return false
  })) throw new Error('Saved audiobook links are not readable.')
  return Object.fromEntries(records)
}

export function saveAudiobookDownloadBinding(
  storage: Pick<Storage, 'getItem' | 'setItem'>, profileId: string, chapterId: string, id: string,
): AudiobookDownloadBindings {
  const current = loadAudiobookDownloadBindings(storage, profileId)
  if (!chapterKey.test(chapterId) || !downloadKey.test(id) ||
      (!current[chapterId] && Object.keys(current).length >= MAX_BINDINGS) ||
      Object.entries(current).some(([key, saved]) => key !== chapterId && saved === id)) {
    throw new Error('Could not link this saved audiobook chapter.')
  }
  const next = { ...current, [chapterId]: id }
  storage.setItem(profileKey(profileId), JSON.stringify(next))
  return next
}

export function exactAudiobookDownload(chapter: AudiobookChapter, id: string | undefined, items: readonly DownloadItem[]): DownloadItem | undefined {
  const expected = audiobookOfflineExtension(chapter.url)
  if (!id || !downloadKey.test(id) || !expected) return undefined
  return items.find((item) => item.id === id && item.url === chapter.url && item.kind === 'audio' &&
    item.extension.replace(/^\./, '').toLowerCase() === expected)
}

export function isCompleteAudiobookDownload(item: DownloadItem | undefined): item is DownloadItem & { status: 'completed' } {
  return !!item && item.status === 'completed' && Number.isSafeInteger(item.downloadedBytes) && item.downloadedBytes > 0
}

export async function openSavedAudiobookChapter(chapter: AudiobookChapter, id: string, items: readonly DownloadItem[]): Promise<string | null> {
  const item = exactAudiobookDownload(chapter, id, items)
  if (!isCompleteAudiobookDownload(item)) return null
  const url = getOfflinePlaybackUrl(item)
  try {
    // HEAD goes through Kinora's existing owned-download validation, without reading the recording.
    const reply = await fetch(url, { method: 'HEAD', cache: 'no-store' })
    return reply.ok && Number(reply.headers.get('Content-Length')) === item.downloadedBytes ? url : null
  } catch {
    return null
  }
}
