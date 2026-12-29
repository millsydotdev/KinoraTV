// First-party promotional badge material. The actual moving text and square
// separator are painted into a local source raster before the capsule bends
// those pixels. Optional scene pixels come only from a designated owned canvas.
export type BadgeRgba = readonly [number, number, number, number]
export type BadgeRaster = { width: number; height: number; data: Uint8ClampedArray }
export type FlowClock = { phase: number; rate: number }
/** The same explicit full optical material authority as other Prism surfaces. */
export function badgeOpticalPolicy(data: DOMStringMap): boolean {
  return data.materialTier === 'full' && data.materialStyle === 'optical' &&
    data.materialCapability === 'backdrop' && data.materialAccessibilityFallback === 'inactive' &&
    data.transparency === 'full' && data.prismContentTier === 'full'
}
const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, Number.isFinite(n) ? n : lo))
const smooth = (n: number) => { const x = clamp(n); return x * x * (3 - 2 * x) }
/** Translate the reference shader's mip level to the local base-raster blur.
 * Its badge is only 22px tall in an 80-design-unit lens, so blurEdge=2.2
 * resolves to LOD 0 at DPR 1; applying 2.2 CSS pixels of blur is not equivalent. */
export function badgeEdgeBlurSpread(height: number, scale: number, edge: number) {
  const unit = Math.max(0, height) / 80
  const lod = Math.max(0, 2.2 * clamp(edge) ** 1.3 + Math.log2(Math.max(unit * scale / 2.27, 1e-3)))
  return 2 ** lod - 1
}
/** The 80-unit lens uses a 1.35 × 80/120 shadow multiplier. The 80s cancel. */
export function badgeShadowMetrics(height: number) {
  const unit = Math.max(0, height) / 120
  return { offset: 12 * 1.35 * unit, softness: 30 * 1.35 * unit }
}
/** Match the pinned shader's one-device-pixel smoothstep mask, including the
 * wider antialias footprint at rounded corners. `distance` is in CSS pixels. */
export function badgeEdgeCoverage(distance: number, nx: number, ny: number, scale: number) {
  const dpr = Number.isFinite(scale) && scale > 0 ? scale : 1
  const aa = Math.max((Math.abs(nx) + Math.abs(ny)) / dpr, 1e-3)
  return 1 - smooth((distance + aa) / (2 * aa))
}
/** Channel separation used by the stock badge shader: dispersion is 0.12,
 * its channel offset is 0.35 of the refracted ray, and OPTICS is 0.9. */
export function badgeChromaticShift(height: number, scale: number, edge: number) {
  return 22 * .9 * .12 * .35 * (Math.max(0, height) / 80) * Math.max(0, scale) * clamp(edge) ** 1.6
}
export function advanceBadgeClock(clock: FlowClock, elapsed: number, speed: number, hovered: boolean, still: boolean): FlowClock {
  if (still || speed<=0) return {phase:clock.phase,rate:1}
  const dt = clamp(elapsed, 0, .1), target = hovered ? 3.5 : 1
  const rate = clock.rate + (target - clock.rate) * Math.min(1, dt * 1.6)
  return { rate, phase: ((clock.phase + clamp(speed, 0, 2) * rate * dt) % 1 + 1) % 1 }
}
/** A delayed animation frame must not skip through a loop. The live
 * controller retains its velocity when suspended. */
export function advanceBadgeFrame(clock:FlowClock,elapsed:number,speed:number,hovered:boolean,still:boolean) {
  return still ? clock : advanceBadgeClock(clock, Math.min(1/30,elapsed),speed,hovered,false)
}
export const badgeRepeatWidth = (textWidth: number) => textWidth + 12 // 4px square, 4px gap on each side
export function badgeCapsuleRay(px: number, py: number, width: number, height: number) {
  const radius = height / 2, halfAxis = Math.max(0, (width - height) / 2)
  const dx = px - width / 2, dy = py - height / 2
  const sx = dx - clamp(dx, -halfAxis, halfAxis), length = Math.hypot(sx, dy)
  const nx = length ? sx / length : 0, ny = length ? dy / length : 0
  const distance = length - radius
  // A nearly hemispherical shoulder is broad on a 22px lens. Sample
  // towards its interior, while the centre remains sharp and slightly
  // magnified. All distances below are in CSS pixels, independent of DPR.
  const bevel = height * .42
  // The refracting strip is a fraction of the rounded shoulder.
  // Magnification spans the shoulder, refraction only its outer portion.
  const edge = smooth(1 + distance / Math.max(.5, bevel * .35))
  const bend = height * .2475 * edge ** 1.6
  const rise = clamp(-distance / bevel) ** (1/1.4)
  const zoom = 1 + .10 * Math.sqrt(rise*(2-rise))
  return distance > 0 ? { x: px, y: py, nx, ny, distance, edge } : {
    x: width / 2 + dx / zoom - nx * bend,
    y: height / 2 + dy / zoom - ny * bend,
    nx, ny, distance, edge,
  }
}
export function sampleBadgeRaster(source: BadgeRaster, x: number, y: number): BadgeRgba {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [0, 0, 0, 0]
  const left = Math.floor(x), top = Math.floor(y), fx = x - left, fy = y - top
  let alpha = 0, r = 0, g = 0, b = 0
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    const px = left + i, py = top + j
    if (px < 0 || py < 0 || px >= source.width || py >= source.height) continue
    const index = (py * source.width + px) * 4
    const a = (source.data[index + 3] ?? 0) / 255 * (i ? fx : 1 - fx) * (j ? fy : 1 - fy)
    alpha += a; r += (source.data[index] ?? 0) * a; g += (source.data[index + 1] ?? 0) * a; b += (source.data[index + 2] ?? 0) * a
  }
  return alpha ? [r / alpha, g / alpha, b / alpha, alpha * 255] : [0, 0, 0, 0]
}
function over(base: BadgeRgba, top: BadgeRgba): BadgeRgba {
  const a = top[3] / 255, b = base[3] / 255 * (1 - a), total = a + b
  return total ? [(top[0] * a + base[0] * b) / total, (top[1] * a + base[1] * b) / total,
    (top[2] * a + base[2] * b) / total, total * 255] : [0, 0, 0, 0]
}
export type BadgeFrame = {
  width: number; height: number; padX: number; padTop: number; scale: number;
  label: string; paint: string; ink: string; separator: string; font: string; tracking: string;
  tint: number; phase: number; still: boolean; direction: CanvasDirection;
  /** Already-owned scene sample; geometry maps actual rendered scene pixels. */
  scene?: { canvas: HTMLCanvasElement; sx: number; sy: number; sw: number; sh: number };
}
/** The shoulder gathers nearby *actual* source pixels. The centre is
 * a single sharp bilinear sample; there is no uniform text/face blur. */
function gatherShoulder(source: BadgeRaster, u: number, v: number, spread: number): BadgeRgba {
  const middle = sampleBadgeRaster(source, u, v)
  if (spread < .10) return middle
  // A compact isotropic quadrature in premultiplied colour space. Unlike
  // a rendered border, each tap reads the tinted scene and moving glyphs.
  const near = spread * .55
  const samples = [middle, sampleBadgeRaster(source, u + near, v), sampleBadgeRaster(source, u - near, v),
    sampleBadgeRaster(source, u, v + near), sampleBadgeRaster(source, u, v - near),
    sampleBadgeRaster(source, u + spread, v), sampleBadgeRaster(source, u - spread, v),
    sampleBadgeRaster(source, u, v + spread), sampleBadgeRaster(source, u, v - spread)]
  let a = 0, r = 0, g = 0, b = 0
  for (let i = 0; i < samples.length; i++) {
    const tap = samples[i]!, weight = (i === 0 ? .36 : i <= 4 ? .12 : .04) * tap[3]
    a += weight; r += weight * tap[0]; g += weight * tap[1]; b += weight * tap[2]
  }
  return a ? [r / a, g / a, b / a, a] : [0, 0, 0, 0]
}
type BadgeGeometry = Pick<BadgeFrame,'width'|'height'|'padX'|'padTop'|'scale'>
type PixelProjection = { floorAlpha:number; coverage:number; u:number; v:number; spread:number; splitX:number; splitY:number; transmission:number; reflected:number }
function projectBadgePixel(x: number, y: number, frame: BadgeGeometry): PixelProjection {
  const px = (x + .5) / frame.scale - frame.padX, py = (y + .5) / frame.scale - frame.padTop
  const ray = badgeCapsuleRay(px, py, frame.width, frame.height)
  const coverage = badgeEdgeCoverage(ray.distance, ray.nx, ray.ny, frame.scale)
  const unit = frame.height / 22
  const designUnit = frame.height / 80
  const { offset: shadowOffset, softness: shadowSoftness } = badgeShadowMetrics(frame.height)
  // Two finite penumbras fall from the lower hemisphere. A Gaussian
  // extends far beyond this tiny lens and leaves a visible grey tail.
  const penumbra=(drop:number,reach:number)=>{
    const distance=badgeCapsuleRay(px,py-drop,frame.width,frame.height).distance
    return smooth((reach-distance)/(reach*1.24))
  }
  // Fade to clear before the owned paint plane ends. A finite backing
  // must not cut a soft shadow off at a rectangular clip.
  const available = Math.min(px+frame.padX,frame.width+frame.padX-px,py+frame.padTop)
  const lower=.08+.92*smooth(py/frame.height)
  const separation=smooth((ray.distance+designUnit*4)/(18*designUnit))
  const shadow=.10*lower*separation*smooth(available / Math.max(1,frame.padX))*
    (penumbra(shadowOffset,shadowSoftness)+penumbra(shadowOffset*1.6,shadowSoftness*1.5))
  // A restrained outside contact; the broad soft offset shadow remains separate.
  const contact = .10 * Math.exp(-((ray.distance / Math.max(.5, .75 * unit)) ** 2)) * (1 - coverage)
  // The penumbra attenuates linear light. Encode its transmission for
  // display-space alpha compositing, then add the local contact edge.
  const displayShadow = -Math.expm1(Math.log1p(-clamp(shadow)) / 2.2)
  const floorAlpha = (contact + displayShadow * (1 - contact)) * 255
  if (!coverage) return { floorAlpha, coverage, u: 0, v: 0, spread: 0, splitX: 0, splitY: 0, transmission: 0, reflected: 0 }
  const u = (ray.x + frame.padX) * frame.scale - .5, v = (ray.y + frame.padTop) * frame.scale - .5
  // Base-mip filtering alone undersamples the shoulder's steep projection.
  // Integrate the actual normal footprint of one screen pixel in source space.
  let spread = badgeEdgeBlurSpread(frame.height, frame.scale, ray.edge)
  if(ray.edge>0){
    const half=.5/frame.scale
    const before=badgeCapsuleRay(px-ray.nx*half,py-ray.ny*half,frame.width,frame.height)
    const after=badgeCapsuleRay(px+ray.nx*half,py+ray.ny*half,frame.width,frame.height)
    const footprint=Math.hypot(after.x-before.x,after.y-before.y)*frame.scale
    spread=Math.max(spread,Math.min(1.5,footprint*.5))
  }
  const split = badgeChromaticShift(frame.height, frame.scale, ray.edge)
  // Independent continuous lighting model: dark absorption above the
  // horizon, a shaded outer contact, then a narrow specular shoulder and
  // warm lower return. Calibrated against real measured reference profiles,
  // not an orange palette override. White ink and arbitrary pigment pass
  // through the same optical transfer as the underlying owned scene.
  const depth = Math.max(0, -ray.distance / unit)
  const vertical = clamp(py / frame.height)
  const side = Math.abs(ray.nx), down = Math.max(0, ray.ny), up = Math.max(0, -ray.ny)
  const lip = Math.exp(-((depth / .85) ** 2))
  const shoulder = Math.exp(-(((depth - 1.65) / .95) ** 2))
  const inner = Math.exp(-(((depth - 4.2) / 2.9) ** 2))
  const transmission = .86 + .10 * vertical - lip * (.11 + .07 * up + .04 * side) - inner * (.026 * up + .046 * side)
  const reflected = shoulder * (side * .095 + down * .115) + down * .028 * Math.exp(-(((depth - 3.4) / 1.9) ** 2))
  return {floorAlpha,coverage,u,v,spread,splitX:ray.nx*split,splitY:ray.ny*split,transmission,reflected}
}
/** Per mounted badge: at most one geometry-only plane. New scenes, colors,
 * phase and text are always freshly sampled; no cached raster or glyph. */
export type BadgeOpticsWorkspace = { key?:string; plane?:Float64Array }
const projectionStride = 9
function projectionPlane(frame: BadgeGeometry, W: number, H: number, workspace: BadgeOpticsWorkspace) {
  const key = [frame.width,frame.height,frame.padX,frame.padTop,frame.scale,W,H].join(':')
  if (key === workspace.key && workspace.plane?.length === W*H*projectionStride) return workspace.plane
  const plane = new Float64Array(W*H*projectionStride)
  for (let y=0;y<H;y++) for (let x=0;x<W;x++) {
    const p=projectBadgePixel(x,y,frame)
    const i=(y*W+x)*projectionStride
    plane[i]=p.floorAlpha; plane[i+1]=p.coverage; plane[i+2]=p.u; plane[i+3]=p.v; plane[i+4]=p.spread
    plane[i+5]=p.splitX; plane[i+6]=p.splitY; plane[i+7]=p.transmission; plane[i+8]=p.reflected
  }
  workspace.key=key;workspace.plane=plane
  return plane
}
function shadeBadgePixel(source: BadgeRaster, floorAlpha:number, coverage:number, u:number, v:number, spread:number,
  splitX:number,splitY:number,transmission:number,reflected:number): BadgeRgba {
  const floor: BadgeRgba = [0,0,0,floorAlpha]
  if (!coverage) return floor
  const bent = gatherShoulder(source,u,v,spread)
  // Sub-pixel chromatic separation stays in the local source raster.
  const split = splitX*splitX+splitY*splitY > .01
  const red = split ? sampleBadgeRaster(source,u+splitX,v+splitY) : bent
  const blue = split ? sampleBadgeRaster(source,u-splitX,v-splitY) : bent
  const sr = red[3] > 20 ? red[0] : bent[0]
  const sb = blue[3] > 20 ? blue[2] : bent[2]
  const face: BadgeRgba = [clamp(sr * transmission + 255 * reflected, 0, 255),
    clamp(bent[1] * transmission + 244 * reflected, 0, 255), clamp(sb * transmission + 221 * reflected, 0, 255), bent[3] * coverage]
  return over(floor, face)
}
export function badgeLensPixel(source: BadgeRaster, x:number, y:number, frame:BadgeGeometry): BadgeRgba {
  const p=projectBadgePixel(x,y,frame)
  return shadeBadgePixel(source,p.floorAlpha,p.coverage,p.u,p.v,p.spread,p.splitX,p.splitY,p.transmission,p.reflected)
}
function projectedPixel(source:BadgeRaster,plane:Float64Array,index:number):BadgeRgba {
  const i=index*projectionStride
  return shadeBadgePixel(source,plane[i]!,plane[i+1]!,plane[i+2]!,plane[i+3]!,plane[i+4]!,plane[i+5]!,plane[i+6]!,plane[i+7]!,plane[i+8]!)
}
function validColor(ctx: CanvasRenderingContext2D, color: string) {
  const css = typeof CSS === 'undefined' ? undefined : CSS
  if (!color || typeof css?.supports !== 'function' || !css.supports('color', color)) return false
  ctx.fillStyle = '#010203'; ctx.fillStyle = color; const first = ctx.fillStyle
  ctx.fillStyle = '#a0b0c0'; ctx.fillStyle = color
  return ctx.fillStyle === first
}
// Read each ImageData backing view once. Native Canvas getters can create
// a new view on every access, and the sampling hot path must not repeatedly
// cross the Canvas boundary or clone the underlying raster.
function capturedRaster(context: CanvasRenderingContext2D, width: number, height: number): BadgeRaster {
  const image = context.getImageData(0, 0, width, height)
  return { width: image.width, height: image.height, data: image.data }
}
export function paintFlowBadge(output: CanvasRenderingContext2D, source: CanvasRenderingContext2D,
  quarter: CanvasRenderingContext2D, frame: BadgeFrame, crop?: CanvasRenderingContext2D, workspace:BadgeOpticsWorkspace = {}): boolean {
  const { width: w, height: h, padX, padTop, scale } = frame
  const W = output.canvas.width, H = output.canvas.height
  if (!(w > 0 && h > 0 && scale > 0 && W > 0 && H > 0) || W * H > 180_000 ||
    source.canvas.width !== W || source.canvas.height !== H || output.isContextLost?.() ||
    source.isContextLost?.() || quarter.isContextLost?.()) return false
  if (!validColor(source, frame.paint) || !validColor(source, frame.ink) || !validColor(source, frame.separator)) return false
  source.setTransform(1, 0, 0, 1, 0, 0)
  source.clearRect(0, 0, W, H)
  if (frame.scene) {
    const { canvas, sx, sy, sw, sh } = frame.scene
    if (canvas === output.canvas || canvas === source.canvas || canvas === quarter.canvas ||
      ![sx, sy, sw, sh].every(Number.isFinite) || sx < 0 || sy < 0 || sw <= 0 || sh <= 0 ||
      sx + sw > canvas.width + .01 || sy + sh > canvas.height + .01) return false
    // Check the actual integer backing crop at 1:1, before the quarter
    // resolution blur. Downsampling can hide transparent/invalid pixels.
    const left = Math.floor(sx), top = Math.floor(sy)
    const right = Math.ceil(sx + sw), bottom = Math.ceil(sy + sh)
    const cw = right - left, ch = bottom - top
    if (!crop || crop.canvas === canvas || crop.canvas === output.canvas || crop.canvas === source.canvas ||
      crop.canvas === quarter.canvas || crop.isContextLost?.() || cw <= 0 || ch <= 0 ||
      cw * ch > 180_000 || left < 0 || top < 0 || right > canvas.width || bottom > canvas.height) return false
    if (crop.canvas.width !== cw) crop.canvas.width = cw
    if (crop.canvas.height !== ch) crop.canvas.height = ch
    crop.setTransform(1, 0, 0, 1, 0, 0)
    crop.clearRect(0, 0, cw, ch)
    crop.drawImage(canvas, left, top, cw, ch, 0, 0, cw, ch)
    const exact = crop.getImageData(0, 0, cw, ch)
    if (exact.data.length !== cw * ch * 4 || !exact.data.every((value, index) => index % 4 !== 3 || value === 255)) return false
    quarter.setTransform(1, 0, 0, 1, 0, 0)
    quarter.clearRect(0, 0, quarter.canvas.width, quarter.canvas.height)
    quarter.drawImage(crop.canvas, sx - left, sy - top, sw, sh, 0, 0, quarter.canvas.width, quarter.canvas.height)
    source.imageSmoothingEnabled = true
    source.imageSmoothingQuality = 'high'
    source.drawImage(quarter.canvas, 0, 0, W, H)
  } else if (frame.tint <= .6) return false // clear glass requires actual local scene pixels
  source.setTransform(scale, 0, 0, scale, 0, 0)
  source.globalAlpha = clamp(frame.tint)
  source.fillStyle = frame.paint
  source.fillRect(0, 0, W / scale, H / scale)
  source.globalAlpha = 1
  // Capture the actual tinted source before any glyphs. A background-only
  // presentation cannot qualify as a flowing text lens.
  const sceneBeforeInk = capturedRaster(source, W, H)
  source.font = frame.font
  source.direction = frame.direction
  source.textBaseline = 'middle'
  if (!('letterSpacing' in source)) return false // use actual CSS fallback if canvas can't preserve tracking
  source.letterSpacing = frame.tracking
  const measured = source.measureText(frame.label)
  if (!(measured.width > 0 && measured.actualBoundingBoxAscent > 0)) return false
  const period = badgeRepeatWidth(measured.width)
  const mid = padTop + h / 2 + .5
  source.fillStyle = frame.ink
  const separators: number[] = []
  if (frame.still) {
    source.textAlign = 'center'
    source.fillText(frame.label, padX + w / 2, mid)
  } else {
    source.textAlign = 'left'
    const start = padX - ((frame.phase % 1 + 1) % 1) * period - period
    // Finite, even for one glyph. Repeats actually become source pixels.
    for (let p = start, count = 0; p < padX + w + period && count < 64; p += period, count++) {
      source.fillStyle = frame.ink
      source.fillText(frame.label, p + 6, mid)
      separators.push(p - 2)
    }
  }
  // Capture real glyphs before drawing separators. A renderer that drops
  // fillText cannot qualify through a square-only animation.
  const glyphRaster = capturedRaster(source, W, H)
  source.fillStyle = frame.separator
  for (const x of separators) source.fillRect(x, padTop + h / 2 - 1.5, 4, 4)
  const raster = capturedRaster(source, W, H)
  const image = output.createImageData(W, H)
  const pixels = image.data
  const plane = projectionPlane(frame,W,H,workspace)
  let witness = -1
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const index = (y * W + x) * 4
    pixels.set(projectedPixel(raster,plane,index/4), index)
    const a = pixels[index + 3] ?? 0
    // Compare against the same projected scene without glyphs, within the
    // visible type row only. Verify a materially legible changed pixel,
    // not just nonzero alpha from tint, background or contact shadow.
    const cssY = (y + .5) / scale - padTop
    const cssX = (x + .5) / scale - padX
    if (witness < 0 && a >= 64 && cssX > 0 && cssX < w && cssY >= h * .2 && cssY <= h * .8) {
      const baseline = projectedPixel(sceneBeforeInk,plane,index/4)
      const glyph = projectedPixel(glyphRaster,plane,index/4)
      let glyphDifference = 0, squareDifference = 0
      for (let channel = 0; channel < 4; channel++) {
        glyphDifference = Math.max(glyphDifference, Math.abs((glyph[channel] ?? 0) - (baseline[channel] ?? 0)))
        squareDifference = Math.max(squareDifference, Math.abs((pixels[index + channel] ?? 0) - (glyph[channel] ?? 0)))
      }
      if (glyphDifference >= 12 && squareDifference <= 4) witness = index
    }
  }
  if (witness < 0) return false
  output.setTransform(1, 0, 0, 1, 0, 0)
  const i = witness / 4, wx = i % W, wy = Math.floor(i / W)
  output.clearRect(0, 0, W, H)
  // Prove this exact visible glyph location was actually cleared before
  // writing. A lost/no-op canvas retaining a prior matching frame cannot
  // qualify by returning stale framebuffer pixels after putImageData.
  const cleared = output.getImageData(wx, wy, 1, 1).data
  if (output.isContextLost?.() || cleared.length !== 4 || cleared[3] !== 0) return false
  output.putImageData(image, 0, 0)
  const actual = output.getImageData(wx, wy, 1, 1).data
  return !output.isContextLost?.() && actual.length === 4 && actual.every((value, channel) =>
    Math.abs(value - (pixels[witness + channel] ?? 0)) <= (channel === 3 ? 1 : 4))
}
