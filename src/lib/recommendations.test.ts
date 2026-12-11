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
