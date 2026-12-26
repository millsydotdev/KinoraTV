/** Download admission is not proof that an HTTP response is a lawful file.
 * The native transfer boundary independently validates the response. */
export type DownloadAuthority =
  | 'provider-file'
  | 'personal-file-confirmed'
  | 'personal-file-unconfirmed'
  | 'provider-denied'
  | 'unknown'

const ADAPTIVE_TYPES = new Set(['application/vnd.apple.mpegurl', 'application/x-mpegurl',
  'audio/mpegurl', 'audio/x-mpegurl', 'application/dash+xml'])

const GENERIC_ADDRESS_NOTICE = 'Credential-bearing or unrecognized private download addresses are not supported by this download queue. Use an authorized public-shaped direct file.'
const SENSITIVE_PATH_WORDS = ['token', 'auth', 'password', 'pass', 'secret', 'session', 'signature', 'signed', 'key',
  'api_key', 'apikey', 'access_token', 'refresh_token', 'jwt', 'ticket', 'bearer', 'credential', 'authorization',
  'username', 'user', 'login', 'oauth', 'x-amz', 'x-goog']
const asciiLower = (value: string) => value.replace(/[A-Z]/g, char => char.toLowerCase())
const byteLength = (value: string) => new TextEncoder().encode(value).length

/** Conservative generic plaintext-address screening. This cannot establish
 * that arbitrary short public-looking paths contain no secret or confer rights.
 * Keep aligned with native generic_download_address_allowed. */
export function genericDownloadAddressAllowed(value: string): boolean {
  if (!value || byteLength(value) > 2048 || value.trim() !== value || /[\\#@]/.test(value)) return false
  let url: URL
  try { url = new URL(value) } catch { return false }
  // The URL parser can erase literal/encoded dot segments and control bytes.
  // Do not persist a spelling different from the address we actually screened.
  if (/\p{Cc}/u.test(value) || url.href !== value) return false
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password || url.hash) return false
  const segments: string[] = []
  for (const raw of url.pathname.split('/').filter(Boolean)) {
    let decoded: string
    try { decoded = decodeURIComponent(raw) } catch { return false }
    if (byteLength(decoded) > 128 || decoded === '.' || decoded === '..' || !/^[\p{L}\p{N}._~+ -]+$/u.test(decoded)) return false
    const lower = asciiLower(decoded)
    if (SENSITIVE_PATH_WORDS.some(word => lower === word || (lower.startsWith(word) && /^[-_.]/.test(lower.slice(word.length))))) return false
    const base = lower.includes('.') ? lower.slice(0, lower.lastIndexOf('.')) : lower
    if ([lower, base].some(part => byteLength(part) >= 32 && /^[a-zA-Z0-9_-]+$/.test(part))) return false
    segments.push(lower)
  }
  if (!segments.length || segments.length > 16) return false
  if (segments.some((segment, i) => ['live', 'movie', 'series', 'timeshift', 'vod'].includes(segment) && segments.length - i - 1 >= 3)) return false
  const keys = new Set<string>()
  for (const [rawKey, content] of url.searchParams.entries()) {
    const key = asciiLower(rawKey)
    if (!['id', 'hint'].includes(key) || keys.has(key) || !content || byteLength(content) >= 32 || !/^[a-zA-Z0-9_.-]+$/.test(content)) return false
    keys.add(key)
  }
  return true
}

export function downloadArtworkForStorage(value?: string | null): string | null {
  return value && genericDownloadAddressAllowed(value) ? value : null
}

export function downloadAdmissionNotice(url: string, authority: DownloadAuthority, mime?: string): string | null {
  if (authority === 'provider-denied') return 'The provider does not permit downloading this item.'
  let address: URL
  try { address = new URL(url) } catch { return 'No supported direct file is available for offline use.' }
  if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password) {
    return 'No supported direct file is available for offline use.'
  }
  const type = mime?.split(';', 1)[0]?.trim().toLowerCase() || ''
  // Compare the decoded final path segment, not the query or an encoded
  // spelling of the known unsupported file type.
  const finalSegment = address.pathname.split('/').at(-1) ?? ''
  let fileName = finalSegment
  try { fileName = decodeURIComponent(finalSegment) } catch { /* generic address guard still refuses malformed encoding */ }
  if (ADAPTIVE_TYPES.has(type) || /\.(m3u8?|mpd)$/i.test(fileName)) {
    return 'Offline download unavailable for this playlist.'
  }
  if (/\.(acsm|lcpl)$/i.test(fileName) || type.includes('adobe.adept') || type.includes('readium.lcp')) {
    return 'Protected or licensed-acquisition files are not supported for offline download.'
  }
  if (!genericDownloadAddressAllowed(url)) return GENERIC_ADDRESS_NOTICE
  if (authority === 'personal-file-unconfirmed') return 'Confirm that you own this direct file or have permission to save it.'
  if (authority !== 'provider-file' && authority !== 'personal-file-confirmed') {
    return 'The source has not offered this item for offline download.'
  }
  return null
}

/** A media-server streaming URL is not a provider download API. Generic
 * Downloads persists its URL; do not route authenticated tokens through it. */
export function mediaServerDownloadNotice(permission?: 'allowed' | 'denied'): string {
  if (permission === 'denied') return 'The provider does not permit downloading this item.'
  if (permission === 'allowed') return 'The last provider catalogue reported download availability, but secure media-server downloads are not supported in Kinora yet.'
  return 'This media server has not confirmed download permission. Playback is still available.'
}

/** Another equivalent native admission is already in progress. This is not a
 * failed transfer, an accepted request or an automatic retry.
 */
export class DownloadAdmissionBusyError extends Error {
  constructor(){
    super('An equivalent download request is still being submitted. Wait for it to finish and check Downloads before retrying.')
    this.name='DownloadAdmissionBusyError'
  }
}

/** Exact request presentation sent to the native direct-file queue. */
export function canonicalDownloadRequestShape(kind:string,extension:string){
  const cleaned=asciiLower(extension.trim().replace(/^\.+/,''))||'mp4'
  // Match the actual native ASCII-alphanumeric limit. In particular a dot
  // followed by whitespace is invalid, not a second normalization opportunity.
  if(!/^[A-Za-z0-9]{1,16}$/.test(cleaned))throw new Error('Invalid download file extension.')
  return {kind:kind.trim(),extension:cleaned}
}
