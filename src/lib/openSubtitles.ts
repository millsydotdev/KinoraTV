// openSubtitles.ts - Guarded subtitle search and download client for OpenSubtitles REST API.
// Fetches subtitles through native Rust SSRF-guarded network policy.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

import { downloadOpensubtitlesFile, fetchSubtitle, isTauri } from './native'

export interface SubtitleSearchResult {
  id: string
  fileId?: number
  fileName: string
  language: string
  format: 'vtt' | 'srt'
  downloadCount: number
  hearingImpaired: boolean
  downloadUrl: string
  rating?: number
}

export interface SubtitleSearchOptions {
  language?: string
  season?: number
  episode?: number
  hearingImpaired?: boolean
  apiKey?: string
}

/** Formats language code to human-readable label. */
export function formatSubtitleLanguage(langCode: string): string {
  const map: Record<string, string> = {
    en: 'English',
    es: 'Spanish',
    fr: 'French',
    de: 'German',
    it: 'Italian',
    pt: 'Portuguese',
    nl: 'Dutch',
    pl: 'Polish',
    ru: 'Russian',
    ja: 'Japanese',
    ko: 'Korean',
    zh: 'Chinese',
    ar: 'Arabic',
    tr: 'Turkish',
    sv: 'Swedish',
    no: 'Norwegian',
    da: 'Danish',
    fi: 'Finnish',
  }
  return map[langCode.toLowerCase()] || langCode.toUpperCase()
}

/**
 * Searches OpenSubtitles REST API v1 for matching subtitle files.
 */
export async function searchOpenSubtitles(
  query: string,
  options: SubtitleSearchOptions = {},
): Promise<SubtitleSearchResult[]> {
  const trimmed = query.trim()
  if (!trimmed) return []
  if (!isTauri()) throw new Error('OpenSubtitles search requires the Kinora desktop app. Load a local subtitle file in the browser.')

  const params = new URLSearchParams()
  params.set('query', trimmed)

  if (options.language) {
    params.set('languages', options.language.toLowerCase())
  }
  if (options.season !== undefined && options.season > 0) {
    params.set('season_number', String(options.season))
  }
  if (options.episode !== undefined && options.episode > 0) {
    params.set('episode_number', String(options.episode))
  }
  if (options.hearingImpaired !== undefined) {
    params.set('hearing_impaired', options.hearingImpaired ? 'include' : 'exclude')
  }

  const endpoint = `https://api.opensubtitles.com/api/v1/subtitles?${params.toString()}`

  const raw = await fetchSubtitle(endpoint, options.apiKey)
  if (!raw) throw new Error('OpenSubtitles did not return a response.')

  let parsed: {
    data?: Array<{
      id: string
      attributes?: {
        language?: string
        format?: string
        download_count?: number
        hearing_impaired?: boolean
        ratings?: number
        files?: Array<{ file_id?: number; file_name?: string }>
        url?: string
      }
    }>
  }
  try {
    parsed = JSON.parse(raw) as typeof parsed
  } catch {
    throw new Error('OpenSubtitles returned an unreadable response.')
  }

  if (!parsed || !Array.isArray(parsed.data)) throw new Error('OpenSubtitles returned an invalid search response.')

  const results: SubtitleSearchResult[] = []
  for (const item of parsed.data) {
    const attrs = item.attributes
    if (!attrs) continue

    const firstFile = attrs.files?.[0]
    const fileId = typeof firstFile?.file_id === 'number' && firstFile.file_id > 0 ? firstFile.file_id : undefined
    const fileName = firstFile?.file_name || `${trimmed}.srt`
    const isVtt = fileName.toLowerCase().endsWith('.vtt')
    const downloadUrl = `https://dl.opensubtitles.org/subtitles/${fileId || item.id}.${isVtt ? 'vtt' : 'srt'}`

    results.push({
      id: item.id,
      ...(fileId !== undefined ? { fileId } : {}),
      fileName,
      language: attrs.language || 'en',
      format: isVtt ? 'vtt' : 'srt',
      downloadCount: attrs.download_count || 0,
      hearingImpaired: Boolean(attrs.hearing_impaired),
      downloadUrl,
      rating: attrs.ratings,
    })
  }

  return results
}

/**
 * Downloads raw subtitle text (SRT or WebVTT) from OpenSubtitles API v1 (`fileId`)
 * or an approved subtitle host URL.
 */
export async function downloadSubtitleText(
  downloadUrlOrTarget: string,
  apiKey?: string,
  fileId?: number,
): Promise<string | null> {
  const resolvedFileId =
    fileId ??
    (downloadUrlOrTarget.startsWith('opensubtitles-file://')
      ? Number.parseInt(downloadUrlOrTarget.slice('opensubtitles-file://'.length), 10)
      : undefined)
  if (resolvedFileId && Number.isFinite(resolvedFileId) && resolvedFileId > 0) {
    if (!isTauri()) throw new Error('OpenSubtitles downloads require the Kinora desktop app. Load a local subtitle file in the browser.')
    return await downloadOpensubtitlesFile(resolvedFileId, apiKey)
  }
  if (!downloadUrlOrTarget) return null
  if (!isTauri()) throw new Error('OpenSubtitles downloads require the Kinora desktop app. Load a local subtitle file in the browser.')
  return await fetchSubtitle(downloadUrlOrTarget, apiKey)
}
