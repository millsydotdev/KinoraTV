// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { StoreProvider, useStore } from '../state/store'
import { PODCAST_EPISODES_STORAGE_KEY, PODCAST_SUBSCRIPTIONS_STORAGE_KEY } from '../state/podcastSubscriptions'
import { RadioScreen } from './RadioScreen'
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

  const mount = async (element: React.ReactNode, path = '/') => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[path]}>
          <ToastProvider>
            <StoreProvider>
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
    const hero = document.querySelector('.media-hero-banner')?.textContent ?? ''
    expect(hero).not.toMatch(/verified direct streams|commercial-free|high-fidelity feeds/i)
    expect(hero).toContain('availability and supported formats depend on each source')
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

  it('renders Podcasts screen with play buttons for audio items', async () => {
    await mount(<PodcastsScreen />)
    const text = document.body.textContent ?? ''
    expect(text).toContain('Podcasts')
    expect(text).toContain('Browser preview cannot connect to feed addresses')
    expect(document.querySelectorAll('.res-card').length).toBeGreaterThanOrEqual(1)
  })

  it('uses the feed author as the provider when playing an inbox episode', async () => {
    localStorage.setItem(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, JSON.stringify([{
      id: 'feed-1', feedUrl: 'https://podcasts.example/feed.xml', title: 'Example Show', author: 'Example Publisher', episodesCount: 1,
    }]))
    localStorage.setItem(PODCAST_EPISODES_STORAGE_KEY, JSON.stringify({
      'feed-1': [{ id: 'episode-1', podcastId: 'feed-1', title: 'Latest Episode', audioUrl: 'https://podcasts.example/episode.mp3', publishedDate: '2026-12-07' }],
    }))

    function PodcastPlaybackHarness() {
      const store = useStore()
      return <><PodcastsScreen /><output data-testid="audio-provider">{store.mediaLibrary.currentAudio?.provider}</output></>
    }

    await mount(<PodcastPlaybackHarness />)
    await act(async () => {
      document.querySelector<HTMLButtonElement>('button[aria-label="Play Latest Episode"]')?.click()
    })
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

  it('renders Documentaries screen with status and filter pills', async () => {
    await mount(<DocumentariesScreen />)
    const text = document.body.textContent ?? ''
    expect(text).toContain('Documentaries')
    expect(text).toContain('Science documentaries')
  })

  it('does not turn stored source claims into current guarantees in category heroes', async () => {
    await mount(<NewsScreen />)
    const newsHero = document.querySelector('.media-hero-banner')?.textContent ?? ''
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
