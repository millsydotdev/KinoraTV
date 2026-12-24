import { describe, expect, it } from 'vitest'
import type { RemoteMediaItem } from './native'
import { findPairedArtworkRow,mapPairedXtreamCatalogue,mapPairedXtreamMedia,pairedArtworkIdentity,remoteXtreamArtOwner } from './pairedXtreamArtwork'
const h='a'.repeat(24),k='b'.repeat(24)
const row=(kind:'movie'|'series',sourceId:string):RemoteMediaItem=>({id:sourceId+':44',kind,sourceId,title:'Same title',genres:[],
 artworkKey:`${sourceId}:${kind}:44:poster:${h}`,backdropKey:`${sourceId}:${kind}:44:backdrop:${k}`})
describe('paired source-owned artwork wire',()=>{
 it('retains exact kind/source/item keys without inferring ownership from title or ID alone',()=>{
  const movie=row('movie','xt-one'),show=row('series','xt-one'),other=row('movie','xt-two')
  const identity=pairedArtworkIdentity('movie:xt:kinora-server:xt-one:44')!
  expect(findPairedArtworkRow([movie,show,other],identity,movie.backdropKey!)).toBe(movie)
  expect(findPairedArtworkRow([movie,show,other],identity,show.backdropKey!)).toBeNull()
  expect(findPairedArtworkRow([movie,show,other],identity,other.artworkKey!)).toBeNull()
  expect(findPairedArtworkRow([movie,movie],identity,movie.artworkKey!)).toBeNull()
  expect(mapPairedXtreamCatalogue([movie,movie,show,other]).map(r=>[r.kind,r.id])).toEqual([['series',show.id],['movie',other.id]])
  const local={...movie,kind:'local',id:'local-44'}
  expect(mapPairedXtreamMedia(local)).toMatchObject({kind:'movie',id:'local-44',artworkKey:'',backdropArtworkKey:undefined})
  expect(mapPairedXtreamCatalogue([movie,{...movie,kind:'local'},show]).map(r=>r.kind)).toEqual(['series'])
  expect(mapPairedXtreamMedia(movie)).toMatchObject({sourceId:'kinora-server',kind:'movie',artworkKey:movie.artworkKey,backdropArtworkKey:movie.backdropKey})
 })
 it('does not turn wrong source, kind, legacy bare alias or raw URL into art',()=>{
  const film=row('movie','xt-one')
  for(const malformed of [
   {...film,artworkKey:'xt-one:movie:44',backdropKey:'https://secret.example/asset.png'},
   {...film,artworkKey:row('series','xt-one').artworkKey,backdropKey:row('movie','xt-two').backdropKey},
   {...film,sourceId:'xt-two'},
   {...film,id:'xt-one:44\n'},
  ]){
   expect(mapPairedXtreamMedia(malformed)).toMatchObject({artworkKey:'',backdropArtworkKey:undefined})
  }
  expect(remoteXtreamArtOwner({...film,sourceId:'https://other.example'})).toBeNull()
  expect(pairedArtworkIdentity('movie:xt:kinora-server:xt-one:44\n')).toBeNull()
  expect(mapPairedXtreamMedia({...film,kind:'unknown'})).toBeNull()
 })
})
