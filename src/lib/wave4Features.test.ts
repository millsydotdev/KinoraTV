import { describe, expect, it } from 'vitest'
import { computeAutoMatchProposals, normalizeMatchName } from '../components/EpgStatusModal'
import { findNextEpisodeFromRef, findNextMediaServerEpisode, registerMediaServerEpisodes } from '../data/refs'
import { computeRecommendations } from './recommendations'
import type { Channel } from '../data/types'

describe('Wave 4 feature helpers', () => {
  it('normalizes channel names and proposes high-confidence EPG auto-matches', () => {
    expect(normalizeMatchName('BBC One [UK] FHD')).toBe('bbcone')
    const channels: Channel[] = [
      {
        id: 'ch-1',
        number: 1,
        name: 'BBC One [UK] FHD',
        logoUrl: null,
        mark: { text: 'BO', tone: 'blue' },
        hd: true,
        sourceId: 'pl-1',
        tvgId: null,
        group: 'News',
        categories: ['News'],
        streamUrl: 'https://stream.example/1.m3u8',
      },
      {
        id: 'ch-2',
        number: 2,
        name: 'Unknown Mystery Feed',
        logoUrl: null,
        mark: { text: 'UM', tone: 'slate' },
        hd: false,
        sourceId: 'pl-1',
        tvgId: null,
        group: 'Other',
        categories: ['Other'],
        streamUrl: 'https://stream.example/2.m3u8',
      },
    ]
    const proposals = computeAutoMatchProposals(channels, [
      {
        guideId: 'gd-1',
        channels: [
          { id: 'bbc1.uk', name: 'BBC One HD' },
        ],
      },
    ])
    expect(proposals).toHaveLength(1)
    expect(proposals[0]).toMatchObject({
      channelId: 'ch-1',
      guideId: 'gd-1',
      guideChannelId: 'bbc1.uk',
    })
  })

  it('finds next sequential Media Server episode across seasons', () => {
    registerMediaServerEpisodes('srv-1', 'ser-1', [
      { id: 'ep-3', seriesId: 'ser-1', seasonId: 's2', seasonNumber: 2, episodeNumber: 1, name: 'S2 Premiere', streamUrl: 'https://ms.example/3.mp4' },
      { id: 'ep-1', seriesId: 'ser-1', seasonId: 's1', seasonNumber: 1, episodeNumber: 1, name: 'Pilot', streamUrl: 'https://ms.example/1.mp4' },
      { id: 'ep-2', seriesId: 'ser-1', seasonId: 's1', seasonNumber: 1, episodeNumber: 2, name: 'Second', streamUrl: 'https://ms.example/2.mp4' },
    ])
    expect(findNextMediaServerEpisode('srv-1', 'ser-1', 'ep-1')).toEqual({
      ref: 'episode:ms:srv-1:ser-1/ep-2',
      title: 'Second',
      code: 'S1E2',
    })
    expect(findNextMediaServerEpisode('srv-1', 'ser-1', 'ep-2')).toEqual({
      ref: 'episode:ms:srv-1:ser-1/ep-3',
      title: 'S2 Premiere',
      code: 'S2E1',
    })
    expect(findNextMediaServerEpisode('srv-1', 'ser-1', 'ep-3')).toBeUndefined()
    expect(findNextEpisodeFromRef('episode:ms:srv-1:ser-1/ep-2')).toEqual({
      ref: 'episode:ms:srv-1:ser-1/ep-3',
      title: 'S2 Premiere',
      code: 'S2E1',
    })
  })

  it('scores real Media Server and Stalker VOD items in recommendations even when demoTitles is off', () => {
    const res = computeRecommendations({
      ratings: { 'movie:ms:srv1:m1': 'strong-like' },
      history: [],
      favourites: ['movie:stalker:vod-9'],
      watchlist: [],
      hiddenItems: [],
      demoTitles: false,
      demoMovies: [],
      demoSeries: [],
      channels: [],
      xtreamMovies: [],
      xtreamSeries: [],
      mediaServerItems: [
        { serverId: 'srv1', id: 'm1', type: 'movie', title: 'Solaris', year: 1972, genres: ['Sci-Fi'], serverName: 'Home Jellyfin' },
      ],
      stalkerVod: [
        { id: 'vod-9', name: 'Stalker Feature', year: 2024, category: 'Drama' },
      ],
    })
    expect(res.recommendedForYou.map((i) => i.title)).toEqual(['Solaris', 'Stalker Feature'])
    expect(res.topInLibrary.length).toBe(2)
  })
})
