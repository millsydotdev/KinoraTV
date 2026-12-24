// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PodcastEpisode, PodcastSubscription } from '../lib/podcast'
import type { MediaResource } from '../data/personalLibrary'
import { PodcastFeedModal } from './PodcastFeedModal'

const { store, fetchPodcastFeed, getProgress, toast, saveSubscription, getSubscriptions, getEpisodes, startNativeDownload } = vi.hoisted(() => ({
  store: {
    activeProfile: { id: 'profile-1' },
    prefs: { demoMode: true },
    channelMode: 'demo',
    mediaLibrary: { playAudio: vi.fn(), addToQueue: vi.fn(), audioQueue: [], audioQueueStatus: 'idle' },
  },
  fetchPodcastFeed: vi.fn(),
  startNativeDownload: vi.fn(),
  getProgress: vi.fn((): { positionMs: number; isFinished: boolean } | null => null),
  toast: vi.fn(),
  saveSubscription: vi.fn(),
  getSubscriptions: vi.fn<() => PodcastSubscription[]>(),
  getEpisodes: vi.fn<() => PodcastEpisode[]>(),
}))

vi.mock('../state/store', () => ({ useStore: () => store }))
vi.mock('../lib/podcast', () => ({ fetchPodcastFeed }))
vi.mock('../state/podcastSubscriptions', () => ({
  getEpisodePlaybackProgress: getProgress,
  getPodcastEpisodes: getEpisodes,
  saveEpisodePlaybackProgress: vi.fn(),
  savePodcastSubscription: saveSubscription,
  getPodcastSubscriptions: getSubscriptions,
  removePodcastSubscription: vi.fn(),
}))
vi.mock('../lib/native', () => ({ startDownload: startNativeDownload, inNativeShell:()=>false }))
vi.mock('./Dialog', () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./ui', () => ({ Art: () => null }))
vi.mock('./Toast', () => ({ useToast: () => toast }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('PodcastFeedModal', () => {
  let mount: HTMLDivElement
  let root: Root
  const podcast = {
    id: 'podcast-1',
    name: 'Example Podcast',
    provider: 'Example Host',
    description: '',
    resourceType: 'rss',
    category: 'podcasts',
    subcategory: 'podcasts',
    url: 'https://feeds.example.test/podcast.xml',
    discoveryUrl: 'https://example.test',
    dateDiscovered: '2026-01-01',
    lastVerified: '2026-01-01',
    verificationStatus: 'discovered',
    provides: 'Podcast feed',
    supportedByKinora: true,
    tags: [],
  } as MediaResource

  beforeEach(() => {
    store.mediaLibrary.playAudio.mockReset()
    getProgress.mockReset().mockReturnValue(null)
    toast.mockReset()
    startNativeDownload.mockReset()
    saveSubscription.mockReset().mockResolvedValue(true)
    getSubscriptions.mockReset().mockReturnValue([])
    getEpisodes.mockReset().mockReturnValue([])
    mount = document.createElement('div')
    document.body.appendChild(mount)
    root = createRoot(mount)
    fetchPodcastFeed.mockRejectedValue(new Error('Feed host is unavailable.'))
  })

  afterEach(() => {
    act(() => root.unmount())
    mount.remove()
    vi.clearAllMocks()
  })

  it('shows the feed failure and no fabricated playable episodes in demo mode', async () => {
    await act(async () => {
      root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={podcast} />)
    })

    expect(mount.textContent).toContain('Feed host is unavailable.')
    expect(mount.textContent).toContain('No episodes are available.')
    expect(mount.textContent).not.toContain('Origins and Ancient Crossings')
    expect(mount.querySelector('[aria-label^="Play "]')).toBeNull()
  })

  it('keeps the declared WAV format on an extensionless downloadable episode', async () => {
    const title = 'Owned WAV enclosure'
    const audioUrl = 'https://feeds.example.test/enclosure?id=disc-090&hint=playlist.m3u8'
    fetchPodcastFeed.mockResolvedValue({
      podcast: { id: 'fixture-wav-feed', feedUrl: podcast.url, title: podcast.name, episodesCount: 1 },
      episodes: [{
        id: 'wav-episode', podcastId: 'fixture-wav-feed', guid: 'wav-episode', title, description: '',
        publishedDate: '2026-12-01', duration: '', audioUrl, mimeType: 'audio/x-wav; codecs=1',
        artworkUrl: 'https://feeds.example.test/art.jpg?token=authored-private',
      }],
    })
    startNativeDownload.mockResolvedValue({ id: 'dl-0123456789ab', status: 'queued', url: audioUrl, kind: 'audio', extension: 'wav' })
    await act(async () => root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={podcast} />))
    await vi.waitFor(() => expect(mount.querySelector('[aria-label="Download Owned WAV enclosure"]')).not.toBeNull())
    await act(async () => mount.querySelector<HTMLButtonElement>('[aria-label="Download Owned WAV enclosure"]')?.click())
    expect(startNativeDownload).toHaveBeenCalledTimes(1)
    expect(startNativeDownload.mock.calls[0]?.slice(0, 4)).toEqual([audioUrl, title, 'audio', 'wav'])
    expect(startNativeDownload.mock.calls[0]?.[4]).toBeNull()
    expect(JSON.stringify(startNativeDownload.mock.calls)).not.toContain('authored-private')
    expect(store.mediaLibrary.playAudio).not.toHaveBeenCalled()
  })

  it('refuses a credential-bearing enclosure without disabling playback or sending it to the generic queue', async () => {
    const title = 'Protected-address enclosure'
    const audioUrl = 'https://feeds.example.test/enclosure?token=authored-private'
    fetchPodcastFeed.mockResolvedValue({
      podcast: { id: 'fixture-protected-feed', feedUrl: podcast.url, title: podcast.name, episodesCount: 1 },
      episodes: [{
        id: 'protected-episode', podcastId: 'fixture-protected-feed', guid: 'protected-episode', title, description: '',
        publishedDate: '2026-12-01', duration: '', audioUrl, mimeType: 'audio/mpeg',
      }],
    })
    await act(async () => root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={podcast} />))
    const button = (name: string) => mount.querySelector<HTMLButtonElement>(`button[aria-label="${name} ${title}"]`)!
    await vi.waitFor(() => expect(button('Download')?.disabled).toBe(true))
    const explanation = document.getElementById(button('Download').getAttribute('aria-describedby')!)
    expect(explanation?.textContent).toContain('Credential-bearing')
    expect(explanation?.textContent).not.toContain('authored-private')
    expect(button('Play').disabled).toBe(false)
    expect(button('Queue').disabled).toBe(false)
    await act(async () => button('Download').click())
    expect(startNativeDownload).not.toHaveBeenCalled()
  })

  it.each([
    ['known declared playlist', 'https://audio.example.test/episode?id=1', 'audio/x-mpegurl; charset=utf-8'],
    ['known playlist path', 'https://audio.example.test/archive/episode.M3U8?version=2', 'audio/stream'],
    ['known DASH playlist', 'https://audio.example.test/episode?kind=audio', 'application/dash+xml'],
  ])('explains offline unavailability without disabling the playback and queue actions for %s', async (_case, audioUrl, mimeType) => {
    const title = 'Owned podcast playlist'
    fetchPodcastFeed.mockResolvedValue({
      podcast: { id: 'fixture-playlist-feed', feedUrl: podcast.url, title: podcast.name, episodesCount: 1 },
      episodes: [{
        id: 'playlist-episode', podcastId: 'fixture-playlist-feed', guid: 'playlist-episode', title, description: '',
        publishedDate: '2026-12-01', duration: '', audioUrl, mimeType,
      }],
    })
    await act(async () => root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={podcast} />))
    const button = (name: string) => mount.querySelector<HTMLButtonElement>(`button[aria-label="${name} ${title}"]`)!
    await vi.waitFor(() => expect(button('Download')?.disabled).toBe(true))
    const explanation = document.getElementById(button('Download').getAttribute('aria-describedby')!)
    expect(explanation?.textContent).toBe('Offline download unavailable for this playlist.')
    expect(explanation?.closest('.podcast-episode-card')).toBe(button('Download').closest('.podcast-episode-card'))
    expect(button('Play').disabled).toBe(false)
    expect(button('Queue').disabled).toBe(false)
    await act(async () => button('Download').click())
    expect(startNativeDownload).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
    await act(async () => button('Play').click())
    await act(async () => button('Queue').click())
    expect(store.mediaLibrary.playAudio).toHaveBeenCalledWith(expect.objectContaining({ name: title, streamUrl: audioUrl }))
    expect(store.mediaLibrary.addToQueue).toHaveBeenCalledWith(expect.objectContaining({ name: title, streamUrl: audioUrl }))
    expect(startNativeDownload).not.toHaveBeenCalled()
  })

  it('labels and starts a saved in-progress episode as a resume action', async () => {
    fetchPodcastFeed.mockResolvedValue({
      podcast: { id: 'parsed-canonical-feed-id', feedUrl: podcast.url, title: podcast.name, author: 'Actual Feed Author', description: '', categories: [], episodesCount: 1 },
      episodes: [{
        id: 'episode-1', podcastId: 'parsed-canonical-feed-id', guid: 'episode-guid-1', title: 'A Fixture Episode', description: 'Synthetic test episode',
        publishedDate: '2026-12-01', duration: '10:00', audioUrl: 'https://audio.example.test/fixture.mp3', mimeType: 'audio/mpeg', episodeNumber: 1, artworkUrl: 'https://audio.example.test/episode.png',
      }],
    })
    getProgress.mockReturnValue({ positionMs: 125000, isFinished: false })
    await act(async () => root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={{ ...podcast, provider: 'Catalogue Provider' }} />))
    await vi.waitFor(() => expect(mount.querySelector('[aria-label="Play A Fixture Episode"]')?.textContent).toContain('Resume'))
    expect(mount.querySelector('.podcast-feed-host')?.textContent).toBe('By Actual Feed Author')

    await act(async () => mount.querySelector<HTMLButtonElement>('[aria-label="Play A Fixture Episode"]')?.click())
    expect(store.mediaLibrary.playAudio).toHaveBeenCalledWith(expect.objectContaining({
      id: 'episode-1',
      name: 'A Fixture Episode',
      provider: 'Actual Feed Author',
      streamUrl: 'https://audio.example.test/fixture.mp3',
      artworkUrl: 'https://audio.example.test/episode.png',
      mediaType: 'podcast',
    }))
    expect(toast).toHaveBeenCalledWith('Resuming: A Fixture Episode')

    await act(async () => mount.querySelector<HTMLButtonElement>('.podcast-feed-header-actions button')?.click())
    expect(saveSubscription).toHaveBeenCalledWith(expect.objectContaining({ id: 'parsed-canonical-feed-id', author: 'Actual Feed Author' }), expect.arrayContaining([expect.objectContaining({ guid: 'episode-guid-1', artworkUrl: 'https://audio.example.test/episode.png' })]), 'profile-1')
  })

  it.each([
    { provider: 'Known catalogue publisher', byline: 'Source: Known catalogue publisher', credit: 'Known catalogue publisher' },
    { provider: '', byline: 'Publisher not listed', credit: 'RSS Feed' },
  ])('keeps $byline distinct from feed authorship in playback and queue', async ({ provider, byline, credit }) => {
    const feedId = 'fixture-no-author'
    fetchPodcastFeed.mockResolvedValue({
      podcast: { id: feedId, feedUrl: podcast.url, title: 'Uncredited fixture', author: '   ', episodesCount: 1 },
      episodes: [{
        id: 'episode-no-author', podcastId: feedId, guid: 'episode-no-author', title: 'A Fixture Episode', description: '',
        publishedDate: '2026-12-01', duration: '', audioUrl: 'https://audio.example.test/fixture.ogg', mimeType: 'audio/ogg',
      }],
    })
    await act(async () => root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={{ ...podcast, provider }} />))
    expect(mount.querySelector('.podcast-feed-host')?.textContent).toBe(byline)
    await act(async () => mount.querySelector<HTMLButtonElement>('[aria-label="Play A Fixture Episode"]')?.click())
    expect(store.mediaLibrary.playAudio).toHaveBeenCalledWith(expect.objectContaining({ provider: credit }))
    const queue = [...mount.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.title === 'Add to queue')
    expect(queue).toBeDefined()
    await act(async () => queue?.click())
    expect(store.mediaLibrary.addToQueue).toHaveBeenCalledWith(expect.objectContaining({ provider: credit }))
  })

  it('reopens an existing subscription by feed URL, sorts by publication date and recovers cached playback after a failed refresh', async () => {
    const saved = { id: 'stable-feed-id', feedUrl: podcast.url, title: 'Saved Feed', subscribedAt: '', lastRefreshedAt: '', episodesCount: 3 }
    const episode = { podcastId: saved.id, description: '', duration: '', audioUrl: 'https://audio.example.test/recording.mp3', mimeType: 'audio/mpeg' }
    const entries = [
      { ...episode, id: 'earlier', guid: 'earlier', title: 'Earlier', publishedDate: '2026-01-01' },
      { ...episode, id: 'undated', guid: 'undated', title: 'Undated', publishedDate: '' },
      { ...episode, id: 'latest', guid: 'latest', title: 'Latest', publishedDate: '2026-02-01' },
    ]
    getSubscriptions.mockReturnValue([saved])
    getEpisodes.mockReturnValue(entries)
    await act(async () => root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={podcast} />))

    const titles = () => [...mount.querySelectorAll('.podcast-episode-title')].map((entry) => entry.textContent)
    expect(getEpisodes).toHaveBeenCalledWith(saved.id, 'profile-1')
    expect(mount.textContent).toContain('Feed host is unavailable. Showing saved episodes.')
    expect(titles()).toEqual(['Latest', 'Earlier', 'Undated'])

    const order = mount.querySelector<HTMLSelectElement>('[aria-label="Sort episodes"]')!
    await act(async () => { order.value = 'oldest'; order.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(titles()).toEqual(['Earlier', 'Latest', 'Undated'])

    await act(async () => mount.querySelector<HTMLButtonElement>('[aria-label="Play Latest"]')?.click())
    expect(store.mediaLibrary.playAudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'latest', streamUrl: episode.audioUrl }))
    expect(saveSubscription).not.toHaveBeenCalled()

    fetchPodcastFeed.mockResolvedValueOnce({
      podcast: saved,
      episodes: entries.slice(0, 1),
    })
    getEpisodes.mockReturnValueOnce(entries).mockReturnValueOnce(entries.slice(0, 1))
    await act(async () => [...mount.querySelectorAll('button')].find((button) => button.textContent === 'Retry')?.click())
    expect(titles()).toEqual(['Earlier'])
    expect(mount.textContent).not.toContain('Showing saved episodes.')
  })

})
