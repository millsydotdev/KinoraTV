import './AgeRatingBadge.css'
import { classificationDisplayLabel, type TitleClassificationDisplay } from '../lib/titleClassification'

export type RatingSystem = 'bbfc' | 'mpa' | 'tv' | 'auto' | 'unknown'

/** Classify explicit source labels only; absence is not territorial authority. */
export function ratingSystemFromSource(raw?: string | null): RatingSystem {
  if (raw == null || raw.trim() === '') return 'auto'
  const value = raw.trim().toLowerCase()
  if (value === 'bbfc' || value === 'british board of film classification') return 'bbfc'
  if (value === 'mpa' || value === 'mpaa' || value === 'motion picture association') return 'mpa'
  if (value === 'us tv parental guidelines' || value === 'tv parental guidelines') return 'tv'
  return 'unknown'
}

interface AgeRatingBadgeProps {
  rating: string
  system?: RatingSystem
  className?: string
  title?: string
  showSourceLabel?: boolean
  /** A series-wide value is not a classification of the selected episode. */
  scope?: 'series'
}

const FILM_CODES = new Set(['G', 'PG', 'PG-13', 'R', 'NC-17'])
const TV_CODES = new Set(['TV-Y', 'TV-Y7', 'TV-Y7-FV', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA'])
// Bare numeric values from sources are metadata, not evidence of the rating authority.
const GENERIC_AGE_CODES = new Set(['6', '7', '10', '12', '13', '14', '15', '16', '17', '18', '21'])

function sourceRating(rating: string, system: RatingSystem): string | null {
  const code = rating.trim().toUpperCase()
  // BBFC digital-service terms cover bespoke labels and text, not just its logos.
  if (system === 'bbfc' || system === 'unknown') return null
  if (system !== 'tv' && FILM_CODES.has(code)) return code
  if (system !== 'mpa' && TV_CODES.has(code)) return code
  if (system === 'auto' && GENERIC_AGE_CODES.has(code)) return code
  return null
}

export function canDisplaySourceRating(rating: string, system: RatingSystem = 'auto'): boolean {
  return sourceRating(rating, system) !== null
}

export function AgeRatingBadge({ rating, system = 'auto', className = '', title, showSourceLabel = false, scope }: AgeRatingBadgeProps) {
  const code = sourceRating(rating, system)
  if (!code) return null
  const label = system === 'mpa' ? 'Source US MPA rating' : system === 'tv' ? 'Source US TV rating' : 'Source rating (territory/authority not reported)'
  const description = `${scope === 'series' ? 'Series ' + label.toLowerCase() : label}: ${code}`
  return (
    <span
      className={`age-rating-badge${(showSourceLabel || scope) ? ' age-rating-source-labelled' : ''} ${className}`.trim()}
      role="img"
      title={title ? `${description}. ${title}` : description}
      aria-label={description}
    >
      {showSourceLabel || scope ? description : code}
    </span>
  )
}

/** Title-level metadata must have explicit provenance; never infer authority from a legacy certificate. */
export function TitleClassificationBadge({ display, className = '', scope }: {
  display?: TitleClassificationDisplay | null
  className?: string
  scope?: 'series'
}) {
  if (!display || !canDisplaySourceRating(display.rating, display.system)) return null
  const description = classificationDisplayLabel(display, scope)
  return (
    <span
      className={`age-rating-badge age-rating-source-labelled ${className}`.trim()}
      role="img"
      title={description}
      aria-label={description}
    >
      {description}
    </span>
  )
}

/** Numeric community feedback is not an age rating. Do not parse prefixes or guess classification. */
export function MediaServerCommunityScore({score, source}: {score?: string | null; source?: string}) {
  if (typeof score !== 'string' || !/^\d{1,2}(?:\.\d+)?$/.test(score.trim())) return null
  const value = Number(score)
  if (!Number.isFinite(value) || value < 0 || value > 10) return null
  return <span className="pill media-server-community-score">{source === 'plex' ? 'Source score' : 'Community score'}: {score.trim()}</span>
}
