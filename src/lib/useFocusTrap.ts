/**
 * Reusable WCAG 2.2 keyboard focus containment hook for custom modal overlays and drawers.
 * Captures trigger focus on open, traps Tab/Shift+Tab inside the container, and restores focus on close.
 * Strictly adheres to project typography standards: zero em-dashes.
 */

import { useEffect, useRef, type RefObject } from 'react'
import { getTopOverlay } from './overlayFocus'

const TRAP_FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(', ')

function isEligibleFocusTarget(el: HTMLElement): boolean {
  if (el.matches(':disabled')) return false
  for (let parent: HTMLElement | null = el; parent; parent = parent.parentElement) {
    if (parent.getAttribute('aria-hidden') === 'true' || parent.hasAttribute('inert') || parent.hidden) return false
    if (typeof window !== 'undefined') {
      const style = window.getComputedStyle(parent)
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false
    }
  }
  return true
}

function getTrapFocusables(container: HTMLElement): HTMLElement[] {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(TRAP_FOCUSABLE_SELECTOR))
  // A descendant can still match the focusable selector when an ancestor
  // removes its whole subtree from the accessibility tree or interaction.
  return nodes.filter(isEligibleFocusTarget)
}

export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
  canHandleTab?: () => boolean,
): void {
  const lastOutsideFocus = useRef<HTMLElement | null>(null)

  // Track the opener while the trap is closed. React may apply autofocus to a
  // newly mounted descendant before this hook's active effect runs.
  useEffect(() => {
    if (typeof document === 'undefined' || active) return
    const rememberOutsideFocus = (event: FocusEvent) => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return

      // React may focus an autofocus descendant before assigning the dialog's
      // ref during the same commit. Check containment after refs are attached.
      queueMicrotask(() => {
        if (!target.isConnected) return
        const container = containerRef.current
        if (!container || !container.contains(target)) {
          lastOutsideFocus.current = target
        }
      })
    }
    document.addEventListener('focusin', rememberOutsideFocus, true)
    return () => document.removeEventListener('focusin', rememberOutsideFocus, true)
  }, [containerRef, active])

  useEffect(() => {
    if (!active || typeof document === 'undefined') return
    const container = containerRef.current
    if (!container) return

    const focusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousFocus = focusedElement && !container.contains(focusedElement)
      ? focusedElement
      : lastOutsideFocus.current

    // An inaccessible descendant can already hold focus after native autofocus.
    const focusables = getTrapFocusables(container)
    const current = document.activeElement
    const currentIsEligible = current === container ||
      (current instanceof HTMLElement && focusables.includes(current))
    if (!currentIsEligible) {
      const requested = container.querySelector<HTMLElement>('[autofocus], [data-autofocus="true"]')
      const preferred = requested && focusables.includes(requested) ? requested : focusables[0] ?? container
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
      // Nested active traps share the document listener. Only the actual top
      // overlay may wrap focus; an outer trap must not briefly steal focus
      // before a child trap handles the same key event.
      if (e.key !== 'Tab' || e.defaultPrevented || getTopOverlay() !== container || canHandleTab?.() === false) return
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
      const focused = document.activeElement
      const trapStillOwnsFocus = focused === document.body || focused === document.documentElement ||
        focused === container ||
        (focused instanceof HTMLElement && container.contains(focused) && isEligibleFocusTarget(focused))
      if (trapStillOwnsFocus && previousFocus && document.contains(previousFocus) && isEligibleFocusTarget(previousFocus)) {
        try {
          previousFocus.focus()
        } catch {
          // Safe ignore
        }
      }
    }
  }, [containerRef, active, canHandleTab])
}
