import { useEffect, useRef } from 'react'
import labGrid from './assets/lab-neutral-grid.svg?url'
import labMotion from './assets/lab-motion-owned.webm?url'

const width = 290, height = 130

/** Hard-bounded lab-only sample: one frame source for scene and interior, no screen capture. */
export function LabMediaScene({kind, refract, motion, syncPresented = false}: {kind: 'art-dark' | 'art-bright' | 'art-motion' | 'art-grid'; refract: boolean; motion: boolean; syncPresented?: boolean}) {
  const output = useRef<HTMLCanvasElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const sequence = useRef(0)
  useEffect(() => {
    const mountedCanvas = output.current
    const ctx = mountedCanvas?.getContext('2d', { alpha: false, willReadFrequently: true })
    if (!mountedCanvas || !ctx) return
    const canvas = mountedCanvas
    const scratch = document.createElement('canvas')
    scratch.width = width; scratch.height = height
    const layer = scratch.getContext('2d')
    const poster = new Image()
    const player = video.current
    let live = true, raf = 0, presented = 0, tick = 0
    const source = kind === 'art-grid' ? labGrid : kind === 'art-bright' ? '/art/live-ocean.jpg' : '/art/low-orbit.jpg'
    function paint(mediaTime?: number) {
      if (!live || !ctx) return
      const moving = motion && kind === 'art-motion' && player && player.readyState >= 2 && (!syncPresented || typeof player.requestVideoFrameCallback !== 'function' || mediaTime !== undefined)
      const src = moving ? player : poster
      const w = moving ? player.videoWidth : poster.naturalWidth
      const h = moving ? player.videoHeight : poster.naturalHeight
      if (!(w && h)) return
      const scale = Math.max(width / w, height / h)
      const sw = width / scale, sh = height / scale
      ctx.drawImage(src, (w-sw)/2, (h-sh)/2, sw, sh, 0, 0, width, height)
      if (refract && layer) {
        layer.clearRect(0, 0, width, height)
        for (let y = 35; y < 95; y += 2) {
          const p = (y-35)/60
          const dx = Math.sin(p*Math.PI*2)*Math.sin(p*Math.PI)**2*4
          layer.drawImage(canvas, 72, y, 146, 2, 72+dx, y, 146, 2)
        }
        // Softly taper toward the inside edge only. The true exterior pixels are untouched.
        layer.save()
        layer.globalCompositeOperation = 'destination-in'
        layer.filter = 'blur(3px)'
        layer.fillStyle = '#fff'
        layer.beginPath(); layer.roundRect(82, 37, 126, 56, 28); layer.fill()
        layer.restore()
        ctx.save()
        ctx.beginPath(); ctx.roundRect(79, 34, 132, 62, 31); ctx.clip()
        ctx.drawImage(scratch,0,0)
        ctx.restore()
      }
      canvas.dataset.ready = 'true'
      canvas.dataset.refract = String(refract)
      canvas.dataset.mediaKind = kind
      if (moving) canvas.dataset.videoTime = (mediaTime ?? player.currentTime).toFixed(6)
      if (moving && mediaTime !== undefined) canvas.dataset.frameClock = 'presented'
      canvas.dataset.sourcePaintSeq = String(++sequence.current)
    }
    function frame(time: number) {
      if (!live) return
      if (time - tick > 30) { paint(); tick = time }
      raf = requestAnimationFrame(frame)
    }
    canvas.dataset.ready = 'false'
    delete canvas.dataset.videoTime
    delete canvas.dataset.frameClock
    poster.onload = () => { if (canvas.dataset.frameClock !== 'presented') paint() }
    poster.src = source
    if (motion && player && kind === 'art-motion') {
      player.play().catch(() => {})
      if (syncPresented && typeof player.requestVideoFrameCallback === 'function') {
        const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
          if (!live) return
          paint(metadata.mediaTime)
          presented = player.requestVideoFrameCallback(onFrame)
        }
        presented = player.requestVideoFrameCallback(onFrame)
      } else raf = requestAnimationFrame(frame)
    }
    return () => {live = false; poster.onload = null; cancelAnimationFrame(raf); if (presented) player?.cancelVideoFrameCallback(presented); player?.pause()}
  },[kind,refract,motion,syncPresented])
  return <>
    <canvas className="kp-lab-owned-scene" width={width} height={height} ref={output} aria-hidden="true" />
    {kind==='art-motion' && <video ref={video} muted loop playsInline preload="metadata" src={labMotion} hidden aria-hidden="true" />}
  </>
}
