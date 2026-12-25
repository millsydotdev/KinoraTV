import { fetchFeedXml } from './native'
import { isAudioEnclosure } from './podcast/parser'
import type { AudioTrackState } from '../state/mediaLibrary'

export interface AudiobookChapter {
  id: string
  title: string
  url: string
}

export interface FeedAudiobook {
  id: string
  feedUrl: string
  title: string
  author?: string
  narrator?: string
  artworkUrl?: string
  chapters: AudiobookChapter[]
}

export const MAX_FEED_BOOKS = 24
const MAX_CHAPTERS = 150
const KEY = /^ab-[0-9a-f]{64}$/

export const feedAudiobookKey = (profileId: string) => `kinora.feed_audiobooks.v1.${profileId}`
const supportedUrl = (raw?: string, base?: string): string | null => {
  try {
    if (!raw?.trim() || raw.length > 2048) return null
    const url = new URL(raw.trim(), base)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
    url.hash = ''
    return url.href
  } catch { return null }
}
const children = (node: Element | undefined, name: string) =>
  Array.from(node?.children ?? []).filter((child) => child.localName.toLowerCase() === name)
const field = (node: Element | undefined, name: string) => children(node, name)[0]?.textContent?.trim()
const dryText = (value?: string) => value?.replace(/\s+/g, ' ').trim().slice(0, 220) || undefined

async function stableKey(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return 'ab-' + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function parseAudiobookFeed(raw: string, address: string): Promise<FeedAudiobook> {
  const feedUrl = supportedUrl(address)
  if (!feedUrl || !raw.trim() || raw.length > 8 * 1024 * 1024 || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(raw)) {
    throw new Error('Could not read a supported public audiobook RSS or Atom feed.')
  }
  const doc = new DOMParser().parseFromString(raw, 'application/xml')
  const element = doc.documentElement
  const kind = element.localName.toLowerCase()
  const container = kind === 'feed' ? element : kind === 'rss' ? children(element, 'channel')[0] : undefined
  const title = dryText(field(container, 'title'))
  if (!title || doc.querySelector('parsererror')) throw new Error('The feed did not provide a readable audiobook title.')
  const list = children(container, kind === 'feed' ? 'entry' : 'item')
  if (list.length > MAX_CHAPTERS) throw new Error('This feed exceeds the 150-entry limit. Choose a feed for one audiobook.')
  const seenIds = new Set<string>()
  const seenLinks = new Set<string>()
  const ordered: Array<{ guid: string; title: string; url: string; number: number }> = []
  for (const entry of list) {
    const chapterTitle = dryText(field(entry, 'title'))
    if (!chapterTitle) continue
    const enclosure = (kind === 'feed' ? children(entry, 'link').filter((item) => item.getAttribute('rel') === 'enclosure') : children(entry, 'enclosure'))
      .map((item) => ({
        url: supportedUrl(item.getAttribute(kind === 'feed' ? 'href' : 'url') ?? undefined, feedUrl),
        type: item.getAttribute('type') || '',
      }))
      .find((item) => item.url && isAudioEnclosure(item.type, item.url))
    if (!enclosure?.url) continue
    const guid = field(entry, kind === 'feed' ? 'id' : 'guid') || enclosure.url
    if (seenIds.has(guid) || seenLinks.has(enclosure.url)) continue
    seenIds.add(guid)
    seenLinks.add(enclosure.url)
    const number = Number(field(entry, 'episode') ?? field(entry, 'chapter') ?? NaN)
    ordered.push({ guid, title: chapterTitle, url: enclosure.url, number })
  }
  if (!ordered.length) throw new Error('No titled, playable audio enclosures were found. Choose a feed for one audiobook.')
  if (ordered.every(({ number }) => Number.isSafeInteger(number) && number > 0) && new Set(ordered.map(({ number }) => number)).size === ordered.length) {
    ordered.sort((a, b) => a.number - b.number)
  }
  const id = await stableKey(feedUrl)
  const chapters = await Promise.all(ordered.map(async ({ guid, title: chapterTitle, url }) => ({
    id: await stableKey(JSON.stringify([id, guid])), title: chapterTitle, url,
  })))
  return {
    id, feedUrl, title, chapters,
    author: dryText(field(container, 'creator') || field(children(container, 'author')[0], 'name') || field(container, 'author')),
    narrator: dryText(field(container, 'narrator')),
    artworkUrl: (kind === 'feed'
      ? supportedUrl(field(container, 'logo'), feedUrl)
      : children(container, 'image').map((image) =>
        supportedUrl(image.getAttribute('href') ?? field(image, 'url'), feedUrl)).find(Boolean)) || undefined,
  }
}

export async function fetchFeedAudiobook(address: string): Promise<FeedAudiobook> {
  const url = supportedUrl(address)
  if (!url) throw new Error('Enter a public HTTP or HTTPS feed address without credentials.')
  const text = await fetchFeedXml(url, 'application/rss+xml, application/atom+xml, application/xml, text/xml')
  if (!text) throw new Error('Could not reach this audiobook feed. Check the address and try again.')
  return parseAudiobookFeed(text, url)
}

export function loadFeedAudiobooks(storage: Pick<Storage, 'getItem'>, profileId: string): FeedAudiobook[] {
  const raw = storage.getItem(feedAudiobookKey(profileId))
  if (raw === null) return []
  const stored: unknown = JSON.parse(raw)
  if (!Array.isArray(stored) || stored.length > MAX_FEED_BOOKS) {
    throw new Error('Could not read the saved audiobooks.')
  }
  const ids=new Set<string>(),urls=new Set<string>()
  return stored.map((book): FeedAudiobook => {
    if (!book || !KEY.test(book.id) || !supportedUrl(book.feedUrl) || typeof book.title !== 'string' ||
      (book.author !== undefined && typeof book.author !== 'string') || (book.narrator !== undefined && typeof book.narrator !== 'string') ||
      !Array.isArray(book.chapters) || !book.chapters.length || book.chapters.length > MAX_CHAPTERS ||
      book.chapters.some((chapter: AudiobookChapter) => !chapter || !KEY.test(chapter.id) || typeof chapter.title !== 'string' || !supportedUrl(chapter.url))) {
      throw new Error('Could not read the saved audiobooks.')
    }
    const feedUrl=supportedUrl(book.feedUrl)!
    const chapterIds=new Set<string>(),chapterUrls=new Set<string>()
    if(ids.has(book.id)||urls.has(feedUrl)||book.chapters.some((chapter:AudiobookChapter)=>{
      const url=supportedUrl(chapter.url)!
      if(chapterIds.has(chapter.id)||chapterUrls.has(url))return true
      chapterIds.add(chapter.id);chapterUrls.add(url);return false
    }))throw new Error('Could not read the saved audiobooks.')
    ids.add(book.id);urls.add(feedUrl)
    // Historical records can contain valid but noncanonical HTTP(S) artwork.
    // Return the exact same guarded, normalized URL both shelf and Search
    // consume; never rewrite stored bytes merely by loading the shelf.
    const artworkUrl = book.artworkUrl === undefined ? undefined : supportedUrl(book.artworkUrl)
    if (artworkUrl === null) throw new Error('Could not read the saved audiobooks.')
    return artworkUrl === book.artworkUrl ? book : { ...book, artworkUrl }
  })
}

export function saveFeedAudiobooks(storage: Pick<Storage, 'setItem'>, profileId: string, books: FeedAudiobook[]) {
  storage.setItem(feedAudiobookKey(profileId), JSON.stringify(books))
}

export type FeedAudiobookReceipt={status:'ready';raw:string|null;books:FeedAudiobook[]}|{status:'unavailable'}
export const FEED_AUDIOBOOK_CHANGED='kinora:feed-audiobook-sources-changed'
export function readFeedAudiobookReceipt(storage:Pick<Storage,'getItem'>,profileId:string):FeedAudiobookReceipt{
  try{
    const raw=storage.getItem(feedAudiobookKey(profileId))
    const books=loadFeedAudiobooks({getItem:()=>raw},profileId)
    return {status:'ready',raw,books}
  }catch{return {status:'unavailable'}}
}
/** Checked local profile shelf replacement. Refuse stale snapshot and never write after a retired owner. */
export function replaceFeedAudiobooks(storage:Pick<Storage,'getItem'|'setItem'>,profileId:string,expected:FeedAudiobookReceipt,books:FeedAudiobook[],owns:()=>boolean):'saved'|'stale'|'unconfirmed'{
  if(expected.status!=='ready'||!owns())return 'stale'
  try{
    const key=feedAudiobookKey(profileId),raw=JSON.stringify(books)
    loadFeedAudiobooks({getItem:()=>raw},profileId)
    if(storage.getItem(key)!==expected.raw||!owns())return 'stale'
    storage.setItem(key,raw)
    return storage.getItem(key)===raw&&owns()?'saved':'unconfirmed'
  }catch{return 'unconfirmed'}
}
/** Changing an enclosure under an existing GUID would silently reassign old progress to a different recording. */
export function checkedFeedRefresh(previous:FeedAudiobook,current:FeedAudiobook):FeedAudiobook{
  if(previous.id!==current.id||supportedUrl(previous.feedUrl)!==current.feedUrl)throw new Error('The returned feed does not match the saved audiobook source.')
  const previousById=new Map(previous.chapters.map(chapter=>[chapter.id,chapter]))
  for(const chapter of current.chapters){
    const old=previousById.get(chapter.id)
    if(old&&supportedUrl(old.url)!==chapter.url)throw new Error('A saved chapter now points to a different recording. The previous audiobook was kept; review the source before replacing it.')
  }
  return current
}

export function audiobookChapterTrack(book: FeedAudiobook, chapter: AudiobookChapter): AudioTrackState {
  return { id: chapter.id, name: chapter.title, provider: book.author || book.title, collectionTitle: book.title, artworkUrl: book.artworkUrl, mediaType: 'audiobook', streamUrl: chapter.url }
}

type SavedPosition = { updatedAt: string; isFinished: boolean; positionMs: number }
export function continueAudiobookIndex(book: FeedAudiobook, progress: (chapter: AudiobookChapter) => SavedPosition | null) {
  let latest: { index: number; value: SavedPosition } | undefined
  book.chapters.forEach((chapter, index) => {
    const value = progress(chapter)
    if (!value || (!value.isFinished && (!Number.isFinite(value.positionMs) || value.positionMs <= 0))) return
    if (!latest || latest.value.updatedAt <= value.updatedAt) latest = { index, value }
  })
  if (!latest) return 0
  if (!latest.value.isFinished) return latest.index
  return latest.index + 1 < book.chapters.length ? latest.index + 1 : 0
}
