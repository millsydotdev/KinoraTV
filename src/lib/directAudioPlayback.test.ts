import { describe, expect, it, vi } from 'vitest'
import { MAX_DIRECT_AUDIO_BYTES, readGuardedDirectAudio } from './directAudioPlayback'

const root = 'kstream://localhost/0123456789abcdef0123456789abcdef'
const signal = () => new AbortController().signal
const audio = (bytes = new Uint8Array([1, 2, 3]), headers: Record<string, string> = {}) =>
  new Response(bytes, { headers: { 'content-type': 'audio/mp4', ...headers } })

describe('guarded finite audio decoder bytes', () => {
  it('only reads exact opaque roots and preserves bytes and typed media', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(audio())
    const owner = signal()
    const result = await readGuardedDirectAudio(root, owner, request)
    expect(request).toHaveBeenCalledWith(root, { cache: 'no-store', redirect: 'error', credentials: 'omit', signal: owner })
    expect(result.type).toBe('audio/mp4')
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    const flacResult = await readGuardedDirectAudio(
      root,
      owner,
      vi.fn<typeof fetch>().mockResolvedValue(new Response(new Uint8Array([4, 5]), { headers: { 'content-type': 'audio/flac' } })),
    )
    expect(flacResult.type).toBe('audio/flac')
    for (const bad of [root + '/file', root + '?query', 'https://localhost/a.mp3', 'http://kstream.localhost/' + 'a'.repeat(32), 'kstream://localhost/downloads/1/a.mp3']) {
      await expect(readGuardedDirectAudio(bad, owner, request)).rejects.toThrow('Could not open')
    }
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('refuses HTTP, wrong type, empty, incorrect lengths and over-cap responses', async () => {
    for (const response of [
      new Response('bad', { status: 403 }), new Response('bad', { status: 206 }),
      audio(undefined, { 'content-type': 'text/html' }), audio(new Uint8Array()),
      audio(undefined, { 'content-length': '4' }), audio(undefined, { 'content-length': '2' }),
      audio(undefined, { 'content-length': '-1' }),
      audio(undefined, { 'content-length': String(MAX_DIRECT_AUDIO_BYTES + 1) }),
      new Response(null, { status: 413 }),
    ]) await expect(readGuardedDirectAudio(root, signal(), vi.fn<typeof fetch>().mockResolvedValue(response))).rejects.toThrow()
    const over = new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(new Uint8Array(MAX_DIRECT_AUDIO_BYTES))
      controller.enqueue(new Uint8Array([1]))
      controller.close()
    } })
    await expect(readGuardedDirectAudio(root, signal(), vi.fn<typeof fetch>().mockResolvedValue(
      new Response(over, { headers: { 'content-type': 'audio/mpeg' } })))).rejects.toThrow('too large')
  })
  it('aborts a pending stream read and never returns a partial Blob', async () => {
    const owner = new AbortController()
    const cancel = vi.fn()
    let started!: () => void
    const pending = new Promise<void>(resolve => { started = resolve })
    const body = new ReadableStream<Uint8Array>({ pull() { started() }, cancel })
    const result = readGuardedDirectAudio(root, owner.signal, vi.fn<typeof fetch>().mockResolvedValue(
      new Response(body, { headers: { 'content-type': 'audio/mpeg' } })))
    await pending
    owner.abort()
    await expect(result).rejects.toThrow('Could not open')
    expect(cancel).toHaveBeenCalledTimes(1)
  })
})
