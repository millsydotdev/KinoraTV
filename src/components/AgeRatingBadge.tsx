import './AgeRatingBadge.css'

export type RatingSystem = 'bbfc' | 'mpa' | 'tv' | 'auto'

interface AgeRatingBadgeProps {
  rating: string
  system?: RatingSystem
  className?: string
  title?: string
}

const FILM_CODES = new Set(['G', 'PG', 'PG-13', 'R', 'NC-17'])
const TV_CODES = new Set(['TV-Y', 'TV-Y7', 'TV-Y7-FV', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA'])
// Bare numeric values from sources are metadata, not evidence of the rating authority.
const GENERIC_AGE_CODES = new Set(['6', '7', '10', '12', '13', '14', '15', '16', '17', '18', '21'])

function sourceRating(rating: string, system: RatingSystem): string | null {
  const code = rating.trim().toUpperCase()
  // BBFC digital-service terms cover bespoke labels and text, not just its logos.
  if (system === 'bbfc') return null
  if (system !== 'tv' && FILM_CODES.has(code)) return code
  if (system !== 'mpa' && TV_CODES.has(code)) return code
  if (system === 'auto' && GENERIC_AGE_CODES.has(code)) return code
  return null
}

export function canDisplaySourceRating(rating: string, system: RatingSystem = 'auto'): boolean {
  return sourceRating(rating, system) !== null
}

export function AgeRatingBadge({ rating, system = 'auto', className = '', title }: AgeRatingBadgeProps) {
  const code = sourceRating(rating, system)
  if (!code) return null
  const description = `Source rating: ${code}`
  return (
    <span
      className={`age-rating-badge ${className}`.trim()}
      role="img"
      title={title ? `${description}. ${title}` : description}
      aria-label={description}
    >
      {code}
    </span>
  )
}
