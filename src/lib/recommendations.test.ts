import { describe, expect, it } from 'vitest'
import { curatedMovies } from '../data/catalog'
import type { DislikeFeedback, RatingValue } from '../state/userPreferences'
import { computeRecommendations } from './recommendations'

const ref = 'movie:low-orbit'
const feedback: Record<string, DislikeFeedback> = { [ref]: { reason: 'dont-recommend-similar', timestamp: 19 } }
const input = {
  history: [], favourites: [], watchlist: [], hiddenItems: [],
  demoTitles: true, demoMovies: curatedMovies.filter((movie) => ['low-orbit', 'glasshouse'].includes(movie.id)),
  demoSeries: [], channels: [], xtreamMovies: [], xtreamSeries: [],
}

describe('recommendations use the current rating', () => {
  it('still respects an explicit dislike and its active reason', () => {
    expect(computeRecommendations({ ...input, ratings: { [ref]: 'dislike' }, dislikeFeedback: feedback })
      .recommendedForYou.every((item) => item.ref !== ref)).toBe(true)
  })

  it.each<Record<string, RatingValue>>([
    {},
    { [ref]: 'strong-like' },
    { [ref]: 5 },
  ])('ignores an obsolete dislike reason after a changed or cleared rating', (ratings) => {
    const withOldReason = computeRecommendations({ ...input, ratings, dislikeFeedback: feedback })
    const withoutOldReason = computeRecommendations({ ...input, ratings })
    expect(withOldReason).toEqual(withoutOldReason)
    expect(withOldReason.recommendedForYou.some((item) => item.ref === ref)).toBe(true)
  })
})

it('keeps recommendation artwork tied to its source type and exact owner', () => {
  const { recommendedForYou } = computeRecommendations({
    ...input,
    ratings: {},
    demoTitles: false,
    demoMovies: [],
    mediaServerItems: [
      { serverId: 'north', id: 'same-film', type: 'movie', title: 'North Film', posterUrl: '/north/poster.png' },
      { serverId: 'south', id: 'same-film', type: 'movie', title: 'South Film' },
    ],
    xtreamMovies: [{ id: 'same-film', sourceId: 'xt-source', name: 'Provider Film', artworkKey: 'opaque-image-key', year: null, extension: 'mp4' }],
  })
  const find = (ref: string) => recommendedForYou.find(item => item.ref === ref)
  expect(find('movie:ms:north:same-film')).toMatchObject({
    sourceKind: 'media-server', art: '/north/poster.png', to: '/movies/ms%3Anorth%3Asame-film',
  })
  expect(find('movie:ms:south:same-film')).toMatchObject({
    sourceKind: 'media-server', art: '', to: '/movies/ms%3Asouth%3Asame-film',
  })
  const provider = find('movie:xt:xt-source:same-film')
  expect(provider).toMatchObject({ artworkKey: 'opaque-image-key', to: '/movies/xt%3Axt-source%3Asame-film' })
  expect(provider?.sourceKind).toBeUndefined()
})
