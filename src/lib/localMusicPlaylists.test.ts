import { describe, expect, it } from 'vitest'
import { playlistName, readLocalMusicPlaylists, reorderPlaylistTracks, writeLocalMusicPlaylists } from './localMusicPlaylists'

function fakeStorage() {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

describe('local music playlists', () => {
  it('persists each profile separately using track ids only', () => {
    const storage = fakeStorage()
    const playlist = [{ id: 'lp_abc', name: ' Evening ', trackIds: ['la_1', 'la_2', 'la_1'] }]
    writeLocalMusicPlaylists(storage, 'alice', playlist)
    expect(readLocalMusicPlaylists(storage, 'alice')).toEqual([{ ...playlist[0], name: 'Evening', trackIds: ['la_1', 'la_2'] }])
    expect(readLocalMusicPlaylists(storage, 'bob')).toEqual([])
    expect(playlistName(' \nSummer\u0001 ')).toBe('Summer')
  })

  it('rejects corrupt storage and nonlocal playback ids without modifying persisted records', () => {
    const storage = fakeStorage()
    const key = 'kinora.local_music_playlists.v1.default'
    const invalid = JSON.stringify([{ id: 'lp_abc', name: 'Unsafe data', trackIds: ['https://example.test/audio.mp3'] }])
    storage.setItem(key, invalid)
    expect(() => readLocalMusicPlaylists(storage, 'default')).toThrow('Invalid local playlist')
    expect(storage.getItem(key)).toBe(invalid)
  })

  it('reorders valid members without mutating or dropping entries', () => {
    const ids = ['la_1', 'la_2', 'la_3']
    expect(reorderPlaylistTracks(ids, 2, -1)).toEqual(['la_1', 'la_3', 'la_2'])
    expect(reorderPlaylistTracks(ids, 0, -1)).toEqual(ids)
    expect(reorderPlaylistTracks(ids, 3, -1)).toEqual(ids)
    expect(ids).toEqual(['la_1', 'la_2', 'la_3'])
  })
})
