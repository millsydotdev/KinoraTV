import { describe, expect, it, vi } from 'vitest'
import { curatedMovies, curatedSeries } from '../data/catalog'
import { OPEN_MOVIES, OPEN_SERIES } from '../data/openCatalogue'
import { resolve } from '../data/refs'
import { mediaServerManager, type MediaServerItem } from './mediaServer'
import { hasNonChildSourceClassification, isMediaServerItemKidSafe, isTitleKidSafe } from './kidsMode'
import { classificationDisplayLabel, displayClassificationForMediaServer, displayClassificationForTitle } from './titleClassification'

describe('title classification display provenance', () => {
  it('labels only authored sample certificates and leaves real open-catalogue policy intact', () => {
    const sample = curatedMovies.find(row => row.certificate === '15')!
    const sampleSeries = curatedSeries.find(row => row.certificate === '15')!
    expect(classificationDisplayLabel(displayClassificationForTitle(sample)!)).toBe('Sample content rating: 15')
    expect(classificationDisplayLabel(displayClassificationForTitle(sampleSeries)!, 'series')).toBe('Series sample content rating: 15')
    expect(displayClassificationForTitle({ titleClassification: { origin: 'authored-sample', value: '12A' } })).toBeNull()
    expect(isTitleKidSafe(sample)).toBe(false)
    expect(OPEN_MOVIES.length + OPEN_SERIES.length).toBeGreaterThan(0)
    for (const row of [...OPEN_MOVIES, ...OPEN_SERIES]) {
      expect(displayClassificationForTitle(row)).toBeNull()
      expect(Object.hasOwn(row, 'titleClassification')).toBe(false)
    }
    const unbound = { ...sample, titleClassification: undefined }
    expect(displayClassificationForTitle(unbound)).toBeNull()
    expect(isTitleKidSafe(unbound)).toBe(false)
  })

  it.each([
    ['MPA: PG-13', 'Source US MPA rating: PG-13'],
    ['MPAA: R', 'Source US MPA rating: R'],
    ['US TV Parental Guidelines: TV-14', 'Source US TV rating: TV-14'],
    ['TV Parental Guidelines: TV-Y7-FV', 'Source US TV rating: TV-Y7-FV'],
    ['PG-13', 'Source rating (territory/authority not reported): PG-13'],
    ['TV-14', 'Source rating (territory/authority not reported): TV-14'],
    ['15', 'Source rating (territory/authority not reported): 15'],
  ])('uses the explicit label for %s', (value, label) => {
    for (const sourceField of ['OfficialRating', 'contentRating'] as const) {
      expect(classificationDisplayLabel(displayClassificationForMediaServer({ value, sourceField })!)).toBe(label)
    }
  })

  it.each(['BBFC: 15', '12A', 'U', 'Unknown: 15', 'MPA: TV-14', 'US TV Parental Guidelines: PG-13', '8.7', 'https://example.org', 'MPA: R: PG', '', 'NR'])(
    'does not invent authority or normalize unsupported %s', value => {
      expect(displayClassificationForMediaServer({ value, sourceField: 'OfficialRating' })).toBeNull()
    },
  )

  it.each(['MPA: R', 'TV-MA', 'BBFC: 15', '18+', 'MPA: PG-13', 'unknown: 16', 'TV-Y7-FV'])(
    'never grants child access for source-reported non-child classification %s', value => {
      const sourceClassification = { value, sourceField: 'OfficialRating' as const }
      expect(hasNonChildSourceClassification(sourceClassification)).toBe(true)
      expect(isMediaServerItemKidSafe({ title: 'Family feature', rating: null, sourceClassification })).toBe(false)
    },
  )

  it('retains prior catalogue denials and does not convert a safe source label into admission', () => {
    const sourceClassification = { value: 'MPA: G', sourceField: 'contentRating' as const }
    expect(hasNonChildSourceClassification(sourceClassification)).toBe(false)
    expect(isMediaServerItemKidSafe({ title: 'Family feature', rating: '8.7', sourceClassification })).toBe(false)
    expect(isMediaServerItemKidSafe({ title: 'Family feature', rating: null, sourceClassification })).toBe(true)
    expect(isMediaServerItemKidSafe({ title: 'Horror feature', rating: null, sourceClassification })).toBe(false)
  })

  it('preserves the media-server movie origin and legacy parental denial separately from votes', () => {
    const row: MediaServerItem = {
      id: 'classification-movie', serverId: 'classification-server', serverType: 'jellyfin',
      libraryId: 'library', kind: 'movie', title: 'A gentle story', rating: '15',
      streamUrl: '', overview: 'A family story.',
    }
    const cache = vi.spyOn(mediaServerManager, 'getCachedItems').mockReturnValue([row])
    const access = vi.spyOn(mediaServerManager, 'getCatalogueAccessIssue').mockReturnValue(null)
    const servers = vi.spyOn(mediaServerManager, 'loadServers').mockReturnValue([{
      id: row.serverId, name: 'Family', serverType: 'jellyfin', url: 'https://example.invalid', authToken: '',
    }])
    try {
      const resolved = resolve('movie:ms:classification-server:classification-movie')
      expect(resolved?.kind).toBe('movie')
      if (resolved?.kind !== 'movie' || !('runtime' in resolved.item)) throw new Error('Expected movie')
      expect(resolved.item.certificate).toBeUndefined()
      expect('certificate' in resolved.item).toBe(true)
      expect(displayClassificationForTitle(resolved.item)).toBeNull()
      expect(isTitleKidSafe(resolved.item)).toBe(false)
      cache.mockReturnValue([{ ...row, sourceClassification: { value: 'MPA: PG-13', sourceField: 'OfficialRating' } }])
      const confirmed = resolve('movie:ms:classification-server:classification-movie')
      if (confirmed?.kind !== 'movie' || !('runtime' in confirmed.item)) throw new Error('Expected movie')
      expect(classificationDisplayLabel(displayClassificationForTitle(confirmed.item)!)).toBe('Source US MPA rating: PG-13')
      expect(confirmed.item.certificate).toBeUndefined()
      expect(isTitleKidSafe(confirmed.item)).toBe(false)
      // Even absent/low community votes cannot let known non-child source metadata
      // through a Family-named server's unrated category.
      for (const rating of [null, '1.5']) {
        for (const value of ['MPA: R', 'TV-MA', 'BBFC: 15']) {
          cache.mockReturnValue([{ ...row, rating, sourceClassification: { value, sourceField: 'OfficialRating' } }])
          const restricted = resolve('movie:ms:classification-server:classification-movie')
          if (restricted?.kind !== 'movie' || !('runtime' in restricted.item)) throw new Error('Expected movie')
          expect(isTitleKidSafe(restricted.item)).toBe(false)
        }
      }

      cache.mockReturnValue([
        { ...row, kind: 'series', sourceClassification: { value: 'TV-MA', sourceField: 'OfficialRating' } },
        { ...row, kind: 'series', serverId: 'decoy', sourceClassification: { value: 'TV-Y', sourceField: 'OfficialRating' } },
      ])
      const ep = resolve('episode:ms:classification-server:classification-movie/episode-id')
      if (ep?.kind !== 'episode' || !ep.series) throw new Error('Expected episode and owned series')
      expect(classificationDisplayLabel(displayClassificationForTitle(ep.series)!, 'series')).toBe('Series source rating (territory/authority not reported): TV-MA')
      expect('kidSafetySourceUnverified' in ep.series && ep.series.kidSafetySourceUnverified).toBe(true)
      expect('titleClassification' in ep.item).toBe(false)

    } finally {
      cache.mockRestore()
      access.mockRestore()
      servers.mockRestore()
    }
  })
})
