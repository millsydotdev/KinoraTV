import './AgeRatingBadge.css'

export type RatingSystem = 'bbfc' | 'mpa' | 'tv' | 'auto' | 'unknown'

/** Matches the current app's explicit authority mapper. The spelling of a
 * rating code is not source provenance; unknown explicit systems stay withheld. */
export function ratingSystemFromSource(raw?:string|null):RatingSystem {
  if(raw==null||raw.trim()==='')return 'auto'
  const value=raw.trim().toLowerCase()
  if(value==='bbfc'||value==='british board of film classification')return 'bbfc'
  if(value==='mpa'||value==='mpaa'||value==='motion picture association')return 'mpa'
  if(value==='us tv parental guidelines'||value==='tv parental guidelines')return 'tv'
  return 'unknown'
}

interface AgeRatingBadgeProps {
  rating: string
  system?: RatingSystem
  className?: string
  title?: string
  /** Opt-in visible provenance for the isolated component comparison. */
  showSourceLabel?:boolean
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

export function AgeRatingBadge({ rating, system = 'auto', className = '', title, showSourceLabel=false }: AgeRatingBadgeProps) {
  const code = sourceRating(rating, system)
  if (!code) return null
  const label=system==='mpa'?'Source US MPA rating':system==='tv'?'Source US TV rating':
    showSourceLabel?'Source rating (territory/authority not reported)':'Source rating'
  const description = `${label}: ${code}`
  return (
    <span
      className={`age-rating-badge${showSourceLabel?' age-rating-source-labelled':''} ${className}`.trim()}
      role="img"
      title={title ? `${description}. ${title}` : description}
      aria-label={description}
    >
      {showSourceLabel?description:code}
    </span>
  )
}
