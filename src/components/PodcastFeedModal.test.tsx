// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaResource } from '../data/personalLibrary'
import { PodcastFeedModal } from './PodcastFeedModal'

const { store, fetchPodcastFeed, getProgress, toast, saveSubscription } = vi.hoisted(() => ({
  store: {
    activeProfile: { id: 'profile-1' },
    prefs: { demoMode: true },
    channelMode: 'demo',
    mediaLibrary: { playAudio: vi.fn(), addToQueue: vi.fn() },
  },
  fetchPodcastFeed: vi.fn(),
  getProgress: vi.fn((): { positionMs: number; isFinished: boolean } | null => null),
  toast: vi.fn(),
  saveSubscription: vi.fn(),
}))

vi.mock('../state/store', () => ({ useStore: () => store }))
vi.mock('../lib/podcast', () => ({ fetchPodcastFeed }))
vi.mock('../state/podcastSubscriptions', () => ({
  getEpisodePlaybackProgress: getProgress,
  getPodcastEpisodes: () => [],
  saveEpisodePlaybackProgress: vi.fn(),
  savePodcastSubscription: saveSubscription,
  isPodcastSubscribed: () => false,
  removePodcastSubscription: vi.fn(),
}))
vi.mock('../lib/native', () => ({ startDownload: vi.fn() }))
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
    saveSubscription.mockReset().mockResolvedValue(true)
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

  it('labels and starts a saved in-progress episode as a resume action', async () => {
    fetchPodcastFeed.mockResolvedValue({
      podcast: { id: 'podcast-1', feedUrl: podcast.url, title: podcast.name, author: 'Actual Feed Author', description: '', categories: [], episodesCount: 1 },
      episodes: [{
        id: 'episode-1', podcastId: 'podcast-1', guid: 'episode-guid-1', title: 'A Fixture Episode', description: 'Synthetic test episode',
        publishedDate: '2026-12-01', duration: '10:00', audioUrl: 'https://audio.example.test/fixture.mp3', mimeType: 'audio/mpeg', episodeNumber: 1,
      }],
    })
    getProgress.mockReturnValue({ positionMs: 125000, isFinished: false })
    await act(async () => root.render(<PodcastFeedModal isOpen onClose={() => {}} podcast={{ ...podcast, provider: 'Catalogue Provider' }} />))
    await vi.waitFor(() => expect(mount.querySelector('[aria-label="Play A Fixture Episode"]')?.textContent).toContain('Resume'))

    await act(async () => mount.querySelector<HTMLButtonElement>('[aria-label="Play A Fixture Episode"]')?.click())
    expect(store.mediaLibrary.playAudio).toHaveBeenCalledWith(expect.objectContaining({
      id: 'episode-1',
      name: 'A Fixture Episode',
      provider: 'Actual Feed Author',
      streamUrl: 'https://audio.example.test/fixture.mp3',
      mediaType: 'podcast',
    }))
    expect(toast).toHaveBeenCalledWith('Resuming: A Fixture Episode')

    await act(async () => mount.querySelector<HTMLButtonElement>('.podcast-feed-header-actions button')?.click())
    expect(saveSubscription).toHaveBeenCalledWith(expect.objectContaining({ author: 'Actual Feed Author' }), expect.any(Array), 'profile-1')
  })
})
