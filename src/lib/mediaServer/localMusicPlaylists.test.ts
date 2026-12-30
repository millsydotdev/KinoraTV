// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  parseServerMusicPlaylists,
  readServerMusicPlaylistSnapshot,
  resolveServerMusicPlaylist,
  sameServerMusicTrackRef,
  saveServerMusicPlaylistSnapshot,
  serverMusicPlaylistStorageKey,
} from './localMusicPlaylists'

const ref = { serverType: 'jellyfin' as const, serverId: 'source-a', libraryId: 'library-a', trackId: 'track-a' }

beforeEach(() => localStorage.clear())
afterEach(() => localStorage.clear())

describe('profile-local media-server music playlists', () => {
  it('stores bounded ordered typed references without conflating same raw IDs across sources', () => {
    const sameRawId = { ...ref, serverType: 'plex' as const, serverId: 'source-b', libraryId: 'library-b' }
    const lists = parseServerMusicPlaylists([{ id: 'smp_one', name: 'Travel', tracks: [ref, sameRawId] }])
    expect(lists[0]?.tracks).toEqual([ref, sameRawId])
    expect(sameServerMusicTrackRef(ref, sameRawId)).toBe(false)
    expect(() => parseServerMusicPlaylists([{ id: 'smp_bad', name: 'Bad', tracks: [ref, ref] }]))
      .toThrow('Invalid server music playlist.')
    expect(() => parseServerMusicPlaylists([{ id: 'smp_bad', name: 'Bad', tracks: [{ ...ref, serverType: 'unknown' }] }]))
      .toThrow('Invalid server music playlist.')
  })

  it('resolves only exact family, server and library refs while retaining saved order and unavailable entries', () => {
    const refs = [
      { ...ref, trackId: 'second' },
      { ...ref, serverType: 'plex' as const, trackId: 'same' },
      { ...ref, trackId: 'missing' },
      { ...ref, trackId: 'first' },
    ]
    const catalogue = {
      serverType: 'jellyfin' as const, serverId: 'source-a', libraryId: 'library-a', catalogueGeneration: 'g1',
      tracks: [
        { ...ref, id: 'first', title: 'First', artist: null, album: null, durationMs: null, trackNumber: null, discNumber: null },
        { ...ref, id: 'second', title: 'Second', artist: null, album: null, durationMs: null, trackNumber: null, discNumber: null },
      ],
    }
    expect(resolveServerMusicPlaylist({ tracks: refs }, catalogue))
      .toMatchObject({ savedCount: 4, tracks: [{ id: 'second' }, { id: 'first' }] })
  })

  it('checks profile key preimage and current owner before persisting changes', () => {
    const first = readServerMusicPlaylistSnapshot(localStorage, 'default')
    const list = { id: 'smp_one', name: 'Travel', tracks: [ref] }
    expect(saveServerMusicPlaylistSnapshot(localStorage, 'default', first, [list], () => true).status).toBe('saved')
    expect(readServerMusicPlaylistSnapshot(localStorage, 'default').lists).toEqual([list])
    expect(localStorage.getItem(serverMusicPlaylistStorageKey('guest'))).toBeNull()
    expect(saveServerMusicPlaylistSnapshot(localStorage, 'default', first, [], () => true).status).toBe('stale')
    const latest = readServerMusicPlaylistSnapshot(localStorage, 'default')
    expect(saveServerMusicPlaylistSnapshot(localStorage, 'default', latest, [], () => false).status).toBe('retired')
    expect(readServerMusicPlaylistSnapshot(localStorage, 'default').lists).toEqual([list])
  })

  it('refuses a serialized playlist set that its bounded reader could not reopen', () => {
    const expected = readServerMusicPlaylistSnapshot(localStorage, 'default')
    const lists = Array.from({ length: 50 }, (_, listIndex) => ({
      id: `smp_list-${listIndex}`, name: `Set ${listIndex}`,
      tracks: Array.from({ length: 500 }, (_, trackIndex) => ({
        serverType: 'jellyfin' as const,
        serverId: `source-${listIndex}-${trackIndex}`,
        libraryId: `library-${listIndex}-${trackIndex}`,
        trackId: `track-${listIndex}-${trackIndex}`,
      })),
    }))
    expect(saveServerMusicPlaylistSnapshot(localStorage, 'default', expected, lists, () => true).status).toBe('invalid')
    expect(localStorage.getItem(serverMusicPlaylistStorageKey('default'))).toBeNull()
  })

  it('reports uncertain readback after a playlist write was attempted', () => {
    let reads = 0
    let written: string | null = null
    const storage = {
      getItem: () => {
        reads += 1
        if (reads === 3) throw Error('readback unavailable')
        return null
      },
      setItem: (_key: string, value: string) => { written = value },
    }
    expect(saveServerMusicPlaylistSnapshot(storage, 'default', { raw: null, lists: [] },
      [{ id: 'smp_one', name: 'Travel', tracks: [ref] }], () => true).status).toBe('unconfirmed')
    expect(written).not.toBeNull()
  })
})
