// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { StoreProvider, useStore } from '../state/store'
import { PODCAST_EPISODES_STORAGE_KEY, PODCAST_SUBSCRIPTIONS_STORAGE_KEY } from '../state/podcastSubscriptions'
import { RadioScreen } from './RadioScreen'
import { OPEN_AUDIO_NOW_PLAYING, type AudioNowPlayingRequest } from '../lib/audioNowPlaying'
import { MusicScreen } from './MusicScreen'
import { PodcastsScreen } from './PodcastsScreen'
import { AudiobooksScreen } from './AudiobooksScreen'
import { DocumentariesScreen } from './DocumentariesScreen'
import { BooksScreen } from './BooksScreen'
import { NewsScreen } from './NewsScreen'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Media Category Screens', () => {
  let root: Root
  let host: HTMLDivElement

  const mount = async (element: React.ReactNode, path = '/', fixture: Omit<ComponentProps<typeof StoreProvider>, 'children'> = {}) => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[path]}>
          <ToastProvider>
            <StoreProvider {...fixture}>
              <Routes>
                <Route path="*" element={element} />
              </Routes>
            </StoreProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
    })
  }

  const typeInto = async (selector: string, value: string) => {
    const el = document.querySelector<HTMLInputElement>(selector)!
    expect(el).not.toBeNull()
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }

  afterEach(async () => {
    localStorage.removeItem(PODCAST_SUBSCRIPTIONS_STORAGE_KEY)
    localStorage.removeItem(PODCAST_EPISODES_STORAGE_KEY)
    if (root) {
      await act(async () => {
        root.unmount()
      })
    }
    if (host) host.remove()
  })

  it('keeps the News desk ahead of external discovery without advertising unconnected publishers', async () => {
    await mount(<NewsScreen />, '/news')
    const panel = host.querySelector('.news-feed-panel')
    const directory = host.querySelector('.news-route-directory')
    expect(panel?.textContent).toContain('News desk')
    expect(directory?.textContent).toContain('Explore news sources')
    expect(panel!.compareDocumentPosition(directory!) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(host.querySelector('.media-hero-stats')).toBeNull()
    expect(panel?.querySelector('.news-feed-lead')).toBeNull()
  })

  it('resolves playable Radio recents and card controls against the current configured source', async () => {
    const address = (id: string) => 'https://author.example.test/' + id + '.wav'
    const fixtures = [
      { id: 'live-radio', name: 'Actual station', previous: address('live-radio'), enabled: true },
      { id: 'closed-radio', name: 'Disabled station', previous: address('closed-radio'), enabled: false },
      { id: 'edited-radio', name: 'Replaced station', previous: address('old'), enabled: true },
    ]
    const sources = fixtures.map(({ id, name }) => ({
      id, name, category: 'radio', resourceType: 'stream', subcategory: 'music-radio-stations', description: 'Owned catalogue fixture',
      provider: 'Authored', url: address(id), playbackUrl: address(id), playbackType: 'audio', supportedByKinora: true,
      verificationStatus: 'discovered', dateDiscovered: '2026-12-01', lastVerified: 'Not checked', tags: [],
    }))
    localStorage.setItem('kinora.personalMediaLibrary.v1', JSON.stringify({
      version: 1, items: Object.fromEntries(fixtures.map(({ id, enabled }) => [id, { resourceId: id, addedAt: 1, enabled, isFavourite:false }])),
      customResources: Object.fromEntries(sources.map((source) => [source.id, source])), lastUpdated:1,
    }))
    localStorage.setItem('kinora.recently_played_stations.v1', JSON.stringify([
      ...fixtures.map(({ id, name, previous }) => ({ id, name, streamUrl: previous, provider: 'Old credit', mediaType: 'radio' })),
      { id:'removed-radio', name:'Removed station', streamUrl:address('removed'), provider:'Old credit', mediaType:'radio' },
    ]))
    try {
      await mount(<RadioScreen />)
      const recent = host.querySelector('[aria-label="Recently played radio stations"]')
      expect(Array.from(recent!.querySelectorAll('button'), (button) => button.textContent?.trim())).toEqual(['Actual station'])
      const disabled = host.querySelector('[aria-label="Open details for Disabled station"]')?.closest('article')
      expect(disabled?.textContent).toContain('Disabled')
      expect(disabled?.querySelector('button[aria-label="Play stream"]')).toBeNull()
    } finally {
      localStorage.removeItem('kinora.personalMediaLibrary.v1')
      localStorage.removeItem('kinora.recently_played_stations.v1')
    }
  })

  it('renders Radio screen with directory resources', async () => {
    await mount(<RadioScreen />)
    const text = document.body.textContent ?? ''
    expect(text).toContain('Radio')
    expect(text).toContain('Internet radio directories')
    expect(document.querySelectorAll('.res-card').length).toBeGreaterThanOrEqual(1)
    expect(document.querySelector('.featured-sec')).toBeNull()
    expect(document.querySelector('.media-sec-title')?.textContent).toContain('Discovery sources')
    expect(text).toContain('No direct media in these discovery listings yet')
    const group = document.querySelector('section.media-result-section')!
    expect(group.textContent).toContain('These listings are sources, not individual items.')
    expect(group.querySelector('button[aria-label="Play stream"]')).toBeNull()
    const browse = host.querySelector('header.radio-browse')
    expect(browse?.querySelector('h2')?.textContent).toBe('Internet Radio & Broadcasters')
    expect(browse?.textContent).not.toMatch(/verified direct streams|commercial-free|high-fidelity feeds/i)
    expect(browse?.textContent).toMatch(/availability and supported formats depend on the source/i)
    expect(host.querySelector('section[aria-label="Selected radio station"]')).toBeNull()
    expect(host.querySelector('.radio-page-start canvas')).toBeNull()
    expect([...document.querySelectorAll('a')].some((item) => item.textContent?.includes('Return to setup'))).toBe(false)
  })

  it('filters Radio directories by search query', async () => {
    await mount(<RadioScreen />)
    await typeInto('.media-search-input', 'Radio Browser')
    const text = document.body.textContent ?? ''
    expect(text).toContain('Radio Browser')
  })

  it('offers a direct return to setup only on the Radio onboarding route', async () => {
    await mount(<RadioScreen />, '/radio?onboarding=radio')
    const link = [...document.querySelectorAll<HTMLAnchorElement>('a')].find((item) => item.textContent?.includes('Return to setup'))
    expect(link?.getAttribute('href')).toBe('/setup')
    expect(document.body.textContent).toContain('Tune Custom Radio URL')
  })

  it('keeps custom Radio tuning in the live playback state, not notification history', async () => {
    await mount(<RadioScreen />, '/radio')
    const toggle = Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Tune Custom Radio URL'))
    expect(toggle).toBeDefined()
    expect(toggle?.getAttribute('aria-expanded')).toBe('false')
    await act(async () => { toggle?.click() })
    expect(toggle?.getAttribute('aria-expanded')).toBe('true')

    await typeInto('input[placeholder="Station name (optional)"]', 'Owned Radio')
    await typeInto('input[type="url"]', 'ftp://fixture.invalid/owned.mp3')
    const form = host.querySelector<HTMLInputElement>('input[type="url"]')?.closest('form')
    expect(form).not.toBeNull()
    const submit = async () => act(async () => {
      form?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    })
    const tuneButton = form?.querySelector<HTMLButtonElement>('button[type="submit"]')!
    tuneButton.focus()
    await submit()
    const invalidInput = host.querySelector<HTMLInputElement>('input[type="url"]')!
    expect(document.activeElement).toBe(invalidInput)
    expect(invalidInput.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(invalidInput.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Enter a valid http:// or https:// radio stream address.')
    expect(form?.querySelector('[role="alert"]')).not.toBeNull()
    expect(host.querySelector('section[aria-label="Selected radio station"]')).toBeNull()
    const toasts = host.querySelector('.ds-toast-stack')
    expect(toasts?.textContent).not.toContain('Enter a valid http:// or https:// radio stream address.')

    await typeInto('input[type="url"]', 'http://127.0.0.1/owned.mp3')
    tuneButton.focus()
    await submit()
    const station = host.querySelector('section[aria-label="Selected radio station"]')
    expect(station?.querySelector('[role="status"]')?.textContent).toBe('Tuning into: Owned Radio')
    expect(station?.querySelector('canvas')).toBeNull()
    const opener = station?.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')
    expect(opener?.textContent).toBe('Open Now Playing')
    expect(document.activeElement).toBe(opener)
    expect(document.getElementById(opener?.getAttribute('aria-describedby') ?? '')?.textContent).toContain('Tuning into: Owned Radio')
    const requests: AudioNowPlayingRequest[] = []
    const capture = (event: Event) => requests.push((event as CustomEvent<AudioNowPlayingRequest>).detail)
    window.addEventListener(OPEN_AUDIO_NOW_PLAYING, capture)
    try {
      await act(async () => { opener?.click() })
      expect(requests).toEqual([{ trackId: expect.stringMatching(/^custom-radio-\d+$/), opener }])
    } finally {
      window.removeEventListener(OPEN_AUDIO_NOW_PLAYING, capture)
    }
    expect(toasts?.textContent).not.toContain('Tuning into Owned Radio')
    expect(localStorage.getItem('kinora.notifications.v1')).not.toContain('Tuning into Owned Radio')
  })

  it('renders Music screen with subcategory rail', async () => {
    await mount(<MusicScreen />)
    const text = document.body.textContent ?? ''
    expect(text).toContain('Music')
    expect(text).toContain('Independent music platforms')
    expect(document.querySelectorAll('.res-card-compact').length).toBeGreaterThan(0)
    expect(document.querySelector('.res-compact-provider')).toBeNull()
    expect(document.querySelector('.res-card-poster')).toBeNull()
    expect(document.querySelector('.featured-sec')).toBeNull()
    expect(document.querySelectorAll('.media-subcat-chip').length).toBeGreaterThanOrEqual(2)
    const filterGroup = document.querySelector('.media-subcategories-rail')
    expect(filterGroup?.getAttribute('role')).toBe('group')
    const allFilter = filterGroup?.querySelector<HTMLButtonElement>('button')
    expect(allFilter?.getAttribute('aria-pressed')).toBe('true')
    const subcategoryFilter = filterGroup?.querySelectorAll<HTMLButtonElement>('button')[1]
    expect(subcategoryFilter).toBeDefined()
    await act(async () => { subcategoryFilter?.click() })
    expect(allFilter?.getAttribute('aria-pressed')).toBe('false')
    expect(subcategoryFilter?.getAttribute('aria-pressed')).toBe('true')
    expect(filterGroup?.querySelector('[role="tab"]')).toBeNull()
  })

  it('offers a direct return to setup only on the Music onboarding route', async () => {
    await mount(<MusicScreen />, '/music?onboarding=music')
    const link = [...document.querySelectorAll<HTMLAnchorElement>('a')].find((item) => item.textContent?.includes('Return to setup'))
    expect(link?.getAttribute('href')).toBe('/setup')
  })

  it('keeps an empty Podcasts screen content-first and links to the exact source category', async () => {
    await mount(<PodcastsScreen />)
    const text = document.body.textContent ?? ''
    expect(text).toContain('Podcasts')
    expect(text).toContain('Browser preview cannot connect to feed addresses')
    expect(document.querySelector('.res-card')).toBeNull()
    expect(text).not.toContain('Podcast Index')
    expect(document.querySelector('a[href="/sources?tab=discovery&media=podcasts&from=podcasts"]')?.textContent).toBe('Find podcast sources')
  })

  it('uses the feed author as the provider when playing an inbox episode', async () => {
    localStorage.setItem(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, JSON.stringify([{
      id: 'feed-1', feedUrl: 'https://podcasts.example/feed.xml', title: 'Example Show', author: 'Example Publisher', authorSource: 'itunes', episodesCount: 1,
    }]))
    localStorage.setItem(PODCAST_EPISODES_STORAGE_KEY, JSON.stringify({
      'feed-1': [{ id: 'episode-1', podcastId: 'feed-1', guid: 'episode-1', description: '', duration: '', mimeType: 'audio/mpeg', title: 'Latest Episode', audioUrl: 'https://podcasts.example/episode.mp3', publishedDate: '2026-12-07' }],
    }))

    function PodcastPlaybackHarness() {
      const store = useStore()
      return <><PodcastsScreen /><output data-testid="audio-provider">{store.mediaLibrary.currentAudio?.provider}</output></>
    }

    await mount(<PodcastPlaybackHarness />)
    const play = document.querySelector<HTMLButtonElement>('button[aria-label="Play Latest Episode"]')
    expect(play).not.toBeNull()
    await act(async () => { play!.click() })
    expect(document.querySelector('[data-testid="audio-provider"]')?.textContent).toBe('Example Publisher')
  })

  it('presents audiobook catalogues as compact source rows', async () => {
    await mount(<AudiobooksScreen />)
    expect(document.querySelectorAll('.res-card-compact').length).toBeGreaterThanOrEqual(2)
    expect(document.querySelector('.res-compact-provider')).toBeNull()
    expect(document.querySelector('.res-card-poster')).toBeNull()
    expect(document.querySelector('.media-sec-title')?.textContent).toContain('Discovery sources')
    const hero = document.querySelector('.media-hero-banner')?.textContent ?? ''
    expect(hero).toContain('access terms and playback options vary by source')
    expect(hero).not.toMatch(/Direct MP3|Powered by/i)
  })

  it('routes documentary empty-state recovery to the actual connected sources manager', async () => {
    await mount(<DocumentariesScreen />, '/documentaries')
    const empty = host.querySelector<HTMLElement>('section[aria-label="Documentary results"]')
    expect(empty?.dataset.materialSurface).toBe("content")
    expect(empty?.closest("dialog, [aria-modal='true']")).toBeNull()
    expect(empty?.textContent).toContain('No documentary films or series are available in your connected sources.')
    const manage = Array.from(empty?.querySelectorAll('a') ?? []).find((link) => link.textContent?.trim() === 'Manage connected sources')
    expect(manage?.getAttribute('href')).toBe('/sources?tab=active')
    expect(host.querySelector('a[href="/sources?tab=discovery&media=documentaries"]')?.textContent).toContain('Find documentary sources')
  })

  it('shows documentary titles from the enabled catalogue, not provider directories or disabled media', async () => {
    const source = { id: 'xt-harbor', name: 'Harbor', addedAt: 1, lastSuccess: 1, movies: 2, series: 1, connected: true, server: null, enabled: true }
    const entry = { id: '101', kind: 'movie' as const, sourceId: source.id, name: 'Harbor Dunes', categoryId: 'a', categoryName: 'Documentary', year: 2024, plot: 'Natural history', extension: 'mp4', artworkKey: 'dunes' }
    await mount(<DocumentariesScreen />, '/documentaries', {
      initialXtreamSources: [source, { ...source, id: 'xt-disabled', enabled: false }],
      initialXtreamCatalogue: {
        movies: [entry, { ...entry, id: '102', categoryName: 'Romance', name: 'Not a Documentary' }, { ...entry, sourceId: 'xt-disabled', name: 'Disabled Catalogue Documentary' }],
        series: [{ ...entry, id: '201', kind: 'series', name: 'Lighthouse Diaries' }],
      },
    })
    expect(host.querySelector('[aria-label="Documentary films"] a')?.getAttribute('href')).toBe('/movies/xt%3Axt-harbor%3A101')
    expect(host.querySelector('[aria-label="Documentary series"] a')?.getAttribute('href')).toBe('/series/xt%3Axt-harbor%3A201')
    expect(host.textContent).not.toMatch(/Not a Documentary|Disabled Catalogue Documentary|Science documentaries/)
    expect(host.querySelector('a[href="/sources?tab=discovery&media=documentaries"]')?.textContent).toContain('Find documentary sources')
  })

  it('does not turn stored source claims into current guarantees in category heroes', async () => {
    await mount(<NewsScreen />)
    const newsHero = document.querySelector('.news-route-directory')?.textContent ?? ''
    expect(newsHero).not.toMatch(/24\/7|non-partisan|verified reporting/i)
    expect(newsHero).toContain('Each source sets its own access and privacy terms')

  })

  it('renders Books screen and handles no results state', async () => {
    await mount(<BooksScreen />)
    expect(document.body.textContent).toContain('Open a local book')
    expect(document.querySelectorAll('.res-card-compact').length).toBeGreaterThan(0)
    expect(document.querySelector('.res-compact-provider')).toBeNull()
    expect(document.querySelector('.res-card-poster')).toBeNull()
    expect(document.querySelector('.featured-sec')).toBeNull()
    await typeInto('.media-search-input', 'NonexistentBookResourceXYZ12345')
    const text = document.body.textContent ?? ''
    expect(text).toContain('No resources match your filters')
  })
})
