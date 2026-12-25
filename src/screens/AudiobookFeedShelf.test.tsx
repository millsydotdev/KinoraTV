// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseDownloadItem } from '../lib/native'
import { saveFeedAudiobooks, type FeedAudiobook } from '../lib/audiobookFeed'
import { saveAudiobookDownloadBinding } from '../lib/audiobookOffline'
import { AudiobookFeedShelf } from './AudiobookFeedShelf'

const { playAudioSequence, playAudio, toggleAudioPlay, getDownloads, startDownload } = vi.hoisted(() => ({
  playAudioSequence: vi.fn(), playAudio: vi.fn(), toggleAudioPlay: vi.fn(), getDownloads: vi.fn(), startDownload: vi.fn(),
}))

vi.mock('../lib/native', async (read) => ({
  ...await read<typeof import('../lib/native')>(), inNativeShell: () => true, getDownloads,
}))
vi.mock('../state/store', () => ({
  useStore: () => ({
    activeProfile: { id: 'listener' }, isKidsMode: false, mediaLibrary: { playAudioSequence, playAudio, toggleAudioPlay },
  }),
}))
vi.mock('../components/useTrackedDownloadAdmission', () => ({ useTrackedDownloadAdmission: () => startDownload }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const one = { id: 'ab-' + '1'.repeat(64), title: 'Slow chapter', url: 'https://owned-feed.invalid/first.mp3' }
const two = { id: 'ab-' + '2'.repeat(64), title: 'Selected chapter', url: 'https://owned-feed.invalid/second.mp3' }
const book: FeedAudiobook = { id: 'ab-' + 'a'.repeat(64), title: 'Authored Audiobook', feedUrl: 'https://owned-feed.invalid/book.xml', chapters: [one, two] }
const file = (id: string, url: string) => parseDownloadItem({ id, url, kind: 'audio', extension: 'mp3', status: 'completed', downloadedBytes: 512 })
const reply = () => new Response(null, { headers: { 'Content-Length': '512' } })

describe('Audiobook shelf playback ownership', () => {
  let host: HTMLDivElement
  let root: Root
  const action = (label: string) => [...host.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === label)
  const hit = async (label: string) => {
    expect(action(label)).toBeDefined()
    await act(async () => { action(label)!.click() })
  }
  beforeEach(async () => {
    localStorage.clear()
    playAudioSequence.mockReset()
    playAudio.mockReset()
    toggleAudioPlay.mockReset()
    startDownload.mockReset()
    saveFeedAudiobooks(localStorage, 'listener', [book])
    saveAudiobookDownloadBinding(localStorage, 'listener', one.id, 'owned-slow')
    saveAudiobookDownloadBinding(localStorage, 'listener', two.id, 'owned-selected')
    getDownloads.mockReset().mockResolvedValue([file('owned-slow', one.url), file('owned-selected', two.url)])
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => { root.render(<AudiobookFeedShelf requestedBookId={book.id} />) })
  })
  afterEach(async () => {
    await act(async () => { root.unmount() })
    host.remove()
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  it.each(['online', 'saved'])('does not start a slow saved chapter after choosing a newer %s chapter in the same book', async (newer) => {
    let release!: (response: Response) => void
    const fetch = vi.fn((url: string) => url.includes('owned-slow') ?
      new Promise<Response>((resolve) => { release = resolve }) : Promise.resolve(reply()))
    vi.stubGlobal('fetch', fetch)
    await hit('Play saved Slow chapter')
    expect(fetch).toHaveBeenNthCalledWith(1, 'kstream://localhost/downloads/owned-slow/video.mp3', { method: 'HEAD', cache: 'no-store' })
    await hit(newer === 'online' ? 'Play Selected chapter' : 'Play saved Selected chapter')
    if (newer === 'online') expect(playAudioSequence.mock.calls[0]?.[0][0].id).toBe(two.id)
    else expect(playAudio.mock.calls[0]?.[0].id).toBe(two.id)
    await act(async () => { release(reply()) })
    expect(playAudio.mock.calls.map(([track]) => track.id)).toEqual(newer === 'online' ? [] : [two.id])
    expect(loadBindings()).toEqual({ [one.id]: 'owned-slow', [two.id]: 'owned-selected' })
  })

  it.each([
    ['Cancellation cleanup is pending. Saved progress may remain; retry cleanup.', 'Cleanup pending'],
    ['Download removal is pending. Saved data may remain; retry Delete.', 'Removal pending'],
  ])('keeps the exact chapter bound until checked cleanup: %s', async (errorMessage, label) => {
    const pending = parseDownloadItem({ id: 'owned-slow', url: one.url, kind: 'audio', extension: 'mp3',
      status: 'cancelled', errorMessage, downloadedBytes: 32, totalBytes: 80, filePath: '/authored/partial.mp3' })
    getDownloads.mockResolvedValue([pending, file('owned-selected', two.url)])
    const select = host.querySelector('select')!
    for (const value of ['', book.id]) await act(async () => {
      select.value = value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(host.textContent).toContain(label)
    expect(action('Manage download for Slow chapter')).toBeDefined()
    expect(action('Check download for Slow chapter')).toBeDefined()
    expect(action('Save Slow chapter offline')).toBeUndefined()
    expect(startDownload).not.toHaveBeenCalled()
    expect(loadBindings()).toEqual({ [one.id]: 'owned-slow', [two.id]: 'owned-selected' })
    const cleared = parseDownloadItem({ id: 'owned-slow', url: one.url, kind: 'audio', extension: 'mp3',
      status: 'cancelled', errorMessage: null, downloadedBytes: 0, totalBytes: 0, filePath: null })
    getDownloads.mockResolvedValue([cleared, file('owned-selected', two.url)])
    await hit('Check download for Slow chapter')
    expect(action('Save Slow chapter offline')).toBeDefined()
    startDownload.mockResolvedValue(parseDownloadItem({ id: 'new-owned-download', url: one.url, kind: 'audio', extension: 'mp3', status: 'queued' }))
    await hit('Save Slow chapter offline')
    expect(startDownload).toHaveBeenCalledOnce()
    expect(startDownload).toHaveBeenCalledWith('provider-file', one.url, `${book.title} · ${one.title}`, 'audio', 'mp3')
    expect(loadBindings()).toEqual({ [one.id]: 'new-owned-download', [two.id]: 'owned-selected' })
  })

  it('retires a saved chapter when a new shelf selection leaves and returns to its book', async () => {
    let release!: (response: Response) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { release = resolve })))
    await hit('Play saved Slow chapter')
    const select = host.querySelector('select')!
    for (const value of ['', book.id]) await act(async () => {
      select.value = value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => { release(reply()) })
    expect(playAudio).not.toHaveBeenCalled()
    expect(loadBindings()[one.id]).toBe('owned-slow')
  })
})

const loadBindings = () => JSON.parse(localStorage.getItem('kinora.audiobook_offline_ids.v1.listener') ?? '{}')
