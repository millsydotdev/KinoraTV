/* Pinned Liquid Glass UI Switch, with a native Kinora adapter. See ../UPSTREAM.md. */
import { useRef } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'
import { drawTrack, scaleOptics } from './glass/draw'
import { PRESS, pressedLens, saturate, sliderOptics, stepSpring } from './glass/physics'
import { useGlassCanvas } from './glass/useGlassCanvas'

const TRACK = { w: 137, h: 60 }
const KNOB = { w: 81, h: 51 }
const PAD = (TRACK.h - KNOB.h) / 2
const MARGIN = { x: 60, top: 50, bottom: 130 }
const HEIGHT = 28
const unit = HEIGHT / TRACK.h
const width = TRACK.w * unit
const travel = TRACK.w - KNOB.w - PAD * 2

export function NativeGlassSwitch({ checked: on, onChange, label, optical, disabled = false }) {
  const sim = useRef({ pos: { x: on ? 1 : 0, v: 0 }, press: { x: 0, v: 0 }, pressed: false })
  const { canvasRef, invalidate } = useGlassCanvas({
    width: (TRACK.w + MARGIN.x * 2) * unit,
    height: (TRACK.h + MARGIN.top + MARGIN.bottom) * unit,
    unit,
    cursorLight: false,
    step(dt, reduced) {
      const s = sim.current
      const target = on ? 1 : 0
      if (reduced) {
        s.pos = { x: target, v: 0 }
        s.press = { x: s.pressed ? 1 : 0, v: 0 }
        return false
      }
      const travelling = Math.abs(s.pos.x - target) > 0.08
      const moved = stepSpring(s.pos, target, 15, 1 - 0.3, dt)
      const pressed = stepSpring(s.press, s.pressed || travelling ? 1 : 0, PRESS.omega, PRESS.zeta, dt)
      return moved || pressed
    },
    draw(bg, _fg, tokens) {
      const s = sim.current
      drawTrack(bg, {
        x: MARGIN.x * unit,
        y: (MARGIN.top + TRACK.h / 2) * unit,
        length: width,
        height: HEIGHT,
        fillEnd: (MARGIN.x + TRACK.w) * unit,
        track: tokens.track,
        accent: tokens.accent,
        fillOpacity: saturate(s.pos.x),
      })
      const lensScale = 1.55
      const k = (KNOB.h * lensScale) / 120
      const optics = { ...scaleOptics(sliderOptics, k), refraction: 26, cornerRadius: 999 }
      const lens = pressedLens(s.press.x, KNOB, { w: KNOB.w * lensScale, h: KNOB.h * lensScale }, 1, optics)
      return {
        ...lens,
        x: MARGIN.x + PAD + KNOB.w / 2 + s.pos.x * travel,
        y: MARGIN.top + TRACK.h / 2,
        stretchX: 1,
        stretchY: 1,
        shiftX: 0,
        frostCenter: '#ffffff',
        frostEdge: '#e9ebef',
      }
    },
  }, optical)
  const press = (value) => {
    sim.current.pressed = value
    if (optical) invalidate()
  }
  // One stable native input delegates activation, focus and persistence to
  // the browser and Kinora. The upstream renderer paints its real state.
  return jsxs('label', {
    className: 'kinora-optical-switch',
    children: [
      jsx('input', {
        type: 'checkbox',
        role: 'switch',
        'aria-label': label,
        checked: on,
        disabled,
        onChange: (event) => onChange(event.currentTarget.checked),
        onPointerDown: (event) => { if (event.button === 0) press(true) },
        onPointerUp: () => press(false),
        onPointerCancel: () => press(false),
        onPointerLeave: () => press(false),
        onBlur: () => press(false),
        onKeyDown: (event) => {
          if (event.key === ' ' && !event.repeat) press(true)
          if (event.key === 'Enter' && !event.ctrlKey && !event.altKey && !event.metaKey) {
            event.preventDefault()
            if (!event.repeat) event.currentTarget.click()
          }
        },
        onKeyUp: (event) => { if (event.key === ' ') press(false) },
      }),
      jsx('span', { className: 'kinora-optical-switch-track', 'aria-hidden': true }),
      optical && jsx('canvas', { className: 'kinora-optical-switch-canvas', ref: canvasRef, 'aria-hidden': true }),
    ],
  })
}
