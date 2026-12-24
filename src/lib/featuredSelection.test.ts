import { describe, it, expect } from 'vitest'
import { selectFeaturedSlides, isValidProgrammeTitle, hasGenuineProgrammeArt, featuredLiveAction } from './featuredSelection'
import type { Channel, Programme, XtreamTitle, StreamVariant } from '../data/types'
import { movies, series } from '../data/catalog'
import { isTitleKidSafe } from './kidsMode'
import type { MediaResource } from '../data/personalLibrary'

describe('featuredSelection', () => {
  const dummyChannel = (id: string, name: string, group: string, tone = '#ff3344'): Channel => ({
    id,
    name,
    number: 1,
    group,
    categories: [group],
    streamUrl: `http://example.com/${id}.m3u8`,
    mark: { text: id.slice(0, 3).toUpperCase(), tone },
    logoUrl: null,
    hd: true,
    sourceId: 'src-1',
    tvgId: id,
  })

  const dummyProgramme = (
    id: string,
    title: string,
    start: number,
    stop: number,
    extra: Partial<Programme> = {},
  ): Programme => ({
    id,
    title,
    start,
    stop,
    channelId: 'ch',
    category: 'General',
    episode: null,
    desc: 'A programme description',
    ...extra,
  })

  describe('isValidProgrammeTitle & hasGenuineProgrammeArt', () => {
    it('rejects invalid or placeholder programme titles', () => {
      expect(isValidProgrammeTitle(undefined)).toBe(false)
      expect(isValidProgrammeTitle(dummyProgramme('1', '', 0, 100))).toBe(false)
      expect(isValidProgrammeTitle(dummyProgramme('2', '.Off Air', 0, 100))).toBe(false)
      expect(isValidProgrammeTitle(dummyProgramme('3', 'Programmes start at 06:00', 0, 100))).toBe(false)
      expect(isValidProgrammeTitle(dummyProgramme('4', 'BBC ONE - Close Down', 0, 100))).toBe(false)
      expect(isValidProgrammeTitle(dummyProgramme('5', 'Planet Earth III', 0, 100))).toBe(true)
    })

    it('detects genuine programme art correctly', () => {
      expect(hasGenuineProgrammeArt(undefined)).toBe(false)
      expect(hasGenuineProgrammeArt(dummyProgramme('1', 'Test', 0, 100))).toBe(false)
      expect(hasGenuineProgrammeArt(dummyProgramme('2', 'Test', 0, 100, { icon: 'https://art.com/1.jpg' }))).toBe(true)
      expect(hasGenuineProgrammeArt(dummyProgramme('3', 'Test', 0, 100, { art: '/art/custom.jpg' }))).toBe(true)
    })
  })

  describe('selectFeaturedSlides in demo / sample mode', () => {
    it('returns 4 deterministic slides with Low Orbit first', () => {
      const slides = selectFeaturedSlides({
        now: 1000000,
        demoTitles: true,
      })
      expect(slides.length).toBe(4)
      expect(slides[0]?.id).toBe('low-orbit')
      expect(slides[0]?.kind).toBe('movie')
      expect(slides[0]?.kicker).toBe('FEATURED MOVIE')
      expect(slides[1]?.id).toBe('ninth-ward')
      expect(slides[1]?.kind).toBe('series')
      expect(slides[1]?.kicker).toBe('FEATURED SERIES')
      expect(slides[0]?.art).toBe('/art/low-orbit.jpg')
      expect(slides[0]?.backdropUrl).toBeUndefined()
    })

    it('filters for kid safe content when isKidsMode is true', () => {
      const slides = selectFeaturedSlides({
        now: 1000000,
        demoTitles: true,
        isKidsMode: true,
      })
      expect(slides.length).toBeGreaterThan(0)
      for (const slide of slides) {
        const title = [...movies, ...series].find((title) => title.id === slide.id && title.kind === slide.kind)
        expect(title).toBeDefined()
        expect(isTitleKidSafe(title!)).toBe(true)
      }
    })
  })

  describe('selectFeaturedSlides in real user mode', () => {
    const now = 1700000000
    const channelA = dummyChannel('ch-news', 'BBC News', 'News')
    const channelB = dummyChannel('ch-drama', 'BBC One', 'General')
    const channelC = dummyChannel('ch-doc', 'BBC Four', 'Documentaries')

    it('offers exact details for every metadata-only open title, never a player route', () => {
      const slides = selectFeaturedSlides({now,demoTitles:false})
      expect(slides).toHaveLength(3)
      for (const slide of slides) {
        expect(slide.kind).toBe('movie')
        expect(slide.primaryAction).toEqual({kind:'title',to:slide.to})
        expect(slide.to).toBe('/movies/'+slide.id)
      }
    })

    it('keeps sample intent details-only and no-source fallback schedule-only', () => {
      const slides = selectFeaturedSlides({now,demoTitles:true})
      for (const slide of slides) expect(slide.primaryAction).toEqual({kind:'title',to:slide.to})
      expect(featuredLiveAction()).toEqual({kind:'schedule',to:'/live'})
      expect(featuredLiveAction(channelA,undefined,true)).toEqual({kind:'schedule',to:'/live?focusChannel=ch-news'})
    })

    it('distinguishes live exact route from cached channels and lone catalogue IDs', () => {
      const cached={...channelA,id:'cached:name + one',streamUrl:null,xtreamStreamId:'unresolved-id'}
      const slides = selectFeaturedSlides({now,demoTitles:false,channels:[cached]})
      expect(slides[0]?.primaryAction).toEqual({kind:'schedule',to:'/live?focusChannel='+encodeURIComponent(cached.id)})
      expect(featuredLiveAction(channelA)).toEqual({kind:'live',to:'/live?channel=ch-news'})
      expect(featuredLiveAction({...channelA,sourceId:null})).toEqual({kind:'schedule',to:'/live?focusChannel=ch-news'})
      expect(featuredLiveAction({...channelA,streamUrl:'  '})).toEqual({kind:'schedule',to:'/live?focusChannel=ch-news'})
    })

    it('honours the actual preferred stream, not a stale direct stream or available sibling', () => {
      const unavailable: StreamVariant = {id:'offline',channelId:channelA.id,sourceId:'src-1',sourceName:'Primary',name:'Primary',streamUrl:null}
      const available: StreamVariant = {...unavailable,id:'ready',sourceId:'src-2',sourceName:'Second',streamUrl:'https://example.invalid/live.m3u8'}
      const merged={...channelA,streamOptions:[unavailable,available]}
      expect(featuredLiveAction(merged,unavailable).kind).toBe('schedule')
      expect(featuredLiveAction(merged,available).kind).toBe('live')
      expect(featuredLiveAction(merged).kind).toBe('schedule')
      expect(featuredLiveAction(merged,available,true).kind).toBe('schedule')
    })

    it('keeps owned provider poster and typed landscape backdrop independent in Home', () => {
      const movie: XtreamTitle = {id:'7',name:'Owned Film',categoryId:null,year:2024,plot:null,sourceId:'xt-fixture',kind:'movie',extension:'webm',artworkKey:'xt-fixture:movie:7',backdropArtworkKey:'xt-fixture:movie:7:backdrop:0123456789abcdef01234567'}
      const show: XtreamTitle = {...movie,name:'Owned Series',kind:'series',artworkKey:'xt-fixture:series:7',backdropArtworkKey:'xt-fixture:series:7:backdrop:0123456789abcdef01234567'}
      expect(selectFeaturedSlides({now,demoTitles:false,xtreamCatalogue:{movies:[movie],series:[]}})[0]).toMatchObject({ref:'movie:xt:xt-fixture:7',artworkKey:movie.artworkKey,backdropArtworkKey:movie.backdropArtworkKey,primaryAction:{kind:'title',to:'/movies/xt%3Axt-fixture%3A7'}})
      expect(selectFeaturedSlides({now,demoTitles:false,xtreamCatalogue:{movies:[],series:[show]}})[0]).toMatchObject({ref:'series:xt:xt-fixture:7',artworkKey:show.artworkKey,backdropArtworkKey:show.backdropArtworkKey,primaryAction:{kind:'title',to:'/series/xt%3Axt-fixture%3A7'}})
    })

    it('bounds Home programme lookups to its first 100 live channels', () => {
      const manyChannels = Array.from({ length: 101 }, (_, i) => dummyChannel(`ch-${i}`, `Channel ${i}`, `Group ${i}`))
      let lookups = 0
      selectFeaturedSlides({
        now,
        demoTitles: false,
        channels: manyChannels,
        programmeAt: () => { lookups++; return undefined },
      })
      expect(lookups).toBe(100)
    })

    it('rejects expired programmes that ended before now', () => {
      const expiredProgramme = dummyProgramme(
        'p-expired',
        'Morning Breakfast',
        now - 7200,
        now - 60,
        {
          desc: 'Expired morning show',
          icon: 'https://example.com/expired.jpg',
        },
      )

      const activeProgramme = dummyProgramme(
        'p-active',
        'Afternoon Live',
        now - 1800,
        now + 1800,
        {
          desc: 'Actively broadcasting now',
          icon: 'https://example.com/active.jpg',
        },
      )

      const programmeAt = (c: Channel) => {
        if (c.id === 'ch-news') return expiredProgramme
        if (c.id === 'ch-drama') return activeProgramme
        return undefined
      }

      const slides = selectFeaturedSlides({
        now,
        demoTitles: false,
        channels: [channelA, channelB],
        programmeAt,
      })

      // Active programme should be preferred as top slide with genuine details
      expect(slides.length).toBe(2)
      expect(slides[0]?.title).toBe('Afternoon Live')
      expect(slides[0]?.id).toBe('ch-drama')
      // Channel A has expired programme, so it falls back to channel title, not expired programme title
      expect(slides[1]?.title).toBe('BBC News')
    })

    it('scores candidates by genuine artwork, favourites, description, and remaining time', () => {
      const progWithoutArt = dummyProgramme(
        'p1',
        'Low Score Programme',
        now - 300,
        now + 600,
        { desc: 'Brief' },
      )

      const progWithAllBonus = dummyProgramme(
        'p2',
        'High Score Blockbuster',
        now - 600,
        now + 3600,
        {
          desc: 'An epic documentary exploring the outer solar system with stunning imagery.',
          icon: 'https://example.com/art.jpg',
        },
      )

      const programmeAt = (c: Channel) => {
        if (c.id === 'ch-drama') return progWithoutArt
        if (c.id === 'ch-doc') return progWithAllBonus
        return undefined
      }

      const slides = selectFeaturedSlides({
        now,
        demoTitles: false,
        channels: [channelA, channelB, channelC],
        programmeAt,
        favourites: ['channel:ch-doc'],
      })

      expect(slides[0]?.id).toBe('ch-doc')
      expect(slides[0]?.title).toBe('High Score Blockbuster')
    })

    it('enforces category diversity and channel uniqueness', () => {
      const channels = [
        dummyChannel('ch-news-1', 'News Channel 1', 'News'),
        dummyChannel('ch-news-2', 'News Channel 2', 'News'),
        dummyChannel('ch-drama-1', 'Drama 1', 'General'),
        dummyChannel('ch-sports-1', 'Sports 1', 'Sports'),
        dummyChannel('ch-doc-1', 'Doc 1', 'Documentaries'),
      ]

      const programmeAt = (c: Channel) =>
        dummyProgramme(`p-${c.id}`, `Live Show on ${c.name}`, now - 1000, now + 2000, {
          desc: `High definition broadcast on ${c.name}`,
          icon: `https://example.com/${c.id}.jpg`,
        })

      const slides = selectFeaturedSlides({
        now,
        demoTitles: false,
        channels,
        programmeAt,
      })

      // Should pick at most 1 item per channel
      const channelIds = slides.map((s) => s.id)
      const uniqueChannelIds = new Set(channelIds)
      expect(channelIds.length).toBe(uniqueChannelIds.size)

      // Top 4 slides should include different categories
      const categories = slides.map((s) => s.genres?.[0])
      expect(categories).toContain('News')
      expect(categories).toContain('General')
      expect(categories).toContain('Sports')
      expect(categories).toContain('Documentaries')
    })

    it('prioritizes on-demand movie/series when available from Xtream catalogue', () => {
      const movie: XtreamTitle = {
        id: '101',
        sourceId: 'src-1',
        name: 'Interstellar Voyage',
        year: 2024,
        artworkKey: 'art-voyage',
        extension: 'mp4',
        plot: 'A deep space exploration mission through an anomalous wormhole.',
        kind: 'movie',
        categoryId: 'cat-1',
      }

      const xtreamCatalogue = {
        movies: [movie],
        series: [],
      }

      const slides = selectFeaturedSlides({
        now,
        demoTitles: false,
        channels: [channelA, channelB],
        xtreamCatalogue,
      })

      expect(slides[0]?.kind).toBe('movie')
      expect(slides[0]?.title).toBe('Interstellar Voyage')
      expect(slides[0]?.kicker).toBe('Featured movie')
    })

    it('includes cultural / documentary media resource from personal media library', () => {
      const mediaLibrary: MediaResource[] = [
        {
          id: 'res-nasa',
          name: 'NASA Live Deep Space Stream',
          category: 'nature-science',
          subcategory: 'space',
          provider: 'NASA',
          resourceType: 'stream',
          url: 'https://nasa.gov/live',
          playbackUrl: 'https://nasa.gov/live.m3u8',
          description: 'Live imagery from Earth orbit and interplanetary probes.',
          artworkUrl: 'https://example.com/nasa.jpg',
          dateDiscovered: '2024-01-01',
          lastVerified: '2024-01-01',
          verificationStatus: 'verified',
          provides: 'Live feed',
          tags: ['space', 'science', 'nasa'],
          supportedByKinora: true,
          discoveryUrl: 'https://nasa.gov',
        },
      ]

      const slides = selectFeaturedSlides({
        now,
        demoTitles: false,
        channels: [channelA, channelB],
        mediaLibrary,
      })

      const mediaSlide = slides.find((s) => s.kind === 'media')
      expect(mediaSlide).toBeDefined()
      expect(mediaSlide?.title).toBe('NASA Live Deep Space Stream')
      expect(mediaSlide?.kicker).toBe('FEATURED NATURE SCIENCE')
      expect(mediaSlide?.primaryAction).toEqual({kind:'source',to:'/library?resource=res-nasa'})
    })

    it('never features raw API or EPG schedule endpoints on the Home hero', () => {
      const apiResource: MediaResource = {
        id: 'res-epg-tvmaze-api',
        name: 'TVMaze Schedule & Programme API',
        category: 'epg',
        subcategory: 'schedule-apis',
        provider: 'TVMaze Community',
        resourceType: 'api',
        url: 'https://api.tvmaze.com/schedule',
        description: 'Open REST API providing schedule timetables in JSON format.',
        artworkUrl: 'https://static.tvmaze.com/images/tvm-header-logo.png',
        dateDiscovered: '2026-10-25',
        lastVerified: '2026-11-11',
        verificationStatus: 'verified',
        provides: 'JSON schedules',
        tags: ['api', 'tvmaze'],
        supportedByKinora: true,
        discoveryUrl: 'https://www.tvmaze.com/api',
      }

      const slides = selectFeaturedSlides({
        now,
        demoTitles: false,
        channels: [],
        mediaLibrary: [apiResource],
      })

      expect(slides.length).toBeGreaterThan(0)
      expect(slides.some((s) => s.id === 'res-epg-tvmaze-api')).toBe(false)
      expect(slides.every((s) => !s.primaryAction.to.startsWith('http'))).toBe(true)
    })
  })
})
