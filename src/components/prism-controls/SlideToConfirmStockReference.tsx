import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'
import { PrismSceneDecoration, type PrismSceneOptions } from './PrismSceneDecoration'
import './slide-to-confirm-stock-reference.css'

type SlideState = 'idle' | 'pending' | 'success'
const chevron = [9.5, 5.5, 16, 12, 9.5, 18.5]
const check = [4.5, 12.75, 10.5, 18.75, 19.5, 5.25]
function markPath(amount: number) {
  const points = chevron.map((start, index) => +(start + ((check[index] ?? start) - start) * amount).toFixed(2))
  return `M${points[0]} ${points[1]}L${points[2]} ${points[3]}L${points[4]} ${points[5]}`
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return reduced
}

/** A restrained underdamped spring for fill, membrane, and check morph motion. */
function useSpringValue(target: number, reduced: boolean) {
  const [value, setValue] = useState(target)
  const [velocity, setVelocity] = useState(0)
  const current = useRef(target)
  const speed = useRef(0)
  useEffect(() => {
    if (reduced) {
      current.current = target
      speed.current = 0
      setValue(target)
      setVelocity(0)
      return
    }
    let frame = 0
    let previous = 0
    const tick = (time: number) => {
      const dt = previous ? Math.min((time - previous) / 1000, 1 / 30) : 1 / 60
      previous = time
      const omega = 17, damping = 0.8
      const acceleration = (target - current.current) * omega * omega - 2 * damping * omega * speed.current
      speed.current += acceleration * dt
      current.current += speed.current * dt
      if (Math.abs(target - current.current) < 0.001 && Math.abs(speed.current) < 0.01) {
        current.current = target
        speed.current = 0
      }
      setValue(current.current)
      setVelocity(speed.current)
      if (current.current !== target || speed.current !== 0) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, reduced])
  return [value, velocity] as const
}

/** Pinned compact demo contract. This opt-in DEV specimen never performs a product action. */
export function SlideToConfirmStockReference({ optical }: { optical?: PrismSceneOptions }) {
  const [value, setValue] = useState(0)
  const [state, setState] = useState<SlideState>('idle')
  const [trackWidth, setTrackWidth] = useState(256)
  const [opticalReady, setOpticalReady] = useState(false)
  const reducedMotion = useReducedMotion()
  const [paintProgress, progressVelocity] = useSpringValue(value, reducedMotion)
  const [membrane] = useSpringValue(value > 0 && value < 100 ? Math.sin(Math.PI * value / 100) : 0, reducedMotion)
  const [checkMorph] = useSpringValue(state === 'success' ? 1 : 0, reducedMotion)
  const hintId = useId()
  const timers = useRef<number[]>([])
  const holdTimers = useRef<number[]>([])
  const committed = useRef(false)
  const trackRef = useRef<HTMLDivElement>(null)

  function clearTimers() {
    for (const timer of timers.current) window.clearTimeout(timer)
    timers.current = []
    clearHoldTimers()
  }

  function clearHoldTimers() {
    for (const timer of holdTimers.current) window.clearTimeout(timer)
    holdTimers.current = []
  }

  useEffect(() => () => clearTimers(), [])
  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track || typeof ResizeObserver === 'undefined') return
    const measure = () => setTrackWidth(track.clientWidth || 256)
    const observer = new ResizeObserver(measure)
    observer.observe(track)
    measure()
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track || !optical?.scene) { setOpticalReady(false); return }
    const readReady = () => setOpticalReady(!!track.querySelector('canvas[data-optical-ready]'))
    const observer = new MutationObserver(readReady)
    observer.observe(track, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-optical-ready'] })
    readReady()
    return () => observer.disconnect()
  }, [optical?.scene])

  function reset() {
    clearTimers()
    committed.current = false
    setState('idle')
    setValue(0)
  }

  function confirm() {
    if (state !== 'idle' || committed.current) return
    committed.current = true
    setState('pending')
    setValue(100)
    // The pinned demo waits 1.4s, then resets 2.6s after success. It has no side effects.
    const pending = window.setTimeout(() => {
      setState('success')
      const resetTimer = window.setTimeout(reset, 2600)
      timers.current.push(resetTimer)
    }, 1400)
    timers.current.push(pending)
  }

  function update(next: number) {
    if (state !== 'idle') return
    const clamped = Math.max(0, Math.min(100, next))
    setValue(clamped)
    if (clamped >= 90) confirm()
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (state !== 'idle') return
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault()
      update(value + 10)
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault()
      update(value - 10)
    } else if (event.key === 'Home') {
      event.preventDefault()
      update(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      confirm()
    } else if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
      event.preventDefault()
      clearHoldTimers()
      const started = performance.now()
      const tick = () => {
        const fraction = Math.min(1, (performance.now() - started) / 900)
        setValue(Math.round(fraction * 10) * 10)
        if (fraction >= 1) confirm()
        else holdTimers.current.push(window.setTimeout(tick, 30))
      }
      holdTimers.current.push(window.setTimeout(tick, 30))
    }
  }

  function onKeyUp(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' || event.key === ' ') {
      clearHoldTimers()
      if (state === 'idle' && value < 100) setValue(0)
    }
  }

  const status = state === 'pending' ? 'Sending' : state === 'success' ? 'Sent' : 'Send'
  const stretchX = reducedMotion ? 0 : Math.min(0.2, Math.abs(progressVelocity) / 650)
  const stretchY = reducedMotion ? 0 : stretchX * 0.6
  const opticalHost = !!optical?.scene
  const opticalOptions = optical ? { ...optical, material: 'hybrid' as const, tint: optical.tint ?? [50, 145, 255] as const,
    edgeFamily: 'slider' as const, profile: 'slide-thumb-dark' as const } : undefined

  return <section className="kp-slide-reference" data-slide-reference-state={state} data-slide-reference-value={value}
    aria-label="Slide to confirm reference specimen">
    <p id={hintId} className="kp-slide-reference-hint">Slide to send. Use arrow keys to move; Home returns; End confirms; hold Enter or Space to slide.</p>
    <div ref={trackRef} className="kp-slide-reference-track" data-optical-ready={opticalReady ? '' : undefined}
      data-state={state} data-progress={value > 0 ? '' : undefined}
      style={{ '--membrane-spread': `${membrane * 3}px` } as CSSProperties}>
      <div className="kp-slide-reference-fill" aria-hidden="true"
        style={{ inlineSize: `${48 + Math.max(0, trackWidth - 96) * paintProgress / 100}px` }} />
      <span className="kp-slide-reference-copy" aria-hidden="true">{status}</span>
      <span className={`kp-slide-reference-thumb${opticalHost ? ' kp-scene-host' : ''}`} aria-hidden="true"
        style={{ insetInlineStart: `${4 + Math.max(0, trackWidth - 96) * paintProgress / 100}px`, transform: `scale(${1 + stretchX}, ${1 - stretchY})` }}>
        {opticalOptions && <PrismSceneDecoration options={opticalOptions} defaultRadius={44} defaultMaterial="hybrid" family="button" />}
        {state === 'pending' ? <span className="kp-slide-reference-spinner" /> :
          <svg viewBox="0 0 24 24"><path d={markPath(checkMorph)} /></svg>}
      </span>
      <input className="kp-slide-reference-range" type="range" min={0} max={100} step={10} value={value}
        aria-label="Send" aria-describedby={hintId} aria-valuetext={status} aria-busy={state === 'pending' || undefined}
        aria-disabled={state !== 'idle' || undefined} onChange={event => update(Number(event.currentTarget.value))}
        onKeyDown={onKeyDown} onKeyUp={onKeyUp} onBlur={() => { clearHoldTimers(); if (state === 'idle' && value < 100) setValue(0) }} />
    </div>
    <span className="kp-slide-reference-status" role="status" aria-live="polite">{state === 'idle' ? '' : status}</span>
    <p className="kp-slide-reference-provenance">Pinned compact demo · synthetic action only</p>
  </section>
}
