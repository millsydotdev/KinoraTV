import { describe, expect, it } from 'vitest'
import { audioCatalogue, localMusicTrack,ownedLocalMusicTracks } from './audioCatalogue'
import type { LocalLibrary,LocalMusicTrack } from './native'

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

  it('refuses orphan or ambiguous local owners, and stale local queue URLs cannot become a generic audio source',()=>{
    const lib:LocalLibrary={id:'library',name:'Owned',mediaType:'music',folders:['/owned'],lastScannedAt:null,autoScan:false,scanIntervalHours:24}
    expect(ownedLocalMusicTracks([local],[lib])).toEqual([local])
    expect(ownedLocalMusicTracks([local],[])).toEqual([])
    expect(ownedLocalMusicTracks([local],[{...lib,mediaType:'movies'}])).toEqual([])
    expect(ownedLocalMusicTracks([local],[lib,lib])).toEqual([])
    expect(ownedLocalMusicTracks([local,local],[lib])).toEqual([])
    expect(audioCatalogue([localMusicTrack(local)],[],'music',false,[])).toEqual([])
  })

  it('does not place local Music in the audiobook catalogue or enable access in Kids Mode', () => {
    expect(audioCatalogue([], [], 'audiobook', false, [local])).toEqual([])
    expect(audioCatalogue([], [], 'music', true, [local])).toEqual([])
  })
})
