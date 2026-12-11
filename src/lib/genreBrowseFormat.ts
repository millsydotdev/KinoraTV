import type { MediaType } from '../data/genreTaxonomy'

export const GENRE_BROWSE_FORMATS = ['all', 'movies', 'series', 'live', 'audio', 'books'] as const
export type GenreBrowseFormat = MediaType | 'all'

export function parseGenreBrowseFormat(value: string | null): GenreBrowseFormat {
  return GENRE_BROWSE_FORMATS.find((format) => format === value) ?? 'all'
}

export function withGenreBrowseFormat(path: string, format: GenreBrowseFormat): string {
  return format === 'all' ? path : `${path}?type=${format}`
}
