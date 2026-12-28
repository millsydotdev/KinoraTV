import { describe, expect, it } from 'vitest'
import type { AudioTrackState } from '../state/mediaLibrary'
import {
  isPersistableMusicHistoryTrack,
  MAX_MUSIC_HISTORY,
  musicHistoryStorageKey,
  readMusicHistory,
  recordMusicHistoryEntry,
  writeMusicHistory,
} from './musicHistory'

const makeTrack = (id: string, overrides: Partial<AudioTrackState> = {}): AudioTrackState => ({
  id,
  name: `Track ${id}`,
  provider: 'Artist · Album',
  streamUrl: `kstream://localhost/local/${id}/stream`,
  mediaType: 'music',
  ...overrides,
})

describe('musicHistory persistence and privacy invariants', () => {
  it('refuses non-music, preview, and credential-bearing URLs from history persistence', () => {
    expect(isPersistableMusicHistoryTrack(makeTrack('la_1'))).toBe(true)
    expect(isPersistableMusicHistoryTrack(makeTrack('ms:s1:l1:t1', { streamUrl: 'kinora-ms-audio://s1/l1/t1' }))).toBe(true)
    expect(isPersistableMusicHistoryTrack(makeTrack('radio-1', { mediaType: 'radio' }))).toBe(false)
    expect(isPersistableMusicHistoryTrack(makeTrack('pod-1', { mediaType: 'podcast', podcastPreview: true }))).toBe(false)
    expect(isPersistableMusicHistoryTrack(makeTrack('cred-1', { streamUrl: 'https://server.test/Audio/1/stream?api_key=SECRET' }))).toBe(false)
    expect(isPersistableMusicHistoryTrack(makeTrack('cred-2', { streamUrl: 'https://server.test/part?X-Plex-Token=SECRET' }))).toBe(false)
    expect(isPersistableMusicHistoryTrack(makeTrack('cred-3', { streamUrl: 'https://user:pass@server.test/song.flac' }))).toBe(false)
  })

  it('deduplicates by exact track identity + streamUrl, increments playCount, and caps at MAX_MUSIC_HISTORY', () => {
    let entries = recordMusicHistoryEntry([], makeTrack('la_1'), 1000)
    entries = recordMusicHistoryEntry(entries, makeTrack('la_2'), 2000)
    entries = recordMusicHistoryEntry(entries, makeTrack('la_1', { name: 'Track la_1' }), 3000)
    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({ track: { id: 'la_1' }, playedAt: 3000, playCount: 2 })
    expect(entries[1]).toMatchObject({ track: { id: 'la_2' }, playedAt: 2000, playCount: 1 })

    // Same ID from a different streamUrl remains distinct.
    entries = recordMusicHistoryEntry(entries, makeTrack('la_1', { streamUrl: 'https://archive.test/la_1.mp3' }), 4000)
    expect(entries).toHaveLength(3)

    let capped = entries
    for (let i = 0; i < MAX_MUSIC_HISTORY + 10; i++) {
      capped = recordMusicHistoryEntry(capped, makeTrack(`la_extra_${i}`), 5000 + i)
    }
    expect(capped).toHaveLength(MAX_MUSIC_HISTORY)
    expect(capped[0]?.track.id).toBe(`la_extra_${MAX_MUSIC_HISTORY + 9}`)
  })

  it('isolates profiles and reports corrupt storage as unavailable without overwriting bytes', () => {
    const data = new Map<string, string>()
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value) },
    }
    const entries = recordMusicHistoryEntry([], makeTrack('la_owner'), 1234)
    expect(writeMusicHistory(storage, 'owner', entries)).toBe(true)
    expect(readMusicHistory(storage, 'owner').entries.map((entry) => entry.track.id)).toEqual(['la_owner'])
    expect(readMusicHistory(storage, 'guest')).toEqual({ raw: null, entries: [], unavailable: false })

    data.set(musicHistoryStorageKey('owner'), '{corrupt')
    const corrupt = readMusicHistory(storage, 'owner')
    expect(corrupt.unavailable).toBe(true)
    expect(corrupt.entries).toEqual([])
    expect(data.get(musicHistoryStorageKey('owner'))).toBe('{corrupt')
  })
})
