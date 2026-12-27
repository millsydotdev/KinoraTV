import { TechnicalBadge, TechnicalBadgeGroup } from './TechnicalBadges'
import { codecFromString, formatBitrate, resolutionFromDimensions } from '../lib/qualityBadges'
import type { MediaServerPlaybackSourceEvidence } from '../lib/mediaServer/playbackSourceEvidence'

/** Never substitutes a provider input declaration for the current decoder or HLS metrics. */
export function MediaServerSourceDiagnostics({ evidence }: { evidence: MediaServerPlaybackSourceEvidence }) {
  const {video,audio}=evidence
  const resolution=video?.width && video.height ? resolutionFromDimensions(video.width,video.height) : null
  const videoCodec=codecFromString(video?.codec)
  const videoBitrate=formatBitrate(video?.bitrateBps), audioBitrate=formatBitrate(audio?.bitrateBps)
  return (
    <section data-testid="media-server-source-evidence" aria-label="Selected media-server source" className="player-source-diagnostics">
      <h4>Selected media-server source</h4>
      <p className="faint">Server-reported original source, not decoded or transcoded output. Bitrate is not measured network throughput.</p>
      {(resolution || videoCodec) && <TechnicalBadgeGroup className="diag-badge-strip">
        {resolution && <TechnicalBadge format={resolution} context="source" title="Provider-reported original video dimensions" />}
        {videoCodec && <TechnicalBadge format={videoCodec} context="source" title="Provider-reported original video codec" />}
      </TechnicalBadgeGroup>}
      <dl className="diag-grid">
        {video?.width && video.height && <><dt>Source resolution</dt><dd>{video.width} x {video.height}</dd></>}
        {video?.codec && <><dt>Source video codec</dt><dd>{video.codec}</dd></>}
        {video?.averageFrameRate && <><dt>Source average frame rate</dt><dd>{video.averageFrameRate} fps</dd></>}
        {videoBitrate && <><dt>Source video bitrate</dt><dd>{videoBitrate}</dd></>}
        {audio && <><dt>Source audio track</dt><dd>{audio.selection === 'requested' ? 'Requested' : 'Provider default'} stream {audio.index}</dd></>}
        {audio?.codec && <><dt>Source audio codec</dt><dd>{audio.codec}</dd></>}
        {audio?.channels && <><dt>Source audio channels</dt><dd>{audio.channels} {audio.channels===1?'channel':'channels'} (speaker layout not reported)</dd></>}
        {audioBitrate && <><dt>Source audio bitrate</dt><dd>{audioBitrate}</dd></>}
      </dl>
    </section>
  )
}
