import type { ReactNode } from 'react'
import './TechnicalBadges.css'

export type ResolutionFormat = '8K' | '4K' | 'UHD' | '1440p' | 'FHD' | '1080p' | 'HD' | '720p' | 'SD'
export type HdrFormat = 'HDR' | 'HDR10' | 'HDR10+' | 'Dolby Vision' | 'HLG'
export type AudioFormat =
  | 'Dolby Atmos'
  | 'Dolby Audio'
  | 'AC-3'
  | 'E-AC-3'
  | 'Object audio'
  | '6 channels'
  | '8 channels'
  | '5.1'
  | '7.1'
  | 'DTS:X'
  | 'DTS-HD'
  | 'DTS'
  | 'Lossless'
  | 'FLAC'
  | 'AAC'
  | 'Opus'
  | 'MP3'
  | 'Stereo'
  | 'Mono'
  | 'Multi-Audio'
export type CodecFormat = 'AV1' | 'HEVC' | 'AVC' | 'VP9'
export type FramerateFormat = '120fps' | '60fps' | '50fps'
export type IndicatorFormat =
  | '3D'
  | 'CC'
  | 'Subtitles'
  | 'AD'
  | 'Live'
  | 'Catch-up'
  | 'Rec'
  | 'Backup'
  | 'HLS'
  | 'Direct'
  | 'Local'

export type TechnicalFormat =
  | ResolutionFormat
  | HdrFormat
  | AudioFormat
  | CodecFormat
  | FramerateFormat
  | IndicatorFormat

interface TechnicalBadgeProps {
  format: TechnicalFormat
  compact?: boolean
  className?: string
  title?: string
  context?: 'source' | 'stream' | 'decoded' | 'advertised' | 'track-list' | 'session'
}

const FORMAT_TOOLTIPS: Partial<Record<TechnicalFormat, string>> = {
  '8K': '8K Ultra High Definition (4320p)',
  '4K': '4K Ultra High Definition (2160p)',
  UHD: 'Ultra High Definition (2160p)',
  '1440p': 'Quad HD (1440p)',
  FHD: 'Full HD (1080p)',
  '1080p': 'Full HD (1080p)',
  HD: 'High Definition',
  '720p': 'HD Ready (720p)',
  SD: 'Standard Definition',
  HDR: 'High Dynamic Range',
  HDR10: 'HDR10 static high dynamic range',
  'HDR10+': 'HDR10+ dynamic high dynamic range',
  'Dolby Vision': 'Dolby Vision dynamic HDR',
  HLG: 'Hybrid Log-Gamma broadcast HDR',
  'Dolby Atmos': 'Dolby Atmos spatial audio',
  'Dolby Audio': 'Dolby Digital / Digital Plus audio',
  'AC-3': 'AC-3 audio codec',
  'E-AC-3': 'Enhanced AC-3 audio codec',
  'Object audio': 'Object-audio metadata',
  '6 channels': 'Up to 6 audio channels declared; speaker layout not reported',
  '8 channels': 'Up to 8 audio channels declared; speaker layout not reported',
  '5.1': '5.1 channel surround audio',
  '7.1': '7.1 channel surround audio',
  'DTS:X': 'DTS:X object-based surround audio',
  'DTS-HD': 'DTS-HD high-resolution audio',
  DTS: 'DTS surround audio',
  Lossless: 'Lossless audio stream',
  FLAC: 'Free Lossless Audio Codec',
  'Multi-Audio': 'Multiple audio tracks available',
  AV1: 'AV1 next-generation video codec',
  HEVC: 'HEVC (H.265) high-efficiency video codec',
  AVC: 'AVC (H.264) standard video codec',
  VP9: 'VP9 video codec',
  '120fps': '120 frames per second',
  '60fps': '60 frames per second high motion',
  '50fps': '50 frames per second broadcast motion',
  CC: 'Closed captions or subtitles available',
  Subtitles: 'Subtitles available',
  AD: 'Audio description available',
  Live: 'Live broadcast stream',
  'Catch-up': 'Catch-up archive replay available',
  Rec: 'Recording active',
}

function getBadgeClass(format: TechnicalFormat): string {
  switch (format) {
    case '8K':
      return 'tech-badge-res-8k'
    case '4K':
    case 'UHD':
      return 'tech-badge-res-4k'
    case '1440p':
    case '1080p':
    case 'FHD':
    case 'HD':
      return 'tech-badge-res-hd'
    case '720p':
    case 'SD':
      return 'tech-badge-res-sd'
    case 'HDR':
    case 'HDR10':
    case 'HDR10+':
    case 'HLG':
      return 'tech-badge-hdr'
    case 'Dolby Vision':
      return 'tech-badge-dolby-vision'
    case 'Dolby Atmos':
    case 'Dolby Audio':
      return 'tech-badge-audio-atmos'
    case 'DTS':
    case 'DTS-HD':
    case 'DTS:X':
      return 'tech-badge-audio-dts'
    case 'AC-3':
    case 'E-AC-3':
    case 'Object audio':
    case '6 channels':
    case '8 channels':
    case '5.1':
    case '7.1':
    case 'Lossless':
    case 'FLAC':
    case 'Multi-Audio':
      return 'tech-badge-audio-hi'
    case 'AV1':
    case 'HEVC':
    case 'AVC':
    case 'VP9':
    case '120fps':
    case '60fps':
    case '50fps':
      return 'tech-badge-codec'
    case 'CC':
    case 'Subtitles':
    case 'AD':
      return 'tech-badge-a11y'
    case '3D':
      return 'tech-badge-3d'
    case 'Live':
      return 'tech-badge-live'
    case 'Rec':
      return 'tech-badge-rec'
    case 'Catch-up':
      return 'tech-badge-catchup'
    default:
      return ''
  }
}

const STATUS_FORMATS = new Set<TechnicalFormat>(['Live', 'Catch-up', 'Rec', 'Backup', 'HLS', 'Direct', 'Local'])

export function TechnicalBadge({ format, compact = false, className = '', title, context = 'source' }: TechnicalBadgeProps) {
  const specificClass = getBadgeClass(format)
  const compactClass = compact ? 'tech-badge-compact' : ''
  const prefix = context === 'decoded' ? 'Decoded video' : context === 'advertised' ? 'Advertised stream metadata'
    : context === 'track-list' ? 'Reported track list' : context === 'session' ? 'Session state'
      : context === 'stream' ? 'Current stream' : 'Source metadata'
  const detail = title ?? FORMAT_TOOLTIPS[format] ?? format
  const tooltip = STATUS_FORMATS.has(format) ? detail : `${prefix}: ${detail}`
  return (
    <span
      className={`tech-badge ${specificClass} ${compactClass} ${className}`.trim()}
      role="img"
      title={tooltip}
      aria-label={tooltip}
    >
      {context === 'decoded' ? 'Decoded ' : context === 'advertised' ? 'Source ' : ''}{format}
    </span>
  )
}

export function TechnicalBadgeGroup({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}) {
  return <span className={`tech-badge-group ${className}`.trim()}>{children}</span>
}
