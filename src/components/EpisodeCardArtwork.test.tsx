// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { artworkEngine } from '../data/artworkEngine'
import { DEFAULT_METADATA_CONFIG, saveMetadataConfig } from '../data/metadataProviders'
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

  const renderCard = async (episodeNumber: number, stillUrl?: string, sampleArtwork?: string, seriesBackdropUrl = "https://images.example.test/fixture-series-backdrop.jpg") => {
    await act(async () => root.render(
      <MemoryRouter>
        <StoreProvider initialDemo>
          <PlaybackProvider>
            <ToastProvider>
              <EpisodeCard
                to={`/watch/${encodeURIComponent(`episode:fixture-series/fixture-episode-${episodeNumber}`)}`}
                seriesId="fixture-series"
                itemRef={`episode:fixture-series/fixture-episode-${episodeNumber}`}
                seriesTitle="Fixture Series"
                episodeId={`fixture-episode-${episodeNumber}`}
                episodeTitle={`Fixture Episode ${episodeNumber}`}
                seasonNumber={2}
                episodeNumber={episodeNumber}
                stillUrl={stillUrl}
                sampleArtwork={sampleArtwork}
                seriesBackdropUrl={seriesBackdropUrl}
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
    expect(host.querySelector('.episode-fallback-tag')?.textContent).toBe('Series artwork · Still unavailable')
    expect(host.querySelector('.episode-fallback-tag')?.getAttribute('title')).toBe('Deliberate series artwork fallback')
    const control=host.querySelector('.episode-still')!
    const fallbackTag=host.querySelector('.episode-fallback-tag')!
    expect(fallbackTag.closest('.episode-still')).toBeNull()
    expect(fallbackTag.parentElement?.className).toBe('episode-still-status')
    expect(control.getAttribute('aria-describedby')).toBe(fallbackTag.id)
    expect(host.querySelectorAll(`[id="${fallbackTag.id}"]`)).toHaveLength(1)

    await renderCard(8, 'https://images.example.test/fixture-other-episode.jpg')
    expect(host.querySelector('.episode-fallback-tag')).toBeNull()
    await act(async () => image().dispatchEvent(new Event('error')))
    await act(async () => image().dispatchEvent(new Event('error')))
    expect(host.querySelector('.episode-fallback-tag')?.textContent).toBe('Still unavailable')
    expect(host.querySelector('.episode-fallback-tag')?.hasAttribute('title')).toBe(false)
  })

  it('uses the exact episode still and the series backdrop when that episode has no still', async () => {
    await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tvmazeEnabled:true})
    artworkEngine.registerRecord({
      id: 'episode:still:fixture-series:2:1',
      contentId: 'episode:fixture-series/fixture-episode-1',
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

    // The same registry key/coordinates cannot substitute a different full episode owner.
    const exact=artworkEngine.getArtwork('episode:still:fixture-series:2:1','episode-still')!
    artworkEngine.registerRecord({...exact,contentId:'episode:fixture-series/foreign-episode'})
    await renderCard(1)
    // registerRecord is a source-level fixture mutation; force a checked metadata revision.
    await act(async()=>{window.dispatchEvent(new Event('kinora:metadata-config-changed'))})
    expect(host.querySelector<HTMLImageElement>('.episode-card-art img')?.getAttribute('src')).toBe('https://images.example.test/fixture-series-backdrop.jpg')
    artworkEngine.registerRecord(exact)
    await act(async()=>{window.dispatchEvent(new Event('kinora:metadata-config-changed'))})
    expect(host.querySelector<HTMLImageElement>('.episode-card-art img')?.getAttribute('src')).toBe('https://images.example.test/fixture-s2e1.jpg')

    await act(async()=>{await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tvmazeEnabled:false})})
    expect(host.querySelector<HTMLImageElement>('.episode-card-art img')?.getAttribute('src')).toBe('https://images.example.test/fixture-series-backdrop.jpg')
    await renderCard(2)
    expect(host.querySelector<HTMLImageElement>('.episode-card-art img')?.getAttribute('src')).toBe('https://images.example.test/fixture-series-backdrop.jpg')
    expect(host.textContent).toContain('Still unavailable')
  })
  it('labels decorative sample illustration only as a fallback and preserves an exact supplied still',async()=>{
    const sample='/art/kingsmoor.jpg', exact='/fixture/exact.jpg'
    await renderCard(9,undefined,sample,'')
    let image=host.querySelector<HTMLImageElement>('.episode-card-art img')!
    expect(image.getAttribute('src')).toBe(sample)
    Object.defineProperties(image,{naturalWidth:{value:640},naturalHeight:{value:360},complete:{value:true}})
    await act(async()=>image.dispatchEvent(new Event('load')))
    expect(host.querySelector('.episode-fallback-tag')?.textContent).toBe('Sample art · Still unavailable')
    await renderCard(10,exact,sample,'')
    image=host.querySelector<HTMLImageElement>('.episode-card-art img')!
    expect(image.getAttribute('src')).toBe(exact)
    expect(host.querySelector('.episode-fallback-tag')).toBeNull()
  })

  it('does not credit a decoded portrait as an individual episode still; preserves 4:3 and deliberate backdrop fallback',async()=>{
    const portrait='/fixture/portrait.png',backdrop='https://images.example.test/fixture-series-backdrop.jpg'
    const decode=async(w:number,h:number)=>{
      const img=host.querySelector<HTMLImageElement>('.episode-card-art img:not(.art-ambient-blur)')!
      Object.defineProperties(img,{naturalWidth:{value:w},naturalHeight:{value:h}})
      await act(async()=>img.dispatchEvent(new Event('load')))
    }
    await renderCard(11,portrait)
    await decode(6,9)
    expect(host.querySelector('.episode-card-art img')?.getAttribute('src')).toBe(backdrop)
    await decode(16,9)
    expect(host.querySelector('.episode-fallback-tag')?.textContent).toBe('Series artwork · Still unavailable')
    await renderCard(12,'/fixture/archived-4x3.png')
    await decode(640,480)
    expect(host.querySelector('.episode-card-art img')?.getAttribute('src')).toBe('/fixture/archived-4x3.png')
    expect(host.querySelector('.episode-fallback-tag')).toBeNull()
  })

})
