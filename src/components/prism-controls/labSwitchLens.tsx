import { useEffect, useRef } from 'react'
type Mode = 'off' | 'flat' | 'bend'

/** Isolated proof renderer. Does not participate in focus, hit testing or input state. */
export function LabSwitchLens({mode}: {mode: Mode}) {
  const anchor = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (mode === 'off') return
    const stage = anchor.current?.parentElement
    const control = stage?.querySelector<HTMLButtonElement>('button[role="switch"]')
    const track = control?.querySelector<HTMLElement>('.kp-switch-track')
    const thumb = track?.querySelector<HTMLElement>(':scope > span')
    const source = stage?.querySelector<HTMLCanvasElement>('canvas.kp-lab-owned-scene')
    if (!control || !track || !thumb || !source) return
    const canvas = document.createElement('canvas')
    canvas.className = 'kp-lab-switch-lens'
    canvas.width = 80; canvas.height = 44
    canvas.hidden = true
    canvas.setAttribute('aria-hidden', 'true')
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    track.append(canvas)
    const queries = ['(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)', '(forced-colors: active)', '(prefers-contrast: more)'].map(q => matchMedia(q))
    let raf = 0, last = -Infinity, paints = 0, prior = ''
    const permitted = () => document.visibilityState === 'visible'
      && !queries.some(q => q.matches) && !control.disabled
      && control.dataset.switchDragging === 'true'
    function stop() {
      cancelAnimationFrame(raf); raf = 0; last = -Infinity; prior = ''
      canvas.hidden = true
      ctx!.clearRect(0, 0, 80, 44)
      delete canvas.dataset.frameTime
      delete canvas.dataset.sourcePaintSeq
      delete canvas.dataset.frameClock
    }
    function paint() {
      raf = 0
      if (!permitted()) { stop(); return }
      if (performance.now() - last >= 1000 / 15 && source!.dataset.ready === 'true') {
        const t = track!.getBoundingClientRect()
        const s = source!.getBoundingClientRect()
        const k = thumb!.getBoundingClientRect()
        // The positioned canvas covers the track padding box, not its border.
        const xInset = track!.clientLeft, yInset = track!.clientTop
        const w = track!.clientWidth, h = track!.clientHeight
        if (w > 0 && h > 0 && s.width > 0 && s.height > 0) {
          const sx = source!.width / s.width, sy = source!.height / s.height
          const ox = t.left + xInset - s.left, oy = t.top + yInset - s.top
          if (ox >= 2 && oy >= 0 && ox + w + 2 <= s.width && oy + h <= s.height) {
            const key = [source!.dataset.sourcePaintSeq ?? 'still', t.left, t.top, w, h, k.left].join('/')
            if (key === prior) { raf = requestAnimationFrame(paint); return }
            prior = key
            const centre = k.left + k.width / 2 - t.left - xInset
            ctx!.clearRect(0, 0, 80, 44)
            for (let y = 0; y < 44; y += 2) {
              const ny = (y + 1) / 44
              // Two opposing shoulders, zero at the centre and ends.
              const dx = mode === 'bend' ? 1.25 * Math.sin(ny * Math.PI * 2) * Math.sin(ny * Math.PI) ** 2 : 0
              for (let x = 0; x < 80; x += 4) {
                const u = (x + 2) / 80
                const radius = Math.abs((u * w - centre) / (w * .64))
                const weight = Math.min(1, radius) * (1 - Math.min(1, radius)) * 4
                const windowWeight = Math.sin(Math.PI * u)
                ctx!.drawImage(source!, (ox + x * w / 80 + dx * weight * windowWeight) * sx,
                  (oy + y * h / 44) * sy, w / 20 * sx, h / 22 * sy, x, y, 4, 2)
              }
            }
            canvas.dataset.frameTime = source!.dataset.videoTime ?? 'still'
            canvas.dataset.sourcePaintSeq = source!.dataset.sourcePaintSeq ?? ''
            if (source!.dataset.frameClock) canvas.dataset.frameClock = source!.dataset.frameClock
            else delete canvas.dataset.frameClock
            canvas.hidden = false
            last = performance.now()
            canvas.dataset.paintTime = String(last)
            canvas.dataset.paints = String(++paints)
          } else canvas.hidden = true
        }
      }
      raf = requestAnimationFrame(paint)
    }
    function sync() {
      if (!permitted()) stop()
      else if (!raf) raf = requestAnimationFrame(paint)
    }
    const watch = new MutationObserver(sync)
    watch.observe(control, {attributes:true,attributeFilter:['data-switch-dragging','disabled']})
    document.addEventListener('visibilitychange', sync)
    for (const query of queries) query.addEventListener('change',sync)
    return () => {
      stop(); watch.disconnect()
      document.removeEventListener('visibilitychange', sync)
      for (const query of queries) query.removeEventListener('change',sync)
      canvas.remove()
    }
  }, [mode])
  return <span ref={anchor} hidden aria-hidden="true" />
}
