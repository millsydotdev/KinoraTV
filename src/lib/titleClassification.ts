import type { TitleClassification } from '../data/types'
import { readSourceClassification, type MediaServerSourceClassification } from './mediaServer/types'

export type TitleClassificationDisplay = {
  rating: string
  system: 'auto' | 'mpa' | 'tv'
  origin: 'authored-sample' | 'source-reported'
}

const filmCodes = new Set(['G', 'PG', 'PG-13', 'R', 'NC-17'])
const tvCodes = new Set(['TV-Y', 'TV-Y7', 'TV-Y7-FV', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA'])
const genericAgeCodes = new Set(['6', '7', '10', '12', '13', '14', '15', '16', '17', '18', '21'])

// Explicit issuer labels, rather than the spelling of a rating code, establish a claimed system.
// Keep the BBFC and unrecognized issuer path fail-closed; no licensed marks or official claims.
function explicitSystem(prefix: string): 'mpa' | 'tv' | null {
  const label = prefix.trim().toLowerCase()
  if (['mpa', 'mpaa', 'motion picture association'].includes(label)) return 'mpa'
  if (['us tv parental guidelines', 'tv parental guidelines'].includes(label)) return 'tv'
  return null
}

export function displayClassificationForMediaServer(
  source?: MediaServerSourceClassification | null,
): TitleClassificationDisplay | null {
  if (!source || (source.sourceField !== 'OfficialRating' && source.sourceField !== 'contentRating')) return null
  const checked = readSourceClassification(source.value, source.sourceField)
  if (!checked) return null
  const parts = checked.value.split(':')
  if (parts.length > 2) return null
  const system = parts.length === 1 ? 'auto' : explicitSystem(parts[0] ?? '')
  if (!system) return null
  const rating = (parts[parts.length - 1] ?? '').trim().toUpperCase()
  const permitted = (system !== 'tv' && filmCodes.has(rating)) ||
    (system !== 'mpa' && tvCodes.has(rating)) ||
    (system === 'auto' && genericAgeCodes.has(rating))
  return permitted ? { rating, system, origin: 'source-reported' } : null
}

/** An unbound certificate is policy input, not a displayable provider assertion. */
export function displayClassificationForTitle(
  title?: { titleClassification?: TitleClassification } | null,
): TitleClassificationDisplay | null {
  const classification = title?.titleClassification
  if (!classification) return null
  if (classification.origin === 'source-reported') return displayClassificationForMediaServer(classification)
  // U and 12A are not presented as marks, even on an authored sample.
  if (classification.origin === 'authored-sample' &&
      ['PG', '15', '18'].includes(classification.value)) {
    return { rating: classification.value, system: 'auto', origin: 'authored-sample' }
  }
  return null
}

/** Plain text is always source-labelled, including image-free card and share descriptions. */
export function classificationDisplayLabel(display: TitleClassificationDisplay, scope?: 'series'): string {
  const label = display.origin === 'authored-sample' ? 'Sample content rating' :
    display.system === 'mpa' ? 'Source US MPA rating' :
      display.system === 'tv' ? 'Source US TV rating' : 'Source rating (territory/authority not reported)'
  return `${scope === 'series' ? 'Series ' + label.toLowerCase() : label}: ${display.rating}`
}
