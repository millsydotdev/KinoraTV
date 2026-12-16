import { uiScrollBehavior } from './motion'
export type TargetRect = { left: number; top: number; right: number; bottom: number; width: number; height: number; radius: number }
export type TourPosition = { left: number; top: number; arrowOffset: number; sideWidth?: number; maxHeight?: number; safeWidth?: number; placement: 'right' | 'left' | 'above' | 'below' | 'center' | 'dock' | 'sheet' }

export const rectOf = (element: HTMLElement): TargetRect => {
  // Keep the whole Source type picker clear while keyboard focus follows its checked radio.
  const spotlight = element.closest<HTMLElement>('[data-tour="source-type"] .type-picker') ?? element
  const rect = spotlight.getBoundingClientRect()
  const radius = Math.min(rect.width / 2, rect.height / 2, Number.parseFloat(window.getComputedStyle(spotlight).borderTopLeftRadius) || 0)
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height, radius }
}
// A target below a drawer's own scrollport can still be inside the viewport.
export const revealTourTarget = (element: HTMLElement, reduceMotion: boolean) => {
  // The virtual Guide elects a target from the user's current scroll window.
  // Do not let a delayed tour remeasurement recenter that scroll owner.
  if (element.matches('[data-tour="live-channel"][data-tour-scroll-owner="guide"]')) return
  const rect = element.getBoundingClientRect()
  const drawerScrollport = element.closest<HTMLElement>('[role="dialog"][aria-modal="true"] .sidebar-scrollable')
  if (drawerScrollport) {
    const bounds = drawerScrollport.getBoundingClientRect()
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
      // Keep the page behind the modal fixed while locating nested destinations.
      drawerScrollport.scrollTop += rect.top + rect.height / 2 - (bounds.top + bounds.height / 2)
    }
    return
  }
  if (rect.top < 0 || rect.bottom > window.innerHeight) {
    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: uiScrollBehavior(!reduceMotion) })
  }
}

export const sameRect = (left: TargetRect | null, right: TargetRect) => Boolean(left && left.left === right.left && left.top === right.top && left.right === right.right && left.bottom === right.bottom && left.width === right.width && left.height === right.height && left.radius === right.radius)

export function resolveTourTarget(selectors: readonly string[], scope: ParentNode = document): HTMLElement | null {
  return selectors
    .flatMap((selector) => {
      try { return Array.from(scope.querySelectorAll<HTMLElement>(selector)) } catch { return [] }
    })
    .find((candidate) => {
      if (!candidate || candidate.getClientRects().length === 0) return false
      if (candidate.closest('[inert], [aria-hidden="true"]')) return false
      if (candidate.closest('details:not([open]) > :not(summary)')) return false
      const rect = candidate.getBoundingClientRect()
      const style = window.getComputedStyle(candidate)
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < window.innerWidth
    }) ?? null
}

// Passive orientation never points at (or activates) a control. Keep the
// navigation edge free on desktop/TV; phones use a lower, safe-area sheet.
export function placeTourOverview({ viewLeft, viewTop, viewRight, viewBottom, safeWidth, safeHeight, width, height, sheet }: {
  viewLeft: number; viewTop: number; viewRight: number; viewBottom: number
  safeWidth: number; safeHeight: number; width: number; height: number; sheet: boolean
}): TourPosition {
  const maxHeight = Math.max(1, Math.floor(safeHeight * (sheet ? 0.65 : 0.75)))
  const visibleHeight = Math.min(height, maxHeight)
  return sheet
    ? { left: viewLeft, top: viewBottom - visibleHeight, arrowOffset: 0, safeWidth, maxHeight, placement: 'sheet' }
    : { left: viewRight - width, top: viewTop, arrowOffset: 0, safeWidth: width, maxHeight, placement: 'dock' }
}

type TourBounds = {
  viewLeft: number
  viewTop: number
  viewRight: number
  viewBottom: number
}

export function playbackSafeTourBottom(bounds: TourBounds, playback: TargetRect | null): number {
  if (!playback || playback.right <= bounds.viewLeft || playback.left >= bounds.viewRight ||
      playback.bottom <= bounds.viewTop || playback.top >= bounds.viewBottom) return bounds.viewBottom
  return Math.max(bounds.viewTop + 1, playback.top - 12)
}

/** When tall stacked targets leave no side or vertical lane, retain a short
 * scrollable top dock. Its inactive arrow cannot misrepresent the real anchor. */
export function placePackedTourDock(bounds: TourBounds & { width: number; sideWidth: number }, protectedRect: TargetRect): TourPosition | undefined {
  const lateral = Math.max(protectedRect.left - bounds.viewLeft - 16, bounds.viewRight - protectedRect.right - 16)
  const vertical = Math.max(protectedRect.top - bounds.viewTop - 14, bounds.viewBottom - protectedRect.bottom - 14)
  if (lateral >= Math.min(256, bounds.sideWidth) || vertical >= 144) return undefined
  return {
    left: bounds.viewLeft,
    top: bounds.viewTop,
    safeWidth: bounds.width,
    maxHeight: Math.min(112, bounds.viewBottom - bounds.viewTop),
    arrowOffset: 0,
    placement: 'dock',
  }
}

export function placeTourCallout({ targetRect, protectedRect, viewLeft, viewTop, viewRight, viewBottom, safeWidth, safeHeight, width, sideWidth, height, tv }: {
  targetRect: TargetRect | null
  protectedRect?: TargetRect
  viewLeft: number
  viewTop: number
  viewRight: number
  viewBottom: number
  safeWidth: number
  safeHeight: number
  width: number
  sideWidth: number
  height: number
  tv: boolean
}): TourPosition {
  const visibleHeight = Math.min(height, safeHeight)
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)))
  if (!targetRect || targetRect.bottom <= viewTop || targetRect.top >= viewBottom || targetRect.right <= viewLeft || targetRect.left >= viewRight) {
    return { left: viewLeft + (safeWidth - width) / 2, top: viewTop + (safeHeight - visibleHeight) / 2,
      safeWidth: width, maxHeight: safeHeight, arrowOffset: 0, placement: 'center' }
  }
  const exclusion = protectedRect ?? targetRect
  const rightSpace = viewRight - exclusion.right - 16
  const leftSpace = exclusion.left - viewLeft - 16
  const belowSpace = viewBottom - exclusion.bottom - 14
  const aboveSpace = exclusion.top - viewTop - 14
  const verticalTop = clamp(targetRect.top + (targetRect.height - visibleHeight) / 2, viewTop, viewBottom - visibleHeight)
  const minimumSideWidth = Math.max(aboveSpace, belowSpace) < height ? Math.min(tv ? 380 : 256, sideWidth) : sideWidth
  const sideArrow = clamp(targetRect.top + targetRect.height / 2 - verticalTop, 18, visibleHeight - 18)
  if (targetRect.left < viewLeft + safeWidth * 0.42 && rightSpace >= minimumSideWidth) {
    return { left: exclusion.right + 16, top: verticalTop, arrowOffset: sideArrow, sideWidth: Math.min(sideWidth, rightSpace), maxHeight: safeHeight, placement: 'right' }
  } else if (targetRect.right > viewLeft + safeWidth * 0.58 && leftSpace >= minimumSideWidth) {
    const available = Math.min(sideWidth, leftSpace)
    return { left: exclusion.left - available - 16, top: verticalTop, arrowOffset: sideArrow, sideWidth: available, maxHeight: safeHeight, placement: 'left' }
  } else {
    const below = belowSpace >= height || (aboveSpace < height && belowSpace >= aboveSpace)
    const maxHeight = Math.min(safeHeight, Math.max(64, below ? belowSpace : aboveSpace))
    const top = below ? exclusion.bottom + 14 : exclusion.top - Math.min(height, maxHeight) - 14
    const left = clamp(targetRect.left + (targetRect.width - width) / 2, viewLeft, viewRight - width)
    return { left, top: clamp(top, viewTop, viewBottom - Math.min(height, maxHeight)),
      safeWidth: width, arrowOffset: clamp(targetRect.left + targetRect.width / 2 - left, 18, width - 18), maxHeight, placement: below ? 'below' : 'above' }
  }
}
