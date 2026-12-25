/**
 * Guarded HTTP transport for Jellyfin, Emby, and Plex media server adapters.
 * Routes all requests through Rust's guarded `media_server_request` IPC command when running
 * inside the Tauri desktop shell (respecting strict CSP and anti-SSRF/no-redirect policies),
 * while falling back to standard fetch in browser preview and Vitest environments.
 * Strictly adheres to the zero em-dash typography standard.
 */

import { inNativeShell, mediaServerRequest } from '../native'
import { readVideoCatalogueRecords } from './types'

/** Catalogue access failures carry a bounded status, never server text or request URLs. */
export class MediaServerCatalogueAccessError extends Error {
  constructor(readonly status: 401 | 403) {
    super(status === 401
      ? 'Media server sign-in required. Sign in again on your media server. Cached items were kept.'
      : 'Media server library access denied. Check permissions on your media server. Cached items were kept.')
  }
}

export function requireMediaServerCatalogueAccess(response: MediaServerHttpResponse, failure: string): void {
  if (response.ok) return
  if (response.status === 401 || response.status === 403) throw new MediaServerCatalogueAccessError(response.status)
  throw new Error(failure)
}

const VIDEO_PAGE_SIZE = 200
const MAX_VIDEO_CATALOGUE_ROWS = 25_000
const MAX_VIDEO_CATALOGUE_PAGES = 256

/** Read the existing Jellyfin/Emby Items endpoint without publishing an incomplete library. */
export async function readVideoLibraryPages(
  url: string,
  headers: Record<string, string>,
  adapter: 'Jellyfin' | 'Emby',
  isCurrent: () => boolean,
): Promise<ReturnType<typeof readVideoCatalogueRecords>> {
  const invalid = () => new Error(adapter + ' returned an invalid library catalogue.')
  const stillOwned = () => {
    if (!isCurrent()) throw new Error('Media server source changed before its catalogue finished.')
  }
  let offset = 0
  let expectedTotal: number | undefined
  const items: ReturnType<typeof readVideoCatalogueRecords> = []
  const seenVideoIds = new Set<string>()
  const seenRawIds = new Set<string>()
  for (let page = 0; page < MAX_VIDEO_CATALOGUE_PAGES; page++) {
    stillOwned()
    const pageUrl = new URL(url)
    pageUrl.searchParams.set('StartIndex', String(offset))
    pageUrl.searchParams.set('Limit', String(VIDEO_PAGE_SIZE))
    pageUrl.searchParams.set('EnableTotalRecordCount', 'true')
    const res = await mediaServerFetch(pageUrl.toString(), { headers })
    stillOwned()
    requireMediaServerCatalogueAccess(res, adapter + ' library catalogue request failed.')
    const data = await res.json<{ Items?: unknown; StartIndex?: unknown; TotalRecordCount?: unknown } | null>()
    stillOwned()
    const rows = data?.Items
    if (!Array.isArray(rows) || rows.length > VIDEO_PAGE_SIZE || offset + rows.length > MAX_VIDEO_CATALOGUE_ROWS) throw invalid()
    if (data?.StartIndex !== undefined && data.StartIndex !== offset) throw invalid()

    const reportedTotal = data?.TotalRecordCount
    if (reportedTotal === undefined) {
      // A legacy short single response without paging metadata is still supported.
      if (offset !== 0 || data?.StartIndex !== undefined || rows.length >= VIDEO_PAGE_SIZE) throw invalid()
    } else {
      if (typeof reportedTotal !== 'number' || !Number.isSafeInteger(reportedTotal) ||
          reportedTotal < offset + rows.length || reportedTotal > MAX_VIDEO_CATALOGUE_ROWS ||
          (expectedTotal !== undefined && reportedTotal !== expectedTotal)) throw invalid()
      expectedTotal = reportedTotal
    }

    const classified = readVideoCatalogueRecords(rows, adapter)
    for (const candidate of classified) {
      if (seenVideoIds.has(candidate.id)) throw invalid()
      seenVideoIds.add(candidate.id)
      items.push(candidate)
    }

    if (expectedTotal === undefined || (offset === 0 && rows.length === expectedTotal)) return items
    if (rows.length === 0) throw invalid()
    for (const row of rows) {
      const rawId = (row as { Id?: unknown }).Id
      if (typeof rawId === 'string' && rawId.trim()) {
        if (seenRawIds.has(rawId)) throw invalid()
        seenRawIds.add(rawId)
      } else if (data?.StartIndex === undefined) {
        // With no echoed offset there must be independently identifiable rows.
        throw invalid()
      }
    }
    offset += rows.length
    if (offset === expectedTotal) return items
  }
  throw invalid()
}

/** Read Plex's raw item offsets; only a complete owned section is returned. */
export async function readPlexVideoLibraryPages(
  url: string,
  headers: Record<string, string>,
  isCurrent: () => boolean,
): Promise<ReturnType<typeof readVideoCatalogueRecords>> {
  const invalid = () => new Error('Plex returned an invalid library catalogue.')
  const stillOwned = () => {
    if (!isCurrent()) throw new Error('Media server source changed before its catalogue finished.')
  }
  const pageUrl = new URL(url)
  pageUrl.searchParams.set('X-Plex-Container-Size', String(VIDEO_PAGE_SIZE))
  const items: ReturnType<typeof readVideoCatalogueRecords> = []
  const seenIds = new Set<string>()
  let offset = 0
  let expectedTotal: number | undefined

  for (let page = 0; page < MAX_VIDEO_CATALOGUE_PAGES; page++) {
    stillOwned()
    pageUrl.searchParams.set('X-Plex-Container-Start', String(offset))
    const res = await mediaServerFetch(pageUrl.toString(), { headers })
    stillOwned()
    requireMediaServerCatalogueAccess(res, 'Plex library catalogue request failed.')
    const data = await res.json<{ MediaContainer?: {
      Metadata?: unknown
      offset?: unknown
      size?: unknown
      totalSize?: unknown
    } } | null>()
    stillOwned()

    const container = data?.MediaContainer
    if (!container || typeof container !== 'object' || Array.isArray(container)) throw invalid()
    const { Metadata, offset: reportedOffset, size, totalSize } = container
    // A genuine empty Plex response can omit the Metadata array entirely.
    const rows = Metadata === undefined && size === 0 ? [] : Metadata
    if (!Array.isArray(rows) || rows.length > VIDEO_PAGE_SIZE || offset + rows.length > MAX_VIDEO_CATALOGUE_ROWS ||
        (size !== undefined && size !== rows.length) ||
        (reportedOffset !== undefined && reportedOffset !== offset)) throw invalid()
    const nextOffset = offset + rows.length

    if (totalSize === undefined) {
      // Keep unpaged legacy short responses, not a full-size or explicitly paged guess.
      if (offset !== 0 || reportedOffset !== undefined || rows.length >= VIDEO_PAGE_SIZE) throw invalid()
    } else {
      if (typeof totalSize !== 'number' || !Number.isSafeInteger(totalSize) ||
          totalSize < nextOffset || totalSize > MAX_VIDEO_CATALOGUE_ROWS ||
          (expectedTotal !== undefined && totalSize !== expectedTotal) ||
          ((offset !== 0 || nextOffset < totalSize) && reportedOffset === undefined)) throw invalid()
      expectedTotal = totalSize
    }

    const classified = readVideoCatalogueRecords(rows, 'Plex')
    for (const row of rows) {
      const rawId = (row as { ratingKey?: unknown }).ratingKey
      if ((typeof rawId === 'string' && rawId.trim()) ||
          (typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId >= 0)) {
        const id = String(rawId)
        if (seenIds.has(id)) throw invalid()
        seenIds.add(id)
      }
    }
    items.push(...classified)
    if (expectedTotal === undefined || nextOffset === expectedTotal) return items
    if (nextOffset === offset) throw invalid()
    offset = nextOffset
  }
  throw invalid()
}

export interface MediaServerHttpResponse {
  ok: boolean
  status: number
  json: <T = any>() => Promise<T>
  text: () => Promise<string>
}

export async function mediaServerFetch(
  url: string,
  init: { method?: 'GET' | 'POST' | 'DELETE'; headers?: Record<string, string>; body?: string } = {},
): Promise<MediaServerHttpResponse> {
  const method = init.method ?? 'GET'
  const headers = init.headers ?? {}

  if (inNativeShell()) {
    const res = await mediaServerRequest(url, method, headers, init.body ?? null)
    return {
      ok: res.ok,
      status: res.status,
      json: async <T = any>() => JSON.parse(res.body) as T,
      text: async () => res.body,
    }
  }

  const res = await fetch(url, {
    method,
    headers,
    body: init.body,
    redirect: 'error',
    credentials: 'omit',
  })
  return {
    ok: res.ok,
    status: res.status,
    json: async <T = any>() => (await res.json()) as T,
    text: async () => res.text(),
  }
}
