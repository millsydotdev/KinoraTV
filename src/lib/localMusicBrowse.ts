import type { LocalLibrary, LocalMusicTrack } from './native'

const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare
type Artist = { name: string; tracks: LocalMusicTrack[]; albums: number }
type Album = {
  key: string
  name: string
  artist: string | null
  artistKey: string | null
  libraryId: string
  releaseNameKey: string
  tracks: LocalMusicTrack[]
}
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
      // The artist and album tags are display metadata, not proof that two connected folders hold the same release.
      const artistKey = track.artist ? keyFor(track.artist) : null
      const releaseNameKey = JSON.stringify([artistKey, keyFor(track.album)])
      const key = JSON.stringify([track.libraryId, releaseNameKey])
      const album = albums.get(key) ?? {
        key, name: track.album, artist: track.artist, artistKey, libraryId: track.libraryId, releaseNameKey, tracks: [],
      }
      album.tracks.push(track)
      albums.set(key, album)
    }
  }
  for (const album of albums.values()) {
    const artist = album.artistKey && artists.get(album.artistKey)
    if (artist) artist.albums++
  }
  return {
    artists: [...artists].map(([key, artist]) => ({ key, ...artist })).sort((a, b) => compare(a.name, b.name)),
    albums: [...albums.values()].sort((a, b) => compare(a.name, b.name) ||
      compare(a.artist ?? '', b.artist ?? '') || a.libraryId.localeCompare(b.libraryId)),
  }
}

/** Show connected library names only for release names that would otherwise be indistinguishable. */
export function localAlbumSourceLabels(albums: readonly Album[], libraries: readonly Pick<LocalLibrary, 'id' | 'name'>[]) {
  const libraryNames = new Map(libraries.map(library => [library.id, library.name.trim()]))
  const matchingReleases = new Map<string, Album[]>()
  for (const album of albums) {
    const matches = matchingReleases.get(album.releaseNameKey) ?? []
    matches.push(album)
    matchingReleases.set(album.releaseNameKey, matches)
  }
  const labels = new Map<string, string>()
  for (const matches of matchingReleases.values()) {
    if (matches.length < 2) continue
    const nameCounts = new Map<string, number>()
    for (const album of matches) {
      const nameKey = keyFor(libraryNames.get(album.libraryId) ?? '')
      nameCounts.set(nameKey, (nameCounts.get(nameKey) ?? 0) + 1)
    }
    matches.forEach((album, index) => {
      const name = libraryNames.get(album.libraryId)
      const source = `Local source ${index + 1}`
      labels.set(album.key, !name ? source : nameCounts.get(keyFor(name)) === 1 ? name : `${name} (${source.toLowerCase()})`)
    })
  }
  return labels
}

export interface OrderableMusicTrack {
  readonly discNumber?: number | null
  readonly trackNumber?: number | null
  readonly title: string
}

export function orderAlbumTracks<T extends OrderableMusicTrack>(tracks: readonly T[]): T[] {
  return [...tracks].sort((a, b) =>
    (a.discNumber ?? Infinity) - (b.discNumber ?? Infinity) ||
    (a.trackNumber ?? Infinity) - (b.trackNumber ?? Infinity) || compare(a.title, b.title),
  )
}

/** Persist artwork against the exact, library-bound key from groupLocalMusic. */
export const localAlbumArtworkRef = (key: string) => 'album:' + key

/** A portrait belongs to one local artist tag group, never an individual release. */
export const localArtistArtworkRef = (key: string) => 'local-artist:' + key
