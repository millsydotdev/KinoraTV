// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { artworkEngine } from '../data/artworkEngine'
import { PlaybackProvider } from '../state/playbackContext'
import { StoreProvider } from '../state/store'
import { ToastProvider } from './Toast'
import { EpisodeCard } from './Tiles'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('EpisodeCard artwork identity and fallback', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    localStorage.clear()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  const renderCard = async (episodeNumber: number, stillUrl?: string) => {
    await act(async () => root.render(
      <MemoryRouter>
        <StoreProvider initialDemo>
          <PlaybackProvider>
            <ToastProvider>
              <EpisodeCard
                to="/watch/episode:fixture-series/fixture-episode"
                seriesId="series:fixture-series"
                seriesTitle="Fixture Series"
                episodeId={`fixture-episode-${episodeNumber}`}
                episodeTitle={`Fixture Episode ${episodeNumber}`}
                seasonNumber={2}
                episodeNumber={episodeNumber}
                stillUrl={stillUrl}
                seriesBackdropUrl="https://images.example.test/fixture-series-backdrop.jpg"
              />
            </ToastProvider>
          </PlaybackProvider>
        </StoreProvider>
      </MemoryRouter>,
    ))
  }

  it("does not present the feed's series backdrop alias as a verified episode still", async () => {
    const backdrop = 'https://images.example.test/fixture-series-backdrop.jpg'
    await renderCard(3, backdrop)
    expect(host.querySelector<HTMLImageElement>('.episode-card-art img')?.getAttribute('src')).toBe(backdrop)
    expect(host.textContent).toContain('Still unavailable')
  })

  it('tries the exact series backdrop only after a failed still, and resets the fallback for a different episode', async () => {
    const still = 'https://images.example.test/fixture-still-corrupt.jpg'
    const backdrop = 'https://images.example.test/fixture-series-backdrop.jpg'
    const image = () => host.querySelector<HTMLImageElement>('.episode-card-art img')!
    await renderCard(7, still)
    expect(image().getAttribute('src')).toBe(still)
    expect(host.querySelector('.episode-fallback-tag')).toBeNull()

    await act(async () => image().dispatchEvent(new Event('error')))
    const fallback = image()
    expect(fallback.getAttribute('src')).toBe(backdrop)
    expect(host.querySelector('.episode-fallback-tag')).toBeNull()
    Object.defineProperties(fallback, {
      naturalWidth: { value: 640 },
      naturalHeight: { value: 360 },
      complete: { value: true },
    })
    await act(async () => fallback.dispatchEvent(new Event('load')))
    expect(host.querySelector('.episode-fallback-tag')?.textContent).toBe('Still unavailable')
    expect(host.querySelector('.episode-fallback-tag')?.getAttribute('title')).toBe('Deliberate series artwork fallback')

    await renderCard(8, 'https://images.example.test/fixture-other-episode.jpg')
    expect(host.querySelector('.episode-fallback-tag')).toBeNull()
    await act(async () => image().dispatchEvent(new Event('error')))
    await act(async () => image().dispatchEvent(new Event('error')))
    expect(host.querySelector('.episode-fallback-tag')?.textContent).toBe('Still unavailable')
    expect(host.querySelector('.episode-fallback-tag')?.hasAttribute('title')).toBe(false)
  })

  it('uses the exact episode still and the series backdrop when that episode has no still', async () => {
    artworkEngine.registerRecord({
      id: 'episode:still:fixture-series:2:1',
      contentId: 'episode:still:fixture-series:2:1',
      artworkType: 'episode-still',
      title: 'Fixture Series S2E1',
      seasonNumber: 2,
      episodeNumber: 1,
      sourceUrl: 'https://images.example.test/fixture-s2e1.jpg',
      sourceProvider: 'tvmaze',
      aspectRatio: '16:9',
      orientation: 'landscape',
      retrievalTime: Date.now(),
      verificationStatus: 'verified',
      confidence: 1,
      cacheKey: 'episode:still:fixture-series:2:1',
    })

    await renderCard(1)
    expect(host.querySelector<HTMLImageElement>('.episode-card-art img')?.getAttribute('src')).toBe('https://images.example.test/fixture-s2e1.jpg')
    expect(host.querySelector('.episode-fallback-tag')).toBeNull()

    await renderCard(2)
    expect(host.querySelector<HTMLImageElement>('.episode-card-art img')?.getAttribute('src')).toBe('https://images.example.test/fixture-series-backdrop.jpg')
    expect(host.textContent).toContain('Still unavailable')
  })
})
