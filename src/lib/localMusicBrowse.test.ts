import { describe, expect, it } from 'vitest'
import { groupLocalMusic, localAlbumSourceLabels, orderAlbumTracks } from './localMusicBrowse'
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
  it('keeps one artist but separates same-name releases by connected library', () => {
    const { artists, albums } = groupLocalMusic([
      song('other-mix-1', { libraryId: 'two', album: 'greatest hits', trackNumber: 1 }),
      song('original-2', { trackNumber: 2 }),
      song('original-1', { artist: 'an artist', trackNumber: 1 }),
      song('other-mix-2', { libraryId: 'two', artist: 'AN ARTIST', trackNumber: 2 }),
      song('other-release', { album: 'First recording', trackNumber: 1 }),
    ])
    expect(artists).toHaveLength(1)
    expect(artists[0]).toMatchObject({ albums: 3, tracks: expect.any(Array) })
    const peers = albums.filter((album) => album.name.toLowerCase() === 'greatest hits')
    expect(peers.map((album) => [album.libraryId, orderAlbumTracks(album.tracks).map((track) => track.id)])).toEqual([
      ['one', ['original-1', 'original-2']],
      ['two', ['other-mix-1', 'other-mix-2']],
    ])
    const labels = localAlbumSourceLabels(albums, [{ id: 'one', name: 'Original mixes' }, { id: 'two', name: 'Live mixes' }])
    expect(peers.map((album) => labels.get(album.key))).toEqual(['Original mixes', 'Live mixes'])
    expect(labels.has(albums.find((album) => album.name === 'First recording')!.key)).toBe(false)
  })

  it('distinguishes equally named or unavailable source labels without inventing edition metadata', () => {
    const { albums } = groupLocalMusic([
      song('second', { libraryId: 'two' }),
      song('first'),
      song('third', { libraryId: 'unknown' }),
    ])
    const labels = localAlbumSourceLabels(albums, [{ id: 'one', name: 'Collection' }, { id: 'two', name: 'Collection' }])
    expect(albums.map((album) => labels.get(album.key))).toEqual(['Collection (local source 1)', 'Collection (local source 2)', 'Local source 3'])
    expect(localAlbumSourceLabels(albums.slice(0, 1), [{ id: 'one', name: 'Collection' }]).size).toBe(0)
  })

  it('orders the real discs inside an owned album without treating untagged tracks as disc one', () => {
    const tracks = [
      song('a-d2-track-one', { discNumber: 2, trackNumber: 1 }),
      song('old-unknown-disc', { trackNumber: 1 }),
      song('y-d1-track-two', { discNumber: 1, trackNumber: 2 }),
      song('d1-unpositioned', { discNumber: 1 }),
      song('b-d2-track-two', { discNumber: 2, trackNumber: 2 }),
      song('z-d1-track-one', { discNumber: 1, trackNumber: 1 }),
      song('sibling-release', { libraryId: 'two', discNumber: 1, trackNumber: 1 }),
    ]
    const { albums } = groupLocalMusic(tracks)
    expect(albums).toHaveLength(2)
    const exact = albums.find(album => album.libraryId === 'one')!
    expect(orderAlbumTracks(exact.tracks).map(track => track.id)).toEqual([
      'z-d1-track-one', 'y-d1-track-two', 'd1-unpositioned', 'a-d2-track-one', 'b-d2-track-two', 'old-unknown-disc',
    ])
    expect(exact.tracks.find(track => track.id === 'old-unknown-disc')?.discNumber).toBeUndefined()
  })

  it('sorts known positions first and keeps unnumbered tracks in title order', () => {
    expect(orderAlbumTracks([song('z'), song('first', { trackNumber: 1 }), song('a')]).map(track => track.id)).toEqual(['first', 'a', 'z'])
  })
})
