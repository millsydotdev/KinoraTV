/** First-party scene-space optical approximation. Coordinates and material distances are CSS pixels. */
export type OpticalBounds = { left: number; top: number; width: number; height: number }
export type OpticalMaterial = 'frosted' | 'clear' | 'hybrid'
/** Explicit neutral stock control calibration; ordinary material variants are unchanged. */
export type OpticalProfile = 'neutral-card-dark' | 'neutral-button-dark' | 'neutral-input-dark' | 'neutral-tabs-dark'
  | 'smoke-panel-dark' | 'smoke-tile-dark' | 'smoke-dialog-dark'
  | 'carousel-disc-dark' | 'select-trigger-dark' | 'action-tint-dark' | 'slide-thumb-dark'
export type OpticalEdgeFamily = 'surface' | 'button' | 'card' | 'input' | 'panel' | 'checkbox' | 'tabs' | 'slider'
const knownOpticalEdgeFamilies = new Set<OpticalEdgeFamily>(['surface','button','card','input','panel','checkbox','tabs','slider'])
export function isOpticalEdgeFamily(value: unknown): value is OpticalEdgeFamily {
  return typeof value === 'string' && knownOpticalEdgeFamilies.has(value as OpticalEdgeFamily)
}
export type OpticalExteriorProfile = Readonly<{
  width: number
  crest?: number
  symmetricY?: boolean
  peak: number
  ambient: number
  lightX: number
  lightY: number
  power: number
}>
export type OpticalColor = readonly [red: number, green: number, blue: number]
export type OpticalSettings = {
  material?: OpticalMaterial
  strength?: number
  frost?: number
  tint?: OpticalColor
  tintAmount?: number
  light?: 'dark' | 'light'
  profile?: OpticalProfile
  /** Straight seams between adjacent disclosure tiles. */
  joinedEdges?: 'top' | 'bottom' | 'both'
  edgeFamily?: OpticalEdgeFamily
}
/** First-party directional outer-edge profiles. Face tint/refraction and the
 * separate CSS exterior shadow remain independent. Widths are CSS pixels. */
export const opticalExteriorProfiles: Readonly<Record<OpticalEdgeFamily, OpticalExteriorProfile>> = Object.freeze({
  surface: Object.freeze({ width: .9, peak: 110, ambient: 1.5, lightX: .94, lightY: -.34, power: 2 }),
  button: Object.freeze({ width: .9, peak: 210, ambient: 1.5, lightX: .94, lightY: -.34, power: 2 }),
  card: Object.freeze({ width: .8, crest: 1.5, symmetricY: true, peak: 95, ambient: 1, lightX: 0, lightY: -1, power: 1.8 }),
  input: Object.freeze({ width: .85, peak: 145, ambient: 1.5, lightX: .94, lightY: -.34, power: 2 }),
  panel: Object.freeze({ width: 1.1, peak: 72, ambient: 1.5, lightX: .25, lightY: -1, power: 1.8 }),
  checkbox: Object.freeze({ width: 1.6, peak: 85, ambient: .8, lightX: .94, lightY: -.34, power: 2 }),
  tabs: Object.freeze({ width: 1.1, peak: 74, ambient: 1, lightX: .84, lightY: -.54, power: 2 }),
  slider: Object.freeze({ width: 1.2, peak: 68, ambient: 1, lightX: .3, lightY: -1, power: 1.8 }),
})
/** Directional outer crescent with a short falloff; zero beyond the optical face. */
export function opticalExteriorRim(depth: number, nx: number, ny: number, family: OpticalEdgeFamily): number {
  const profile = opticalExteriorProfiles[family]
  if (![depth, nx, ny].every(Number.isFinite) || depth < 0) return 0
  const vertical = profile.symmetricY ? Math.abs(ny) * Math.abs(profile.lightY) : ny * profile.lightY
  const direction = clamp(nx * profile.lightX + vertical) ** profile.power
  const falloff = Math.exp(-Math.max(0, depth - (profile.crest ?? 0)) / profile.width)
  return clamp(profile.ambient * Math.exp(-depth / (profile.width * 2.4)) + profile.peak * falloff * direction, 0, 255)
}
export const MAX_OPTICAL_PIXELS = 262_144
export const MAX_OPTICAL_AXIS = 1_024
const MAX_SAMPLE_PIXELS = 393_216
const clamp = (value: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, value))
const finite = (value: number | undefined, fallback: number) => Number.isFinite(value) ? value! : fallback
const mix = (a: number, b: number, t: number) => a + (b - a) * t

export function validOpticalBounds(rect: OpticalBounds): boolean {
  return [rect.left, rect.top, rect.width, rect.height, rect.left + rect.width, rect.top + rect.height].every(Number.isFinite)
    && rect.width > 0 && rect.height > 0
}

/** Reject uncertain registration rather than display fabricated or repeated scene at a missing edge. */
export function coversOpticalBounds(scene: OpticalBounds, surface: OpticalBounds): boolean {
  return validOpticalBounds(scene) && validOpticalBounds(surface) &&
    scene.left <= surface.left && scene.top <= surface.top &&
    scene.left + scene.width >= surface.left + surface.width &&
    scene.top + scene.height >= surface.top + surface.height
}

export function opticalRasterSize(width: number, height: number, dpr: number) {
  if (![width, height, dpr].every(Number.isFinite) || width < 1 || height < 1 || dpr <= 0) return null
  const scale = Math.min(2, dpr, MAX_OPTICAL_AXIS / Math.max(width, height), Math.sqrt(MAX_OPTICAL_PIXELS / width / height))
  const w = Math.floor(width * scale), h = Math.floor(height * scale)
  if (w < 1 || h < 1 || w * h > MAX_OPTICAL_PIXELS) return null
  return { width: w, height: h, xScale: w / width, yScale: h / height }
}

/** Interior distance is negative. At an exactly ambiguous medial axis the outward vector is zero. */
export function opticalEdge(x: number, y: number, w: number, h: number, radius: number) {
  const r = clamp(finite(radius, 0), 0, Math.min(w, h) / 2)
  const dx = x - w / 2, dy = y - h / 2
  const qx = Math.abs(dx) - w / 2 + r, qy = Math.abs(dy) - h / 2 + r
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0), length = Math.hypot(ox, oy)
  const distance = length + Math.min(Math.max(qx, qy), 0) - r
  if (length > 0) return { distance, nx: Math.sign(dx) * ox / length, ny: Math.sign(dy) * oy / length }
  if (qx > qy) return { distance, nx: Math.sign(dx), ny: 0 }
  if (qy > qx) return { distance, nx: 0, ny: Math.sign(dy) }
  return { distance, nx: 0, ny: 0 }
}

// Extend the transition along each straight edge while keeping the circular
// diagonal intercept. A fourth-power corner has zero curvature at the join.
// Divide the implicit distance by its gradient to keep the bevel in CSS pixels.
function panelEdge(x:number,y:number,w:number,h:number,radius:number) {
  const run = radius * (1 - Math.SQRT1_2) / (1 - Math.pow(.5,.25))
  if (run < 1 || run > Math.min(w,h)/2) return opticalEdge(x,y,w,h,radius)
  const u=x-w/2, v=y-h/2
  const a=Math.abs(u)-w/2+run, b=Math.abs(v)-h/2+run
  if (a<=0 || b<=0) return opticalEdge(x,y,w,h,radius)
  const norm=Math.sqrt(Math.hypot(a*a,b*b))
  const gx=a**3, gy=b**3, length=Math.hypot(gx,gy)
  return {distance: (norm-run)*norm**3/length, nx: Math.sign(u)*gx/length, ny: Math.sign(v)*gy/length}
}

export function resolveOpticalSettings(settings: OpticalSettings = {}) {
  const material = settings.material ?? 'frosted'
  const light = settings.light === 'light'
  const clear = material === 'clear', hybrid = material === 'hybrid', matte = !clear && !hybrid
  const smoke = !light && matte && settings.edgeFamily === 'panel' &&
    (settings.profile === 'smoke-panel-dark' || settings.profile === 'smoke-dialog-dark' || settings.profile === 'smoke-tile-dark')
  const selector = !light && hybrid && settings.edgeFamily === 'input' && settings.profile === 'select-trigger-dark'
  const action = !light && hybrid && settings.edgeFamily === 'button' && !!settings.tint && settings.profile === 'action-tint-dark'
  const handle = !light && hybrid && settings.edgeFamily==='slider' && settings.profile==='slide-thumb-dark' && !!settings.tint
  const disc = !light && hybrid && settings.edgeFamily==='button' && settings.profile==='carousel-disc-dark'
  const profile = disc || smoke || action || selector || handle ? settings.profile : !light && (matte && (settings.profile === 'neutral-card-dark' ||
    (settings.profile === 'neutral-tabs-dark' && settings.edgeFamily === 'tabs')) || hybrid && (settings.profile === 'neutral-button-dark' ||
    (settings.profile === 'neutral-input-dark' && settings.edgeFamily === 'input'))) ? settings.profile : undefined
  const stockFamily: OpticalEdgeFamily = profile === 'neutral-card-dark' ? 'card' : profile === 'neutral-button-dark' ? 'button' : 'surface'
  const edgeFamily = isOpticalEdgeFamily(settings.edgeFamily) ? settings.edgeFamily : stockFamily
  const neutralButton = profile === 'neutral-button-dark'
  const diffuseControl = handle || selector || action || neutralButton || profile === 'neutral-input-dark'
  const color = settings.tint ?? (light ? [255, 255, 255] : [225, 229, 237])
  return {
    strength: clamp(finite(settings.strength, 1), 0, 1),
    frost: clamp(finite(settings.frost, clear ? 1.4 : hybrid ? 3 : 9), 0, smoke ? 10.25 : 10),
    tint: [clamp(finite(color[0], 0), 0, 255), clamp(finite(color[1], 0), 0, 255), clamp(finite(color[2], 0), 0, 255)] as OpticalColor,
    tintAmount: clamp(finite(settings.tintAmount, clear ? .025 : hybrid ? .055 : .085), 0, .8),
    light, matte, hybrid, profile, smoke, edgeFamily, joinedEdges: settings.joinedEdges,
    // Matte glass scatters the incident scene; do not leak the unblurred grid
    // through a frosted face as if it were clear glass.
    transmission: disc ? .18 : smoke ? .11 : diffuseControl ? .015 : clear ? .92 : hybrid ? .75 : .015,
    dispersion: clear ? 1.25 : hybrid ? .85 : .12,
    blurPasses: matte || diffuseControl ? 3 : 2,
    blurRatio: matte || diffuseControl ? .85 : .7,
    edgeGain: light ? 17 : 26,
  }
}

/** Inverse refraction: displace a scene sample toward the surface interior, strongest near its shoulder. */
export function opticalDisplacement(depth: number, shorterSide: number, strength: number, matte = false) {
  // Frosted glass is a diffuse face with a narrow polished edge, not a deep liquid lens.
  // The shallow band ends before opposing edge normals can meet on the medial axis.
  const shoulder = matte ? Math.min(7, shorterSide * .10) : clamp(shorterSide * .24, 4, 36)
  const t = clamp(depth / shoulder)
  const range = matte ? Math.min(1.6, shorterSide * .03) : Math.min(13, shorterSide * .14)
  return Math.sin(Math.PI * t) ** 2 * range * clamp(strength)
}

/** Smooth two-scale specular roll-off. Frosted glass uses a narrow highlight
 * along opposing horizontal rims and a soft, shallow inner recess, without an
 * artificially dark secondary outline. Clear/hybrid retain their liquid rim. */
function opticalLighting(depth: number, nx: number, ny: number, settings: ReturnType<typeof resolveOpticalSettings>) {
  const gain = settings.light ? .60 : 1
  // The reflected strip sits inside the bevel. The continuous normal
  // carries it over both circular end caps.
  if (settings.smoke) {
    // Tiles share a divider instead of a lit floating bevel.
    if (settings.profile === 'smoke-tile-dark') return 0
    const bevel = Math.exp(-(((depth - .5) / .49) ** 2))
    return Math.abs(ny) ** 3 * (26 * bevel + 21 * clamp(1 - depth / 6))
  }
  if (settings.profile === 'slide-thumb-dark') {
    // Rays near grazing incidence return a focused crescent on the far
    // hemisphere. Use the continuous lens normal through the corners.
    const sliding=settings.tintAmount>0
    if(settings.tintAmount===1) {
      const reflection=Math.exp(-(((depth-1.48)/1.07)**2))
      return (66+24*nx+14*ny)*reflection
    }
    // The source is off-axis. Concentrate the return on the right-facing
    // normal and let its aperture widen across the curved shoulder.
    const specular = Math.exp(-(((depth-(sliding?1.35:.95))/(sliding?1.25:.94))**2))
    const lateral=nx*nx*(nx>0?(sliding?164:169*nx*nx):68)
    const elevation=ny*ny*(ny>0?42:6)
    return (lateral+elevation)*specular
  }
  if (settings.profile === 'carousel-disc-dark') {
    // A small, rounded disc has a short bright return at grazing incidence.
    // Attenuate the path just inside it without adding a flat hairline.
    const crest = Math.exp(-(((depth-1.96)/1.03)**2))
    return (24 + 74*Math.max(0,nx)**4 + 5*ny)*crest
  }
  if (settings.profile === 'select-trigger-dark') {
    // The aperture sits slightly inside the hit box at the rounded
    // ends. A broader lower return follows the same curved normal.
    // The narrow upper-left return and the broader lower-right one
    // follow opposite normal projections. A constant end gain creates
    // two uniform bright rails, including the unlit upper-right quadrant.
    const upper = Math.max(0, -ny)
    const lower = Math.max(0, ny)
    // A narrower opening at the top right keeps the polished return
    // concentrated on the lateral face. The left receives the upper light.
    const response = nx>0 ? 94 - 89*upper - 30*lower : 52 + 60*upper - 22*lower
    const end = nx*nx * response * Math.exp(-(((depth-1.09)/.94)**2))
    const returnLight = ny < 0 ? 31 : 33
    const center = ny < 0 ? 1.55 : 1.87
    const incident = Math.max(0,-nx)*upper - Math.max(0,nx)*upper
    return end + ny*ny * (returnLight + 52*incident) * Math.exp(-(((depth-center)/1.13)**2))
  }
  if (settings.profile === 'action-tint-dark') {
    const polish = Math.exp(-(((depth-2)/.94)**2))
    return polish * (nx*nx*(nx > 0 ? 130 : 53) + 27*Math.max(0,ny)**2)
  }
  if (settings.profile === 'neutral-tabs-dark') {
    // The track has a broad upward-facing shoulder beneath the narrow
    // reflected crescent. The independently moving well occludes both.
    const shoulder = Math.exp(-((depth / 8) ** 2))
    const crest = Math.exp(-(((depth - 2) / 1.16) ** 2))
    return 15 * shoulder * Math.max(0,-ny) ** 2 +
      crest * (nx*nx * (nx>0?92:45) + 14 * Math.max(0,ny) ** 2)
  }
  if (settings.profile === 'neutral-input-dark' || settings.profile === 'neutral-button-dark') {
    const field = settings.profile === 'neutral-input-dark'
    // The Input crest straddles the two pixels at the rounded end.
    const center = field ? 2 - .045 * nx * nx : 2
    const polished = Math.exp(-(((depth - center) / (field ? .91 : .99)) ** 2))
    // The small light source on the right is visible for a much shorter
    // arc than the wide return from the opposite side of the field.
    const side = field && nx>0 ? nx**6 : (nx > 0 ? 1 : .39) * nx * nx
    const lower = Math.max(0, ny) ** 2
    // Preserve the narrow right crest, but distribute its return toward
    // the upper arc rather than adding energy along the lower silhouette.
    const glint = field
      ? (side + lower * .19) * polished * 84 + 3 * Math.max(0, nx * -ny) * Math.exp(-depth / 5)
      : (side + lower * .23) * polished * 132
    // Short diffuse return from the lower bevel, separate from the sharp crest.
    const recess = field ? 1.4 * lower * clamp(1 - depth / 14)
      : (-2 + 1.8 * ny) * clamp(1 - depth / 20)
    return glint + recess
  }
  // A diffuse panel has a fine polished line and a wider, much dimmer shoulder.
  const diffusePanel = settings.matte && (settings.edgeFamily === 'card' || settings.edgeFamily === 'panel')
  // A floating panel has a deeper upper shoulder than the card.
  const popup = settings.edgeFamily === 'panel'
  const upper = Math.max(0, -ny)
  const specular = popup ? 19 : 32
  const shoulder = popup ? 19 + 4 * upper : 14
  const rim = diffusePanel
    ? Math.abs(ny) ** 3 * (specular * Math.exp(-(((depth-.5)/.57)**2)) +
        shoulder * clamp(1-depth/6) + (popup ? 10 * upper * Math.exp(-(((depth-1.7)/.83)**2)) : 0))
    : opticalExteriorRim(depth, nx, ny, settings.edgeFamily)
  const contact = settings.edgeFamily === 'card' ? 18 * Math.exp(-depth / .55) * (1 - Math.abs(ny)) : 0
  // Keep interior face response out of the narrow exterior crest. The smooth
  // handoff preserves edge pixels while restoring the broader material roll-off.
  const band = opticalExteriorProfiles[settings.edgeFamily].width
  const handoff = clamp((depth - band * 2) / band)
  const interior = handoff * handoff * (3 - 2 * handoff)
  const hybridShoulder = settings.hybrid
    ? settings.edgeGain * Math.exp(-(((depth - 5) / 4) ** 2)) * (.22 + .18 * Math.max(0, -ny)) * interior
    : 0
  const neutralCardLift = settings.profile === 'neutral-card-dark'
    ? 4.2 * Math.exp(-(((depth - 3.6) / 1.8) ** 2)) * Math.abs(ny) ** 1.2 * interior
    : 0
  return (rim - contact - hybridShoulder + neutralCardLift) * gain
}

const reflectionReach = (family: OpticalEdgeFamily) => family === 'panel' ? 24 : 60
const cellSize = 8

/** Register the complete ray + chromatic + all separable box-filter support, including
 * bilinear footprint and raster rounding. Never shrink a crop to fit a missing scene edge. */
export function opticalSamplePlan(scene: OpticalBounds, surface: OpticalBounds, size: NonNullable<ReturnType<typeof opticalRasterSize>>, settings: ReturnType<typeof resolveOpticalSettings>) {
  if (!coversOpticalBounds(scene, surface)) return null
  const maxRay = Math.min(13, Math.min(surface.width, surface.height) * .14) * settings.strength
    + settings.dispersion * settings.strength
  let margin = Math.ceil(maxRay + settings.blurPasses * settings.blurRatio * settings.frost
    + 4 / Math.min(size.xScale, size.yScale))
  // A full reflection needs room outside the transmission footprint. An owner
  // with only the original crop can still transmit, but cannot claim a reflection.
  const extent = Math.ceil(reflectionReach(settings.edgeFamily) + 2 * cellSize + 2 / Math.min(size.xScale, size.yScale)) + (settings.blurPasses - 2)
  const neighbourhood = settings.strength > 0 && coversOpticalBounds(scene, {
    left: surface.left - extent, top: surface.top - extent,
    width: surface.width + 2 * extent, height: surface.height + 2 * extent,
  })
  if (neighbourhood) margin = Math.max(margin, extent)
  for (let attempt = 0; attempt < 8; attempt++) {
    const left = surface.left - margin, top = surface.top - margin
    const width = surface.width + 2 * margin, height = surface.height + 2 * margin
    if (!coversOpticalBounds(scene, { left, top, width, height })) return null
    const scale = Math.min(size.xScale, size.yScale, MAX_OPTICAL_AXIS / Math.max(width, height), Math.sqrt(MAX_SAMPLE_PIXELS / width / height))
    const rasterWidth = Math.floor(width * scale), rasterHeight = Math.floor(height * scale)
    if (rasterWidth < 1 || rasterHeight < 1 || rasterWidth * rasterHeight > MAX_SAMPLE_PIXELS) return null
    const xScale = rasterWidth / width, yScale = rasterHeight / height
    const blurX = Math.min(14, Math.round(settings.frost * xScale * settings.blurRatio))
    const blurY = Math.min(14, Math.round(settings.frost * yScale * settings.blurRatio))
    // Every box pass each direction contributes support. Keep an extra pixel beyond bilinear support; no
    // rendered ray can read a clamped filter boundary or extrapolated scene sample.
    const required = Math.ceil(maxRay + Math.max((settings.blurPasses * blurX + 2) / xScale, (settings.blurPasses * blurY + 2) / yScale))
    if (margin >= required) return { left, top, width, height, rasterWidth, rasterHeight, xScale, yScale, blurX, blurY, margin, neighbourhood }
    margin = required
  }
  return null
}

type Pixels = { data: Uint8ClampedArray; width: number; height: number }

// A validated box has an odd span from 3 to 29 and byte-valued samples.
// Cache only the quotient of each integer RGB sum, never scene pixels.
// Typed array assignment preserves the original pass-by-pass rounding.
const byteMeans: Uint8ClampedArray[] = []
function meanTable(span:number){
  let table=byteMeans[span]
  if(!table){
    table=new Uint8ClampedArray(span*255+1)
    for(let sum=0;sum<table.length;sum++)table[sum]=sum/span
    byteMeans[span]=table
  }
  return table
}

/** Only blur the area feeding transmitted rays. Reflection uses the original
 * scene. Each pass consumes one radius of support and retains byte rounding. */
function boxPass(input: Pixels, radius: number, horizontal: boolean, out: Uint8ClampedArray,
  insetX: number, insetY: number): Pixels {
  const { width, height, data } = input
  const lines = horizontal ? height : width, length = horizontal ? width : height
  const stride = horizontal ? 4 : width * 4, lineStride = horizontal ? width * 4 : 4
  const lineInset = horizontal ? insetY : insetX, inset = horizontal ? insetX : insetY
  const span = radius * 2 + 1, mean = meanTable(span)
  for (let line = lineInset; line < lines - lineInset; line++) {
    let read = line * lineStride + (inset - radius) * stride
    let write = read + radius * stride
    let r = 0, g = 0, b = 0
    for (let at = read; at < read + span * stride; at += stride) {
      r += data[at]!; g += data[at+1]!; b += data[at+2]!
    }
    for (let pos = inset; pos < length - inset; pos++) {
      out[write] = mean[r]!
      out[write+1] = mean[g]!
      out[write+2] = mean[b]!
      if (pos + 1 === length - inset) break
      const next = read + span * stride
      r += data[next]! - data[read]!
      g += data[next+1]! - data[read+1]!
      b += data[next+2]! - data[read+2]!
      read += stride; write += stride
    }
  }
  return { data: out, width, height }
}

// The same bilinear footprint feeds both the incident sample and its
// diffuse counterpart. Keep the original interpolation order and byte rounding.
function interpolate(data: Uint8ClampedArray, i: number, row: number, fx: number, fy: number) {
  if (fy === 0) return fx === 0 ? data[i]! : mix(data[i]!, data[i+4]!, fx)
  return mix(mix(data[i]!,data[i+4]!,fx),mix(data[i+row]!,data[i+row+4]!,fx),fy)
}

/** Per-mounted-owner bounded buffers. No global backing cache or scene retention. */
export type OpticalWorkspace = {
  first?: Uint8ClampedArray
  second?: Uint8ClampedArray
  output?: Uint8ClampedArray
  geometry?: Float32Array
  geometryKey?: string
  radiance?: Uint8ClampedArray
  actionBase?: {key:string; source:Uint8ClampedArray; pixels:Uint8ClampedArray}
  reflectionSide?: Float64Array
  reflectionEnergy?: number[]
}
const buffer = (previous: Uint8ClampedArray | undefined, length: number) =>
  previous?.length === length ? previous : new Uint8ClampedArray(length)

// Average the owner's pixels in small cells before tracing the perimeter. The
// face blur remains separate so a white stroke cannot become a coloured ray.
function lightField(input: Pixels, sx: number, sy: number, workspace: OpticalWorkspace) {
  const dx = Math.max(1, Math.round(sx * cellSize)), dy = Math.max(1, Math.round(sy * cellSize))
  const width = Math.floor(input.width / dx), height = Math.floor(input.height / dy)
  const data = workspace.radiance = buffer(workspace.radiance, width * height * 4)
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
    let r=0, g=0, b=0
    for (let v=0; v<dy; v++) {
      let j = ((y*dy+v)*input.width+x*dx)*4
      for (let u=0; u<dx; u++, j+=4) {
        r+=input.data[j]!; g+=input.data[j+1]!; b+=input.data[j+2]!
      }
    }
    const k=(y*width+x)*4, count=dx*dy
    data[k]=r/count; data[k+1]=g/count; data[k+2]=b/count
  }
  return {data,width,height,sx:sx/dx,sy:sy/dy}
}

// Integrate a narrow fan along the actual outward normal. A corresponding
// inward sample keeps continuous artwork under the glass from reflecting twice.
function reflectedLight(field: ReturnType<typeof lightField>, x:number, y:number, nx:number, ny:number,
  half:number, range:number, energy:number[], polished=false) {
  const {sx,sy,width,height}=field
  energy.fill(0)
  for (let step=1; step<=3; step++) {
    const run=range*(polished ? .1+.3*step : step/3), inside=Math.min(run,half)
    const weight=polished ? (step===1?.25:step===2?.35:.4) : (step===1?.42:step===2?.34:.24)
    for (let side=-1;side<=1;side++) {
      const lateral=side*cellSize
      const u=x-ny*lateral, v=y+nx*lateral
      const a=(u+nx*run)*sx-.5, b=(v+ny*run)*sy-.5
      const c=(u-nx*inside)*sx-.5, d=(v-ny*inside)*sy-.5
      if (Math.min(a,b,c,d)<0 || Math.max(a,c)>=width-1 || Math.max(b,d)>=height-1) return false
      const fraction=weight*(side===0?.5:.25)
      const ax=Math.floor(a), ay=Math.floor(b), cx=Math.floor(c), cy=Math.floor(d)
      const outside=(ay*width+ax)*4, insideIndex=(cy*width+cx)*4
      for (let ch=0;ch<3;ch++) {
        const out=interpolate(field.data,outside+ch,width*4,a-ax,b-ay)
        const back=interpolate(field.data,insideIndex+ch,width*4,c-cx,d-cy)
        energy[ch]=energy[ch]!+fraction*(out-back)
      }
    }
  }
  return true
}

/** Produce honest transmitted pixels from the explicit owned scene, or refuse incomplete/transparent scene pixels. */
export function renderOpticalPixels(source: Pixels, plan: NonNullable<ReturnType<typeof opticalSamplePlan>>,
  surface: OpticalBounds, size: NonNullable<ReturnType<typeof opticalRasterSize>>, radius: number,
  settings: ReturnType<typeof resolveOpticalSettings>, workspace: OpticalWorkspace = {}, action?: ActionContour): Uint8ClampedArray | null {
  if (!validOpticalBounds(surface) || !validOpticalBounds(plan) || (settings.blurPasses !== 2 && settings.blurPasses !== 3) || !Number.isFinite(radius) || radius < 0 ||
      ![source.width, source.height, size.width, size.height].every(n => Number.isInteger(n) && n > 0 && n <= MAX_OPTICAL_AXIS) ||
      ![size.xScale, size.yScale, plan.xScale, plan.yScale].every(n => Number.isFinite(n) && n > 0 && n <= 2) ||
      ![plan.blurX, plan.blurY].every(n => Number.isInteger(n) && n >= 0 && n <= 14) ||
      source.width !== plan.rasterWidth || source.height !== plan.rasterHeight ||
      source.data.length !== source.width * source.height * 4 || source.width * source.height > MAX_SAMPLE_PIXELS ||
      size.width * size.height > MAX_OPTICAL_PIXELS) return null
  // Require the entire crop, not sampled alpha averages: transparent RGB cannot silently contaminate blur.
  for (let i = 3; i < source.data.length; i += 4) if (source.data[i] !== 255) return null
  const aa = (settings.matte ? .5 : .75) / Math.min(size.xScale, size.yScale), short = Math.min(surface.width, surface.height)
  // Same geometry/refractive settings can reuse maps while actual scene pixels/revision change.
  const key = JSON.stringify([surface.width, surface.height, size.width, size.height, size.xScale, size.yScale, plan.xScale, plan.yScale,
    surface.left - plan.left, surface.top - plan.top, radius, settings.strength, settings.dispersion, settings.edgeGain, settings.matte, settings.light, settings.profile, settings.edgeFamily, settings.joinedEdges, settings.profile==='slide-thumb-dark'?settings.tintAmount:0, action&&[action.cap,action.gap,action.hover,action.press,action.rtl,action.merged]])
  const stride = 9
  // During the result pulse only the incident light may change. Compare
  // every fresh input byte, including the outside reflection apron, before
  // reusing the same owner's unlit transmission and normal field.
  const baseKey=action?.merged?JSON.stringify([key,plan,settings]):undefined
  const cached=workspace.actionBase
  if(action&&baseKey&&cached?.key===baseKey&&workspace.geometryKey===key&&workspace.geometry&&
      source.data.length===cached.source.length){
    let at=0
    while(at<source.data.length&&source.data[at]===cached.source[at])at++
    if(at===source.data.length){
      const pixels=workspace.output=buffer(workspace.output,cached.pixels.length)
      pixels.set(cached.pixels)
      lightAction(pixels,size.width,size.height,workspace.geometry,stride,action)
      return pixels
    }
  }
  workspace.actionBase=undefined
  const { blurX, blurY } = plan
  // Protect both ends of the crop, the bilinear footprint and all blur passes.
  const rayBound = (Math.min(13, Math.min(surface.width, surface.height) * .14) + settings.dispersion) * settings.strength
  const skip = (start: number, end: number, scale: number, blur: number) =>
    Math.max(0, Math.floor((Math.min(start, end) - rayBound) * scale) - blur * settings.blurPasses - 2)
  let insetX = skip(surface.left - plan.left, plan.width - (surface.left - plan.left) - surface.width, plan.xScale, blurX)
  let insetY = skip(surface.top - plan.top, plan.height - (surface.top - plan.top) - surface.height, plan.yScale, blurY)
  if (!Number.isFinite(insetX + insetY) || insetX * 2 >= source.width || insetY * 2 >= source.height) return null
  let blurred = source
  if (blurX || blurY) {
    workspace.first = buffer(workspace.first, source.data.length)
    workspace.second = buffer(workspace.second, source.data.length)
    let next = workspace.first, other = workspace.second
    for (let pass = 0; pass < settings.blurPasses; pass++) {
      for (const [r, horizontal] of [[blurX, true], [blurY, false]] as const) {
        if (!r) continue
        if (horizontal) insetX += r
        else insetY += r
        blurred = boxPass(blurred, r, horizontal, next, insetX, insetY)
        ;[next, other] = [other, next]
      }
    }
  }
  const out = workspace.output = buffer(workspace.output, size.width * size.height * 4)
  out.fill(0)
  if (workspace.geometryKey !== key || !workspace.geometry) {
    const distanceField = settings.profile !== 'smoke-tile-dark' && settings.matte && (settings.edgeFamily==='card'||settings.edgeFamily==='panel')
      ? panelEdge : opticalEdge
    // During button motion only the key changes from frame to frame. Reuse
    // this owner's bounded map instead of allocating a full Float32Array at
    // every spring step; clear it to preserve the fresh-array zero semantics.
    const geometry = workspace.geometry?.length === size.width * size.height * stride
      ? workspace.geometry : new Float32Array(size.width * size.height * stride)
    geometry.fill(0)
    for (let py = 0; py < size.height; py++) for (let px = 0; px < size.width; px++) {
      const x = (px + .5) / size.xScale, y = (py + .5) / size.yScale
      const seam = settings.joinedEdges
      const flat = seam && (seam === 'both' || seam === (y < surface.height / 2 ? 'top' : 'bottom'))
      const { distance, nx, ny } = action
        ? actionEdge(x,y,surface.width,surface.height,action)
        : distanceField(x, y, surface.width, surface.height, flat ? 0 : radius)
      // Keep the contact line on the boundary, inside the native hit area.
      const boundary=settings.profile==='carousel-disc-dark' ? .32 * clamp((short-48)/8) :
        settings.profile==='slide-thumb-dark' ? (settings.tintAmount>0 ? .12 : 1.89) :
        // At grazing incidence, the lit end transmits farther into the
        // antialiasing footprint. Leave the two inner crest samples intact.
        settings.profile==='neutral-input-dark' ? .52 - .19 * Math.max(0,nx)**6 - .055 * Math.max(0,ny)**2 :
        settings.profile==='select-trigger-dark' ? .78*nx*nx + .59*Math.max(0,ny) : 0
      const coverage = clamp(.5 - (distance+boundary) / (2 * aa))
      if (coverage <= 0) continue
      const depth = Math.max(0, -distance-((settings.profile==='select-trigger-dark'||settings.profile==='slide-thumb-dark')?boundary:0))
      // The swollen rim still projects into the resting aperture. Interpolate
      // to the unshifted ray inside the shoulder without extending the crop.
      const pull = settings.profile==='carousel-disc-dark' ?
        clamp((short-48)/2,0,6) * .49 * clamp(1-depth/6) * settings.strength : 0
      const bend = opticalDisplacement(depth, short, settings.strength, settings.matte) + pull
      const lighting = settings.profile === 'smoke-tile-dark'
        ? .79 * clamp((.30 - depth) * Math.min(size.xScale,size.yScale) + .5)
        : opticalLighting(depth, nx, ny, settings)
      const rgbOffset = settings.dispersion * Math.exp(-depth / (settings.matte ? .8 : 1.65)) * settings.strength
      const base = (py * size.width + px) * stride
      geometry[base] = (surface.left + x - plan.left - nx * bend) * plan.xScale - .5
      geometry[base + 1] = (surface.top + y - plan.top - ny * bend) * plan.yScale - .5
      geometry[base + 2] = nx * rgbOffset * plan.xScale
      geometry[base + 3] = ny * rgbOffset * plan.yScale
      geometry[base + 4] = lighting
      geometry[base + 5] = coverage
      geometry[base + 6] = depth; geometry[base + 7] = nx; geometry[base + 8] = ny
    }
    workspace.geometry = geometry
    workspace.geometryKey = key
  }
  const geometry = workspace.geometry
  const field = plan.neighbourhood && settings.profile !== 'smoke-tile-dark' ? lightField(source,plan.xScale,plan.yScale,workspace) : null
  if (!transmit(source, blurred, settings, size, geometry, stride, insetX, insetY, out)) return null
  if (field && !reflect(field, surface, plan, size, geometry, stride, short, settings, out, workspace)) return null
  if(baseKey)workspace.actionBase={key:baseKey,source:source.data.slice(),pixels:out.slice()}
  if (action) lightAction(out, size.width, size.height, geometry, stride, action)
  return out
}

// Keep scene-dependent integration apart from the hot three-channel transfer.
// The geometry cache contains no previous light readings.
function reflect(field:ReturnType<typeof lightField>,surface:OpticalBounds,plan:NonNullable<ReturnType<typeof opticalSamplePlan>>,
  size:NonNullable<ReturnType<typeof opticalRasterSize>>,geometry:Float32Array,stride:number,short:number,
  settings:ReturnType<typeof resolveOpticalSettings>,out:Uint8ClampedArray,workspace:OpticalWorkspace) {
  const energy = workspace.reflectionEnergy ?? (workspace.reflectionEnergy=[0,0,0])
  // A straight shoulder projects every depth onto the same perimeter point.
  // Reuse only identical ray origins within this frame. Corners remain unique.
  // Never retain light or reuse an owner/revision across calls.
  // A ray nearer the face sees a shorter stretch of the neighbouring scene.
  // Cache each projection independently and only for this frame.
  const slots = 2*(size.width+size.height)
  const sideLength = 4*slots*(settings.smoke ? 3 : 1)
  const sides=workspace.reflectionSide?.length===sideLength
    ? workspace.reflectionSide : (workspace.reflectionSide=new Float64Array(sideLength))
  sides.fill(NaN)
  const reach = Math.min(12, short * .3)
  for (let i=0;i<size.width*size.height;i++) {
    const base=i*stride,dest=i*4
    const depth=geometry[base+6]!
    if (!geometry[base+5] || depth>=reach) continue
    const nx=geometry[base+7]!, ny=geometry[base+8]!
    const x=(i % size.width+.5)/size.xScale+surface.left-plan.left+nx*depth
    const y=(Math.floor(i/size.width)+.5)/size.yScale+surface.top-plan.top+ny*depth
    const side = nx === 0 && Math.abs(ny) === 1
      ? (i % size.width + (ny < 0 ? 0 : size.width))
      : ny === 0 && Math.abs(nx) === 1
        ? 2 * size.width + Math.floor(i/size.width) + (nx < 0 ? 0 : size.height)
        : -1
    const band = settings.smoke ? Math.min(2,Math.floor(depth*3/reach)) : 0
    const offset = (side + slots*band)*4, origin = nx === 0 ? y : x
    if (side >= 0 && sides[offset] === origin) {
      energy[0] = sides[offset+1]!; energy[1] = sides[offset+2]!; energy[2] = sides[offset+3]!
    } else {
      if (!reflectedLight(field,x,y,nx,ny,short/2,reflectionReach(settings.edgeFamily)*(1-band*.32),energy,settings.smoke)) return false
      if (side >= 0) {
        sides[offset] = origin
        sides[offset+1] = energy[0]!; sides[offset+2] = energy[1]!; sides[offset+3] = energy[2]!
      }
    }
    const peak=Math.max(0,energy[0]!,energy[1]!,energy[2]!)
    const chroma=peak-Math.max(0,Math.min(energy[0]!,energy[1]!,energy[2]!))
    if (chroma>2) {
      const diffuse=(1-depth/reach)**2
      const line=clamp((1-depth)*Math.min(size.xScale,size.yScale)+.5)
      const lineGain = settings.profile==='neutral-tabs-dark' ? .09 : settings.matte && settings.edgeFamily==='panel' ? .10
        : settings.matte && settings.edgeFamily==='card' ? .49 - .15 * Math.max(0, -ny) : .49
      const response=(.3*diffuse+lineGain*line)*clamp((chroma-2)/18)/Math.sqrt(.05+peak/255)
      for(let c=0;c<3;c++) {
        const value=out[dest+c]!
        out[dest+c]=value+(255-value)*clamp(response*Math.max(0,energy[c]!)/255)
      }
    }
  }
  return true
}

function transmit(source:Pixels, blurred:Pixels, settings:ReturnType<typeof resolveOpticalSettings>,
  size:NonNullable<ReturnType<typeof opticalRasterSize>>,geometry:Float32Array,stride:number,
  supportX:number,supportY:number,out:Uint8ClampedArray) {
  const face = [0, 0, 0], raw = [0, 0, 0], transmittedFace = [0, 0, 0]
  // A mild diffuse color-volume curve preserves real scene variation while reducing
  // gray wash in dark frosted material. Explicit tint and frost magnitude still govern.
  const frostWeight = settings.matte ? settings.frost / 10 : 0
  const saturation = settings.smoke ? 1.5 : 1 + frostWeight * (settings.light ? .06 : .25)
  const gain = settings.smoke ? 1 : 1 - frostWeight * (settings.light ? 0 : .04)
  for (let i = 0; i < size.width * size.height; i++) {
    const base = i * stride, dest = i * 4, coverage = geometry[base + 5]!
    if (!coverage) continue
    const sharp = settings.smoke ? settings.transmission * clamp(geometry[base+6]! / 6) : settings.transmission
    // Only a native modal can show live content behind the registered scene.
    // Its CSS backdrop supplies the diffuse term. Fade to the optical renderer
    // at the bevel, where displacement and the entire rim belong to the lens.
    const backdrop = settings.profile === 'smoke-dialog-dark'
      ? (1-settings.tintAmount)*(1-sharp)*clamp((geometry[base+6]!-3)/6) : 0
    for (let channel = 0; channel < 3; channel++) {
      const bx = geometry[base]! + (channel - 1) * geometry[base + 2]!
      const by = geometry[base + 1]! + (channel - 1) * geometry[base + 3]!
      // Reject even an inconsistent externally supplied plan; no boundary clamping of visible rays.
      if (!Number.isFinite(bx) || !Number.isFinite(by) || bx < supportX || by < supportY ||
          bx >= source.width - 1 - supportX || by >= source.height - 1 - supportY) return false
      const x0=Math.floor(bx), y0=Math.floor(by)
      const index=(y0*source.width+x0)*4+channel
      const fx=bx-x0, fy=by-y0
      const incident=interpolate(source.data,index,source.width*4,fx,fy)
      const diffuse=interpolate(blurred.data,index,source.width*4,fx,fy)
      const transmitted=mix(diffuse,incident,sharp)
      raw[channel] = incident; transmittedFace[channel] = transmitted
      face[channel] = mix(transmitted, settings.tint[channel]!, settings.tintAmount)
      // Remove only the diffuse light. Subtracting the mixed face here
      // would attenuate fine transmitted detail twice.
      if (backdrop > 0) face[channel] = face[channel]! - backdrop * diffuse
    }
    // Directional coloured shoulder uses actual sampled chroma only.
    let realL = 0, spillWeight = 0
    if (settings.profile === 'neutral-card-dark' || settings.profile === 'neutral-button-dark') {
      const depth=geometry[base+6]!,nx=geometry[base+7]!,ny=geometry[base+8]!
      const chroma=Math.max(raw[0]!,raw[1]!,raw[2]!)-Math.min(raw[0]!,raw[1]!,raw[2]!)
      const gate=clamp((chroma-24)/64),direction=clamp(ny*.8-nx*.4)
      realL=.2126*raw[0]!+.7152*raw[1]!+.0722*raw[2]!
      if (gate && direction) spillWeight=.34*gate*direction*Math.exp(-depth/3.8)
    }
    if (backdrop > 0) {
      // Convert premultiplied light to straight alpha before the only byte
      // conversion. Keep the native backdrop out of the pigment operation.
      const luma = .2126*face[0]! + .7152*face[1]! + .0722*face[2]!
      for (let c=0;c<3;c++) {
        const ink = frostWeight > 0 ? luma + saturation*(face[c]!-luma) : face[c]!
        out[dest+c] = (ink+geometry[base+4]!)/(1-backdrop)
      }
    } else if (settings.profile === 'carousel-disc-dark') {
      // Chromaticity comes only from the owned image. Separate the
      // surface reflection from the absorbed light through the lens.
      const depth=geometry[base+6]!
      const nx=geometry[base+7]!, ny=geometry[base+8]!
      // The surface facing the key light reflects more and transmits
      // less of the dominant wavelength. The opposite side stays warm.
      const lateral=nx*nx
      const attenuation=.38-.13*lateral+(ny<0?.05*ny*ny:0)
      const shoulder=1-attenuation*Math.exp(-((depth/11.3)**2))
      const expansion = clamp((Math.min(size.width/size.xScale,size.height/size.yScale)-48)/8)
      const grazing=Math.max(0,nx)**2
      const returnFlux = geometry[base+4]! * (1-.49*expansion*grazing) * (.91+.32*expansion*(1-grazing))
      const lum=.2126*face[0]!+.7152*face[1]!+.0722*face[2]!
      for (let c=0;c<3;c++) {
        const chroma=face[c]!-lum
        // Longer paths attenuate the dominant wavelength near the silhouette.
        const transmission=face[c]!+(.20+.38*Math.exp(-((chroma/32)**2)))*Math.min(0,chroma)
        const shoulderGlint = clamp(returnFlux / 40) * clamp(chroma / 65)
        // Shorter colored paths inside the shoulder transmit more of the
        // dominant band. Fade into the existing return at the actual rim.
        const pathLoss=(1-shoulder)*(1-.2*clamp(chroma/68)*clamp(depth/6))
        const absorption=1-.04*expansion*clamp(chroma/68)-pathLoss*clamp(1+Math.min(0,chroma)/42,.26,1) -
          shoulderGlint*(.035+.13*Math.max(0,nx)+.12*ny*ny)
        out[dest+c]=transmission*absorption+returnFlux*(1-.43*clamp(chroma/72))
      }
    } else if (settings.profile === 'neutral-button-dark') {
      // Independently calibrated diffuse dark control response. Tone is
      // derived from the actual blurred scene, never a baked backdrop.
      const incidentL = .2126 * transmittedFace[0]! + .7152 * transmittedFace[1]! + .0722 * transmittedFace[2]!
      const gain = clamp(.62 + .34 * (Math.sqrt(incidentL / 255) - Math.sqrt(40 / 255)), .47, .80)
      for (let c = 0; c < 3; c++) face[c] = mix(transmittedFace[c]! * gain, settings.tint[c]!, settings.tintAmount)
      const faceL = .2126 * face[0]! + .7152 * face[1]! + .0722 * face[2]!
      for (let c = 0; c < 3; c++) out[dest + c] = 1.015 * (faceL + 1.72 * (face[c]! - faceL)) + geometry[base + 4]!
        + clamp((raw[c]! - realL) * spillWeight, -24, 24)
    } else if (settings.profile === 'slide-thumb-dark') {
      // The first-party track and its progress pigment sit between the
      // registered scene and the lens. Both participate in transmission.
      const depth=geometry[base+6]!,side=geometry[base+7]!
      const edge=geometry[base+4]!,ink=settings.tintAmount
      for(let c=0;c<3;c++){
        const rail=transmittedFace[c]!*.82+35+2*side-4*Math.exp(-depth/6)
        const channel=settings.tint[c]!
        const beneath=ink===1 ? channel*(1.045+.025*geometry[base+8]!)+2
          : mix(rail,channel*(1.06+.13*side)+13,ink)
        out[dest+c]=beneath+edge*(1-beneath/300)
      }
    } else if (settings.profile === 'action-tint-dark') {
      // Pigment absorbs the longer path through the rounded shoulder.
      const depth=geometry[base+6]!, vertical=geometry[base+8]!
      const lateral=geometry[base+7]!
      const through=1-(.34-.04*vertical-.055*lateral)*Math.exp(-depth/4.1)
      const density=clamp(settings.tintAmount*1.20)
      for (let c=0;c<3;c++) out[dest+c]=mix(transmittedFace[c]!,settings.tint[c]!,density)*through+geometry[base+4]!
    } else if (settings.profile === 'neutral-input-dark' || settings.profile === 'select-trigger-dark') {
      // Diffuse the stock pigment toward luminance without losing the
      // registered opacity or the hue of the actual transmitted scene.
      const pigment = .2126*settings.tint[0] + .7152*settings.tint[1] + .0722*settings.tint[2]
      for (let channel = 0; channel < 3; channel++) {
        const smoke = .836 * pigment + .32 * (settings.tint[channel]! - pigment)
        out[dest+channel] = mix(transmittedFace[channel]!, smoke, settings.tintAmount) + geometry[base+4]!
      }
    } else if (frostWeight > 0) {
      const luminance = .2126 * face[0]! + .7152 * face[1]! + .0722 * face[2]!
      for (let channel = 0; channel < 3; channel++) {
        const spill = settings.profile === 'neutral-card-dark' ? clamp((raw[channel]! - realL) * spillWeight, -24, 24) : 0
        const baseInk = (luminance + saturation * (face[channel]! - luminance)) * gain
        out[dest + channel] = settings.profile === 'smoke-tile-dark'
          ? mix(baseInk,255,geometry[base + 4]!) : baseInk + geometry[base + 4]! + spill
      }
    } else {
      for (let channel = 0; channel < 3; channel++) out[dest + channel] = face[channel]! + geometry[base + 4]!
    }
    // The stock dark frost lifts shadows while holding the existing midtones.
    if (settings.matte && !settings.light && settings.edgeFamily==='card') {
      const blackLift=4*clamp((37-Math.max(transmittedFace[0]!,transmittedFace[1]!,transmittedFace[2]!))/15)
      for(let c=0;c<3;c++) out[dest+c]=out[dest+c]!+blackLift
    }
    out[dest + 3] = 255 * coverage * (1-backdrop)
  }
  return true
}

/** Unit-mass damped compression with retained velocity on interruption.
 * The native target never scales. The paint plane has an 8px safety margin. */
export function advanceCapPressure(level:number, velocity:number, held:boolean, elapsedMs:number) {
  const goal=held?1:0
  const dt=clamp(elapsedMs,0,100)/1000
  const omega=held?16:15, loss=held?.6:.97
  const f=omega*Math.sqrt(1-loss*loss)
  const e=Math.exp(-omega*loss*dt)
  const displacement=level-goal
  const a=Math.cos(dt*f), b=Math.sin(dt*f)/f
  const x=goal+e*(displacement*a+(velocity+loss*omega*displacement)*b)
  const v=e*(velocity*a-(loss*omega*velocity+omega*omega*displacement)*b)
  return Math.abs(x-goal)<.002&&Math.abs(v)<.04
    ? {level:goal,velocity:0} : {level:x,velocity:v}
}

/** The painted surface is sampled at its current bounds, within a stationary
 * observed canvas. This keeps the ray origins registered during movement. */
export function buttonPaintBox(box:OpticalBounds, margin:number, pressure:number, action=false):OpticalBounds|null {
  const w=box.width-2*margin,h=box.height-2*margin
  if (!(w>0&&h>0&&margin>0&&Number.isFinite(pressure))) return null
  // A pill gains more height proportionally than width. Keep each axis
  // inside the observed padding, even during the spring overshoot.
  const expansion=clamp(pressure,0,1.12)
  const width=w+Math.min(margin*1.25,w*(action?.047:.125))*expansion
  const height=h+Math.min(margin,h*(action?.047:1/6))*expansion
  return {left:box.left+(box.width-width)/2,top:box.top+(box.height-height)/2,width,height}
}

/** Diffuse light entering the actual transmitted button material at the
 * press location. Preserve its alpha, local reflections and pigment. */
export function illuminateButton(pixels:Uint8ClampedArray,width:number,height:number,pressure:number,x:number,y:number) {
  if(pressure<=0)return
  const radius=Math.max(width,height)*.9
  const strength=clamp(pressure)*.735
  for(let row=0;row<height;row++)for(let col=0;col<width;col++){
    const i=(row*width+col)*4
    if(!pixels[i+3])continue
    const d2=((col+.5-width*x)**2+(row+.5-height*y)**2)/(radius*radius)
    const amount=strength*Math.exp(-1.28*d2)
    // A narrow glancing response follows the curved capsule, preserving
    // the actual alpha and the sampled scene's local color variation.
    const dx=Math.max(0,Math.abs(col+.5-width/2)-(width-height)/2)
    const depth=height/2-Math.hypot(dx,row+.5-height/2)
    const glint=clamp(pressure)*.38*Math.exp(-Math.max(0,depth)*52/height)
    for(let c=0;c<3;c++)pixels[i+c]=mix(mix(pixels[i+c]!,c===2?255:c===1?235:228,amount),255,glint)
  }
}

/** Optional stock two-part action. Layout and focus stay on the native button.
 * The two fronts share a scene sample, light direction and framebuffer. */
type ActionContour = { merged?: boolean; radiance?: number; cap: number; gap: number; press: number; hover: number; rtl: boolean; x: number; y: number }

export function actionPaintBox(box:OpticalBounds,margin:number,hover:number,press:number) {
  const w=box.width-2*margin,h=box.height-2*margin
  if (!(w>0 && h>0 && margin>0 && Number.isFinite(w+h+hover+press)))return null
  const p=clamp(press), lift=clamp(hover,0,1.1)
  const width=w+Math.min(1.8*margin,w*.08*p + .19*h*lift*(1-p))
  const height=h+Math.min(1.8*margin,h*(.167*lift+.042*p))
  const drift=Math.min(.04*h*lift*(1-p),Math.max(0,(box.width-width)/2))
  return {left:box.left+(box.width-width)/2+drift,top:box.top+(box.height-height)/2,width,height}
}

export function actionEdge(x:number,y:number,w:number,h:number,state:ActionContour) {
  const u=state.rtl?w-x:x, p=clamp(state.press)
  if(state.merged||p>=1)return opticalEdge(x,y,w,h,h/2)
  // The inner edges roll towards each other under load, then continue
  // through the contact point until there is just one outer silhouette.
  const cap=Math.min(w/2,state.cap+h*.14*state.hover)
  const gap=Math.max(0,state.gap-h*.13*state.hover)
  const split=w-cap-gap
  const a=opticalEdge(u,y,split+(w-split)*p,h,h/2)
  const offset=(w-cap)*(1-p)
  const b=opticalEdge(u-offset,y,w-offset,h,h/2)
  if(p===0){
    const closer=a.distance<=b.distance?a:b
    return state.rtl?{...closer,nx:-closer.nx}:closer
  }
  const softness=Math.max(.001,h*.28*p*(1-p))
  const t=clamp(.5+.5*(b.distance-a.distance)/softness)
  const nx=mix(b.nx,a.nx,t),ny=mix(b.ny,a.ny,t)
  const length=Math.hypot(nx,ny)||1
  return {distance:mix(b.distance,a.distance,t)-t*(1-t)*softness,
    nx:(state.rtl?-nx:nx)/length,ny:ny/length}
}

function lightAction(pixels:Uint8ClampedArray,w:number,h:number,geometry:Float32Array,stride:number,state:ActionContour){
  const pressed=clamp(state.press), raised=clamp(state.hover)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x, j=4*i, g=i*stride
    if(!pixels[j+3])continue
    const depth=geometry[g+6]!,ny=geometry[g+8]!
    const polish=Math.exp(-(((depth-1.9)/1.05)**2))
    const lift=raised*polish*(ny<0?44:20)*ny*ny
    const falloff=Math.hypot(x+.5-state.x*w,y+.5-state.y*h)/w
    const incident=pressed*clamp(1-.47*falloff) + (state.radiance ?? 0)*.77
    const gradient=(y+.5)/h
    const shoulder=Math.exp(-depth/4.1)
    const transmission=.93+.09*gradient+(.09+.26*pressed)*shoulder + .035*ny*ny*Math.exp(-depth/11)
    // Shorten the high-gain side reflection on the luminous result
    // surface while retaining the sampled straight top and bottom.
    const sideRoll=1-geometry[g+7]!**2*(state.merged?.29*polish:.04*(1-shoulder)*(1-pressed))
    // Boost luminance in the registered pigment, retaining its hue until
    // the brightest channels saturate. The pointer contributes white light.
    for(let c=0;c<3;c++){
      const base=pixels[j+c]!
      pixels[j+c]=base*transmission*sideRoll*(1+incident*1.04)+
        (1-pressed)*lift+incident*((state.merged?2:29)+23*polish)
    }
  }
}

/** Result light is independent of pointer pressure. A long-running promise
 * has no perpetual redraw loop. Its steady part is woken by state change. */
export function actionResponseBox(box:OpticalBounds, margin:number, intrinsic:number, phase:'pending'|'success',
  elapsed:number, hover:number, previousWidth:number) {
  const available=box.width-2*margin,h=box.height-2*margin
  if (!(h>0 && available>0 && intrinsic>0 && margin>0 && previousWidth>0 &&
    Number.isFinite(available+h+intrinsic+elapsed+hover+previousWidth)))return null
  const time=Math.max(0,elapsed)
  const lift=clamp(hover)
  const landing=phase==='success'
  const pulse=landing?clamp(time/200)*clamp((1440-time)/300):0
  // The landing holds its incident light through the check entrance, then
  // falls back to the base pigment. Pending loses the release flash sooner.
  const glow=landing?Math.exp(-time/1490)*1.015*clamp((1560-time)/500):Math.exp(-time/410)*1.03
  const travel=1-Math.pow(1-clamp(time/300),3)
  const target=Math.min(available,intrinsic)
  const width=Math.min(box.width,mix(previousWidth,target,travel)+(.17*lift+.21*pulse)*h)
  const height=Math.min(box.height,h*(1+.167*lift+.083*pulse))
  return {bounds:{width,height,left:box.left+(box.width-width)/2,top:box.top+(box.height-height)/2},
    glow:glow<.01?0:glow,active:time<300||pulse>0||glow>=.01}
}
