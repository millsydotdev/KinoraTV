import { describe, expect, it, vi } from 'vitest'
import { badgeOpticalPolicy, advanceBadgeClock, advanceBadgeFrame, badgeCapsuleRay, badgeChromaticShift, badgeEdgeBlurSpread, badgeEdgeCoverage, badgeLensPixel, badgeRepeatWidth, badgeShadowMetrics, sampleBadgeRaster, paintFlowBadge, type BadgeFrame, type BadgeOpticsWorkspace } from './flowBadgeMaterial'

describe('first-party flowing promotional badge material', () => {
  it('uses a 12px repeat allowance around actual measured text and a four-pixel square', () => {
    expect(badgeRepeatWidth(24)).toBe(36)
    expect(badgeRepeatWidth(58.5)).toBe(70.5)
  })
  it('has the requested .4 cycles/s rest timing, independent .25 and 3.5x parent hover target', () => {
    let a = { phase: 0, rate: 1 }, b = { phase: 0, rate: 1 }, slower = { phase: 0, rate: 1 }
    for (let n = 0; n < 10; n++) {
      a = advanceBadgeClock(a, .1, .4, false, false)
      b = advanceBadgeClock(b, .1, .4, true, false)
      slower = advanceBadgeClock(slower, .1, .25, false, false)
    }
    expect(a.phase).toBeCloseTo(.4)
    expect(slower.phase).toBeCloseTo(.25)
    expect(b.rate).toBeGreaterThan(2)
    for (let n = 0; n < 60; n++) b = advanceBadgeClock(b, .1, .4, true, false)
    expect(b.rate).toBeCloseTo(3.5, 3)
    expect(a.rate).toBe(1) // distinct parent clocks do not accelerate together
    for (let n = 0; n < 25; n++) b = advanceBadgeClock(b, .1, .4, false, false)
    expect(b.rate).toBeLessThan(1.06)
    const stopped = advanceBadgeClock(b, .1, .4, true, true)
    expect(stopped.phase).toBe(b.phase)
    expect(stopped.rate).toBe(1)
  })
  it('matches the reference badge clock step, bounded cadence, and reduced-motion pause', () => {
    const frame = 1 / 60
    const initial = { phase: 0, rate: 1 }
    const first = advanceBadgeFrame(initial, frame, .4, false, false)
    expect(first.rate).toBe(1)
    expect(first.phase).toBeCloseTo(.4 / 60, 8)
    const hovered = advanceBadgeFrame(initial, frame, .4, true, false)
    expect(hovered.rate).toBeCloseTo(1 + (3.5 - 1) * (frame * 1.6), 8)
    expect(hovered.phase).toBeCloseTo(.4 * hovered.rate / 60, 8)
    const highRefresh = advanceBadgeFrame(initial, 1 / 120, .4, false, false)
    expect(highRefresh.phase).toBeCloseTo(.4 / 120, 8)
    const stalled = advanceBadgeFrame(initial, 1, .4, false, false)
    expect(stalled.phase).toBeCloseTo(.4 / 30, 8) // elapsed is capped at 30Hz
    let rest = initial, fast = initial, slower = initial
    for (let n = 0; n < 60; n++) {
      rest = advanceBadgeFrame(rest, frame, .4, false, false)
      fast = advanceBadgeFrame(fast, frame, .4, true, false)
      slower = advanceBadgeFrame(slower, frame, .25, false, false)
    }
    expect(rest.phase).toBeCloseTo(.4)
    expect(slower.phase).toBeCloseTo(.25)
    expect(fast.rate).toBeGreaterThan(2)
    for (let n = 0; n < 300; n++) fast = advanceBadgeFrame(fast, frame, .4, true, false)
    expect(fast.rate).toBeCloseTo(3.5, 3)
    const paused = advanceBadgeFrame(fast, frame, .4, true, true)
    expect(paused.phase).toBe(fast.phase)
    expect(paused.rate).toBe(fast.rate)
  })
  it('maps the stock badge shadow and edge blur through the reference 80-unit lens scale', () => {
    const shadow = badgeShadowMetrics(22)
    expect(shadow.offset).toBeCloseTo(2.97, 8)
    expect(shadow.softness).toBeCloseTo(7.425, 8)
    // The source shader's LOD formula clamps this 22px badge to base level at
    // DPR 1. At DPR 2 it rises only to ~0.154 mip levels, not a 2.2px smear.
    expect(badgeEdgeBlurSpread(22, 1, 1)).toBe(0)
    expect(badgeEdgeBlurSpread(22, 2, 1)).toBeCloseTo(.113, 2)
    expect(badgeEdgeBlurSpread(22, 2, 0)).toBe(0)
    expect(badgeEdgeBlurSpread(22, 2, 1)).toBeGreaterThan(badgeEdgeBlurSpread(22, 1, 1))
  })
  it('uses the source one-pixel smoothstep edge mask with diagonal fwidth coverage', () => {
    expect(badgeEdgeCoverage(-.5, 0, -1, 1)).toBeCloseTo(.84375, 8)
    expect(badgeEdgeCoverage(0, 0, -1, 1)).toBeCloseTo(.5, 8)
    expect(badgeEdgeCoverage(.5, 0, -1, 1)).toBeCloseTo(.15625, 8)
    const diagonal = badgeEdgeCoverage(-.5, Math.SQRT1_2, -Math.SQRT1_2, 1)
    expect(diagonal).toBeGreaterThan(0)
    expect(diagonal).toBeLessThan(badgeEdgeCoverage(-.5, 0, -1, 1))
    expect(badgeEdgeCoverage(-.5, 0, -1, 2)).toBeCloseTo(1, 8)
  })
  it('uses the stock badge red/blue dispersion offset without dampening the channels', () => {
    expect(badgeChromaticShift(22, 1, 1)).toBeCloseTo(.22869, 5)
    expect(badgeChromaticShift(22, 1, 0)).toBe(0)
    expect(badgeChromaticShift(22, 2, 1)).toBeCloseTo(.45738, 5)
  })
  it('bends inward on capsule shoulders, not the center or outside', () => {
    const center = badgeCapsuleRay(32, 11, 64, 22)
    expect(center.x).toBe(32); expect(center.y).toBe(11)
    expect(badgeCapsuleRay(2, 11, 64, 22).x).toBeGreaterThan(2)
    expect(badgeCapsuleRay(62, 11, 64, 22).x).toBeLessThan(62)
    expect(badgeCapsuleRay(32, 2, 64, 22).y).toBeGreaterThan(2)
    expect(badgeCapsuleRay(66, 11, 64, 22).x).toBe(66)
  })
  it('magnifies real centre detail without freezing or flattening the 42%-height shoulder', () => {
    const interior = badgeCapsuleRay(40, 11, 64, 22)
    expect(interior.x).toBeCloseTo(32 + 8 / 1.1)
    expect(interior.edge).toBe(0)
    const near = badgeCapsuleRay(1, 11, 64, 22)
    const deep = badgeCapsuleRay(9, 11, 64, 22)
    expect(near.x - 1).toBeGreaterThan(4)
    expect(deep.x - 9).toBeLessThan(2.5)
    expect(near.edge).toBeGreaterThan(deep.edge)
    expect(badgeCapsuleRay(63, 11, 64, 22).x).toBeCloseTo(64 - near.x)
  })
  it('calibrates a dark upper contact and narrow lower reflected shoulder without fixing pigment', () => {
    const frame = { width: 64, height: 22, padX: 6, padTop: 8, scale: 1 }
    const raster = (color: readonly number[]) => {
      const data = new Uint8ClampedArray(76 * 56 * 4)
      for (let i = 0; i < data.length; i += 4) data.set(color, i)
      return { width: 76, height: 56, data }
    }
    const orange = raster([208, 68, 8, 255]); const cyan = raster([20, 172, 190, 255])
    // Profile positions in actual physical raster, not snapshot pixels
    // painted into the production math. Edges remain pigment-independent.
    const top = badgeLensPixel(orange, 38, 10, frame)
    const mid = badgeLensPixel(orange, 38, 19, frame)
    const lower = badgeLensPixel(orange, 38, 28, frame)
    expect(top[0]).toBeLessThan(mid[0] - 3)
    expect(mid[0]).toBeGreaterThan(180); expect(mid[0]).toBeLessThan(195)
    expect(lower[0]).toBeGreaterThan(mid[0] + 17)
    expect(lower[1]).toBeGreaterThan(mid[1] + 12)
    expect(lower[3]).toBeCloseTo(255, 6)
    const colored = badgeLensPixel(cyan, 38, 19, frame)
    expect(colored[2]).toBeGreaterThan(colored[0] + 120)
    const far = badgeLensPixel(orange, 0, 0, frame)
    const contact = badgeLensPixel(orange, 38, 7, frame)
    expect(far[3]).toBeLessThan(1); expect(contact[3]).toBeGreaterThan(far[3] + 1)
    expect(contact[3]).toBeLessThan(80)
  })
  it('softens actual moving ink only at the shoulder while retaining sharp centre detail', () => {
    const frame = { width: 64, height: 22, padX: 6, padTop: 8, scale: 1 }
    const stripe = (sourceX: number, white: boolean) => {
      const width = 76, height = 56, data = new Uint8ClampedArray(width * height * 4)
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const value = white && x === sourceX ? 255 : 28
        data.set([value,value,value,255], (y * width + x) * 4)
      }
      return { width, height, data }
    }
    const contrastAt = (x: number, labelShift = 0) => {
      const ray = badgeCapsuleRay(x + .5 - frame.padX, 19.5 - frame.padTop, frame.width, frame.height)
      const sourceX = Math.round(ray.x + frame.padX - .5) + labelShift
      return badgeLensPixel(stripe(sourceX, true), x, 19, frame)[0] - badgeLensPixel(stripe(sourceX, false), x, 19, frame)[0]
    }
    const crisp = contrastAt(38), soft = contrastAt(7)
    expect(crisp).toBeGreaterThan(175)
    expect(soft).toBeGreaterThan(18); expect(soft).toBeLessThan(crisp * .8)
    // Shift the actual glyph stripe by one source pixel. Centre detail
    // remains narrowly sampled, while the shoulder gathers its neighbour.
    expect(contrastAt(38, 1)).toBeLessThan(15)
    expect(contrastAt(7, 1)).toBeGreaterThan(8)
  })
  it('samples real pixel color and transparency without stretching absent scene pixels', () => {
    const source = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) }
    expect(sampleBadgeRaster(source, .5, 0)).toEqual([127.5, 0, 127.5, 255])
    expect(sampleBadgeRaster(source, -.5, 0)).toEqual([255, 0, 0, 127.5])
    expect(sampleBadgeRaster(source, -2, 0)).toEqual([0, 0, 0, 0])
  })
  it('the optical result responds to actual local source raster changes beneath the shoulder', () => {
    const width = 76, height = 56
    const make = (red: number, blue: number) => {
      const data = new Uint8ClampedArray(width * height * 4)
      for (let i = 0; i < data.length; i += 4) data.set([red, 40, blue, 255], i)
      return { width, height, data }
    }
    const f = { width: 64, height: 22, padX: 6, padTop: 8, scale: 1 }
    const red = badgeLensPixel(make(220, 0), 8, 18, f), blue = badgeLensPixel(make(0, 220), 8, 18, f)
    expect(red[0] - blue[0]).toBeGreaterThan(100)
    expect(blue[2] - red[2]).toBeGreaterThan(100)
    expect(red[3]).toBeGreaterThan(200)
    const empty = { width, height, data: new Uint8ClampedArray(width * height * 4) }
    expect(badgeLensPixel(empty, 0, 0, f)[3]).toBeLessThan(1)
  })
})

// These fault fixtures use an intentionally tiny CSS.supports boundary so
// they reach the actual Canvas2D/raster checks with the same literal colors
// in Node and DOM runners. Do not claim this is a browser CSS implementation.
function withFixtureColorSupport(run: (supports: ReturnType<typeof vi.fn>) => void) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'CSS')
  const supports = vi.fn((property: string, value: string) =>
    property === 'color' && (value === '#3291ff' || value === '#fff'))
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { supports } })
  try { run(supports) } finally {
    if (previous) Object.defineProperty(globalThis, 'CSS', previous)
    else Reflect.deleteProperty(globalThis, 'CSS')
  }
}

// Failure vectors: an authored opaque raster, but no actual glyph painting.
// Never a successful Canvas2D claim. A tint-only/scene-only image is not ready.
it('does not admit a background-only frame or clear tint without an owned scene', () => withFixtureColorSupport(supports => {
  const width = 76, height = 56
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < data.length; i += 4) data.set([50, 80, 120, 255], i)
  const raster = { width, height, data }
  const local = {
    canvas: { width, height }, fillStyle: '', letterSpacing: '',
    isContextLost: () => false, setTransform() {}, clearRect() {}, fillRect: vi.fn(), fillText: vi.fn(),
    measureText: () => ({ width: 22, actualBoundingBoxAscent: 9 }),
    getImageData: vi.fn(() => raster), // intentionally drops all text and separator drawing
  } as unknown as CanvasRenderingContext2D
  let presented = false
  const output = {
    canvas: { width, height }, isContextLost: () => false, setTransform() {}, clearRect() {},
    createImageData: vi.fn((w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) })),
    putImageData() { presented = true },
  } as unknown as CanvasRenderingContext2D
  const frame: BadgeFrame = { width: 64, height: 22, padX: 6, padTop: 8, scale: 1,
    label: 'New', paint: '#3291ff', ink: '#fff', separator: '#fff', font: '600 12px sans-serif', tracking: '-0.12px',
    tint: .82, phase: .2, still: false, direction: 'ltr' }
  const quarter = { isContextLost: () => false } as unknown as CanvasRenderingContext2D
  const optics:BadgeOpticsWorkspace = {}
  expect(paintFlowBadge(output, local, quarter, frame, undefined, optics)).toBe(false)
  const firstPlane = optics.plane
  expect(firstPlane).toBeInstanceOf(Float64Array)
  expect(firstPlane?.length).toBe(width * height * 9)
  expect(supports.mock.calls).toEqual([['color','#3291ff'],['color','#fff'],['color','#fff']])
  expect(local.fillText).toHaveBeenCalled()
  expect(local.getImageData).toHaveBeenCalledTimes(3)
  expect(output.createImageData).toHaveBeenCalledWith(width,height) // actual projected raster witness evaluated
  expect(presented).toBe(false)
  vi.mocked(local.getImageData).mockClear()
  vi.mocked(local.fillText).mockClear()
  vi.mocked(output.createImageData).mockClear()
  expect(paintFlowBadge(output, local, quarter, { ...frame, tint: .35 })).toBe(false)
  expect(local.getImageData).not.toHaveBeenCalled() // absent required scene refuses before any local glyph paint
  expect(local.fillText).not.toHaveBeenCalled()
  expect(output.createImageData).not.toHaveBeenCalled()
  // The final read now contains authored square-only pixels; the glyph-only
  // read is unchanged. No square can stand in for actual rendered lettering.
  const squareData = new Uint8ClampedArray(data)
  for (let y = 17; y < 21; y++) for (let x = 20; x < 24; x++) squareData.set([255, 255, 255, 255], (y * width + x) * 4)
  let reads = 0
  local.getImageData = () => ({ width, height, data: ++reads === 3 ? squareData : data }) as ImageData
  expect(paintFlowBadge(output, local, quarter, { ...frame, phase: .7 }, undefined, optics)).toBe(false)
  expect(optics.plane).toBe(firstPlane) // geometry reused, actual glyph witness still refuses
  expect(reads).toBe(3)
  expect(local.fillText).toHaveBeenCalled()
  expect(local.fillRect).toHaveBeenCalled()
  expect(output.createImageData).toHaveBeenCalledWith(width,height)
  expect(presented).toBe(false)
  local.getImageData = () => raster as ImageData
  expect(paintFlowBadge(output, local, quarter, {...frame,width:62,padX:7}, undefined, optics)).toBe(false)
  expect(optics.plane).not.toBe(firstPlane) // exact changed geometry, not merely scene revision
  expect(presented).toBe(false)
}))

it('fails closed before paint when CSS color capability is absent or refuses the supplied color', () => {
  const frame: BadgeFrame = { width: 64, height: 22, padX: 6, padTop: 8, scale: 1, label: 'New',
    paint: '#3291ff', ink: '#fff', separator: '#fff', font: '600 12px sans-serif', tracking: '-.12px',
    tint: .82, phase: 0, still: false, direction: 'ltr' }
  const source = { canvas: { width: 76, height: 56 }, fillStyle: 'untouched', setTransform: vi.fn() } as unknown as CanvasRenderingContext2D
  const output = { canvas: { width: 76, height: 56 }, putImageData: vi.fn() } as unknown as CanvasRenderingContext2D
  const quarter = {} as CanvasRenderingContext2D
  const previous = Object.getOwnPropertyDescriptor(globalThis,'CSS')
  try {
    for (const unavailable of [undefined, {}]) {
      Object.defineProperty(globalThis,'CSS',{ configurable:true,value:unavailable })
      expect(paintFlowBadge(output,source,quarter,frame)).toBe(false)
      expect(source.fillStyle).toBe('untouched')
    }
  } finally {
    if(previous)Object.defineProperty(globalThis,'CSS',previous)
    else Reflect.deleteProperty(globalThis,'CSS')
  }
  withFixtureColorSupport(supports => {
    expect(paintFlowBadge(output,source,quarter,{...frame,paint:'invalid-paint'})).toBe(false)
    expect(supports).toHaveBeenCalledExactlyOnceWith('color','invalid-paint')
    expect(source.fillStyle).toBe('untouched')
  })
  expect(source.setTransform).not.toHaveBeenCalled()
  expect(output.putImageData).not.toHaveBeenCalled()
})

it('requires each exact full optical authority and never widens the default/lower material tier', () => {
  const full = { materialTier: 'full', materialStyle: 'optical', materialCapability: 'backdrop',
    materialAccessibilityFallback: 'inactive', transparency: 'full', prismContentTier: 'full' }
  expect(badgeOpticalPolicy(full)).toBe(true)
  expect(badgeOpticalPolicy({})).toBe(false)
  for (const key of Object.keys(full)) expect(badgeOpticalPolicy({ ...full, [key]: 'denied' })).toBe(false)
  expect(badgeOpticalPolicy({ ...full, materialTier: 'solid' })).toBe(false)
  expect(badgeOpticalPolicy({ ...full, prismContentTier: 'lightweight' })).toBe(false)
})

it('rejects any nonopaque backing crop before downsampling can conceal it', () => withFixtureColorSupport(supports => {
  const width = 76, height = 56
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  data[3] = 254
  const source = { canvas: { width, height }, fillStyle: '', isContextLost: () => false,
    setTransform() {}, clearRect() {}, fillRect: vi.fn(), fillText: vi.fn() } as unknown as CanvasRenderingContext2D
  const output = { canvas: { width, height }, isContextLost: () => false, putImageData: vi.fn() } as unknown as CanvasRenderingContext2D
  let downsampled = false
  const quarter = { canvas: { width: 19, height: 14 }, isContextLost: () => false,
    drawImage() { downsampled = true } } as unknown as CanvasRenderingContext2D
  const crop = { canvas: { width, height }, isContextLost: () => false, setTransform() {}, clearRect() {}, drawImage: vi.fn(),
    getImageData: vi.fn(() => ({ width, height, data })) } as unknown as CanvasRenderingContext2D
  const scene = { width, height } as HTMLCanvasElement
  const f: BadgeFrame = { width: 64, height: 22, padX: 6, padTop: 8, scale: 1, label: 'New', paint: '#3291ff', ink: '#fff',
    separator: '#fff', font: '600 12px sans-serif', tracking: '-.12px', tint: .35, phase: 0, still: false, direction: 'ltr',
    scene: { canvas: scene, sx: 0, sy: 0, sw: width, sh: height } }
  expect(paintFlowBadge(output, source, quarter, f, crop)).toBe(false)
  expect(supports.mock.calls).toEqual([['color','#3291ff'],['color','#fff'],['color','#fff']])
  expect(crop.drawImage).toHaveBeenCalledExactlyOnceWith(scene,0,0,width,height,0,0,width,height)
  expect(crop.getImageData).toHaveBeenCalledExactlyOnceWith(0,0,width,height)
  expect(data[3]).toBe(254)
  expect(downsampled).toBe(false)
  expect(source.fillRect).not.toHaveBeenCalled()
  expect(source.fillText).not.toHaveBeenCalled()
  expect(output.putImageData).not.toHaveBeenCalled()
}))


// Stateful framebuffer fault boundary only: the native Canvas2D positive and
// no-op clear/put reproduction are separately exercised on a real raster.
it('requires a cleared exact glyph witness before trusting fresh final readback', () => withFixtureColorSupport(() => {
  const width = 76, height = 56
  const base = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < base.length; i += 4) base.set([30, 40, 50, 255], i)
  const glyph = new Uint8ClampedArray(base)
  for (let y = 16; y < 24; y++) for (let x = 32; x < 42; x++) glyph.set([255, 255, 255, 255], (y * width + x) * 4)
  let reads = 0
  const source = { canvas: {width,height}, fillStyle:'', letterSpacing:'', isContextLost:()=>false,
    setTransform(){}, clearRect(){}, fillRect(){}, fillText(){}, measureText:()=>({width:22,actualBoundingBoxAscent:9}),
    getImageData:()=>({width,height,data:reads++%3===0?base:glyph})
  } as unknown as CanvasRenderingContext2D
  const storage = new Uint8ClampedArray(width*height*4)
  let noClear=false,noWrite=false
  const clear=vi.fn(()=>{if(!noClear)storage.fill(0)})
  const write=vi.fn((image:ImageData)=>{if(!noWrite)storage.set(image.data)})
  const read=vi.fn((x:number,y:number,w:number,h:number)=>{
    expect(w).toBe(1);expect(h).toBe(1)
    const i=(y*width+x)*4
    return {width:w,height:h,data:storage.slice(i,i+4)}
  })
  const output={canvas:{width,height},isContextLost:()=>false,setTransform(){},clearRect:clear,putImageData:write,
    createImageData:(w:number,h:number)=>({width:w,height:h,data:new Uint8ClampedArray(w*h*4)}),getImageData:read
  } as unknown as CanvasRenderingContext2D
  const quarter={isContextLost:()=>false} as unknown as CanvasRenderingContext2D
  const frame:BadgeFrame={width:64,height:22,padX:6,padTop:8,scale:1,label:'New',paint:'#3291ff',ink:'#fff',separator:'#fff',
    font:'600 12px sans-serif',tracking:'-.12px',tint:.82,phase:.25,still:false,direction:'ltr'}
  const workspace:BadgeOpticsWorkspace={}
  const render=()=>paintFlowBadge(output,source,quarter,frame,undefined,workspace)
  expect(render()).toBe(true)
  expect(read).toHaveBeenCalledTimes(2)
  expect(read.mock.calls[0]).toEqual(read.mock.calls[1]) // exact same cleared and repainted glyph pixel
  const prior=storage.slice(); expect(prior.some((value,index)=>index%4===3&&value>0)).toBe(true)
  noClear=true;noWrite=true;read.mockClear();write.mockClear()
  expect(render()).toBe(false)
  expect(read).toHaveBeenCalledOnce(); expect(write).not.toHaveBeenCalled()
  expect(storage).toEqual(prior)
  noClear=false;read.mockClear();write.mockClear()
  expect(render()).toBe(false) // real clear happened, final write failed
  expect(read).toHaveBeenCalledTimes(2);expect(write).toHaveBeenCalledOnce()
  expect(storage.every(value=>value===0)).toBe(true)
  noWrite=false;read.mockClear();write.mockClear()
  expect(render()).toBe(true);expect(read).toHaveBeenCalledTimes(2);expect(storage).toEqual(prior)
}))

it('keeps the narrow refracting strip separate from center magnification',()=>{
  const body=badgeCapsuleRay(15,4,64,22)
  expect(body.edge).toBe(0)
  expect(body.y).toBeGreaterThan(4)
  expect(body.y).toBeLessThan(5)
  expect(badgeCapsuleRay(15,1,64,22).edge).toBeGreaterThan(.5)
})

it('returns to transparent after the outer penumbra and keeps the lower contact',()=>{
  const frame={width:64,height:22,padX:6,padTop:8,scale:1}
  const source={width:76,height:56,data:new Uint8ClampedArray(76*56*4).fill(255)}
  const alpha=(y:number)=>badgeLensPixel(source,38,y,frame)[3]
  expect(alpha(34)).toBeGreaterThan(alpha(40))
  expect(alpha(34)).toBeLessThan(26)
  expect(alpha(40)).toBeGreaterThan(0)
  expect(Math.round(alpha(48))).toBe(0)
})
