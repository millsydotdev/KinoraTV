import { describe, expect, it } from 'vitest'
import { DISCOVERED_RESOURCES } from '../data/discoveredResources'
import { resourceCardArtworkUrl } from './resourceArtwork'
import { selectFeaturedSlides } from './featuredSelection'

const get = (id: string) => DISCOVERED_RESOURCES.find(r => r.id === id)!

describe('external resource artwork integrity', () => {
  it('rejects old imported authored assets, even encoded, while retaining an explicitly supplied HTTPS source card image', () => {
    const archive = get('res-mov-prelinger-archives')
    for (const artworkUrl of ['/art/copper-saints.jpg','art/understudies.jpg','/%61rt/northbound.jpg','/onboarding/low-orbit.jpg']) {
      expect(resourceCardArtworkUrl({...archive,artworkUrl})).toBeUndefined()
    }
    const feed = get('res-pod-radiolab')
    expect(resourceCardArtworkUrl(feed)).toBe(feed.artworkUrl)
  })
  it('never promotes a directory source cover, logo or legacy sample illustration to a movie hero still', () => {
    const feed = get('res-pod-radiolab')
    const archive = {...get('res-mov-prelinger-archives'),artworkUrl:'/art/copper-saints.jpg'}
    for (const source of [feed,archive]) {
      const slides = selectFeaturedSlides({now:0,demoTitles:false,demoMovies:[],demoSeries:[],mediaLibrary:[source]})
      expect(slides[0]).toMatchObject({kind:'media',ref:'media:'+source.id})
      expect(slides[0]?.art).toBeUndefined()
      expect(slides[0]?.backdropUrl).toBeUndefined()
      expect(slides[0]?.logoUrl).toBeUndefined()
    }
  })
})
