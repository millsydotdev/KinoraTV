'use client'

import { useLayoutEffect, useRef } from 'react'
import type { SettingSwitchLensState } from './PrismSettingSwitch'
import { drawSwitchMaterial, readSwitchMaterialPalette } from './settingSwitchMaterial'

// The actual semantic host supplies all dimensions, direction and state.
// This renderer does not handle input, create a second switch, or import
// any upstream rendering/physics runtime.
const bound = (v: number) => Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0
const approach = (from: number, to: number, elapsed: number, timeConstant: number) => {
  const next = to + (from - to) * Math.exp(-elapsed / timeConstant)
  return Math.abs(next - to) < .002 ? to : next
}

export function OpticalSettingSwitchLens({ pressed, dragging, position, width, height, trackWidth, trackHeight,
  lensWidth, lensHeight, tint, blur }: SettingSwitchLensState & { tint: number; blur: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const planeRef = useRef<HTMLSpanElement>(null)
  // Context-loss ownership persists across prop-driven effect refreshes.
  const lostCanvas = useRef<HTMLCanvasElement | null>(null)
  const simulation = useRef({ position: bound(position), hold: pressed || dragging ? 1 : 0 })
  // Keep the same measured transparent margin as the reference specimen,
  // though only the owned rail is sampled by our independent renderer.
  const marginX = trackHeight, marginTop = trackHeight * 5 / 6
  const canvasWidth = trackWidth + 2 * marginX
  const canvasHeight = trackHeight + marginTop + trackHeight * 13 / 6

  useLayoutEffect(() => {
    const canvas = canvasRef.current, plane = planeRef.current
    const track = canvas?.closest<HTMLElement>('.kp-setting-switch-track')
    const thumb = track?.querySelector<HTMLElement>('.kp-setting-switch-thumb')
    const owner = track?.closest<HTMLElement>('.kp-setting-switch')
    const root = document.documentElement
    if (!canvas || !plane || !track || !thumb || !owner || typeof matchMedia !== 'function') return
    let frame = 0, disposed = false
    let last = performance.now()
    let context: CanvasRenderingContext2D | null = null
    let palette: ReturnType<typeof readSwitchMaterialPalette> = null
    let direction = 'ltr', scale = 1, reduceMotion = false
    const forced = matchMedia('(forced-colors: active)')
    const transparency = matchMedia('(prefers-reduced-transparency: reduce)')
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const ownGeometry = () => {
      if (!canvas.isConnected || !plane.isConnected || !track.isConnected || !owner.isConnected ||
        canvas.parentElement !== plane || plane.parentElement !== track || thumb.parentElement !== track ||
        track.closest('.kp-setting-switch') !== owner) return false
      const rail = track.getBoundingClientRect(), surface = plane.getBoundingClientRect(), pixels = canvas.getBoundingClientRect()
      const close = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= .25
      return rail.width > 0 && rail.height > 0 && surface.width > 0 && surface.height > 0 &&
        pixels.width > 0 && pixels.height > 0 && close(rail.width, trackWidth) && close(rail.height, trackHeight) &&
        close(surface.width, canvasWidth) && close(surface.height, canvasHeight) &&
        close(surface.left, rail.left - marginX) && close(surface.top, rail.top - marginTop) &&
        close(pixels.left, surface.left) && close(pixels.top, surface.top) &&
        close(pixels.width, surface.width) && close(pixels.height, surface.height)
    }
    const admit = (ready: boolean) => {
      // Only this actual renderer can retire the native fallback on this
      // exact connected host. No state survives document/owner retirement.
      const active = ready && !disposed && ownGeometry() && lostCanvas.current !== canvas &&
        context?.canvas === canvas && !context.isContextLost?.()
      plane.toggleAttribute('data-glass-ready', active)
      if (active) plane.setAttribute('data-glass-ready', 'true')
      track.toggleAttribute('data-glass-ready', active)
      thumb.toggleAttribute('data-glass-ready', active)
    }
    const stop = () => { cancelAnimationFrame(frame); frame = 0; admit(false) }
    const allowed = () => !forced.matches && !transparency.matches &&
      root.dataset.transparency !== 'reduced' && root.dataset.materialAccessibilityFallback !== 'active' &&
      lostCanvas.current !== canvas && ownGeometry() && !context?.isContextLost?.()

    const paint = (now: number) => {
      frame = 0
      if (disposed || !allowed() || !context || !palette) { stop(); return }
      const dt = Math.max(0, Math.min(64, now - last)); last = now
      const goal = bound(position)
      const state = simulation.current
      const travelling = !reduceMotion && !dragging && Math.abs(state.position - goal) > .08
      const hold = pressed || dragging || travelling ? 1 : 0
      state.position = reduceMotion || dragging ? goal : approach(state.position, goal, dt, 52)
      state.hold = reduceMotion ? hold : approach(state.hold, hold, dt, 46)
      const travel = Math.max(0, trackWidth - width - (trackHeight - height))
      const pad = (trackHeight - height) / 2
      const physical = direction === 'rtl' ? 1 - state.position : state.position
      const lens = {
        x: marginX + pad + width / 2 + physical * travel,
        y: marginTop + trackHeight / 2,
        width: width + (lensWidth - width) * state.hold,
        height: height + (lensHeight - height) * state.hold,
        hold: state.hold, tint, blur,
      }
      try {
        if (!drawSwitchMaterial(context, scale, { x: marginX, y: marginTop, width: trackWidth, height: trackHeight },
          palette, state.position, lens)) { stop(); return }
        admit(true)
      } catch { stop(); return }
      if (state.position !== goal || state.hold !== hold) frame = requestAnimationFrame(paint)
    }

    const refresh = () => {
      stop()
      if (!allowed() || disposed || ![width, height, trackWidth, trackHeight, lensWidth, lensHeight].every(n => Number.isFinite(n) && n > 0)) return
      try {
        scale = Math.max(1, Math.min(2.5, window.devicePixelRatio || 1))
        const w = Math.ceil(canvasWidth * scale), h = Math.ceil(canvasHeight * scale)
        if (canvas.width !== w) canvas.width = w
        if (canvas.height !== h) canvas.height = h
        context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context || context.canvas !== canvas) return
        if (context.isContextLost?.()) { lostCanvas.current = canvas; return }
        // Palette extraction is deliberately separate from the owned rail
        // raster, and fails closed if any required role is unavailable.
        const probe = document.createElement('canvas')
        probe.width = probe.height = 1
        const probeContext = probe.getContext('2d', { willReadFrequently: true })
        palette = probeContext ? readSwitchMaterialPalette(owner, probeContext) : null
        if (!context || !palette) return
        direction = getComputedStyle(owner).direction
        reduceMotion = motion.matches || root.dataset.motion === 'reduce'
        last = performance.now()
        paint(last)
      } catch { stop() }
    }
    const observer = new MutationObserver(refresh)
    // Appearance/fixture roles can be supplied at any real ancestor. Never
    // observe our own readiness attributes (that would make a render loop).
    observer.observe(plane, { childList: true })
    observer.observe(track, { childList: true })
    for (let node: HTMLElement | null = track.parentElement; node; node = node.parentElement) observer.observe(node, {
      childList: true, attributes: true, attributeFilter: ['class', 'dir', 'style', 'data-theme', 'data-motion',
        'data-transparency', 'data-material-accessibility-fallback', 'data-material-tier'],
    })
    for (const query of [forced, transparency, motion]) query.addEventListener('change', refresh)
    window.addEventListener('resize', refresh)
    const geometryObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(refresh) : null
    geometryObserver?.observe(track)
    geometryObserver?.observe(plane)
    geometryObserver?.observe(canvas)
    // Canvas2D contextlost must not be cancelled: default recovery is the
    // browser's responsibility. Retire only this renderer's readiness.
    const lost = () => { lostCanvas.current = canvas; stop() }
    const restored = () => {
      if (lostCanvas.current === canvas) lostCanvas.current = null
      context = null
      refresh()
    }
    canvas.addEventListener('contextlost', lost)
    canvas.addEventListener('contextrestored', restored)
    refresh()
    return () => {
      disposed = true; stop()
      observer.disconnect()
      geometryObserver?.disconnect()
      for (const query of [forced, transparency, motion]) query.removeEventListener('change', refresh)
      window.removeEventListener('resize', refresh)
      canvas.removeEventListener('contextlost', lost)
      canvas.removeEventListener('contextrestored', restored)
    }
  }, [pressed, dragging, position, width, height, trackWidth, trackHeight, lensWidth, lensHeight,
    tint, blur, canvasWidth, canvasHeight, marginX, marginTop])

  return (
    <span ref={planeRef} className="kp-setting-switch-optical-plane" aria-hidden="true"
      style={{ inlineSize: canvasWidth, blockSize: canvasHeight, insetInlineStart: -marginX, insetBlockStart: -marginTop }}>
      <canvas ref={canvasRef} className="kp-setting-switch-optical-canvas" aria-hidden="true" />
    </span>
  )
}
