import type { LocalMusicTrack } from './native'

const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare
type Artist = { name: string; tracks: LocalMusicTrack[]; albums: number }
type Album = { key: string; name: string; artist: string | null; artistKey: string | null; tracks: LocalMusicTrack[] }
const keyFor = (value: string) => value.normalize('NFC').trim().toLowerCase()

export function groupLocalMusic(tracks: readonly LocalMusicTrack[]) {
  const artists = new Map<string, Artist>()
  const albums = new Map<string, Album>()
  for (const track of tracks) {
    if (track.artist) {
      const artistKey = keyFor(track.artist)
      const artist = artists.get(artistKey) ?? { name: track.artist, tracks: [], albums: 0 }
      artist.tracks.push(track)
      artists.set(artistKey, artist)
    }
    if (track.album) {
      // Album titles are not globally unique. For untagged artists, don't conflate separate libraries.
      const key = JSON.stringify([track.artist ? ['artist', keyFor(track.artist)] : ['library', track.libraryId], keyFor(track.album)])
      const album = albums.get(key) ?? { key, name: track.album, artist: track.artist, artistKey: track.artist ? keyFor(track.artist) : null, tracks: [] }
      album.tracks.push(track)
      albums.set(key, album)
    }
  }
  for (const album of albums.values()) {
    const artist = album.artist && artists.get(keyFor(album.artist))
    if (artist) artist.albums++
  }
  return {
    artists: [...artists].map(([key, artist]) => ({ key, ...artist })).sort((a, b) => compare(a.name, b.name)),
    albums: [...albums.values()].sort((a, b) => compare(a.name, b.name) || compare(a.artist ?? '', b.artist ?? '')),
  }
}

export function orderAlbumTracks(tracks: readonly LocalMusicTrack[]) {
  return [...tracks].sort((a, b) =>
    (a.trackNumber ?? Infinity) - (b.trackNumber ?? Infinity) || compare(a.title, b.title),
  )
}
