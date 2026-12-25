// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { saveCustomArtwork, clearCustomArtworksForTesting } from '../state/customArtwork'
import { StoreProvider, useStore } from '../state/store'
import { MusicScreen } from './MusicScreen'
import { Search } from './Search'

vi.mock('../state/localMedia', () => ({ useLocalMedia: () => ({ catalogue: { movies: [], series: [], totalMediaBytes: 0 } }) }))
vi.mock('../state/profiles', async (importOriginal) => {
  const original = await importOriginal<typeof import('../state/profiles')>()
  return { ...original, useProfiles: () => ({ ...original.useProfiles(), isKidsMode: true }) }
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function MusicPlaybackRoute() {
  const store = useStore()
  return <><MusicScreen /><output data-testid="current-audio">{store.mediaLibrary.currentAudio?.name}|{store.mediaLibrary.currentAudio?.provider}</output></>
}

describe('Search queued music', () => {
  let root: Root | null = null

  afterEach(async () => {
    if (root) await act(async () => root!.unmount())
    root = null
    document.body.replaceChildren()
    localStorage.clear()
    clearCustomArtworksForTesting()
  })

  it('finds and promotes only the selected queued occurrence from Search to Music', async () => {
    saveCustomArtwork({
      contentId: 'audio:track-9', title: 'Northern Lights', artworkType: 'album-artwork',
      aspectRatio: '1:1', dataUrl: 'data:image/png;base64,QUJD', fileName: 'album.png',
      fileSize: 3, width: 64, height: 64, mimeType: 'image/png',
    })
    const selected = {
      id: 'track-9', name: 'Northern Lights', provider: 'Open Archive',
      streamUrl: 'https://audio.example/track-9.mp3', mediaType: 'music',
    }
    const intentionalRepeat = { ...selected }
    const sameTitleOtherItem = { ...selected, id: 'track-10', streamUrl: 'https://audio.example/track-10.mp3' }
    localStorage.setItem('kinora.audio_queue.v1', JSON.stringify([intentionalRepeat, sameTitleOtherItem, selected]))
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    await act(async () => root!.render(
      <MemoryRouter initialEntries={['/search?q=Northern+Lights']}>
        <ToastProvider><StoreProvider initialDemo={false}><Routes>
          <Route path="/search" element={<Search />} />
          <Route path="/music" element={<MusicPlaybackRoute />} />
        </Routes></StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))

    const result = document.querySelector<HTMLAnchorElement>('.result-group[aria-labelledby="group-audio"] a[data-result]')
    expect(result?.textContent).toContain('Northern Lights')
    expect(result?.getAttribute('href')).toContain('/music?play=track-9')
    expect(result?.getAttribute('href')).not.toContain('audio.example')
    expect(result?.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,QUJD')
    await act(async () => result?.click())
    expect(document.querySelector('[data-testid="current-audio"]')?.textContent).toBe('Northern Lights|Open Archive')
    expect(JSON.parse(localStorage.getItem('kinora.audio_queue.v1') ?? '[]')).toEqual([intentionalRepeat, sameTitleOtherItem])
  })

  it('excludes queued music from the Live Guide Only scope', async () => {
    localStorage.setItem('kinora.audio_queue.v1', JSON.stringify([{
      id: 'track-9', name: 'Northern Lights', provider: 'Open Archive',
      streamUrl: 'https://audio.example/track-9.mp3', mediaType: 'music',
    }]))
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    await act(async () => root!.render(
      <MemoryRouter initialEntries={['/search?q=Northern+Lights']}>
        <ToastProvider><StoreProvider initialDemo={false}><Search /></StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))
    await act(async () => {
      Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Live Guide Only')?.click()
    })

    expect(host.querySelector('[aria-labelledby="group-audio"]')).toBeNull()
    expect(host.querySelector('a[data-result]')).toBeNull()
  })

  it('does not start a blocked queued title through a direct play route in Kids Mode', async () => {
    localStorage.setItem('kinora.audio_queue.v1', JSON.stringify([{
      id: 'unsafe-track', name: 'Murder Ballad', provider: 'Open Archive',
      streamUrl: 'https://audio.example/unsafe.mp3', mediaType: 'music',
    }]))
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    await act(async () => root!.render(
      <MemoryRouter initialEntries={['/music?play=unsafe-track']}>
        <ToastProvider><StoreProvider initialDemo={false}><Routes>
          <Route path="/music" element={<MusicPlaybackRoute />} />
        </Routes></StoreProvider></ToastProvider>
      </MemoryRouter>,
    ))

    expect(document.querySelector('[data-testid="current-audio"]')?.textContent).toBe('|')
  })
})
