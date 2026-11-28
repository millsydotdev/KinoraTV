// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioPlayerBar } from './AudioPlayerBar'
import { StoreProvider } from '../state/store'
import { PlaybackProvider, useUniversalPlayback, type UniversalPlaybackContextValue } from '../state/playbackContext'
import type { AudioTrackState } from '../state/mediaLibrary'

const native = vi.hoisted(() => ({
  isTauri: vi.fn(() => true),
  inNativeShell: vi.fn(() => true),
  openStream: vi.fn(),
  closeStream: vi.fn(() => Promise.resolve()),
  loadSources: vi.fn(() => Promise.resolve({ sources: [], guides: [], mappings: [], notice: null })),
  saveSources: vi.fn(() => Promise.resolve()),
}))

vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  ...native,
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const sampleTrack: AudioTrackState = {
  id: 'radio-1',
  streamUrl: 'https://radio.example.com/stream.mp3',
  name: 'Example Jazz FM',
  provider: 'Example Radio',
  mediaType: 'radio',
  accentHue: 210,
}

describe('AudioPlayerBar lifecycle, Web Audio DSP, portal, and mutual exclusion', () => {
  let host: HTMLDivElement
  let root: Root
  let createMediaElementSourceSpy: ReturnType<typeof vi.fn>
  let createBiquadFilterSpy: ReturnType<typeof vi.fn>
  let createAnalyserSpy: ReturnType<typeof vi.fn>
  let closeAudioCtxSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    localStorage.clear()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)

    native.isTauri.mockReturnValue(true)
    native.openStream.mockReset()
    native.closeStream.mockReset()
    native.closeStream.mockResolvedValue(undefined)
    native.openStream.mockResolvedValue({
      url: 'kstream://localhost/audio-handle-1',
      session: 42,
      format: 'direct',
    })

    createMediaElementSourceSpy = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }))
    createBiquadFilterSpy = vi.fn(() => ({
      type: 'peaking',
      frequency: { value: 0 },
      Q: { value: 1 },
      gain: { value: 0 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    }))
    createAnalyserSpy = vi.fn(() => ({
      fftSize: 64,
      frequencyBinCount: 32,
      getByteFrequencyData: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
    }))
    closeAudioCtxSpy = vi.fn(() => Promise.resolve())

    class MockAudioContext {
      state = 'running'
      sampleRate = 48000
      destination = {}
      createMediaElementSource = createMediaElementSourceSpy
      createBiquadFilter = createBiquadFilterSpy
      createAnalyser = createAnalyserSpy
      resume = vi.fn(() => Promise.resolve())
      close = closeAudioCtxSpy
    }
    vi.stubGlobal('AudioContext', MockAudioContext)
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
    document.body.replaceChildren()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const settle = async () => {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await Promise.resolve()
      })
    }
  }

  it('initializes Web Audio EQ and Analyser after track mounts from initial null state', async () => {
    // Render with null track first (matches initial app boot)
    await act(async () => {
      root.render(
        <AudioPlayerBar
          track={null}
          isPlaying={false}
          volume={0.8}
          onTogglePlay={() => {}}
          onStop={() => {}}
          onVolumeChange={() => {}}
        />,
      )
    })
    expect(createMediaElementSourceSpy).not.toHaveBeenCalled()

    // Now supply an audio track
    await act(async () => {
      root.render(
        <AudioPlayerBar
          track={sampleTrack}
          isPlaying={true}
          volume={0.8}
          onTogglePlay={() => {}}
          onStop={() => {}}
          onVolumeChange={() => {}}
        />,
      )
    })
    await settle()

    expect(createMediaElementSourceSpy).toHaveBeenCalledTimes(1)
    expect(createBiquadFilterSpy).toHaveBeenCalledTimes(3)
    expect(createAnalyserSpy).toHaveBeenCalledTimes(1)
  })

  it('portals AudioNowPlayingModal directly to document.body outside .audio-player-bar', async () => {
    await act(async () => {
      root.render(
        <AudioPlayerBar
          track={sampleTrack}
          isPlaying={true}
          volume={0.8}
          onTogglePlay={() => {}}
          onStop={() => {}}
          onVolumeChange={() => {}}
        />,
      )
    })
    await settle()

    const expandBtn = document.querySelector<HTMLButtonElement>('[aria-label="Expand Now Playing visualizer"]')!
    expect(expandBtn).not.toBeNull()

    await act(async () => {
      expandBtn.click()
    })
    await settle()

    const bar = document.querySelector('.audio-player-bar')!
    const overlay = document.querySelector('.audio-now-playing-overlay')!
    expect(overlay).not.toBeNull()
    expect(bar.contains(overlay)).toBe(false)
    expect(overlay.parentElement).toBe(document.body)
  })

  it('closes the Rust stream session explicitly on Stop and enforces mutual exclusion with active video', async () => {
    const ctxBox: { current: UniversalPlaybackContextValue | null } = { current: null }
    const onStop = vi.fn()

    function Harness({ audioTrack }: { audioTrack: AudioTrackState | null }) {
      const ctx = useUniversalPlayback()
      useEffect(() => {
        ctxBox.current = ctx
      })
      return (
        <AudioPlayerBar
          track={audioTrack}
          isPlaying={Boolean(audioTrack)}
          volume={0.75}
          onTogglePlay={() => {}}
          onStop={onStop}
          onVolumeChange={() => {}}
        />
      )
    }

    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <Harness audioTrack={null} />
          </PlaybackProvider>
        </StoreProvider>,
      )
    })
    await settle()

    // Start a video stream first
    await act(async () => {
      ctxBox.current?.playStream({
        ref: 'channel:tv-1',
        streamUrl: 'https://video.example.com/live.m3u8',
        title: 'Live News',
        isLive: true,
      })
    })
    await settle()
    expect(ctxBox.current?.activeStream?.title).toBe('Live News')

    // Start playing an audio track -> video playback must stop automatically
    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <Harness audioTrack={sampleTrack} />
          </PlaybackProvider>
        </StoreProvider>,
      )
    })
    await settle()

    expect(ctxBox.current?.activeStream).toBeNull()
    expect(native.openStream).toHaveBeenCalledWith(sampleTrack.streamUrl)

    // Click Stop -> Rust session 42 is closed before onStop
    const stopBtn = document.querySelector<HTMLButtonElement>('[aria-label="Stop playback"]')!
    await act(async () => {
      stopBtn.click()
    })
    await settle()

    expect(native.closeStream).toHaveBeenCalledWith(42)
    expect(onStop).toHaveBeenCalledTimes(1)
  })
})
