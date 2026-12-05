// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { artworkEngine } from '../data/artworkEngine'
import { useArtwork } from './useArtwork'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('useArtwork local media identity', () => {
  let root: Root
  let host: HTMLDivElement
  let current: ReturnType<typeof useArtwork> | null = null

  function Harness({ mediaId, localArt, type = 'movie-poster' }: { mediaId: string; localArt: string | null; type?: 'movie-poster' | 'movie-backdrop' }) {
    current = useArtwork({ contentId: `local:${mediaId}`, localMediaId: mediaId, localArt, title: `Local ${mediaId}`, type, autoEnrich: false })
    return null
  }

  beforeEach(() => {
    current = null
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('does not show a prior media item or artwork variant while the next one loads', async () => {
    const prior = 'data:image/png;base64,AAAA'
    await act(async () => root.render(<Harness mediaId="first" localArt={prior} />))
    expect(current?.provider).toBe('local')
    expect(current?.src).toBe(prior)

    await act(async () => root.render(<Harness mediaId="second" localArt={null} />))
    expect(current?.src).not.toBe(prior)

    await act(async () => root.render(<Harness mediaId="first" localArt={null} type="movie-backdrop" />))
    expect(current?.src).not.toBe(prior)
  })

  it('retries visible enrichment candidates when the artwork registry changes', async () => {
    const request = vi.spyOn(artworkEngine, 'requestEnrichment').mockImplementation(() => {})
    await act(async () => root.render(
      <ProviderHarness />,
    ))
    expect(request).toHaveBeenCalledTimes(1)

    await act(async () => {
      artworkEngine.registerArtwork({
        id: 'unrelated', contentId: 'unrelated', artworkType: 'movie-poster', title: 'Unrelated',
        sourceUrl: 'https://images.example.com/poster.jpg', sourceProvider: 'tmdb', aspectRatio: '2:3',
        orientation: 'portrait', retrievalTime: Date.now(), verificationStatus: 'verified', confidence: 1,
        cacheKey: 'unrelated',
      })
    })
    expect(request).toHaveBeenCalledTimes(2)
  })
})

function ProviderHarness() {
  useArtwork({
    contentId: 'movie:visible-provider', title: 'Visible Provider', type: 'movie-poster',
    providerArt: 'https://images.example.com/provider.jpg', autoEnrich: true,
  })
  return null
}
