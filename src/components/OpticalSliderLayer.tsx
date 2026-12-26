'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useOpticalLayerSettings } from './OpticalSearchLayer'
import { drawTrack, scaleOptics } from './vendor/liquid-glass-slider/draw'
import { PRESS, pressedLens, saturate, sliderOptics, stepSpring, type Spring } from './vendor/liquid-glass-slider/physics'
import { useGlassCanvas } from './vendor/liquid-glass-slider/useGlassCanvas'

const TRACK = 32
const UNIT = 12 / TRACK
const INPUT_BLOCK = 44
const REST = { w: 132, h: 68 }
const LENS = { w: 245, h: 120 }
const PRESS_LEAD = 22
const MARGIN = 10

type Palette = { track: string; accent: string; frostCenter: string; frostEdge: string }

function readPalette(element: HTMLElement | null): Palette | null {
  if (!element || typeof getComputedStyle !== 'function') return null
  const css = getComputedStyle(element)
  const pickHex = (name:string) => {
    const value=css.getPropertyValue(name).trim()
    return /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value)?value:null
  }
  const track=pickHex('--surface-3'),accent=pickHex('--progress-fill'),frostCenter=pickHex('--slider-thumb'),frostEdge=pickHex('--slider-thumb-border')
  return track&&accent&&frostCenter&&frostEdge?{track,accent,frostCenter,frostEdge}:null
}

/** The upstream WebGL slider plane is a decorative view; the native range remains the only input. */
function DedicatedSliderCanvas({ value, min, max, pressed, frostAmount, frostBlur }: {
  value: number
  min: number
  max: number
  pressed: boolean
  frostAmount: number
  frostBlur: number
}) {
  const [width, setWidth] = useState(0)
  const [deviceScale, setDeviceScale] = useState(1)
  const widthRef = useRef(0)
  const [direction, setDirection] = useState<'ltr' | 'rtl'>('ltr')
  const [palette, setPalette] = useState<Palette|null>(null)
  const fraction = max > min ? saturate((value - min) / (max - min)) : 0
  const sim = useRef({ value: { x: fraction, v: 0 } as Spring, press: { x: 0, v: 0 } as Spring })
  const specKey = JSON.stringify([width, deviceScale, value, min, max, pressed, direction, palette, frostAmount, frostBlur])
  const optical = useGlassCanvas({
    width: Math.max(width, 1),
    height: INPUT_BLOCK,
    unit: UNIT,
    cursorLight: false,
    step(dt, reducedMotion) {
      const target = pressed ? 1 : 0
      if (reducedMotion) {
        sim.current.value = { x: fraction, v: 0 }
        sim.current.press = { x: target, v: 0 }
        return false
      }
      const moving = stepSpring(sim.current.value, fraction, 30, 0.9, dt)
      const pressing = stepSpring(sim.current.press, target, PRESS.omega, PRESS.zeta, dt)
      return moving || pressing
    },
    draw(bg, _fg, tokens, _theme) {
      const rtl = direction === 'rtl'
      const physicalFraction = rtl ? 1 - sim.current.value.x : sim.current.value.x
      const lengthPx = Math.max(width, 1)
      const length = lengthPx / UNIT
      const y = 22 / UNIT
      if (rtl) {
        bg.save()
        bg.translate(lengthPx, 0)
        bg.scale(-1, 1)
        drawTrack(bg, { x: 0, y: 22, length: lengthPx, height: TRACK * UNIT, fillEnd: sim.current.value.x * lengthPx, track: palette?.track ?? tokens.track, accent: palette?.accent ?? tokens.accent })
        bg.restore()
      } else {
        drawTrack(bg, { x: 0, y: 22, length: lengthPx, height: TRACK * UNIT, fillEnd: sim.current.value.x * lengthPx, track: palette?.track ?? tokens.track, accent: palette?.accent ?? tokens.accent })
      }
      const press = saturate(sim.current.press.x)
      const centerPx = MARGIN + physicalFraction * Math.max(0, lengthPx - MARGIN * 2)
      const edgeRoom = Math.max(0, Math.min(centerPx, lengthPx - centerPx))
      const fullOptics = scaleOptics({ ...sliderOptics, frostBlur }, 1)
      const unbounded = pressedLens(sim.current.press.x, REST, LENS, frostAmount, fullOptics)
      const edgeScale = Math.min(
        1,
        edgeRoom / Math.max(unbounded.hx * UNIT, 0.5),
        (INPUT_BLOCK / 2) / Math.max(unbounded.hy * UNIT, 0.5),
      )
      const scale = Math.max(0.05, edgeScale)
      const optics = scale === 1 ? fullOptics : scaleOptics(fullOptics, scale)
      const lens = pressedLens(sim.current.press.x, { w: REST.w * scale, h: REST.h * scale }, { w: LENS.w * scale, h: LENS.h * scale }, frostAmount, optics)
      const lead = rtl ? PRESS_LEAD * press : -PRESS_LEAD * press
      const center = Math.max(lens.hx, Math.min(length - lens.hx, centerPx / UNIT + lead))
      return {
        ...lens,
        x: center,
        y,
        stretchX: 1,
        stretchY: 1,
        shiftX: 0,
        frostCenter: palette?.frostCenter ?? tokens.frostCenter,
        frostEdge: palette?.frostEdge ?? tokens.frostEdge,
      }
    },
  }, specKey)

  useEffect(() => {
    const canvas = optical.canvasRef.current
    const control = canvas?.closest('.kp-slider-control')
    const measure = () => {
      const rect = control?.getBoundingClientRect()
      const nextWidth = rect?.width ?? 0
      if (nextWidth !== widthRef.current) {
        control?.removeAttribute('data-glass-ready')
        canvas?.parentElement?.removeAttribute('data-glass-ready')
        widthRef.current = nextWidth
        setWidth(nextWidth)
      }
      const next = readPalette(canvas?.closest<HTMLElement>('.kp-slider') ?? null)
      setPalette(previous=>next&&previous&&Object.keys(next).every(key=>previous[key as keyof Palette]===next[key as keyof Palette])?previous:next)
      const nextDeviceScale = window.devicePixelRatio || 1
      setDeviceScale((previous) => previous === nextDeviceScale ? previous : nextDeviceScale)
      setDirection(getComputedStyle(canvas?.closest('.kp-slider') ?? document.documentElement).direction === 'rtl' ? 'rtl' : 'ltr')
    }
    measure()
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    if (control) resize?.observe(control)
    const root = document.documentElement
    const appearance = new MutationObserver(measure)
    appearance.observe(root, { attributes: true, attributeFilter: ['class', 'data-theme', 'dir', 'style'] })
    const owner = canvas?.closest('.kp-slider')
    if (owner && owner !== root) appearance.observe(owner, { attributes: true, attributeFilter: ['class', 'dir', 'style'] })
    window.addEventListener('resize', measure)
    return () => {
      resize?.disconnect()
      appearance.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [optical.canvasRef])

  useLayoutEffect(() => {
    const parent = optical.canvasRef.current?.closest('.kp-slider-control')
    if (!parent) return
    parent.toggleAttribute('data-glass-ready', palette !== null && width > 0 && optical.ready && !optical.failed)
    return () => parent.removeAttribute('data-glass-ready')
  }, [palette, width, optical.ready, optical.failed, optical.canvasRef])

  return (
    <div className="kp-slider-glass-plane" aria-hidden="true" data-glass-ready={palette !== null && width > 0 && optical.ready && !optical.failed ? 'true' : undefined}>
      <canvas ref={optical.canvasRef} className="kp-slider-glass-canvas" aria-hidden="true" />
    </div>
  )
}

/** The exact content-surface Appearance policy decides between real optics and native CSS fallback. */
export function OpticalSliderLayer({ value, min, max, disabled = false, pressed = false }: {
  value: number
  min: number
  max: number
  disabled?: boolean
  pressed?: boolean
}) {
  const glass = useOpticalLayerSettings('content')
  if (!glass || disabled) return null
  return <DedicatedSliderCanvas value={value} min={min} max={max} pressed={pressed} frostAmount={.90 + .09 * glass.tint} frostBlur={glass.blur} />
}
