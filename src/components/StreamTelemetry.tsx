import { useEffect, useState } from 'react'
import { Icon } from './Icon'
import type { PlaybackPipeline } from '../lib/playback'
import './StreamTelemetry.css'

export interface StreamTelemetryProps {
  videoElement: HTMLVideoElement | null
  attemptOwner?: object
  sampleReady?: boolean
  pipeline?: PlaybackPipeline
  hasRealStream: boolean
  playbackStatus: string
  playbackSpeed: number | null
  audioDelayMs: number
  subDelaySecs: number
  watchdogState?: 'healthy' | 'buffering' | 'stalled' | 'reconnecting'
  onClose: () => void
}

interface FrameStats {
  dropped: number
  total: number
  dropRatePercent: number | null
}

export function describeTelemetryPipeline(hasRealStream: boolean, pipeline?: PlaybackPipeline): string {
  if (!hasRealStream) return 'Sample; no observed stream'
  if (pipeline === 'hls') return 'HLS playback'
  if (pipeline === 'dash') return 'MPEG-DASH playback'
  if (pipeline === 'direct') return 'Direct media playback'
  return 'Not confirmed'
}

type Sample = {
  owner: object
  video: HTMLVideoElement
  decoderSource: string
  dimensions: { width: number; height: number; aspect: string } | null
  frameStats: FrameStats | null
  bufferAheadSec: number | null
  bitrateEstimateKbps: number | null
}

function finiteCounter(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export function StreamTelemetry({
  videoElement,
  attemptOwner,
  sampleReady = false,
  pipeline,
  hasRealStream,
  playbackStatus,
  playbackSpeed,
  audioDelayMs,
  subDelaySecs,
  watchdogState = 'healthy',
  onClose,
}: StreamTelemetryProps) {
  const [sample,setSample] = useState<Sample|null>(null)
  // Hide stale samples immediately, before React runs teardown or a new interval.
  const current = hasRealStream && sampleReady && attemptOwner && sample?.owner === attemptOwner &&
    sample.video === videoElement && sample.decoderSource === videoElement?.currentSrc ? sample : null
  const dimensions = current?.dimensions ?? null
  const frameStats = current?.frameStats ?? null
  const bufferAheadSec = current?.bufferAheadSec ?? null
  const bitrateEstimateKbps = current?.bitrateEstimateKbps ?? null

  useEffect(() => {
    setSample(null)
    const el = videoElement
    if (!hasRealStream || !sampleReady || !attemptOwner || !el) return
    let active = true
    const bytes = () => (el as unknown as { webkitVideoDecodedByteCount?: number }).webkitVideoDecodedByteCount
    let lastSource: string|null = null
    let lastBytes: number|null = null
    let lastTime: number|null = null
    const sampleNow = () => {
      if (!active) return
      if (!el.currentSrc || el.readyState < 1 || el.error) {
        lastSource = null; lastBytes = null; lastTime = null; setSample(null); return
      }
      let dimensions: Sample['dimensions'] = null
      let frameStats: FrameStats|null = null
      let bufferAheadSec: number|null = null
      let bitrateEstimateKbps: number|null = null
      const w=el.videoWidth,h=el.videoHeight
      if (Number.isSafeInteger(w) && Number.isSafeInteger(h) && w>0 && h>0) {
        const gcd=(a:number,b:number):number=>b===0?a:gcd(b,a%b)
        const divisor=gcd(w,h)
        dimensions={width:w,height:h,aspect:`${w/divisor}:${h/divisor}`}
      }
      try {
        if (typeof el.getVideoPlaybackQuality === 'function') {
          const quality=el.getVideoPlaybackQuality(),dropped=quality.droppedVideoFrames,total=quality.totalVideoFrames
          if (finiteCounter(dropped) && finiteCounter(total) && dropped<=total) {
            frameStats={dropped,total,dropRatePercent:total>0?dropped/total*100:null}
          }
        }
      } catch { /* Unsupported metric, not measured zero. */ }
      try {
        const cur=el.currentTime,ranges=el.buffered
        if (Number.isFinite(cur) && ranges && Number.isSafeInteger(ranges.length)) {
          let ahead=0
          for(let i=0;i<ranges.length;i++){
            const start=ranges.start(i),end=ranges.end(i)
            if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)throw new Error('Invalid range')
            if(cur>=start&&cur<=end)ahead=end-cur
          }
          bufferAheadSec=Math.round(ahead*10)/10
        }
      } catch { /* Unknown buffer, no live-edge claim. */ }
      const source=el.currentSrc
      if(lastSource!==source){lastSource=source;lastBytes=null;lastTime=null}
      const now=performance.now()
      let count: unknown
      try { count=bytes() } catch { count=undefined }
      if(finiteCounter(count)){
        if(lastBytes!==null && lastTime!==null && count>=lastBytes && now>lastTime){
          const elapsed=(now-lastTime)/1000
          if(elapsed>=0.5)bitrateEstimateKbps=Math.round((count-lastBytes)*8/elapsed/1000)
        }
        lastBytes=count;lastTime=now
      } else {lastBytes=null;lastTime=null}
      setSample({owner:attemptOwner,video:el,decoderSource:source,dimensions,frameStats,bufferAheadSec,bitrateEstimateKbps})
    }
    sampleNow()
    const interval=window.setInterval(sampleNow,1000)
    return ()=>{active=false;window.clearInterval(interval)}
  },[videoElement,hasRealStream,attemptOwner,sampleReady])

  return (
    <div className="stream-telemetry-hud" role="region" aria-label="Stream Telemetry Diagnostics">
      <div className="telemetry-header">
        <div className="telemetry-title">
          <Icon name="info" size={14} />
          <strong>STREAM TELEMETRY</strong>
        </div>
        <button
          type="button"
          className="icon-btn close-btn"
          onClick={onClose}
          aria-label="Close telemetry overlay"
        >
          <Icon name="close" size={12} />
        </button>
      </div>

      <div className="telemetry-grid">
        <div className="telemetry-item">
          <span className="telemetry-label">Decoded resolution</span>
          <strong className="telemetry-value">
            {dimensions ? `${dimensions.width} × ${dimensions.height} (${dimensions.aspect})` : 'Not reported'}
          </strong>
        </div>

        <div className="telemetry-item">
          <span className="telemetry-label">Frame Health</span>
          <strong className="telemetry-value">
            {frameStats
              ? `${frameStats.dropped} dropped / ${frameStats.total} (${frameStats.dropRatePercent===null?'rate not reported':frameStats.dropRatePercent.toFixed(2)+'%'})`
              : 'N/A'}
          </strong>
        </div>

        <div className="telemetry-item">
          <span className="telemetry-label">Buffer Ahead</span>
          <div className="telemetry-buffer-row">
            <strong className="telemetry-value">{bufferAheadSec===null ? 'Not reported' : `${bufferAheadSec}s`}</strong>
            {bufferAheadSec!==null && <div className="telemetry-buffer-track">
              <div
                className={`telemetry-buffer-bar${bufferAheadSec < 3 ? ' low' : bufferAheadSec < 8 ? ' mid' : ' high'}`}
                style={{ width: `${Math.min(100, (bufferAheadSec / 20) * 100)}%` }}
              />
            </div>}
          </div>
        </div>

        <div className="telemetry-item">
            <span className="telemetry-label">Decoded-byte rate (Estimate)</span>
            <strong className="telemetry-value">
              {bitrateEstimateKbps===null ? 'Not reported' : bitrateEstimateKbps > 1000
                ? `${(bitrateEstimateKbps / 1000).toFixed(2)} Mbps`
                : `${bitrateEstimateKbps} kbps`}
            </strong>
        </div>

        <p className="telemetry-note">Decode-rate estimate, not network speed or stream bitrate.</p>

        <div className="telemetry-item">
          <span className="telemetry-label">Playback State</span>
          <strong className="telemetry-value status-badge">
            <span className={`status-dot ${playbackStatus}`} />
            {playbackStatus.toUpperCase()} ({playbackSpeed===null?'speed not confirmed':`${playbackSpeed}x`})
          </strong>
        </div>

        <div className="telemetry-item">
          <span className="telemetry-label">Watchdog Monitor</span>
          <strong className={`telemetry-value watchdog-${watchdogState}`}>
            {!hasRealStream || !attemptOwner || !pipeline ? 'Not confirmed for current stream' : watchdogState === 'healthy'
              ? 'Active (Healthy)'
              : watchdogState === 'buffering'
                ? 'Buffering Watchdog'
                : watchdogState === 'stalled'
                  ? 'Stalled (Recovering...)'
                  : 'Auto-reconnecting...'}
          </strong>
        </div>

        <div className="telemetry-item">
          <span className="telemetry-label">Stream Pipeline</span>
          <strong className="telemetry-value">
            {describeTelemetryPipeline(hasRealStream,pipeline)}
          </strong>
        </div>

        {(audioDelayMs !== 0 || subDelaySecs !== 0) && (
          <div className="telemetry-item">
            <span className="telemetry-label">Sync Adjustments</span>
            <strong className="telemetry-value">
              Audio: {audioDelayMs}ms / Sub: {subDelaySecs.toFixed(1)}s
            </strong>
          </div>
        )}
      </div>
    </div>
  )
}
