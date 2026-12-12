'use client'

import { useCallback, useEffect, useRef } from 'react'



/**
 * Registers a canvas with the shared glass renderer. The spec is read fresh every
 * frame, so callers keep animation state in refs and simply return a new spec.
 */
export function useGlassCanvas(spec               , enabled         ) {
  const canvasRef = useRef                   (null)
  const specRef = useRef(spec)
  specRef.current = spec
  const handle = useRef                        (null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!enabled || !canvas) return
    let disposed = false
    // The renderer loads lazily: it is the control's own chunk, fetched when one is on the page.
    import('./runtime')
      .then(({ getGlassRuntime }) => disposed ? null : getGlassRuntime())
      .then((runtime) => !disposed && runtime ? runtime.createView(canvas, () => specRef.current) : null)
      .then((view) => {
        if (!view) return
        if (disposed) view.dispose()
        else handle.current = view
      })
      .catch(() => { /* The native control and CSS track remain visible. */ })
    return () => {
      disposed = true
      handle.current?.dispose()
      handle.current = null
    }
  }, [enabled])

  // Any React render (new props, theme, size) repaints once.
  useEffect(() => {
    handle.current?.invalidate()
  })

  const invalidate = useCallback(() => handle.current?.invalidate(), [])
  /** Running totals of GPU passes for this canvas (zero until the renderer is up). */
  const stats = useCallback(()                 => handle.current?.stats() ?? { renders: 0, ms: 0 }, [])
  return { canvasRef, invalidate, stats }
}
