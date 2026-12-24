/**
 * Reusable WCAG 2.2 keyboard focus containment hook for custom modal overlays and drawers.
 * Captures trigger focus on open, traps Tab/Shift+Tab inside the container, and restores focus on close.
 * Strictly adheres to project typography standards: zero em-dashes.
 */

import { useEffect, type RefObject } from 'react'

const TRAP_FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(', ')

function getTrapFocusables(container: HTMLElement): HTMLElement[] {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(TRAP_FOCUSABLE_SELECTOR))
  return nodes.filter((el) => {
    if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false
    const style = typeof window !== 'undefined' ? window.getComputedStyle(el) : null
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false
    return true
  })
}

export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
  canHandleTab?: () => boolean,
): void {
  useEffect(() => {
    if (!active || typeof document === 'undefined') return
    const container = containerRef.current
    if (!container) return

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null

    // Move focus inside container if not already contained
    if (!container.contains(document.activeElement)) {
      const focusables = getTrapFocusables(container)
      const preferred =
        container.querySelector<HTMLElement>('[autofocus], [data-autofocus="true"]') ??
        focusables[0] ??
        container
      if (preferred === container && !container.hasAttribute('tabindex')) {
        container.setAttribute('tabindex', '-1')
      }
      try {
        preferred.focus()
      } catch {
        // Safe ignore in non-interactive DOM environments
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || canHandleTab?.() === false) return
      const focusables = getTrapFocusables(container)
      if (focusables.length === 0) {
        e.preventDefault()
        return
      }
      const first = focusables[0]!
      const last = focusables[focusables.length - 1]!
      const current = document.activeElement as HTMLElement | null

      if (e.shiftKey) {
        if (!current || current === first || !container.contains(current)) {
          e.preventDefault()
          last.focus()
        }
      } else {
        if (!current || current === last || !container.contains(current)) {
          e.preventDefault()
          first.focus()
        }
      }
    }

    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      if (previousFocus && document.contains(previousFocus)) {
        try {
          previousFocus.focus()
        } catch {
          // Safe ignore
        }
      }
    }
  }, [containerRef, active, canHandleTab])
}
