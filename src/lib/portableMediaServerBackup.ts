import type { MediaServerConfig, MediaServerType, TranscodeQualityPreset } from './mediaServer/types'

type PortableServer = Pick<MediaServerConfig, 'id' | 'serverType' | 'name' | 'url' | 'username' | 'userId' | 'clientIdentifier' | 'transcodeQuality'>
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const types: MediaServerType[] = ['jellyfin', 'emby', 'plex']
const qualities: TranscodeQualityPreset[] = ['original', '1080p', '720p', '480p']

/** Only configuration and owner hints are portable. Never admit credentials or URL token containers. */
function parsePortableServer(value: unknown): PortableServer | null {
  if (!record(value) || typeof value.id !== 'string' || !value.id.trim() ||
      typeof value.name !== 'string' || !value.name.trim() || !types.includes(value.serverType as MediaServerType) ||
      typeof value.url !== 'string') return null
  let url: URL
  try { url = new URL(value.url) } catch { return null }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null
  for (const field of ['userId', 'username', 'clientIdentifier'] as const) {
    if (value[field] !== undefined && typeof value[field] !== 'string') return null
  }
  if (value.transcodeQuality !== undefined && !qualities.includes(value.transcodeQuality as TranscodeQualityPreset)) return null
  return {
    id: value.id, serverType: value.serverType as MediaServerType, name: value.name, url: url.href,
    ...(typeof value.userId === 'string' ? { userId: value.userId } : {}),
    ...(typeof value.username === 'string' ? { username: value.username } : {}),
    ...(typeof value.clientIdentifier === 'string' ? { clientIdentifier: value.clientIdentifier } : {}),
    ...(value.transcodeQuality !== undefined ? { transcodeQuality: value.transcodeQuality as TranscodeQualityPreset } : {}),
  }
}

export function exportPortableMediaServers(value: unknown): PortableServer[] | null {
  if (!Array.isArray(value)) return null
  const parsed = value.map(parsePortableServer)
  if (parsed.some(server => server === null)) return null
  const servers = parsed as PortableServer[]
  return new Set(servers.map(server => server.id)).size === servers.length ? servers : null
}

function sameOwner(left: PortableServer, right: PortableServer): boolean {
  return left.serverType === right.serverType && left.url === right.url && left.userId === right.userId &&
    left.clientIdentifier === right.clientIdentifier && left.username === right.username
}

/** Restore adds disconnected configuration records with fresh local IDs.
 * Existing rows and their local credential ownership are never replaced. */
export function planPortableMediaServerRestore(
  incoming: unknown, existing: unknown, makeId = () => 'restored-' + crypto.randomUUID(),
): { ok: true; servers: Record<string, unknown>[]; added: number } | { ok: false; reason: 'invalid' | 'conflict' } {
  const portable = exportPortableMediaServers(incoming)
  if (!portable || !Array.isArray(existing) || existing.some(row => !record(row) || typeof row.id !== 'string')) {
    return { ok: false, reason: 'invalid' }
  }
  const current = existing as Record<string, unknown>[]
  const ids = new Set(current.map(server => server.id))
  if (ids.size !== current.length) return { ok: false, reason: 'invalid' }
  const additions: Record<string, unknown>[] = []
  for (const incomingServer of portable) {
    const old = current.find(server => server.id === incomingServer.id)
    if (old) {
      const oldIdentity = parsePortableServer(old)
      if (!oldIdentity || !sameOwner(oldIdentity, incomingServer)) return { ok: false, reason: 'conflict' }
      continue
    }
    let id = makeId()
    for (let attempts = 0; ids.has(id) && attempts < 8; attempts++) id = makeId()
    if (!id || ids.has(id)) return { ok: false, reason: 'invalid' }
    ids.add(id)
    additions.push({
      id, serverType: incomingServer.serverType, name: incomingServer.name, url: incomingServer.url,
      authToken: '', requiresReauthentication: true,
      ...(incomingServer.transcodeQuality ? { transcodeQuality: incomingServer.transcodeQuality } : {}),
    })
  }
  return { ok: true, servers: [...current, ...additions], added: additions.length }
}
