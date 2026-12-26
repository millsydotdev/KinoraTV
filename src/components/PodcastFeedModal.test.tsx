// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PodcastEpisode, PodcastSubscription } from '../lib/podcast'
import type { MediaResource } from '../data/personalLibrary'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import { PodcastFeedModal } from './PodcastFeedModal'
import { PODCAST_SUBSCRIPTIONS_STORAGE_KEY, PODCAST_EPISODES_STORAGE_KEY, PODCAST_PROGRESS_STORAGE_KEY, podcastStorageKey } from '../lib/podcast/storage'

const { store, fetchPodcastFeed, getProgress, toast, saveSubscription, actualSave, getSubscriptions, getEpisodes, startNativeDownload } = vi.hoisted(() => ({
  store: {
    activeProfile: { id: 'profile-1' },
    ownerEpoch:0,
    prefs: { demoMode: true },
    channelMode: 'demo',
    mediaLibrary: { playAudio: vi.fn(), addToQueue: vi.fn(), audioQueue: [], audioQueueStatus: 'idle' },
  },
  fetchPodcastFeed: vi.fn(),
  startNativeDownload: vi.fn(),
  getProgress: vi.fn((): { positionMs: number; isFinished: boolean } | null => null),
  toast: vi.fn(),
  saveSubscription: vi.fn(),
  actualSave: {run:null as typeof import('../state/podcastSubscriptions').savePodcastSubscription | null},
  getSubscriptions: vi.fn<() => PodcastSubscription[]>(),
  getEpisodes: vi.fn<() => PodcastEpisode[]>(),
}))

vi.mock('../state/store', () => ({ useStore: () => store }))
// Match this isolated Store fixture's admitted owner; real ProfileProvider is covered by the hook regression.
vi.mock('../state/profiles', async (importOriginal) => ({
  ...await importOriginal<typeof import('../state/profiles')>(),
  useProfiles: () => ({
    activeProfile: { id: store.activeProfile.id, createdAt: store.activeProfile.id === 'profile-1' ? 1 : 2 },
    isProfileOwnershipCurrent: () => true,
    getProfileOwnershipSnapshot: () => ({ profileId: store.activeProfile.id, epoch: store.ownerEpoch+(store.activeProfile.id === 'profile-1' ? 1 : 2) }),
  }),
}))

vi.mock('../lib/podcast', () => ({ fetchPodcastFeed }))
vi.mock('../state/podcastSubscriptions', async (importOriginal) => {
  const actual=await importOriginal<typeof import('../state/podcastSubscriptions')>()
  actualSave.run=actual.savePodcastSubscription
  return {
    ...actual,
    getEpisodePlaybackProgress: getProgress,
    getPodcastEpisodes: getEpisodes,
    saveEpisodePlaybackProgress: vi.fn(),
    savePodcastSubscription: saveSubscription,
    getPodcastSubscriptions: getSubscriptions,
    removePodcastSubscription: vi.fn(),
  }
})
vi.mock('../lib/native', () => ({ startDownload: startNativeDownload, inNativeShell:()=>false }))
vi.mock('./Dialog', () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./ui', () => ({ Art: () => null }))
vi.mock('./Toast', () => ({ useToast: () => toast }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('PodcastFeedModal', () => {
  let mount: HTMLDivElement
  let root: Root
  let priorSubscription: string | null
  let priorEpisodes: string | null
  let priorProgress:string|null
  const subscriptionKey = podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, 'profile-1')
  const episodesKey = podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY, 'profile-1')
  const progressKey=podcastStorageKey(PODCAST_PROGRESS_STORAGE_KEY,'profile-1')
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
    store.ownerEpoch=0
    priorProgress=localStorage.getItem(progressKey)
    localStorage.removeItem(progressKey)
    priorSubscription = localStorage.getItem(subscriptionKey)
    priorEpisodes = localStorage.getItem(episodesKey)
    localStorage.removeItem(subscriptionKey)
    localStorage.removeItem(episodesKey)
    store.mediaLibrary.playAudio.mockReset()
    store.mediaLibrary.addToQueue.mockReset()
    getProgress.mockReset().mockReturnValue(null)
    toast.mockReset()
    startNativeDownload.mockReset()
    // The real browser store commits synchronously. Do not insert a fresh
    // module-loader promise for each click; retain the exact real writer and
    // its actual owner/epoch/receipt callbacks, including native-shaped async.
    saveSubscription.mockReset().mockImplementation((...args:Parameters<typeof import('../state/podcastSubscriptions').savePodcastSubscription>) => {
      if(!actualSave.run)throw Error('Actual podcast writer unavailable')
      return actualSave.run(...args)
    })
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
    if (priorSubscription === null) localStorage.removeItem(subscriptionKey)
    else localStorage.setItem(subscriptionKey, priorSubscription)
    if (priorEpisodes === null) localStorage.removeItem(episodesKey)
    else localStorage.setItem(episodesKey, priorEpisodes)
    if(priorProgress===null)localStorage.removeItem(progressKey)
    else localStorage.setItem(progressKey,priorProgress)
    vi.clearAllMocks()
  })

  it('does not publish a stale feed clipboard toast after close or owner replacement, and supports an explicit retry', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    let settleOld: (() => void) | undefined
    const next = { ...podcast, id: 'podcast-2', url: 'https://feeds.example.test/other.xml' }
    const write = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { settleOld = resolve }))
      .mockRejectedValueOnce(new Error('denied')).mockResolvedValueOnce(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } })
    const render = (isOpen: boolean, item = podcast) => act(async () => root.render(<PodcastFeedModal isOpen={isOpen} onClose={() => {}} podcast={item} />))
    const copy = () => mount.querySelector<HTMLButtonElement>('button[title="Copy podcast feed URL"]')!
    const originalProfile = store.activeProfile.id
    try {
      await render(true)
      await act(async () => { copy().click(); copy().click() })
      expect(copy().disabled).toBe(true)
      expect(write).toHaveBeenCalledTimes(1)
      await render(false)
      store.activeProfile.id = 'profile-two'
      await render(true, next)
      await act(async () => settleOld?.())
      expect(toast).not.toHaveBeenCalledWith('Copied RSS Feed URL')
      expect(copy().textContent).not.toContain('Copied')
      await act(async () => copy().click())
      expect(toast).toHaveBeenCalledWith('Could not access clipboard')
      await act(async () => copy().click())
      expect(toast).toHaveBeenCalledWith('Copied RSS Feed URL')
      expect(write.mock.calls).toEqual([[podcast.url], [next.url], [next.url]])
    } finally {
      store.activeProfile.id = originalProfile
      if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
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
    expect(button('Queue').disabled).toBe(true)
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
    expect(button('Queue').disabled).toBe(true)
    await act(async () => button('Download').click())
    expect(startNativeDownload).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
    await act(async () => button('Play').click())
    expect(store.mediaLibrary.playAudio).toHaveBeenCalledWith(expect.objectContaining({ name:title,streamUrl:audioUrl,podcastPreview:true }))
    expect(store.mediaLibrary.addToQueue).not.toHaveBeenCalled()
    await act(async()=>mount.querySelector<HTMLButtonElement>('.podcast-feed-header-actions button')?.click())
    expect(button('Queue').disabled).toBe(false)
    await act(async () => button('Queue').click())
    expect(store.mediaLibrary.addToQueue).toHaveBeenCalledWith(expect.objectContaining({ name: title, streamUrl: audioUrl }))
    expect(startNativeDownload).not.toHaveBeenCalled()
  })

  it('labels and starts a saved in-progress episode as a resume action', async () => {
    fetchPodcastFeed.mockResolvedValue({
      podcast: { id: 'parsed-canonical-feed-id', feedUrl: podcast.url, title: podcast.name, author: 'Actual Feed Author', authorSource: 'itunes', description: '', categories: [], episodesCount: 1 },
      episodes: [{
        id: 'episode-1', podcastId: 'parsed-canonical-feed-id', guid: 'episode-guid-1', title: 'A Fixture Episode', description: 'Synthetic test episode',
        publishedDate: '2026-12-01', duration: '10:00', audioUrl: 'https://audio.example.test/fixture.mp3', mimeType: 'audio/mpeg', episodeNumber: 1, artworkUrl: 'https://audio.example.test/episode.png',
      }],
    })
    getProgress.mockReturnValue({ positionMs: 125000, isFinished: false })
    await act(async () => root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={{ ...podcast, provider: 'Catalogue Provider' }} />))
    await vi.waitFor(() => expect(mount.querySelector('[aria-label="Play A Fixture Episode"]')?.textContent).toContain('Preview'))
    await act(async()=>mount.querySelector<HTMLButtonElement>('.podcast-feed-header-actions button')?.click())
    expect(mount.querySelector('[aria-label="Play A Fixture Episode"]')?.textContent).toContain('Resume')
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

    expect(saveSubscription).toHaveBeenCalledWith(expect.objectContaining({ id: 'parsed-canonical-feed-id', author: 'Actual Feed Author' }), expect.arrayContaining([expect.objectContaining({ guid: 'episode-guid-1', artworkUrl: 'https://audio.example.test/episode.png' })]), 'profile-1', expect.any(Function), expect.any(Function), expect.any(Function))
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
    expect(mount.querySelector<HTMLButtonElement>('[aria-label="Queue A Fixture Episode"]')?.disabled).toBe(true)
    await act(async()=>mount.querySelector<HTMLButtonElement>('.podcast-feed-header-actions button')?.click())
    const queue=mount.querySelector<HTMLButtonElement>('[aria-label="Queue A Fixture Episode"]')!
    expect(queue.disabled).toBe(false)
    await act(async()=>queue.click())
    expect(store.mediaLibrary.addToQueue).toHaveBeenCalledWith(expect.objectContaining({provider:'RSS Feed'}))
  })

  it('does not use retained catalogue capability text as publisher or playback credit', async () => {
    const source = DISCOVERED_RESOURCES.find(item => item.id === 'res-edu-oxford-podcasts')!
    const legacy = { ...source, provider: source.provides, artworkUrl: undefined }
    const feedId = 'fixture-no-author'
    fetchPodcastFeed.mockResolvedValue({
      podcast: { id: feedId, feedUrl: source.url, title: 'Uncredited fixture', author: '   ', episodesCount: 1 },
      episodes: [{
        id: 'episode-no-author', podcastId: feedId, guid: 'episode-no-author', title: 'A Fixture Episode', description: '',
        publishedDate: '2026-12-01', duration: '', audioUrl: 'https://audio.example.test/fixture.ogg', mimeType: 'audio/ogg',
      }],
    })
    await act(async () => root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={legacy} />))
    expect(mount.querySelector('.podcast-feed-host')?.textContent).toBe('Publisher not listed')
    await act(async () => mount.querySelector<HTMLButtonElement>('[aria-label="Play A Fixture Episode"]')?.click())
    expect(store.mediaLibrary.playAudio).toHaveBeenCalledWith(expect.objectContaining({ provider: 'RSS Feed' }))
    await act(async()=>mount.querySelector<HTMLButtonElement>('.podcast-feed-header-actions button')?.click())
    const queue=mount.querySelector<HTMLButtonElement>('[aria-label="Queue A Fixture Episode"]')!
    expect(queue.disabled).toBe(false)
    await act(async()=>queue.click())
    expect(store.mediaLibrary.addToQueue).toHaveBeenCalledWith(expect.objectContaining({ provider: 'RSS Feed' }))
    expect(legacy.provider).toBe(source.provides)
  })

  it('reopens an existing subscription by feed URL, sorts by publication date and recovers cached playback after a failed refresh', async () => {
    const saved: PodcastSubscription = { id: 'stable-feed-id', feedUrl: podcast.url, title: 'Saved Feed', author: 'Saved actual author', authorSource: 'itunes', subscribedAt: '', lastRefreshedAt: '', episodesCount: 3 }
    const episode = { podcastId: saved.id, description: '', duration: '', audioUrl: 'https://audio.example.test/recording.mp3', mimeType: 'audio/mpeg' }
    const entries = [
      { ...episode, audioUrl: episode.audioUrl+'?id=earlier', id: 'earlier', guid: 'earlier', title: 'Earlier', publishedDate: '2026-01-01' },
      { ...episode, audioUrl: episode.audioUrl+'?id=undated', id: 'undated', guid: 'undated', title: 'Undated', publishedDate: '' },
      { ...episode, audioUrl: episode.audioUrl+'?id=latest', id: 'latest', guid: 'latest', title: 'Latest', publishedDate: '2026-02-01' },
    ]
    getSubscriptions.mockReturnValue([saved])
    // Real capturePodcastSourceOwner reads exact browser source data, not the mocked list.
    localStorage.setItem(subscriptionKey, JSON.stringify([saved]))
    localStorage.setItem(episodesKey, JSON.stringify({ [saved.id]: entries }))
    getEpisodes.mockReturnValue(entries)
    await act(async () => root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={podcast} />))

    const titles = () => [...mount.querySelectorAll('.podcast-episode-title')].map((entry) => entry.textContent)
    expect(mount.textContent).toContain('Feed host is unavailable. Showing saved episodes.')
    expect(titles()).toEqual(['Latest', 'Earlier', 'Undated'])
    expect(mount.querySelector('.podcast-feed-host')?.textContent).toBe('By Saved actual author')
    expect(mount.querySelector('.podcast-feed-title')?.textContent).toBe('Saved Feed')

    const order = mount.querySelector<HTMLSelectElement>('[aria-label="Sort episodes"]')!
    await act(async () => { order.value = 'oldest'; order.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(titles()).toEqual(['Earlier', 'Latest', 'Undated'])

    await act(async () => mount.querySelector<HTMLButtonElement>('[aria-label="Play Latest"]')?.click())
    expect(store.mediaLibrary.playAudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'latest', streamUrl: entries[2]!.audioUrl, provider: 'Saved actual author', collectionTitle: 'Saved Feed' }))
    const queueLatest = mount.querySelector<HTMLButtonElement>('[aria-label="Queue Latest"]')!
    await act(async () => queueLatest.click())
    expect(store.mediaLibrary.addToQueue).toHaveBeenCalledWith(expect.objectContaining({ id: 'latest', provider: 'Saved actual author', collectionTitle: 'Saved Feed' }))
    expect(saveSubscription).not.toHaveBeenCalled()

    fetchPodcastFeed.mockResolvedValueOnce({
      podcast: saved,
      episodes: entries.slice(0, 1),
    })
    getEpisodes.mockReturnValueOnce(entries).mockReturnValueOnce(entries.slice(0, 1))
    await act(async () => [...mount.querySelectorAll('button')].find((button) => button.textContent === 'Retry')?.click())
    expect(titles()).toEqual(['Earlier'])
    expect(JSON.parse(localStorage.getItem(episodesKey)!)[saved.id]).toEqual([entries[0]])
    expect(mount.querySelector('.podcast-feed-host')?.textContent).toBe('By Saved actual author')
    expect(mount.textContent).not.toContain('Showing saved episodes.')
    expect(mount.textContent).not.toContain('Podcast source changed. Retry to load its current episodes.')
  })

  it('does not disclose or play a cached episode from an unrelated URL sharing a resource ID', async () => {
    const unrelated = { id: podcast.id, feedUrl: 'https://other.example.test/feed.xml', title: 'Unrelated secret show', author: 'Unrelated author', subscribedAt: '', lastRefreshedAt: '', episodesCount: 1 }
    getSubscriptions.mockReturnValue([unrelated])
    localStorage.setItem(subscriptionKey,JSON.stringify([unrelated]))
    getEpisodes.mockReturnValue([{ id: 'unrelated', podcastId: unrelated.id, guid: 'unrelated', title: 'Unrelated episode', description: 'Unrelated description', publishedDate: '', duration: '', audioUrl: 'https://other.example.test/episode.m4a', mimeType: 'audio/mp4' }])
    await act(async () => root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={podcast} />))
    expect(getEpisodes).not.toHaveBeenCalled()
    expect(mount.textContent).not.toContain('Unrelated')
    expect(mount.querySelector('[aria-label^="Play "]')).toBeNull()
    expect(store.mediaLibrary.playAudio).not.toHaveBeenCalled()
    expect(saveSubscription).not.toHaveBeenCalled()
  })

  it('refuses cached playback if the same profile source changes before the user acts, and current successful feed without author does not inherit old authorship', async () => {
    const saved: PodcastSubscription = { id: 'owned-feed', feedUrl: podcast.url, title: 'Saved Feed', author: 'Old author', authorSource: 'itunes', subscribedAt: '', lastRefreshedAt: '', episodesCount: 1 }
    const episode = { id: 'owned-episode', podcastId: saved.id, guid: 'owned-episode', title: 'Owned Episode', description: 'Not a credit', publishedDate: '', duration: '', audioUrl: 'https://audio.example.test/owned.m4a', mimeType: 'audio/mp4' }
    getSubscriptions.mockReturnValue([saved]);getEpisodes.mockReturnValue([episode])
    localStorage.setItem(subscriptionKey, JSON.stringify([saved]))
    localStorage.setItem(episodesKey,JSON.stringify({[saved.id]:[episode]}))
    await act(async () => root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={{ ...podcast, provider: '' }} />))
    expect(mount.querySelector('.podcast-feed-host')?.textContent).toBe('By Old author')
    const changed = {...saved, author: 'New owner'}
    getSubscriptions.mockReturnValue([changed]);localStorage.setItem(subscriptionKey, JSON.stringify([changed]))
    await act(async () => mount.querySelector<HTMLButtonElement>('[aria-label="Play Owned Episode"]')?.click())
    await act(async () => mount.querySelector<HTMLButtonElement>('[aria-label="Queue Owned Episode"]')?.click())
    expect(store.mediaLibrary.playAudio).not.toHaveBeenCalled()
    expect(store.mediaLibrary.addToQueue).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('Saved podcast source changed. Retry to load its current episodes.')
    fetchPodcastFeed.mockResolvedValueOnce({podcast:{...changed,author:undefined},episodes:[episode]})
    await act(async () => [...mount.querySelectorAll('button')].find(button => button.textContent === 'Retry')?.click())
    expect(mount.querySelector('.podcast-feed-host')?.textContent).toBe('Publisher not listed')
    await act(async () => mount.querySelector<HTMLButtonElement>('[aria-label="Play Owned Episode"]')?.click())
    expect(store.mediaLibrary.playAudio).toHaveBeenCalledWith(expect.objectContaining({provider:'RSS Feed',collectionTitle:'Saved Feed'}))
  })

  it('refuses a held feed refresh after the exact saved source was replaced, without a mocked owner approval', async () => {
    const saved = { id: 'stable-feed-id', feedUrl: podcast.url, title: 'Saved Feed', subscribedAt: '', lastRefreshedAt: '', episodesCount: 1 }
    const episode = { id: 'fixture-episode', podcastId: saved.id, guid: 'fixture-episode', title: 'Owned episode', description: '', duration: '', audioUrl: 'https://audio.example.test/recording.mp3', mimeType: 'audio/mpeg', publishedDate: '2026-02-01' }
    localStorage.setItem(subscriptionKey, JSON.stringify([saved]))
    getSubscriptions.mockReturnValue([saved])
    let settle!: (result: {podcast: typeof saved; episodes: typeof episode[]}) => void
    fetchPodcastFeed.mockReturnValueOnce(new Promise(resolve => { settle = resolve }))
    await act(async () => root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={podcast} />))
    const replacement = {...saved, lastRefreshedAt: '2026-12-25T00:00:00Z'}
    localStorage.setItem(subscriptionKey, JSON.stringify([replacement]))
    getSubscriptions.mockReturnValue([replacement])
    await act(async () => settle({podcast: saved, episodes: [episode]}))
    expect(saveSubscription).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem(subscriptionKey)!)).toEqual([replacement])
  })

  it('retires old visible credit and episodes on real same-profile remove/re-add while refresh is held, and only explicit Retry binds replacement', async()=>{
    const actual=await vi.importActual<typeof import('../state/podcastSubscriptions')>('../state/podcastSubscriptions')
    const oldFeed={id:'owner-first',feedUrl:podcast.url,title:'Prior private show',author:'Prior private publisher',authorSource:'itunes' as const,description:'',categories:[],episodesCount:1}
    const oldEpisode={id:'first-episode',podcastId:oldFeed.id,guid:'first-guid',title:'Prior private episode',description:'Prior private description',
      publishedDate:'2026-01-01',duration:'',audioUrl:'https://fixture.invalid/first.m4a',mimeType:'audio/mp4'}
    const replacement={...oldFeed,id:'owner-replaced',title:'Replacement show',author:'Replacement publisher'}
    const replacementEpisode={...oldEpisode,id:'replacement-episode',podcastId:replacement.id,guid:'replacement-guid',title:'Replacement episode',description:'Replacement description',audioUrl:'https://fixture.invalid/replacement.m4a'}
    expect(await actual.savePodcastSubscription(oldFeed,[oldEpisode],'profile-1')).toBe(true)
    let settle!:(result:{podcast:typeof oldFeed;episodes:typeof oldEpisode[]})=>void
    fetchPodcastFeed.mockReturnValueOnce(new Promise(resolve=>{settle=resolve}))
    await act(async()=>root.render(<PodcastFeedModal isOpen onClose={()=>{}} podcast={podcast}/>))
    expect(mount.textContent).toContain(oldFeed.author)
    expect(mount.textContent).toContain(oldEpisode.title)
    const oldButton=mount.querySelector<HTMLButtonElement>('[aria-label="Play Prior private episode"]')!
    expect(oldButton.disabled).toBe(false)
    await act(async()=>{
      expect(await actual.removePodcastSubscription(oldFeed.feedUrl,'profile-1')).toBe(true)
      expect(await actual.savePodcastSubscription(replacement,[replacementEpisode],'profile-1')).toBe(true)
    })
    expect(mount.textContent).toContain('Podcast source changed. Retry to load its current episodes.')
    for(const text of [oldFeed.title,oldFeed.author,oldEpisode.title,oldEpisode.description,replacement.title,replacement.author,replacementEpisode.title])expect(mount.textContent).not.toContain(text)
    expect(mount.querySelector('[aria-label^="Play "]')).toBeNull()
    await act(async()=>oldButton.click())
    expect(store.mediaLibrary.playAudio).not.toHaveBeenCalled()
    const exactReplacement=localStorage.getItem(subscriptionKey)
    await act(async()=>settle({podcast:oldFeed,episodes:[oldEpisode]}))
    expect(saveSubscription).not.toHaveBeenCalled()
    expect(localStorage.getItem(subscriptionKey)).toBe(exactReplacement)
    expect(mount.textContent).not.toContain(oldEpisode.title)
    expect(mount.textContent).not.toContain(replacementEpisode.title)
    fetchPodcastFeed.mockResolvedValueOnce({podcast:replacement,episodes:[replacementEpisode]})
    await act(async()=>[...mount.querySelectorAll('button')].find(button=>button.textContent?.trim()==='Retry')!.click())
    expect(mount.textContent).toContain(replacement.author)
    expect(mount.textContent).toContain(replacementEpisode.title)
    expect(mount.textContent).not.toContain(oldFeed.author)
    await act(async()=>mount.querySelector<HTMLButtonElement>('[aria-label="Play Replacement episode"]')!.click())
    expect(store.mediaLibrary.playAudio).toHaveBeenCalledWith(expect.objectContaining({id:replacementEpisode.id,provider:replacement.author,podcastCreditSource:'itunes'}))
  })

  it.each(['add','absent-ABA'] as const)('retires an empty admitted view, held fetch and clipboard on exact same-profile source change: %s',async mode=>{
    const actual=await vi.importActual<typeof import('../state/podcastSubscriptions')>('../state/podcastSubscriptions')
    const oldFeed={id:'held-old-feed',feedUrl:podcast.url,title:'Old held show',description:'',categories:[],episodesCount:1,
      author:'Old held publisher',authorSource:'itunes' as const}
    const oldEpisode={id:'held-old-episode',podcastId:oldFeed.id,guid:'held-old-guid',title:'Old held episode',description:'',
      duration:'',publishedDate:'2026-01-01',audioUrl:'https://fixture.invalid/held-old.m4a',mimeType:'audio/mp4'}
    const replacement={...oldFeed,id:'held-new-feed',title:'Current show',author:'Current publisher'}
    const episode={...oldEpisode,id:'held-new-episode',podcastId:replacement.id,guid:'held-new-guid',title:'Current episode',
      audioUrl:'https://fixture.invalid/held-new.m4a'}
    let resolveOld!:(result:{podcast:typeof oldFeed;episodes:typeof oldEpisode[]})=>void
    fetchPodcastFeed.mockReturnValueOnce(new Promise(resolve=>{resolveOld=resolve}))
    let resolveCopy!:()=>void
    const write=vi.fn().mockImplementationOnce(()=>new Promise<void>(resolve=>{resolveCopy=resolve})).mockResolvedValueOnce(undefined)
    const previous=Object.getOwnPropertyDescriptor(navigator,'clipboard')
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:write}})
    const copy=()=>mount.querySelector<HTMLButtonElement>('button[title="Copy podcast feed URL"]')!
    try{
      await act(async()=>root.render(<PodcastFeedModal isOpen onClose={()=>{}} podcast={podcast}/>))
      expect(copy().disabled).toBe(false)
      expect(mount.querySelector('[aria-label^="Play "]')).toBeNull()
      await act(async()=>copy().click())
      expect(write).toHaveBeenCalledOnce()
      expect(copy().textContent).toContain('Copying')
      await act(async()=>{
        expect(await actual.savePodcastSubscription(replacement,[episode],'profile-1')).toBe(true)
        if(mode==='absent-ABA')expect(await actual.removePodcastSubscription(replacement.feedUrl,'profile-1')).toBe(true)
      })
      expect(mount.textContent).toContain('Podcast source changed. Retry to load its current episodes.')
      expect(copy().disabled).toBe(true)
      expect(copy().textContent).not.toContain('Copying')
      expect(mount.querySelector('[aria-label^="Play "]')).toBeNull()
      await act(async()=>{resolveCopy();resolveOld({podcast:oldFeed,episodes:[oldEpisode]})})
      expect(toast).not.toHaveBeenCalledWith('Copied RSS Feed URL')
      expect(toast).not.toHaveBeenCalledWith('Could not access clipboard')
      for(const text of [oldFeed.title,oldFeed.author,oldEpisode.title,replacement.title,replacement.author,episode.title])
        expect(mount.textContent).not.toContain(text)
      expect(saveSubscription).not.toHaveBeenCalled()
      expect(mount.querySelector('[aria-label^="Play "]')).toBeNull()
      fetchPodcastFeed.mockResolvedValueOnce({podcast:replacement,episodes:[episode]})
      await act(async()=>[...mount.querySelectorAll('button')].find(button=>button.textContent?.trim()==='Retry')!.click())
      expect(mount.textContent).toContain(episode.title)
      expect(mount.textContent).not.toContain(oldEpisode.title)
      expect(copy().disabled).toBe(false)
      await act(async()=>copy().click())
      expect(write).toHaveBeenCalledTimes(2)
      expect(toast.mock.calls.filter(([message])=>message==='Copied RSS Feed URL')).toHaveLength(1)
    }finally{
      if(previous)Object.defineProperty(navigator,'clipboard',previous)
      else Reflect.deleteProperty(navigator,'clipboard')
    }
  })

  it('withholds unproven legacy managingEditor credit without rewriting stored data', async()=>{
    const saved={id:'legacy',feedUrl:podcast.url,title:'Legacy Feed',author:'editor@example.test',subscribedAt:'',lastRefreshedAt:'',episodesCount:1}
    const episode={id:'legacy-ep',podcastId:saved.id,guid:'legacy-ep',title:'Owned episode',description:'Not a publisher',publishedDate:'',duration:'',audioUrl:'https://audio.example.test/legacy.mp3',mimeType:'audio/mpeg'}
    const raw=JSON.stringify([saved])
    localStorage.setItem(subscriptionKey,raw)
    localStorage.setItem(episodesKey,JSON.stringify({[saved.id]:[episode]}))
    await act(async()=>root.render(<PodcastFeedModal isOpen onClose={()=>{}} podcast={{...podcast,provider:saved.author}}/>))
    expect(mount.querySelector('.podcast-feed-host')?.textContent).toBe('Publisher not listed')
    await act(async()=>mount.querySelector<HTMLButtonElement>('[aria-label="Play Owned episode"]')?.click())
    expect(store.mediaLibrary.playAudio).toHaveBeenCalledWith(expect.objectContaining({provider:'RSS Feed'}))
    expect(localStorage.getItem(subscriptionKey)).toBe(raw)
  })

  it.each(['indexed','retained progress'])('does not expose foreign %s identity to an unsaved preview',async(kind)=>{
    const id='colliding-episode',title='Preview collision'
    const episode={id,podcastId:'preview-feed',guid:'preview-guid',title,description:'',publishedDate:'',duration:'',audioUrl:'https://audio.example.test/preview.mp3',mimeType:'audio/mpeg'}
    if(kind==='indexed'){
      const owner={id:'other-feed',feedUrl:'https://other.example.test/feed.xml',title:'Other Show'}
      localStorage.setItem(subscriptionKey,JSON.stringify([owner]))
      localStorage.setItem(episodesKey,JSON.stringify({[owner.id]:[{...episode,podcastId:owner.id,audioUrl:'https://other.example.test/media.mp3'}]}))
    }else localStorage.setItem(progressKey,JSON.stringify({[id]:{positionMs:2000,isFinished:false,updatedAt:'2026-12-25'}}))
    const prior=localStorage.getItem(progressKey)
    fetchPodcastFeed.mockResolvedValue({podcast:{id:'preview-feed',feedUrl:podcast.url,title:'Preview',description:'',categories:[],episodesCount:1},episodes:[episode]})
    await act(async()=>root.render(<PodcastFeedModal isOpen onClose={()=>{}} podcast={podcast}/>))
    for(const action of ['Play','Queue','Mark','Download']){
      const button=[...mount.querySelectorAll<HTMLButtonElement>('button')].find(node=>node.getAttribute('aria-label')?.startsWith(action+' '+title))
      expect(button?.disabled).toBe(true)
      await act(async()=>button?.click())
    }
    expect(store.mediaLibrary.playAudio).not.toHaveBeenCalled()
    expect(store.mediaLibrary.addToQueue).not.toHaveBeenCalled()
    expect(startNativeDownload).not.toHaveBeenCalled()
    expect(getProgress).not.toHaveBeenCalledWith(id,'profile-1')
    expect(localStorage.getItem(progressKey)).toBe(prior)
  })

  it('does not publish held native download feedback or a retired View Downloads action after a same-ID owner epoch change',async()=>{
    const title='Held episode',audioUrl='https://audio.example.test/held.wav'
    const episode={id:'held-episode',podcastId:'held-feed',guid:'held-guid',title,description:'',publishedDate:'',duration:'',audioUrl,mimeType:'audio/wav'}
    fetchPodcastFeed.mockResolvedValue({podcast:{id:'held-feed',feedUrl:podcast.url,title:'Held feed',description:'',categories:[],episodesCount:1},episodes:[episode]})
    let settle!:(item:unknown)=>void
    startNativeDownload.mockReturnValueOnce(new Promise(resolve=>{settle=resolve}))
    await act(async()=>root.render(<PodcastFeedModal isOpen onClose={()=>{}} podcast={podcast}/>))
    const heldButton=()=>mount.querySelector<HTMLButtonElement>('[aria-label="Download Held episode"]')!
    await act(async()=>{heldButton().click();heldButton().click()})
    expect(startNativeDownload).toHaveBeenCalledTimes(1)
    expect(heldButton().disabled).toBe(true)
    expect(heldButton().getAttribute('aria-busy')).toBe('true')
    expect(mount.textContent).toContain('Requesting download…')
    // An A→B→A profile transaction may batch into the original displayed ID;
    // the monotonic authority epoch, not just its ID, must retire the action.
    store.ownerEpoch+=2
    await act(async()=>root.render(<PodcastFeedModal isOpen onClose={()=>{}} podcast={podcast}/>))
    await vi.waitFor(()=>expect(heldButton()).not.toBeNull())
    await act(async()=>heldButton().click())
    expect(startNativeDownload).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledWith('An equivalent download request is still being submitted. Wait for it to finish and check Downloads before retrying.')
    await act(async()=>settle({id:'dl-0123456789ab',status:'queued',url:audioUrl,kind:'audio',extension:'wav'}))
    expect(toast).not.toHaveBeenCalledWith('Download queued: Held episode',expect.anything())
    startNativeDownload.mockResolvedValueOnce({id:'dl-0123456789ac',status:'queued',url:audioUrl,kind:'audio',extension:'wav'})
    await act(async()=>mount.querySelector<HTMLButtonElement>('[aria-label="Download Held episode"]')?.click())
    const action=toast.mock.calls.find(call=>call[0]==='Download queued: Held episode')?.[1]
    expect(action?.label).toBe('View Downloads')
    const open=vi.fn()
    window.addEventListener('kinora:open-downloads',open)
    try{
      store.ownerEpoch+=2
      await act(async()=>root.render(<PodcastFeedModal isOpen onClose={()=>{}} podcast={podcast}/>))
      action.run()
      expect(open).not.toHaveBeenCalled()
    }finally{window.removeEventListener('kinora:open-downloads',open)}
  })

  it('shows a confirmed completed download distinctly from requested or contradictory native status',async()=>{
    const audioUrl='https://audio.example.test/known.wav',title='Exact audio'
    const episode={id:'exact-download',podcastId:'exact-feed',guid:'exact-guid',title,description:'',publishedDate:'',duration:'',audioUrl,mimeType:'audio/wav'}
    fetchPodcastFeed.mockResolvedValue({podcast:{id:'exact-feed',feedUrl:podcast.url,title:'Exact feed',description:'',categories:[],episodesCount:1},episodes:[episode]})
    await act(async()=>root.render(<PodcastFeedModal isOpen onClose={()=>{}} podcast={podcast}/>))
    const button=()=>mount.querySelector<HTMLButtonElement>('[aria-label="Download Exact audio"]')!
    await vi.waitFor(()=>expect(button()).not.toBeNull())
    startNativeDownload.mockResolvedValueOnce({id:'dl-complete',status:'completed',url:audioUrl,kind:'audio',extension:'wav'})
      .mockResolvedValueOnce({id:'dl-contradictory',status:'queued',url:audioUrl,kind:'video',extension:'wav'})
    await act(async()=>button().click())
    expect(toast).toHaveBeenCalledWith('Download complete: Exact audio',expect.objectContaining({label:'View Downloads'}))
    toast.mockClear()
    await act(async()=>button().click())
    expect(toast).toHaveBeenCalledExactlyOnceWith('Could not confirm this episode download request. Check Downloads before retrying.')
    expect(button().disabled).toBe(false)
  })

  it('can preview twice without durable progress, and enables progress and queue only after Subscribe',async()=>{
    const title='Preview twice',audioUrl='https://audio.example.test/preview.mp3'
    const episode={id:'preview-episode',podcastId:'preview-feed',guid:'preview-guid',title,description:'',publishedDate:'',duration:'',audioUrl,mimeType:'audio/mpeg'}
    fetchPodcastFeed.mockResolvedValue({podcast:{id:'preview-feed',feedUrl:podcast.url,title:'Preview',description:'',categories:[],episodesCount:1},episodes:[episode]})
    await act(async()=>root.render(<PodcastFeedModal isOpen onClose={()=>{}} podcast={podcast}/>))
    const button=(name:string)=>mount.querySelector<HTMLButtonElement>(`[aria-label="${name} ${title}"]`)!
    expect(button('Play').textContent).toContain('Preview')
    expect(button('Queue').disabled).toBe(true)
    expect(button('Mark')?.disabled??mount.querySelector<HTMLButtonElement>('[aria-label="Mark Preview twice played"]')?.disabled).toBe(true)
    expect(mount.textContent).toContain('without saving listening progress')
    await act(async()=>button('Play').click())
    await act(async()=>button('Play').click())
    expect(store.mediaLibrary.playAudio).toHaveBeenCalledTimes(2)
    const preview=store.mediaLibrary.playAudio.mock.calls[0]![0]
    expect(preview).toMatchObject({podcastPreview:true,streamUrl:audioUrl})
    expect(preview.id).not.toBe(episode.id)
    expect(store.mediaLibrary.playAudio.mock.calls[1]![0].id).toBe(preview.id)
    expect(getProgress).not.toHaveBeenCalled()
    expect(localStorage.getItem(progressKey)).toBeNull()
    await act(async()=>mount.querySelector<HTMLButtonElement>('.podcast-feed-header-actions button')?.click())
    expect(button('Queue').disabled).toBe(false)
    expect(button('Play').textContent).toContain('Play')
    await act(async()=>button('Play').click())
    expect(store.mediaLibrary.playAudio.mock.lastCall?.[0]).toMatchObject({id:episode.id})
    expect(store.mediaLibrary.playAudio.mock.lastCall?.[0].podcastPreview).toBeUndefined()
  })

})
