import { describe,expect,it,vi } from 'vitest'
import {artworkEngine,type ArtworkRecord} from './artworkEngine'

/** Count registry iteration rather than relying on cloud wall-clock timing.
 * Old getArtwork missed by scanning all records for every visible card. */
describe('exact programme artwork scalable registry lookup',()=>{
 it('indexes 245 distinct misses once and keeps exact key/fallback precedence after replacements',()=>{
  const registry=(artworkEngine as unknown as {registry:Map<string,ArtworkRecord>}).registry
  const iterate=vi.spyOn(registry,'values')
  const contentId='epg:scalability-owned@1000'
  const base:ArtworkRecord={
   id:'scalability-first',contentId,title:'Owned programme',sourceIdentifier:'scalability-owned',
   sourceUrl:'https://fixture.example/first.png',sourceProvider:'local',artworkType:'epg-programme-artwork',
   orientation:'landscape',aspectRatio:'16:9',retrievalTime:1,verificationStatus:'verified',confidence:1,cacheKey:'first',
  }
  try{
   for(let i=0;i<245;i++)expect(artworkEngine.getArtwork('epg:scalability-missing-'+i,'epg-programme-artwork')).toBeNull()
   expect(iterate.mock.calls.length).toBeLessThanOrEqual(1)
   artworkEngine.registerRecord(base)
   artworkEngine.registerRecord({...base,id:'scalability-second',sourceUrl:'https://fixture.example/second.png'})
   iterate.mockClear()
   expect(artworkEngine.getArtwork(contentId,'epg-programme-artwork')).toEqual(base)
   expect(iterate.mock.calls.length).toBe(1)
   for(let i=0;i<245;i++)expect(artworkEngine.getArtwork('epg:scalability-more-'+i,'epg-programme-artwork')).toBeNull()
   expect(iterate.mock.calls.length).toBe(1)
   // Changing the first insertion to a different owner must reveal second.
   const reassigned={...base,contentId:'epg:scalability-other@1000'}
   artworkEngine.registerRecord(reassigned)
   expect(artworkEngine.getArtwork(contentId,'epg-programme-artwork')?.id).toBe('scalability-second')
   expect(artworkEngine.getArtwork(reassigned.contentId,'epg-programme-artwork')).toEqual(reassigned)
   // Existing exact key and role-qualified key precedence remains unchanged.
   artworkEngine.registerRecord({...base,id:contentId,sourceUrl:'https://fixture.example/exact.png'})
   expect(artworkEngine.getArtwork(contentId,'epg-programme-artwork')?.sourceUrl).toContain('/exact.png')
   artworkEngine.registerRecord({...base,id:'epg-programme-artwork:'+contentId,sourceUrl:'https://fixture.example/direct.png'})
   expect(artworkEngine.getArtwork(contentId,'epg-programme-artwork')?.sourceUrl).toContain('/direct.png')
  }finally{iterate.mockRestore()}
 })
})
