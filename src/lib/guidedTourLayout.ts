import { uiScrollBehavior } from './motion'
export type TargetRect = { left: number; top: number; right: number; bottom: number; width: number; height: number; radius: number; clipped?: boolean }
export type TourPosition = { left: number; top: number; arrowOffset: number; sideWidth?: number; maxHeight?: number; safeWidth?: number; placement: 'right' | 'left' | 'above' | 'below' | 'center' | 'dock' | 'sheet' }

/** The rendered fixed border box must use the exact solver dimensions,
 * regardless of later material or responsive stylesheet width defaults. */
export function tourPositionConstraints(position: TourPosition) {
  const width = position.sideWidth ?? position.safeWidth
  return { width, maxWidth: width, minWidth: width === undefined ? undefined : 0,
    maxHeight: position.maxHeight, minHeight: position.maxHeight === undefined ? undefined : 0, boxSizing: 'border-box' as const }
}

export type TourViewport = { width: number; height: number; left: number; top: number; right: number; bottom: number }
type ClipBounds = { left: number; top: number; right: number; bottom: number }

export function readTourViewport(): TourViewport {
  if (typeof window === 'undefined') return { width: 1440, height: 900, left: 0, top: 0, right: 1440, bottom: 900 }
  const visual = window.visualViewport
  const left = visual?.offsetLeft ?? 0, top = visual?.offsetTop ?? 0
  return { width: window.innerWidth, height: window.innerHeight, left, top,
    right: left + (visual?.width ?? window.innerWidth), bottom: top + (visual?.height ?? window.innerHeight) }
}

/** The spotlight may only identify the portion actually visible in the
 * visual viewport and each clipping scroll container. Coordinates remain
 * layout-viewport coordinates for the fixed SVG and positioning layer. */
export function clipTourRect(rect: TargetRect, bounds: readonly ClipBounds[]): TargetRect | null {
  let {left, top, right, bottom} = rect
  for (const clip of bounds) {
    left = Math.max(left, clip.left); top = Math.max(top, clip.top)
    right = Math.min(right, clip.right); bottom = Math.min(bottom, clip.bottom)
  }
  if (right <= left || bottom <= top) return null
  const width = right - left, height = bottom - top
  return {left,top,right,bottom,width,height,radius:Math.min(rect.radius,width/2,height/2),...(left!==rect.left||top!==rect.top||right!==rect.right||bottom!==rect.bottom?{clipped:true}:{})}
}

const spotlightElement = (element: HTMLElement) => element.closest<HTMLElement>('[data-tour="source-type"] .type-picker') ?? element
const clipsOverflow = (value: string) => ['auto','scroll','hidden','clip','overlay'].includes(value)
const scrollsOverflow = (value: string) => ['auto','scroll','overlay'].includes(value)

function ancestorClips(element: HTMLElement): ClipBounds[] {
  const clips: ClipBounds[] = []
  for (let parent = element.parentElement; parent && parent !== document.body && parent !== document.documentElement; parent = parent.parentElement) {
    const style = window.getComputedStyle(parent)
    const x = clipsOverflow(style.overflowX || style.overflow), y = clipsOverflow(style.overflowY || style.overflow)
    const rect = parent.getBoundingClientRect()
    const left = rect.left + parent.clientLeft, top = rect.top + parent.clientTop
    clips.push({ left: x ? left : -Infinity, right: x ? left + parent.clientWidth : Infinity,
      top: y ? top : -Infinity, bottom: y ? top + parent.clientHeight : Infinity })
  }
  return clips
}

/** CSS visibility can change without geometry or ResizeObserver events.
 * Inspect computed state for both action and the larger spotlight group;
 * visibility may legitimately be overridden by a visible descendant. */
function renderedTourElement(element: HTMLElement): boolean {
  if (!element.isConnected || element.closest('[inert], [aria-hidden="true"], [hidden]') || element.getClientRects().length === 0) return false
  const style = window.getComputedStyle(element)
  return style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse'
}

/** Admit only within the visible modal authority. Nonmodal menus and
 * listboxes must never replace an active modal merely because they have a
 * higher numeric z-index. Native modal dialogs have browser top-layer
 * authority; unrelated concurrent CSS modal authorities are ambiguous.
 * Conservatively require containment in all rendered modal authorities
 * rather than guessing from numeric z-indices across stacking contexts.
 * Hit testing remains separate. */
export function tourModalAllows(element: HTMLElement): boolean {
  const doc = element.ownerDocument
  const native = [...doc.querySelectorAll<HTMLDialogElement>('dialog[open]')].filter(dialog => {
    try { return dialog.matches(':modal') } catch { return false }
  })
  if (native.length) {
    // Multiple unrelated native modals can have browser-defined top-layer
    // order that differs from DOM order. Never invent that order: only
    // admit a target owned by every active native modal.
    if (!native.every(modal => modal.contains(element))) return false
  }
  for (const modal of doc.querySelectorAll<HTMLElement>('[aria-modal="true"]')) {
    // A native top-layer modal supersedes unrelated document-layer CSS
    // modals. Nested CSS modal authority still applies inside that layer.
    if (native.length && !native.every(parent => parent === modal || parent.contains(modal))) continue
    if (renderedTourElement(modal) && !modal.contains(element)) return false
  }
  return true
}

/** Geometry alone cannot establish whether the actual tour action is usable:
 * a sticky surface, another modal or a player overlay can cover it without
 * moving or resizing the target. Ignore only this tour's own presentation
 * while measuring so moving its callout does not create a feedback loop.
 * A bounded set of actual hit points is a reachability witness, not a
 * complete pixel-visibility or physical-input certification. */
function hasTourHit(element: HTMLElement, viewport: TourViewport): boolean {
  const measured = element.getBoundingClientRect()
  const rect = clipTourRect({ left: measured.left, top: measured.top, right: measured.right,
    bottom: measured.bottom, width: measured.width, height: measured.height, radius: 0 },
    [viewport, ...ancestorClips(element)])
  if (!rect) return false
  const doc = element.ownerDocument
  if (typeof doc.elementsFromPoint !== 'function') return false
  const points = [[.5, .5], [.25, .25], [.75, .25], [.25, .75], [.75, .75]] as const
  return points.some(([x, y]) => {
    const hit = doc.elementsFromPoint(rect.left + rect.width * x, rect.top + rect.height * y)
      .find(node => !node.closest('.guided-tour-callout, [data-tour-spotlight]'))
    return Boolean(hit && (hit === element || element.contains(hit)))
  })
}

export function visibleTourRect(element: HTMLElement, viewport = readTourViewport()): TargetRect | null {
  const spotlight = spotlightElement(element)
  if (!renderedTourElement(element) || !renderedTourElement(spotlight) || !tourModalAllows(element) || !hasTourHit(element, viewport)) return null
  return clipTourRect(rectOf(element), [viewport, ...ancestorClips(spotlight)])
}

export const rectOf = (element: HTMLElement): TargetRect => {
  // Keep the whole Source type picker clear while keyboard focus follows its checked radio.
  const spotlight = spotlightElement(element)
  const rect = spotlight.getBoundingClientRect()
  const radius = Math.min(rect.width / 2, rect.height / 2, Number.parseFloat(window.getComputedStyle(spotlight).borderTopLeftRadius) || 0)
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height, radius }
}
// A target below a drawer's own scrollport can still be inside the viewport.
export const revealTourTarget = (element: HTMLElement, reduceMotion: boolean) => {
  if (!tourModalAllows(element)) return
  // The virtual Guide elects a target from the user's current scroll window.
  // Do not let a delayed tour remeasurement recenter that scroll owner.
  if (element.matches('[data-tour="live-channel"][data-tour-scroll-owner="guide"]')) return
  const viewport = readTourViewport()
  const rect = element.getBoundingClientRect()
  const drawerScrollport = element.closest<HTMLElement>('[role="dialog"][aria-modal="true"] .sidebar-scrollable')
  if (drawerScrollport) {
    const bounds = drawerScrollport.getBoundingClientRect()
    const top = Math.max(bounds.top,viewport.top), bottom = Math.min(bounds.bottom,viewport.bottom)
    if (bottom > top && (rect.top < top || rect.bottom > bottom)) {
      // Keep the page behind the modal fixed while locating nested destinations.
      drawerScrollport.scrollTop += rect.top + rect.height / 2 - (top + bottom) / 2
    }
    return
  }
  // A soft keyboard can shrink only visualViewport, leaving innerHeight
  // unchanged. Move ordinary nested scroll owners before measuring again.
  for (let parent = element.parentElement; parent && parent !== document.body && parent !== document.documentElement; parent = parent.parentElement) {
    const style = window.getComputedStyle(parent)
    const bounds = parent.getBoundingClientRect(), current = element.getBoundingClientRect()
    const top = Math.max(bounds.top + parent.clientTop,viewport.top)
    const bottom = Math.min(bounds.top + parent.clientTop + parent.clientHeight,viewport.bottom)
    const left = Math.max(bounds.left + parent.clientLeft,viewport.left)
    const right = Math.min(bounds.left + parent.clientLeft + parent.clientWidth,viewport.right)
    if (scrollsOverflow(style.overflowY || style.overflow) && parent.scrollHeight > parent.clientHeight && bottom > top && (current.top < top || current.bottom > bottom)) {
      parent.scrollTop += current.top + current.height / 2 - (top + bottom) / 2
    }
    if (scrollsOverflow(style.overflowX || style.overflow) && parent.scrollWidth > parent.clientWidth && right > left && (current.left < left || current.right > right)) {
      parent.scrollLeft += current.left + current.width / 2 - (left + right) / 2
    }
  }
  const remaining=element.getBoundingClientRect()
  if (remaining.top < viewport.top || remaining.bottom > viewport.bottom || remaining.left < viewport.left || remaining.right > viewport.right) {
    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: uiScrollBehavior(!reduceMotion) })
  }
}

export const sameRect = (left: TargetRect | null, right: TargetRect) => Boolean(left && left.left === right.left && left.top === right.top && left.right === right.right && left.bottom === right.bottom && left.width === right.width && left.height === right.height && left.radius === right.radius && Boolean(left.clipped)===Boolean(right.clipped))

export function resolveTourTarget(selectors: readonly string[], scope: ParentNode = document): HTMLElement | null {
  return selectors
    .flatMap((selector) => {
      try { return Array.from(scope.querySelectorAll<HTMLElement>(selector)) } catch { return [] }
    })
    .find((candidate) => {
      if (!candidate || !renderedTourElement(candidate) || !renderedTourElement(spotlightElement(candidate))) return false
      if (candidate.closest('details:not([open]) > :not(summary)')) return false
      const rect = candidate.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < window.innerWidth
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

/** When protected controls cannot fit an ordinary callout, prefer a short
 * measured free lane before the packed fallback. A detached dock has no
 * misleading pointer arrow. */
export function placePackedTourDock(bounds: TourBounds & { width: number; sideWidth: number; minimumDockHeight: number | null }, protectedRect: TargetRect): TourPosition | undefined {
  const lateral = Math.max(protectedRect.left - bounds.viewLeft - 16, bounds.viewRight - protectedRect.right - 16)
  const vertical = Math.max(protectedRect.top - bounds.viewTop - 14, bounds.viewBottom - protectedRect.bottom - 14)
  if (lateral >= Math.min(256, bounds.sideWidth) || vertical >= 144) return undefined
  // A detached dock needs no pointer clearance, but its actual enabled
  // actions (including enlarged or wrapped labels) must fit the scroll body.
  // The host measures that requirement; unknown geometry cannot admit a lane.
  const above = Math.floor(protectedRect.top - bounds.viewTop - 8)
  const below = Math.floor(bounds.viewBottom - protectedRect.bottom - 8)
  const free = Math.max(above, below)
  const safeHeight = bounds.viewBottom - bounds.viewTop
  const minimum = bounds.minimumDockHeight !== null && Number.isFinite(bounds.minimumDockHeight) &&
    bounds.minimumDockHeight > 0 ? Math.ceil(bounds.minimumDockHeight) : null
  const preferredHeight = Math.max(112, minimum ?? 0)
  if (minimum !== null && Math.min(free, safeHeight) >= minimum) {
    const maxHeight = Math.min(preferredHeight, free, safeHeight)
    return {
      left: bounds.viewLeft,
      top: above >= below ? bounds.viewTop : bounds.viewBottom - maxHeight,
      safeWidth: bounds.width,
      maxHeight,
      arrowOffset: 0,
      placement: 'dock',
    }
  }
  return {
    left: bounds.viewLeft,
    top: bounds.viewTop,
    safeWidth: bounds.width,
    maxHeight: Math.min(preferredHeight, safeHeight),
    arrowOffset: 0,
    placement: 'dock',
  }
}

/** The presets have scrolled out of view. If a full lane is available,
 * measure it against the visible draft actions without retargeting the tour. */
export function placeDetachedTourDock(bounds: Omit<Parameters<typeof placeTourCallout>[0], 'targetRect' | 'protectedRect'> & {
  minimumDockHeight: number | null
}, actions: TargetRect): TourPosition {
  const packed = placePackedTourDock(bounds, actions)
  if (packed) return packed
  const lane = placeTourCallout({ ...bounds, targetRect: actions, protectedRect: actions })
  return { ...lane, placement: 'dock', arrowOffset: 0 }
}

export function placeTourCallout({ targetRect, protectedRect, viewLeft, viewTop, viewRight, viewBottom, safeWidth, safeHeight, width, sideWidth, height, tv, minimumDockHeight }: {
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
  minimumDockHeight?: number | null
}): TourPosition {
  const visibleHeight = Math.min(height, safeHeight)
  if (safeHeight < 64 || safeWidth < 48) return { left:viewLeft, top:viewTop, safeWidth:Math.min(width,safeWidth), maxHeight:safeHeight, arrowOffset:0, placement:'dock' }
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
  if (protectedRect) {
    // Try the entire protected group's actual free lanes, not just the
    // spotlight's preferred side. Every returned pointed placement has
    // a border-box capacity that excludes the complete group and playback.
    const minimum = minimumDockHeight !== null && minimumDockHeight !== undefined &&
      Number.isFinite(minimumDockHeight) && minimumDockHeight > 0 ? Math.ceil(minimumDockHeight) :
        minimumDockHeight === null ? Math.max(64, Math.ceil(height)) : 64
    const side = (placement: 'left' | 'right'): TourPosition | undefined => {
      const space = placement === 'left' ? leftSpace : rightSpace
      if (space < minimumSideWidth || safeHeight < minimum) return undefined
      const available = Math.min(sideWidth, space)
      const fitHeight = Math.min(safeHeight, Math.max(height, minimum))
      const top = clamp(targetRect.top + (targetRect.height - fitHeight) / 2, viewTop, viewBottom - fitHeight)
      return {
        left: placement === 'left' ? exclusion.left - available - 16 : exclusion.right + 16,
        top, arrowOffset: clamp(targetRect.top + targetRect.height / 2 - top, 18, fitHeight - 18), sideWidth: available,
        maxHeight: viewBottom - top, placement,
      }
    }
    const vertical = (placement: 'above' | 'below'): TourPosition | undefined => {
      const space = placement === 'above' ? aboveSpace : belowSpace
      if (space < minimum) return undefined
      const maxHeight = Math.min(space, Math.max(height, minimum), safeHeight)
      if (maxHeight < minimum) return undefined
      const top = placement === 'above' ? exclusion.top - maxHeight - 14 : exclusion.bottom + 14
      const left = clamp(targetRect.left + (targetRect.width - width) / 2, viewLeft, viewRight - width)
      return { left, top, safeWidth: width, maxHeight,
        arrowOffset: clamp(targetRect.left + targetRect.width / 2 - left, 18, width - 18), placement }
    }
    const preferredSide = targetRect.left < viewLeft + safeWidth * 0.42 ? side('right')
      : targetRect.right > viewLeft + safeWidth * 0.58 ? side('left') : undefined
    const preferredVertical = belowSpace >= height || (aboveSpace < height && belowSpace >= aboveSpace) ? 'below' : 'above'
    const otherVertical = preferredVertical === 'below' ? 'above' : 'below'
    const fullVertical = (preferredVertical === 'above' ? aboveSpace : belowSpace) >= height
      ? vertical(preferredVertical) : undefined
    const oppositeSide = targetRect.left < viewLeft + safeWidth * 0.42 ? side('left') : side('right') ?? side('left')
    const admitted = preferredSide ?? fullVertical ?? oppositeSide ?? vertical(preferredVertical) ?? vertical(otherVertical)
    if (admitted) return admitted
    // No usable cleared lane: retain the existing explicitly detached
    // fallback rather than claim an overlapping arrow points safely.
    const maxHeight = Math.min(Math.max(112, minimum), safeHeight)
    return { left: viewLeft, top: viewTop, safeWidth: width, maxHeight, arrowOffset: 0, placement: 'dock' }
  }
  // A centered target normally prefers a vertical lane. In short viewports
  // use the wider clear side before docking across the target itself.
  const noVerticalLane = Math.max(aboveSpace, belowSpace) < 64
  if ((targetRect.left < viewLeft + safeWidth * 0.42 || (noVerticalLane && rightSpace >= leftSpace)) && rightSpace >= minimumSideWidth) {
    return { left: exclusion.right + 16, top: verticalTop, arrowOffset: sideArrow, sideWidth: Math.min(sideWidth, rightSpace), maxHeight: viewBottom - verticalTop, placement: 'right' }
  } else if ((targetRect.right > viewLeft + safeWidth * 0.58 || noVerticalLane) && leftSpace >= minimumSideWidth) {
    const available = Math.min(sideWidth, leftSpace)
    return { left: exclusion.left - available - 16, top: verticalTop, arrowOffset: sideArrow, sideWidth: available, maxHeight: viewBottom - verticalTop, placement: 'left' }
  } else {
    const below = belowSpace >= height || (aboveSpace < height && belowSpace >= aboveSpace)
    // Never point an arrow into a nonexistent lane. A detached, scrollable
    // dock is honest when all available sides are too small for a callout.
    if (noVerticalLane) {
      const maxHeight = Math.min(112,safeHeight)
      const visible = Math.min(height,maxHeight)
      return { left:viewLeft, top:below ? viewBottom-visible : viewTop, safeWidth:width, maxHeight, arrowOffset:0, placement:'dock' }
    }
    const maxHeight = Math.min(safeHeight, below ? belowSpace : aboveSpace)
    const top = below ? exclusion.bottom + 14 : exclusion.top - Math.min(height, maxHeight) - 14
    const left = clamp(targetRect.left + (targetRect.width - width) / 2, viewLeft, viewRight - width)
    return { left, top: clamp(top, viewTop, viewBottom - Math.min(height, maxHeight)),
      safeWidth: width, arrowOffset: clamp(targetRect.left + targetRect.width / 2 - left, 18, width - 18), maxHeight, placement: below ? 'below' : 'above' }
  }
}
