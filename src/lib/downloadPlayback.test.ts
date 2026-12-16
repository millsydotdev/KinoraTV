import { describe, expect, it, vi } from 'vitest'
import { describeSavedVideo, findSavedVideo, isNativeSavedWav, offlineAudioTrack, readNativeSavedWav } from './downloadPlayback'
import type { DownloadItem } from './native'

const video = {
  id: 'dl-abcd12345678', url: 'https://fixture.example/provider.mp4', title: 'Saved Moon',
  kind: 'movie', extension: 'mp4', artworkUrl: null, status: 'completed',
  downloadedBytes: 40, totalBytes: 40, speedBps: 0, etaSeconds: null,
  errorMessage: null, filePath: null, createdAt: 1, completedAt: 2,
} satisfies DownloadItem
const ref = 'download:dl-abcd12345678/video.mp4'

describe('saved download playback identity', () => {
  it('requires the native saved id and extension, and rejects path suffixes and nonvideo items', () => {
    expect(findSavedVideo(ref, [{ ...video, id: 'different' }, video])).toBe(video)
    expect(findSavedVideo(ref, [{ ...video, extension: 'mkv' }])).toBeNull()
    expect(findSavedVideo(ref, [{ ...video, status: 'paused' }])).toBeNull()
    expect(findSavedVideo(ref, [{ ...video, kind: 'audio' }])).toBeNull()
    expect(findSavedVideo(ref, [{ ...video, kind: 'book' }])).toBeNull()
    expect(findSavedVideo(`${ref}/../other`, [video])).toBeNull()
  })

  it('only enables the platform-aware local URL with a trusted match, with no fabricated metadata', () => {
    expect(describeSavedVideo(ref)?.streamUrl).toBeNull()
    const played = describeSavedVideo(ref, video)
    expect(played).toMatchObject({
      title: 'Saved Moon', meta: 'Offline playback',
      streamUrl: 'kstream://localhost/downloads/dl-abcd12345678/video.mp4',
      item: { name: 'Saved Moon', year: null, extension: 'mp4' },
    })
    expect(played?.item).not.toHaveProperty('runtime')
    expect(played?.item).not.toHaveProperty('audio')
    expect(describeSavedVideo(ref, { ...video, id: 'different' })).toBeUndefined()
  })

  it('builds only a completed saved audio track, never from its provider URL', () => {
    expect(offlineAudioTrack(video)).toBeNull()
    expect(offlineAudioTrack({ ...video, kind: 'audio', status: 'queued' })).toBeNull()
    const track = offlineAudioTrack({ ...video, kind: 'audio', title: 'Saved Podcast', extension: 'mp3' })
    expect(track).toEqual({
      id: 'download:dl-abcd12345678', name: 'Saved Podcast',
      provider: 'Saved download', mediaType: 'stream',
      streamUrl: 'kstream://localhost/downloads/dl-abcd12345678/video.mp3',
    })
  })
})


describe('bounded local native WAV media bridge', () => {
  const wav = offlineAudioTrack({ ...video, kind: 'audio', extension: 'wav' })!
  const headers = (size: number) => ({ 'content-type': 'audio/wav', 'content-length': String(size) })

  it('reads only the opaque completed native WAV URL, and produces the unchanged authorized bytes', async () => {
    const bytes = Uint8Array.from({ length: 72 }, (_, index) => index + 1)
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { headers: headers(bytes.length) }))
      .mockResolvedValueOnce(new Response(bytes, { headers: headers(bytes.length) }))
    const signal = new AbortController().signal
    expect(isNativeSavedWav(wav)).toBe(true)
    const body = await readNativeSavedWav(wav, signal, request)
    expect(body.type).toBe('audio/wav')
    expect(new Uint8Array(await body.arrayBuffer())).toEqual(bytes)
    expect(request.mock.calls).toEqual([
      [wav.streamUrl, { method: 'HEAD', cache: 'no-store', redirect: 'error', signal }],
      [wav.streamUrl, { cache: 'no-store', redirect: 'error', signal }],
    ])
  })

  it('never fetches an arbitrary scheme, item id, URL suffix or other media kind', async () => {
    const request = vi.fn<typeof fetch>()
    const signal = new AbortController().signal
    for (const wrong of [
      { ...wav, streamUrl: 'https://example.test/video.wav' },
      { ...wav, streamUrl: wav.streamUrl + '?other=1' },
      { ...wav, id: 'download:dl-a00000000000' },
      { ...wav, mediaType: 'podcast' } as const,
    ]) {
      expect(isNativeSavedWav(wrong)).toBe(false)
      await expect(readNativeSavedWav(wrong, signal, request)).rejects.toThrow('saved audio file')
    }
    expect(request).not.toHaveBeenCalled()
  })

  it('refuses oversized files before GET and never accepts a lying or truncated body', async () => {
    const signal = new AbortController().signal
    const huge = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { headers: headers(32 * 1024 * 1024 + 1) }))
    await expect(readNativeSavedWav(wav, signal, huge)).rejects.toThrow('download is still intact')
    expect(huge).toHaveBeenCalledTimes(1)
    for (const actual of [71, 73]) {
      const request = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { headers: headers(72) }))
        .mockResolvedValueOnce(new Response(new Uint8Array(actual), { headers: headers(72) }))
      await expect(readNativeSavedWav(wav, signal, request)).rejects.toThrow('saved audio file')
    }
  })

  it('cancels a transport that sends extra bytes after reaching the announced length', async () => {
    const cancel = vi.fn()
    const extra = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(72))
        controller.enqueue(new Uint8Array(1))
      },
      cancel,
    })
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { headers: headers(72) }))
      .mockResolvedValueOnce(new Response(extra, { headers: headers(72) }))
    await expect(readNativeSavedWav(wav, new AbortController().signal, request)).rejects.toThrow('saved audio file')
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('cancels an owned in-progress reader when the current playback operation ends', async () => {
    const stop = new AbortController()
    const cancel = vi.fn()
    const pending = new ReadableStream<Uint8Array>({ cancel })
    const entered = vi.fn()
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { headers: headers(72) }))
      .mockImplementationOnce(async () => {
        entered()
        return new Response(pending, { headers: headers(72) })
      })
    const result = readNativeSavedWav(wav, stop.signal, request)
    await vi.waitFor(() => expect(entered).toHaveBeenCalledOnce())
    stop.abort()
    await expect(result).rejects.toThrow('saved audio file')
    expect(cancel).toHaveBeenCalledOnce()
  })
})
