export const MAX_AUDIOBOOK_BOOKMARKS = 300
export const MAX_AUDIOBOOK_BOOKMARK_LABEL = 80

export interface AudiobookBookmark {
  id: string
  trackId: string
  label: string
  positionMs: number
}

const keyFor = (profileId: string) => `kinora.audiobook_bookmarks.v1.${profileId}`
const labelFor = (text: string) => text.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_AUDIOBOOK_BOOKMARK_LABEL)

export function readAudiobookBookmarks(storage: Pick<Storage, 'getItem'>, profileId: string): AudiobookBookmark[] {
  const saved = storage.getItem(keyFor(profileId))
  if (saved === null) return []
  const data: unknown = JSON.parse(saved)
  const seen = new Set<string>()
  if (!Array.isArray(data) || data.length > MAX_AUDIOBOOK_BOOKMARKS ||
      data.some((item) => {
        if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 64 || seen.has(item.id) ||
            typeof item.trackId !== 'string' || !item.trackId || item.trackId.length > 512 ||
            typeof item.label !== 'string' || !labelFor(item.label) || item.label.length > MAX_AUDIOBOOK_BOOKMARK_LABEL ||
            !Number.isSafeInteger(item.positionMs) || item.positionMs < 0) return true
        seen.add(item.id)
        return false
      })) throw new Error('Saved audiobook bookmarks could not be read. They have not been changed.')
  return data as AudiobookBookmark[]
}

export function saveAudiobookBookmark(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  profileId: string,
  bookmark: AudiobookBookmark,
) {
  const previous = readAudiobookBookmarks(storage, profileId)
  const label = labelFor(bookmark.label)
  if (!label || !bookmark.trackId || bookmark.trackId.length > 512 ||
      !bookmark.id || bookmark.id.length > 64 || !Number.isSafeInteger(bookmark.positionMs) || bookmark.positionMs < 0) {
    throw new Error('Could not save that audiobook position.')
  }
  const next = [...previous.filter((item) => item.id !== bookmark.id), { ...bookmark, label }]
  if (next.length > MAX_AUDIOBOOK_BOOKMARKS) throw new Error('Bookmark limit reached. Remove one before adding another.')
  storage.setItem(keyFor(profileId), JSON.stringify(next))
  return next
}

export function removeAudiobookBookmark(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  profileId: string,
  trackId: string,
  id: string,
) {
  const next = readAudiobookBookmarks(storage, profileId).filter((item) => item.trackId !== trackId || item.id !== id)
  storage.setItem(keyFor(profileId), JSON.stringify(next))
  return next
}

export function isAudiobookPositionSeekable(media: Pick<HTMLMediaElement, 'duration' | 'seekable'>, seconds: number): boolean {
  if (!Number.isFinite(seconds) || seconds < 0 || !Number.isFinite(media.duration) || seconds >= media.duration) return false
  for (let index = 0; index < media.seekable.length; index += 1) {
    if (seconds >= media.seekable.start(index) && seconds < media.seekable.end(index)) return true
  }
  return false
}
