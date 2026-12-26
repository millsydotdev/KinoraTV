'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import type { GlassViewHandle, GlassViewPhase, GlassViewSpec, GlassViewStats } from './runtime'

/**
 * Registers a canvas with the shared glass renderer. The spec is read fresh every
 * frame, so callers keep animation state in refs and simply return a new spec.
 *
 * `failed`: the glass cannot be drawn (no WebGL2, or its context was lost and has not come
 * back). The native range remains visible until an actual frame is copied to this canvas.
 */
export function useGlassCanvas(spec: GlassViewSpec, specKey: string) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const specRef = useRef(spec)
  specRef.current = spec
  const currentSpecKey = useRef(specKey)
  currentSpecKey.current = specKey
  const committedSpecKey = useRef(specKey)
  const handle = useRef<GlassViewHandle | null>(null)
  const [failed, setFailed] = useState(false)
  const [readyKey, setReadyKey] = useState<string | null>(null)
  const ready = readyKey === specKey

  const markPhase = (phase: GlassViewPhase) => {
    const canvas = canvasRef.current
    if (canvas) canvas.dataset.glassPhase = phase
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let disposed = false
    markPhase('runtime-loading')
    // The renderer loads lazily: it is the control's own chunk, fetched when one is on the page.
    import('./runtime')
      .then(({ getGlassRuntime }) => {
        markPhase('runtime-loaded')
        const runtime = getGlassRuntime()
        markPhase('runtime-created')
        return runtime
      })
      .then((runtime) => {
        markPhase('creating-view')
        return runtime.createView(canvas, () => specRef.current, (gone) => {
          if (disposed) return
          setFailed(gone)
          if (gone) {
            // Drop ownership synchronously on context loss/presentation failure so no
            // browser paint can leave native controls hidden behind a dead canvas.
            const owner = canvas.closest<HTMLElement>('[data-glass-host]')
            const readyAncestor = canvas.closest<HTMLElement>('[data-glass-ready]')
            for (const element of [owner, readyAncestor]) {
              element?.removeAttribute('data-glass-ready')
              element?.querySelectorAll<HTMLElement>('[data-glass-ready]').forEach((child) => child.removeAttribute('data-glass-ready'))
            }
            setReadyKey(null)
          }
          else markPhase('context-restored')
        }, markPhase, () => {
          if (!disposed) {
            setFailed(false)
            setReadyKey(currentSpecKey.current)
          }
        })
      })
      .then((view) => {
        if (disposed) view.dispose()
        else {
          handle.current = view
          markPhase('view-created')
        }
      })
      .catch((error) => {
        console.warn('Liquid glass renderer unavailable', error)
        if (!disposed) {
          setFailed(true)
          setReadyKey(null)
          markPhase('fallback')
        }
      })
    return () => {
      disposed = true
      handle.current?.dispose()
      handle.current = null
    }
  }, [])

  // Hide the previous frame before paint when any geometry, value, direction, or material input changes.
  useLayoutEffect(() => {
    if (committedSpecKey.current === specKey) return
    committedSpecKey.current = specKey
    markPhase('awaiting-current-frame')
    // Drop the previous key in the same layout phase. The renderer must also forget its
    // ready bit; otherwise it will draw a new spec but never announce the new frame.
    setReadyKey(null)
    handle.current?.invalidate(true)
  }, [specKey])

  const invalidate = useCallback(() => handle.current?.invalidate(), [])
  /** Running totals of GPU passes for this canvas (zero until the renderer is up). */
  const stats = useCallback((): GlassViewStats => handle.current?.stats() ?? { renders: 0, ms: 0 }, [])
  return { canvasRef, invalidate, stats, failed, ready }
}
