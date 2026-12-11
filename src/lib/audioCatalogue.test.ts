import { describe, expect, it } from 'vitest'
import { audioCatalogue, localMusicTrack } from './audioCatalogue'
import type { LocalMusicTrack } from './native'

const local: LocalMusicTrack = {
  id: 'la_123', libraryId: 'library', title: 'Fixture Overture', artist: 'Fixture Artist', album: 'Fixture Album',
  trackNumber: 1, durationSecs: 10, streamUrl: 'kstream://localhost/local/la_123/stream',
}

describe('indexed local music catalogue', () => {
  it('preserves the local track and its derived artist/album, independent of any queued record', () => {
    const stale = { ...localMusicTrack(local), name: 'Stale queued title' }
    expect(audioCatalogue([stale], [], 'music', false, [local])).toEqual([
      { routeId: 'la_123', track: { ...stale, name: 'Fixture Overture', provider: 'Fixture Artist · Fixture Album' }, localFile: local },
    ])
  })

  it('does not place local Music in the audiobook catalogue or enable access in Kids Mode', () => {
    expect(audioCatalogue([], [], 'audiobook', false, [local])).toEqual([])
    expect(audioCatalogue([], [], 'music', true, [local])).toEqual([])
  })
})
