/**
 * Unified media and stream quality badge derivation engine for Kinora.
 *
 * Every badge returned by this module is derived strictly from real detected
 * stream telemetry (<video> dimensions, HLS manifest levels, track lists,
 * AudioContext sample rate) or explicitly supplied source metadata. A player
 * badge describes the selected stream, not audio output or device certification.
 */

import type { Channel, Programme } from '../data/types'
import type { AudioTrackState } from '../state/mediaLibrary'
import type { LevelInfo, Tracks } from './playback'
import type {
  AudioFormat,
  CodecFormat,
  FramerateFormat,
  HdrFormat,
  ResolutionFormat,
  TechnicalFormat,
} from '../components/TechnicalBadges'

export interface LiveStreamBadgeInput {
  videoWidth?: number | null
  videoHeight?: number | null
  tracks?: Tracks | null
  channel?: Channel | null
  title?: string | null
  isLive?: boolean
  isCatchup?: boolean
  isRecording?: boolean
  hasRealStream?: boolean
}

export interface MediaBadgeInput {
  title?: string | null
  name?: string | null
  filename?: string | null
  extension?: string | null
  width?: number | null
  height?: number | null
  videoCodec?: string | null
  audioCodec?: string | null
  videoRange?: string | null
  frameRate?: number | null
  audio?: string[] | null
  subtitles?: string[] | null
  includeIndicators?: boolean
}

export interface AudioBadgeOptions {
  sampleRate?: number | null
  bitrateKbps?: number | null
  isLive?: boolean
}

/** Derives a canonical resolution badge from pixel dimensions. */
export function resolutionFromDimensions(
  width?: number | null,
  height?: number | null,
): ResolutionFormat | null {
  const widthPixels = typeof width === 'number' && Number.isSafeInteger(width) && width > 0 ? width : 0
  const heightPixels = typeof height === 'number' && Number.isSafeInteger(height) && height > 0 ? height : 0
  if (!widthPixels && !heightPixels) return null

  // UHD classes need both axes; a cropped or incomplete value does not establish the class.
  const long = Math.max(widthPixels, heightPixels)
  const short = Math.min(widthPixels, heightPixels)
  if (long >= 7680 && short >= 4320) return '8K'
  if (long >= 3840 && short >= 2160) return '4K'
  const tierHeight = short || heightPixels
  if (tierHeight >= 1440 && tierHeight < 2160) return '1440p'
  if (tierHeight >= 1080 && tierHeight < 1440) return '1080p'
  if (tierHeight >= 720 && tierHeight < 1080) return '720p'
  if (tierHeight >= 2160 || !tierHeight) return null
  return 'SD'
}

/** Derives a canonical video codec badge from an RFC 6381 codec string or tag. */
export function codecFromString(raw?: string | null): CodecFormat | null {
  if (!raw) return null
  const s = raw.toLowerCase()
  if (/\b(?:av01|av1)\b/.test(s) || s.includes('av01.')) return 'AV1'
  if (/\b(?:hevc|h\.?265|x265|hvc1|hev1)\b/.test(s) || s.includes('hvc1.') || s.includes('hev1.')) return 'HEVC'
  if (/\b(?:vp09|vp9)\b/.test(s) || s.includes('vp09.')) return 'VP9'
  if (/\b(?:avc|h\.?264|x264|avc1|avc3)\b/.test(s) || s.includes('avc1.') || s.includes('avc3.')) return 'AVC'
  return null
}

/** Derives a canonical HDR format badge from video codec, HLS VIDEO-RANGE, or metadata text. */
export function hdrFromMetadata(
  videoCodec?: string | null,
  videoRange?: string | null,
  text?: string | null,
): HdrFormat | null {
  const codec = (videoCodec ?? '').toLowerCase()
  const range = (videoRange ?? '').trim().toUpperCase()
  const label = text ?? ''

  if (
    codec.includes('dvh1') ||
    codec.includes('dvhe') ||
    codec.includes('dvav') ||
    codec.includes('dva1') ||
    /\b(?:dolby\s*vision|dovi|dv)\b/i.test(label)
  ) {
    return 'Dolby Vision'
  }
  if (/\bhdr10\+/i.test(label)) return 'HDR10+'
  if (/\bhdr10\b/i.test(label)) return 'HDR10'
  if (range === 'PQ') return 'HDR'
  if (range === 'HLG' || /\bhlg\b/i.test(label)) return 'HLG'
  if (/\bhdr\b/i.test(label)) return 'HDR'
  return null
}

/** Derives a canonical audio format badge from an RFC 6381 codec string, audio list, or text. */
export function audioFromMetadata(
  audioCodec?: string | null,
  audioList?: string[] | null,
  text?: string | null,
): AudioFormat | null {
  const codec = (audioCodec ?? '').toLowerCase()
  const listText = (audioList ?? []).join(' ')
  const combined = `${codec} ${listText} ${text ?? ''}`

  if (/\bdolby\s+atmos\b/i.test(combined) || /^(?:eac3|ec-3)[+ .-]joc$/i.test(codec)) return 'Object audio'
  if (/\bdts[:\s-]*x\b/i.test(combined)) return 'Object audio'
  if (/\bdts[\s-]*hd\b/i.test(combined)) return 'DTS-HD'
  if (/\bdts\b/i.test(combined) || /\bdtsc|dtse|dtsh|dtsl\b/i.test(codec)) return 'DTS'
  if (/\b7\.1\b/i.test(combined)) return '7.1'
  if (/\b5\.1\b/i.test(combined)) return '5.1'
  if (/\b(?:ec-3|eac3|dolby\s+digital\s+plus)\b/i.test(combined)) return 'E-AC-3'
  if (/\b(?:ac-3|ac3|dolby\s+digital)\b/i.test(combined)) return 'AC-3'
  if (/\b(?:stereo|2\.0)\b/i.test(listText)) return 'Stereo'
  if (/\b(?:mono|1\.0)\b/i.test(listText)) return 'Mono'
  if (/\b(?:flac|alac|lossless|truehd|pcm)\b/i.test(combined)) return 'Lossless'
  if (codec.includes('opus') || /\bopus\b/i.test(listText)) return 'Opus'
  if (/^mp4a\.40\.(?:2|5|29)$/.test(codec) || /\baac\b/i.test(combined)) return 'AAC'
  if (codec.includes('mp3') || /\bmp3\b/i.test(listText)) return 'MP3'
  return null
}

/** Derives a high-framerate badge (50fps / 60fps / 120fps) from numeric fps. */
export function framerateFromNumber(fps?: number | null): FramerateFormat | null {
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0) return null
  if (fps >= 115) return '120fps'
  if (fps >= 58) return '60fps'
  if (fps >= 48) return '50fps'
  return null
}

function pushUnique(list: TechnicalFormat[], badge: TechnicalFormat | null | undefined) {
  if (badge && !list.includes(badge)) {
    list.push(badge)
  }
}

/** The active level may lag a manual request; do not read the requested level as current. */
export function resolveRenderedLevel(tracks?: Tracks | null): LevelInfo | null {
  return typeof tracks?.activeLevelId === 'number' && tracks.activeLevelId >= 0
    ? tracks.levels[tracks.activeLevelId] ?? null
    : null
}

function selectedChannelCount(raw?: string): number | null {
  const match = raw?.trim().match(/^(1|2|6|8)$/)
  return match ? Number(match[1]) : null
}

function selectedAudioBadges(tracks: Tracks, activeLevel: LevelInfo | null): TechnicalFormat[] {
  const selected = tracks.audio.find((track) => track.id === tracks.audioId)
  // The variant can advertise the main group's codec. Do not copy it to a different rendition.
  const advertisedCodec = tracks.audio.length ? selected?.audioCodec : activeLevel?.audioCodec
  const codec = advertisedCodec?.includes(',') ? undefined : advertisedCodec
  const count = selectedChannelCount(selected?.audioChannels)
  const formats: TechnicalFormat[] = []
  pushUnique(formats, audioFromMetadata(codec))
  if (/^[1-9]\d*\/JOC$/.test(selected?.audioChannels ?? '')) {
    pushUnique(formats, 'Object audio')
  }
  // A manifest channel count does not establish the location of a subwoofer or speaker layout.
  if (count === 1) pushUnique(formats, 'Mono')
  if (count === 2) pushUnique(formats, 'Stereo')
  if (count === 6) pushUnique(formats, '6 channels')
  if (count === 8) pushUnique(formats, '8 channels')
  return formats
}

/** Derive descriptive facts from measured pixels and the currently active stream manifest. */
export function deriveLiveStreamBadges(input: LiveStreamBadgeInput): TechnicalFormat[] {
  if (!input.hasRealStream) return []
  const badges: TechnicalFormat[] = []
  const activeLevel = resolveRenderedLevel(input.tracks)
  if (input.isRecording) pushUnique(badges, 'Rec')
  if (input.isCatchup) pushUnique(badges, 'Catch-up')

  const hasVideoPixels = (input.videoWidth ?? 0) > 0 && (input.videoHeight ?? 0) > 0
  pushUnique(badges, hasVideoPixels
    ? resolutionFromDimensions(input.videoWidth, input.videoHeight)
    : resolutionFromDimensions(activeLevel?.width, activeLevel?.height))
  pushUnique(badges, hdrFromMetadata(activeLevel?.videoCodec, activeLevel?.videoRange))
  pushUnique(badges, framerateFromNumber(activeLevel?.frameRate))
  pushUnique(badges, codecFromString(activeLevel?.videoCodec))

  if (input.tracks) {
    for (const format of selectedAudioBadges(input.tracks, activeLevel)) pushUnique(badges, format)
    if (input.tracks.audio.length > 1) pushUnique(badges, 'Multi-Audio')
    if (input.tracks.subtitles.length > 0) pushUnique(badges, 'Subtitles')
  }
  return badges
}

/**
 * Derives honest quality and status badges for a Live TV channel and optional
 * programme. Never forces HD when the channel has no structured HD flag.
 */
export function deriveChannelBadges(
  channel?: Channel | null,
  _programme?: Programme | null,
  opts?: { canCatchup?: boolean },
): TechnicalFormat[] {
  const badges: TechnicalFormat[] = []

  // Provider flags are catalogue claims, not measurements; programme and channel titles are names.
  if (channel?.hd) pushUnique(badges, 'HD')

  if (opts?.canCatchup || channel?.tvArchive === 1) {
    pushUnique(badges, 'Catch-up')
  }

  return badges
}

/**
 * Derives honest technical quality badges for Movies, TV Series, Episodes,
 * Local Media, Xtream VOD, and Search results. Returns [] if no real format
 * metadata exists.
 */
export function deriveMediaBadges(item: MediaBadgeInput): TechnicalFormat[] {
  const badges: TechnicalFormat[] = []
  pushUnique(badges, resolutionFromDimensions(item.width, item.height))
  pushUnique(badges, hdrFromMetadata(item.videoCodec, item.videoRange))
  pushUnique(badges, codecFromString(item.videoCodec))
  pushUnique(badges, framerateFromNumber(item.frameRate))

  // These are the video's declared audio options, not the currently selected track or output.
  for (const label of item.audio ?? []) pushUnique(badges, audioFromMetadata(null, [label]))
  pushUnique(badges, audioFromMetadata(item.audioCodec))

  // 6. Optional accessibility / multi-track indicators (used on detail pages)
  if (item.includeIndicators) {
    if (item.audio && item.audio.length > 1) {
      pushUnique(badges, 'Multi-Audio')
    }
    if (item.subtitles && item.subtitles.length > 0) {
      pushUnique(badges, 'Subtitles')
    }
  }

  return badges
}

/**
 * Derives honest format badges for audio streams (radio, podcasts, music,
 * audiobooks). Never hardcodes fake bitrates, sample rates, or latency claims.
 */
export function deriveAudioBadges(
  track: AudioTrackState,
  opts?: AudioBadgeOptions,
): string[] {
  const badges: string[] = []
  const push = (val: string) => {
    if (val && !badges.includes(val)) badges.push(val)
  }

  const url = (track.streamUrl || '').toLowerCase()
  const metaText = `${track.name ?? ''} ${track.provider ?? ''}`

  // Format / codec from actual URL path or explicit station/track label
  if (url.includes('.flac') || /\bflac\b/i.test(metaText)) push('FLAC')
  else if (url.includes('.opus') || /\bopus\b/i.test(metaText)) push('Opus')
  else if (url.includes('.aac') || url.includes('.m4a') || /\baac\+?\b/i.test(metaText)) push('AAC')
  else if (url.includes('.mp3') || /\bmp3\b/i.test(metaText)) push('MP3')
  else if (url.includes('.ogg') || /\bogg\b/i.test(metaText)) push('OGG')
  else if (url.includes('.wav') || /\bwav\b/i.test(metaText)) push('WAV')
  else if (url.includes('.m3u8') || /\bhls\b/i.test(metaText)) push('HLS')

  if (/\blossless\b/i.test(metaText) && !badges.includes('FLAC')) {
    push('Lossless')
  }

  // Real bitrate only if measured or explicitly declared in station/track name
  if (typeof opts?.bitrateKbps === 'number' && opts.bitrateKbps > 0) {
    push(`${Math.round(opts.bitrateKbps)} kbps`)
  } else {
    const kbpsMatch = metaText.match(/\b(64|96|128|160|192|256|320)\s*k(?:bps)?\b/i)
    if (kbpsMatch) push(`${kbpsMatch[1]} kbps`)
  }

  // Real sample rate only when reported by a live Web AudioContext
  if (typeof opts?.sampleRate === 'number' && opts.sampleRate > 0) {
    const khz = opts.sampleRate / 1000
    push(`${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`)
  }

  // Honest stream type badge when no codec tags are exposed
  if (opts?.isLive || track.mediaType === 'radio') push('Live Radio')
  else if (track.mediaType === 'podcast') push('Podcast')
  else if (track.mediaType === 'audiobook') push('Audiobook')
  else if (track.mediaType === 'music') push('Music')

  return badges
}

/** Formats a bitrate in bps into a concise human-readable label (e.g. "8.4 Mbps" or "640 kbps"). */
export function formatBitrate(bps?: number | null): string | null {
  if (typeof bps !== 'number' || !Number.isFinite(bps) || bps <= 0) return null
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(1)} Mbps`
  return `${Math.round(bps / 1000)} kbps`
}
