// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaResource } from '../data/personalLibrary'
import { PodcastFeedModal } from './PodcastFeedModal'

const { store, fetchPodcastFeed } = vi.hoisted(() => ({
  store: {
    activeProfile: { id: 'profile-1' },
    prefs: { demoMode: true },
    channelMode: 'demo',
    mediaLibrary: { playAudio: vi.fn(), addToQueue: vi.fn() },
  },
  fetchPodcastFeed: vi.fn(),
}))

vi.mock('../state/store', () => ({ useStore: () => store }))
vi.mock('../lib/podcast', () => ({ fetchPodcastFeed }))
vi.mock('../state/podcastSubscriptions', () => ({
  getEpisodePlaybackProgress: () => null,
  getPodcastEpisodes: () => [],
  saveEpisodePlaybackProgress: vi.fn(),
  savePodcastSubscription: vi.fn(),
  isPodcastSubscribed: () => false,
  removePodcastSubscription: vi.fn(),
}))
vi.mock('../lib/native', () => ({ startDownload: vi.fn() }))
vi.mock('./Dialog', () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./ui', () => ({ Art: () => null }))
vi.mock('./Toast', () => ({ useToast: () => () => {} }))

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
})
