type Rect = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>
export type GuidePreviewPlacement = { left: number; top: number; width: number; maxHeight: number }

/** Position the one compact Guide dialog around the visible part of its opener.
 * A tiny/retired anchor gets a bounded viewport fallback, never a grid scroll. */
export function placeGuideProgrammePreview(view: Rect, anchor: Rect | null, clip: Rect | null, measuredHeight: number): GuidePreviewPlacement {
  const gutter = 12, gap = 8
  const leftEdge = view.left + gutter, rightEdge = Math.max(leftEdge + 1, view.right - gutter)
  const topEdge = view.top + gutter, bottomEdge = Math.max(topEdge + 1, view.bottom - gutter)
  const width = Math.min(384, rightEdge - leftEdge)
  const maxHeight = Math.min(480, bottomEdge - topEdge)
  const desired = Math.min(maxHeight, Math.max(1, Number.isFinite(measuredHeight) ? measuredHeight : 320))
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))
  const fallback = { left: Math.round(leftEdge + (rightEdge - leftEdge - width) / 2), top: Math.round(topEdge + (bottomEdge - topEdge - desired) / 2), width, maxHeight }
  if (!anchor || !clip) return fallback
  const visible = { left: Math.max(view.left, clip.left, anchor.left), right: Math.min(view.right, clip.right, anchor.right),
    top: Math.max(view.top, clip.top, anchor.top), bottom: Math.min(view.bottom, clip.bottom, anchor.bottom) }
  if (visible.right <= visible.left || visible.bottom <= visible.top) return fallback
  const below = bottomEdge - visible.bottom - gap, above = visible.top - topEdge - gap
  if (Math.max(above, below) < Math.min(desired, 160)) return fallback
  const flip = below < desired && above > below
  const height = Math.min(maxHeight, flip ? above : below)
  return { left: Math.round(clamp(visible.left, leftEdge, rightEdge - width)), top: Math.round(flip ? visible.top - gap - Math.min(height, desired) : visible.bottom + gap), width, maxHeight: Math.floor(height) }
}
