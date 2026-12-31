// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { applyPairedPosition, editionDigest, readPairedPosition } from './pairedDecoder'

function mount() {
  const video = document.createElement('video')
  document.body.appendChild(video)
  const values = { currentSrc: 'blob:decoder-a', currentTime: 3, paused: true, seeking: false, ended: false,
    readyState: 4, duration: 120, playbackRate: 1, seekable: { length: 1, start: () => 0, end: () => 110 } }
  for (const key of Object.keys(values)) Object.defineProperty(video, key, { get: () => values[key as keyof typeof values] })
  const owner = { video, source: video.currentSrc, current: vi.fn(() => true),
    play: vi.fn(), pause: vi.fn(), seek: vi.fn() }
  const controller = new AbortController()
  const event = (name: string) => video.dispatchEvent(new Event(name))
  return { owner, controller, event, values }
}
afterEach(() => { document.body.replaceChildren(); vi.useRealTimers() })

it('keeps exact editions separate without transmitting a playback URL or metadata', async () => {
  const source = 'https://fixture.invalid/film/1'
  const a = await editionDigest('movie:a', source, 120)
  expect(a).toMatch(/^[a-f0-9]{64}$/)
  expect(await editionDigest('movie:a', source, 120)).toBe(a)
  expect(await editionDigest('movie:a', source, 121)).not.toBe(a)
  expect(await editionDigest('movie:a', source + '/alternate', 120)).not.toBe(a)
  expect(await editionDigest('movie:b', source, 120)).not.toBe(a)
  expect(await editionDigest('movie:a', source, Infinity)).toBeNull()
  for (const address of ['localhost.', 'other.localhost', '127.1', '[::1]', '[::ffff:127.0.0.1]', '0.0.0.0']) {
    expect(await editionDigest('movie:a', 'http://' + address + '/film', 120)).toBeNull()
  }
})
it('does not certify command dispatch or a seek assignment as decoder progress', async () => {
  const { owner, values, controller, event } = mount()
  const done = vi.fn()
  const applying = applyPairedPosition(owner, {positionMs: 10000, playing: true}, controller.signal).then(done)
  expect(owner.seek).toHaveBeenCalledWith(10)
  values.currentTime = 10
  event('timeupdate')
  expect(owner.play).not.toHaveBeenCalled()
  event('seeked')
  expect(owner.play).toHaveBeenCalledTimes(1)
  values.paused = false
  event('playing')
  event('timeupdate')
  await Promise.resolve()
  expect(done).not.toHaveBeenCalled()
  values.currentTime = 10.1
  event('timeupdate')
  await applying
  expect(done).toHaveBeenCalledWith(true)
})
it('checks a real paused target after pause and seek settle', async () => {
  const { owner, values, controller, event } = mount()
  values.paused = false
  const p = applyPairedPosition(owner, {positionMs: 8700, playing: false}, controller.signal)
  expect(owner.pause).toHaveBeenCalledOnce()
  values.paused = true
  event('pause')
  expect(owner.seek).toHaveBeenCalledWith(8.7)
  values.currentTime = 8.7
  event('seeked')
  expect(await p).toBe(true)
  expect(readPairedPosition(owner)).toEqual({positionMs:8700, playing:false})
})
it.each(['abort','owner','source','error','emptied','timeout'])('cannot acknowledge a retired decoder after %s', async reason => {
  vi.useFakeTimers()
  const { owner, values, controller, event } = mount()
  const p = applyPairedPosition(owner, {positionMs: 11000, playing: true}, controller.signal)
  if (reason === 'abort') controller.abort()
  if (reason === 'owner') owner.current.mockReturnValue(false)
  if (reason === 'source') values.currentSrc = 'blob:decoder-b'
  if (reason === 'timeout') await vi.advanceTimersByTimeAsync(10000)
  if (reason === 'error' || reason === 'emptied') event(reason)
  values.currentTime = 11
  event('seeked')
  expect(await p).toBe(false)
  expect(owner.play).not.toHaveBeenCalled()
})
it('refuses unreachable, non-finite and non-unit-rate playback before mutation', async () => {
  const {owner, controller, values} = mount()
  for (const positionMs of [119000, -1, NaN]) {
    expect(await applyPairedPosition(owner, {positionMs, playing:true}, controller.signal)).toBe(false)
  }
  values.playbackRate = 1.5
  expect(readPairedPosition(owner)).toBeNull()
  expect(owner.seek).not.toHaveBeenCalled()
  expect(owner.play).not.toHaveBeenCalled()
})

it('only matches an exact current paired movie or an admitted media server edition', async () => {
  const ref = 'movie:xt:kinora-server:catalogue:17'
  const id = await editionDigest(ref, 'client-sync-media://catalogue:17', 88)
  expect(id).toMatch(/^[a-f0-9]{64}$/)
  expect(await editionDigest(ref, 'client-sync-media://catalogue:18', 88)).toBeNull()
  const film = await editionDigest('movie:ms:local:17', 'mediaserver://local/17', 88, 'origin-edition-a')
  expect(film).toMatch(/^[a-f0-9]{64}$/)
  expect(await editionDigest('movie:ms:shared:17','mediaserver://shared/17',88,'origin-edition-a')).toBe(film)
  expect(await editionDigest('movie:ms:local:17','mediaserver://local/17',88,'origin-edition-b')).not.toBe(film)
  expect(await editionDigest('movie:ms:local:17','mediaserver://local/17',88)).toBeNull()
})
