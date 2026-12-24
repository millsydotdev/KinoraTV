import { describe, expect, it, vi } from 'vitest'
import { exactProgrammeEnrichment } from './programmeArtworkIdentity'
import { saveMetadataConfig,DEFAULT_METADATA_CONFIG } from '../data/metadataProviders'
import * as metadata from '../data/metadataProviders'
import { artworkEngine, type ArtworkRecord } from '../data/artworkEngine'
import type { Programme, Channel } from '../data/types'

const programme: Programme = { id: 'ch@2000', channelId: 'ch', title: 'Evening Documentary', start: 2000, stop: 3000, desc: '', category: '', episode: null, icon: null }
const channel = { id: 'ch', logoUrl: 'https://art.example/channel.png' } as Channel
const record: ArtworkRecord = {
  id: 'epg:ch@2000', contentId: 'epg:ch@2000', sourceIdentifier: 'ch', title: programme.title,
  artworkType: 'epg-programme-artwork', sourceUrl: 'https://art.example/current.jpg', sourceProvider: 'local',
  aspectRatio: '16:9', orientation: 'landscape', retrievalTime: 1, verificationStatus: 'verified', confidence: 1, cacheKey: 'test',
}
describe('programme artwork exact identity', () => {
  it('does not read provider configuration for repeated misses or exact local-only candidates', () => {
    const config = vi.spyOn(metadata, 'loadMetadataConfig')
    const get = vi.spyOn(artworkEngine, 'getArtwork')
    try {
      get.mockReturnValue(null)
      for (let i = 0; i < 245; i++) {
        expect(exactProgrammeEnrichment({ ...programme, id: `missing:${i}` }, channel)).toBeNull()
      }
      get.mockReturnValue(record)
      for (let i = 0; i < 245; i++) expect(exactProgrammeEnrichment(programme, channel)).toBe(record.sourceUrl)
      get.mockReturnValue({ ...record, sourceProvider: 'tmdb' })
      expect(exactProgrammeEnrichment(programme, channel)).toBeNull()
      get.mockReturnValue({ ...record, artworkType: 'series-backdrop' })
      expect(exactProgrammeEnrichment(programme, channel)).toBeNull()
      get.mockReturnValue({ ...record, sourceUrl: '  ' })
      expect(exactProgrammeEnrichment(programme, channel)).toBeNull()
      expect(config).not.toHaveBeenCalled()
    } finally { config.mockRestore(); get.mockRestore() }
  })
  it('withholds enrichment even for exact owner records when the title is generic', () => {
    const get = vi.spyOn(artworkEngine, 'getArtwork').mockReturnValue({ ...record, title: 'News' })
    try {
      expect(exactProgrammeEnrichment({ ...programme, title: 'News' }, channel)).toBeNull()
      expect(exactProgrammeEnrichment({ ...programme, title: ' weather ' }, channel)).toBeNull()
      expect(get).not.toHaveBeenCalled()
    } finally { get.mockRestore() }
  })
  it('does not promote external title metadata without authoritative independent exact-airing provenance in any preference mode',async()=>{
    const get=vi.spyOn(artworkEngine,'getArtwork')
    try{
      for(const preference of ['metadata-first','local-first','provider-first'] as const){
        await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,artworkSourcePreference:preference,tmdbEnabled:true,tmdbApiKey:'fixture-key',tvmazeEnabled:true,tvdbEnabled:true,tvdbApiKey:'fixture-key'})
        for(const provider of ['tmdb','tvmaze','tvdb','xmltv','xtream','embedded','curated','tv-logo','user-custom','media-server','stalker','fallback'] as const){
          get.mockReturnValue({...record,sourceProvider:provider})
          expect(exactProgrammeEnrichment(programme,channel)).toBeNull()
        }
        get.mockReturnValue({...record,verificationStatus:'cached'})
        expect(exactProgrammeEnrichment(programme,channel)).toBeNull()
        get.mockReturnValue({...record,id:'epg-programme-artwork:'+record.id})
        expect(exactProgrammeEnrichment(programme,channel)).toBe(record.sourceUrl)
      }
    }finally{get.mockRestore();await saveMetadataConfig(DEFAULT_METADATA_CONFIG)}
  })

  it('rejects an older same-channel and title record and a remapped XMLTV icon', () => {
    const get = vi.spyOn(artworkEngine, 'getArtwork')
    try {
      get.mockReturnValue({ ...record, id: 'epg:ch@1000', contentId: 'epg:ch@1000' })
      expect(exactProgrammeEnrichment(programme, channel)).toBeNull()
      expect(get).toHaveBeenCalledWith('epg:ch@2000', 'epg-programme-artwork')
      get.mockReturnValue({ ...record, sourceProvider: 'xmltv' })
      expect(exactProgrammeEnrichment(programme, channel)).toBeNull()
      get.mockReturnValue({ ...record, sourceIdentifier: 'other' })
      expect(exactProgrammeEnrichment(programme, channel)).toBeNull()
      get.mockReturnValue({ ...record, title: 'Other programme' })
      expect(exactProgrammeEnrichment(programme, channel)).toBeNull()
      get.mockReturnValue({ ...record, sourceUrl: channel.logoUrl! })
      expect(exactProgrammeEnrichment(programme, channel)).toBeNull()
      get.mockReturnValue(record)
      expect(exactProgrammeEnrichment(programme, channel)).toBe(record.sourceUrl)
    } finally { get.mockRestore() }
  })
})
