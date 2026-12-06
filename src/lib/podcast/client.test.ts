// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchFeedXml, inNativeShell } from '../native'
import { fetchPodcastFeed } from './client'

vi.mock('../native', async (load) => ({
  ...(await load<typeof import('../native')>()),
  fetchFeedXml: vi.fn(),
  inNativeShell: vi.fn(),
}))

afterEach(() => vi.restoreAllMocks())

describe('podcast feed client', () => {
  it('never fetches external podcast feeds from the browser preview', async () => {
    vi.mocked(inNativeShell).mockReturnValue(false)
    const browserFetch = vi.spyOn(globalThis, 'fetch')

    await expect(fetchPodcastFeed('https://feeds.example.test/show.xml')).rejects.toThrow('guarded native feed service')
    expect(browserFetch).not.toHaveBeenCalled()
    expect(fetchFeedXml).not.toHaveBeenCalled()
  })

  it('uses the guarded native feed command and parses RSS', async () => {
    vi.mocked(inNativeShell).mockReturnValue(true)
    vi.mocked(fetchFeedXml).mockResolvedValue('<rss version="2.0"><channel><title>Test show</title><item><title>Episode</title><enclosure url="https://audio.example.test/episode.mp3" type="audio/mpeg" /></item></channel></rss>')

    const result = await fetchPodcastFeed('https://feeds.example.test/show.xml')

    expect(fetchFeedXml).toHaveBeenCalledWith('https://feeds.example.test/show.xml', expect.stringContaining('application/rss+xml'))
    expect(result.podcast.title).toBe('Test show')
    expect(result.episodes).toHaveLength(1)
  })
})
