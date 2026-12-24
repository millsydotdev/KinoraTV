// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import type { MediaResource } from '../data/personalLibrary'
import { usePersonalMediaLibrary, type PersonalMediaLibrary } from '../state/mediaLibrary'
import {
  formatRadioScheduleTime, importedRadioScheduleEndpoint, loadRadioSchedule, parseRadioSchedule, radioScheduleEndpoint, radioShowScheduledAt, resolveRadioSchedule,
} from './radioSchedule'

const native = vi.hoisted(() => ({ fetchFeedXml: vi.fn() }))
vi.mock('./native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./native')>()), fetchFeedXml: native.fetchFeedXml,
}))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const endpoint = 'https://shows.example/api/station/harbour/schedule'
const station = {
  name: 'Harbour FM', description: 'Inert station', category: 'radio', subcategory: 'Local', resourceType: 'stream',
  url: 'https://stream.example/one.mp3', playbackUrl: 'https://stream.example/one.mp3', playbackType: 'audio',
  discoveryUrl: 'https://stream.example/one.mp3', provider: 'Fixture', dateDiscovered: '2026-12-11', lastVerified: '',
  verificationStatus: 'discovered', provides: 'Audio', supportedByKinora: true, tags: ['radio', 'personal'],
} satisfies Omit<MediaResource, 'id'>
const beforeFallBack = Date.parse('2026-10-25T00:30:00Z')
const afterFallBack = Date.parse('2026-10-25T01:30:00Z')
const row = (when: number) => ({
  id: 8, type: 'streamer', title: 'Guest\u202e Show', start_timestamp: when / 1000, end_timestamp: (when + 1800000) / 1000,
  start: 'invalid local date, not used', is_now: false,
})

describe('opt-in radio schedule', () => {
  it('accepts only an explicitly supplied public HTTPS schedule path, without userinfo/query/fragment', () => {
    expect(radioScheduleEndpoint(endpoint + '/')).toBe(endpoint)
    expect(radioScheduleEndpoint('https://shows.example/prefix/api/station/12/schedule')).toBeTruthy()
    for (const blocked of [
      'https:shows.example/api/station/12/schedule', endpoint + '?rows=5', endpoint + '#frag',
      'http://shows.example/api/station/12/schedule', 'https://@shows.example/api/station/12/schedule',
      'https://me:password@shows.example/api/station/12/schedule', 'https://shows.example/api/nowplaying/harbour',
      'https://shows.example/api/station/schedule', 'https://shows.example/api/station/%2f/schedule', null,
    ]) expect(radioScheduleEndpoint(blocked)).toBeNull()
  })

  it('keeps disambiguated fall-back instants, bounds malformed input, and treats schedules as half-open', () => {
    const rows = parseRadioSchedule(JSON.stringify([row(afterFallBack), row(beforeFallBack), row(beforeFallBack),
      { ...row(2), end_timestamp: 'bad' }, { ...row(3), title: ' ', is_now: true },
    ]))
    expect(rows.map(show => show.startMs)).toEqual([beforeFallBack, afterFallBack])
    expect(rows[0]?.title).toBe('Guest Show')
    expect(radioShowScheduledAt(rows[0]!, beforeFallBack)).toBe(true)
    expect(radioShowScheduledAt(rows[0]!, beforeFallBack + 1800000)).toBe(false)
    expect(formatRadioScheduleTime(beforeFallBack, 'Europe/London', 'en-GB')).toMatch(/\b0?1:30\s+GMT\+1$/)
    expect(formatRadioScheduleTime(afterFallBack, 'Europe/London', 'en-GB')).toMatch(/\b0?1:30\s+GMT(?:\+0)?$/)
    expect(parseRadioSchedule('[]')).toEqual([])
    expect(() => parseRadioSchedule('{"error":"unavailable"}')).toThrow()
    expect(() => parseRadioSchedule('[{"title":"not enough"}]')).toThrow()
    expect(() => parseRadioSchedule(' '.repeat(66 * 1024))).toThrow()
  })

  it('accepts matching new or unchanged imported links and rejects stale or invalid links', () => {
    const original = { ...station, id: 'station-one' }
    const moved = { ...original, url: 'https://stream.example/two.mp3', playbackUrl: 'https://stream.example/two.mp3' }
    const item = { resourceId: original.id, addedAt: 1, isFavourite: true, customResource: original, radioScheduleUrl: endpoint }
    expect(importedRadioScheduleEndpoint(item, original, undefined)).toBe(endpoint)
    expect(importedRadioScheduleEndpoint(item, original, original)).toBe(endpoint)
    expect(importedRadioScheduleEndpoint(item, moved, original)).toBeUndefined()
    expect(importedRadioScheduleEndpoint({ ...item, customResource: moved }, moved, original)).toBeUndefined()
    expect(importedRadioScheduleEndpoint({ ...item, customResource: moved }, moved, undefined)).toBe(endpoint)
    expect(importedRadioScheduleEndpoint({ ...item, customResource: undefined }, original, original)).toBeUndefined()
    expect(importedRadioScheduleEndpoint({ ...item, radioScheduleUrl: endpoint + '#invalid' }, original, original)).toBeUndefined()
  })

  it('uses the existing guarded JSON document read, not a stream or an auth operation', async () => {
    native.fetchFeedXml.mockReset().mockResolvedValueOnce(JSON.stringify([row(beforeFallBack)]))
    await expect(loadRadioSchedule(endpoint)).resolves.toHaveLength(1)
    expect(native.fetchFeedXml).toHaveBeenCalledExactlyOnceWith(endpoint, 'application/json')
    await expect(loadRadioSchedule(endpoint + '?token=no')).rejects.toThrow('Invalid schedule address')
    expect(native.fetchFeedXml).toHaveBeenCalledTimes(1)
  })

  it('persists one exact enabled owner, invalidates stream edits, and never shares a profile or old source binding', async () => {
    localStorage.clear()
    native.fetchFeedXml.mockClear()
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    let library!: PersonalMediaLibrary
    function Harness({ profile }: { profile: string }) { library = usePersonalMediaLibrary(profile); return null }
    const render = (profile = 'default') => act(async () => root.render(<Harness profile={profile} />))
    try {
      await render()
      let a = '', b = ''
      await act(async () => {
        a = library.addCustomResource(station) ?? ''
        b = library.addCustomResource({ ...station, url: 'https://other.example/two.mp3', playbackUrl: 'https://other.example/two.mp3' }) ?? ''
      })
      const resolve = (id: string) => resolveRadioSchedule(id, library.mySources)
      await act(async () => {
        expect(library.setRadioScheduleBinding(a, endpoint)).toBe('saved')
        expect(library.setRadioScheduleBinding(a, endpoint + '/')).toBe('saved')
        expect(library.setRadioScheduleBinding(b, endpoint + '/')).toBe('duplicate')
      })
      expect(resolve(a)?.kind).toBe('configured')
      expect(resolve(b)?.kind).toBe('unconfigured')
      expect(library.exportPersonalLibrary()).toContain(endpoint)
      const staleWriter = library.setRadioScheduleBinding
      await render('other')
      expect(resolve(a)).toBeNull()
      expect(staleWriter(a, null)).toBe('failed')
      await render()
      expect(resolve(a)?.kind).toBe('configured')
      await act(async () => library.toggleSourceEnabled(a))
      expect(resolve(a)?.kind).toBe('disabled')
      expect(library.setRadioScheduleBinding(a, null)).toBe('failed')
      await act(async () => library.toggleSourceEnabled(a))
      await act(async () => { library.updateSourceConfig(a, { name: 'Renamed station' }) })
      expect(resolve(a)?.kind).toBe('configured')
      await act(async () => { library.updateSourceConfig(a, { playbackUrl: 'https://stream.example/replacement.mp3' }) })
      expect(resolve(a)?.kind).toBe('unconfigured')
      expect(library.exportPersonalLibrary()).not.toContain(endpoint)
      await act(async () => { expect(library.setRadioScheduleBinding(a, endpoint)).toBe('saved') })
      await act(async () => library.removeFromPersonalLibrary(a))
      expect(resolve(a)).toBeNull()
      expect(library.currentAudio).toBeNull()
      expect(native.fetchFeedXml).not.toHaveBeenCalled()
    } finally {
      await act(async () => root.unmount())
      host.remove()
      localStorage.clear()
    }
  })
})
