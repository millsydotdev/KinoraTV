'use client'

import { useLayoutEffect, useRef, useState } from 'react'

import { useGlassCanvas } from '../vendor/liquid-glass-slider/useGlassCanvas'
import { drawTrack } from '../vendor/liquid-glass-slider/draw'
import { PRESS, saturate, stepSpring, type Spring } from '../vendor/liquid-glass-slider/physics'
import type { SettingSwitchLensState } from './PrismSettingSwitch'
import { drawSettingSwitchRailSheen, resolveSettingSwitchFace, resolveSettingSwitchLens, resolveSettingSwitchOptics } from './settingSwitchOpticalFace'

// Geometry, spring and lens mapping follow upstream controls/Switch.tsx at
// 38ed8b9b2792e80cc6878230f395318a9c1d4d61. Shared pixels render through the
// separately MIT-attributed source port in vendor/liquid-glass-slider.
const TRACK = { w: 137, h: 60 }
const KNOB = { w: 81, h: 51 }
const PAD = (TRACK.h - KNOB.h) / 2
const MARGIN = { x: 60, top: 50, bottom: 130 }

type Palette = { track: string | null; accent: string | null; text: string | null; surface: string | null }

function readPalette(element: HTMLElement | null): Palette {
  if (!element || typeof getComputedStyle !== 'function') return { track: null, accent: null, text: null, surface: null }
  const css = getComputedStyle(element)
  return {
    track: css.getPropertyValue('--switch-track-off').trim() || css.getPropertyValue('--surface-input').trim() || null,
    accent: css.getPropertyValue('--role-primary-action').trim() || null,
    text: css.getPropertyValue('--text-primary').trim() || null,
    surface: css.getPropertyValue('--surface-1').trim() || null,
  }
}

/** Upstream Switch optical frame around Kinora's existing, sole native switch target. */
export function OpticalSettingSwitchLens({ pressed, dragging, position, trackHeight, lensWidth, lensHeight, tint, blur }: SettingSwitchLensState & { tint: number; blur: number }) {
  const [direction, setDirection] = useState<'ltr' | 'rtl'>('ltr')
  const [palette, setPalette] = useState<Palette>({ track: null, accent: null, text: null, surface: null })
  const [deviceScale, setDeviceScale] = useState(1)
  const unit = trackHeight / TRACK.h
  const width = (TRACK.w + MARGIN.x * 2) * unit
  const height = (TRACK.h + MARGIN.top + MARGIN.bottom) * unit
  const specKey = JSON.stringify([direction, palette, pressed, dragging, position, lensWidth, lensHeight, tint, blur, unit, deviceScale])
  const sim = useRef({ pos: { x: position, v: 0 } as Spring, press: { x: pressed ? 1 : 0, v: 0 } as Spring })
  const travel = TRACK.w - KNOB.w - PAD * 2
  const optics = resolveSettingSwitchOptics(blur, unit)

  const glass = useGlassCanvas({
    width,
    height,
    unit,
    cursorLight: true,
    step(dt, reducedMotion) {
      if (reducedMotion) {
        sim.current.pos = { x: position, v: 0 }
        sim.current.press = { x: pressed ? 1 : 0, v: 0 }
        return false
      }
      const posMoving = stepSpring(sim.current.pos, position, 15, 1 - 0.3, dt)
      const pressMoving = stepSpring(sim.current.press, pressed || dragging ? 1 : 0, PRESS.omega, PRESS.zeta, dt)
      return posMoving || pressMoving
    },
    draw(bg, _fg, tokens, _drawTheme) {
      const physicalPosition = direction === 'rtl' ? 1 - sim.current.pos.x : sim.current.pos.x
      drawTrack(bg, {
        x: MARGIN.x * unit,
        y: (MARGIN.top + TRACK.h / 2) * unit,
        length: TRACK.w * unit,
        height: TRACK.h * unit,
        fillEnd: (MARGIN.x + TRACK.w) * unit,
        track: palette.track || tokens.track,
        accent: palette.accent || tokens.accent,
        fillOpacity: saturate(sim.current.pos.x),
      })
      drawSettingSwitchRailSheen(bg, {
        x: MARGIN.x * unit, y: MARGIN.top * unit, width: TRACK.w * unit, height: TRACK.h * unit,
        text: palette.text || tokens.text, surface: palette.surface || tokens.surface, press: sim.current.press.x,
      })
      const face = resolveSettingSwitchFace({
        track: palette.track || tokens.track, accent: palette.accent || tokens.accent,
        text: palette.text || tokens.text, surface: palette.surface || tokens.surface,
        position: sim.current.pos.x, tint,
      })
      // The sole native host already supplies its actual 1.55x held lens
      // dimensions in CSS pixels. Restore these physical proportions instead
      // of silently using a second, smaller 1.2x optical target.
      const lens = resolveSettingSwitchLens(sim.current.press.x, KNOB, { w: lensWidth / unit, h: lensHeight / unit }, face, optics)
      return {
        ...lens,
        x: MARGIN.x + PAD + KNOB.w / 2 + physicalPosition * travel,
        y: MARGIN.top + TRACK.h / 2,
        stretchX: 1,
        stretchY: 1,
        shiftX: 0,
        // A control's moving face must remain distinct from its material track.
        // These are actual shader uniforms; press still morphs into genuinely refracting glass.
        frostCenter: face.center,
        frostEdge: face.edge,
        frostShoulder: face.shoulderPx / Math.max(unit,.001),
      }
    },
  }, specKey)
  const { canvasRef } = glass

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const track = canvas?.closest<HTMLElement>('.kp-setting-switch-track')
    const thumb = track?.querySelector<HTMLElement>('.kp-setting-switch-thumb')
    const ready = glass.ready && !glass.failed
    track?.toggleAttribute('data-glass-ready', ready)
    thumb?.toggleAttribute('data-glass-ready', ready)
    return () => {
      track?.removeAttribute('data-glass-ready')
      thumb?.removeAttribute('data-glass-ready')
    }
  }, [glass.ready, glass.failed])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const track = canvas?.closest<HTMLElement>('.kp-setting-switch-track')
    const refresh = () => {
      const owner = track?.closest<HTMLElement>('.kp-setting-switch')
      const root = document.documentElement
      setPalette((previous) => {
        const next = readPalette(owner ?? null)
        return previous.track === next.track && previous.accent === next.accent && previous.text === next.text && previous.surface === next.surface ? previous : next
      })
      setDirection(getComputedStyle(owner ?? root).direction === 'rtl' ? 'rtl' : 'ltr')
      const nextScale = window.devicePixelRatio || 1
      setDeviceScale((previous) => previous === nextScale ? previous : nextScale)
    }
    refresh()
    const observer = new MutationObserver(refresh)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'dir', 'style'] })
    const owner = track?.closest<HTMLElement>('.kp-setting-switch')
    if (owner) observer.observe(owner, { attributes: true, attributeFilter: ['class', 'dir', 'style'] })
    window.addEventListener('resize', refresh)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', refresh)
    }
  }, [])

  return (
    <span
      className="kp-setting-switch-optical-plane"
      data-glass-ready={glass.ready && !glass.failed ? 'true' : undefined}
      aria-hidden="true"
      style={{ inlineSize: width, blockSize: height, insetInlineStart: -MARGIN.x * unit, insetBlockStart: -MARGIN.top * unit }}
    >
      <canvas ref={canvasRef} className="kp-setting-switch-optical-canvas" aria-hidden="true" />
    </span>
  )
}
