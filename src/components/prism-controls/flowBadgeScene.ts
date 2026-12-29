import type { BadgeFrame } from './flowBadgeMaterial'

export type BadgeSceneRevision = string | number
export type BadgeSceneLease = Readonly<{
  owner: HTMLElement
  source: HTMLCanvasElement
  revision: BadgeSceneRevision
  signal: AbortSignal
  bounds: Readonly<{ left: number; top: number; width: number; height: number }>
  isCurrent: (owner: HTMLElement, source: HTMLCanvasElement, revision: BadgeSceneRevision) => boolean
}>
export type CapturedBadgeScene = BadgeSceneLease & { backingWidth: number; backingHeight: number }

const close = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= .25
export function captureBadgeScene(lease: BadgeSceneLease): CapturedBadgeScene {
  return { owner: lease.owner, source: lease.source, revision: lease.revision, signal: lease.signal,
    bounds: { ...lease.bounds }, isCurrent: lease.isCurrent,
    backingWidth: lease.source.width, backingHeight: lease.source.height }
}
export function sameBadgeScene(a: CapturedBadgeScene, b: CapturedBadgeScene): boolean {
  return a.owner === b.owner && a.source === b.source && a.revision === b.revision &&
    a.signal === b.signal && a.isCurrent === b.isCurrent &&
    a.backingWidth === b.backingWidth && a.backingHeight === b.backingHeight &&
    a.bounds.left === b.bounds.left && a.bounds.top === b.bounds.top &&
    a.bounds.width === b.bounds.width && a.bounds.height === b.bounds.height
}
export function sceneAncestry(...elements: HTMLElement[]): HTMLElement[] {
  const nodes = new Set<HTMLElement>()
  for (const element of elements) for (let node: HTMLElement | null = element; node; node = node.parentElement) nodes.add(node)
  return Array.from(nodes)
}
export function badgeSceneRetiredBy(records: MutationRecord[], ancestry: readonly HTMLElement[]): boolean {
  return records.some(record => record.type === 'childList'
    ? Array.from(record.removedNodes).some(node => ancestry.some(owned => owned === node))
    : ancestry.some(owned => owned === record.target))
}
const neutralEffect = (value: string) => !value || value === 'none' || value === 'normal'
function registrationUndistorted(source: HTMLCanvasElement, left: number, top: number, right: number, bottom: number) {
  for (let node: HTMLElement | null = source; node; node = node.parentElement) {
    const css = getComputedStyle(node)
    if (css.visibility !== 'visible' || css.display === 'none' || Number(css.opacity) !== 1 ||
      !neutralEffect(css.transform) || !neutralEffect(css.translate) || !neutralEffect(css.rotate) || !neutralEffect(css.scale) ||
      !neutralEffect(css.filter) || !neutralEffect(css.backdropFilter) || !neutralEffect(css.clipPath) ||
      !neutralEffect(css.maskImage) || !neutralEffect(css.mixBlendMode) || !neutralEffect(css.perspective) ||
      !neutralEffect(css.getPropertyValue('-webkit-mask-image')) || !neutralEffect(css.getPropertyValue('-webkit-filter')) ||
      !neutralEffect(css.getPropertyValue('-webkit-backdrop-filter')) || !neutralEffect(css.getPropertyValue('-webkit-transform')) ||
      !neutralEffect(css.getPropertyValue('-webkit-clip-path')) ||
      (css.clip && css.clip !== 'auto') || (css.zoom && css.zoom !== '1' && css.zoom !== 'normal') ||
      css.contentVisibility === 'hidden' || css.contentVisibility === 'auto') return false
    if (node === source) {
      if (css.objectFit !== 'fill' || [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius,
        css.borderBottomRightRadius].some(value => parseFloat(value) > 0) || [css.paddingLeft, css.paddingRight, css.paddingTop, css.paddingBottom,
        css.borderLeftWidth, css.borderRightWidth, css.borderTopWidth, css.borderBottomWidth].some(value => parseFloat(value) !== 0)) return false
    } else {
      const clipsX = css.overflowX !== 'visible', clipsY = css.overflowY !== 'visible'
      if (clipsX || clipsY) {
        // Rectangular containment is insufficient for rounded clipping.
        if ([css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius,
          css.borderBottomRightRadius].some(value => parseFloat(value) > 0)) return false
        const box = node.getBoundingClientRect(), x = box.left + node.clientLeft, y = box.top + node.clientTop
        if (clipsX && (left < x || right > x + node.clientWidth) || clipsY && (top < y || bottom > y + node.clientHeight)) return false
      }
    }
  }
  return true
}

/** Validate the exact live registration. Any unknown or stale condition fails closed. */
export function resolveBadgeScene(lease: CapturedBadgeScene, original: BadgeSceneLease, host: HTMLElement,
  output: HTMLCanvasElement, box: DOMRect, padX: number, padTop: number, padBottom: number): BadgeFrame['scene'] | null {
  const { owner, source, revision, signal, bounds } = lease
  if (!sameBadgeScene(lease, captureBadgeScene(original)) || !(signal instanceof AbortSignal) || signal.aborted ||
    !((typeof revision === 'number' && Number.isFinite(revision)) || (typeof revision === 'string' && revision.length > 0)) ||
    !lease.isCurrent(owner, source, revision) || !source.isConnected || !owner.isConnected || !host.isConnected ||
    source === output || source.ownerDocument !== host.ownerDocument || owner.ownerDocument !== host.ownerDocument ||
    host.closest('[data-kp-flow-badge-scene]') !== owner || source.closest('[data-kp-flow-badge-scene]') !== owner ||
    !owner.contains(source) || host.contains(source) || source.width !== lease.backingWidth || source.height !== lease.backingHeight ||
    !source.width || !source.height) return null
  const b = source.getBoundingClientRect()
  if (!(b.width > 0 && b.height > 0 && close(b.left, bounds.left) && close(b.top, bounds.top) &&
    close(b.width, bounds.width) && close(b.height, bounds.height)) ||
    Math.abs(source.width / b.width - source.height / b.height) > .02) return null
  const left = box.left - padX, top = box.top - padTop, right = box.right + padX, bottom = box.bottom + padBottom
  if (!registrationUndistorted(source, left, top, right, bottom)) return null
  const sx = (left - b.left) * source.width / b.width, sy = (top - b.top) * source.height / b.height
  const sw = (right - left) * source.width / b.width, sh = (bottom - top) * source.height / b.height
  if (sx < 0 || sy < 0 || sw <= 0 || sh <= 0 || sx + sw > source.width + .01 || sy + sh > source.height + .01) return null
  return { canvas: source, sx, sy, sw, sh }
}
