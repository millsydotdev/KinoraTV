/**
 * Guarded HTTP transport for Jellyfin, Emby, and Plex media server adapters.
 * Routes all requests through Rust's guarded `media_server_request` IPC command when running
 * inside the Tauri desktop shell (respecting strict CSP and anti-SSRF/no-redirect policies),
 * while falling back to standard fetch in browser preview and Vitest environments.
 * Strictly adheres to the zero em-dash typography standard.
 */

import { inNativeShell, mediaServerRequest } from '../native'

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
  })
  return {
    ok: res.ok,
    status: res.status,
    json: async <T = any>() => (await res.json()) as T,
    text: async () => res.text(),
  }
}
