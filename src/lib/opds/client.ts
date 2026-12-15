/**
 * OPDS Catalogue Client for Kinora.
 *
 * Downloads and parses remote OPDS catalogues, with search and pagination support.
 * Routes through Rust's guarded native HTTP client inside Tauri (CSP-safe, anti-SSRF).
 * Strictly adheres to the zero em-dash typography standard.
 */

import { fetchFeedXml, inNativeShell } from '../native'
import { parseOpdsCatalog } from './parser'
import type { OpdsFeedResult } from './types'

const OPDS_ACCEPT = 'application/atom+xml, application/opds+json, application/xml, text/xml, */*'

export function opdsRequestNotice(error: unknown, subject = 'this catalogue'): string | null {
  if (!error || typeof error !== 'object') return null
  const { code, message } = error as { code?: string; message?: string }
  if (code === 'http-status' && typeof message === 'string' && /\bHTTP (?:401|403)\b/.test(message)) {
    return `Access to ${subject} requires permission. Kinora does not support signed-in OPDS catalogues.`
  }
  if (code === 'timeout') return `The request for ${subject} timed out. Try again.`
  return null
}

export async function fetchOpdsCatalogue(url: string, authToken?: string): Promise<OpdsFeedResult> {
  const trimmed = url.trim()
  if (!trimmed) {
    throw new Error('Please enter a valid OPDS catalogue address.')
  }
  if (authToken) throw new Error('Authenticated OPDS catalogues are not supported in this build.')
  if (!inNativeShell()) throw new Error('OPDS catalogue browsing requires Kinora\'s guarded native feed service.')

  let text: string
  try {
    const nativeText = await fetchFeedXml(trimmed, OPDS_ACCEPT)
    if (nativeText === null) {
      throw new Error('Native catalogue fetcher returned an empty response.')
    }
    text = nativeText
  } catch (e) {
    const notice = opdsRequestNotice(e)
    if (notice) throw new Error(notice)
    throw new Error(`Could not reach OPDS catalogue: ${e instanceof Error ? e.message : 'Network error'}`)
  }

  try {
    return parseOpdsCatalog(text, trimmed)
  } catch (e) {
    throw new Error(`Failed to parse OPDS catalogue: ${e instanceof Error ? e.message : 'Invalid document'}`)
  }
}

export function buildOpdsSearchUrl(templateUrl: string, searchTerms: string): string {
  const encoded = encodeURIComponent(searchTerms.trim())
  if (templateUrl.includes('{searchTerms}')) {
    return templateUrl.replace(/\{searchTerms\}/g, encoded)
  }
  const fragmentIndex = templateUrl.indexOf('#')
  const url = fragmentIndex === -1 ? templateUrl : templateUrl.slice(0, fragmentIndex)
  const fragment = fragmentIndex === -1 ? '' : templateUrl.slice(fragmentIndex)
  const separator = url.includes('?') ? '&' : '?'
  return `${url}${separator}q=${encoded}${fragment}`
}
