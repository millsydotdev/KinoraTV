// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EpisodeDetailModal } from './EpisodeDetailModal'
import { artworkEngine } from '../data/artworkEngine'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const { store } = vi.hoisted(() => ({
  store: {
    demoTitles: true,
    library: { watched: [] as string[], watchlist: [] as string[] },
    setWatched: () => {},
    toggleWatchlist: () => {},
  },
}))

vi.mock('../state/store', () => ({ useStore: () => store, progressOf: () => null }))
vi.mock('./Toast', () => ({ useToast: () => () => {} }))

describe('EpisodeDetailModal focus lifecycle', () => {
  let root: Root
  let mount: HTMLDivElement
  let opener: HTMLButtonElement

  const renderModal = (open: boolean) => (
    <MemoryRouter>
      <EpisodeDetailModal
        open={open}
        onClose={() => {}}
        seriesId="series-1"
        seriesTitle="Example Series"
        seasonNumber={1}
        episodesInSeason={[{ id: 'episode-1', number: 1, title: 'Pilot' }]}
        currentEpisodeId="episode-1"
        onSelectEpisode={() => {}}
      />
    </MemoryRouter>
  )

  beforeEach(() => {
    const host = document.createElement('div')
    opener = document.createElement('button')
    opener.textContent = 'Open episode details'
    host.append(opener)
    mount = document.createElement('div')
    host.append(mount)
    document.body.append(host)
    root = createRoot(mount)
  })

  afterEach(() => {
    act(() => root.unmount())
    mount.parentElement?.remove()
  })

  it('moves focus into the dialog, traps Tab, and restores focus after closing', async () => {
    opener.focus()
    await act(async () => root.render(renderModal(true)))

    const closeButton = mount.querySelector<HTMLButtonElement>('[aria-label="Close episode details"]')!
    expect(document.activeElement).toBe(closeButton)
    expect(mount.querySelector('.episode-detail-hero-play')).toBeNull()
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
    expect(mount.textContent).toContain('Episode-specific still unavailable (series backdrop shown)')
  })

  it('shows the verified metadata provider beside the episode still', async () => {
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
          seasonNumber={1} episodesInSeason={[{ id: 'target-episode', number: 1, title: 'Pilot' }]}
          currentEpisodeId="target-episode" onSelectEpisode={() => {}}
        />
      </MemoryRouter>,
    ))

    expect(mount.textContent).toContain('Artwork from TVmaze')
    expect(mount.querySelector('[aria-label="Artwork source"]')?.getAttribute('title')).toContain('provided by TVmaze')
  })
})
