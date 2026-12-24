import { describe, expect, it } from 'vitest'
import { canonicalizeTitle, isGenericOrPromoGraphic, scoreArtworkMatch } from './artworkMatch'

describe('dependency-free artwork matching policy', () => {
  it('normalizes quality and year without discarding the media title', () => {
    expect(canonicalizeTitle('Blade Runner (1982) [FHD]')).toEqual({ cleanTitle: 'Blade Runner', extractedYear: 1982, tags: ['FHD'] })
  })

  it('rejects unresolved same-name remakes and admits an exact year match', () => {
    expect(scoreArtworkMatch('Solaris', undefined, 'Solaris', 2002)).toMatchObject({ status: 'ambiguous', confidence: 0.5 })
    expect(scoreArtworkMatch('Solaris', 1972, 'Solaris', 2002)).toMatchObject({ status: 'ambiguous', confidence: 0.4 })
    expect(scoreArtworkMatch('Solaris', 1972, 'Solaris', 1972)).toEqual({ status: 'verified', confidence: 1 })
    expect(scoreArtworkMatch('NCIS', 2024, 'NCISverse', 2024)).toMatchObject({ status: 'unresolved', confidence: 0 })
  })

  it('distinguishes known generic/promotional artwork from ordinary artwork URLs', () => {
    expect(isGenericOrPromoGraphic('https://example.test/placeholder/image.png')).toBe(true)
    expect(isGenericOrPromoGraphic('https://example.test/art/already-owned.png')).toBe(false)
  })
})
