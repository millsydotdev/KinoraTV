// @vitest-environment happy-dom
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StoreProvider, useStore } from '../state/store'
import { EDUCATION_LESSON_TAG, educationLessonRef } from '../lib/educationLessons'
import * as native from '../lib/native'
import { AudioPlayerBar } from './AudioPlayerBar'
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

  it('keeps focus on the mini player after its own Minimize and Restore actions', async () => {
    let playback: UniversalPlaybackContextValue | undefined
    function Harness() {
      const ctx = useUniversalPlayback()
      useEffect(() => { playback = ctx })
      return null
    }
    await act(async () => root.render(<MemoryRouter initialEntries={['/']}>
      <StoreProvider><PlaybackProvider><Harness /></PlaybackProvider></StoreProvider>
    </MemoryRouter>))
    await act(async () => {
      playback!.playStream({ ref: 'local-movie:focus-fixture', streamUrl: 'https://example.invalid/video.webm', title: 'Owned focus test' })
    })
    const button = (name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
    const video = host.querySelector('video')
    const minimize = button('Minimize player')
    minimize.focus()
    await act(async () => { minimize.click() })
    expect(document.activeElement).toBe(button('Expand player'))
    await act(async () => { button('Expand player').click() })
    expect(document.activeElement).toBe(button('Minimize player'))
    expect(host.querySelector('video')).toBe(video)
  })

  it.each([
    ['unsupported-stream', false, 'Playback unavailable'],
    ['busy', true, 'Retry stream'],
  ] as const)('matches the docked Retry action to a real %s playback receipt', async (code, canRetry, label) => {
    const streamUrl = 'https://authored-widget.example.invalid/fixture.webm'
    const message = 'Authored media admission result'
    const open = vi.spyOn(native, 'openStream')
      .mockRejectedValueOnce(new native.IngestError(code, message))
      .mockImplementation(() => new Promise<Awaited<ReturnType<typeof native.openStream>>>(() => {}))
    const captured: { current: UniversalPlaybackContextValue | null } = { current: null }
    function Witness() {
      const context = useUniversalPlayback()
      useEffect(() => { captured.current = context })
      return null
    }
    // A Busy receipt can arm automatic retry; separate it from the explicit action below.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      await act(async () => root.render(
        <MemoryRouter initialEntries={['/']}>
          <StoreProvider><Witness /></StoreProvider>
        </MemoryRouter>,
      ))
      expect(captured.current).not.toBeNull()
      await act(async () => {
        captured.current!.playStream({ ref: 'channel:authored-widget', streamUrl, title: 'Authored widget', isLive: true })
      })
      await vi.waitFor(() => expect(captured.current?.playbackState).toMatchObject({
        status: canRetry ? 'error' : 'unsupported', message, canRetry,
      }), { interval: 10, timeout: 300 })
      const dock = host.querySelector<HTMLElement>('.pip-dock-container.is-docked')!
      expect(dock.querySelector('.pip-status-text')?.textContent).toBe(message)
      expect(dock.querySelector('.pip-retry-pill') !== null).toBe(canRetry)
      expect(open).toHaveBeenCalledExactlyOnceWith(streamUrl)
      const video = dock.querySelector('video')

      if (!canRetry) {
        await act(async () => dock.querySelector<HTMLButtonElement>('button[aria-label="Minimize player"]')!.click())
        const minimized = dock.querySelector<HTMLButtonElement>('button[aria-label="Playback unavailable"]')!
        expect(minimized.disabled).toBe(true)
        await act(async () => dock.querySelector<HTMLButtonElement>('button[aria-label="Expand player"]')!.click())
        expect(dock.querySelector('video')).toBe(video)
      }

      const primary = dock.querySelector<HTMLButtonElement>('.pip-dock-transport .pip-btn-primary')!
      expect.soft(primary.getAttribute('aria-label')).toBe(label)
      expect.soft(primary.disabled).toBe(!canRetry)
      await act(async () => primary.click())
      expect(open.mock.calls).toEqual(canRetry ? [[streamUrl], [streamUrl]] : [[streamUrl]])
    } finally {
      await act(async () => root.render(null))
      vi.useRealTimers()
    }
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

  it('shows decoded education routes only while the exact owned lesson remains enabled', async () => {
    const address = 'https://classroom.example.invalid/lecture.m3u8'
    const title = 'Geometry lesson'
    function Harness() {
      const { mediaLibrary } = useStore()
      const navigate = useNavigate()
      const playback = useUniversalPlayback()
      const [id, setId] = useState('')
      return <>
        <button onClick={() => setId(mediaLibrary.addCustomResource({
          name: title, description: '', category: 'education', subcategory: 'Geometry',
          resourceType: 'stream', playbackType: 'hls', url: address, playbackUrl: address,
          discoveryUrl: address, provider: '', dateDiscovered: '', lastVerified: '',
          verificationStatus: 'verified', provides: 'Lesson video', supportedByKinora: true,
          tags: [EDUCATION_LESSON_TAG],
        }) ?? '')}>Add lesson</button>
        <button onClick={() => {
          playback.playStream({ ref: educationLessonRef(id), title, streamUrl: address, isLive: false })
          navigate('/watch/' + encodeURIComponent(educationLessonRef(id)))
        }}>Watch lesson</button>
        <button onClick={() => mediaLibrary.toggleSourceEnabled(id)}>Disable lesson</button>
      </>
    }
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/education']}>
          <StoreProvider><PlaybackProvider><Harness /></PlaybackProvider></StoreProvider>
        </MemoryRouter>,
      )
    })
    const click = (text: string) => act(async () => {
      Array.from(host.querySelectorAll('button')).find((button) => button.textContent === text)!.click()
    })
    await click('Add lesson')
    await click('Watch lesson')
    const dock = document.querySelector<HTMLElement>('.pip-dock-container')
    expect(dock?.hidden).toBe(false)
    expect(dock?.querySelector('video')?.getAttribute('aria-label')).toBe(title + ' video')
    await click('Disable lesson')
    expect(dock?.hidden).toBe(true)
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

  it('retains the playing video session on route exit, ignores an empty audio bar and releases only that owner', async () => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    const original = Object.getOwnPropertyDescriptor(navigator, 'mediaSession')
    const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>()
    const session = {
      metadata: null as { title: string } | null,
      playbackState: 'none',
      setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null) {
        if (handler) handlers.set(action, handler)
        else handlers.delete(action)
      },
      setPositionState: vi.fn(),
    }
    Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: session })
    vi.stubGlobal('MediaMetadata', class { title: string; constructor(info: { title: string }) { this.title = info.title } })
    const ctx: { current?: UniversalPlaybackContextValue } = {}
    function Harness() {
      const playback = useUniversalPlayback()
      useEffect(() => { ctx.current = playback })
      const navigate = useNavigate()
      const [showEmptyAudioBar, setShowEmptyAudioBar] = useState(false)
      return <>
        <button onClick={() => { playback.setPipMode('docked'); navigate('/live') }}>Use dock</button>
        <button onClick={() => setShowEmptyAudioBar(true)}>Show empty audio bar</button>
        {showEmptyAudioBar && <AudioPlayerBar track={null} isPlaying={false} volume={0.8}
          onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />}
      </>
    }
    const click = (label: string) => act(async () => {
      const button = [...host.querySelectorAll('button')].find((el) => el.textContent === label || el.getAttribute('aria-label') === label)
      expect(button).toBeDefined()
      button?.click()
    })
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/watch/channel%3Atest-1']}>
            <StoreProvider>
              <PlaybackProvider><Harness /></PlaybackProvider>
            </StoreProvider>
          </MemoryRouter>,
        )
      })
      await act(async () => {
        ctx.current?.playStream({
          ref: 'movie:local-proof',
          streamUrl: 'http://kstream.localhost/stream-local-proof.webm',
          title: 'Local Proof',
          isLive: false,
        })
      })
      expect(handlers.size).toBe(0)
      await click('Use dock')
      const video = host.querySelector('video')!
      expect(video.getAttribute('src')).toBe('http://kstream.localhost/stream-local-proof.webm')
      Object.defineProperty(video,'currentSrc',{configurable:true,get:()=>video.getAttribute('src')??''})
      Object.defineProperty(video,'readyState',{configurable:true,get:()=>4})
      // An authored playing event represents an unpaused decoder.
      Object.defineProperty(video,'paused',{configurable:true,get:()=>false})
      await act(async () => { video.dispatchEvent(new Event('loadedmetadata'));video.dispatchEvent(new Event('playing')) })
      expect(session.metadata?.title).toBe('Local Proof')
      expect(session.playbackState).toBe('playing')
      expect(handlers.has('play')).toBe(true)
      expect(handlers.has('pause')).toBe(true)
      const previousStop = handlers.get('stop')
      expect(previousStop).toBeDefined()
      await click('Show empty audio bar')
      expect(session.metadata?.title).toBe('Local Proof')
      expect(handlers.get('stop')).toBe(previousStop)
      await click('Close player')
      expect(handlers.size).toBe(0)
      expect(session.metadata).toBeNull()
      expect(session.playbackState).toBe('none')
      expect(host.querySelector('video')).toBeNull()
      await act(async () => {
        ctx.current?.playStream({
          ref: 'movie:replacement',
          streamUrl: 'https://cdn.example.com/replacement.webm',
          title: 'Replacement proof',
        })
      })
      await act(async () => { previousStop?.({ action: 'stop' }) })
      expect(ctx.current?.activeStream?.title).toBe('Replacement proof')
    } finally {
      await act(async () => { root.render(null) })
      if (original) Object.defineProperty(navigator, 'mediaSession', original)
      else Reflect.deleteProperty(navigator, 'mediaSession')
      vi.unstubAllGlobals()
    }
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
