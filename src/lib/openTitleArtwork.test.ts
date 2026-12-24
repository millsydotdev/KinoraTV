import { describe, expect, it } from 'vitest'
import { verifiedOpenTitleArtwork, verifiedOpenTitlePoster } from './openTitleArtwork'
import { OPEN_MOVIES } from '../data/openCatalogue'
import { selectFeaturedSlides } from './featuredSelection'

describe('file-specific open title artwork', () => {
  const bunny = OPEN_MOVIES.find(m => m.id === 'big-buck-bunny')!
  it('binds the exact licensed poster to its own title, not a different title or URL variant', () => {
    expect(verifiedOpenTitlePoster('movie:big-buck-bunny',bunny.posterUrl)).toMatchObject({creator:'Blender Foundation',licence:'CC BY 3.0'})
    expect(verifiedOpenTitlePoster('movie:elephants-dream',bunny.posterUrl)).toBeUndefined()
    expect(verifiedOpenTitlePoster('movie:big-buck-bunny',bunny.posterUrl+'?different=1')).toBeUndefined()
    expect(verifiedOpenTitlePoster('movie:big-buck-bunny',bunny.backdropUrl)).toBeUndefined()
    expect(verifiedOpenTitleArtwork('movie:big-buck-bunny',bunny.backdropUrl)).toMatchObject({role:'backdrop',creator:'Blender Foundation',licence:'CC BY 3.0',sourceUrl:'https://commons.wikimedia.org/wiki/File:Bunny-bow.png'})
    expect(verifiedOpenTitleArtwork('movie:elephants-dream',bunny.backdropUrl)).toBeUndefined()
    expect(verifiedOpenTitlePoster('movie:big-buck-bunny',undefined)).toBeUndefined()
  })
  it('prioritises an admitted available open title with an exact separately admitted promotional landscape and poster', () => {
    const slides=selectFeaturedSlides({now:0,demoTitles:false,demoMovies:OPEN_MOVIES,demoSeries:[],channels:[]})
    expect(slides[0]).toMatchObject({ref:'movie:big-buck-bunny',posterUrl:bunny.posterUrl,backdropUrl:bunny.backdropUrl})
    expect(new Set(slides.map(s=>s.ref)).size).toBe(slides.length)
    const without=selectFeaturedSlides({now:0,demoTitles:false,demoMovies:OPEN_MOVIES.filter(m=>m!==bunny),demoSeries:[],channels:[]})
    expect(without.some(s=>s.ref==='movie:big-buck-bunny')).toBe(false)
  })
})
