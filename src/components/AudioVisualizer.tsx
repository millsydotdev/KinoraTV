/**
 * Real-Time Audio Spectrum and Waveform Visualizer for Kinora.
 * Renders live Web Audio API analyser data across multiple visual modes
 * (Frequency Spectrum, Oscilloscope Wave, Halo Rings, and Ambient Glow).
 * Strictly adheres to project typography standards: zero em-dashes.
 */

import { useRef, useEffect, useState } from 'react'
import './AudioVisualizer.css'

export type VisualizerMode = 'bars' | 'wave' | 'halo' | 'glow'

export interface AudioVisualizerProps {
  analyserNode?: AnalyserNode | null
  isPlaying: boolean
  defaultMode?: VisualizerMode
  accentColor?: string
  height?: number
  showControls?: boolean
  className?: string
}

const BAR_COUNT = 48
const FALLBACK_ACCENT = 'rgb(220, 38, 38)'

export function AudioVisualizer({
  analyserNode,
  isPlaying,
  defaultMode = 'bars',
  accentColor = `var(--accent, ${FALLBACK_ACCENT})`,
  height = 96,
  showControls = true,
  className = '',
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [mode, setMode] = useState<VisualizerMode>(defaultMode)
  const peaksRef = useRef<number[]>(new Array(BAR_COUNT).fill(0))
  const peakHoldRef = useRef<number[]>(new Array(BAR_COUNT).fill(0))
  const animFrameRef = useRef<number | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    const width = canvas.clientWidth || 320
    canvas.width = width * dpr
    canvas.height = height * dpr
    ctx.scale(dpr, dpr)

    let freqData: Uint8Array | null = null
    let timeData: Uint8Array | null = null

    if (analyserNode) {
      analyserNode.fftSize = 128
      freqData = new Uint8Array(analyserNode.frequencyBinCount)
      timeData = new Uint8Array(analyserNode.frequencyBinCount)
    }

    // Canvas gradients cannot resolve CSS variables. Ask the DOM for the actual colour,
    // then let the canvas parser accept it or retain a known-good fallback.
    const resolveAccent = () => {
      const previousFill = ctx.fillStyle
      ctx.fillStyle = FALLBACK_ACCENT
      ctx.fillStyle = window.getComputedStyle(canvas).color
      const resolved = ctx.fillStyle
      ctx.fillStyle = previousFill
      return typeof resolved === 'string' ? resolved : FALLBACK_ACCENT
    }
    let resolvedAccent = resolveAccent()
    const themeObserver = typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(() => { resolvedAccent = resolveAccent() })
    themeObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-theme'],
    })

    const renderFrame = () => {
      ctx.clearRect(0, 0, width, height)

      if (analyserNode && isPlaying) {
        analyserNode.getByteFrequencyData(freqData as any)
        analyserNode.getByteTimeDomainData(timeData as any)
      }
      // Mode 1: Frequency Spectrum Bars with Peak Decay
      if (mode === 'bars') {
        const gap = 2
        const barWidth = Math.max(2, (width - (BAR_COUNT - 1) * gap) / BAR_COUNT)
        const gradient = ctx.createLinearGradient(0, height, 0, 0)
        gradient.addColorStop(0, 'rgba(255, 255, 255, 0.15)')
        gradient.addColorStop(0.5, resolvedAccent)
        gradient.addColorStop(1, '#ffffff')

        for (let i = 0; i < BAR_COUNT; i++) {
          let value = 0
          if (analyserNode && isPlaying && freqData) {
            const binIdx = Math.floor((i / BAR_COUNT) * (freqData.length * 0.75))
            value = (freqData[binIdx] || 0) / 255
          } else {
            value = 0.04
          }

          const barHeight = Math.max(3, value * (height - 8))
          const x = i * (barWidth + gap)
          const y = height - barHeight

          // Draw active bar
          ctx.fillStyle = gradient
          ctx.beginPath()
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(x, y, barWidth, barHeight, [2, 2, 0, 0])
            ctx.fill()
          } else if (typeof ctx.rect === 'function') {
            ctx.rect(x, y, barWidth, barHeight)
            ctx.fill()
          } else if (typeof ctx.fillRect === 'function') {
            ctx.fillRect(x, y, barWidth, barHeight)
          }

          // Draw decaying peak dot
          if (barHeight >= (peaksRef.current[i] || 0)) {
            peaksRef.current[i] = barHeight
            peakHoldRef.current[i] = 12
          } else {
            if ((peakHoldRef.current[i] || 0) > 0) {
              peakHoldRef.current[i]!--
            } else {
              peaksRef.current[i] = Math.max(0, (peaksRef.current[i] || 0) - 1.5)
            }
          }

          const peakY = height - (peaksRef.current[i] || 0)
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(x, Math.max(0, peakY - 2), barWidth, 1.5)
        }
      }

      // Mode 2: Smooth Oscilloscope Waveform
      else if (mode === 'wave') {
        ctx.beginPath()
        ctx.lineWidth = 2.5
        ctx.strokeStyle = resolvedAccent
        ctx.shadowBlur = 10
        ctx.shadowColor = resolvedAccent

        const points = 64
        const sliceWidth = width / (points - 1)
        for (let i = 0; i < points; i++) {
          let v = 0.5
          if (analyserNode && isPlaying && timeData) {
            const idx = Math.floor((i / points) * timeData.length)
            v = (timeData[idx] || 128) / 255
          }

          const y = v * height
          const x = i * sliceWidth
          if (i === 0) {
            ctx.moveTo(x, y)
          } else {
            ctx.lineTo(x, y)
          }
        }
        ctx.stroke()
        ctx.shadowBlur = 0
      }

      // Mode 3: Halo Concentric Rings
      else if (mode === 'halo') {
        const cx = width / 2
        const cy = height / 2
        const maxRadius = Math.min(cx, cy) - 6

        let power = 0.2
        if (analyserNode && isPlaying && freqData) {
          const bassSum = freqData.slice(0, 8).reduce((a, b) => a + b, 0)
          power = bassSum / (8 * 255)
        }

        for (let r = 1; r <= 3; r++) {
          const ringRadius = (maxRadius * (r / 3)) * (0.8 + power * 0.3)
          ctx.beginPath()
          ctx.arc(cx, cy, Math.max(4, ringRadius), 0, Math.PI * 2)
          ctx.strokeStyle = resolvedAccent
          ctx.lineWidth = 2
          ctx.globalAlpha = Math.max(0.15, (4 - r) / 4 * power)
          ctx.stroke()
        }
        ctx.globalAlpha = 1
      }

      // Mode 4: Ambient Reactive Glow
      else if (mode === 'glow') {
        const cx = width / 2
        const cy = height / 2

        let rms = 0.15
        if (analyserNode && isPlaying && freqData) {
          const sum = freqData.reduce((a, b) => a + b, 0)
          rms = sum / (freqData.length * 255)
        }

        const radius = Math.min(cx, cy) * (0.6 + rms * 0.6)
        const radGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, radius)
        radGrad.addColorStop(0, resolvedAccent)
        radGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')

        ctx.fillStyle = radGrad
        ctx.beginPath()
        ctx.arc(cx, cy, radius, 0, Math.PI * 2)
        ctx.fill()
      }

      if (analyserNode && isPlaying) animFrameRef.current = requestAnimationFrame(renderFrame)
    }

    renderFrame()

    return () => {
      themeObserver?.disconnect()
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current)
      }
    }
  }, [analyserNode, isPlaying, mode, accentColor, height])

  return (
    <div className={`audio-vis-container ${className}`}>
      <canvas ref={canvasRef} className="audio-vis-canvas" style={{ height, color: accentColor }} />

      {showControls && (
        <div className="audio-vis-modes" role="group" aria-label="Audio Visualizer Mode">
          {(['bars', 'wave', 'halo', 'glow'] as VisualizerMode[]).map((m) => (
            <button
              key={m}
              type="button"
              className={`audio-vis-mode-btn ${mode === m ? 'is-active' : ''}`}
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
            >
              {m === 'bars' ? 'Bars' : m === 'wave' ? 'Wave' : m === 'halo' ? 'Halo' : 'Glow'}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
