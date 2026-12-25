// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest'
import {
  formatMacInput,
  isValidMacAddress,
  loadSavedStalkerPortals,
  saveStalkerPortal,
  removeSavedStalkerPortal,
  mapStalkerToKinoraChannels,
  mapStalkerVodToItems,
  stalkerToPlaylistReport,
  mapStalkerEpgToProgrammes,
  buildStalkerCatchupRequest,
  buildStalkerCatchupUrl,
  loadStalkerVodItems, findStalkerVodItem, isCurrentStalkerArtwork, isExactStalkerPoster, isExactStalkerLogo, isCurrentStalkerVodEntry, currentStalkerVodEntry, currentStalkerChannelAuthority, isStalkerChannel, publishOwnedStalkerVod, retireOwnedStalkerVod, retainOwnedStalkerSources, ownedStalkerReport,
  type SavedStalkerPortal,
  type StalkerEpgProgramme,
} from './stalker'
import { selectFeaturedSlides } from './featuredSelection'
import type { Channel } from '../data/types'
import type { OwnedStalkerSourceReceipt, StalkerCatalogue } from './native'

describe('stalker library', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('isolates exact same-raw-ID owner publications, rejects stale handovers and quarantines historical raw rows',()=>{
    localStorage.setItem('kinora.stalker.vod.v1',JSON.stringify([{id:'stalker-vod-7',name:'Legacy',cmd:'old-command',streamUrl:'stalker-vod://old-command'}]))
    const receipt=(id:string,publication:number):OwnedStalkerSourceReceipt=>({
      source:{id,name:id,origin:'url',url:'https://portal.example/c',label:'Stalker Portal',addedAt:1,lastSuccess:2,skipped:0,duplicates:0,
        channels:[{key:'stalker-live:7',tvgId:`stalker:${id}/7`,name:'Live',group:'Fixture',chno:1,broadcastRole:'channel'}]},
      catalogue:{ownerId:id,publication,name:id,genres:[{id:'g',title:'Fixture',alias:'Fixture'}],channels:[{id:'7',number:1,name:'Live',genreId:'g',hasLogo:true}],
        vod:[{id:'7',name:`VOD ${id}`,hasPoster:true,year:null,categoryId:null}]}
    })
    const a=receipt('pl-fixture-a',1),b=receipt('pl-fixture-b',2)
    try {
      expect(findStalkerVodItem('stalker-vod-7')).toBeUndefined()
      expect(publishOwnedStalkerVod(a)).toBe(true)
      expect(publishOwnedStalkerVod(b)).toBe(true)
      expect(loadStalkerVodItems().map(v=>v.id)).toEqual(['stalker-vod-pl-fixture-a.37','stalker-vod-pl-fixture-b.37'])
      expect(ownedStalkerReport(a).channels[0]).toMatchObject({streamUrl:'stalker-owned://pl-fixture-a/live/7?publication=1',broadcastRole:'channel'})
      expect(findStalkerVodItem('stalker-vod-pl-fixture-b.37')?.streamUrl).toBe('stalker-owned://pl-fixture-b/vod/7?publication=2')
      expect(publishOwnedStalkerVod(a)).toBe(false)
      const artA=findStalkerVodItem('stalker-vod-pl-fixture-a.37')?.poster
      const artB=findStalkerVodItem('stalker-vod-pl-fixture-b.37')?.poster
      expect(artA).toBe('stalker-art://pl-fixture-a/1/poster/7')
      expect(artB).toBe('stalker-art://pl-fixture-b/2/poster/7')
      expect(isCurrentStalkerArtwork(artA!)).toBe(true)
      const rowA=findStalkerVodItem('stalker-vod-pl-fixture-a.37')!
      const rowB=findStalkerVodItem('stalker-vod-pl-fixture-b.37')!
      const refA='movie:stalker:'+rowA.id
      expect(isExactStalkerPoster(refA,artA!)).toBe(true)
      expect(isExactStalkerPoster(refA,artB!)).toBe(false)
      expect(isExactStalkerPoster(undefined,artA!)).toBe(false)
      const logoA=ownedStalkerReport(a).channels[0]!
      const logoB=ownedStalkerReport(b).channels[0]!
      const channel:Channel={id:'pl-fixture-a~stalker-live_3a_7',sourceId:a.source.id,tvgId:logoA.tvgId,name:'Live A',number:1,group:'Fixture',categories:[],streamUrl:logoA.streamUrl,logoUrl:logoA.logo!,hd:false,mark:{text:'A',tone:'#123'}}
      expect(isExactStalkerLogo(channel)).toBe(true)
      expect(isExactStalkerLogo({...channel,logoUrl:logoB.logo!})).toBe(false)
      expect(isExactStalkerLogo({...channel,streamUrl:logoB.streamUrl})).toBe(false)
      expect(isExactStalkerLogo({...channel,logoUrl:artA!})).toBe(false)
      expect(isExactStalkerPoster(refA,logoA.logo!)).toBe(false)
      const slides=selectFeaturedSlides({now:0,demoTitles:false,stalkerVodItems:[rowA,rowB]})
      expect(slides[0]).toMatchObject({ref:refA,posterUrl:artA,title:rowA.name,primaryAction:{kind:'movie',to:'/watch/'+encodeURIComponent(refA)}})
      expect(slides[0]?.backdropUrl).toBeUndefined()
      expect(selectFeaturedSlides({now:0,demoTitles:false,isKidsMode:true,stalkerVodItems:[rowA]}).some(s=>s.ref===refA)).toBe(false)
      expect(currentStalkerVodEntry({...rowA,poster:artB!,year:2001})).toBe(rowA)
      expect(isCurrentStalkerVodEntry({...rowA,streamUrl:rowB.streamUrl})).toBe(false)
      expect(isExactStalkerLogo({...channel,id:'pl-fixture-a~stalker-live_3a_8'})).toBe(false)
      expect(isExactStalkerLogo({...channel,logoUrl:'https://example.invalid/wrong.png'})).toBe(false)
      expect(isExactStalkerLogo({...channel,logoUrl:'data:image/png;base64,AAAA'})).toBe(false)
      expect(isStalkerChannel({...channel,streamUrl:'https://example.invalid/wrong.m3u8'})).toBe(true)
      expect(currentStalkerChannelAuthority({...channel,tvgId:'secondary-alias'})?.tvgId).toBe(logoA.tvgId)

      retireOwnedStalkerVod(a.source.id)
      expect(isCurrentStalkerArtwork(artA!)).toBe(false)
      expect(isExactStalkerLogo(channel)).toBe(false)
      expect(isExactStalkerPoster(refA,artA!)).toBe(false)
      expect(selectFeaturedSlides({now:0,demoTitles:false,stalkerVodItems:[rowA,rowB]})[0]?.posterUrl).toBe(artB)

      expect(isCurrentStalkerArtwork(artB!)).toBe(true)
      expect(publishOwnedStalkerVod(a)).toBe(false)
      expect(loadStalkerVodItems().map(v=>v.id)).toEqual(['stalker-vod-pl-fixture-b.37'])
      expect(publishOwnedStalkerVod(receipt(a.source.id,3))).toBe(true)
      retainOwnedStalkerSources([b.source.id])
      expect(findStalkerVodItem('stalker-vod-pl-fixture-a.37')).toBeUndefined()
      expect(localStorage.getItem('kinora.stalker.vod.v1')).toContain('old-command')
    } finally {retainOwnedStalkerSources([])}
  })

  describe('formatMacInput', () => {
    it('formats unpunctuated hex input into colon-separated bytes', () => {
      expect(formatMacInput('001a79abcdef')).toBe('00:1A:79:AB:CD:EF')
    })

    it('ignores non-hex characters and truncates to 12 hex digits', () => {
      expect(formatMacInput('00-1A-79-XX-99-88-77-extra')).toBe('00:1A:79:99:88:77')
    })

    it('formats partial input cleanly as user types', () => {
      expect(formatMacInput('001')).toBe('00:1')
      expect(formatMacInput('001a')).toBe('00:1A')
      expect(formatMacInput('001a7')).toBe('00:1A:7')
    })
  })

  describe('isValidMacAddress', () => {
    it('accepts standard colon-separated MAC addresses', () => {
      expect(isValidMacAddress('00:1A:79:00:11:22')).toBe(true)
      expect(isValidMacAddress('AA:BB:CC:DD:EE:FF')).toBe(true)
    })

    it('rejects malformed, short, or invalid addresses', () => {
      expect(isValidMacAddress('00:1A:79:00:11')).toBe(false)
      expect(isValidMacAddress('00:1A:79:00:11:ZZ')).toBe(false)
      expect(isValidMacAddress('not-a-mac')).toBe(false)
      expect(isValidMacAddress('')).toBe(false)
    })
  })

  describe('portal storage', () => {
    it('saves and loads stalker portals from local storage', () => {
      const portal: SavedStalkerPortal = {
        id: 'portal-1',
        portalUrl: 'http://portal.example.com/c',
        mac: '00:1A:79:12:34:56',
        label: 'My MAG Server',
        channelCount: 150,
      }

      saveStalkerPortal(portal)
      const loaded = loadSavedStalkerPortals()
      expect(loaded).toHaveLength(1)
      expect(loaded[0]?.id).toBe('portal-1')
      expect(loaded[0]?.mac).toBe('00:1A:79:12:34:56')
      expect(loaded[0]?.channelCount).toBe(150)
    })

    it('updates existing portal by ID or URL/MAC match', () => {
      const portal1: SavedStalkerPortal = {
        id: 'portal-1',
        portalUrl: 'http://portal.example.com/c',
        mac: '00:1A:79:12:34:56',
        channelCount: 50,
      }
      saveStalkerPortal(portal1)

      const portal1Updated: SavedStalkerPortal = {
        id: 'portal-1',
        portalUrl: 'http://portal.example.com/c',
        mac: '00:1A:79:12:34:56',
        channelCount: 120,
      }
      saveStalkerPortal(portal1Updated)

      const loaded = loadSavedStalkerPortals()
      expect(loaded).toHaveLength(1)
      expect(loaded[0]?.channelCount).toBe(120)
    })

    it('removes saved portal cleanly', () => {
      saveStalkerPortal({
        id: 'portal-1',
        portalUrl: 'http://portal1.example.com',
        mac: '00:1A:79:11:11:11',
      })
      saveStalkerPortal({
        id: 'portal-2',
        portalUrl: 'http://portal2.example.com',
        mac: '00:1A:79:22:22:22',
      })

      expect(loadSavedStalkerPortals()).toHaveLength(2)
      removeSavedStalkerPortal('portal-1')

      const remaining = loadSavedStalkerPortals()
      expect(remaining).toHaveLength(1)
      expect(remaining[0]?.id).toBe('portal-2')
    })
  })

  describe('catalogue mapping', () => {
    const mockCatalogue: StalkerCatalogue = {
      portalUrl: 'http://portal.example.com/server/load.php',
      mac: '00:1A:79:12:34:56',
      profile: {
        mac: '00:1A:79:12:34:56',
        name: 'Test Profile',
        status: 'Active',
        expDate: '2027-12-31',
        phone: null,
      },
      genres: [
        { id: '1', title: 'News', alias: 'news' },
        { id: '2', title: 'Sports', alias: 'sports' },
      ],
      channels: [
        {
          id: '101',
          number: 1,
          name: 'BBC World News',
          cmd: 'ffmpeg http://stream.example.com/live/bbc.m3u8',
          logo: 'http://logos.example.com/bbc.png',
          genreId: '1',
        },
        {
          id: '102',
          number: 2,
          name: 'Sky Sports',
          cmd: 'auto /media/sky.ts',
          logo: null,
          genreId: '2',
        },
      ],
      vod: [
        {
          id: '501',
          name: 'Inception',
          cmd: 'ffrt http://stream.example.com/vod/inception.mp4',
          poster: 'http://posters.example.com/inception.jpg',
          year: '2010',
          categoryId: '10',
        },
      ],
    }

    it('does not manufacture HD from embedded letters in a channel name', () => {
      const catalogue = { ...mockCatalogue, channels: mockCatalogue.channels.map((channel,index) => ({
        ...channel, name: index === 0 ? 'Childhood HD' : 'Childhd Network',
      })) }
      const channels = mapStalkerToKinoraChannels(catalogue)
      expect(channels.map(channel => channel.hd)).toEqual([true,false])
    })

    it('maps stalker channels to Kinora channels with stalker:// stream scheme', () => {
      const channels = mapStalkerToKinoraChannels(mockCatalogue)
      expect(channels).toHaveLength(2)

      const bbc = channels[0]
      expect(bbc?.id).toBe('stalker-101')
      expect(bbc?.name).toBe('BBC World News')
      expect(bbc?.number).toBe(1)
      expect(bbc?.group).toBe('News')
      expect(bbc?.categories).toEqual(['News'])
      expect(bbc?.streamUrl).toBe('stalker://ffmpeg%20http%3A%2F%2Fstream.example.com%2Flive%2Fbbc.m3u8')
      expect(bbc?.logoUrl).toBe('http://logos.example.com/bbc.png')

      const sky = channels[1]
      expect(sky?.id).toBe('stalker-102')
      expect(sky?.name).toBe('Sky Sports')
      expect(sky?.number).toBe(2)
      expect(sky?.group).toBe('Sports')
      expect(sky?.streamUrl).toBe('stalker://auto%20%2Fmedia%2Fsky.ts')
    })

    it('converts stalker catalogue into a valid PlaylistReport', () => {
      const report = stalkerToPlaylistReport(mockCatalogue)
      expect(report.channels).toHaveLength(2)
      expect(report.channels[0]?.name).toBe('BBC World News')
      expect(report.channels[0]?.group).toBe('News')
      expect(report.channels[0]?.streamUrl).toBe('stalker://ffmpeg%20http%3A%2F%2Fstream.example.com%2Flive%2Fbbc.m3u8')
    })

    it('maps stalker vod items to normalized playable movie items', () => {
      const vodItems = mapStalkerVodToItems(mockCatalogue)
      expect(vodItems).toHaveLength(1)

      const inception = vodItems[0]
      expect(inception?.id).toBe('stalker-vod-501')
      expect(inception?.name).toBe('Inception')
      expect(inception?.year).toBe(2010)
      expect(inception?.streamUrl).toBe('stalker-vod://ffrt%20http%3A%2F%2Fstream.example.com%2Fvod%2Finception.mp4')
      expect(inception?.poster).toBe('http://posters.example.com/inception.jpg')
    })

    it('maps stalker epg records to Kinora programme format', () => {
      const epg: StalkerEpgProgramme[] = [
        {
          id: '1',
          channelId: 'stalker-101',
          name: 'Global News at 8',
          time: '2026-11-24 20:00:00',
          timeTo: '2026-11-24 21:00:00',
          duration: 3600,
          desc: 'Main evening news bulletin',
        },
      ]

      const progs = mapStalkerEpgToProgrammes(epg, 'stalker-101')
      expect(progs).toHaveLength(1)
      expect(progs[0]?.title).toBe('Global News at 8')
      expect(progs[0]?.channelId).toBe('stalker-101')
      expect(progs[0]?.desc).toBe('Main evening news bulletin')
      expect(progs[0]?.start).toBe(1795550400000)
      expect(progs[0]?.stop).toBe(1795554000000)
    })

    it('preserves explicit time offsets and rejects malformed or reversed schedules', () => {
      const common = {
        id: 'offset', channelId: 'stalker-101', name: 'Offset News', duration: 3600,
      }
      const programmes = mapStalkerEpgToProgrammes([
        { ...common, time: '2026-11-24 20:00:00+02:00', timeTo: '2026-11-24 21:00:00+02:00' },
        { ...common, id: 'invalid', time: 'not-a-date', timeTo: '2026-11-24 21:00:00' },
        { ...common, id: 'reversed', time: '2026-11-24 21:00:00', timeTo: '2026-11-24 20:00:00' },
      ], 'stalker-101')

      expect(programmes).toHaveLength(1)
      expect(programmes[0]?.start).toBe(Date.parse('2026-11-24T18:00:00Z'))
      expect(programmes[0]?.stop).toBe(Date.parse('2026-11-24T19:00:00Z'))
    })

    it('builds catchup request descriptors and routed stalker-catchup URLs accurately', () => {
      const req = buildStalkerCatchupRequest('ffmpeg http://stream.example/live.m3u8', 1732478400, 3600)
      expect(req.cmd).toBe('ffmpeg http://stream.example/live.m3u8')
      expect(req.start).toBe(1732478400)
      expect(req.duration).toBe(3600)

      const url = buildStalkerCatchupUrl('ffmpeg http://stream.example/live.m3u8', 1732478400, 3600)
      expect(url.startsWith('stalker-catchup://archive?')).toBe(true)
      expect(url).toContain('start=1732478400')
      expect(url).toContain('dur=3600')
    })
  })
})
