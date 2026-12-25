// Zero-dependency Subtitle Engine for Kinora video playback.
// Supports SubRip (.srt) and WebVTT (.vtt) parsing, dynamic offset calibration,
// and custom typography styling.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

/** Remove only the exact attached Player-owned element passed by the caller.
 * Browser textTracks may retain a disabled track briefly; a successful receipt
 * requires the exact element detached and its text track disabled, not just a
 * cleared React label. No other track is touched.
 */
export function detachOwnedSubtitleElement(element: HTMLTrackElement, video: HTMLVideoElement, retiring = false): boolean {
  // The caller retains the exact element and original video until both mode
  // and attachment are verified. Retirement may retry an already-detached
  // exact element whose earlier disabling failed, without ever reattaching it.
  const attachedToOwner = () => element.parentElement === video
  const detached = () => !element.isConnected && element.parentNode === null
  if (!attachedToOwner() && !(retiring && detached())) return false

  const tryDisable = () => {
    try {
      element.track.mode = 'disabled'
      return element.track.mode === 'disabled'
    } catch {
      return false
    }
  }
  const confirmed = () => {
    try {
      return detached() && element.track.mode === 'disabled'
    } catch {
      return false
    }
  }

  let previousMode: TextTrackMode | undefined
  try {
    previousMode = element.track.mode
  } catch {
    // Retirement can still remove the exact element from its original video.
  }
  const disabled = tryDisable()

  if (attachedToOwner() && disabled) {
    try { element.remove() } catch { /* Actual resulting state is authoritative. */ }
  }
  if (confirmed()) return true

  if (retiring) {
    // Even when the track refuses mode='disabled', remove it from its exact
    // original video to prevent a previous owner's caption remaining mounted.
    // An addTextTrack track is never touched.
    if (attachedToOwner()) {
      try { video.removeChild(element) } catch { /* Retain ownership on refusal. */ }
    }
    if (detached()) tryDisable()
    return confirmed()
  }

  // A refused explicit removal/replacement must preserve a still-owned
  // caption's previous mode. Never restore a retired/different owner's track.
  if (attachedToOwner() && previousMode !== undefined) {
    try { element.track.mode = previousMode } catch { /* Truthful failure below. */ }
  }
  return false
}

/** A track inserted after playback has already started is not necessarily
 * selected by the browser's default-track algorithm. Explicitly activate
 * only the attached element owned by this video. The mode assignment starts
 * native cue loading; readiness and active cues remain browser-authoritative.
 */
export function showOwnedSubtitleElement(element: HTMLTrackElement, video: HTMLVideoElement): boolean {
  if (!element.isConnected || element.parentElement !== video) return false
  try {
    element.track.mode = 'showing'
    return element.track.mode === 'showing'
  } catch {
    return false
  }
}

export interface SubtitleCue {
  id?: string
  start: number // Seconds
  end: number // Seconds
  text: string
}

export interface SubtitleStyleSettings {
  fontSizePercent: number // 80 to 200 (default 100)
  color: string // Hex or color name (default #ffffff)
  backgroundOpacity: number // 0.0 to 1.0 (default 0.75)
  outline: boolean // High contrast text drop-shadow/stroke
}

export const DEFAULT_SUBTITLE_STYLES: SubtitleStyleSettings = {
  fontSizePercent: 100,
  color: '#ffffff',
  backgroundOpacity: 0.75,
  outline: true,
}

export type SubtitleCueMode = 'shadow' | 'outline' | 'boxed'
export type SubtitleCueSize = 'small' | 'medium' | 'large'

export function subtitleCueEdges(outline: boolean) {
  if (!outline) return { shadow: 'none', outline: 'none', boxed: 'none' }
  const shadow = '0 1px 4px #000000'
  const edge = '-1px -1px 0 #000000, 1px -1px 0 #000000, -1px 1px 0 #000000, 1px 1px 0 #000000'
  return { shadow, outline: edge, boxed: `0 2px 4px rgba(0, 0, 0, 0.9), ${edge}` }
}

// Mirrors the sizing classes used by the fullscreen and persistent native cue renderers.
const SUBTITLE_CUE_BASE_REM: Record<SubtitleCueSize, number> = { small: 1.1, medium: 1.45, large: 1.9 }
export function subtitleAppearanceSample(settings: SubtitleStyleSettings, mode: SubtitleCueMode, size: SubtitleCueSize) {
  return {
    fontSize: `${SUBTITLE_CUE_BASE_REM[size] * (settings.fontSizePercent / 100)}rem`,
    color: settings.color,
    backgroundColor: mode === 'boxed' ? `rgba(0, 0, 0, ${settings.backgroundOpacity.toFixed(2)})` : 'transparent',
    textShadow: subtitleCueEdges(settings.outline)[mode],
  }
}

// Parses timestamp string (00:01:23.456 or 00:01:23,456 or 01:23.456) into seconds
export function parseTimestampToSeconds(timestamp: string): number | null {
  const clean = timestamp.trim().replace(',', '.')
  const parts = clean.split(':')
  if (parts.length === 3 && parts[0] !== undefined && parts[1] !== undefined && parts[2] !== undefined) {
    const hours = parseFloat(parts[0])
    const minutes = parseFloat(parts[1])
    const seconds = parseFloat(parts[2])
    if (isNaN(hours) || isNaN(minutes) || isNaN(seconds)) return null
    return hours * 3600 + minutes * 60 + seconds
  }
  if (parts.length === 2 && parts[0] !== undefined && parts[1] !== undefined) {
    const minutes = parseFloat(parts[0])
    const seconds = parseFloat(parts[1])
    if (isNaN(minutes) || isNaN(seconds)) return null
    return minutes * 60 + seconds
  }
  return null
}

// Formats seconds into standard WebVTT timestamp (HH:MM:SS.mmm)
export function formatSecondsToVttTimestamp(seconds: number): string {
  const safeSeconds = Math.max(0, seconds)
  const hours = Math.floor(safeSeconds / 3600)
  const minutes = Math.floor((safeSeconds % 3600) / 60)
  const secs = safeSeconds % 60
  const pad = (n: number, z = 2) => n.toString().padStart(z, '0')
  return `${pad(hours)}:${pad(minutes)}:${secs.toFixed(3).padStart(6, '0')}`
}

// Parses raw SubRip (.srt) or WebVTT (.vtt) file content into structured cues
export function parseSubtitleText(raw: string): SubtitleCue[] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
  if (!normalized) return []

  const lines = normalized.split('\n')
  const cues: SubtitleCue[] = []

  let currentStart: number | null = null
  let currentEnd: number | null = null
  let currentTextLines: string[] = []
  let currentId: string | undefined = undefined

  const timeRegex = /((?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{3})\s*-->\s*((?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{3})/

  const flush = () => {
    if (currentStart !== null && currentEnd !== null && currentTextLines.length > 0) {
      const text = currentTextLines.join('\n').trim()
      if (text) {
        cues.push({
          id: currentId,
          start: currentStart,
          end: currentEnd,
          text,
        })
      }
    }
    currentStart = null
    currentEnd = null
    currentTextLines = []
    currentId = undefined
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim() ?? ''

    // Skip WEBVTT header or metadata
    if (line.startsWith('WEBVTT') || line.startsWith('NOTE') || line.startsWith('STYLE')) {
      continue
    }

    // Check if line contains timestamp interval
    const match = line.match(timeRegex)
    if (match && match[1] && match[2]) {
      flush()
      currentStart = parseTimestampToSeconds(match[1])
      currentEnd = parseTimestampToSeconds(match[2])
      continue
    }

    if (line === '') {
      flush()
      continue
    }

    if (currentStart !== null) {
      currentTextLines.push(line)
    } else if (/^\d+$/.test(line)) {
      currentId = line
    }
  }

  flush()
  return cues
}

// Converts parsed cues to a WebVTT formatted blob URL with an optional offset
export const RAISED_SUBTITLE_LINE = 68
export type SubtitlePlacement = 'auto' | 'raised'

/** Reposition the browser-owned cue boxes without rebuilding the showing
 * caption track. In particular, this works on the same paused media time. */
export function placeParsedSubtitleCues(track: TextTrack, placement: SubtitlePlacement): boolean {
  if (typeof VTTCue !== 'function' || !track.cues?.length) return false
  const cues = Array.from(track.cues)
  const changed = cues.filter((cue): cue is VTTCue => cue instanceof VTTCue)
  if (changed.length !== cues.length) return false
  for (const cue of changed) {
    cue.snapToLines = placement === 'auto'
    cue.line = placement === 'raised' ? RAISED_SUBTITLE_LINE : 'auto'
    cue.lineAlign = placement === 'raised' ? 'center' : 'start'
  }
  return changed.length > 0
}

export function cuesToVttBlobUrl(cues: SubtitleCue[], offsetSeconds = 0, placement: SubtitlePlacement = 'auto'): string {
  let vtt = 'WEBVTT\n\n'
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i]
    if (!cue) continue
    const shiftedStart = Math.max(0, cue.start + offsetSeconds)
    const shiftedEnd = Math.max(shiftedStart + 0.1, cue.end + offsetSeconds)
    vtt += `${i + 1}\n`
    const line = placement === 'raised' ? ` line:${RAISED_SUBTITLE_LINE}%,center` : ''
    vtt += `${formatSecondsToVttTimestamp(shiftedStart)} --> ${formatSecondsToVttTimestamp(shiftedEnd)}${line}\n`
    vtt += `${cue.text}\n\n`
  }
  const blob = new Blob([vtt], { type: 'text/vtt' })
  return URL.createObjectURL(blob)
}

// Generates CSS styles for ::cue pseudo-element matching SubtitleStyleSettings
export function generateSubtitleCss(styles: SubtitleStyleSettings): string {
  const bgRgba = `rgba(0, 0, 0, ${styles.backgroundOpacity.toFixed(2)})`
  const textShadow = styles.outline
    ? '0px 2px 4px rgba(0, 0, 0, 0.9), -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000'
    : 'none'

  return `
    video::cue {
      font-size: ${styles.fontSizePercent}%;
      color: ${styles.color};
      background-color: ${bgRgba};
      text-shadow: ${textShadow};
      line-height: 1.4;
      font-family: inherit;
      padding: 0.2em 0.5em;
      border-radius: 4px;
    }
  `
}
