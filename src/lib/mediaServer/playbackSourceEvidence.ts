import { qualifiedMediaServerUrl, hasMediaServerCredentialMaterial, type MediaServerType } from './types'

/** Provider-declared input source properties, not decoded output or device capability. */
export interface MediaServerPlaybackSourceEvidence {
  mediaSourceId: string
  video: { index: number; width?: number; height?: number; codec?: string; averageFrameRate?: number; bitrateBps?: number } | null
  audio: { index: number; selection: 'requested' | 'default'; codec?: string; channels?: number; bitrateBps?: number } | null
}

const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const sourceId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(value)
const index = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 4096
const positiveInt = (value: unknown, max: number): number | undefined => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max ? value : undefined
const codec = (value: unknown): string | undefined => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(value) ? value : undefined
const frameRate = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1000 ? value : undefined
const bitrate = (value: unknown): number | undefined => positiveInt(value, 0x7fffffff)

/**
 * Adapters currently select their first PlaybackInfo source. Require its unique
 * explicit ID to bind to the actual same-owner transport; a catalogue item-ID
 * fallback or URL without that ID is not source evidence. Source facts use the
 * published MediaStream DTO fields, not transcode profile or output heuristics.
 * Jellyfin: https://github.com/jellyfin/jellyfin-sdk-swift/blob/main/Sources/Entities/MediaStream.swift
 * Emby: https://dev.emby.media/reference/RestAPI/ItemsService/getItems.html
 */
export function readPlaybackSourceEvidence(
  rawSources: unknown, streamUrl: string, baseUrl: string,
  provider: Extract<MediaServerType, 'jellyfin' | 'emby'>, itemId: string,
  providerSessionId: string | undefined, deviceId: string, playMethod: 'direct' | 'transcode', token: string, requestedAudioIndex?: number,
): MediaServerPlaybackSourceEvidence | undefined {
  if (!Array.isArray(rawSources) || rawSources.length === 0 || rawSources.length > 128 || !rawSources.every(record)) return undefined
  const source = rawSources[0]!
  const selectedId = source.Id
  if (!sourceId(selectedId) || (Boolean(token && selectedId.includes(token)) || hasMediaServerCredentialMaterial(selectedId,token)) || rawSources.filter(row => typeof row.Id === 'string' && row.Id.toLowerCase() === selectedId.toLowerCase()).length !== 1 ||
      !Array.isArray(source.MediaStreams) || source.MediaStreams.length > 256 || !source.MediaStreams.every(record)) return undefined
  const qualified = qualifiedMediaServerUrl(streamUrl,baseUrl,'stream',token,provider)
  if (!qualified) return undefined
  const address = new URL(qualified)
  const ownerPath = new URL(baseUrl).pathname.replace(/\/+$/, '')
  const route = address.pathname.slice(ownerPath.length).split('/')
  if (address.pathname.slice(0,ownerPath.length) !== ownerPath || route.length !== 4 ||
      route[0] !== '' || route[1]?.toLowerCase() !== 'videos' || route[2] !== encodeURIComponent(itemId)) return undefined
  const tail = route[3] ?? ''
  if ((playMethod === 'direct' ? !/^stream(?:\.[a-z0-9]+)?$/i.test(tail) : !/^(?:master|main)\.m3u8$/i.test(tail))) return undefined
  const params = address.searchParams
  const values = (name: string) => [...params].filter(([key]) => key.toLowerCase() === name.toLowerCase()).map(([,value])=>value)
  if (playMethod === 'transcode') {
    const sessions = values('PlaySessionId'), devices = values('DeviceId')
    if (!providerSessionId || sessions.length !== 1 || sessions[0] !== providerSessionId ||
        devices.length !== 1 || devices[0] !== deviceId) return undefined
  }
  const safeCodec = (value: unknown) => {
    const result = codec(value)
    return result && !Boolean(token && result.includes(token)) && !hasMediaServerCredentialMaterial(result,token) ? result : undefined
  }
  const bound = values('MediaSourceId')
  if (bound.length !== 1 || bound[0] !== selectedId) return undefined

  const rows = source.MediaStreams
  const uniqueIndex = (row: Record<string, unknown>): row is Record<string, unknown> & {Index: number} => index(row.Index) && rows.filter(other=>other.Index===row.Index).length===1
  const videoRows = rows.filter(row=>row.Type==='Video')
  const videoRow = videoRows.length===1 && uniqueIndex(videoRows[0]!) ? videoRows[0] as Record<string,unknown>&{Index:number} : null
  const audioRows = rows.filter(row=>row.Type==='Audio')
  let audioRow: (Record<string,unknown>&{Index:number}) | null = null
  let audioSelection: 'requested' | 'default' = 'default'
  if (requestedAudioIndex !== undefined) {
    const requested = values('AudioStreamIndex')
    if (index(requestedAudioIndex) && requested.length===1 && requested[0]===String(requestedAudioIndex)) {
      const matches=audioRows.filter(row=>row.Index===requestedAudioIndex)
      if (matches.length===1 && uniqueIndex(matches[0]!)) {
        audioRow=matches[0] as Record<string,unknown>&{Index:number}
        audioSelection='requested'
      }
    }
  } else if (values('AudioStreamIndex').length === 0) {
    // Only call this a provider default, not the browser's selected/decoded track.
    const defaults = source.DefaultAudioStreamIndex == null
      ? audioRows.filter(row=>row.IsDefault===true)
      : index(source.DefaultAudioStreamIndex) ? audioRows.filter(row=>row.Index===source.DefaultAudioStreamIndex) : []
    if (defaults.length===1 && uniqueIndex(defaults[0]!)) audioRow=defaults[0] as Record<string,unknown>&{Index:number}
  }
  const video = videoRow ? {
    index:videoRow.Index,
    ...Object.fromEntries(Object.entries({width:positiveInt(videoRow.Width,32768),height:positiveInt(videoRow.Height,32768),codec:safeCodec(videoRow.Codec),averageFrameRate:frameRate(videoRow.AverageFrameRate),bitrateBps:bitrate(videoRow.BitRate)}).filter(([,v])=>v!==undefined)),
  } : null
  const audio = audioRow ? {
    index:audioRow.Index, selection:audioSelection,
    ...Object.fromEntries(Object.entries({codec:safeCodec(audioRow.Codec),channels:positiveInt(audioRow.Channels,64),bitrateBps:bitrate(audioRow.BitRate)}).filter(([,v])=>v!==undefined)),
  } : null
  const videoFacts=video && Object.keys(video).length>1 ? video : null
  const audioFacts=audio && Object.keys(audio).length>2 ? audio : null
  return videoFacts || audioFacts ? {mediaSourceId:selectedId,video:videoFacts,audio:audioFacts} : undefined
}
