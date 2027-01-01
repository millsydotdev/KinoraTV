// @vitest-environment happy-dom
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioPlayerBar } from './AudioPlayerBar'
import { DISCOVERED_RESOURCES, UNKNOWN_CATALOGUE_PUBLISHER } from '../data/discoveredResources'
import { IngestError } from '../lib/native'
import { mediaServerManager } from '../lib/mediaServer'
import * as playback from '../lib/playback'
import * as dashAudio from '../lib/dashAudio'
import { StoreProvider, useStore } from '../state/store'
import { PlaybackProvider, useUniversalPlayback, type UniversalPlaybackContextValue } from '../state/playbackContext'
import type { AudioTrackState, QueuedMusicReplay } from '../state/mediaLibrary'
import { deleteCustomArtwork, saveCustomArtwork, clearCustomArtworksForTesting } from '../state/customArtwork'
import { registerMediaSessionHandlers } from '../lib/mediaSession'
import { requestAudioNowPlaying } from '../lib/audioNowPlaying'
import { reportInputActivity, resetInputModality } from '../lib/inputManager'

const native = vi.hoisted(() => ({
  isTauri: vi.fn(() => true),
  inNativeShell: vi.fn(() => true),
  openStream: vi.fn(),
  closeStream: vi.fn(() => Promise.resolve()),
  loadSources: vi.fn(() => Promise.resolve({ sources: [], guides: [], mappings: [], notice: null })),
  saveSources: vi.fn(() => Promise.resolve()),
}))

const podcastProgress = vi.hoisted(() => ({
  get: vi.fn((): { positionMs: number; isFinished: boolean } | null => null),
  save: vi.fn(),
}))

vi.mock('../lib/native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/native')>()),
  ...native,
}))
vi.mock('../state/podcastSubscriptions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../state/podcastSubscriptions')>()),
  getEpisodePlaybackProgress: podcastProgress.get,
  saveEpisodePlaybackProgress: podcastProgress.save,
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
    clearCustomArtworksForTesting()
    podcastProgress.get.mockReset().mockReturnValue(null)
    podcastProgress.save.mockReset()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)

    // Shared direct lifecycle fixtures exercise an abstract native decoder,
    // not Linux's private-scheme compatibility. Linux bridge cases below
    // explicitly set Linux and use real-shaped minted handles plus byte reads.
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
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
    window.history.replaceState({}, '', '/')
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    resetInputModality()
  })

  // Deterministic component-only decoder event emulation. The compiled browser
  // operator separately proves trusted real decoder events and actual media.
  const decoderSeeked = (audio: HTMLAudioElement, trusted = true) => act(async () => {
    const event = new Event('seeked')
    Object.defineProperty(event, 'isTrusted', { value: trusted })
    audio.dispatchEvent(event)
  })

  const settle = async () => {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await Promise.resolve()
      })
    }
  }

  it('feeds only trusted saved WAV to the owned Blob, aborts a replaced read and revokes the exact private decoder URL', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15')
    const saved = (id: string): AudioTrackState => ({
      id: `download:${id}`, mediaType: 'stream', name: 'Saved audio', provider: 'Saved download',
      streamUrl: `kstream://localhost/downloads/${id}/video.wav`,
    })
    const first = saved('dl-a00000000000')
    const held = saved('dl-b00000000000')
    const second = saved('dl-c00000000000')
    const final = saved('dl-d00000000000')
    const headers = { 'content-type': 'audio/wav', 'content-length': '72' }
    const request = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      if (input === held.streamUrl && init?.method === 'HEAD') {
        return new Promise(resolve => {
          init.signal?.addEventListener('abort', () => resolve(new Response(null, { headers })), { once: true })
        })
      }
      return new Response(init?.method === 'HEAD' ? null : new Uint8Array(72), { headers })
    })
    vi.stubGlobal('fetch', request)
    const create = vi.spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:owned-first').mockReturnValueOnce('blob:owned-next').mockReturnValueOnce('blob:owned-final')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const render = (track: AudioTrackState | null, profileId: string) => act(async () => root.render(
      <AudioPlayerBar track={track} profileId={profileId} isPlaying volume={0.8}
        onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    const media = () => host.querySelector('audio')!
    await render(first, 'profile-a')
    await settle()
    expect(media().getAttribute('src')).toBe('blob:owned-first')
    expect(create).toHaveBeenCalledTimes(1)
    expect(request.mock.calls.map(([url]) => url)).toEqual([first.streamUrl, first.streamUrl])
    await render(held, 'profile-a')
    expect(revoke.mock.calls).toEqual([['blob:owned-first']])
    const oldSignal = request.mock.calls.find(([input]) => input === held.streamUrl)?.[1]?.signal
    expect(oldSignal?.aborted).toBe(false)
    await render(second, 'profile-b')
    await settle()
    expect(oldSignal?.aborted).toBe(true)
    expect(media().getAttribute('src')).toBe('blob:owned-next')
    expect(create).toHaveBeenCalledTimes(2)
    expect(request.mock.calls.filter(([input]) => input === held.streamUrl)).toHaveLength(1)
    Object.defineProperty(media(), 'error', { value: { code: 4 }, configurable: true })
    await act(async () => { media().dispatchEvent(new Event('error')) })
    expect(revoke.mock.calls).toEqual([['blob:owned-first'], ['blob:owned-next']])
    expect(host.textContent).toContain('This audio format or source isn’t supported.')
    Reflect.deleteProperty(media(), 'error')
    await render(final, 'profile-b')
    await settle()
    expect(media().getAttribute('src')).toBe('blob:owned-final')
    await render(null, 'profile-b')
    expect(revoke.mock.calls).toEqual([['blob:owned-first'], ['blob:owned-next'], ['blob:owned-final']])
    expect(native.openStream).not.toHaveBeenCalled()
  })

  it('decodes an admitted finite Linux audio Blob and retires a deferred replaced owner', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15')
    const opaque = (char: string) => 'kstream://localhost/' + char.repeat(32)
    const podcast = (id: string): AudioTrackState => ({ ...sampleTrack, id, mediaType: 'podcast', streamUrl: 'https://example.test/' + id + '.m4a' })
    native.openStream.mockResolvedValueOnce({ url: opaque('a'), session: 51, format: 'direct' })
      .mockResolvedValueOnce({ url: opaque('b'), session: 52, format: 'direct' })
      .mockResolvedValueOnce({ url: opaque('c'), session: 53, format: 'direct' })
    const response = () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mp4' } })
    let finishHeld!: (response: Response) => void
    const request = vi.fn<typeof fetch>().mockImplementation(async (url) => url === opaque('b')
      ? new Promise(resolve => { finishHeld = resolve })
      : response())
    vi.stubGlobal('fetch', request)
    const allocate = vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:finite-a').mockReturnValueOnce('blob:finite-c')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const render = (track: AudioTrackState | null, profileId: string, isPlaying = true) => act(async () => root.render(
      <AudioPlayerBar track={track} profileId={profileId} isPlaying={isPlaying} volume={0.8}
        onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    await render(podcast('one'), 'a')
    await settle()
    expect(host.querySelector('audio')?.getAttribute('src')).toBe('blob:finite-a')
    expect(allocate.mock.calls[0]?.[0]).toMatchObject({ type: 'audio/mp4', size: 3 })
    await render(podcast('held'), 'a')
    await settle()
    expect(revoke).toHaveBeenCalledWith('blob:finite-a')
    const heldSignal = request.mock.calls.find(([url]) => url === opaque('b'))?.[1]?.signal
    expect(heldSignal?.aborted).toBe(false)
    await render(podcast('two'), 'b', false)
    await settle()
    expect(heldSignal?.aborted).toBe(true)
    const plays = vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length
    expect(host.querySelector('audio')?.getAttribute('src')).toBe('blob:finite-c')
    await act(async () => finishHeld(response()))
    await settle()
    expect(allocate).toHaveBeenCalledTimes(2)
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(plays)
    expect(native.closeStream.mock.calls).toEqual([[51], [52]])
    await render(null, 'b')
    expect(revoke.mock.calls).toEqual([['blob:finite-a'], ['blob:finite-c']])
    expect(native.closeStream.mock.calls).toEqual([[51], [52], [53]])
    expect(request.mock.calls.map(([url]) => url)).toEqual([opaque('a'), opaque('b'), opaque('c')])
  })

  it('uses the exact saved cover in compact and expanded views, then clears it without leaking to a same-title track', async () => {
    const title = 'Quiet Map'
    const custom = 'data:image/png;base64,Q1VTVE9N'
    const source = 'data:image/png;base64,U09VUkNF'
    const track: AudioTrackState = { ...sampleTrack, id: 'cover-owner', name: title, mediaType: 'music' }
    const sameTitle: AudioTrackState = { ...track, id: 'same-title-other-id', artworkUrl: source }
    const save = () => saveCustomArtwork({
      contentId: 'audio:cover-owner', title, artworkType: 'album-artwork', aspectRatio: '1:1',
      dataUrl: custom, fileName: 'cover.png', fileSize: 6, width: 64, height: 64, mimeType: 'image/png',
    })
    const render = (active: AudioTrackState, profileId: string) => act(async () => root.render(
      <AudioPlayerBar track={active} profileId={profileId} isPlaying={false} volume={0.8}
        onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    const compact = () => host.querySelector('.audio-player-avatar img')?.getAttribute('src') ?? null
    const expanded = () => document.querySelector('.anp-identity img')?.getAttribute('src') ?? null

    await render(track, 'default')
    expect(compact()).toBeNull()
    await act(async () => { save() })
    expect(compact()).toBe(custom)
    await act(async () => { host.querySelector<HTMLButtonElement>('.audio-player-info')!.click() })
    expect(expanded()).toBe(custom)

    await act(async () => { deleteCustomArtwork('audio:cover-owner') })
    expect(compact()).toBeNull()
    expect(expanded()).toBeNull()
    expect(document.querySelector('.anp-identity-mark')).not.toBeNull()
    await act(async () => { save() })
    expect(compact()).toBe(custom)
    expect(expanded()).toBe(custom)

    await render(sameTitle, 'other-profile')
    expect(compact()).toBe(source)
    expect(expanded()).toBe(source)
    await render({ ...sameTitle, artworkUrl: undefined }, 'other-profile')
    expect(compact()).toBeNull()
    expect(expanded()).toBeNull()
    await act(async () => { deleteCustomArtwork('audio:cover-owner') })
  })

  it('reports radio playback only after the player emits playing, and clears it on waiting or error', async () => {
    const report = vi.fn()
    await act(async () => root.render(
      <AudioPlayerBar track={sampleTrack} isPlaying volume={0.8} onTogglePlay={() => {}}
        onStop={() => {}} onVolumeChange={() => {}} onRadioPlayback={report} />,
    ))
    await settle()
    const audio = host.querySelector('audio')!
    expect(report).toHaveBeenLastCalledWith(sampleTrack, false)
    await act(async () => { audio.dispatchEvent(new Event('playing')) })
    expect(report).toHaveBeenLastCalledWith(sampleTrack, true)
    await act(async () => { audio.dispatchEvent(new Event('waiting')) })
    expect(report).toHaveBeenLastCalledWith(sampleTrack, false)
    await act(async () => { audio.dispatchEvent(new Event('playing')) })
    expect(report).toHaveBeenLastCalledWith(sampleTrack, true)
    Object.defineProperty(audio, 'error', { value: { code: 2 }, configurable: true })
    await act(async () => { audio.dispatchEvent(new Event('error')) })
    expect(report).toHaveBeenLastCalledWith(sampleTrack, false)
  })

  it('shows matching engine playback status without changing the pending Pause control', async () => {
    const track: AudioTrackState = { ...sampleTrack, id: 'confirmed-audio', mediaType: 'music' }
    const replacement = { ...track, streamUrl: 'https://radio.example.com/other.mp3' }
    const toggle = vi.fn()
    const render = (active: AudioTrackState, isPlaying: boolean) => act(async () => root.render(
      <AudioPlayerBar track={active} isPlaying={isPlaying} volume={0.8} onTogglePlay={toggle}
        onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    const emit = (event: string) => act(async () => { host.querySelector('audio')!.dispatchEvent(new Event(event)) })
    const status = () => document.querySelector('.anp-play-state')
    const transport = () => document.querySelector<HTMLButtonElement>('.anp-btn-play')

    await render(track, true)
    await settle()
    await act(async () => { host.querySelector<HTMLButtonElement>('.audio-player-info')!.click() })
    expect(status()?.textContent).toBe('Connecting')
    expect(transport()?.getAttribute('aria-label')).toBe('Pause')
    await emit('waiting')
    expect(status()?.textContent).toBe('Buffering')
    expect(transport()?.getAttribute('aria-label')).toBe('Pause')
    await emit('playing')
    expect(status()?.textContent).toBe('Playing')

    let finishReplacement!: (opened: { url: string; session: number; format: 'direct' }) => void
    native.openStream.mockReturnValueOnce(new Promise((resolve) => { finishReplacement = resolve }))
    await render(replacement, true)
    await settle()
    expect(status()?.textContent).toBe('Resolving')
    await emit('playing') // A late event as the old source is being replaced must not confirm the new source.
    expect(status()?.textContent).toBe('Resolving')
    expect(status()?.hasAttribute('data-playing')).toBe(false)
    await act(async () => { finishReplacement({ url: 'kstream://localhost/audio-handle-2', session: 43, format: 'direct' }) })
    await settle()
    await emit('playing')
    expect(status()?.textContent).toBe('Playing')
    await render(replacement, false)
    await emit('pause')
    expect(status()?.textContent).toBe('Paused')
    expect(transport()?.getAttribute('aria-label')).toBe('Play')
    Object.defineProperty(host.querySelector('audio')!, 'error', { value: { code: 2 }, configurable: true })
    await emit('error')
    expect(status()?.textContent).toBe('Unavailable')
  })

  it('plays an owned transient podcast preview without reading or writing durable checkpoints',async()=>{
    const track:AudioTrackState={...sampleTrack,id:'podcast-preview:fixture:episode',mediaType:'podcast',podcastPreview:true}
    await act(async()=>root.render(<AudioPlayerBar track={track} isPlaying profileId="listener" volume={0.8}
      queue={[]} onTogglePlay={()=>{}} onStop={()=>{}} onVolumeChange={()=>{}}/>))
    await settle()
    const audio=host.querySelector('audio')!
    let paused=false,ended=false
    Object.defineProperty(audio,'paused',{get:()=>paused,configurable:true})
    Object.defineProperty(audio,'ended',{get:()=>ended,configurable:true})
    Object.defineProperty(audio,'duration',{value:60,configurable:true})
    const emit=(name:string)=>act(async()=>{audio.dispatchEvent(new Event(name))})
    await emit('loadedmetadata')
    await emit('playing')
    expect(native.openStream).toHaveBeenCalledTimes(1)
    audio.currentTime=12.5
    await emit('timeupdate')
    paused=true
    await emit('pause')
    ended=true
    audio.currentTime=60
    await emit('ended')
    expect(podcastProgress.get).not.toHaveBeenCalled()
    expect(podcastProgress.save).not.toHaveBeenCalled()
  })

  it('reconciles a paused confirmed decoder, saves its checkpoint, and resumes once without reopening', async () => {
    const track: AudioTrackState = { ...sampleTrack, id: 'interrupted-podcast', mediaType: 'podcast' }
    const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>()
    const session = {
      setActionHandler: (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
        if (handler) handlers.set(action, handler)
        else handlers.delete(action)
      },
      playbackState: 'none',
    }
    const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaSession')
    Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true })
    const toggle = vi.fn()
    const next = vi.fn()
    function Harness() {
      const [playing, setPlaying] = useState(true)
      return <AudioPlayerBar track={track} isPlaying={playing} profileId="listener" volume={0.8}
        queue={[sampleTrack]} onPlayNext={next} onTogglePlay={() => { toggle(); setPlaying((value) => !value) }}
        onStop={() => {}} onVolumeChange={() => {}} />
    }
    try {
      await act(async () => root.render(<Harness />))
      await settle()
      const audio = host.querySelector('audio')!
      const emit = (name: string) => act(async () => { audio.dispatchEvent(new Event(name)) })
      let paused = false
      let ended = false
      Object.defineProperty(audio, 'paused', { get: () => paused, configurable: true })
      Object.defineProperty(audio, 'ended', { get: () => ended, configurable: true })
      Object.defineProperty(audio, 'duration', { value: 60, configurable: true })
      const play = vi.mocked(audio.play).mockImplementation(async () => { paused = false })
      await emit('loadedmetadata')
      await emit('playing')
      await act(async () => { host.querySelector<HTMLButtonElement>('.audio-player-info')!.click() })
      const status = () => document.querySelector('.anp-play-state')?.textContent
      expect(status()).toBe('Playing')

      audio.currentTime = 12.5
      paused = true
      await emit('pause')
      expect(status()).toBe('Paused')
      expect(session.playbackState).toBe('paused')
      expect(toggle).toHaveBeenCalledTimes(1)
      expect(podcastProgress.save).toHaveBeenLastCalledWith(track.id, 12500, false, 'listener')
      expect(next).not.toHaveBeenCalled()

      const playCount = play.mock.calls.length
      await act(async () => { handlers.get('play')!({ action: 'play' }) })
      expect(play).toHaveBeenCalledTimes(playCount + 1)
      expect(audio.currentTime).toBe(12.5)
      expect(native.openStream).toHaveBeenCalledTimes(1)
      await emit('playing')
      expect(status()).toBe('Playing')
      await emit('waiting')
      await emit('pause') // An event without a paused decoder must not cancel genuine buffering.
      expect(status()).toBe('Buffering')
      expect(session.playbackState).toBe('playing')
      expect(toggle).toHaveBeenCalledTimes(2)

      await emit('playing')
      paused = true
      ended = true
      audio.currentTime = 60
      await emit('pause') // Natural completion can emit pause just before ended.
      expect(toggle).toHaveBeenCalledTimes(2)
      expect(next).not.toHaveBeenCalled()
      await emit('ended')
      expect(next).toHaveBeenCalledTimes(1)
      expect(podcastProgress.save).toHaveBeenLastCalledWith(track.id, 0, true, 'listener')
    } finally {
      if (previous) Object.defineProperty(navigator, 'mediaSession', previous)
      else Reflect.deleteProperty(navigator, 'mediaSession')
    }
  })

  it('ignores paused events before confirming a repeated occurrence or a replacement profile source', async () => {
    const track: AudioTrackState = { ...sampleTrack, id: 'interrupted-music', mediaType: 'music' }
    const toggle = vi.fn()
    const render = (active: AudioTrackState | null, profileId: string, occurrence: QueuedMusicReplay | null = null) =>
      act(async () => root.render(<AudioPlayerBar track={active} isPlaying profileId={profileId} volume={0.8}
        queuedMusicReplay={occurrence} onTogglePlay={toggle} onStop={() => {}} onVolumeChange={() => {}} />))

    await render(track, 'listener')
    await settle()
    const audio = host.querySelector('audio')!
    const emit = (name: string) => act(async () => { audio.dispatchEvent(new Event(name)) })
    let paused = false
    Object.defineProperty(audio, 'paused', { get: () => paused, configurable: true })
    await emit('playing')

    paused = true
    const occurrence: QueuedMusicReplay = { profileId: 'listener', trackId: track.id, streamUrl: track.streamUrl }
    await render(track, 'listener', occurrence)
    await emit('pause')
    expect(toggle).not.toHaveBeenCalled()

    let finishReplacement!: (opened: { url: string; session: number; format: 'direct' }) => void
    native.openStream.mockReturnValueOnce(new Promise((resolve) => { finishReplacement = resolve }))
    const replacement = { ...track, streamUrl: 'https://audio.example.test/replacement.mp3' }
    await render(replacement, 'other-listener')
    await emit('pause')
    expect(toggle).not.toHaveBeenCalled()
    await act(async () => { finishReplacement({ url: 'kstream://localhost/audio-handle-2', session: 43, format: 'direct' }) })
    await settle()
    await emit('pause')
    expect(toggle).not.toHaveBeenCalled()
    paused = false
    await emit('playing')
    paused = true
    await emit('pause')
    expect(toggle).toHaveBeenCalledTimes(1)
    await render(null, 'other-listener')
    await emit('pause')
    expect(toggle).toHaveBeenCalledTimes(1)
  })

  it('restarts an explicitly selected duplicate Music occurrence using only its attached decoder', async () => {
    const track: AudioTrackState = { ...sampleTrack, id: 'repeated-music', mediaType: 'music' }
    const replay: QueuedMusicReplay = { profileId: 'default', trackId: track.id, streamUrl: track.streamUrl }
    const render = (request: QueuedMusicReplay | null, active: AudioTrackState = track, profileId = 'default') => act(async () => root.render(
      <AudioPlayerBar track={active} isPlaying profileId={profileId} queuedMusicReplay={request}
        volume={0.8} onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    await render(null)
    await settle()
    const audio = host.querySelector('audio')!
    const play = vi.mocked(audio.play)
    play.mockClear()
    audio.currentTime = 21
    await render({ ...replay, profileId: 'other-profile' })
    await render({ ...replay, streamUrl: 'https://music.example/irrelevant.ogg' })
    expect(audio.currentTime).toBe(21)
    expect(play).not.toHaveBeenCalled()

    await render(replay)
    expect(audio.currentTime).toBe(0)
    expect(play).toHaveBeenCalledTimes(1)
    expect(native.openStream).toHaveBeenCalledTimes(1)
    audio.currentTime = 5
    await render(replay, { ...track, lyrics: 'New lyrics must not restart this occurrence.' })
    expect(audio.currentTime).toBe(5)
    expect(play).toHaveBeenCalledTimes(1)

    // Manual Next while the current occurrence is still playing seeks the same decoder without a second play call.
    Object.defineProperty(audio, 'paused', { value: false, configurable: true })
    await render({ ...replay })
    expect(audio.currentTime).toBe(0)
    expect(play).toHaveBeenCalledTimes(1)
    expect(native.openStream).toHaveBeenCalledTimes(1)
    expect(podcastProgress.save).not.toHaveBeenCalled()
  })

  it('publishes only the attached finite audio timeline and clears it before a new source owns the session', async () => {
    const track: AudioTrackState = { ...sampleTrack, id: 'finite-timeline', mediaType: 'music' }
    const replacement = { ...track, streamUrl: 'https://music.example/replacement.ogg' }
    const setPositionState = vi.fn()
    const session = { setPositionState, setActionHandler: vi.fn(), playbackState: 'none' }
    const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaSession')
    Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true })
    const render = (active: AudioTrackState | null, profileId = 'default') => act(async () => root.render(
      <AudioPlayerBar track={active} isPlaying profileId={profileId}
        volume={0.8} onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    try {
      await render(track)
      await settle()
      const audio = host.querySelector('audio')!
      const emit = (name: string) => act(async () => { audio.dispatchEvent(new Event(name)) })
      Object.defineProperty(audio, 'duration', { value: 60, configurable: true })
      Object.defineProperty(audio, 'seekable', { value: { length: 0 }, configurable: true })
      audio.currentTime = 9
      await emit('timeupdate')
      expect(setPositionState).not.toHaveBeenCalled()
      Object.defineProperty(audio, 'seekable', { value: { length: 1 }, configurable: true })
      await emit('canplay')
      expect(setPositionState).toHaveBeenLastCalledWith({ duration: 60, position: 9, playbackRate: 1 })
      audio.playbackRate = 1.25
      await emit('ratechange')
      audio.currentTime = 17
      await emit('seeked')
      await emit('pause')
      expect(setPositionState).toHaveBeenLastCalledWith({ duration: 60, position: 17, playbackRate: 1.25 })
      expect(session.setActionHandler).toHaveBeenCalledWith('seekto', expect.any(Function))

      let finishReplacement!: (opened: { url: string; session: number; format: 'direct' }) => void
      native.openStream.mockReturnValueOnce(new Promise((resolve) => { finishReplacement = resolve }))
      await render(replacement, 'profile-new')
      await settle()
      expect(setPositionState).toHaveBeenLastCalledWith()
      const calls = setPositionState.mock.calls.length
      await emit('timeupdate')
      expect(setPositionState).toHaveBeenCalledTimes(calls)
      await act(async () => { finishReplacement({ url: 'kstream://localhost/audio-handle-2', session: 43, format: 'direct' }) })
      await settle()
      audio.currentTime = 4
      audio.playbackRate = 1.5
      await emit('timeupdate')
      expect(setPositionState).toHaveBeenLastCalledWith({ duration: 60, position: 4, playbackRate: 1.5 })
      Object.defineProperty(audio, 'error', { value: { code: 2 }, configurable: true })
      await emit('error')
      expect(setPositionState).toHaveBeenLastCalledWith()
      const afterError = setPositionState.mock.calls.length
      await emit('timeupdate')
      await render(sampleTrack)
      await settle()
      await emit('timeupdate')
      await render(null)
      expect(setPositionState).toHaveBeenCalledTimes(afterError)
    } finally {
      if (previous) Object.defineProperty(navigator, 'mediaSession', previous)
      else Reflect.deleteProperty(navigator, 'mediaSession')
    }
  })

  it.each([false, true])('does not query native seekable ranges before a positive owned duration (phone=%s)', async (phone) => {
    const match = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation(query => {
      const result = match(query)
      if (query.startsWith('(max-width: 640px)')) Object.defineProperty(result, 'matches', { value: phone })
      return result
    })
    const track: AudioTrackState = { ...sampleTrack, id: 'preroll-spoken', mediaType: 'podcast' }
    const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaSession')
    const setPositionState = vi.fn()
    Object.defineProperty(navigator, 'mediaSession', {
      value: { setPositionState, setActionHandler: vi.fn(), playbackState: 'none' }, configurable: true,
    })
    let allowRanges = false
    const readRanges = vi.spyOn(HTMLMediaElement.prototype, 'seekable', 'get').mockImplementation(() => {
      // Model the critical native contract: querying seekable before a finite
      // metadata receipt is observably wrong, even if it returns no ranges.
      return allowRanges
        ? { length: 1, start: () => 0, end: () => 30 } as TimeRanges
        : { length: 0, start: () => 0, end: () => 0 } as TimeRanges
    })
    const render = (active: AudioTrackState) => act(async () => root.render(
      <AudioPlayerBar track={active} isPlaying volume={0.8} profileId="preroll-owner"
        onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    try {
      await render(track)
      await settle()
      const audio = host.querySelector('audio')!
      const emit = (name: string) => act(async () => { audio.dispatchEvent(new Event(name)) })
      for (const invalid of [NaN, 0, Infinity]) {
        Object.defineProperty(audio, 'duration', { value: invalid, configurable: true })
        await emit('loadedmetadata')
        await emit('durationchange')
        await emit('canplay')
        await emit('playing')
        await emit('timeupdate')
      }
      expect(host.querySelector('.audio-player-quiet') !== null).toBe(phone)
      await act(async () => { host.querySelector<HTMLButtonElement>('.audio-player-info')!.click() })
      expect(readRanges).not.toHaveBeenCalled()
      expect(setPositionState).not.toHaveBeenCalled()
      expect(document.querySelector('[aria-label="Seek audio position"]')).toBeNull()

      allowRanges = true
      Object.defineProperty(audio, 'duration', { value: 30, configurable: true })
      audio.currentTime = 3
      await emit('durationchange')
      await emit('canplay')
      expect(readRanges).toHaveBeenCalled()
      expect(setPositionState).toHaveBeenLastCalledWith({ duration: 30, position: 3, playbackRate: 1 })
      expect(document.querySelector('[aria-label="Seek audio position"]')).not.toBeNull()
      expect(document.querySelector('[aria-label="Skip forward 30 seconds"]')).not.toBeNull()

      // A replacement may be pending while the previous element still owns
      // decoder state. A render must not read its retired range.
      readRanges.mockClear()
      native.openStream.mockReturnValueOnce(new Promise(() => {}))
      await render({ ...track, id: 'preroll-retired', streamUrl: 'https://radio.example.com/other.mp3' })
      await settle()
      expect(readRanges).not.toHaveBeenCalled()
      expect(document.querySelector('[aria-label="Seek audio position"]')).toBeNull()
    } finally {
      if (previous) Object.defineProperty(navigator, 'mediaSession', previous)
      else Reflect.deleteProperty(navigator, 'mediaSession')
    }
  })

  it('uses the Media Session relative offset only within the ready audio source', async () => {
    const track: AudioTrackState = { ...sampleTrack, id: 'offset-episode', mediaType: 'podcast' }
    const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>()
    const session = {
      setActionHandler: (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
        if (handler) handlers.set(action, handler)
        else handlers.delete(action)
      },
      playbackState: 'none',
    }
    const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaSession')
    Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true })
    const toggle = vi.fn()
    const render = (active: AudioTrackState | null, profileId = 'default', playing = false) => act(async () => root.render(
      <AudioPlayerBar track={active} isPlaying={playing} profileId={profileId}
        volume={0.8} onTogglePlay={toggle} onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    try {
      await render(track)
      await settle()
      const audio = host.querySelector('audio')!
      let ranges: Array<[number, number]> = [[0, 40], [55, 80]]
      Object.defineProperty(audio, 'duration', { value: 80, configurable: true })
      Object.defineProperty(audio, 'seekable', { get: () => ({
        length: ranges.length, start: (i: number) => ranges[i]![0], end: (i: number) => ranges[i]![1],
      }), configurable: true })
      const move = (action: 'seekforward' | 'seekbackward', seekOffset?: number, handler = handlers.get(action)!) =>
        act(async () => { handler({ action, seekOffset }) })

      const forward = handlers.get('seekforward')!
      const oldPlay = handlers.get('play')!, oldPause = handlers.get('pause')!
      audio.currentTime = 20
      await move('seekforward', 2.75)
      expect(audio.currentTime).toBe(22.75)
      expect(podcastProgress.save).not.toHaveBeenCalled()
      await decoderSeeked(audio, false)
      expect(podcastProgress.save).not.toHaveBeenCalled()
      await decoderSeeked(audio)
      expect(podcastProgress.save).toHaveBeenLastCalledWith('offset-episode', 22750, false, 'default')
      await move('seekbackward', 2.75)
      expect(audio.currentTime).toBe(20)
      await move('seekbackward')
      expect(audio.currentTime).toBe(5)
      await move('seekforward')
      expect(audio.currentTime).toBe(35)
      await move('seekforward', 30)
      expect(audio.currentTime).toBe(40)

      podcastProgress.save.mockClear()
      for (const invalid of [0, -1, NaN, Infinity]) await move('seekbackward', invalid)
      expect(audio.currentTime).toBe(40)
      ranges = []
      await move('seekbackward', 2.75)
      expect(audio.currentTime).toBe(40)
      ranges = [[0, 40], [55, 80]]
      audio.currentTime = 49
      await move('seekforward', 20)
      expect(audio.currentTime).toBe(49)
      expect(podcastProgress.save).not.toHaveBeenCalled()

      await render({ ...track, streamUrl: 'https://audio.example.com/replacement.mp3' }, 'different-profile')
      await settle()
      audio.currentTime = 20
      await move('seekforward', 2.75, forward)
      expect(audio.currentTime).toBe(20)
      expect(podcastProgress.save).not.toHaveBeenCalled()
      await act(async () => oldPlay({ action: 'play' }))
      expect(toggle).not.toHaveBeenCalled()
      await move('seekforward', 2.75)
      expect(audio.currentTime).toBe(22.75)
      expect(podcastProgress.save).not.toHaveBeenCalled()
      await decoderSeeked(audio)
      expect(podcastProgress.save).toHaveBeenLastCalledWith('offset-episode', 22750, false, 'different-profile')

      const replacementForward = handlers.get('seekforward')!
      await render(sampleTrack, 'different-profile', true)
      await settle()
      expect(handlers.has('seekforward')).toBe(false)
      expect(handlers.has('seekbackward')).toBe(false)
      await act(async () => oldPause({ action: 'pause' }))
      expect(toggle).not.toHaveBeenCalled()
      podcastProgress.save.mockClear()
      audio.currentTime = 11
      await move('seekforward', 8, replacementForward)
      expect(audio.currentTime).toBe(11)
      expect(podcastProgress.save).not.toHaveBeenCalled()
    } finally {
      if (previous) Object.defineProperty(navigator, 'mediaSession', previous)
      else Reflect.deleteProperty(navigator, 'mediaSession')
    }
  })

  it('keeps audio transport when Media Session has no position method', async () => {
    const session = { setActionHandler: vi.fn(), playbackState: 'none' }
    const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaSession')
    Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true })
    try {
      await act(async () => root.render(<AudioPlayerBar track={{ ...sampleTrack, mediaType: 'music' }} isPlaying
        volume={0.8} onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />))
      await settle()
      expect(host.querySelector('[aria-label="Pause audio"]')).not.toBeNull()
      expect(session.setActionHandler).toHaveBeenCalledWith('play', expect.any(Function))
    } finally {
      if (previous) Object.defineProperty(navigator, 'mediaSession', previous)
      else Reflect.deleteProperty(navigator, 'mediaSession')
    }
  })

  it('does not let retiring audio cleanup clear a newer Media Session owner', async () => {
    const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>()
    const session = {
      setActionHandler: (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
        if (handler) handlers.set(action, handler)
        else handlers.delete(action)
      },
      metadata: null as MediaMetadata | null,
      playbackState: 'none',
    }
    const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaSession')
    Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true })
    const newerPlay = vi.fn()
    try {
      await act(async () => root.render(<AudioPlayerBar track={{ ...sampleTrack, mediaType: 'music' }} isPlaying
        volume={0.8} onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />))
      await settle()
      expect(handlers.has('play')).toBe(true)

      const unregisterNewerOwner = registerMediaSessionHandlers({
        onPlay: newerPlay,
        onPause: () => {},
        onSeekForward: () => {},
        onSeekBackward: () => {},
        onSeekTo: () => {},
        onPreviousTrack: () => {},
        onNextTrack: () => {},
        onStop: () => {},
      })
      const newerMetadata = { title: 'Current owner' } as MediaMetadata
      session.metadata = newerMetadata
      session.playbackState = 'playing'
      const newerHandlers = new Map(handlers)
      const newerPlayHandler = handlers.get('play')
      expect(newerPlayHandler).toBeDefined()

      await act(async () => root.render(null))
      expect([...handlers]).toEqual([...newerHandlers])
      expect(handlers.get('play')).toBe(newerPlayHandler)
      expect(session.metadata).toBe(newerMetadata)
      expect(session.playbackState).toBe('playing')
      await act(async () => newerPlayHandler!({ action: 'play' }))
      expect(newerPlay).toHaveBeenCalledTimes(1)
      unregisterNewerOwner()
      expect(handlers.has('play')).toBe(false)
    } finally {
      if (previous) Object.defineProperty(navigator, 'mediaSession', previous)
      else Reflect.deleteProperty(navigator, 'mediaSession')
    }
  })

  it('clears its metadata, playback state, and all transport actions on current-owner cleanup', async () => {
    const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>()
    const session = {
      setActionHandler: (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
        if (handler) handlers.set(action, handler)
        else handlers.delete(action)
      },
      metadata: null as MediaMetadata | null,
      playbackState: 'none',
    }
    const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaSession')
    const previousMetadata = Object.getOwnPropertyDescriptor(globalThis, 'MediaMetadata')
    Object.defineProperty(globalThis, 'MediaMetadata', {
      value: class TestMediaMetadata { constructor(readonly init: MediaMetadataInit) {} },
      configurable: true,
    })
    Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true })
    try {
      await act(async () => root.render(<AudioPlayerBar track={{ ...sampleTrack, mediaType: 'music' }} isPlaying
        queue={[{ ...sampleTrack, id: 'queued-next', mediaType: 'music' }]}
        onPlayNext={() => {}}
        volume={0.8} onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />))
      await settle()
      expect(session.metadata).not.toBeNull()
      expect(session.playbackState).toBe('playing')
      for (const action of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekbackward', 'seekforward', 'seekto']) {
        expect(handlers.has(action as MediaSessionAction)).toBe(true)
      }

      await act(async () => root.render(null))
      expect(session.metadata).toBeNull()
      expect(session.playbackState).toBe('none')
      expect(handlers.size).toBe(0)
    } finally {
      if (previous) Object.defineProperty(navigator, 'mediaSession', previous)
      else Reflect.deleteProperty(navigator, 'mediaSession')
      if (previousMetadata) Object.defineProperty(globalThis, 'MediaMetadata', previousMetadata)
      else Reflect.deleteProperty(globalThis, 'MediaMetadata')
    }
  })

  it('shows complete ordered queue identities and targets exact repeated-title occurrences', async () => {
    const first={...sampleTrack,id:'queue-first',name:'Retained ordinary programme: the first distinct edition'}
    const second={...sampleTrack,id:'queue-second',name:'Retained ordinary programme: the second distinct edition'}
    const duplicate={...sampleTrack,id:'same-track',name:'Same episode title'}
    const queue=[first,second,duplicate,duplicate]
    const remove=vi.fn(),move=vi.fn()
    await act(async()=>root.render(<AudioPlayerBar track={sampleTrack} isPlaying queue={queue} onRemoveFromQueue={remove} onMoveInQueue={move}
      volume={0.8} onTogglePlay={()=>{}} onStop={()=>{}} onVolumeChange={()=>{}}/>))
    await settle()
    await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Audio queue"]')!.click())
    const rows=[...host.querySelectorAll('.audio-queue-list > li')]
    expect(rows.map(row=>row.querySelector('.audio-queue-item-position')?.textContent)).toEqual(['1','2','3','4'])
    expect(rows.map(row=>row.querySelector('.audio-queue-item-title')?.textContent)).toEqual(queue.map(item=>item.name))
    const thirdRow=rows[2], fourthRow=rows[3]
    if (!thirdRow || !fourthRow) throw new Error('Exact queue occurrences missing')
    const fourth=fourthRow.querySelector<HTMLButtonElement>('[aria-label="Move Same episode title earlier (queue item 4)"]')!
    await act(async()=>fourth.click())
    expect(move).toHaveBeenCalledWith(queue,3,-1)
    await act(async()=>thirdRow.querySelector<HTMLButtonElement>('[aria-label="Remove Same episode title from queue (queue item 3)"]')!.click())
    expect(remove).toHaveBeenCalledWith(queue,2)
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('presents an exact retained catalogue queue credit without rewriting it or changing another endpoint', async () => {
    const source=DISCOVERED_RESOURCES.find(resource=>resource.id==='res-music-imslp')!
    const legacy:AudioTrackState={id:source.id,name:source.name,provider:source.provides,streamUrl:source.playbackUrl!,mediaType:'music'}
    const custom={...legacy,provider:'Owner-supplied credit'}
    const other={...legacy,streamUrl:'https://fixture.invalid/different.wav'}
    const queue=[legacy,custom,other]
    const raw=JSON.stringify(queue)
    await act(async()=>root.render(<AudioPlayerBar track={sampleTrack} isPlaying={false} queue={queue}
      volume={0.8} onTogglePlay={()=>{}} onStop={()=>{}} onVolumeChange={()=>{}}/>))
    await settle()
    await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Audio queue"]')!.click())
    expect([...host.querySelectorAll('.audio-queue-item-provider')].map(row=>row.textContent)).toEqual([
      UNKNOWN_CATALOGUE_PUBLISHER, custom.provider, other.provider,
    ])
    expect(JSON.stringify(queue)).toBe(raw)
  })

  it('keeps current direct podcast source credit in the mini player and hides unproven contact text',async()=>{
    const direct:AudioTrackState={id:'authored-direct-podcast',name:'Direct podcast',provider:'Owner supplied source',
      streamUrl:'https://fixture.invalid/direct.m4a',mediaType:'podcast',podcastCreditSource:'catalogue'}
    const render=(track:AudioTrackState)=>act(async()=>root.render(<AudioPlayerBar track={track} isPlaying={false}
      volume={0.8} onTogglePlay={()=>{}} onStop={()=>{}} onVolumeChange={()=>{}}/>))
    await render(direct);await settle()
    expect(host.querySelector('.audio-player-provider')?.textContent).toBe('Owner supplied source')
    await render({...direct,id:'unknown-direct',provider:'Old unproven contact',podcastCreditSource:undefined});await settle()
    expect(host.querySelector('.audio-player-provider')?.textContent).toBe('RSS Feed')
  })

  it('retains keyboard removal focus on exact nearest occurrence, then the queue opener when empty', async () => {
    const first={...sampleTrack,id:'remove-first',name:'Same episode title'}
    const second={...sampleTrack,id:'remove-second',name:'Same episode title'}
    let refuse=true
    function RemovalHarness(){
      const [queue,setQueue]=useState([first,second])
      return <AudioPlayerBar track={sampleTrack} isPlaying queue={queue} onRemoveFromQueue={(snapshot,index)=>{if(!refuse)setQueue(previous=>previous===snapshot?previous.filter((_,i)=>i!==index):previous)}}
        volume={0.8} onTogglePlay={()=>{}} onStop={()=>{}} onVolumeChange={()=>{}}/>
    }
    await act(async()=>root.render(<RemovalHarness/>));await settle()
    const opener=host.querySelector<HTMLButtonElement>('[aria-label="Audio queue"]')!
    await act(async()=>opener.click())
    const getRemove=(position:number)=>host.querySelector<HTMLButtonElement>(`[aria-label="Remove Same episode title from queue (queue item ${position})"]`)!
    const secondRemove=getRemove(2)
    await act(async()=>{secondRemove.focus();secondRemove.click()})
    expect(document.activeElement).toBe(secondRemove)
    expect(host.querySelectorAll('.audio-queue-item')).toHaveLength(2)
    expect(host.querySelector('.audio-queue-drawer [role="status"]')?.textContent).toBe('')
    refuse=false
    await act(async()=>secondRemove.click())
    expect(host.querySelectorAll('.audio-queue-item')).toHaveLength(1)
    expect(document.activeElement).toBe(getRemove(1))
    expect(host.querySelector('.audio-queue-drawer [role="status"]')?.textContent).toContain('from position 2. 1 item remains')
    await act(async()=>getRemove(1).click())
    expect(host.querySelectorAll('.audio-queue-item')).toHaveLength(0)
    expect(document.activeElement).toBe(opener)
    expect(host.querySelector('.audio-queue-drawer [role="status"]')?.textContent).toContain('from position 1. 0 items remain')
  })

  it('handles Escape inside Up Next before route Back and restores the exact queue opener', async () => {
    const stop = vi.fn()
    const onGlobalKey = vi.fn()
    window.addEventListener('keydown', onGlobalKey)
    try {
      await act(async () => root.render(<AudioPlayerBar track={sampleTrack} isPlaying
        queue={[{ ...sampleTrack, id: 'queued-item', name: 'Other station' }]} onRemoveFromQueue={() => {}}
        volume={0.8} onTogglePlay={() => {}} onStop={stop} onVolumeChange={() => {}} />))
      await settle()
      const opener = host.querySelector<HTMLButtonElement>('[aria-label="Audio queue"]')!
      await act(async () => { opener.click() })
      const queued = host.querySelector<HTMLButtonElement>('[aria-label="Remove Other station from queue (queue item 1)"]')!
      queued.focus()
      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      await act(async () => { queued.dispatchEvent(escape) })
      expect(escape.defaultPrevented).toBe(true)
      expect(onGlobalKey).not.toHaveBeenCalled()
      expect(host.querySelector('.audio-queue-drawer')).toBeNull()
      expect(document.activeElement).toBe(opener)
      expect(stop).not.toHaveBeenCalled()
      await act(async () => { opener.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
      expect(onGlobalKey).toHaveBeenCalledOnce()
    } finally {
      window.removeEventListener('keydown', onGlobalKey)
    }
  })

  it('reports the same radio analyzer only while its existing audio context is running', async () => {
    const report = vi.fn()
    const context = Object.assign(new EventTarget(), { state: 'suspended' })
    const analyser = { context, fftSize: 64, frequencyBinCount: 32, connect: vi.fn(), disconnect: vi.fn() }
    createAnalyserSpy.mockReturnValue(analyser)
    await act(async () => root.render(
      <AudioPlayerBar track={sampleTrack} isPlaying volume={0.8} onTogglePlay={() => {}}
        onStop={() => {}} onVolumeChange={() => {}} onRadioPlayback={report} />,
    ))
    await settle()
    await act(async () => { host.querySelector('audio')!.dispatchEvent(new Event('playing')) })
    expect(report).toHaveBeenLastCalledWith(sampleTrack, true)

    await act(async () => {
      context.state = 'running'
      context.dispatchEvent(new Event('statechange'))
    })
    expect(report).toHaveBeenLastCalledWith(sampleTrack, true, analyser)
    expect(createAnalyserSpy).toHaveBeenCalledTimes(1)
    await act(async () => {
      context.state = 'suspended'
      context.dispatchEvent(new Event('statechange'))
    })
    expect(report).toHaveBeenLastCalledWith(sampleTrack, true)
    await act(async () => { host.querySelector('audio')!.dispatchEvent(new Event('waiting')) })
    expect(report).toHaveBeenLastCalledWith(sampleTrack, false)
    expect(createAnalyserSpy).toHaveBeenCalledTimes(1)
  })

  it('exposes a mixer rate only for confirmed playback in the current running audio graph', async () => {
    let context: OwnedContext | undefined
    class OwnedContext extends EventTarget {
      state = 'suspended'
      sampleRate = 48000
      destination = {}
      createMediaElementSource = createMediaElementSourceSpy
      createBiquadFilter = createBiquadFilterSpy
      createAnalyser = () => ({ ...(createAnalyserSpy as unknown as () => Record<string, unknown>)(), context: this })
      resume = vi.fn(() => Promise.resolve())
      close = closeAudioCtxSpy
      constructor() {
        super()
        context = this
      }
    }
    vi.stubGlobal('AudioContext', OwnedContext)
    const render = (track: AudioTrackState, profileId = 'default') => act(async () => {
      root.render(<AudioPlayerBar track={track} profileId={profileId} isPlaying
        volume={0.8} onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />)
    })
    const event = (name: string) => act(async () => { host.querySelector('audio')?.dispatchEvent(new Event(name)) })
    const state = (value: string) => act(async () => {
      context!.state = value
      context!.dispatchEvent(new Event('statechange'))
    })
    const tags = () => Array.from(document.querySelectorAll('.anp-format-badge'), badge => badge.textContent)
    const mixer = 'Browser mixer: 48 kHz'
    await render(sampleTrack)
    await settle()
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Expand Now Playing visualizer"]')!.click())
    expect(tags()).not.toContain(mixer)
    await state('running')
    expect(tags()).not.toContain(mixer)
    await event('playing')
    expect(tags()).toContain(mixer)
    await state('suspended')
    expect(tags()).not.toContain(mixer)
    await state('running')
    expect(tags()).toContain(mixer)
    await event('waiting')
    expect(tags()).not.toContain(mixer)
    await event('playing')
    expect(tags()).toContain(mixer)
    const replacement = { ...sampleTrack, streamUrl: 'https://radio.example.com/new.mp3' }
    await render(replacement)
    expect(tags()).not.toContain(mixer)
    await settle()
    await event('playing')
    expect(tags()).toContain(mixer)
    await render(replacement, 'different-profile')
    expect(tags()).not.toContain(mixer)
  })

  it('defers the Linux admitted spoken-media graph until the exact decoder advances and retires it with its owner', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15')
    const podcast = { ...sampleTrack, id: 'one', mediaType: 'podcast' as const, streamUrl: 'https://example.test/one.m4a' }
    const opaque = (ch: string) => 'kstream://localhost/' + ch.repeat(32)
    native.openStream.mockResolvedValueOnce({url:opaque('a'),session:61,format:'direct'})
      .mockResolvedValueOnce({url:opaque('b'),session:62,format:'direct'})
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1,2,3]), {headers:{'content-type':'audio/mp4'}})))
    vi.spyOn(URL,'createObjectURL').mockReturnValueOnce('blob:owner-a').mockReturnValueOnce('blob:owner-b')
    vi.spyOn(URL,'revokeObjectURL').mockImplementation(() => {})
    const render = (profileId: string) => act(async () => root.render(
      <AudioPlayerBar track={podcast} profileId={profileId} isPlaying volume={0.37}
        onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    const report = async (el: HTMLAudioElement, time: number, trusted: boolean) => {
      Object.defineProperties(el,{currentTime:{value:time,configurable:true},currentSrc:{value:el.getAttribute('src'),configurable:true},
        HAVE_CURRENT_DATA:{value:2,configurable:true},readyState:{value:4,configurable:true},duration:{value:30,configurable:true},
        paused:{value:false,configurable:true},ended:{value:false,configurable:true}})
      await act(async () => {
        const event=new Event('timeupdate')
        Object.defineProperty(event,'isTrusted',{value:trusted})
        el.dispatchEvent(event)
      })
    }
    await render('a')
    await settle()
    const first=host.querySelector('audio')!
    expect(first.getAttribute('src')).toBe('blob:owner-a')
    expect(first.volume).toBe(0.37)
    expect(createMediaElementSourceSpy).not.toHaveBeenCalled()
    await report(first,0.2,false)
    await report(first,0.4,true)
    expect(createMediaElementSourceSpy).not.toHaveBeenCalled()
    await report(first,0.5,true)
    expect(createMediaElementSourceSpy).toHaveBeenCalledExactlyOnceWith(first)
    expect(createBiquadFilterSpy).toHaveBeenCalledTimes(3)
    expect(createAnalyserSpy).toHaveBeenCalledTimes(1)
    await report(first,0.8,true)
    expect(createMediaElementSourceSpy).toHaveBeenCalledTimes(1)
    await render('b')
    await settle()
    const second=host.querySelector('audio')!
    expect(second).not.toBe(first)
    expect(second.getAttribute('src')).toBe('blob:owner-b')
    expect(closeAudioCtxSpy).toHaveBeenCalledTimes(1)
    await report(first,1.1,true)
    expect(createMediaElementSourceSpy).toHaveBeenCalledTimes(1)
    await report(second,0.1,true)
    expect(createMediaElementSourceSpy).toHaveBeenCalledTimes(1)
    await report(second,0.4,true)
    expect(createMediaElementSourceSpy).toHaveBeenCalledTimes(2)
    expect(createMediaElementSourceSpy).toHaveBeenLastCalledWith(second)
    expect(createBiquadFilterSpy).toHaveBeenCalledTimes(6)
    expect(createAnalyserSpy).toHaveBeenCalledTimes(2)
    expect(second.volume).toBe(0.37)
  })

  it.each(['downstream','source-connect'] as const)('retires the exact native owner after %s DSP attachment failure and retries safely', async failure => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15')
    const podcast = { ...sampleTrack, id:'graph-fail', mediaType:'podcast' as const, streamUrl:'https://example.test/graph-fail.m4a' }
    const opaque = (ch: string) => 'kstream://localhost/' + ch.repeat(32)
    native.openStream.mockResolvedValueOnce({url:opaque('a'),session:71,format:'direct'})
      .mockResolvedValueOnce({url:opaque('b'),session:72,format:'direct'})
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1,2,3]), {headers:{'content-type':'audio/mp4'}})))
    vi.spyOn(URL,'createObjectURL').mockReturnValueOnce('blob:failed-graph').mockReturnValueOnce('blob:retry-graph')
    const revoke=vi.spyOn(URL,'revokeObjectURL').mockImplementation(() => {})
    const disconnect=vi.fn()
    if(failure==='downstream')createBiquadFilterSpy.mockImplementationOnce(()=>{throw Error('downstream failed')})
    else createMediaElementSourceSpy.mockReturnValueOnce({connect:()=>{throw Error('source failed')},disconnect})
    const toggle=vi.fn()
    const render=(isPlaying:boolean)=>act(async()=>root.render(
      <AudioPlayerBar track={podcast} profileId="graph-owner" isPlaying={isPlaying} volume={0.37}
        onTogglePlay={toggle} onStop={()=>{}} onVolumeChange={()=>{}}/>,
    ))
    const report=async(el:HTMLAudioElement,time:number)=>{
      Object.defineProperties(el,{currentTime:{value:time,configurable:true},currentSrc:{value:el.getAttribute('src'),configurable:true},
        HAVE_CURRENT_DATA:{value:2,configurable:true},readyState:{value:4,configurable:true},duration:{value:30,configurable:true},
        paused:{value:false,configurable:true},ended:{value:false,configurable:true}})
      await act(async()=>{const event=new Event('timeupdate');Object.defineProperty(event,'isTrusted',{value:true});el.dispatchEvent(event)})
    }
    await render(true);await settle()
    const first=host.querySelector('audio')!
    await report(first,0.2);await report(first,0.4)
    expect(host.textContent).toContain('Audio processing could not connect. Try playing this source again.')
    expect(first.hasAttribute('src')).toBe(false)
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:failed-graph')
    expect(native.closeStream).toHaveBeenCalledExactlyOnceWith(71)
    expect(toggle).toHaveBeenCalledTimes(1)
    expect(closeAudioCtxSpy).toHaveBeenCalledTimes(1)
    expect(createMediaElementSourceSpy).toHaveBeenCalledTimes(failure==='downstream'?0:1)
    expect(disconnect).toHaveBeenCalledTimes(failure==='downstream'?0:1)
    await report(first,0.8)
    expect(native.closeStream).toHaveBeenCalledTimes(1)
    await render(false)
    await act(async()=>host.querySelector<HTMLButtonElement>('button[aria-label="Play audio"]')!.click())
    await render(true);await settle()
    const second=host.querySelector('audio')!
    expect(second).not.toBe(first)
    expect(second.getAttribute('src')).toBe('blob:retry-graph')
    await report(second,0.2);await report(second,0.4)
    expect(createMediaElementSourceSpy).toHaveBeenLastCalledWith(second)
    expect(host.textContent).not.toContain('Audio processing could not connect.')
    expect(second.volume).toBe(0.37)
  })

  it('refuses a suspended direct-audio processing context before binding when resume rejects', async () => {
    vi.spyOn(navigator,'userAgent','get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15')
    class SuspendedContext {
      state='suspended'
      destination={}
      createMediaElementSource=createMediaElementSourceSpy
      createBiquadFilter=createBiquadFilterSpy
      createAnalyser=createAnalyserSpy
      resume=vi.fn(()=>Promise.reject(new Error('device refused')))
      close=closeAudioCtxSpy
    }
    vi.stubGlobal('AudioContext',SuspendedContext)
    native.openStream.mockResolvedValueOnce({url:'kstream://localhost/'+'c'.repeat(32),session:73,format:'direct'})
    vi.stubGlobal('fetch',vi.fn(async()=>new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'audio/mp4'}})))
    vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:resume-refused')
    const revoke=vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{})
    const toggle=vi.fn()
    const podcast={...sampleTrack,id:'resume-refused',mediaType:'podcast' as const,streamUrl:'https://example.test/one.m4a'}
    await act(async()=>root.render(<AudioPlayerBar track={podcast} isPlaying volume={0.37} onTogglePlay={toggle} onStop={()=>{}} onVolumeChange={()=>{}}/>))
    await settle()
    const media=host.querySelector('audio')!
    expect(media.getAttribute('src')).toBe('blob:resume-refused')
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled()
    for(const time of [0.2,0.4]) {
      Object.defineProperties(media,{currentTime:{value:time,configurable:true},currentSrc:{value:media.getAttribute('src'),configurable:true},
        HAVE_CURRENT_DATA:{value:2,configurable:true},readyState:{value:4,configurable:true},duration:{value:30,configurable:true},
        paused:{value:false,configurable:true},ended:{value:false,configurable:true}})
      await act(async()=>{const event=new Event('timeupdate');Object.defineProperty(event,'isTrusted',{value:true});media.dispatchEvent(event)})
    }
    await settle()
    expect(createMediaElementSourceSpy).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Audio processing could not connect.')
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:resume-refused')
    expect(native.closeStream).toHaveBeenCalledExactlyOnceWith(73)
    expect(toggle).toHaveBeenCalledTimes(1)
  })

  it.each(['resolve','reject'] as const)('cannot let an expired paused graph resume %s settle a newer attempt on the same decoder', async late => {
    vi.spyOn(navigator,'userAgent','get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15')
    const resumes:{resolve:()=>void;reject:()=>void}[]=[]
    let context!:HeldContext
    class HeldContext {
      state='suspended'
      destination={}
      createMediaElementSource=createMediaElementSourceSpy
      createBiquadFilter=createBiquadFilterSpy
      createAnalyser=createAnalyserSpy
      resume=vi.fn(()=>new Promise<void>((resolve,reject)=>resumes.push({resolve,reject:()=>reject(new Error('old resume refused'))})))
      close=closeAudioCtxSpy
      constructor(){context=this}
    }
    vi.stubGlobal('AudioContext',HeldContext)
    native.openStream.mockResolvedValueOnce({url:'kstream://localhost/'+'d'.repeat(32),session:74,format:'direct'})
    vi.stubGlobal('fetch',vi.fn(async()=>new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'audio/mp4'}})))
    vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:held-resume')
    vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{})
    const podcast={...sampleTrack,id:'held-resume',mediaType:'podcast' as const,streamUrl:'https://example.test/one.m4a'}
    const toggle=vi.fn()
    const render=(isPlaying:boolean)=>act(async()=>root.render(<AudioPlayerBar track={podcast} isPlaying={isPlaying} volume={0.37} onTogglePlay={toggle} onStop={()=>{}} onVolumeChange={()=>{}}/>))
    await render(true);await settle()
    const media=host.querySelector('audio')!
    const report=async(time:number,paused=false)=>{
      Object.defineProperties(media,{currentTime:{value:time,configurable:true},currentSrc:{value:media.getAttribute('src'),configurable:true},
        HAVE_CURRENT_DATA:{value:2,configurable:true},readyState:{value:4,configurable:true},duration:{value:30,configurable:true},
        paused:{value:paused,configurable:true},ended:{value:false,configurable:true}})
      await act(async()=>{const event=new Event('timeupdate');Object.defineProperty(event,'isTrusted',{value:true});media.dispatchEvent(event)})
    }
    vi.useFakeTimers()
    try {
      await report(0.2);await report(0.4)
      expect(resumes).toHaveLength(1)
      await report(0.4,true);await render(false)
      await act(async()=>vi.advanceTimersByTimeAsync(2100))
      expect(host.textContent).not.toContain('Audio processing could not connect.')
      expect(native.closeStream).not.toHaveBeenCalled()
      await render(true)
      await report(0.5);await report(0.8)
      expect(resumes).toHaveLength(2)
      if(late==='resolve')context.state='running'
      await act(async()=>resumes[0]![late]())
      expect(createMediaElementSourceSpy).not.toHaveBeenCalled()
      expect(host.textContent).not.toContain('Audio processing could not connect.')
      expect(native.closeStream).not.toHaveBeenCalled()
      if(late==='resolve'){
        await act(async()=>resumes[1]!.resolve())
        expect(createMediaElementSourceSpy).toHaveBeenCalledExactlyOnceWith(media)
        expect(media.getAttribute('src')).toBe('blob:held-resume')
      }else{
        // A late rejection must not have cleared the new attempt's timer.
        await act(async()=>vi.advanceTimersByTimeAsync(2100))
        expect(host.textContent).toContain('Audio processing could not connect.')
        expect(native.closeStream).toHaveBeenCalledExactlyOnceWith(74)
        expect(createMediaElementSourceSpy).not.toHaveBeenCalled()
        context.state='running'
        await act(async()=>resumes[1]!.resolve())
        expect(createMediaElementSourceSpy).not.toHaveBeenCalled()
        expect(native.closeStream).toHaveBeenCalledTimes(1)
      }
    } finally {vi.useRealTimers()}
  })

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

  it('uses the latest play and volume intent after opening a stream', async () => {
    let resolveOpen!: (value: { url: string; session: number; format: 'direct' }) => void
    native.openStream.mockImplementation(() => new Promise((resolve) => { resolveOpen = resolve }))
    const props = {
      track: sampleTrack,
      isPlaying: true,
      volume: 0.8,
      onTogglePlay: () => {},
      onStop: () => {},
      onVolumeChange: () => {},
    }

    await act(async () => { root.render(<AudioPlayerBar {...props} />) })
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
    await act(async () => { root.render(<AudioPlayerBar {...props} isPlaying={false} volume={0.25} />) })
    resolveOpen({ url: 'kstream://localhost/audio-handle-1', session: 42, format: 'direct' })
    await settle()

    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
    expect(document.querySelector('audio')?.volume).toBe(0.25)
  })

  it('closes and clears the Web Audio graph when the track is removed', async () => {
    const props = {
      isPlaying: false,
      volume: 0.8,
      onTogglePlay: () => {},
      onStop: () => {},
      onVolumeChange: () => {},
    }
    await act(async () => { root.render(<AudioPlayerBar {...props} track={sampleTrack} />) })
    await settle()
    expect(createMediaElementSourceSpy).toHaveBeenCalledTimes(1)

    await act(async () => { root.render(<AudioPlayerBar {...props} track={null} />) })
    await settle()

    expect(closeAudioCtxSpy).toHaveBeenCalledTimes(1)
    expect(document.querySelector('audio')).toBeNull()
  })

  it('shows a rejected play request and reconciles the requested play state', async () => {
    const onTogglePlay = vi.fn()
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(new Error('blocked'))
    await act(async () => {
      root.render(
        <AudioPlayerBar
          track={sampleTrack}
          isPlaying
          volume={0.8}
          onTogglePlay={onTogglePlay}
          onStop={() => {}}
          onVolumeChange={() => {}}
        />,
      )
    })
    await settle()

    expect(document.querySelector('[role="alert"]')?.textContent).toContain('playback unavailable')
    expect(onTogglePlay).toHaveBeenCalledTimes(1)
  })

  it('does not report or pause the current track when a superseded resume rejects', async () => {
    const onTogglePlay = vi.fn()
    const props = {
      track: sampleTrack,
      volume: 0.8,
      onTogglePlay,
      onStop: () => {},
      onVolumeChange: () => {},
    }
    await act(async () => { root.render(<AudioPlayerBar {...props} isPlaying={false} />) })
    await settle()

    let rejectResume: ((reason: Error) => void) | undefined
    const play = vi.mocked(HTMLMediaElement.prototype.play)
    play.mockImplementationOnce(() => new Promise((_, reject) => { rejectResume = reject }))
    await act(async () => { root.render(<AudioPlayerBar {...props} isPlaying />) })
    expect(rejectResume).toBeTypeOf('function')

    const nextTrack = { ...sampleTrack, id: 'radio-2', streamUrl: 'https://radio.example.com/other.mp3', name: 'Example Next FM' }
    native.openStream.mockResolvedValueOnce({ url: 'kstream://localhost/audio-handle-2', session: 43, format: 'direct' })
    await act(async () => { root.render(<AudioPlayerBar {...props} track={nextTrack} isPlaying />) })
    await settle()
    expect(host.querySelector('audio')?.getAttribute('src')).toBe('kstream://localhost/audio-handle-2')
    expect(native.closeStream).toHaveBeenCalledWith(42)
    expect(native.closeStream).not.toHaveBeenCalledWith(43)

    await act(async () => { rejectResume?.(new Error('Old resume aborted by track switch')) })
    expect(document.querySelector('[role="alert"]')).toBeNull()
    expect(onTogglePlay).not.toHaveBeenCalled()
  })

  it('keeps playback errors out of the transport row and lets the listener dismiss them', async () => {
    const onTogglePlay = vi.fn()
    await act(async () => {
      root.render(
        <AudioPlayerBar
          track={sampleTrack}
          isPlaying
          volume={0.8}
          onTogglePlay={onTogglePlay}
          onStop={() => {}}
          onVolumeChange={() => {}}
        />,
      )
    })
    await settle()

    await act(async () => {
      const audio = document.querySelector('audio')!
      Object.defineProperty(audio, 'error', { value: { code: 2 }, configurable: true })
      audio.dispatchEvent(new Event('error'))
    })

    const alert = document.querySelector('[role="alert"]')!
    expect(alert.textContent).toContain('Unable to connect to audio stream.')
    expect(onTogglePlay).toHaveBeenCalledTimes(1)
    expect(native.closeStream).toHaveBeenCalledOnce()
    expect(native.closeStream).toHaveBeenCalledWith(42)
    expect(alert.closest('.audio-player-controls')).toBeNull()
    expect(alert.parentElement?.classList.contains('audio-player-status-row')).toBe(true)

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[aria-label="Dismiss audio playback error"]')?.click()
    })
    expect(document.querySelector('[role="alert"]')).toBeNull()
  })

  it.each([
    [3, 'The audio decoder could not read this stream.'],
    [4, 'This audio format or source isn’t supported.'],
  ] as const)('reports a decoder-specific failure, closes its native session and can retry (%s)', async (code, message) => {
    native.openStream.mockResolvedValueOnce({ url: 'kstream://localhost/audio-first', session: 51, format: 'direct' })
      .mockResolvedValueOnce({ url: 'kstream://localhost/audio-retry', session: 52, format: 'direct' })
    function Harness() {
      const [isPlaying, setIsPlaying] = useState(true)
      return <AudioPlayerBar track={sampleTrack} isPlaying={isPlaying} volume={0.8}
        onTogglePlay={() => setIsPlaying((playing) => !playing)} onStop={() => {}} onVolumeChange={() => {}} />
    }
    await act(async () => root.render(<Harness />))
    await settle()
    const audio = host.querySelector('audio')!
    Object.defineProperty(audio, 'error', { value: { code, message: 'private fixture path must not display' }, configurable: true })
    await act(async () => { audio.dispatchEvent(new Event('error')); audio.dispatchEvent(new Event('stalled')) })
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(message)
    expect(host.textContent).not.toContain('private fixture path')
    expect(host.querySelector('[role="status"]')?.textContent ?? '').not.toContain('Buffering audio')
    expect(native.closeStream.mock.calls).toEqual([[51]])

    Reflect.deleteProperty(audio, 'error')
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Play audio"]')?.click() })
    await settle()
    const retryAudio = host.querySelector('audio')!
    expect(retryAudio).not.toBe(audio)
    expect(retryAudio.getAttribute('src')).toBe('kstream://localhost/audio-retry')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    Object.defineProperty(audio,'error',{value:{code},configurable:true})
    await act(async()=>audio.dispatchEvent(new Event('error')))
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(native.closeStream.mock.calls).toEqual([[51]])
  })

  it('does not report buffering while a new stream is still opening', async () => {
    let resolve!: (value: { url: string; session: number; format: 'direct' }) => void
    native.openStream.mockReturnValueOnce(new Promise((done) => { resolve = done }))
    await act(async () => root.render(<AudioPlayerBar track={sampleTrack} isPlaying volume={0.8}
      onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />))
    const audio = host.querySelector('audio')!
    await act(async () => { audio.dispatchEvent(new Event('waiting')); audio.dispatchEvent(new Event('stalled')) })
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Resolving audio source…')
    await act(async () => { resolve({ url: 'kstream://localhost/audio-owned', session: 53, format: 'direct' }) })
    await settle()
    await act(async () => { audio.dispatchEvent(new Event('waiting')) })
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Buffering audio…')
  })

  it('plays native DASH only after the guarded audio engine initializes and cancels it on a direct switch', async () => {
    const nativeUrl = 'kstream://localhost/00000000000000000000000000000043'
    native.openStream.mockResolvedValueOnce({ url: nativeUrl, session: 43, format: 'dash' })
      .mockResolvedValueOnce({ url: 'kstream://localhost/audio-next-direct', session: 44, format: 'direct' })
    let ready: (value: boolean) => void = () => {}
    let fail: (message: string) => void = () => {}
    const dash = vi.spyOn(dashAudio, 'attachDashAudio').mockImplementation((_audio, _url, signal, onFatal) => {
      fail = onFatal
      return new Promise((resolve) => { ready = resolve; signal.addEventListener('abort', () => resolve(false), { once: true }) })
    })
    const direct = { ...sampleTrack, id: 'direct-next', streamUrl: 'https://radio.example.com/direct.ogg' }
    const render = async (track: AudioTrackState) => act(async () => root.render(
      <AudioPlayerBar track={track} isPlaying volume={0.8} onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    await render({ ...sampleTrack, id: 'dash-opaque', streamUrl: 'https://radio.example.com/station' })
    await settle()
    const media = host.querySelector('audio')!
    expect(dash).toHaveBeenCalledWith(media, nativeUrl, expect.anything(), expect.any(Function))
    expect(media.getAttribute('src')).not.toBe(nativeUrl)
    expect(media.play).not.toHaveBeenCalled()
    await act(async () => { ready(true) })
    expect(media.play).toHaveBeenCalled()
    const signal = dash.mock.calls[0]![2]
    await render(direct)
    await settle()
    expect(signal.aborted).toBe(true)
    expect(native.closeStream).toHaveBeenCalledWith(43)
    expect(media.getAttribute('src')).toBe('kstream://localhost/audio-next-direct')
    await act(async () => { fail('stale DASH failure') })
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('does not open a raw DASH manifest if the native guarded session is unavailable', async () => {
    native.openStream.mockResolvedValueOnce(null)
    const dash = vi.spyOn(dashAudio, 'attachDashAudio').mockResolvedValue(true)
    const toggle = vi.fn()
    const track = { ...sampleTrack, streamUrl: 'https://radio.example.com/example.mpd?source=test' }
    await act(async () => root.render(
      <AudioPlayerBar track={track} isPlaying volume={0.8} onTogglePlay={toggle} onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    await settle()
    expect(dash).not.toHaveBeenCalled()
    expect(host.querySelector('audio')?.getAttribute('src')).not.toBe(track.streamUrl)
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('protected stream player')
    expect(toggle).toHaveBeenCalledTimes(1)
  })

  it('preserves HLS routing when the guarded stream bridge omits its optional format', async () => {
    const nativeUrl = `kstream://localhost/${'a'.repeat(32)}`
    native.openStream.mockResolvedValueOnce({ url: nativeUrl, session: 61 })
    const attach = vi.spyOn(playback, 'attachHlsMedia').mockResolvedValue(() => {})
    const track = { ...sampleTrack, streamUrl: 'https://radio.example.com/live.m3u8?fixture=1' }

    await act(async () => root.render(
      <AudioPlayerBar track={track} isPlaying volume={0.8} onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    await settle()

    const media = host.querySelector('audio')!
    expect(native.openStream).toHaveBeenCalledWith(track.streamUrl)
    expect(attach).toHaveBeenCalledWith(media, nativeUrl, expect.any(Function), expect.any(AbortSignal))
    expect(media.getAttribute('src')).not.toBe(nativeUrl)
  })

  it('clears play intent after a fatal HLS error while keeping the engine message', async () => {
    let failHls: ((message: string) => void) | undefined
    native.openStream.mockResolvedValueOnce({ url: 'kstream://localhost/audio-hls-handle', session: 43, format: 'hls' })
      .mockResolvedValueOnce({ url: 'kstream://localhost/audio-retry-handle', session: 44, format: 'direct' })
    vi.spyOn(playback, 'attachHlsMedia').mockImplementation(async (_element, _url, onFatalError) => {
      failHls = onFatalError
      return () => {}
    })
    const hlsTrack = { ...sampleTrack, streamUrl: 'https://radio.example.com/live.m3u8' }
    function Harness() {
      const [isPlaying, setIsPlaying] = useState(true)
      return <AudioPlayerBar track={hlsTrack} isPlaying={isPlaying} volume={0.8} onTogglePlay={() => setIsPlaying((playing) => !playing)} onStop={() => {}} onVolumeChange={() => {}} />
    }

    await act(async () => {
      root.render(<Harness />)
    })
    await settle()

    expect(failHls).toBeTypeOf('function')
    expect(native.openStream).toHaveBeenCalledTimes(1)
    await act(async () => failHls?.('HLS decoder stopped'))
    expect(document.querySelector<HTMLButtonElement>('[aria-label="Play audio"]')).not.toBeNull()
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('HLS decoder stopped')
    expect(native.closeStream.mock.calls).toEqual([[43]])

    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Play audio"]')?.click())
    await settle()
    expect(native.openStream).toHaveBeenCalledTimes(2)
    expect(document.querySelector('audio')?.getAttribute('src')).toBe('kstream://localhost/audio-retry-handle')
  })

  it.each([
    ['blocked', 'This stream address is not allowed. Try a different audio link.'],
    ['unsupported-stream', 'This kind of audio stream isn’t supported. Try a direct audio link.'],
    ['timeout', 'The audio source took too long to respond. Try again.'],
    ['http-status', 'This audio source requires sign-in or permission. Check the connected source.'],
  ] as const)('shows a private-safe message for a typed native audio refusal: %s', async (code, expected) => {
    const privateDetail = 'synthetic-private-provider-and-token'
    native.openStream.mockRejectedValueOnce(new IngestError(code, code === 'http-status' ? `Provider answered with HTTP 403: ${privateDetail}` : privateDetail))
    const toggle = vi.fn()
    await act(async () => root.render(<AudioPlayerBar track={sampleTrack} isPlaying
      volume={0.8} onTogglePlay={toggle} onStop={() => {}} onVolumeChange={() => {}} />))
    await settle()
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(expected)
    expect(host.textContent).not.toContain(privateDetail)
    expect(host.querySelector('audio')?.getAttribute('src')).toBeNull()
    expect(native.openStream).toHaveBeenCalledTimes(1)
    expect(toggle).toHaveBeenCalledTimes(1)
  })

  it('reopens a native audio session when playback is started again after stream-open failure', async () => {
    native.openStream.mockRejectedValueOnce(new Error('fixture connection failure'))
      .mockResolvedValueOnce({ url: 'kstream://localhost/audio-recovered-handle', session: 45, format: 'direct' })
    function Harness() {
      const [isPlaying, setIsPlaying] = useState(true)
      return <AudioPlayerBar track={sampleTrack} isPlaying={isPlaying} volume={0.8} onTogglePlay={() => setIsPlaying((playing) => !playing)} onStop={() => {}} onVolumeChange={() => {}} />
    }

    await act(async () => root.render(<Harness />))
    await settle()
    expect(native.openStream).toHaveBeenCalledTimes(1)
    expect(document.querySelector<HTMLButtonElement>('[aria-label="Play audio"]')).not.toBeNull()
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Stream playback unavailable or blocked by network.')
    expect(host.textContent).not.toContain('fixture connection failure')

    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Play audio"]')?.click())
    await settle()
    expect(native.openStream).toHaveBeenCalledTimes(2)
    expect(document.querySelector('audio')?.getAttribute('src')).toBe('kstream://localhost/audio-recovered-handle')
  })

  it.each(['podcast', 'audiobook'] as const)('clears play intent when a %s ends with an empty queue', async (mediaType) => {
    const onTogglePlay = vi.fn()
    const track = { ...sampleTrack, id: `${mediaType}-ended`, mediaType }
    await act(async () => {
      root.render(<AudioPlayerBar track={track} isPlaying volume={0.8} onTogglePlay={onTogglePlay} onStop={() => {}} onVolumeChange={() => {}} />)
    })
    await settle()

    const audio = host.querySelector('audio')!
    await act(async () => audio.dispatchEvent(new Event('ended')))
    expect(onTogglePlay).not.toHaveBeenCalled()
    expect(podcastProgress.save).not.toHaveBeenCalled()
    Object.defineProperty(audio, 'ended', { value: true, configurable: true })
    await act(async () => audio.dispatchEvent(new Event('ended')))

    expect(onTogglePlay).toHaveBeenCalledOnce()
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Audio playback ended.')
    expect(podcastProgress.save).toHaveBeenCalledWith(mediaType === 'audiobook' ? `audiobook:${track.id}` : track.id, 0, true, 'default')
  })

  it('reports connecting and buffering until the media element actually plays', async () => {
    await act(async () => {
      root.render(<AudioPlayerBar track={sampleTrack} isPlaying volume={0.8} onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />)
    })
    await settle()

    expect(document.querySelector('[role="status"]')?.textContent).toBe('Connecting to audio stream…')
    await act(async () => document.querySelector('audio')?.dispatchEvent(new Event('waiting')))
    expect(document.querySelector('[role="status"]')?.textContent).toBe('Buffering audio…')
    await act(async () => document.querySelector('audio')?.dispatchEvent(new Event('playing')))
    expect(document.querySelector('[role="status"]')).toBeNull()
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

  it('returns focus to the current route when the page that opened shared Now Playing has unmounted', async () => {
    function SourceRoute() {
      const navigate = useNavigate()
      return <main>
        <button type="button" onClick={(event) => requestAudioNowPlaying(sampleTrack.id, event.currentTarget)}>Open Now Playing</button>
        <button type="button" onClick={() => navigate('/podcasts')}>Go to Podcasts</button>
      </main>
    }
    function PodcastsRoute() {
      return <main>
        <h1 className="page-title" tabIndex={-1} data-nav-default="true">Podcasts</h1>
        <button type="button">Browse podcasts</button>
      </main>
    }
    await act(async () => root.render(<MemoryRouter initialEntries={['/radio']}>
      <Routes>
        <Route path="/radio" element={<SourceRoute />} />
        <Route path="/podcasts" element={<PodcastsRoute />} />
      </Routes>
      <AudioPlayerBar track={sampleTrack} isPlaying volume={0.8} onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />
    </MemoryRouter>))
    await settle()

    const opener = document.querySelector<HTMLButtonElement>('main button')!
    await act(async () => opener.click())
    await settle()
    expect(document.querySelector('[role="dialog"][aria-label="Now Playing: Example Jazz FM"]')).not.toBeNull()

    await act(async () => document.querySelector<HTMLButtonElement>('main button:nth-of-type(2)')!.click())
    await settle()
    expect(opener.isConnected).toBe(false)
    window.history.replaceState({}, '', '/podcasts')
    reportInputActivity({ action: 'down', source: 'keyboard', profile: 'keyboard', deviceLabel: 'route-focus-test', rawInput: 'ArrowDown' })
    const close = document.querySelector<HTMLButtonElement>('[aria-label="Close now playing overlay"]')!
    await act(async () => close.click())
    await settle()

    expect(document.activeElement).toBe(document.querySelector('.page-title'))
    window.history.replaceState({}, '', '/')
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

  it('retires the mounted audio owner before video opens a replacement stream', async () => {
    const ctxBox: { current: UniversalPlaybackContextValue | null } = { current: null }
    const storeBox: { current: ReturnType<typeof useStore> | null } = { current: null }

    function Harness() {
      const ctx = useUniversalPlayback()
      const store = useStore()
      useEffect(() => {
        ctxBox.current = ctx
        storeBox.current = store
      })
      const audio = store.mediaLibrary
      return (
        <>
          <video ref={ctx.videoRef} />
          <AudioPlayerBar
            track={audio.currentAudio}
            profileId={store.activeProfile.id}
            isPlaying={audio.isAudioPlaying}
            volume={audio.audioVolume}
            onTogglePlay={audio.toggleAudioPlay}
            onStop={audio.stopAudio}
            onVolumeChange={audio.setAudioVolume}
          />
        </>
      )
    }

    native.openStream
      .mockResolvedValueOnce({ url: 'kstream://localhost/audio-owner', session: 42, format: 'direct' })
      .mockResolvedValueOnce({ url: 'kstream://localhost/video-owner', session: 43, format: 'direct' })

    await act(async () => root.render(
      <StoreProvider>
        <PlaybackProvider>
          <Harness />
        </PlaybackProvider>
      </StoreProvider>,
    ))
    await settle()

    await act(async () => storeBox.current?.mediaLibrary.playAudio(sampleTrack))
    await settle()
    expect(storeBox.current?.mediaLibrary.currentAudio).toEqual(sampleTrack)
    expect(native.openStream).toHaveBeenNthCalledWith(1, sampleTrack.streamUrl)
    expect(document.querySelector('audio')).not.toBeNull()

    await act(async () => ctxBox.current?.playStream({
      ref: 'channel:replacement-tv',
      streamUrl: 'https://video.example.com/replacement.m3u8',
      title: 'Replacement TV',
      isLive: true,
    }))
    await settle()

    expect(storeBox.current?.mediaLibrary.currentAudio).toBeNull()
    expect(ctxBox.current?.activeStream?.title).toBe('Replacement TV')
    expect(native.closeStream).toHaveBeenCalledWith(42)
    expect(native.openStream).toHaveBeenNthCalledWith(2, 'https://video.example.com/replacement.m3u8')
    expect(native.closeStream.mock.invocationCallOrder[0]).toBeLessThan(native.openStream.mock.invocationCallOrder[1]!)
    expect(document.querySelector('audio')).toBeNull()
  })

  it('exposes skip, speed, seek, and auto-advance transport controls for podcast tracks', async () => {
    const podcastTrack: AudioTrackState = {
      id: 'ep-podcast-1',
      streamUrl: 'https://podcast.example.com/episode1.mp3',
      name: 'Episode 1: Launch',
      provider: 'Example Cast',
      mediaType: 'podcast',
      accentHue: 35,
    }
    const onPlayNext = vi.fn()

    await act(async () => {
      root.render(
        <StoreProvider>
          <PlaybackProvider>
            <AudioPlayerBar
              track={podcastTrack}
              isPlaying={true}
              volume={0.8}
              onTogglePlay={vi.fn()}
              onStop={vi.fn()}
              onVolumeChange={vi.fn()}
              queue={[sampleTrack]}
              onPlayNext={onPlayNext}
            />
          </PlaybackProvider>
        </StoreProvider>,
      )
    })
    await settle()

    const audio = document.querySelector('audio')!
    Object.defineProperty(audio, 'duration', { value: 600, configurable: true })
    Object.defineProperty(audio, 'seekable', { value: { length: 0 }, configurable: true })
    await act(async () => {
      audio.dispatchEvent(new Event('loadedmetadata'))
    })
    expect(document.querySelector('[aria-label="Seek audio position"]')).toBeNull()

    Object.defineProperty(audio, 'seekable', {
      value: { length: 1, start: () => { throw new DOMException('Window changed', 'IndexSizeError') } },
      configurable: true,
    })
    await act(async () => {
      audio.dispatchEvent(new Event('progress'))
    })
    expect(document.querySelector('[aria-label="Seek audio position"]')).toBeNull()

    Object.defineProperty(audio, 'seekable', { value: { length: 1, start: () => 0, end: () => 600 }, configurable: true })
    await act(async () => {
      audio.dispatchEvent(new Event('progress'))
    })
    const seekSlider = document.querySelector<HTMLInputElement>('[aria-label="Seek audio position"]')
    expect(seekSlider).not.toBeNull()
    expect(seekSlider?.max).toBe('600')

    const speedBtn = document.querySelector<HTMLButtonElement>('[aria-label="Playback speed 1x"]')!
    expect(speedBtn).not.toBeNull()
    await act(async () => {
      speedBtn.click()
    })
    expect(audio.playbackRate).toBe(1.25)

    const fwdBtn = document.querySelector<HTMLButtonElement>('[aria-label="Skip forward 30 seconds"]')!
    await act(async () => {
      fwdBtn.click()
    })
    expect(audio.currentTime).toBe(30)

    Object.defineProperty(audio, 'ended', { value: true, configurable: true })
    await act(async () => {
      audio.dispatchEvent(new Event('ended'))
    })
    expect(onPlayNext).toHaveBeenCalledTimes(1)
  })

  it('loads audio speed and EQ preferences from the active profile', async () => {
    localStorage.setItem('kinora.audio_speed.v1', '2')
    localStorage.setItem('kinora.audio_eq_preset.v1', 'Treble Boost')
    localStorage.setItem('kinora.audio_speed.v1.profile-alpha', '1.5')
    localStorage.setItem('kinora.audio_speed.v1.profile-beta', '0.75')
    localStorage.setItem('kinora.audio_eq_preset.v1.profile-alpha', 'Bass Boost')
    localStorage.setItem('kinora.audio_eq_preset.v1.profile-beta', 'Spoken Word')
    const podcastTrack: AudioTrackState = {
      id: 'profile-audio-preferences',
      streamUrl: 'https://podcast.example.com/preferences.mp3',
      name: 'Profile preferences',
      provider: 'Example Cast',
      mediaType: 'podcast',
    }
    const props = {
      track: podcastTrack,
      isPlaying: false,
      volume: 0.8,
      onTogglePlay: vi.fn(),
      onStop: vi.fn(),
      onVolumeChange: vi.fn(),
    }

    await act(async () => root.render(
      <StoreProvider><PlaybackProvider><AudioPlayerBar {...props} /></PlaybackProvider></StoreProvider>,
    ))
    expect(document.querySelector('[aria-label="Playback speed 2x"]')).not.toBeNull()
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Expand Now Playing Visualizer"]')!.click())
    expect(document.querySelector('[aria-label="Equalizer preset"] button[aria-pressed="true"]')?.textContent).toBe('Treble Boost')

    await act(async () => root.render(
      <StoreProvider><PlaybackProvider><AudioPlayerBar {...props} profileId="profile-alpha" /></PlaybackProvider></StoreProvider>,
    ))
    expect(document.querySelector('[aria-label="Playback speed 1.5x"]')).not.toBeNull()
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Expand Now Playing Visualizer"]')!.click())
    expect(document.querySelector('[aria-label="Equalizer preset"] button[aria-pressed="true"]')?.textContent).toBe('Bass Boost')

    await act(async () => root.render(
      <StoreProvider><PlaybackProvider><AudioPlayerBar {...props} profileId="profile-beta" /></PlaybackProvider></StoreProvider>,
    ))
    expect(document.querySelector('[aria-label="Playback speed 0.75x"]')).not.toBeNull()
    expect(document.querySelector('[aria-label="Equalizer preset"] button[aria-pressed="true"]')?.textContent).toBe('Spoken Word')
    expect(localStorage.getItem('kinora.audio_speed.v1.profile-beta')).toBe('0.75')
    expect(localStorage.getItem('kinora.audio_eq_preset.v1.profile-beta')).toBe('Spoken Word')
  })

  it('retains podcast progress until the current decoder owns the saved seek position', async () => {
    const track: AudioTrackState = {
      ...sampleTrack, id: 'episode-range-pending', streamUrl: 'https://podcast.example.test/pending.wav', mediaType: 'podcast',
    }
    podcastProgress.get.mockReturnValue({ positionMs: 12500, isFinished: false })
    await act(async () => root.render(<AudioPlayerBar track={track} profileId="scope-podcast" isPlaying volume={0.8}
      onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />))
    await settle()
    const audio = host.querySelector('audio')!
    const emit = (name: string) => act(async () => { audio.dispatchEvent(new Event(name)) })
    const range = (start: number, end: number) => Object.defineProperty(audio, 'seekable', {
      value: { length: 1, start: () => start, end: () => end }, configurable: true,
    })
    Object.defineProperty(audio, 'duration', { value: 30, configurable: true })
    range(0, 4)
    await emit('loadedmetadata')
    expect(audio.currentTime).toBe(0)
    audio.currentTime = 1.75
    await emit('timeupdate')
    await emit('pause')
    expect(podcastProgress.save).not.toHaveBeenCalled()
    range(0, 30)
    await emit('progress')
    expect(audio.currentTime).toBe(12.5)
    expect(podcastProgress.save).not.toHaveBeenCalled()
    await decoderSeeked(audio)
    audio.currentTime = 13
    await emit('timeupdate')
    expect(podcastProgress.save).toHaveBeenLastCalledWith(track.id, 13000, false, 'scope-podcast')
  })

  it('honours an explicit seek in the current range instead of a still-pending podcast resume', async () => {
    const track: AudioTrackState = {
      ...sampleTrack, id: 'episode-range-override', streamUrl: 'https://podcast.example.test/override.wav', mediaType: 'podcast',
    }
    podcastProgress.get.mockReturnValue({ positionMs: 12500, isFinished: false })
    await act(async () => root.render(<AudioPlayerBar track={track} profileId="scope-podcast" isPlaying volume={0.8}
      onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />))
    await settle()
    const audio = host.querySelector('audio')!
    Object.defineProperty(audio, 'duration', { value: 30, configurable: true })
    Object.defineProperty(audio, 'seekable', { value: { length: 1, start: () => 0, end: () => 5 }, configurable: true })
    await act(async () => { audio.dispatchEvent(new Event('loadedmetadata')) })
    const seek = host.querySelector<HTMLInputElement>('[aria-label="Seek audio position"]')!
    expect(seek).toBeTruthy()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(seek, '4')
      seek.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(audio.currentTime).toBe(4)
    expect(podcastProgress.save).not.toHaveBeenCalled()
    await decoderSeeked(audio)
    expect(podcastProgress.save).toHaveBeenLastCalledWith(track.id, 4000, false, 'scope-podcast')
    Object.defineProperty(audio, 'seekable', { value: { length: 1, start: () => 0, end: () => 30 }, configurable: true })
    await act(async () => { audio.dispatchEvent(new Event('progress')) })
    expect(audio.currentTime).toBe(4)
  })

  it('keeps the newer exact podcast seek when a decoder range read re-enters the old acknowledgment', async () => {
    const track: AudioTrackState = {
      ...sampleTrack, id: 'reentrant-seek-ack', streamUrl: 'https://podcast.example.test/reentry.wav', mediaType: 'podcast',
    }
    await act(async () => root.render(<AudioPlayerBar track={track} profileId="seek-owner" isPlaying={false} volume={.8}
      onTogglePlay={()=>{}} onStop={()=>{}} onVolumeChange={()=>{}} />))
    await settle()
    const audio=host.querySelector('audio')!
    let position=0, seeking=false, reenter=false
    let reentries=0
    const writes:number[]=[]
    const request=(target:string)=>{
      const slider=host.querySelector<HTMLInputElement>('[aria-label="Seek audio position"]')!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set?.call(slider,target)
      slider.dispatchEvent(new Event('input',{bubbles:true}))
    }
    const ranges={length:1,start:()=>0,end:()=>80}
    Object.defineProperties(audio,{
      duration:{value:80,configurable:true},
      currentTime:{get:()=>position,set:(target:number)=>{writes.push(target);position=target;seeking=true},configurable:true},
      seeking:{get:()=>seeking,configurable:true},
      seekable:{get:()=>{
        if(reenter){reenter=false;reentries++;request('40');position=20;seeking=false}
        return ranges
      },configurable:true},
    })
    await act(async()=>audio.dispatchEvent(new Event('loadedmetadata')))
    await act(async()=>request('20'))
    expect(position).toBe(20)
    seeking=false;reenter=true
    await decoderSeeked(audio)
    expect(reentries).toBe(1)
    expect(writes).toEqual([20,40])
    // The earlier decoder completion still reports 20 despite the newly
    // admitted 40-second request; it must not retire that successor.
    expect(position).toBe(20)
    expect(podcastProgress.save).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Seeking audio')
    position=40;seeking=false
    await decoderSeeked(audio)
    expect(podcastProgress.save).toHaveBeenCalledExactlyOnceWith(track.id,40000,false,'seek-owner')
    expect(host.textContent).not.toContain('Seeking audio')
  })

  it.each(['podcast', 'audiobook'] as const)('only commits the latest exact trusted %s seek, bounds refusal and retries', async (mediaType) => {
    const track: AudioTrackState = {
      ...sampleTrack, id: 'decoder-ack', streamUrl: 'https://podcast.example.test/ack.wav', mediaType,
    }
    const progressId = mediaType === 'audiobook' ? 'audiobook:decoder-ack' : 'decoder-ack'
    const render = (active = track, profileId = 'original-owner') => act(async () => root.render(
      <AudioPlayerBar track={active} profileId={profileId} isPlaying={false} volume={0.8}
        onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    await render()
    await settle()
    let audio = host.querySelector('audio')!
    let position = 2, seeking = false, refused = false, decoderOverride: string | null = null
    const installDecoder = (element:HTMLAudioElement) => Object.defineProperties(element, {
      currentTime: { get: () => position, set: (target: number) => {
        if (refused) throw new DOMException('Decoder refused', 'InvalidStateError')
        position = target; seeking = true
      }, configurable: true },
      seeking: { get: () => seeking, configurable: true },
      currentSrc: { get: () => decoderOverride ?? (element.getAttribute('src') || ''), configurable: true },
      duration: { value: 80, configurable: true },
      seekable: { value: { length: 1, start: () => 0, end: () => 80 }, configurable: true },
    })
    installDecoder(audio)
    await act(async () => audio.dispatchEvent(new Event('loadedmetadata')))
    const request = (target: string) => act(async () => {
      const slider = host.querySelector<HTMLInputElement>('[aria-label="Seek audio position"]')!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(slider,target)
      slider.dispatchEvent(new Event('input',{bubbles:true}))
    })
    const compactRange = () => host.querySelector<HTMLInputElement>('[aria-label="Seek audio position"]')!
    const assignments: number[] = []
    const descriptor = Object.getOwnPropertyDescriptor(audio, 'currentTime')!
    Object.defineProperty(audio, 'currentTime', { ...descriptor, set: (target: number) => {
      assignments.push(target)
      descriptor.set!.call(audio, target)
    } })
    const originalRange = compactRange()
    await request('10')
    // In the bottom-fixed bar, feedback after the controls would lift the
    // range away from the pointer between native down and up.
    const feedback = host.querySelector('.audio-player-status-row [role="status"]')
    expect(feedback?.textContent).toBe('Seeking audio…')
    expect(feedback?.parentElement?.nextElementSibling).toBe(originalRange.closest('.audio-player-container'))
    expect(compactRange()).toBe(originalRange)
    // Reproduce the split native input/change lifecycle: React commits
    // between events, while the actual decoder has not yet acknowledged.
    expect(compactRange().value).toBe('10')
    expect(compactRange().getAttribute('aria-valuetext')).toContain('awaiting confirmation')
    await act(async () => compactRange().dispatchEvent(new Event('change', { bubbles: true })))
    expect(assignments).toEqual([10])
    expect(compactRange().value).toBe('10')
    expect(podcastProgress.save).not.toHaveBeenCalled()
    await request('20')
    expect(compactRange().value).toBe('20')
    expect(assignments).toEqual([10, 20])
    expect(podcastProgress.save).not.toHaveBeenCalled()
    seeking = false; position = 10
    await decoderSeeked(audio)
    await act(async () => audio.dispatchEvent(new Event('timeupdate')))
    await act(async () => audio.dispatchEvent(new Event('pause')))
    expect(podcastProgress.save).not.toHaveBeenCalled()
    position = 20
    await decoderSeeked(audio,false)
    expect(podcastProgress.save).not.toHaveBeenCalled()
    await decoderSeeked(audio)
    expect(podcastProgress.save).toHaveBeenCalledExactlyOnceWith(progressId,20000,false,'original-owner')
    expect(compactRange().value).toBe('20')
    expect(compactRange().hasAttribute('aria-valuetext')).toBe(false)
    podcastProgress.save.mockClear()

    vi.useFakeTimers()
    try {
      await request('30')
      seeking = false;position = 29
      await decoderSeeked(audio)
      await act(async () => vi.advanceTimersByTimeAsync(5100))
      expect(host.textContent).toContain('Audio seek was not confirmed')
      expect(compactRange().value).toBe('20')
      expect(compactRange().hasAttribute('aria-valuetext')).toBe(false)
      expect(podcastProgress.save).not.toHaveBeenCalled()
      await act(async () => host.querySelector<HTMLButtonElement>('.audio-player-info')!.click())
      const expanded = document.querySelector('.audio-now-playing-overlay, dialog.audio-phone-sheet')!
      expect(expanded.querySelector('.anp-seek-feedback [role="status"]')?.textContent).toContain('Audio seek was not confirmed')
      expect(host.querySelector('.audio-player-status-row button')).toBeNull()
      expect(document.querySelectorAll('.anp-seek-feedback')).toHaveLength(1)
      refused = true
      await act(async () => expanded.querySelector<HTMLButtonElement>('.anp-seek-feedback button')!.click())
      expect(podcastProgress.save).not.toHaveBeenCalled()
      refused = false
      await act(async () => expanded.querySelector<HTMLButtonElement>('.anp-seek-feedback button')!.click())
      expect(expanded.querySelector('.anp-seek-feedback [role="status"]')?.textContent).toBe('Seeking audio…')
      expect(expanded.querySelector<HTMLInputElement>('input[aria-label="Seek audio position"]')?.value).toBe('30')
      expect(expanded.querySelector('.anp-seek-feedback button')).toBeNull()
      seeking = false;position = 30
      await decoderSeeked(audio)
      expect(podcastProgress.save).toHaveBeenCalledExactlyOnceWith(progressId,30000,false,'original-owner')
      expect(expanded.querySelector('.anp-seek-feedback')).toBeNull()
      await act(async () => expanded.querySelector<HTMLButtonElement>('.anp-close-btn, .audio-phone-sheet-close')!.click())
      expect(host.textContent).not.toContain('Retry seek')
      podcastProgress.save.mockClear()
      await request('40')
      seeking = false; position = 37
      expect(compactRange().value).toBe('40')
      decoderOverride = 'https://wrong-decoder.invalid/wrong.wav'
      // The same element can already have a different decoder address
      // before the first native event. An unrelated rerender cannot expose
      // the old owner's requested thumb while the saved clock is unchanged.
      await render()
      expect(host.querySelector('audio')).toBe(audio)
      expect(compactRange().value).toBe('30')
      expect(compactRange().hasAttribute('aria-valuetext')).toBe(false)
      expect(podcastProgress.save).not.toHaveBeenCalled()
      await act(async () => audio.dispatchEvent(new Event('pause')))
      await act(async () => audio.dispatchEvent(new Event('emptied')))
      await act(async () => audio.dispatchEvent(new Event('loadedmetadata')))
      await act(async () => audio.dispatchEvent(new Event('timeupdate')))
      await act(async () => vi.advanceTimersByTimeAsync(5100))
      expect(host.textContent).toContain('Audio decoder changed before seek confirmation')
      expect(host.textContent).toContain('Reload audio')
      expect(host.textContent).not.toContain('Retry seek')
      expect(podcastProgress.save).not.toHaveBeenCalled()
      decoderOverride = null
      position = 40
      await decoderSeeked(audio)
      await request('50')
      expect(position).toBe(40)
      expect(podcastProgress.save).not.toHaveBeenCalled()
      expect(host.textContent).toContain('Reload audio')
      // A real owner reload must resume the pre-seek checkpoint rather than
      // reuse the prior decoder's acknowledged resume key.
      podcastProgress.get.mockReturnValue({ positionMs: 30000, isFinished: false })
      native.openStream.mockResolvedValueOnce({ url: 'kstream://localhost/reloaded-audio-handle', session: 44, format: 'direct' })
      seeking = false; position = 0
      await act(async () => Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Reload audio')!.click())
      await settle()
      expect(native.closeStream).toHaveBeenCalledWith(42)
      const retired = audio
      audio = host.querySelector('audio')!
      expect(audio).not.toBe(retired)
      expect(audio.getAttribute('src')).toBe('kstream://localhost/reloaded-audio-handle')
      installDecoder(audio)
      await decoderSeeked(retired)
      expect(position).toBe(0)
      expect(podcastProgress.save).not.toHaveBeenCalled()
      await act(async () => audio.dispatchEvent(new Event('loadedmetadata')))
      expect(position).toBe(30)
      expect(podcastProgress.save).not.toHaveBeenCalled()
      seeking = false; position = 29
      await decoderSeeked(audio)
      await act(async () => audio.dispatchEvent(new Event('timeupdate')))
      expect(podcastProgress.save).not.toHaveBeenCalled()
      position = 30
      await decoderSeeked(audio)
      expect(podcastProgress.save).not.toHaveBeenCalled()
      expect(host.textContent).not.toContain('Reload audio')
      position = 31
      await act(async () => audio.dispatchEvent(new Event('timeupdate')))
      expect(podcastProgress.save).toHaveBeenCalledExactlyOnceWith(progressId,31000,false,'original-owner')
      podcastProgress.save.mockClear()
      podcastProgress.get.mockReturnValue(null)
      await request('40')
      await render({...track,streamUrl:'https://podcast.example.test/replacement.wav'},'other-owner')
      await settle()
      seeking = false;position = 40
      await decoderSeeked(audio)
      await act(async () => vi.advanceTimersByTimeAsync(5100))
      expect(podcastProgress.save).not.toHaveBeenCalled()
      expect(host.textContent).not.toContain('Retry seek')
      expect(host.textContent).not.toContain('Reload audio')
    } finally { vi.useRealTimers() }
  })

  it('resumes an in-progress podcast after audio metadata loads', async () => {
    const podcastTrack: AudioTrackState = {
      id: 'ep-resume-fixture',
      streamUrl: 'https://podcast.example.test/resume-fixture.mp3',
      name: 'Resume Fixture',
      provider: 'Fixture Cast',
      mediaType: 'podcast',
      accentHue: 35,
    }
    podcastProgress.get.mockReturnValue({ positionMs: 125000, isFinished: false })

    await act(async () => root.render(
      <StoreProvider>
        <PlaybackProvider>
          <AudioPlayerBar
            track={podcastTrack}
            isPlaying={true}
            volume={0.8}
            onTogglePlay={vi.fn()}
            onStop={vi.fn()}
            onVolumeChange={vi.fn()}
          />
        </PlaybackProvider>
      </StoreProvider>,
    ))
    await settle()

    const audio = document.querySelector('audio')!
    Object.defineProperty(audio, 'duration', { value: 600, configurable: true })
    Object.defineProperty(audio, 'seekable', { value: { length: 1, start: () => 0, end: () => audio.duration }, configurable: true })
    await act(async () => audio.dispatchEvent(new Event('loadedmetadata')))

    expect(podcastProgress.get).toHaveBeenCalledWith('ep-resume-fixture', expect.any(String))
    expect(audio.currentTime).toBe(125)
    expect(podcastProgress.save).not.toHaveBeenCalled()
    await decoderSeeked(audio)

    audio.currentTime = 130
    await act(async () => audio.dispatchEvent(new Event('timeupdate')))
    expect(podcastProgress.save).toHaveBeenCalledWith('ep-resume-fixture', 130000, false, expect.any(String))
  })

  it('resumes a paused podcast near the end and checkpoints only its current source and profile', async () => {
    const track: AudioTrackState = {
      ...sampleTrack, id: 'episode-near-end', streamUrl: 'https://podcast.example.test/near-end.ogg', mediaType: 'podcast',
    }
    podcastProgress.get.mockReturnValue({ positionMs: 12267, isFinished: false })
    const render = (active: AudioTrackState, profileId: string, isPlaying: boolean) => act(async () => root.render(
      <AudioPlayerBar track={active} profileId={profileId} isPlaying={isPlaying} volume={0.8}
        onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />,
    ))
    await render(track, 'profile-listener', true)
    await settle()
    const audio = host.querySelector('audio')!
    const emit = (name: string) => act(async () => { audio.dispatchEvent(new Event(name)) })
    Object.defineProperty(audio, 'duration', { value: 15.0065, configurable: true })
    Object.defineProperty(audio, 'seekable', { value: { length: 1, start: () => 0, end: () => audio.duration }, configurable: true })
    await emit('loadedmetadata')
    expect(podcastProgress.get).toHaveBeenLastCalledWith(track.id, 'profile-listener')
    expect(audio.currentTime).toBe(12.267)
    await decoderSeeked(audio)

    audio.currentTime = 12.349
    await render(track, 'profile-listener', false)
    await emit('pause')
    expect(podcastProgress.save).toHaveBeenLastCalledWith(track.id, 12349, false, 'profile-listener')
    podcastProgress.save.mockClear()

    let finishReplacement!: (opened: { url: string; session: number; format: 'direct' }) => void
    native.openStream.mockReturnValueOnce(new Promise((resolve) => { finishReplacement = resolve }))
    const replacement = { ...track, streamUrl: 'https://podcast.example.test/moved.ogg' }
    await render(replacement, 'profile-other', false)
    await settle()
    await emit('loadedmetadata')
    await emit('timeupdate')
    await emit('pause')
    await emit('ended')
    expect(podcastProgress.get).toHaveBeenLastCalledWith(track.id, 'profile-listener')
    expect(podcastProgress.save).not.toHaveBeenCalled()
    await act(async () => { finishReplacement({ url: 'kstream://localhost/audio-handle-2', session: 43, format: 'direct' }) })
    await settle()
    await emit('loadedmetadata')
    expect(podcastProgress.get).toHaveBeenLastCalledWith(track.id, 'profile-other')
    await decoderSeeked(audio)
    audio.currentTime = 15.0065
    Object.defineProperty(audio, 'ended', { value: true, configurable: true })
    await emit('pause')
    expect(podcastProgress.save).not.toHaveBeenCalled()
    await emit('ended')
    expect(podcastProgress.save).toHaveBeenLastCalledWith(track.id, 0, true, 'profile-other')
  })

  it.each([
    { positionMs: 13000, isFinished: true },
    { positionMs: 16000, isFinished: false },
  ])('does not seek to finished or out-of-range podcast progress: %j', async (saved) => {
    const track: AudioTrackState = {
      ...sampleTrack, id: 'episode-start-over', streamUrl: 'https://podcast.example.test/start-over.ogg', mediaType: 'podcast',
    }
    podcastProgress.get.mockReturnValue(saved)
    await act(async () => root.render(<AudioPlayerBar track={track} isPlaying volume={0.8}
      onTogglePlay={() => {}} onStop={() => {}} onVolumeChange={() => {}} />))
    await settle()
    const audio = host.querySelector('audio')!
    Object.defineProperty(audio, 'duration', { value: 15, configurable: true })
    await act(async () => { audio.dispatchEvent(new Event('loadedmetadata')) })
    expect(audio.currentTime).toBe(0)
  })

  it('resumes and saves audiobook progress in the active profile without colliding with podcast ids', async () => {
    const audiobookTrack: AudioTrackState = {
      id: 'shared-item-id',
      streamUrl: 'https://audio.example.test/book.mp3',
      name: 'Fixture Book',
      provider: 'Fixture Library',
      mediaType: 'audiobook',
    }
    podcastProgress.get.mockReturnValue({ positionMs: 596000, isFinished: false })

    await act(async () => root.render(
      <StoreProvider>
        <PlaybackProvider>
          <AudioPlayerBar
            profileId="profile-reader"
            track={audiobookTrack}
            isPlaying={true}
            volume={0.8}
            onTogglePlay={vi.fn()}
            onStop={vi.fn()}
            onVolumeChange={vi.fn()}
          />
        </PlaybackProvider>
      </StoreProvider>,
    ))
    await settle()

    const audio = document.querySelector('audio')!
    Object.defineProperty(audio, 'duration', { value: 600, configurable: true })
    Object.defineProperty(audio, 'seekable', { value: { length: 0 }, configurable: true })
    await act(async () => audio.dispatchEvent(new Event('loadedmetadata')))
    expect(audio.currentTime).toBe(0)
    Object.defineProperty(audio, 'seekable', { value: { length: 1, start: () => 0, end: () => 600 }, configurable: true })
    await act(async () => audio.dispatchEvent(new Event('canplay')))

    expect(podcastProgress.get).toHaveBeenCalledWith('audiobook:shared-item-id', 'profile-reader')
    expect(audio.currentTime).toBe(596)
    expect(podcastProgress.save).not.toHaveBeenCalled()
    await decoderSeeked(audio)

    audio.currentTime = 597
    await act(async () => audio.dispatchEvent(new Event('timeupdate')))
    expect(podcastProgress.save).toHaveBeenCalledWith('audiobook:shared-item-id', 597000, false, 'profile-reader')

    Object.defineProperty(audio, 'ended', { value: true, configurable: true })
    await act(async () => audio.dispatchEvent(new Event('ended')))
    expect(podcastProgress.save).toHaveBeenLastCalledWith('audiobook:shared-item-id', 0, true, 'profile-reader')
  })

  it.each(['podcast', 'audiobook'] as const)('resets %s progress only after the current decoder confirms repeat-one restart', async (mediaType) => {
    const track: AudioTrackState = {
      id: 'repeat-progress-fixture', name: 'Repeat Fixture', provider: 'Fixture Source',
      streamUrl: 'https://audio.example.test/repeat.mp3', mediaType,
    }
    await act(async () => root.render(
      <AudioPlayerBar
        track={track}
        isPlaying
        volume={0.8}
        repeatMode="one"
        onTogglePlay={vi.fn()}
        onStop={vi.fn()}
        onVolumeChange={vi.fn()}
      />,
    ))
    await settle()

    const audio = document.querySelector('audio')!
    Object.defineProperty(audio, 'duration', { value: 270, configurable: true })
    Object.defineProperty(audio, 'seekable', { value: { length: 1, start: () => 0, end: () => 270 }, configurable: true })
    await act(async () => audio.dispatchEvent(new Event('loadedmetadata')))
    let position = 270, seeking = false, ended = true
    Object.defineProperties(audio, {
      currentTime: { get: () => position, set: (target: number) => { position = target; seeking = true }, configurable: true },
      seeking: { get: () => seeking, configurable: true },
      ended: { get: () => ended, configurable: true },
    })
    await act(async () => audio.dispatchEvent(new Event('ended')))

    const progressId = mediaType === 'audiobook' ? 'audiobook:repeat-progress-fixture' : 'repeat-progress-fixture'
    expect(position).toBe(0)
    expect(podcastProgress.save).not.toHaveBeenCalled()
    const repeatStarts = vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length
    await act(async () => audio.dispatchEvent(new Event('ended')))
    expect(vi.mocked(HTMLMediaElement.prototype.play).mock.calls).toHaveLength(repeatStarts)
    expect(host.textContent).toContain('Seeking audio')
    expect(podcastProgress.save).not.toHaveBeenCalled()
    seeking = false; ended = false
    await decoderSeeked(audio,false)
    expect(podcastProgress.save).not.toHaveBeenCalled()
    await decoderSeeked(audio)
    expect(podcastProgress.save).toHaveBeenCalledExactlyOnceWith(progressId, 0, false, expect.any(String))
    expect(podcastProgress.save).not.toHaveBeenCalledWith(progressId, 0, true, expect.any(String))
  })

  it.each([false,true])('does not invent a repeat seek or checkpoint when the decoder refuses zero (setter=%s)', async (refuseSetter) => {
    const track: AudioTrackState = { ...sampleTrack, id: 'repeat-refused', mediaType: 'podcast' }
    const toggle = vi.fn()
    await act(async () => root.render(<AudioPlayerBar track={track} profileId="repeat-owner" isPlaying volume={.8}
      repeatMode="one" onTogglePlay={toggle} onStop={()=>{}} onVolumeChange={()=>{}} />))
    await settle()
    const audio=host.querySelector('audio')!
    Object.defineProperties(audio, {
      duration: { value: 270, configurable: true },
      seekable: { value: { length: 1, start: () => refuseSetter ? 0 : 20, end: () => 270 }, configurable: true },
    })
    await act(async ()=>audio.dispatchEvent(new Event('loadedmetadata')))
    const assign=vi.fn(()=>{throw new DOMException('Decoder refused repeat','InvalidStateError')})
    Object.defineProperties(audio, {
      currentTime: { get: () => 270, set: assign, configurable: true },
      ended: { value: true, configurable: true },
    })
    const starts=vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length
    await act(async ()=>audio.dispatchEvent(new Event('ended')))
    expect(vi.mocked(HTMLMediaElement.prototype.play).mock.calls).toHaveLength(starts)
    expect(assign).toHaveBeenCalledTimes(refuseSetter?1:0)
    expect(toggle).toHaveBeenCalledTimes(1)
    expect(podcastProgress.save).not.toHaveBeenCalledWith(track.id,0,false,'repeat-owner')
    if(refuseSetter) {
      expect(podcastProgress.save).not.toHaveBeenCalled()
      expect(host.textContent).toContain('Audio seek was not confirmed')
    } else expect(podcastProgress.save).toHaveBeenCalledExactlyOnceWith(track.id,0,true,'repeat-owner')
  })

  it('does not replace a newer manual seek admitted during a repeat-one end range read', async () => {
    const track: AudioTrackState = {...sampleTrack,id:'repeat-reentrant',mediaType:'podcast'}
    const toggle=vi.fn()
    await act(async()=>root.render(<AudioPlayerBar track={track} profileId="end-owner" isPlaying volume={.8}
      repeatMode="one" onTogglePlay={toggle} onStop={()=>{}} onVolumeChange={()=>{}} />))
    await settle()
    const audio=host.querySelector('audio')!
    let position=80, seeking=false, ended=false, reenter=false, hits=0
    const writes:number[]=[]
    const request=(target:string)=>{
      const slider=host.querySelector<HTMLInputElement>('[aria-label="Seek audio position"]')!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set?.call(slider,target)
      slider.dispatchEvent(new Event('input',{bubbles:true}))
    }
    Object.defineProperties(audio,{
      duration:{value:80,configurable:true},
      currentTime:{get:()=>position,set:(target:number)=>{writes.push(target);position=target;seeking=true},configurable:true},
      seeking:{get:()=>seeking,configurable:true},
      ended:{get:()=>ended,configurable:true},
      seekable:{get:()=>{
        if(reenter){reenter=false;hits++;request('40')}
        return {length:1,start:()=>0,end:()=>80}
      },configurable:true},
    })
    await act(async()=>audio.dispatchEvent(new Event('loadedmetadata')))
    ended=true;reenter=true
    const starts=vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length
    await act(async()=>audio.dispatchEvent(new Event('ended')))
    expect(hits).toBe(1)
    expect(writes).toEqual([40])
    expect(vi.mocked(HTMLMediaElement.prototype.play).mock.calls).toHaveLength(starts)
    expect(toggle).not.toHaveBeenCalled()
    expect(podcastProgress.save).not.toHaveBeenCalled()
    ended=false;seeking=false
    await decoderSeeked(audio)
    expect(podcastProgress.save).toHaveBeenCalledExactlyOnceWith(track.id,40000,false,'end-owner')
  })

  it.each(['ack','unreachable','queue'] as const)('lone music repeat-all uses actual seek confirmation and respects queue (%s)', async (scenario)=>{
    const track:AudioTrackState={...sampleTrack,id:'repeat-all-lone',mediaType:'music'}
    const toggle=vi.fn(), next=vi.fn()
    const queue=scenario==='queue'?[{...track,id:'next-song'}]:[]
    await act(async()=>root.render(<AudioPlayerBar track={track} isPlaying volume={.8} repeatMode="all"
      queue={queue} onPlayNext={next} onTogglePlay={toggle} onStop={()=>{}} onVolumeChange={()=>{}}/>))
    await settle()
    const audio=host.querySelector('audio')!
    let position=80,seeking=false,ended=false
    const writes:number[]=[]
    Object.defineProperties(audio,{
      duration:{value:80,configurable:true},
      currentTime:{get:()=>position,set:(target:number)=>{writes.push(target);position=target;seeking=true},configurable:true},
      seeking:{get:()=>seeking,configurable:true},
      ended:{get:()=>ended,configurable:true},
      seekable:{value:{length:1,start:()=>scenario==='unreachable'?10:0,end:()=>80},configurable:true},
    })
    await act(async()=>audio.dispatchEvent(new Event('loadedmetadata')))
    const starts=vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length
    ended=true
    await act(async()=>audio.dispatchEvent(new Event('ended')))
    expect(writes).toEqual(scenario==='ack'?[0]:[])
    expect(vi.mocked(HTMLMediaElement.prototype.play).mock.calls).toHaveLength(starts+(scenario==='ack'?1:0))
    expect(next).toHaveBeenCalledTimes(scenario==='queue'?1:0)
    expect(toggle).toHaveBeenCalledTimes(scenario==='unreachable'?1:0)
    if(scenario==='ack'){
      expect(host.textContent).toContain('Seeking audio')
      seeking=false;ended=false
      await decoderSeeked(audio,false)
      expect(host.textContent).toContain('Seeking audio')
      await decoderSeeked(audio)
      expect(host.textContent).not.toContain('Seeking audio')
    }
    expect(podcastProgress.save).not.toHaveBeenCalled()
  })

  it('ignores a held repeat play rejection after a newer manual seek on the same decoder',async()=>{
    const track:AudioTrackState={...sampleTrack,id:'repeat-play-failed',mediaType:'podcast'}
    const toggle=vi.fn()
    await act(async()=>root.render(<AudioPlayerBar track={track} isPlaying volume={.8} repeatMode="one"
      onTogglePlay={toggle} onStop={()=>{}} onVolumeChange={()=>{}}/>))
    await settle()
    const audio=host.querySelector('audio')!
    let position=80,seeking=false,ended=false
    Object.defineProperties(audio,{
      duration:{value:80,configurable:true},
      currentTime:{get:()=>position,set:(target:number)=>{position=target;seeking=true},configurable:true},
      seeking:{get:()=>seeking,configurable:true},
      ended:{get:()=>ended,configurable:true},
      paused:{value:true,configurable:true},
      seekable:{value:{length:1,start:()=>0,end:()=>80},configurable:true},
    })
    await act(async()=>audio.dispatchEvent(new Event('loadedmetadata')))
    let rejectRepeat!:(reason:Error)=>void
    vi.mocked(HTMLMediaElement.prototype.play).mockImplementationOnce(()=>new Promise<void>((_,reject)=>{rejectRepeat=reject}))
    ended=true
    await act(async()=>audio.dispatchEvent(new Event('ended')))
    expect(position).toBe(0)
    ended=false;seeking=false
    await decoderSeeked(audio)
    await act(async()=>{
      const slider=host.querySelector<HTMLInputElement>('[aria-label="Seek audio position"]')!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set?.call(slider,'40')
      slider.dispatchEvent(new Event('input',{bubbles:true}))
    })
    expect(position).toBe(40)
    await act(async()=>rejectRepeat(new Error('old repeat rejected')))
    expect(toggle).not.toHaveBeenCalled()
    expect(host.textContent).not.toContain('Kinora could not repeat this track')
    expect(host.textContent).toContain('Seeking audio')
    seeking=false
    await decoderSeeked(audio)
    expect(podcastProgress.save).toHaveBeenLastCalledWith(track.id,40000,false,expect.any(String))
  })

  it.each(['range-source','range-ended','setter-stop','progress-ended','progress-stop'] as const)(
    'does not complete an old end after its actual source, owner or ended state changes (%s)',async(scenario)=>{
      const track:AudioTrackState={...sampleTrack,id:'retiring-end',mediaType:'podcast'}
      const stop=vi.fn(), toggle=vi.fn(), next=vi.fn()
      const repeat=scenario.startsWith('progress')?'off':'one'
      await act(async()=>root.render(<AudioPlayerBar track={track} isPlaying volume={.8} repeatMode={repeat}
        queue={[{...track,id:'queued-successor'}]} onPlayNext={next} onTogglePlay={toggle}
        onStop={stop} onVolumeChange={()=>{}}/>))
      await settle()
      const audio=host.querySelector('audio')!
      let source=audio.currentSrc||audio.getAttribute('src')!, ended=false, armed=false, hits=0
      const stopOwner=()=>host.querySelector<HTMLButtonElement>('[aria-label="Stop playback"]')!.click()
      const setPosition=vi.fn((_target:number)=>{
        if(armed && scenario==='setter-stop'){
          armed=false;hits++;stopOwner()
        }
      })
      Object.defineProperties(audio,{
        duration:{value:80,configurable:true},
        currentSrc:{get:()=>source,configurable:true},
        currentTime:{get:()=>80,set:setPosition,configurable:true},
        ended:{get:()=>ended,configurable:true},
        seekable:{get:()=>{
          if(armed && scenario.startsWith('range')){
            armed=false;hits++
            if(scenario==='range-source') source='https://audio.example.test/replacement.mp3'
            else ended=false
          }
          return {length:1,start:()=>0,end:()=>80}
        },configurable:true},
      })
      await act(async()=>audio.dispatchEvent(new Event('loadedmetadata')))
      if(scenario.startsWith('progress')) podcastProgress.save.mockImplementationOnce(()=>{
        hits++
        if(scenario==='progress-ended') ended=false
        else stopOwner()
      })
      const starts=vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length
      ended=true;armed=true
      await act(async()=>audio.dispatchEvent(new Event('ended')))
      expect(hits).toBe(1)
      expect(next).not.toHaveBeenCalled()
      expect(toggle).not.toHaveBeenCalled()
      expect(stop).toHaveBeenCalledTimes(scenario.endsWith('stop')?1:0)
      expect(setPosition).toHaveBeenCalledTimes(scenario==='setter-stop'?1:0)
      expect(vi.mocked(HTMLMediaElement.prototype.play).mock.calls).toHaveLength(starts)
      expect(podcastProgress.save).toHaveBeenCalledTimes(scenario.startsWith('progress')?1:0)
    },
  )

  it('does not let duplicate ended retire a current repeat play rejection before acknowledgment',async()=>{
    const track:AudioTrackState={...sampleTrack,id:'repeat-duplicate-rejection',mediaType:'podcast'}
    const toggle=vi.fn()
    await act(async()=>root.render(<AudioPlayerBar track={track} isPlaying volume={.8} repeatMode="one"
      onTogglePlay={toggle} onStop={()=>{}} onVolumeChange={()=>{}}/>))
    await settle()
    const audio=host.querySelector('audio')!
    let position=80,ended=false
    Object.defineProperties(audio,{
      duration:{value:80,configurable:true},
      currentTime:{get:()=>position,set:(target:number)=>{position=target},configurable:true},
      ended:{get:()=>ended,configurable:true},
      paused:{value:true,configurable:true},
      seekable:{value:{length:1,start:()=>0,end:()=>80},configurable:true},
    })
    await act(async()=>audio.dispatchEvent(new Event('loadedmetadata')))
    let rejectRepeat!:(reason:Error)=>void
    vi.mocked(HTMLMediaElement.prototype.play).mockImplementationOnce(()=>new Promise<void>((_,reject)=>{rejectRepeat=reject}))
    ended=true
    await act(async()=>audio.dispatchEvent(new Event('ended')))
    expect(position).toBe(0)
    const starts=vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length
    await act(async()=>audio.dispatchEvent(new Event('ended')))
    expect(toggle).not.toHaveBeenCalled()
    expect(vi.mocked(HTMLMediaElement.prototype.play).mock.calls).toHaveLength(starts)
    await act(async()=>rejectRepeat(new Error('current repeat rejected')))
    expect(toggle).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('Kinora could not repeat this track')
    expect(podcastProgress.save).not.toHaveBeenCalled()
  })

  it.each([false,true])('permits genuine later completion after a repeat seek expires (queued=%s)',async(hasQueue)=>{
    const track:AudioTrackState={...sampleTrack,id:'repeat-expired',mediaType:'podcast'}
    const toggle=vi.fn(),next=vi.fn()
    await act(async()=>root.render(<AudioPlayerBar track={track} isPlaying volume={.8} repeatMode="one"
      queue={hasQueue?[{...track,id:'next-after-expired'}]:[]} onPlayNext={next}
      onTogglePlay={toggle} onStop={()=>{}} onVolumeChange={()=>{}}/>))
    await settle()
    const audio=host.querySelector('audio')!
    let position=80,ended=false,seeking=false
    const writes:number[]=[]
    Object.defineProperties(audio,{
      duration:{value:80,configurable:true},
      currentTime:{get:()=>position,set:(target:number)=>{writes.push(target);position=target;seeking=true},configurable:true},
      ended:{get:()=>ended,configurable:true},
      seeking:{get:()=>seeking,configurable:true},
      seekable:{value:{length:1,start:()=>0,end:()=>80},configurable:true},
    })
    await act(async()=>audio.dispatchEvent(new Event('loadedmetadata')))
    vi.useFakeTimers()
    try {
      ended=true
      await act(async()=>audio.dispatchEvent(new Event('ended')))
      expect(writes).toEqual([0])
      expect(host.textContent).toContain('Seeking audio')
      // A duplicate from the current pending restart is not a new end.
      await act(async()=>audio.dispatchEvent(new Event('ended')))
      expect(next).not.toHaveBeenCalled()
      expect(toggle).not.toHaveBeenCalled()
      const starts=vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length
      // The decoder never acknowledges the zero restart. Its later actual end
      // is a new observation after the unchanged five-second deadline.
      ended=false;seeking=false
      await act(async()=>vi.advanceTimersByTimeAsync(5000))
      expect(host.textContent).toContain('Audio seek was not confirmed')
      position=80;ended=true
      await act(async()=>audio.dispatchEvent(new Event('ended')))
      expect(writes).toEqual([0])
      expect(vi.mocked(HTMLMediaElement.prototype.play).mock.calls).toHaveLength(starts)
      expect(next).toHaveBeenCalledTimes(hasQueue?1:0)
      expect(toggle).toHaveBeenCalledTimes(hasQueue?0:1)
      expect(podcastProgress.save).not.toHaveBeenCalled()
    } finally {vi.useRealTimers()}
  })

  it('resolves media-server music refs through guarded direct stream and supports Retry recovery and queue Play', async () => {
    const serverTrack: AudioTrackState = {
      id: 'ms:srv-1:lib-music:track-42',
      name: 'Media Server Song',
      provider: 'Artist · Album',
      streamUrl: 'kinora-ms-audio://srv-1/lib-music/track-42',
      mediaType: 'music',
    }
    const resolveSpy = vi.spyOn(mediaServerManager, 'resolveMusicTrackStream')
      .mockRejectedValueOnce(new Error('Music source changed before playback was ready.'))
      .mockResolvedValueOnce({ streamUrl: 'https://server.example.invalid/Audio/track-42/stream?static=true&api_key=SECRET', direct: true })
    native.openStream.mockResolvedValueOnce({
      url: 'kstream://localhost/' + 'f'.repeat(32),
      session: 99,
      format: 'direct',
    })
    const onPlayQueued = vi.fn()
    function Harness() {
      const [playing, setPlaying] = useState(true)
      return (
        <AudioPlayerBar
          track={serverTrack}
          isPlaying={playing}
          volume={0.8}
          queue={[serverTrack]}
          onPlayQueuedTrack={onPlayQueued}
          onTogglePlay={() => setPlaying((prev) => !prev)}
          onStop={() => {}}
          onVolumeChange={() => {}}
        />
      )
    }

    await act(async () => root.render(<Harness />))
    await settle()
    expect(resolveSpy).toHaveBeenCalledWith('srv-1', 'lib-music', 'track-42')
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Music source changed before playback was ready.')

    const retryBtn = host.querySelector<HTMLButtonElement>('.audio-player-retry')!
    expect(retryBtn).not.toBeNull()
    await act(async () => retryBtn.click())
    await settle()
    expect(native.openStream).toHaveBeenCalledWith(
      'https://server.example.invalid/Audio/track-42/stream?static=true&api_key=SECRET',
      { direct: true },
    )
    expect(host.querySelector('audio')?.getAttribute('src')).toBe('kstream://localhost/' + 'f'.repeat(32))
    expect(host.querySelector('[role="alert"]')).toBeNull()

    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Audio queue"]')?.click())
    await act(async () => host.querySelector<HTMLButtonElement>('[data-queue-play]')?.click())
    expect(onPlayQueued).toHaveBeenCalledWith([serverTrack], 0)
    resolveSpy.mockRestore()
  })

})
