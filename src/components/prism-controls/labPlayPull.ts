import { useCallback, useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'

type PointerRun = {
  id: number
  startX: number
  startY: number
  bounds: DOMRect
  target: HTMLButtonElement
  dragged: boolean
}
const dragThreshold = 8
const projectionLimit = 5

function project(value: number) {
  return Math.max(-projectionLimit, Math.min(projectionLimit, value * 0.22))
}

/** Local Play study only. Do not opt product actions into gesture handling. */
export function useLabPlayPull(enabled: boolean, onActivate: () => void) {
  const active = useRef<PointerRun | null>(null)
  const suppressClick = useRef(false)
  const pendingFrame = useRef<number | null>(null)

  const reset = useCallback((run: PointerRun) => {
    if (pendingFrame.current !== null) cancelAnimationFrame(pendingFrame.current)
    pendingFrame.current = null
    run.target.style.removeProperty('--kp-lab-pull-x')
    run.target.style.removeProperty('--kp-lab-pull-y')
    run.target.removeAttribute('data-lab-pulling')
    if (run.target.hasPointerCapture(run.id)) run.target.releasePointerCapture(run.id)
  }, [])
  const cancelActive = useCallback(() => {
    const run = active.current
    active.current = null
    // Cancel is not a click. Clear any stale suppress flag so the next separate
    // activation after blur/disable is not accidentally swallowed.
    suppressClick.current = false
    if (run) reset(run)
  }, [reset])

  useEffect(() => {
    window.addEventListener('blur', cancelActive)
    return () => {
      window.removeEventListener('blur', cancelActive)
      cancelActive()
    }
  }, [cancelActive])

  useEffect(() => () => cancelActive(), [enabled, cancelActive])

  return {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      if (!event.isPrimary || event.button !== 0 || active.current) return
      suppressClick.current = false
      if (!enabled || event.pointerType !== 'mouse' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const target = event.currentTarget
      const root = target.ownerDocument.documentElement
      if (root.dataset.motion === 'reduce' || ['lightweight', 'solid'].includes(root.dataset.materialTier ?? '')
        || root.dataset.transparency === 'reduced' || root.dataset.materialAccessibilityFallback === 'active'
        || !target.setPointerCapture) return
      try { target.setPointerCapture(event.pointerId) } catch { return }
      active.current = {
        id: event.pointerId, startX: event.clientX, startY: event.clientY,
        bounds: target.getBoundingClientRect(), target, dragged: false,
      }
    },
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
      const run = active.current
      if (!run || run.id !== event.pointerId) return
      const x = event.clientX - run.startX
      const y = event.clientY - run.startY
      if (Math.hypot(x, y) >= dragThreshold) run.dragged = true
      if (!run.dragged) return
      if (pendingFrame.current !== null) cancelAnimationFrame(pendingFrame.current)
      pendingFrame.current = requestAnimationFrame(() => {
        pendingFrame.current = null
        if (active.current !== run) return
        run.target.dataset.labPulling = 'true'
        run.target.style.setProperty('--kp-lab-pull-x', `${project(x)}px`)
        run.target.style.setProperty('--kp-lab-pull-y', `${project(y)}px`)
      })
    },
    onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
      const run = active.current
      if (!run || run.id !== event.pointerId) return
      active.current = null
      const { left, right, top, bottom } = run.bounds
      const { clientX: x, clientY: y } = event
      suppressClick.current = run.dragged || x < left || x > right || y < top || y > bottom
      reset(run)
    },
    onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => {
      const run = active.current
      if (!run || run.id !== event.pointerId) return
      active.current = null
      // Pointer-cancel is not followed by a committed click. Keep cancellation
      // from suppressing the next independent pointer activation.
      suppressClick.current = false
      reset(run)
    },
    onLostPointerCapture: (event: PointerEvent<HTMLButtonElement>) => {
      const run = active.current
      if (!run || run.id !== event.pointerId) return
      active.current = null
      // Lost capture cancels the pull rather than completing a click.
      suppressClick.current = false
      reset(run)
    },
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (event.detail > 0 && suppressClick.current) {
        suppressClick.current = false
        return
      }
      onActivate()
    },
  }
}
