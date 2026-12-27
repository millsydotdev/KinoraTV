import { describe, expect, it } from 'vitest'
import { extractReleaseYear, extractEditionTag, getMediaContentIdentity, getMediaDedupeKey, normalizeTitleForDedupe } from './mediaContentIdentity'

describe('media content identity', () => {
  it('normalizes titles and respects explicit years', () => {
    expect(normalizeTitleForDedupe('A Film!')).toBe('afilm')
    expect(extractReleaseYear('Film 1999', 2020)).toBe('2020')
    expect(extractReleaseYear('Film 1999')).toBe('1999')
    expect(extractReleaseYear('Film')).toBeUndefined()
  })
  it('keeps editions and episodes distinct under canonical identity', () => {
    expect(extractEditionTag('Film Extended Cut')).toBe('extendedcut')
    expect(getMediaContentIdentity({title:'Film Extended Cut',canonicalId:'TMDB:1',season:2,episode:3})).toBe('canon:tmdb:1:s2e3:extendedcut')
  })
  it('keeps release years and kinds distinct in fallback keys', () => {
    expect(getMediaDedupeKey('Film', 1999, 'movie')).toBe('movie:film_1999')
    expect(getMediaDedupeKey('Film', 2000, 'movie')).not.toBe(getMediaDedupeKey('Film', 1999, 'movie'))
    expect(getMediaDedupeKey('Film', 1999, 'series')).not.toBe(getMediaDedupeKey('Film', 1999, 'movie'))
    expect(getMediaContentIdentity({title:'  '})).toBe('')
  })
})
