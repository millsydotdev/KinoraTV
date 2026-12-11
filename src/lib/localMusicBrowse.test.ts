import { describe, expect, it } from 'vitest'
import { groupLocalMusic, orderAlbumTracks } from './localMusicBrowse'
import type { LocalMusicTrack } from './native'

const song = (id: string, options: Partial<LocalMusicTrack> = {}): LocalMusicTrack => ({
  id, libraryId: 'one', title: id, artist: 'An Artist', album: 'Greatest Hits',
  trackNumber: null, durationSecs: 60, streamUrl: 'kstream://localhost/local/la_1/stream', ...options,
})

describe('local music browsing', () => {
  it('groups real artists while isolating eponymous albums and unknown-artist libraries', () => {
    const tracks = [
      song('one', { trackNumber: 2 }), song('two', { artist: 'an artist', album: 'GREATEST HITS', trackNumber: 1 }),
      song('three', { artist: 'Someone Else' }),
      song('unknown', { artist: null }), song('other-library', { artist: null, libraryId: 'two' }),
      song('untagged', { artist: null, album: null }),
    ]
    const result = groupLocalMusic(tracks)
    expect(result.artists.map(a => [a.name, a.albums, a.tracks.length])).toEqual([['An Artist', 1, 2], ['Someone Else', 1, 1]])
    expect(result.albums).toHaveLength(4)
    expect(orderAlbumTracks(result.albums.find(album => album.artist === 'An Artist')!.tracks).map(track => track.id)).toEqual(['two', 'one'])
    expect(result.albums.every(album => album.tracks.every(track => track.id !== 'untagged'))).toBe(true)
  })
  it('sorts known positions first and keeps unnumbered tracks in title order', () => {
    expect(orderAlbumTracks([song('z'), song('first', { trackNumber: 1 }), song('a')]).map(track => track.id)).toEqual(['first', 'a', 'z'])
  })
})
