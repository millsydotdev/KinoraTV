// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { PODCAST_EPISODES_STORAGE_KEY, PODCAST_SUBSCRIPTIONS_STORAGE_KEY, podcastStorageKey } from '../state/podcastSubscriptions'
import { StoreProvider, useStore } from '../state/store'
import { PodcastsScreen } from './PodcastsScreen'
import { Search } from './Search'

vi.mock('../state/localMedia', () => ({ useLocalMedia: () => ({ catalogue: { movies: [], series: [], totalMediaBytes: 0 } }) }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function PodcastPlaybackRoute() {
  const store = useStore()
  return <><PodcastsScreen /><output data-testid="current-audio">{store.mediaLibrary.currentAudio?.name}|{store.mediaLibrary.currentAudio?.provider}</output></>
}

describe('Search saved podcast episodes', () => {
  let root: Root | null = null

  afterEach(async () => {
    if (root) await act(async () => root!.unmount())
    root = null
    document.body.replaceChildren()
    localStorage.clear()
  })

  it('opens a matching subscribed episode in the podcast player', async () => {
    const profileId = 'default'
    localStorage.setItem(podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY, profileId), JSON.stringify([{
      id: 'feed-1', feedUrl: 'https://podcasts.example/feed.xml', title: 'Example Show', author: 'Example Publisher', authorSource: 'itunes', episodesCount: 1,
    }]))
    localStorage.setItem(podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY, profileId), JSON.stringify({
      'feed-1': [{ id: 'episode-1', podcastId: 'feed-1', guid: 'episode-1', duration: '', mimeType: 'audio/mpeg', title: 'Latest Episode', description: 'A saved episode', audioUrl: 'https://podcasts.example/episode.mp3', publishedDate: '2026-12-07' }],
    }))

    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    await act(async () => root!.render(
      <MemoryRouter initialEntries={['/search?q=Latest+Episode']}>
        <ToastProvider><StoreProvider initialDemo={false}><Routes>
          <Route path="/search" element={<Search />} />
          <Route path="/podcasts" element={<PodcastPlaybackRoute />} />
        </Routes></StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))

    const result = document.querySelector<HTMLAnchorElement>('.result-group[aria-labelledby="group-episodes"] a[data-result]')
    expect(result?.textContent).toContain('Latest Episode')
    expect(result?.getAttribute('href')).toContain('/podcasts?play=episode-1')
    await act(async () => result?.click())
    expect(document.querySelector('[data-testid="current-audio"]')?.textContent).toBe('Latest Episode|Example Publisher')
  })
})
