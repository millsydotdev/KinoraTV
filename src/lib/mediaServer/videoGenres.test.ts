import { describe, expect, it, vi } from 'vitest'
import { EmbyAdapter } from './emby'
import { JellyfinAdapter } from './jellyfin'
import { PlexAdapter } from './plex'
import { readVideoGenres } from './types'

describe('source video genre metadata', () => {
  it('reads only explicit provider shapes', () => {
    expect(readVideoGenres([' Action ', 'Action', '', null, { tag: 'Drama' }, 'bad\nvalue'], 'jellyfin')).toEqual(['Action'])
    expect(readVideoGenres([{ tag: ' Drama ' }, { tag: 'Drama' }, { title: 'Action' }, null, 'Action'], 'plex')).toEqual(['Drama'])
    expect(readVideoGenres(undefined, 'emby')).toEqual([])
    expect(readVideoGenres('Action', 'plex')).toEqual([])
  })

  it.each(['jellyfin', 'emby', 'plex'] as const)('%s maps its video DTO genre shape onto only its returned source row', async provider => {
    const base = 'https://fixture.example.invalid'
    const adapter = provider === 'jellyfin'
      ? new JellyfinAdapter({ url: base, authToken: 'fixture-token', userId: 'fixture-user' })
      : provider === 'emby'
        ? new EmbyAdapter({ url: base, authToken: 'fixture-token', userId: 'fixture-user' })
        : new PlexAdapter({ url: base, authToken: 'fixture-token' })
    const row = provider === 'plex'
      ? { ratingKey: 'fixture-video', title: 'Fixture film', type: 'movie', Genre: [{ tag: 'Drama' }, { tag: 'Mystery' }] }
      : { Id: 'fixture-video', Name: 'Fixture film', Type: 'Movie', Genres: ['Drama', 'Mystery'] }
    const body = provider === 'plex'
      ? { MediaContainer: { Metadata: [row], offset: 0, size: 1, totalSize: 1 } }
      : { Items: [row], StartIndex: 0, TotalRecordCount: 1 }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })))
    try {
      const items = await adapter.getItems('fixture-video-library', 'authored-source-owner')
      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({
        id: 'fixture-video', serverId: 'authored-source-owner', libraryId: 'fixture-video-library',
        genres: ['Drama', 'Mystery'],
      })
    } finally { vi.unstubAllGlobals() }
  })
})
