// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StoreProvider } from '../state/store'
import { PlaybackProvider, useUniversalPlayback, type UniversalPlaybackContextValue } from '../state/playbackContext'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('PersistentPlayerDock', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    localStorage.clear()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
    document.body.replaceChildren()
    vi.restoreAllMocks()
  })

  it('does not crash on malformed percent-encoded /watch/ URLs and hides dock on invalid routes', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/watch/%E0%A4%A']}>
          <StoreProvider>
            <PlaybackProvider>
              <div />
            </PlaybackProvider>
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    expect(document.querySelector('.pip-dock-container')).toBeNull()
  })

  it('keeps the active video element mounted while an invalid watch route hides the dock', async () => {
    const ctxBox: { current: UniversalPlaybackContextValue | null } = { current: null }
    function Harness() {
      const ctx = useUniversalPlayback()
      const navigate = useNavigate()
      useEffect(() => { ctxBox.current = ctx })
      return <button onClick={() => navigate('/watch/unknown-reference')}>Open invalid route</button>
    }

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/live']}>
          <StoreProvider>
            <PlaybackProvider>
              <Harness />
            </PlaybackProvider>
          </StoreProvider>
        </MemoryRouter>,
      )
    })
    await act(async () => {
      ctxBox.current?.playStream({
        ref: 'channel:test-1',
        streamUrl: 'https://cdn.example.com/live.m3u8',
        title: 'News Live',
        isLive: true,
      })
    })

    const video = document.querySelector('.pip-video-element')
    await act(async () => {
      document.querySelector('button')!.click()
    })

    const dock = document.querySelector<HTMLElement>('.pip-dock-container')
    expect(dock?.hidden).toBe(true)
    expect(document.querySelector('.pip-video-element')).toBe(video)
  })

  it('renders docked transport controls (Play/Pause, Mute) and touch tap-to-toggle without center click-stealer', async () => {
    const ctxBox: { current: UniversalPlaybackContextValue | null } = { current: null }

    function Harness() {
      const ctx = useUniversalPlayback()
      useEffect(() => {
        ctxBox.current = ctx
      })
      return null
    }

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/live']}>
          <StoreProvider>
            <PlaybackProvider>
              <Harness />
            </PlaybackProvider>
          </StoreProvider>
        </MemoryRouter>,
      )
    })

    await act(async () => {
      ctxBox.current?.playStream({
        ref: 'channel:test-1',
        streamUrl: 'https://cdn.example.com/live.m3u8',
        title: 'News Live',
        subtitle: 'Evening Report',
        isLive: true,
      })
    })

    const dock = document.querySelector<HTMLElement>('.pip-dock-container')!
    expect(dock).not.toBeNull()
    expect(dock.classList.contains('is-docked')).toBe(true)
    expect(document.querySelector('.pip-center-play-btn')).toBeNull()
    expect(document.querySelector('[aria-label="Mute"]')).not.toBeNull()
    expect(dock.querySelector('[aria-label="Move player corner"]')).not.toBeNull()
    expect(dock.querySelector('[aria-label="Use compact player size"]')).not.toBeNull()
    expect(dock.dataset.corner).toBe('bottom-right')
    expect(dock.dataset.size).toBe('standard')

    await act(async () => {
      dock.querySelector<HTMLButtonElement>('[aria-label="Move player corner"]')!.click()
    })
    expect(dock.dataset.corner).toBe('bottom-left')

    await act(async () => {
      dock.querySelector<HTMLButtonElement>('[aria-label="Use compact player size"]')!.click()
    })
    expect(dock.dataset.size).toBe('compact')
    expect(dock.querySelector('[aria-label="Use standard player size"]')).not.toBeNull()

    // Tapping dock surface toggles touch controls class
    await act(async () => {
      dock.click()
    })
    expect(dock.classList.contains('is-controls-open')).toBe(true)
  })
})
