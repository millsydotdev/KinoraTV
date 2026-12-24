import { describe,expect,it } from 'vitest'
import { exactEmbeddedCoverOwner } from './audioTrackArtwork'
import type { AudioTrackState } from '../state/mediaLibrary'
import type { LocalLibrary,LocalMusicTrack } from './native'

describe('exact local embedded audio cover owner',()=>{
  const row:LocalMusicTrack={id:'la_123',libraryId:'music-owner',title:'Same Title',album:'Same Album',artist:'Same Artist',trackNumber:1,durationSecs:20,format:'flac',streamUrl:'kstream://localhost/local/la_123/stream',embeddedCoverSha256:'a'.repeat(64)}
  const track:AudioTrackState={id:row.id,name:row.title,provider:'Local Music',mediaType:'music',streamUrl:row.streamUrl}
  const lib:LocalLibrary={id:row.libraryId,name:'Owned music',mediaType:'music',folders:['/owned/music'],lastScannedAt:null,autoScan:false,scanIntervalHours:24}
  const cat=(music:LocalMusicTrack[])=>({movies:[],series:[],music,totalMediaBytes:0})
  it('accepts only unique exact current track, library, stream and FLAC digest',()=>{
    expect(exactEmbeddedCoverOwner(track,cat([row]),[lib])).toBe(row)
    expect(exactEmbeddedCoverOwner({...track,streamUrl:'https://other.test/track'},cat([row]),[lib])).toBeNull()
    expect(exactEmbeddedCoverOwner(track,cat([{...row,id:'la_456'}]),[lib])).toBeNull()
    expect(exactEmbeddedCoverOwner(track,cat([row,{...row}]),[lib])).toBeNull()
    expect(exactEmbeddedCoverOwner(track,cat([row]),[{...lib,mediaType:'movies'}])).toBeNull()
    expect(exactEmbeddedCoverOwner(track,cat([row]),[{...lib,folders:[]}])).toBeNull()
    expect(exactEmbeddedCoverOwner(track,cat([row]),[lib,{...lib}])).toBeNull()
    expect(exactEmbeddedCoverOwner(track,cat([{...row,format:'wav'}]),[lib])).toBeNull()
    expect(exactEmbeddedCoverOwner(track,cat([{...row,embeddedCoverSha256:undefined}]),[lib])).toBeNull()
    expect(exactEmbeddedCoverOwner(track,cat([{...row,embeddedCoverSha256:'../wrong'}]),[lib])).toBeNull()
  })
})
