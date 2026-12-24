// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EpisodeDetailModal } from './EpisodeDetailModal'
import { artworkEngine } from '../data/artworkEngine'
import { DEFAULT_METADATA_CONFIG, saveMetadataConfig } from '../data/metadataProviders'
import { clearCustomArtworksForTesting, saveCustomArtwork } from '../state/customArtwork'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const { store, toast } = vi.hoisted(() => ({
  toast: vi.fn(),
  store: {
    demoTitles: true,
    prefs: { showMediaRatings: true },
    activeProfile: { id: 'default' },
    library: { watched: [] as string[], watchlist: [] as string[] },
    setWatched: () => {},
    toggleWatchlist: () => {},
    setSavedMembershipChecked: vi.fn(() => ({ status: 'storage' })),
  },
}))

vi.mock('../state/store', () => ({ useStore: () => store, progressOf: () => null }))
vi.mock('./Toast', () => ({ useToast: () => toast }))

describe('EpisodeDetailModal focus lifecycle', () => {
  let root: Root
  let mount: HTMLDivElement
  let opener: HTMLButtonElement

  const renderModal = (open: boolean, getReturnFocusFallback?: () => HTMLElement | null) => (
    <MemoryRouter>
      <EpisodeDetailModal
        open={open}
        onClose={() => {}}
        getReturnFocusFallback={getReturnFocusFallback}
        seriesId="series-1"
        seriesTitle="Example Series"
        seriesClassification={{ rating: '15', system: 'auto', origin: 'authored-sample' }}
        seasonNumber={1}
        episodesInSeason={[{ id: 'episode-1', number: 1, title: 'Pilot' }]}
        currentEpisodeId="episode-1"
        onSelectEpisode={() => {}}
      />
    </MemoryRouter>
  )

  const currentStill = () => mount.querySelector<HTMLImageElement>('.episode-detail-hero img')!
  const loadStill = () => act(async () => {
    Object.defineProperties(currentStill(), { naturalWidth: { value: 640, configurable: true }, naturalHeight: { value: 360, configurable: true } })
    currentStill().dispatchEvent(new Event('load'))
  })

  const failStill = () => act(async () => {
    // Happy DOM retains the synthetic dimensions on the reused node. Failed image data should have none.
    Object.defineProperties(currentStill(), { naturalWidth: { value: 0, configurable: true }, naturalHeight: { value: 0, configurable: true } })
    currentStill().dispatchEvent(new Event('error'))
  })

  beforeEach(() => {
    clearCustomArtworksForTesting()
    store.prefs.showMediaRatings = true
    toast.mockClear()
    store.setSavedMembershipChecked.mockClear()
    const host = document.createElement('div')
    opener = document.createElement('button')
    opener.textContent = 'Open episode details'
    host.append(opener)
    mount = document.createElement('div')
    host.append(mount)
    document.body.append(host)
    root = createRoot(mount)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    mount.parentElement?.remove()
    await saveMetadataConfig(DEFAULT_METADATA_CONFIG)
  })

  it('labels the series rating only when the profile enables media ratings', async () => {
    await act(async () => root.render(renderModal(true)))
    const rating = () => mount.querySelector('[aria-label="Series sample content rating: 15"]')
    expect(rating()).not.toBeNull()
    expect(mount.querySelector('[aria-label="Sample content rating: 15"]')).toBeNull()
    store.prefs.showMediaRatings = false
    await act(async () => root.render(renderModal(true)))
    expect(rating()).toBeNull()
    store.prefs.showMediaRatings = true
    await act(async () => root.render(renderModal(true)))
    expect(rating()).not.toBeNull()
  })

  it('does not claim an episode watchlist change when its owner refuses storage', async () => {
    await act(async () => root.render(renderModal(true)))
    const button = [...mount.querySelectorAll<HTMLButtonElement>('button')].find((el) => el.textContent?.includes('Add to Watchlist'))
    expect(button).toBeDefined()
    expect(button?.getAttribute('aria-pressed')).toBe('false')
    await act(async () => button!.click())
    expect(store.setSavedMembershipChecked).toHaveBeenCalledWith('watchlist','episode:series-1/episode-1',true)
    expect(button?.getAttribute('aria-pressed')).toBe('false')
    expect(toast).toHaveBeenCalledWith('Could not update your watchlist. Your previous selection is unchanged.')
  })

  it('moves focus into the dialog, traps Tab, and restores focus after closing', async () => {
    opener.focus()
    await act(async () => root.render(renderModal(true)))

    const closeButton = mount.querySelector<HTMLButtonElement>('[aria-label="Close episode details"]')!
    expect(document.activeElement).toBe(closeButton)
    expect(mount.querySelector('.episode-detail-hero-play')).toBeNull()
    expect(mount.querySelector('h1')?.textContent).toBe('Pilot')
    expect(mount.textContent?.match(/S01 E01/g)).toHaveLength(1)
    expect(mount.textContent).toContain('Sample activity is simulated and separate from your personal history.')

    await act(async () => {
      closeButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    })
    const focusable = mount.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )
    const lastControl = focusable[focusable.length - 1]
    expect(lastControl).toBeDefined()
    expect(document.activeElement).toBe(lastControl)

    await act(async () => {
      lastControl?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(closeButton)

    await act(async () => root.render(renderModal(false)))
    expect(document.activeElement).toBe(opener)
  })

  it('uses the latest owner fallback only if the opener was removed', async () => {
    const stale = document.createElement('button')
    const active = document.createElement('button')
    opener.after(stale, active)
    opener.focus()
    await act(async () => root.render(renderModal(true, () => stale)))
    await act(async () => root.render(renderModal(true, () => active)))
    opener.remove()
    await act(async () => root.render(renderModal(false, () => active)))
    expect(document.activeElement).toBe(active)
  })

  it('keeps focused episode navigation inside the dialog at both season boundaries', async () => {
    function Season() {
      const [id, select] = useState('one')
      return <EpisodeDetailModal open onClose={() => {}} seriesId="series-1" seriesTitle="Example Series"
        seasonNumber={1} episodesInSeason={[
          { id: 'one', number: 1, title: 'First' },
          { id: 'two', number: 2, title: 'Middle' },
          { id: 'three', number: 3, title: 'Finale' },
        ]} currentEpisodeId={id} onSelectEpisode={select} />
    }
    const nav = (side: 'prev' | 'next') =>
      mount.querySelector<HTMLButtonElement>(`button.episode-nav-link.is-${side}`)!
    await act(async () => root.render(<MemoryRouter><Season /></MemoryRouter>))
    const next = nav('next')
    next.focus()
    await act(async () => next.click())
    expect(mount.querySelector('h1')?.textContent).toBe('Middle')
    expect(document.activeElement).toBe(nav('next'))
    await act(async () => next.click())
    expect(mount.querySelector('h1')?.textContent).toBe('Finale')
    expect(next.isConnected).toBe(false)
    expect(document.activeElement).toBe(nav('prev'))
    await act(async () => nav('prev').click())
    const prev = nav('prev')
    expect(document.activeElement).toBe(prev)
    await act(async () => prev.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })))
    expect(mount.querySelector('h1')?.textContent).toBe('First')
    expect(prev.isConnected).toBe(false)
    expect(document.activeElement).toBe(nav('next'))
  })

  it('keeps playback actions available for a connected episode source', async () => {
    await act(async () => root.render(
      <MemoryRouter>
        <EpisodeDetailModal
          open playable onClose={() => {}} seriesId="xt:source:series" seriesTitle="Example Series"
          seasonNumber={1} episodesInSeason={[{ id: 'episode-1', number: 1, title: 'Pilot' }]}
          currentEpisodeId="episode-1" onSelectEpisode={() => {}}
        />
      </MemoryRouter>,
    ))
    expect(mount.querySelector('.episode-detail-hero-play')).not.toBeNull()
    expect(mount.querySelectorAll('.episode-detail-hero-play')).toHaveLength(1)
    expect(mount.querySelectorAll('a')).toHaveLength(1)
    expect(mount.querySelector('a')?.getAttribute('href')).toBe('/watch/episode%3Axt%3Asource%3Aseries%2Fepisode-1')
    expect(mount.querySelector('a')?.getAttribute('aria-label')).toBe('Play S01 E01: Pilot')
    expect(mount.querySelector('.episode-detail-actions')?.textContent).not.toMatch(/Watch Now|Resume Episode/)
  })

  it('shows the provider season numbers as supplied', async () => {
    const onSelectSeason = vi.fn()
    await act(async () => root.render(
      <MemoryRouter>
        <EpisodeDetailModal
          open onClose={() => {}} seriesId="xt:source:series" seriesTitle="Example Series"
          seasonNumber={2} availableSeasonNumbers={[0, 2, 5]}
          episodesInSeason={[{ id: 'episode-2', number: 1, title: 'Pilot' }]}
          currentEpisodeId="episode-2" onSelectEpisode={() => {}} onSelectSeason={onSelectSeason}
        />
      </MemoryRouter>,
    ))
    expect(Array.from(mount.querySelectorAll('.episode-season-tabs button'), (button) => button.textContent)).toEqual([
      'Season 0', 'Season 2', 'Season 5',
    ])
    await act(async () => mount.querySelectorAll<HTMLButtonElement>('.episode-season-tabs button')[2]?.click())
    expect(onSelectSeason).toHaveBeenCalledWith(5)
  })

  it('does not silently show the first episode for an invalid episode id', async () => {
    await act(async () => root.render(
      <MemoryRouter>
        <EpisodeDetailModal
          open onClose={() => {}} seriesId="xt:source:series" seriesTitle="Example Series"
          seasonNumber={1} episodesInSeason={[{ id: 'episode-1', number: 1, title: 'Pilot' }]}
          currentEpisodeId="missing" onSelectEpisode={() => {}}
        />
      </MemoryRouter>,
    ))
    expect(mount.querySelector('[role="dialog"]')).toBeNull()
  })

  it('uses the series backdrop instead of same-title artwork from another series identity', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true })
    artworkEngine.registerRecord({
      id: 'episode:still:unrelated-series:1:1',
      contentId: 'episode:still:unrelated-series:1:1',
      artworkType: 'episode-still',
      title: 'Twin Show S1E1',
      seasonNumber: 1,
      episodeNumber: 1,
      sourceUrl: 'https://images.example.test/wrong-series-still.jpg',
      sourceProvider: 'tvmaze',
      aspectRatio: '16:9',
      orientation: 'landscape',
      retrievalTime: Date.now(),
      verificationStatus: 'verified',
      confidence: 1,
      cacheKey: 'episode:still:unrelated-series:1:1',
    })
    await act(async () => root.render(
      <MemoryRouter>
        <EpisodeDetailModal
          open onClose={() => {}} seriesId="target-series" seriesTitle="Twin Show"
          seriesBackdropUrl="https://images.example.test/target-series-backdrop.jpg"
          seasonNumber={1} episodesInSeason={[{ id: 'target-episode', number: 1, title: 'Pilot' }]}
          currentEpisodeId="target-episode" onSelectEpisode={() => {}}
        />
      </MemoryRouter>,
    ))

    expect(mount.querySelector<HTMLImageElement>('.episode-detail-hero img')?.getAttribute('src')).toBe('https://images.example.test/target-series-backdrop.jpg')
    expect(mount.textContent).not.toContain('series backdrop shown')
    await loadStill()
    expect(mount.textContent).toContain('Episode-specific still unavailable (series backdrop shown)')
  })

  it('labels a source backdrop alias rather than attributing it as an episode still', async () => {
    const backdrop = 'https://images.example.test/target-series-backdrop.jpg'
    await act(async () => root.render(
      <MemoryRouter>
        <EpisodeDetailModal open onClose={() => {}} seriesId="target-series" seriesTitle="Twin Show"
          seriesBackdropUrl={backdrop}
          seasonNumber={1} episodesInSeason={[{ id: 'target-episode', number: 1, title: 'Pilot', still: backdrop }]}
          currentEpisodeId="target-episode" onSelectEpisode={() => {}} />
      </MemoryRouter>,
    ))
    expect(currentStill().getAttribute('src')).toBe(backdrop)
    expect(mount.textContent).not.toContain('series backdrop shown')
    await loadStill()
    expect(mount.textContent).toContain('Episode-specific still unavailable (series backdrop shown)')
    expect(mount.querySelector('[aria-label="Artwork source"]')).toBeNull()
  })

  it('refuses exact-key aliases with wrong coordinate or owner and imported alias records', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true })
    const backdrop = 'https://images.example.test/decoy-backdrop.jpg'
    for (const [seriesId, owner, number] of [['modal-owner', 'episode:wrong-owner/pilot', 1], ['modal-owner', 'episode:still:modal-owner:1:1', 2], ['xt:source:42', 'episode:still:xt:source:42:1:1', 1]] as const) {
      const key = `episode:still:${seriesId}:1:1`
      artworkEngine.registerRecord({
        id: key, contentId: owner, artworkType: 'episode-still', title: 'Pilot',
        seasonNumber: 1, episodeNumber: number, sourceUrl: 'https://images.example.test/decoy-still.jpg',
        sourceProvider: 'tvmaze', aspectRatio: '16:9', orientation: 'landscape',
        retrievalTime: Date.now(), verificationStatus: 'verified', confidence: 1, cacheKey: key,
      })
      await act(async () => root.render(<MemoryRouter>
        <EpisodeDetailModal open onClose={() => {}} seriesId={seriesId} seriesTitle="Owner"
          seriesBackdropUrl={backdrop} seasonNumber={1} episodesInSeason={[{id:'pilot',number:1,title:'Pilot'}]}
          currentEpisodeId="pilot" onSelectEpisode={() => {}} />
      </MemoryRouter>))
      expect(currentStill().getAttribute('src')).toBe(backdrop)
      await loadStill()
      expect(mount.textContent).not.toContain('Artwork from TVmaze')
    }
  })

  it('refuses decoded wrong-aspect episode art and labels the actual owner fallback',async()=>{
    const portrait='/fixture/portrait.png',backdrop='/fixture/series-backdrop.png'
    await act(async()=>root.render(<MemoryRouter>
      <EpisodeDetailModal open onClose={()=>{}} seriesId="aspect-owner" seriesTitle="Aspect owner"
        seriesBackdropUrl={backdrop} seasonNumber={1} episodesInSeason={[{id:'pilot',number:1,title:'Pilot',still:portrait}]}
        currentEpisodeId="pilot" onSelectEpisode={()=>{}}/>
    </MemoryRouter>))
    expect(currentStill().getAttribute('src')).toBe(portrait)
    Object.defineProperties(currentStill(),{naturalWidth:{value:6,configurable:true},naturalHeight:{value:9,configurable:true}})
    await act(async()=>currentStill().dispatchEvent(new Event('load')))
    expect(currentStill().getAttribute('src')).toBe(backdrop)
    await loadStill()
    expect(mount.textContent).toContain('Episode-specific still unavailable (series backdrop shown)')
    expect(mount.querySelector('[aria-label="Artwork source"]')).toBeNull()
  })

  it('obeys explicit metadata-first versus source-first exact still precedence and decoded fallback provenance',async()=>{
    const id='precedence-fixture',key=`episode:still:${id}:1:1`
    const metadata='https://images.example.test/metadata-still.jpg',supplied='/fixture/source-still.png'
    await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tvmazeEnabled:true,artworkSourcePreference:'metadata-first'})
    artworkEngine.registerRecord({id:key,contentId:`episode:${id}/pilot`,artworkType:'episode-still',title:'Pilot',seasonNumber:1,episodeNumber:1,
      sourceUrl:metadata,sourceProvider:'tvmaze',aspectRatio:'16:9',orientation:'landscape',retrievalTime:Date.now(),
      verificationStatus:'verified',confidence:1,cacheKey:key,attribution:'TVmaze fixture'})
    const render=()=>act(async()=>root.render(<MemoryRouter>
      <EpisodeDetailModal open onClose={()=>{}} seriesId={id} seriesTitle="Precedence fixture" seasonNumber={1}
        episodesInSeason={[{id:'pilot',number:1,title:'Pilot',still:supplied}]} currentEpisodeId="pilot" onSelectEpisode={()=>{}}/>
    </MemoryRouter>))
    await render();expect(currentStill().getAttribute('src')).toBe(metadata)
    await loadStill();expect(mount.textContent).toContain('Artwork from TVmaze')
    await failStill();expect(currentStill().getAttribute('src')).toBe(supplied)
    await loadStill();expect(mount.textContent).toContain('Source episode still');expect(mount.textContent).not.toContain('Artwork from TVmaze')
    // Nonlocal local-first has the same effective candidate order as metadata-first.
    // Changing the preference without a new source/admission must not silently
    // retry the exact failed decoder candidate or take away the valid fallback.
    await act(async()=>{await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tvmazeEnabled:true,artworkSourcePreference:'local-first'})})
    expect(currentStill().getAttribute('src')).toBe(supplied)
    expect(mount.textContent).toContain('Source episode still')
    // A genuinely different source priority invalidates the candidate order.
    await act(async()=>{await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tvmazeEnabled:true,artworkSourcePreference:'provider-first'})})
    expect(currentStill().getAttribute('src')).toBe(supplied)
    await loadStill();expect(mount.textContent).toContain('Source episode still')
    // Changing provider-first to local-first now starts a fresh exact ordered
    // candidate generation in the same mounted component, proving reactivity.
    await act(async()=>{await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tvmazeEnabled:true,artworkSourcePreference:'local-first'})})
    expect(currentStill().getAttribute('src')).toBe(metadata)
    await loadStill();expect(mount.textContent).toContain('Artwork from TVmaze')
    await act(async()=>{await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tvmazeEnabled:false,artworkSourcePreference:'metadata-first'})})
    expect(currentStill().getAttribute('src')).toBe(supplied)
    expect(mount.textContent).not.toContain('Artwork from TVmaze')
  })

  it('credits a verified metadata provider only after decoding its still and not its fallback', async () => {
    await saveMetadataConfig({ ...DEFAULT_METADATA_CONFIG, tvmazeEnabled: true })
    artworkEngine.registerRecord({
      id: 'episode:still:target-series:1:1',
      contentId: 'episode:still:target-series:1:1',
      artworkType: 'episode-still',
      title: 'Twin Show S1E1',
      seasonNumber: 1,
      episodeNumber: 1,
      sourceUrl: 'https://images.example.test/target-series-still.jpg',
      sourceProvider: 'tvmaze',
      aspectRatio: '16:9',
      orientation: 'landscape',
      retrievalTime: Date.now(),
      verificationStatus: 'verified',
      confidence: 1,
      cacheKey: 'episode:still:target-series:1:1',
      attribution: 'Television schedule data and episode stills provided by TVmaze.',
    })
    await act(async () => root.render(
      <MemoryRouter>
        <EpisodeDetailModal
          open onClose={() => {}} seriesId="target-series" seriesTitle="Twin Show"
          seriesBackdropUrl="https://images.example.test/target-series-backdrop.jpg"
          seasonNumber={1} episodesInSeason={[{ id: 'target-episode', number: 1, title: 'Pilot' }]}
          currentEpisodeId="target-episode" onSelectEpisode={() => {}}
        />
      </MemoryRouter>,
    ))

    expect(mount.textContent).not.toContain('Artwork from TVmaze')
    await loadStill()
    expect(mount.textContent).toContain('Artwork from TVmaze')
    expect(mount.querySelector('[aria-label="Artwork source"]')?.getAttribute('title')).toContain('provided by TVmaze')
    await failStill()
    expect(currentStill().getAttribute('src')).toBe('https://images.example.test/target-series-backdrop.jpg')
    expect(mount.textContent).not.toContain('Artwork from TVmaze')
    expect(mount.textContent).not.toContain('series backdrop shown')
    await loadStill()
    expect(mount.textContent).toContain('Episode-specific still unavailable (series backdrop shown)')
    await failStill()
    expect(mount.textContent).toContain('Episode still unavailable')
    expect(mount.textContent).not.toContain('series backdrop shown')

  })

  it('uses an episode-scoped custom still without borrowing it for another series with the same episode id', async () => {
    const dataUrl = 'data:image/png;base64,fixture'
    saveCustomArtwork({
      contentId: 'episode:fixture-series/episode-1', title: 'Pilot', artworkType: 'episode-still', aspectRatio: '16:9',
      dataUrl, fileName: 'fixture.png', fileSize: 19, width: 640, height: 360, mimeType: 'image/png',
    })
    const show = (seriesId: string) => act(async () => root.render(
      <MemoryRouter>
        <EpisodeDetailModal
          open onClose={() => {}} seriesId={seriesId} seriesTitle="Example Series" seasonNumber={1}
          episodesInSeason={[{ id: 'episode-1', number: 1, title: 'Pilot', still: '/fixture/episode-still.jpg' }]}
          currentEpisodeId="episode-1" onSelectEpisode={() => {}}
        />
      </MemoryRouter>,
    ))
    await show('fixture-series')
    expect(currentStill().getAttribute('src')).toBe(dataUrl)
    await loadStill()
    expect(mount.textContent).toContain('Your episode still')
    await show('different-series')
    expect(currentStill().getAttribute('src')).toBe('/fixture/episode-still.jpg')
    expect(mount.textContent).not.toContain('Your episode still')
  })

  it('does not carry the previous decoded fallback receipt into a changed candidate for the same episode', async () => {
    const render=(still?:string)=>act(async()=>root.render(<MemoryRouter><EpisodeDetailModal
      open onClose={()=>{}} seriesId="fixture-series" seriesTitle="Example Series" seasonNumber={1}
      seriesBackdropUrl="/fixture/series-backdrop.jpg"
      episodesInSeason={[{id:'episode-1',number:1,title:'Pilot',still}]}
      currentEpisodeId="episode-1" onSelectEpisode={()=>{}}/></MemoryRouter>))
    await render()
    const retired=currentStill()
    expect(retired.getAttribute('src')).toBe('/fixture/series-backdrop.jpg')
    await loadStill()
    expect(mount.textContent).toContain('Episode-specific still unavailable (series backdrop shown)')
    await render('/fixture/actual-episode.jpg')
    expect(currentStill()).not.toBe(retired)
    expect(currentStill().getAttribute('src')).toBe('/fixture/actual-episode.jpg')
    expect(mount.textContent).not.toContain('series backdrop shown')
    await act(async()=>retired.dispatchEvent(new Event('load')))
    expect(mount.textContent).not.toContain('series backdrop shown')
    await loadStill()
    expect(mount.textContent).not.toContain('Episode-specific still unavailable')
  })

  it('labels a decoded fictional sample illustration without attributing it as an episode still',async()=>{
    await act(async()=>root.render(<MemoryRouter><EpisodeDetailModal open onClose={()=>{}} seriesId="sample-series" seriesTitle="Sample" seasonNumber={1} episodesInSeason={[{id:'sample-ep',number:1,title:'Pilot',sampleArtwork:'/art/kingsmoor.jpg'}]} currentEpisodeId="sample-ep" onSelectEpisode={()=>{}}/></MemoryRouter>))
    expect(currentStill().getAttribute('src')).toBe('/art/kingsmoor.jpg')
    await loadStill()
    expect(mount.textContent).toContain('Episode-specific still unavailable (sample artwork shown)')
    expect(mount.querySelector('[aria-label="Artwork source"]')).toBeNull()
  })

})
