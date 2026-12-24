/** Pure title and artwork matching policy, shared by the provider and enrichment layers. */

export type ArtworkVerificationStatus =
  | 'verified'
  | 'cached'
  | 'pending'
  | 'failed'
  | 'unresolved'
  | 'ambiguous'

/** Known remakes and multi-edition works requiring explicit release year to avoid ambiguous guesses. */
export const KNOWN_REMAKES: Record<string, number[]> = {
  'solaris': [1972, 2002],
  'dune': [1984, 2021],
  'king kong': [1933, 1976, 2005],
  'the thing': [1951, 1982, 2011],
  'doctor who': [1963, 2005],
  'battlestar galactica': [1978, 2004],
  'true grit': [1969, 2010],
  'cape fear': [1962, 1991],
  'total recall': [1990, 2012],
  'robocop': [1987, 2014],
  'the italian job': [1969, 2003],
  'the mummy': [1932, 1999, 2017],
  'ocean\'s eleven': [1960, 2001],
}

/**
 * Normalises a media title, stripping feed tags, resolution marks, and extracting year.
 */
export function canonicalizeTitle(raw: string): {
  cleanTitle: string
  extractedYear?: number
  tags: string[]
} {
  if (!raw) return { cleanTitle: '', tags: [] }
  let title = raw.trim()
  const tags: string[] = []

  // Extract bracketed quality/feed tags: [HD], (FHD), [4K], (UHD), [SD], etc.
  title = title.replace(/\[(HD|FHD|4K|UHD|SD|HEVC|H\.264|H\.265|\+1)\]/gi, (_, tag) => {
    tags.push(tag.toUpperCase())
    return ' '
  })
  title = title.replace(/\((HD|FHD|4K|UHD|SD|HEVC|H\.264|H\.265|\+1)\)/gi, (_, tag) => {
    tags.push(tag.toUpperCase())
    return ' '
  })

  // Extract 4-digit release year in parentheses or brackets: (2024), [1999]
  let extractedYear: number | undefined
  const yearMatch = title.match(/(?:\(|\[)(19\d{2}|20\d{2})(?:\)|\])/)
  if (yearMatch?.[1]) {
    extractedYear = Number.parseInt(yearMatch[1], 10)
    title = title.replace(yearMatch[0], ' ')
  }

  // Remove common feed noise at the end: " +1", " HD", " East", " West", " Feed 1"
  title = title.replace(/\s+(?:\+1|HD|FHD|4K|SD|East|West|Feed \d+)\b/gi, '')

  // Normalise spaces and punctuation
  const cleanTitle = title
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  return { cleanTitle, extractedYear, tags }
}

function isTitlePrefixMatch(full: string, prefix: string): boolean {
  if (!full.startsWith(prefix)) return false
  if (full.length === prefix.length) return true
  const nextChar = full.charAt(prefix.length)
  return /[\s:\-,._()\[\]]/.test(nextChar)
}

/**
 * Detects generic category stock graphics, broadcaster promotional cards, or franchise title graphics.
 * These must never be used as programme stills, episode artwork, or hero backdrops.
 */
export function isGenericOrPromoGraphic(url: string | null | undefined, title?: string | null): boolean {
  if (!url || !url.trim()) return false
  const trimmed = url.trim()

  // Known broadcaster/CDN stock graphics used for generic categories (e.g. JioTV 3D silver "NEWS" ring graphic)
  if (/fef7d9e050359f02bbc034eb3ecef417/i.test(trimmed)) {
    return true
  }

  // Known broadcaster promotional channel cards with embedded logos and "Special" text
  if (
    /a1fdd5b63f0433c2b9f0ec27a8e14698|f68b7a646049941d1dbaeb2d8e4be5e4|3db83422f7fd65db69b5421517771705|2e9594243b355788c38d7457de7cdbc0|00fe8c03fa792d1c1704ddeba9847635|1c919287aaf7fa651bb584b5447bcfea/i.test(
      trimmed,
    )
  ) {
    return true
  }

  // Promotional franchise specials (e.g. NCISverse 1000 promotional graphic)
  if (/49KZ0pe0n6E3AapZmOx94oAmWMl|ncisverse/i.test(trimmed)) {
    return true
  }

  // Generic category keywords in URLs
  if (/\/placeholder|generic[-_]news|default[-_]show|no[-_]image|stock[-_]art/i.test(trimmed)) {
    return true
  }

  // If a title is provided, check if it is a generic category that should not use non-photographic art
  if (title) {
    const norm = title.trim().toLowerCase()
    const isGenericCategory = /^(news|न्यूज़|breaking news|daily news|weather|मौसम|special|स्पेशल|आस्था स्पेशल|आस्था भजन स्पेशल|teleshopping|shopping|live|off air|no information)$/i.test(norm)
    if (isGenericCategory && /dare_images\/shows\/epgdata/i.test(trimmed)) {
      // Broadcaster epgdata images for generic category names are stock graphics, not episode stills
      return true
    }
  }

  return false
}

/**
 * Scores an artwork match against candidate metadata, handling remakes and ambiguous releases.
 */
export function scoreArtworkMatch(
  queryTitle: string,
  queryYear: number | undefined,
  candidateTitle: string,
  candidateYear: number | undefined,
): {
  confidence: number
  status: ArtworkVerificationStatus
  reason?: string
} {
  const normQuery = queryTitle.toLowerCase().trim()
  const normCandidate = candidateTitle.toLowerCase().trim()

  if (!normQuery || !normCandidate) {
    return { confidence: 0.0, status: 'unresolved', reason: 'Missing title metadata' }
  }

  const isExactTitle = normQuery === normCandidate

  // Check known remakes table
  const knownYears = KNOWN_REMAKES[normQuery]
  if (knownYears && knownYears.length > 1) {
    if (!queryYear) {
      return {
        confidence: 0.50,
        status: 'ambiguous',
        reason: `Ambiguous title match: multiple productions exist (${knownYears.join(', ')}). Release year required.`,
      }
    }
    if (candidateYear && queryYear !== candidateYear) {
      return {
        confidence: 0.40,
        status: 'ambiguous',
        reason: `Production year mismatch: requested ${queryYear}, candidate is ${candidateYear}.`,
      }
    }
  }

  if (isExactTitle) {
    if (queryYear && candidateYear) {
      if (queryYear === candidateYear) {
        return { confidence: 1.0, status: 'verified' }
      }
      if (Math.abs(queryYear - candidateYear) <= 1) {
        // Minor regional release year difference (e.g. 2023 festival vs 2024 theatrical)
        return { confidence: 0.90, status: 'verified' }
      }
      return {
        confidence: 0.45,
        status: 'ambiguous',
        reason: `Release year mismatch between releases (${queryYear} vs ${candidateYear}).`,
      }
    }
    // Exact title without conflicting remake
    return { confidence: 0.85, status: 'verified' }
  }

  // Subtitle / prefix match (e.g. "Dune" matching "Dune: Part One")
  if (isTitlePrefixMatch(normCandidate, normQuery) || isTitlePrefixMatch(normQuery, normCandidate)) {
    if (queryYear && candidateYear && Math.abs(queryYear - candidateYear) <= 1) {
      return { confidence: 0.75, status: 'verified' }
    }
    // Subtitle or spin-off title without verified matching year is ambiguous
    return {
      confidence: 0.45,
      status: 'ambiguous',
      reason: `Subtitle or spin-off title match requires verified production year (${candidateTitle}).`,
    }
  }

  return { confidence: 0.0, status: 'unresolved', reason: 'No significant title correlation' }
}
