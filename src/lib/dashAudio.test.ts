// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachDashAudio, isDashAudioManifest, isLocalDashPreview } from './dashAudio'

const dash = vi.hoisted(() => ({
  updateSettings: vi.fn(), registerCustomCapabilitiesFilter: vi.fn(), initialize: vi.fn(),
  on: vi.fn<(event: string, listener: (event?: unknown) => void) => void>(),
  destroy: vi.fn(), getTracksFor: vi.fn((): unknown[] => [{}]),
}))
vi.mock('dashjs', () => ({
  MediaPlayer: Object.assign(() => ({ create: () => dash }), { events: { ERROR: 'error', STREAM_INITIALIZED: 'ready' } }),
}))

const notify = (name: string, event?: unknown) => {
  dash.on.mock.calls.find(([type]) => type === name)?.[1](event)
}

describe('DASH audio attachment', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    dash.getTracksFor.mockReturnValue([{}])
    vi.stubGlobal('MediaSource', class {})
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('recognizes a manifest by path and only allows a same-origin loopback preview', () => {
    expect(isDashAudioManifest('https://provider.example/audio.MPD?sample=1')).toBe(true)
    expect(isDashAudioManifest('https://provider.example/stream.mp3?label=file.mpd')).toBe(false)
    const page = 'http://127.0.0.1:4396/radio'
    expect(isLocalDashPreview('/fixtures/audio.mpd', page)).toBe(true)
    expect(isLocalDashPreview('http://127.0.0.1:9000/audio.mpd', page)).toBe(false)
    expect(isLocalDashPreview('https://provider.example/audio.mpd', page)).toBe(false)
    expect(isLocalDashPreview('/fixtures/audio.mpd', 'https://provider.example/radio')).toBe(false)
  })

  it('waits for a real audio track, avoids engine autoplay and detaches on cancellation', async () => {
    const media = document.createElement('audio')
    const controller = new AbortController()
    const error = vi.fn()
    const ready = attachDashAudio(media, '/audio.mpd', controller.signal, error)
    await vi.waitFor(() => expect(dash.initialize).toHaveBeenCalledWith(media, '/audio.mpd', false))
    const filter = dash.registerCustomCapabilitiesFilter.mock.calls[0]![0]
    expect(filter({ mimeType: 'video/mp4' })).toBe(false)
    expect(filter({ mimeType: 'audio/webm' })).toBe(true)
    notify('ready')
    expect(await ready).toBe(true)
    controller.abort()
    expect(dash.destroy).toHaveBeenCalledOnce()
    notify('error', { error: { code: 27 } })
    expect(error).not.toHaveBeenCalled()
  })

  it('ignores a cancelled initialization and reports missing audio without pretending to play', async () => {
    const media = document.createElement('audio')
    const controller = new AbortController()
    const error = vi.fn()
    const cancelled = attachDashAudio(media, '/old.mpd', controller.signal, error)
    controller.abort()
    expect(await cancelled).toBe(false)
    expect(dash.initialize).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    dash.getTracksFor.mockReturnValue([])
    const unavailable = attachDashAudio(media, '/noaudio.mpd', new AbortController().signal, error)
    await vi.waitFor(() => expect(dash.initialize).toHaveBeenCalled())
    notify('ready')
    expect(await unavailable).toBe(false)
    expect(error).toHaveBeenCalledWith('No playable audio track was found in this MPEG-DASH stream.')
    expect(dash.destroy).toHaveBeenCalledOnce()
  })

  it('keeps provider URL and query out of manifest errors and reports unsupported devices honestly', async () => {
    const media = document.createElement('audio')
    const error = vi.fn()
    const pending = attachDashAudio(media, '/local.mpd', new AbortController().signal, error)
    await vi.waitFor(() => expect(dash.initialize).toHaveBeenCalled())
    notify('error', { error: { code: 25, message: 'https://provider.example/manifest?token=private', data: { response: { status: 403 } } } })
    expect(await pending).toBe(false)
    expect(error).toHaveBeenCalledWith('The MPEG-DASH audio source or one of its segments refused access.')
    vi.stubGlobal('MediaSource', undefined)
    expect(await attachDashAudio(media, '/local.mpd', new AbortController().signal, error)).toBe(false)
    expect(error).toHaveBeenLastCalledWith('This device does not support MPEG-DASH audio playback.')
    expect(dash.initialize).toHaveBeenCalledOnce()
  })
})
