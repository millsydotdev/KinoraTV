// First-party switch material: sample the exact rail pixels painted into this
// canvas, not a DOM screenshot, invented backdrop, or upstream renderer.
// The scene outside the rail is transparent; this lens does not claim to
// refract arbitrary media, page content, or an unavailable native compositor.
export type SwitchRgba = readonly [number, number, number, number]
export type SwitchMaterialPalette = { track: SwitchRgba; accent: SwitchRgba; text: SwitchRgba; surface: SwitchRgba }
export type SwitchLensGeometry = { x: number; y: number; width: number; height: number; hold: number; tint: number; blur: number }
type Raster = { width: number; height: number; data: Uint8ClampedArray }
const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, Number.isFinite(n) ? n : lo))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const pearl: SwitchRgba = [255, 255, 255, 255]
const softRim: SwitchRgba = [233, 235, 239, 255]
const charcoal: SwitchRgba = [24, 31, 42, 255]
const blend = (a: SwitchRgba, b: SwitchRgba, t: number): SwitchRgba => [
  mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t), mix(a[3], b[3], t),
]
const light = (c: SwitchRgba) => {
  const linear = (v: number) => { const s = v / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4 }
  return .2126 * linear(c[0]) + .7152 * linear(c[1]) + .0722 * linear(c[2])
}
const color = (c: SwitchRgba, alpha = 1) => `rgba(${c[0]},${c[1]},${c[2]},${clamp(c[3] / 255 * alpha)})`
const smooth = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t) }

// Premultiplied bilinear interpolation avoids dark halos on the transparent
// margin and never clamps an outside lens ray onto the last rail pixel.
export function sampleSwitchRail(raster: Raster, x: number, y: number): SwitchRgba {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [0, 0, 0, 0]
  const left = Math.floor(x), top = Math.floor(y), fx = x - left, fy = y - top
  let r = 0, g = 0, b = 0, alpha = 0
  for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 1; dx++) {
    const px = left + dx, py = top + dy
    if (px < 0 || py < 0 || px >= raster.width || py >= raster.height) continue
    const i = (py * raster.width + px) * 4
    const a = (raster.data[i + 3] ?? 0) / 255 * (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy)
    alpha += a
    r += (raster.data[i] ?? 0) * a
    g += (raster.data[i + 1] ?? 0) * a
    b += (raster.data[i + 2] ?? 0) * a
  }
  return alpha > 0 ? [r / alpha, g / alpha, b / alpha, alpha * 255] : [0, 0, 0, 0]
}
function over(base: SwitchRgba, top: SwitchRgba): SwitchRgba {
  const a = top[3] / 255, b = base[3] / 255 * (1 - a), total = a + b
  return total > 0 ? [(top[0] * a + base[0] * b) / total,
    (top[1] * a + base[1] * b) / total, (top[2] * a + base[2] * b) / total, total * 255] : [0, 0, 0, 0]
}

// A capsule is a swept circle. The distance and its outward normal are
// independent of the reference implementation and derive from real size.
function capsule(x: number, y: number, lens: SwitchLensGeometry) {
  const radius = lens.height / 2
  const axis = Math.max(0, (lens.width - lens.height) / 2)
  const dx = x - lens.x, dy = y - lens.y
  const nx = dx - clamp(dx, -axis, axis), ny = dy
  const length = Math.hypot(nx, ny)
  return { distance: length - radius, nx: length > .0001 ? nx / length : 0, ny: length > .0001 ? ny / length : 0, radius }
}

export function switchLensRay(x: number, y: number, lens: SwitchLensGeometry) {
  const { distance, nx, ny, radius } = capsule(x, y, lens)
  const edge = smooth(1 + distance / Math.max(1, radius * .55))
  // Concentrate the deflection in the curved shoulder. The middle and
  // outside remain undistorted; the rail is deliberately the only source.
  const bend = distance <= 0 ? lens.hold * edge * radius * .38 : 0
  return { x: x - nx * bend, y: y - ny * bend, distance, edge, nx, ny }
}

export function shadeSwitchLensPixel(source: Raster, px: number, py: number, scale: number,
  lens: SwitchLensGeometry, rail: SwitchRgba, contrastInk: SwitchRgba = charcoal): SwitchRgba {
  const x = (px + .5) / scale, y = (py + .5) / scale
  const ray = switchLensRay(x, y, lens)
  const base = sampleSwitchRail(source, px, py)
  const coverage = clamp(.5 - ray.distance * scale)
  const hold = clamp(lens.hold)
  // The resting cap is fully frosted and sits flat; only the held clear lens
  // casts a contact shadow, matching the material's pressed-state transition.
  const shadowDistance = Math.max(0, capsule(x, y - 1.35, lens).distance)
  const shadow = [0, 0, 0, 255 * .23 * hold * Math.exp(-shadowDistance * shadowDistance / 5)] as const
  const under = over(base, shadow)
  if (coverage <= 0) return under
  const sx = ray.x * scale - .5, sy = ray.y * scale - .5
  const blur = clamp(lens.blur, 0, 12) * scale * .20 * lens.hold
  const locations = [[sx, sy], [sx + blur, sy], [sx - blur, sy], [sx, sy + blur], [sx, sy - blur]]
  let r = 0, g = 0, b = 0, a = 0
  for (const [u, v] of locations) {
    const c = sampleSwitchRail(source, u!, v!)
    const alpha = c[3] / 255
    a += alpha; r += c[0] * alpha; g += c[1] * alpha; b += c[2] * alpha
  }
  const sampled: SwitchRgba = a > 0 ? [r / a, g / a, b / a, a / locations.length * 255] : [0, 0, 0, 0]
  const tint = clamp(lens.tint)
  const contrast = (light(pearl) + .05) / (light(rail) + .05)
  const lowContrast = smooth((3 - contrast) / 1.4)
  // A narrow, token-derived edge keeps a white rest cap legible on pale rails
  // without introducing a broad dark shoulder or a directional rest shadow.
  const shoulder = smooth(ray.edge * ray.edge) * lowContrast * .12
  let frost = blend(blend(pearl, softRim, ray.edge * (.08 + .10 * hold)), contrastInk, shoulder)
  // Directional reflections belong to the clear/held state only.
  frost = blend(frost, pearl, Math.max(0, -ray.ny) * ray.edge * hold * .18)
  frost = blend(frost, charcoal, Math.max(0, ray.ny) * ray.edge * hold * .04)
  // Rest remains a legible pearl face; held glass transmits displaced rail
  // pixels. Where no rail exists, only transparent neutral frost is drawn.
  const pigment = mix(.97 + .025 * tint, .18 + .10 * lowContrast + .04 * tint, hold)
  const refracted: SwitchRgba = [sampled[0], sampled[1], sampled[2], sampled[3] * hold * .93 * coverage]
  const face: SwitchRgba = [frost[0], frost[1], frost[2], 255 * clamp(pigment + ray.edge * hold * .16) * coverage]
  return over(over(under, refracted), face)
}

export function readSwitchMaterialPalette(owner: HTMLElement, ctx: CanvasRenderingContext2D): SwitchMaterialPalette | null {
  const css = getComputedStyle(owner)
  const read = (...names: string[]): SwitchRgba | null => {
    for (const name of names) {
      const value = css.getPropertyValue(name).trim()
      if (!value || !CSS.supports('color', value)) continue
      ctx.clearRect(0, 0, 1, 1)
      // Canvas may reject a CSS-supported color expression. Confirm two
      // different sentinels converge, rather than accepting a stale color.
      ctx.fillStyle = '#010203'
      ctx.fillStyle = value
      const first = ctx.fillStyle
      ctx.fillStyle = '#a0b0c0'
      ctx.fillStyle = value
      if (ctx.fillStyle !== first) continue
      ctx.fillRect(0, 0, 1, 1)
      const d = ctx.getImageData(0, 0, 1, 1).data
      if (d[3]) return [d[0]!, d[1]!, d[2]!, d[3]!]
    }
    return null
  }
  const track = read('--switch-track-off', '--surface-input')
  const accent = read('--role-primary-action')
  const text = read('--text-primary')
  const surface = read('--surface-1')
  return track && accent && text && surface ? { track, accent, text, surface } : null
}

/** Paint and read actual owned rail pixels before the local lens samples them. */
export function drawSwitchMaterial(ctx: CanvasRenderingContext2D, scale: number,
  track: { x: number; y: number; width: number; height: number }, palette: SwitchMaterialPalette,
  position: number, lens: SwitchLensGeometry): boolean {
  if (!(scale > 0 && track.width > 0 && track.height > 0 && lens.width > 0 && lens.height > 0)) return false
  const { width, height } = ctx.canvas
  if (!width || !height || width * height > 500_000 || typeof ctx.roundRect !== 'function') return false
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.clearRect(0, 0, width / scale, height / scale)
  const rail = blend(palette.track, palette.accent, clamp(position))
  ctx.beginPath()
  ctx.roundRect(track.x, track.y, track.width, track.height, track.height / 2)
  ctx.fillStyle = color(rail)
  ctx.fill()
  // Keep the rail a clean, even role-token fill; the lens owns its own
  // reflected lighting and should not inherit a second track highlight.
  const source = ctx.getImageData(0, 0, width, height)
  if (!source.data.some((v, i) => i % 4 === 3 && v > 0)) return false
  const output = ctx.createImageData(width, height)
  output.data.set(source.data)
  const pad = 6
  const x0 = Math.max(0, Math.floor((lens.x - lens.width / 2 - pad) * scale))
  const y0 = Math.max(0, Math.floor((lens.y - lens.height / 2 - pad) * scale))
  const x1 = Math.min(width, Math.ceil((lens.x + lens.width / 2 + pad) * scale))
  const y1 = Math.min(height, Math.ceil((lens.y + lens.height / 2 + pad) * scale))
  if (x0 >= x1 || y0 >= y1) return false
  let witness: { x: number; y: number; index: number; difference: number } | null = null
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const index = (y * width + x) * 4
    output.data.set(shadeSwitchLensPixel(source, x, y, scale, lens, rail, palette.text), index)
    let difference = 0
    for (let channel = 0; channel < 4; channel++) difference = Math.max(difference,
      Math.abs((output.data[index + channel] ?? 0) - (source.data[index + channel] ?? 0)))
    // Require a changed, materially painted pixel so a renderer that only
    // drew the base rail (or silently dropped putImageData) cannot be ready.
    if ((output.data[index + 3] ?? 0) >= 64 && difference >= 8 && (!witness || difference > witness.difference))
      witness = { x, y, index, difference }
  }
  if (!witness) return false
  ctx.putImageData(output, 0, 0)
  // Verify the presented framebuffer, not just the input or CPU buffer.
  if (ctx.isContextLost?.()) return false
  const alphaAt = (x: number, y: number) => ctx.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data[3] ?? 0
  const actual = ctx.getImageData(witness.x, witness.y, 1, 1).data
  // Canvas premultiplication can briefly round RGB at fractional alpha.
  // Alpha and the actual altered pixel still must match the intended raster.
  const expectedIndex = witness.index
  const presented = actual.length === 4 && actual.every((value, channel) => Math.abs(value - (output.data[expectedIndex + channel] ?? 0)) <= (channel === 3 ? 1 : 4))
  return presented && alphaAt(lens.x, lens.y) > 0 && alphaAt(track.x + track.width / 2, track.y + track.height / 2) > 0
}
