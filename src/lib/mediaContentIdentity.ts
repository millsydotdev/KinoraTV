/**
 * Extract a 4-digit release year from a title string or explicit year parameter.
 */
export function extractReleaseYear(title: string, explicitYear?: number | string | null): string | undefined {
  if (explicitYear !== undefined && explicitYear !== null && explicitYear !== '') {
    const str = String(explicitYear).trim()
    const match = str.match(/\b(19\d\d|20\d\d)\b/)
    if (match) return match[1]
    if (/^\d{4}$/.test(str)) return str
  }
  const match = title.match(/\b(19\d\d|20\d\d)\b/)
  return match ? match[1] : undefined
}

/** Normalize title strings for fuzzy deduplication comparison. */
export function normalizeTitleForDedupe(title: string): string {
  if (!title) return ''
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim()
}

export interface MediaIdentityOptions {
  title: string
  year?: number | string | null
  kind?: 'movie' | 'series' | 'episode' | 'channel' | 'recording' | 'audio'
  canonicalId?: string
  sourceId?: string
  streamId?: string
  edition?: string
  season?: number
  episode?: number
  director?: string
}

/** Extract recognized edition or remaster tags from a title string. */
export function extractEditionTag(title: string): string | undefined {
  if (!title) return undefined
  const match = title.match(
    /\b(director'?s cut|extended cut|extended edition|remastered|4k remaster|unrated|special edition|theatrical cut|final cut|redux|anniversary edition)\b/i,
  )
  return match ? match[1]?.toLowerCase().replace(/[^a-z0-9]/g, '') : undefined
}

/**
 * Primary identity hierarchy for media content items:
 * 1. Stable canonical identifier where available (e.g. tmdb:123, imdb:tt123, canonical UUID).
 * 2. Provider and source identifiers with reliable mapping.
 * 3. Content type and meaningful metadata (kind, edition, season/episode, director).
 * 4. Normalised title and release year fallback.
 */
export function getMediaContentIdentity(options: MediaIdentityOptions): string {
  const { title, year, kind, canonicalId, edition, season, episode, director } = options
  if (!title || !title.trim()) return ''

  const detectedEdition = edition
    ? edition.toLowerCase().replace(/[^a-z0-9]/g, '')
    : extractEditionTag(title)

  // 1. Stable Canonical Identifier
  if (canonicalId && canonicalId.trim()) {
    const cleanCanon = canonicalId.trim().toLowerCase()
    let key = `canon:${cleanCanon}`
    if (season !== undefined && episode !== undefined) {
      key += `:s${season}e${episode}`
    }
    if (detectedEdition) {
      key += `:${detectedEdition}`
    }
    return key
  }

  // 2. Meaningful Metadata (edition, episode, director) and Normalised Title / Year Fallback
  const parsedYear = extractReleaseYear(title, year)
  const cleanTitle = title
    .replace(/\b(19\d\d|20\d\d)\b/g, '')
    .replace(
      /\b(director'?s cut|extended cut|extended edition|remastered|4k remaster|unrated|special edition|theatrical cut|final cut|redux|anniversary edition)\b/gi,
      '',
    )
    .replace(/[()[\]{}]/g, '')
    .trim()
  const norm = normalizeTitleForDedupe(cleanTitle || title)
  if (!norm) return ''

  const prefix = kind ? `${kind}:` : ''
  let result = parsedYear ? `${prefix}${norm}_${parsedYear}` : `${prefix}${norm}`

  if (director && director.trim()) {
    result += `_dir:${normalizeTitleForDedupe(director)}`
  }

  if (detectedEdition) {
    result += `_${detectedEdition}`
  }

  if (season !== undefined && episode !== undefined) {
    result += `_s${season}e${episode}`
  }

  return result
}

/**
 * Generate a compound deduplication key that prevents accidental removal of
 * legitimate titles (e.g. different release years, alternate editions or remasters),
 * while cleanly eliminating genuine duplicates across sources.
 */
export function getMediaDedupeKey(
  title: string,
  year?: number | string | null,
  kind?: 'movie' | 'series' | 'episode' | 'channel' | 'recording' | 'audio',
  options?: Partial<MediaIdentityOptions>,
): string {
  return getMediaContentIdentity({
    title,
    year,
    kind,
    ...options,
  })
}
