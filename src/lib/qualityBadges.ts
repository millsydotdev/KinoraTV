/**
 * Unified media and stream quality badge derivation engine for Kinora.
 *
 * Every badge returned by this module is derived strictly from real detected
 * stream telemetry (<video> dimensions, HLS manifest levels, track lists,
 * AudioContext sample rate) or explicit item metadata. It never invents or
 * hardcodes fake 4K, HDR, Dolby, codec, or bitrate badges.
 */

import type { Channel, Programme } from '../data/types'
import type { AudioTrackState } from '../state/mediaLibrary'
import { parseChannelMetadata } from './cleanTitle'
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
  const w = typeof width === 'number' && Number.isFinite(width) ? width : 0
  const h = typeof height === 'number' && Number.isFinite(height) ? height : 0
  if (w <= 0 && h <= 0) return null

  if (h >= 4320 || w >= 7680) return '8K'
  if (h >= 2160 || w >= 3840) return '4K'
  if (h >= 1440 || w >= 2560) return '1440p'
  if (h >= 1080 || w >= 1920) return '1080p'
  if (h >= 720 || w >= 1280) return '720p'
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
  if (range === 'PQ' || /\bhdr10\b/i.test(label)) return 'HDR10'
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

  if (/\batmos\b/i.test(combined) || (codec.includes('ec-3') && codec.includes('joc'))) {
    return 'Dolby Atmos'
  }
  if (/\bdts[:\s-]*x\b/i.test(combined)) return 'DTS:X'
  if (/\bdts[\s-]*hd\b/i.test(combined)) return 'DTS-HD'
  if (/\bdts\b/i.test(combined) || /\bdtsc|dtse|dtsh|dtsl\b/i.test(codec)) return 'DTS'
  if (/\b7\.1\b/i.test(combined)) return '7.1'
  if (/\b5\.1\b/i.test(combined)) return '5.1'
  if (/\b(?:ec-3|ac-3|eac3|ac3|dolby\s*digital|dolby\s*audio)\b/i.test(combined)) {
    return 'Dolby Audio'
  }
  if (/\b(?:flac|alac|lossless|truehd|pcm)\b/i.test(combined)) return 'Lossless'
  if (codec.includes('opus') || /\bopus\b/i.test(listText)) return 'Opus'
  if (codec.includes('mp4a') || /\baac\b/i.test(listText)) return 'AAC'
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

/** Resolves the currently active HLS level (manual override or ABR active level). */
export function resolveActiveLevel(tracks?: Tracks | null): LevelInfo | null {
  if (!tracks || tracks.levels.length === 0) return null
  if (tracks.levelId >= 0 && tracks.levels[tracks.levelId]) {
    return tracks.levels[tracks.levelId]!
  }
  if (
    typeof tracks.activeLevelId === 'number' &&
    tracks.activeLevelId >= 0 &&
    tracks.levels[tracks.activeLevelId]
  ) {
    return tracks.levels[tracks.activeLevelId]!
  }
  return null
}

/**
 * Derives real, live technical quality badges for the active Player stream.
 * Prefers live detected <video> dimensions and active HLS level metadata over
 * static channel/title tags.
 */
export function deriveLiveStreamBadges(input: LiveStreamBadgeInput): TechnicalFormat[] {
  const badges: TechnicalFormat[] = []
  const activeLevel = resolveActiveLevel(input.tracks)

  if (input.isRecording) pushUnique(badges, 'Rec')
  if (input.isCatchup) pushUnique(badges, 'Catch-up')

  // 1. Resolution: live <video> pixels -> active HLS level -> channel/title metadata
  const detectedRes =
    resolutionFromDimensions(input.videoWidth, input.videoHeight) ??
    resolutionFromDimensions(activeLevel?.width, activeLevel?.height)

  const parsedChannel = input.channel ? parseChannelMetadata(input.channel.name) : null
  const fallbackRes = input.hasRealStream
    ? null
    : (parsedChannel?.resolution as ResolutionFormat | undefined) ??
      (input.channel?.hd ? 'HD' : null) ??
      parseResolutionFromText(input.title ?? '')

  pushUnique(badges, detectedRes ?? fallbackRes)

  // 2. HDR: live HLS videoRange/codec -> channel/title metadata
  const detectedHdr = hdrFromMetadata(
    activeLevel?.videoCodec,
    activeLevel?.videoRange,
    activeLevel || input.hasRealStream ? null : `${input.channel?.name ?? ''} ${input.title ?? ''}`,
  )
  pushUnique(badges, detectedHdr)

  // 3. Framerate: live HLS level -> channel tag
  const detectedFps =
    framerateFromNumber(activeLevel?.frameRate) ??
    (!input.hasRealStream && (parsedChannel?.framerate === '60fps' || parsedChannel?.framerate === '50fps')
      ? parsedChannel.framerate
      : null)
  pushUnique(badges, detectedFps)

  // 4. Video codec: live HLS level -> channel tag
  const detectedCodec =
    codecFromString(activeLevel?.videoCodec) ??
    (!input.hasRealStream ? parsedChannel?.codec ?? null : null)
  pushUnique(badges, detectedCodec)

  // 5. Audio codec/format: live HLS level -> channel metadata
  const detectedAudio =
    audioFromMetadata(activeLevel?.audioCodec, null, activeLevel || input.hasRealStream ? null : `${input.channel?.name ?? ''} ${input.title ?? ''}`) ??
    (!input.hasRealStream ? parsedChannel?.audio ?? null : null)
  pushUnique(badges, detectedAudio)

  // 6. Live track availability indicators
  if (input.tracks && input.tracks.audio.length > 1) {
    pushUnique(badges, 'Multi-Audio')
  }
  if (input.tracks && input.tracks.subtitles.length > 0) {
    pushUnique(badges, 'CC')
  }

  return badges
}

/** Parses resolution strictly from explicit text tokens. Never guesses. */
export function parseResolutionFromText(text: string): ResolutionFormat | null {
  if (!text) return null
  if (/\b(?:8k|4320p)\b/i.test(text)) return '8K'
  if (/\b(?:4k|2160p|uhd)\b/i.test(text)) return '4K'
  if (/\b(?:1440p|qhd)\b/i.test(text)) return '1440p'
  if (/\b(?:1080p|1080i|fhd)\b/i.test(text)) return '1080p'
  if (/\b(?:720p|720i)\b/i.test(text)) return '720p'
  if (/\bhd\b/i.test(text)) return 'HD'
  if (/\b(?:sd|576p|480p|576i|480i)\b/i.test(text)) return 'SD'
  return null
}

/**
 * Derives honest quality and status badges for a Live TV channel and optional
 * programme. Never forces HD when the channel has no HD flag or tag.
 */
export function deriveChannelBadges(
  channel?: Channel | null,
  programme?: Programme | null,
  opts?: { canCatchup?: boolean },
): TechnicalFormat[] {
  const badges: TechnicalFormat[] = []

  const parsed = channel ? parseChannelMetadata(channel.name) : null
  const combinedText = `${channel?.name ?? ''} ${programme?.title ?? ''}`

  const res =
    (parsed?.resolution as ResolutionFormat | undefined) ??
    parseResolutionFromText(programme?.title ?? '') ??
    (channel?.hd ? 'HD' : null)
  pushUnique(badges, res)

  const hdr = parsed?.hdr ?? hdrFromMetadata(null, null, combinedText)
  pushUnique(badges, hdr)

  const fps =
    parsed?.framerate === '60fps' || parsed?.framerate === '50fps'
      ? parsed.framerate
      : null
  pushUnique(badges, fps)

  const codec = parsed?.codec ?? codecFromString(combinedText)
  pushUnique(badges, codec)

  const audio = parsed?.audio ?? audioFromMetadata(null, null, combinedText)
  pushUnique(badges, audio)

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
  const text = `${item.title ?? ''} ${item.name ?? ''} ${item.filename ?? ''}`.trim()

  // 1. Resolution
  const res =
    resolutionFromDimensions(item.width, item.height) ??
    parseResolutionFromText(text)
  pushUnique(badges, res)

  // 2. HDR
  const hdr = hdrFromMetadata(item.videoCodec, item.videoRange, text)
  pushUnique(badges, hdr)

  // 3. Video codec
  const codec = codecFromString(item.videoCodec) ?? codecFromString(text)
  pushUnique(badges, codec)

  // 4. Framerate
  const fps = framerateFromNumber(item.frameRate)
  pushUnique(badges, fps)

  // 5. Audio
  const audio = audioFromMetadata(item.audioCodec, item.audio, text)
  pushUnique(badges, audio)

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
