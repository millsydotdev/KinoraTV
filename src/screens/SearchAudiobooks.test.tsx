// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { saveCustomArtwork, clearCustomArtworksForTesting } from '../state/customArtwork'
import { StoreProvider, useStore } from '../state/store'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { MusicScreen } from './MusicScreen'
import { AudiobooksScreen } from './AudiobooksScreen'
import { Search } from './Search'

vi.mock('../state/localMedia', () => ({ useLocalMedia: () => ({ catalogue: { movies: [], series: [], totalMediaBytes: 0 } }) }))
vi.mock('../state/profiles', async (importOriginal) => {
  const original = await importOriginal<typeof import('../state/profiles')>()
  return { ...original, useProfiles: () => ({ ...original.useProfiles(), isKidsMode: true }) }
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function AudiobookPlaybackRoute() {
  const store = useStore()
  const location = useLocation()
  return <><AudiobooksScreen /><output data-testid="current-audio">{store.mediaLibrary.currentAudio?.name}|{store.mediaLibrary.currentAudio?.provider}</output><output data-testid="route-search">{location.search}</output></>
}

describe('Search queued audiobooks', () => {
  let root: Root | null = null

  afterEach(async () => {
    if (root) await act(async () => root!.unmount())
    root = null
    document.body.replaceChildren()
    localStorage.clear()
    clearCustomArtworksForTesting()
  })

  it.each(['music', 'audiobook'] as const)('retires a held %s Search selection after owner replacement and requires a fresh selection', async kind => {
    seedProfileRegistryFixture('guest')
    const route = kind === 'music' ? '/music' : '/audiobooks'
    const title = 'Northern Lights'
    const queue = (file: string) => JSON.stringify([{
      id: 'requested', name: title, provider: 'Open Archive',
      streamUrl: `https://audio.example/${file}.mp3`, mediaType: kind,
    }])
    localStorage.setItem('kinora.audio_queue.v1', queue('first'))
    localStorage.setItem('kinora.audio_queue.v1.guest', queue('second'))
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    function DelayedRoute() {
      const { mediaLibrary } = useStore()
      const { activeProfile, switchProfile } = useProfiles()
      const { search } = useLocation()
      const navigate = useNavigate()
      const [ready, setReady] = useState(false)
      return <>
        <button id="swap" onClick={() => switchProfile('guest')}>Guest</button>
        <button id="ready" onClick={() => setReady(true)}>Mount destination</button>
        <button id="bare" onClick={() => navigate(href)}>Open copied selection</button>
        <button id="search" onClick={() => navigate('/search?q=Northern+Lights')}>Search again</button>
        <output id="profile">{activeProfile.id}</output>
        <output id="playing">{mediaLibrary.currentAudio?.id}</output>
        <output id="query">{search}</output>
        {ready && (kind === 'music' ? <MusicScreen /> : <AudiobooksScreen />)}
      </>
    }
    await act(async () => root!.render(
      <MemoryRouter initialEntries={['/search?q=Northern+Lights']}>
        <ProfileProvider><ToastProvider><StoreProvider initialDemo={false}><Routes>
          <Route path="/search" element={<Search />} />
          <Route path={route} element={<DelayedRoute />} />
        </Routes></StoreProvider></ToastProvider></ProfileProvider>
      </MemoryRouter>,
    ))
    const click = async (selector: string) => act(async () => host.querySelector<HTMLElement>(selector)!.click())
    const selector = `a[data-result][href^="${route}?play=requested"]`
    const href = host.querySelector<HTMLAnchorElement>(selector)!.getAttribute('href')!
    expect(href).not.toMatch(/default|guest|audio\.example/)
    await click(selector)
    expect(host.querySelector('#profile')!.textContent).toBe('default')
    await click('#swap')
    expect(host.querySelector('#profile')!.textContent).toBe('guest')
    await click('#ready')
    expect(host.querySelector('#playing')!.textContent).toBe('')
    expect(host.querySelector('#query')!.textContent).toBe('')
    expect(host.querySelector('[data-testid="audio-play-unavailable"]')?.textContent).toContain('unavailable')
    expect(localStorage.getItem('kinora.audio_queue.v1.guest')).toBe(queue('second'))
    await click('#bare')
    expect(host.querySelector('#playing')!.textContent).toBe('')
    expect(host.querySelector('#query')!.textContent).toBe('')
    expect(localStorage.getItem('kinora.audio_queue.v1.guest')).toBe(queue('second'))
    await click('#search')
    await click(selector)
    await click('#ready')
    expect(host.querySelector('#playing')!.textContent).toBe('requested')
    expect(host.querySelector('#query')!.textContent).toBe('')
  })

  it.each(['music', 'audiobook'] as const)('retires an unavailable %s play request before a later addition with the same ID', async kind => {
    seedProfileRegistryFixture('guest')
    const peerQueue = JSON.stringify([{
      id: 'requested', name: 'The Long Way Home', provider: 'Open Archive',
      streamUrl: 'https://audio.example/peer.mp3', mediaType: kind,
    }])
    localStorage.setItem('kinora.audio_queue.v1.guest', peerQueue)
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    function Player() {
      const { mediaLibrary } = useStore()
      const { activeProfile, switchProfile } = useProfiles()
      const { search } = useLocation()
      return <>
        <button id="guest" onClick={() => switchProfile('guest')}>Guest</button>
        <button id="enqueue" onClick={() => mediaLibrary.addToQueue({
          id: 'requested', name: 'The Long Way Home', provider: 'Open Archive',
          streamUrl: 'https://audio.example/added.mp3', mediaType: kind,
        })}>Add to queue</button>
        <output id="profile">{activeProfile.id}</output>
        <output id="queue">{mediaLibrary.audioQueue.map(t => t.id).join(',')}</output>
        <output id="playing">{mediaLibrary.currentAudio?.id}</output>
        <output id="query">{search}</output>
        {kind === 'music' ? <MusicScreen /> : <AudiobooksScreen />}
      </>
    }
    const route = kind === 'music' ? '/music' : '/audiobooks'
    await act(async () => root!.render(
      <MemoryRouter initialEntries={[`${route}?play=requested&tab=saved`]}>
        <ProfileProvider><ToastProvider><StoreProvider initialDemo={false}><Player /></StoreProvider></ToastProvider></ProfileProvider>
      </MemoryRouter>,
    ))
    expect(host.querySelector('#profile')!.textContent).toBe('default')
    const firstQuery = host.querySelector('#query')!.textContent
    const firstNotice = host.querySelector('[data-testid="audio-play-unavailable"]')?.textContent
    await act(async () => host.querySelector<HTMLButtonElement>('#enqueue')!.click())
    expect(host.querySelector('#playing')!.textContent).toBe('')
    expect(host.querySelector('#queue')!.textContent).toBe('requested')
    await act(async () => host.querySelector<HTMLButtonElement>('#guest')!.click())
    expect(host.querySelector('#profile')!.textContent).toBe('guest')
    expect(host.querySelector('#playing')!.textContent).toBe('')
    expect(host.querySelector('#queue')!.textContent).toBe('requested')
    expect(localStorage.getItem('kinora.audio_queue.v1.guest')).toBe(peerQueue)
    expect(firstQuery).toBe('?tab=saved')
    expect(firstNotice).toContain('unavailable')
    expect(host.querySelector('[data-testid="audio-play-unavailable"]')).toBeNull()
  })

  it('finds and starts a queued audiobook by id without exposing its stream URL', async () => {
    saveCustomArtwork({
      contentId: 'audio:book-audio-9', title: 'The Long Way Home', artworkType: 'audiobook-cover',
      aspectRatio: '1:1', dataUrl: 'data:image/png;base64,REVG', fileName: 'audiobook.png',
      fileSize: 3, width: 64, height: 64, mimeType: 'image/png',
    })
    localStorage.setItem('kinora.audio_queue.v1', JSON.stringify([{
      id: 'book-audio-9', name: 'The Long Way Home', provider: 'Open Library Audio',
      streamUrl: 'https://audio.example/book-9.mp3', mediaType: 'audiobook',
    }, {
      id: 'unsafe-book', name: 'Murder at Midnight', provider: 'Open Library Audio',
      streamUrl: 'https://audio.example/unsafe-book.mp3', mediaType: 'audiobook',
    }]))
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    await act(async () => root!.render(
      <MemoryRouter initialEntries={['/search?q=Long+Way'] }>
        <ToastProvider><StoreProvider initialDemo={false}><Routes>
          <Route path="/search" element={<Search />} />
          <Route path="/audiobooks" element={<AudiobookPlaybackRoute />} />
        </Routes></StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))

    const result = document.querySelector<HTMLAnchorElement>('.result-group[aria-labelledby="group-audiobooks"] a[data-result]')
    expect(result?.textContent).toContain('The Long Way Home')
    expect(result?.getAttribute('href')).toContain('/audiobooks?play=book-audio-9')
    expect(result?.getAttribute('href')).not.toContain('audio.example')
    expect(result?.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,REVG')
    expect(document.body.textContent).not.toContain('Murder at Midnight')
    await act(async () => result?.click())
    expect(document.querySelector('[data-testid="current-audio"]')?.textContent).toBe('The Long Way Home|Open Library Audio')
    expect(document.querySelector('[data-testid="route-search"]')?.textContent).toBe('')
  })

  it('finds only the saved direct recordings as playable titles with an empty queue', async () => {
    const base = { name: 'Green Meadow', description: 'Fixture recording', provider: 'Audio fixture', url: 'https://audio.example/manual', discoveryUrl: 'https://audio.example/',
      category: 'music', subcategory: 'classical', resourceType: 'stream', playbackType: 'audio', playbackUrl: 'https://audio.example/signed.wav?token=fixture',
      dateDiscovered: '2026-01-01', lastVerified: '2026-01-01', tags: ['trio'], verificationStatus: 'discovered', provides: 'Recording', supportedByKinora: true }
    const resources = [
      { ...base, id: 'music-qa' },
      { ...base, id: 'book-qa', name: 'Green Meadow Audiobook', category: 'audiobooks' },
      { ...base, id: 'directory-qa', name: 'Green Meadow Directory', resourceType: 'directory' },
      { ...base, id: 'disabled-qa', name: 'Green Meadow Disabled' },
    ]
    localStorage.setItem('kinora.personalMediaLibrary.v1', JSON.stringify({ version: 1, customResources: Object.fromEntries(resources.map(r => [r.id, r])),
      items: Object.fromEntries(resources.map(r => [r.id,{resourceId: r.id, addedAt: 1, isFavourite: false, enabled: r.id !== 'disabled-qa'}])) }))
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    function MusicPlaybackRoute() {
      const store = useStore()
      return <><MusicScreen /><output data-testid="music-audio">{store.mediaLibrary.currentAudio?.name}</output></>
    }
    await act(async () => root!.render(
      <MemoryRouter initialEntries={['/search?q=Green+Meadow']}>
        <ToastProvider><StoreProvider initialDemo={false}><Routes>
          <Route path="/search" element={<Search />} />
          <Route path="/music" element={<MusicPlaybackRoute />} />
          <Route path="/audiobooks" element={<AudiobookPlaybackRoute />} />
        </Routes></StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))
    const result = host.querySelector<HTMLAnchorElement>('.result-group[aria-labelledby="group-audio"] a[data-result]')
    const audiobook = host.querySelector<HTMLAnchorElement>('.result-group[aria-labelledby="group-audiobooks"] a[data-result]')
    expect(result?.getAttribute('href')).toBe('/music?play=music-qa')
    expect(result?.textContent).toContain('Saved Audio')
    expect(audiobook?.getAttribute('href')).toBe('/audiobooks?play=book-qa')
    expect(host.querySelector('[aria-labelledby="group-resources"]')?.textContent).toContain('Green Meadow Directory')
    expect(host.querySelector('[aria-labelledby="group-audio"]')?.textContent).not.toContain('Green Meadow Disabled')
    expect(host.querySelector('[aria-labelledby="group-resources"]')?.textContent).not.toContain('Green Meadow Audiobook')
    await act(async () => result?.click())
    expect(host.querySelector('[data-testid="music-audio"]')?.textContent).toBe('Green Meadow')
  })

  it('filters unsafe queued music and audiobook titles in Kids Mode', async () => {
    localStorage.setItem('kinora.audio_queue.v1', JSON.stringify([{
      id: 'unsafe-music', name: 'Murder Ballad', provider: 'Fixture Music',
      streamUrl: 'https://audio.example/unsafe.mp3', mediaType: 'music',
    }, {
      id: 'unsafe-book', name: 'Murder at Midnight', provider: 'Fixture Audio',
      streamUrl: 'https://audio.example/unsafe-book.mp3', mediaType: 'audiobook',
    }]))
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    await act(async () => root!.render(
      <MemoryRouter initialEntries={['/search?q=Murder']}>
        <ToastProvider><StoreProvider initialDemo={false}><Search /></StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))

    expect(document.body.textContent).not.toContain('Murder Ballad')
    expect(document.body.textContent).not.toContain('Murder at Midnight')
  })

  it('does not start a blocked audiobook through a direct play route in Kids Mode', async () => {
    localStorage.setItem('kinora.audio_queue.v1', JSON.stringify([{
      id: 'unsafe-book', name: 'Murder at Midnight', provider: 'Fixture Audio',
      streamUrl: 'https://audio.example/unsafe-book.mp3', mediaType: 'audiobook',
    }]))
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    await act(async () => root!.render(
      <MemoryRouter initialEntries={['/audiobooks?play=unsafe-book']}>
        <ToastProvider><StoreProvider initialDemo={false}><Routes>
          <Route path="/audiobooks" element={<AudiobookPlaybackRoute />} />
        </Routes></StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))

    expect(document.querySelector('[data-testid="current-audio"]')?.textContent).toBe('|')
  })
})
