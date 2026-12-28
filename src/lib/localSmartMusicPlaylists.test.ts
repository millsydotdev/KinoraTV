import { describe, expect, it } from 'vitest'
import { readSmartMusic, resolveSmartMusic, saveSmartMusic, smartMusicDraft, smartMusicStorageKey } from './localSmartMusicPlaylists'
import type { LocalMusicTrack } from './native'

const origin = 'kstream://localhost'
const rule = { name: 'Evening', field: 'artist', query: 'ensemble', sort: 'album' } as const
const song = (id: string, options: Partial<LocalMusicTrack> = {}): LocalMusicTrack => ({
  id, title: id, artist: 'Authored Ensemble', album: 'Authored record', libraryId: 'mine', trackNumber: null,
  format: 'flac', durationSecs: 10, streamUrl: origin + '/local/' + id + '/stream', ...options,
})

describe('smart local Music playlists', () => {
  it('selects only current, unique, supported owned handles and keeps release order separate', () => {
    const actual = resolveSmartMusic(rule, [
      song('la_mine2', { trackNumber: 2 }), song('la_mine1', { trackNumber: 1 }),
      song('la_other1', { trackNumber: 1, libraryId: 'other' }),
      song('la_offline', { libraryId: 'unplugged' }), song('la_bad', { streamUrl: 'https://fixture.invalid/local/la_bad/stream' }),
      song('la_ambiguous'), song('la_ambiguous', { libraryId: 'other' }), song('la_unknown', { format: undefined }),
      song('la_mismatch', { artist: 'Different artist' }),
    ], new Set(['mine', 'other']), origin)
    expect(actual.count).toBe(3)
    expect(actual.tracks.map(track => track.id)).toEqual(['la_mine1', 'la_mine2', 'la_other1'])
    expect(resolveSmartMusic({ ...rule, field: 'album', query: 'no match' }, actual.tracks, new Set(['mine']), origin)).toEqual({ count: 0, tracks: [] })
  })

  it('keeps count honest when playback uses only the first 500 matched tracks', () => {
    const tracks = Array.from({ length: 501 }, (_, i) => song('la_t' + (i + 1), { title: 'Track ' + (i + 1) })).reverse()
    const result = resolveSmartMusic({ ...rule, sort: 'title' }, tracks, new Set(['mine']), origin)
    expect(result.count).toBe(501)
    expect(result.tracks).toHaveLength(500)
    expect(result.tracks[0]?.id).toBe('la_t1')
    expect(result.tracks.at(-1)?.id).toBe('la_t500')
  })

  it('matches across title, artist, and album when field is any while preserving ownership checks', () => {
    const tracks = [
      song('la_title', { title: 'Midnight Echo', artist: 'Other', album: 'Plain' }),
      song('la_artist', { title: 'Plain', artist: 'Midnight Collective', album: 'Plain' }),
      song('la_album', { title: 'Plain', artist: 'Other', album: 'After Midnight' }),
      song('la_unowned', { title: 'Midnight', libraryId: 'missing' }),
    ]
    const result = resolveSmartMusic(
      { name: 'Midnight Mix', field: 'any', query: 'midnight', sort: 'title' },
      tracks,
      new Set(['mine']),
      origin,
    )
    expect(result.count).toBe(3)
    expect(result.tracks.map((track) => track.id)).toEqual(['la_title', 'la_album', 'la_artist'])
  })

  it('never rewrites the sibling profile, manual playlists, or a refused/stale/unknown record', () => {
    const manual = 'kinora.local_music_playlists.v1.owner'
    const data = new Map([[manual, 'manual bytes'], [smartMusicStorageKey('guest'), '{"version":1,"lists":[]}']])
    let refuse = false
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { if (refuse) throw Error('capacity'); data.set(key, value) },
    }
    const initial = readSmartMusic(storage, 'owner')
    const playlist = { id: 'sp_owner', ...rule }
    const saved = saveSmartMusic(storage, 'owner', initial, [playlist])
    expect(saved.status).toBe('saved')
    const read = readSmartMusic(storage, 'owner')
    expect(read.lists).toEqual([playlist])
    expect(saveSmartMusic(storage, 'owner', initial, [])).toEqual({ status: 'stale' })
    refuse = true
    expect(saveSmartMusic(storage, 'owner', read, [])).toEqual({ status: 'storage' })
    expect(readSmartMusic(storage, 'owner').raw).toBe(read.raw)
    expect(data.get(manual)).toBe('manual bytes')
    expect(readSmartMusic(storage, 'guest').lists).toEqual([])
    data.set(smartMusicStorageKey('owner'), '{"version":2,"lists":[]}')
    expect(() => readSmartMusic(storage, 'owner')).toThrow('Invalid smart music playlists')
    expect(saveSmartMusic(storage, 'owner', read, [])).toEqual({ status: 'storage' })
    expect(data.get(smartMusicStorageKey('owner'))).toBe('{"version":2,"lists":[]}')
    expect(smartMusicDraft({ ...rule, query: ' ' })).toBeNull()
  })
})
