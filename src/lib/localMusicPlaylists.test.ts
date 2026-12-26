import { describe, expect, it } from 'vitest'
import { playlistName, readLocalMusicPlaylists, readLocalMusicPlaylistSnapshot, saveLocalMusicPlaylistSnapshot, localMusicPlaylistStorageKey, reorderPlaylistTracks, writeLocalMusicPlaylists } from './localMusicPlaylists'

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

  it('checks exact raw preimage, refuses retirement before mutation and never rolls back a foreign readback',()=>{
    const storage=fakeStorage()
    const key=localMusicPlaylistStorageKey('owner')
    const original=[{id:'lp_owned',name:'Original',trackIds:['la_1']}]
    const proposed=[{...original[0]!,name:'Proposed'}]
    storage.setItem(key,JSON.stringify(original))
    const snapshot=readLocalMusicPlaylistSnapshot(storage,'owner')
    const foreign=JSON.stringify([{...original[0]!,name:'Peer'}])
    storage.setItem(key,foreign)
    expect(saveLocalMusicPlaylistSnapshot(storage,'owner',snapshot,proposed,()=>true)).toEqual({status:'stale'})
    expect(storage.getItem(key)).toBe(foreign)
    storage.setItem(key,snapshot.raw!)
    let current=true
    const reentrant={...storage,getItem:(key:string)=>{const raw=storage.getItem(key);current=false;return raw}}
    expect(saveLocalMusicPlaylistSnapshot(reentrant,'owner',snapshot,proposed,()=>current)).toEqual({status:'retired'})
    expect(storage.getItem(key)).toBe(snapshot.raw)
    let catalogueReady=true
    const retiredCatalogue={...storage,getItem:(key:string)=>{const raw=storage.getItem(key);catalogueReady=false;return raw}}
    expect(saveLocalMusicPlaylistSnapshot(retiredCatalogue,'owner',snapshot,proposed,()=>true,()=>catalogueReady)).toEqual({status:'retired'})
    expect(storage.getItem(key)).toBe(snapshot.raw)
    let writes=0
    const replaced={...storage,setItem:(key:string,raw:string)=>{writes++;storage.setItem(key,raw);storage.setItem(key,foreign)}}
    expect(saveLocalMusicPlaylistSnapshot(replaced,'owner',snapshot,proposed,()=>true)).toEqual({status:'unconfirmed'})
    expect(writes).toBe(1)
    expect(storage.getItem(key)).toBe(foreign)
    const fresh=readLocalMusicPlaylistSnapshot(storage,'owner')
    expect(saveLocalMusicPlaylistSnapshot(storage,'owner',fresh,proposed,()=>true)).toEqual({status:'saved',snapshot:{raw:JSON.stringify(proposed),lists:proposed}})
  })

  it('reorders valid members without mutating or dropping entries', () => {
    const ids = ['la_1', 'la_2', 'la_3']
    expect(reorderPlaylistTracks(ids, 2, -1)).toEqual(['la_1', 'la_3', 'la_2'])
    expect(reorderPlaylistTracks(ids, 0, -1)).toEqual(ids)
    expect(reorderPlaylistTracks(ids, 3, -1)).toEqual(ids)
    expect(ids).toEqual(['la_1', 'la_2', 'la_3'])
  })
})
