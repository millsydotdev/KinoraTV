// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { PrismOpticalSurface, type PrismOpticalScene } from './PrismOpticalSurface'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import {
  actionEdge,actionPaintBox,actionResponseBox,advanceCapPressure,buttonPaintBox,illuminateButton,coversOpticalBounds, MAX_OPTICAL_AXIS, MAX_OPTICAL_PIXELS, opticalDisplacement,
  opticalEdge, opticalRasterSize, opticalSamplePlan, renderOpticalPixels, resolveOpticalSettings,
} from './prismOpticalSurfaceMath'

const scene = { left: -60, top: -60, width: 200, height: 180 }
const surface = { left: 0, top: 0, width: 80, height: 60 }

function fixture(settings = resolveOpticalSettings({ material: 'clear', frost: 0, tintAmount: 0 })) {
  const size = opticalRasterSize(surface.width, surface.height, 1)!
  const plan = opticalSamplePlan(scene, surface, size, settings)!
  const data = new Uint8ClampedArray(plan.rasterWidth * plan.rasterHeight * 4)
  for (let y = 0; y < plan.rasterHeight; y++) for (let x = 0; x < plan.rasterWidth; x++) {
    const index = (y * plan.rasterWidth + x) * 4
    const sceneX = plan.left + (x + .5) / plan.xScale
    const sceneY = plan.top + (y + .5) / plan.yScale
    data[index] = Math.round(sceneX + 20)
    data[index + 1] = Math.floor(sceneY / 3) % 2 === 0 ? 35 : 210
    data[index + 2] = Math.round(200 - sceneX)
    data[index + 3] = 255
  }
  const source = { data, width: plan.rasterWidth, height: plan.rasterHeight }
  const render = (radius = 15) => renderOpticalPixels(source, plan, surface, size, radius, settings)
  return { size, plan, source, render }
}
function pixel(data: Uint8ClampedArray, x: number, y: number) {
  const i = (y * surface.width + x) * 4
  return Array.from(data.slice(i, i + 4))
}

describe('first-party optical surface scene math', () => {
  it('keeps generic materials on the surface family and uses only validated explicit or neutral-stock families', () => {
    expect(resolveOpticalSettings({material:'frosted'}).edgeFamily).toBe('surface')
    expect(resolveOpticalSettings({material:'hybrid'}).edgeFamily).toBe('surface')
    expect(resolveOpticalSettings({material:'clear'}).edgeFamily).toBe('surface')
    expect(resolveOpticalSettings({material:'hybrid',edgeFamily:'card'}).edgeFamily).toBe('card')
    expect(resolveOpticalSettings({material:'hybrid',edgeFamily:'untrusted' as never}).edgeFamily).toBe('surface')
    expect(resolveOpticalSettings({material:'frosted',profile:'neutral-card-dark',light:'dark'}).edgeFamily).toBe('card')
    expect(resolveOpticalSettings({material:'hybrid',profile:'neutral-button-dark',light:'dark'}).edgeFamily).toBe('button')
  })
  it('caps DPR, raster area and extreme single axes; refuses invalid dimensions', () => {
    const capped = opticalRasterSize(4000, 3000, 3)!
    expect(capped.width * capped.height).toBeLessThanOrEqual(MAX_OPTICAL_PIXELS)
    expect(Math.max(capped.width, capped.height)).toBeLessThanOrEqual(MAX_OPTICAL_AXIS)
    expect(opticalRasterSize(40, 30, 5)).toMatchObject({ width: 80, height: 60 })
    expect(opticalRasterSize(1e9, 1, 2)).toBeNull()
    expect(opticalRasterSize(Infinity, 100, 2)).toBeNull()
    expect(opticalRasterSize(0, 30, 2)).toBeNull()
  })
  it('refuses missing registration and clamps the actual local crop to the scene', () => {
    expect(coversOpticalBounds(scene, surface)).toBe(true)
    expect(coversOpticalBounds({ ...scene, left: 1 }, surface)).toBe(false)
    expect(coversOpticalBounds({ ...scene, width: NaN }, surface)).toBe(false)
    expect(coversOpticalBounds({ left: 1e308, top: 0, width: 1e308, height: 1 }, surface)).toBe(false)
    const { plan } = fixture()
    expect(plan.left).toBeGreaterThanOrEqual(scene.left)
    expect(plan.left + plan.width).toBeLessThanOrEqual(scene.left + scene.width)
    expect(plan.rasterWidth * plan.rasterHeight).toBeLessThanOrEqual(393216)
    const size = opticalRasterSize(surface.width, surface.height, 1)!
    const material = resolveOpticalSettings({ frost: 10 })
    // Surface fully covered but the complete ray/blur margin is not.
    expect(coversOpticalBounds({ left: -1, top: -1, width: 82, height: 62 }, surface)).toBe(true)
    expect(opticalSamplePlan({ left: -1, top: -1, width: 82, height: 62 }, surface, size, material)).toBeNull()
    const full = opticalSamplePlan(scene, surface, size, material)!
    expect(full.margin).toBeGreaterThan(20)
    expect(full.margin * full.xScale).toBeGreaterThan(2 * full.blurX + 2)

  })
  it('uses negative interior distance and outward edge normals, including rounded corners', () => {
    expect(opticalEdge(40, 0, 80, 60, 15)).toEqual({ distance: 0, nx: 0, ny: -1 })
    expect(opticalEdge(80, 30, 80, 60, 15)).toEqual({ distance: 0, nx: 1, ny: 0 })
    expect(opticalEdge(40, 30, 80, 60, 15).distance).toBe(-30)
    const corner = opticalEdge(0, 0, 80, 60, 15)
    expect(corner.distance).toBeGreaterThan(0)
    expect(corner.nx).toBeCloseTo(-Math.SQRT1_2)
    expect(corner.ny).toBeCloseTo(-Math.SQRT1_2)
    expect(opticalEdge(0, 0, 80, 60, 100).distance).toBeGreaterThan(corner.distance)
  })
  it('limits displacement and makes shoulder transition continuous', () => {
    expect(opticalDisplacement(0, 60, 1)).toBe(0)
    expect(opticalDisplacement(7, 60, 1)).toBeGreaterThan(7)
    expect(opticalDisplacement(7, 60, 0)).toBe(0)
    expect(opticalDisplacement(40, 60, 1)).toBeCloseTo(0)
    expect(opticalDisplacement(18, 1000, 1)).toBeLessThanOrEqual(13)
  })
  it('composites a uniform native dialog backdrop exactly once and keeps the rim opaque', () => {
    const {source,render} = fixture(resolveOpticalSettings({
      material: 'frosted', profile: 'smoke-dialog-dark', edgeFamily: 'panel',
      tint: [0,0,0], tintAmount: .6, frost: 8,
    }))
    for (let i = 0; i < source.data.length; i += 4) source.data.fill(100, i, i + 3)
    const frame = render()!
    const center = pixel(frame, 40, 30)
    const alpha = center[3]! / 255
    expect(alpha).toBeLessThan(1)
    expect(pixel(frame, 40, 2)[3]).toBe(255)
    for (const channel of center.slice(0, 3)) {
      expect(Math.abs(channel * alpha + 100 * (1 - alpha) - 40)).toBeLessThan(1)
    }
  })
  it('maps true scene colors at the center, clips rounded exterior and visibly refracts the shoulder', () => {
    const bent = fixture().render()!
    const clear = fixture(resolveOpticalSettings({ material: 'clear', frost: 0, tintAmount: 0, strength: 0 })).render()!
    expect(pixel(bent, 40, 30)[0]).toBe(61)
    expect(pixel(bent, 40, 30)[2]).toBeCloseTo(160, 0)
    expect(pixel(bent, 0, 0)[3]).toBe(0)
    expect(pixel(bent, 40, 30)[3]).toBe(255)
    // Left outward normal points left, inverse refraction samples deeper to the right.
    expect(pixel(bent, 7, 30)[0]!).toBeGreaterThan(pixel(clear, 7, 30)[0]! + 4)
    expect(pixel(bent, 72, 30)[0]!).toBeLessThan(pixel(clear, 72, 30)[0]! - 4)
  })
  it('frost reduces real alternating-stripe contrast and does not erase actual source variation', () => {
    const crisp = fixture(resolveOpticalSettings({ material: 'clear', frost: 0, tintAmount: 0 })).render()!
    const frosted = fixture(resolveOpticalSettings({ material: 'frosted', frost: 8, tintAmount: 0 })).render()!
    const span = (data: Uint8ClampedArray) => Math.abs(pixel(data, 40, 27)[1]! - pixel(data, 40, 30)[1]!)
    expect(span(frosted)).toBeLessThan(span(crisp))
    expect(pixel(frosted, 55, 30)[0]!).toBeGreaterThan(pixel(frosted, 25, 30)[0]! + 15)
  })
  it('disperses a neutral real scene at the edge and preserves neutral interior without tint', () => {
    const settings = resolveOpticalSettings({ material: 'clear', frost: 0, tintAmount: 0 })
    const { source, size, plan, render } = fixture(settings)
    for (let i = 0; i < source.data.length; i += 4) {
      source.data[i + 1] = source.data[i]!
      source.data[i + 2] = source.data[i]!
    }
    const dispersed = render()!
    const undispersed = renderOpticalPixels(source, plan, surface, size, 15, { ...settings, dispersion: 0 })!
    const [r, g, b] = pixel(dispersed, 0, 30)
    expect(r).toBeGreaterThan(b!)
    expect(g).toBeDefined()
    const neutral = pixel(undispersed, 0, 30)
    expect(neutral[0]).toBe(neutral[1])
    expect(neutral[1]).toBe(neutral[2])
    const center = pixel(dispersed, 40, 30)
    expect(center[0]).toBe(center[1])
    expect(center[1]).toBe(center[2])
  })
  it('distinguishes a matte diffuse face from liquid refraction on the same independently authored scene', () => {
    const bounds = { left: 0, top: 0, width: 400, height: 320 }
    const card = { left: 80, top: 80, width: 240, height: 160 }
    const size = opticalRasterSize(card.width, card.height, 1)!
    const draw = (material: 'frosted' | 'clear' | 'hybrid', changed = false) => {
      const settings = resolveOpticalSettings({ material, edgeFamily:'card', frost: 10, tintAmount: .12 })
      const plan = opticalSamplePlan(bounds, card, size, settings)!
      const pixels = new Uint8ClampedArray(plan.rasterWidth * plan.rasterHeight * 4)
      for (let y = 0; y < plan.rasterHeight; y++) for (let x = 0; x < plan.rasterWidth; x++) {
        const sx = Math.floor(plan.left + (x + .5) / plan.xScale)
        const sy = Math.floor(plan.top + (y + .5) / plan.yScale)
        const grid = sx % 36 === 0 || sy % 36 === 0
        const r = grid ? 78 : 60, g = grid ? 85 : 67, b = grid ? 98 : 80
        pixels.set([r + (changed && sx > 200 ? 75 : 0), g, b, 255], (y * plan.rasterWidth + x) * 4)
      }
      const out = renderOpticalPixels({ data: pixels, width: plan.rasterWidth, height: plan.rasterHeight },
        plan, card, size, 28, settings)!
      return { out, plan }
    }
    const matte = draw('frosted'), liquid = draw('hybrid'), clear = draw('clear')
    const value = (data: Uint8ClampedArray, x: number, y: number) => data[(y * size.width + x) * 4]!
    const contrast = (data: Uint8ClampedArray) => {
      let low = 255, high = 0
      for (let y = 60; y < 100; y++) for (let x = 40; x < 200; x++) {
        const v = value(data, x, y); low = Math.min(low, v); high = Math.max(high, v)
      }
      return high - low
    }
    expect(contrast(matte.out)).toBeLessThanOrEqual(3)
    expect(contrast(liquid.out)).toBeGreaterThan(contrast(matte.out) + 6)
    expect(contrast(clear.out)).toBeGreaterThan(contrast(matte.out) + 8)
    // A narrow symmetric highlight, not a second dark outline or broad bent stripe.
    const center = value(matte.out, 120, 80)
    expect(value(matte.out, 120, 0)).toBeGreaterThan(center + 25)
    expect(Math.abs(value(matte.out, 120, 0) - value(matte.out, 120, 159))).toBeLessThanOrEqual(3)
    expect(value(matte.out, 120, 2)).toBeGreaterThan(center + 3)
    expect(Math.abs(value(matte.out, 120, 8) - center)).toBeLessThanOrEqual(3)
    expect(Math.abs(value(matte.out, 120, 32) - center)).toBeLessThanOrEqual(3)
    // A quiet side rim is shaded, unlike the horizontal polished highlight.
    const sideInterior = value(matte.out, 8, 80)
    expect(value(matte.out, 0, 80)).toBeLessThan(sideInterior - 5)
    expect(value(matte.out, 0, 80)).toBeGreaterThan(sideInterior - 12)
    expect(Math.abs(value(matte.out, 1, 80) - sideInterior)).toBeLessThanOrEqual(3)
    expect(value(matte.out, 239, 80)).toBeLessThan(value(matte.out, 231, 80) - 5)
    // Localized matte refraction cannot generate the deep continuous liquid shoulder.
    expect(opticalDisplacement(18, 160, 1, true)).toBeCloseTo(0)
    expect(opticalDisplacement(18, 160, 1)).toBeGreaterThan(10)
    expect(matte.plan.margin * matte.plan.xScale).toBeGreaterThan(3 * matte.plan.blurX + 2)
    expect(opticalSamplePlan({ left: 50, top: 50, width: 300, height: 220 }, card, size,
      resolveOpticalSettings({ material: 'frosted', frost: 10 }))).toBeNull()
    // Strong actual scene changes still transmit: no painted solid or baked backdrop.
    const changed = draw('frosted', true).out
    expect(value(changed, 160, 80)).toBeGreaterThan(value(matte.out, 160, 80) + 40)
    expect(value(changed, 60, 80)).toBeCloseTo(value(matte.out, 60, 80), 0)
  })
  it('fails closed on transparent or dimension-inconsistent actual source', () => {
    const { source, size, plan, render } = fixture()
    expect(render()).not.toBeNull()
    const settings = resolveOpticalSettings({ material: 'clear', frost: 0, tintAmount: 0 })
    // Corrupt crop alignment cannot silently clamp and repeat boundary pixels.
    expect(renderOpticalPixels(source, { ...plan, left: 0 }, surface, size, 15, settings)).toBeNull()
    expect(renderOpticalPixels(source, { ...plan, blurX: -1 }, surface, size, 15, settings)).toBeNull()
    // A single alpha254 pixel anywhere in the crop, even far from center, rejects the whole scene.
    source.data[3] = 254
    expect(render()).toBeNull()
    source.data[3] = 255
    expect(render()).not.toBeNull()
    for (let i = 3; i < source.data.length; i += 4) source.data[i] = 0
    expect(render()).toBeNull()
    expect(renderOpticalPixels({ ...source, width: 1 }, plan, surface, size, 15, resolveOpticalSettings())).toBeNull()
  })
})

/** Mounted failure injection only; the synthetic 2D backing and geometry are not browser optics evidence. */
describe('mounted owner lifecycle and framebuffer rejection', () => {
  it('coalesces publications, rejects no-op frames and stale/retired owners, keeps context loss across revisions', async () => {
    const source = document.createElement('canvas'), mount = document.createElement('div')
    source.dataset.scene = 'owned'; source.width = 200; source.height = 180
    source.style.width = '200px'; source.style.height = '180px'
    document.body.append(source, mount)
    const root = createRoot(mount)
    let faceRect = new DOMRect(60, 60, 80, 60)
    const sourceRect = new DOMRect(0, 0, 200, 180)
    const callbacks = new Map<number, FrameRequestCallback>()
    let id = 0, observations = 0, observe: IntersectionObserverCallback | undefined, observer: IntersectionObserver | undefined
    let canWrite = false, lost = false, writes = 0, sceneColor = 60
    const images = new WeakMap<HTMLCanvasElement, Uint8ClampedArray>()
    const raf = vi.fn((callback: FrameRequestCallback) => { callbacks.set(++id, callback); return id })
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubGlobal('cancelAnimationFrame', (n: number) => { callbacks.delete(n) })
    class TestIntersection {
      constructor(callback: IntersectionObserverCallback) { observations++; observe = callback; observer = this as unknown as IntersectionObserver }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', TestIntersection)
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    const viewport = Object.assign(new EventTarget(), { offsetLeft: 0, offsetTop: 0, width: 1024, height: 768 })
    vi.stubGlobal('visualViewport', viewport)
    const rectSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLCanvasElement) {
      return this === source ? sourceRect : faceRect
    })
    const nativeStyle = globalThis.getComputedStyle.bind(globalThis)
    vi.spyOn(globalThis, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const css = nativeStyle(element, pseudo)
      if (element instanceof HTMLCanvasElement && element !== source) {
        return new Proxy(css, { get(target, key) {
          if (key === 'width') return `${faceRect.width}px`
          if (key === 'height') return `${faceRect.height}px`
          return Reflect.get(target, key, target)
        } })
      }
      return css
    })
    const imageData = (w: number, h: number, data: Uint8ClampedArray = new Uint8ClampedArray(w * h * 4)): ImageData =>
      ({ width: w, height: h, data, colorSpace: 'srgb' }) as ImageData
    const ctxSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      const canvas = this
      const target = () => canvas.parentElement === mount
      return {
        isContextLost: () => target() && lost,
        clearRect: () => { images.set(canvas, new Uint8ClampedArray(canvas.width * canvas.height * 4)) },
        drawImage: () => {
          const pixels = new Uint8ClampedArray(canvas.width * canvas.height * 4)
          for (let i = 0; i < pixels.length; i += 4) {
            pixels[i] = sceneColor; pixels[i + 1] = 90; pixels[i + 2] = 130; pixels[i + 3] = 255
          }
          images.set(canvas, pixels)
        },
        createImageData: (w: number, h: number) => imageData(w, h),
        getImageData: (x: number, y: number, w: number, h: number) => {
          const pixels = images.get(canvas) ?? new Uint8ClampedArray(canvas.width * canvas.height * 4)
          if (w === 1 && h === 1) return imageData(w, h, pixels.slice((y * canvas.width + x) * 4, (y * canvas.width + x) * 4 + 4))
          return imageData(w, h, pixels)
        },
        putImageData: (frame: ImageData) => {
          if (target()) writes++
          if (canWrite) images.set(canvas, frame.data.slice())
        },
      } as unknown as CanvasRenderingContext2D
    } as unknown as typeof HTMLCanvasElement.prototype.getContext)
    const flush = () => act(() => {
      const queued = [...callbacks.values()]
      callbacks.clear()
      for (const callback of queued) callback(0)
    })
    const publish = (revision: number, controller: AbortController, bounds = sourceRect): PrismOpticalScene =>
      ({ source, bounds, revision, signal: controller.signal, isCurrent: () => !controller.signal.aborted })
    const ready = vi.fn()
    const render = (scene: PrismOpticalScene) => act(() => root.render(createElement(PrismOpticalSurface, { scene, radius: 15, onReadyChange: ready })))
    const intersection = (target: HTMLCanvasElement, rect = faceRect) => act(() => observe?.([{
      target, isIntersecting: true, boundingClientRect: faceRect, intersectionRect: rect,
      intersectionRatio: rect.width / faceRect.width, rootBounds: new DOMRect(0, 0, 1024, 768), time: 0,
    } as IntersectionObserverEntry], observer!))
    const first = new AbortController(), second = new AbortController(), third = new AbortController(), fourth = new AbortController()
    try {
      render(publish(1, first))
      const target = mount.querySelector('canvas')!
      intersection(target)
      flush()
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
      expect(writes).toBe(1) // no-op presentation method was really invoked but cannot establish readiness
      expect(ready).not.toHaveBeenCalledWith(true)
      canWrite = true
      first.abort()
      render(publish(2, second))
      render(publish(3, third))
      expect(callbacks.size).toBe(1)
      sceneColor = 105
      flush()
      expect(writes).toBe(2)
      expect(target.hasAttribute('data-optical-ready')).toBe(true)
      expect(ready).toHaveBeenLastCalledWith(true)
      const lostEvent = new Event('contextlost', { cancelable: true })
      lost = true
      act(() => target.dispatchEvent(lostEvent))
      expect(lostEvent.defaultPrevented).toBe(false) // Canvas2D restoration must not be prevented
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
      render(publish(4, fourth))
      flush()
      expect(writes).toBe(2)
      lost = false
      act(() => target.dispatchEvent(new Event('contextrestored')))
      flush()
      expect(writes).toBe(3)
      expect(target.hasAttribute('data-optical-ready')).toBe(true)
      intersection(target, new DOMRect(60, 60, 50, 60))
      flush()
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
      expect(writes).toBe(3)
      intersection(target); flush()
      expect(writes).toBe(4)
      viewport.width = 100
      act(() => viewport.dispatchEvent(new Event('resize')))
      flush()
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
      expect(writes).toBe(4)
      viewport.width = 1024
      act(() => viewport.dispatchEvent(new Event('scroll')))
      flush()
      expect(writes).toBe(5)
      act(() => fourth.abort())
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
      expect(ready).toHaveBeenLastCalledWith(false)
      const wrong = new AbortController()
      render(publish(5, wrong, new DOMRect(1, 0, 200, 180)))
      flush()
      expect(writes).toBe(5)
      const fresh = new AbortController()
      render(publish(6, fresh)); flush()
      expect(writes).toBe(6)
      // Fully visible intrinsic-size change: browsers need not report a
      // threshold crossing while the ratio stays at one. The old entry is
      // not proof of the new rectangle; request a new observation occurrence.
      const staleCallback = observe!, staleObserver = observer!
      const oldObservationCount = observations
      faceRect = new DOMRect(57, 60, 86, 60)
      act(() => viewport.dispatchEvent(new Event('resize')))
      flush()
      expect(writes).toBe(6)
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
      expect(target.dataset.opticalDiagnostic).toBe('intersection-stale-reobserve')
      expect(observations).toBe(oldObservationCount + 1)
      // Even a delayed retired callback carrying the exact new rect cannot
      // revive the earlier observation occurrence.
      act(() => staleCallback([{ target, isIntersecting: true, boundingClientRect: faceRect,
        intersectionRect: faceRect, intersectionRatio: 1, rootBounds: new DOMRect(0, 0, 1024, 768), time: 1,
      } as IntersectionObserverEntry], staleObserver))
      flush(); expect(writes).toBe(6)
      intersection(target, new DOMRect(57, 60, 50, 60)); flush()
      expect(writes).toBe(6); expect(target.dataset.opticalDiagnostic).toBe('intersection-clipped')
      intersection(target); flush()
      expect(writes).toBe(7); expect(target.hasAttribute('data-optical-ready')).toBe(true)
      expect(target.width).toBe(86)
      // One native observer delivery can contain multiple entries for this
      // exact target. Only the newest timestamp, last on an equal timestamp,
      // admits the next frame. Retain the retired-observer fence above.
      const entryFor=(full:boolean,time:number):IntersectionObserverEntry=>({
        target,isIntersecting:true,boundingClientRect:faceRect,
        intersectionRect:full?faceRect:new DOMRect(57,60,50,60),
        intersectionRatio:full?1:50/faceRect.width,rootBounds:new DOMRect(0,0,1024,768),time,
      } as IntersectionObserverEntry)
      const batch=(entries:IntersectionObserverEntry[])=>{act(()=>observe?.(entries,observer!));flush()}
      batch([entryFor(true,2),entryFor(false,3)])
      expect(writes).toBe(7);expect(target.hasAttribute('data-optical-ready')).toBe(false)
      batch([entryFor(false,4),entryFor(true,5)])
      expect(writes).toBe(8);expect(target.hasAttribute('data-optical-ready')).toBe(true)
      batch([entryFor(false,7),entryFor(true,6)])
      expect(writes).toBe(8);expect(target.hasAttribute('data-optical-ready')).toBe(false)
      batch([entryFor(true,8),entryFor(false,8)])
      expect(writes).toBe(8);expect(target.hasAttribute('data-optical-ready')).toBe(false)
      batch([entryFor(false,9),entryFor(true,9)])
      expect(writes).toBe(9);expect(target.hasAttribute('data-optical-ready')).toBe(true)
      batch([entryFor(true,10),entryFor(false,NaN)])
      expect(writes).toBe(9);expect(target.hasAttribute('data-optical-ready')).toBe(false)
      expect(target.dataset.opticalDiagnostic).toBe('intersection-invalid-time')
      batch([entryFor(true,11)])
      expect(writes).toBe(10);expect(target.hasAttribute('data-optical-ready')).toBe(true)
      await act(async () => {
        source.remove()
        document.body.insertBefore(source, mount)
        await new Promise(resolve => setTimeout(resolve, 0))
      })
      flush()
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
      expect(writes).toBe(10)
      const detached = new AbortController()
      source.remove()
      render(publish(7, detached))
      flush()
      expect(writes).toBe(10)
      expect(target.hasAttribute('data-optical-ready')).toBe(false)
    } finally {
      act(() => root.unmount())
      source.remove(); mount.remove()
      ctxSpy.mockRestore(); rectSpy.mockRestore(); vi.restoreAllMocks(); vi.unstubAllGlobals()
      expect(callbacks.size).toBe(0)
    }
  })
})

describe('registered scene light on the outer bevel', () => {
  const box = { left: 100, top: 100, width: 176, height: 176 }
  const scene = { left: 0, top: 0, width: 380, height: 380 }
  for (const edgeFamily of ['card', 'panel', 'button', 'input', 'tabs', 'surface'] as const) {
    it('responds to distant exterior swatches on ' + edgeFamily + ' without colouring the opposite side or face', () => {
      const settings = resolveOpticalSettings({edgeFamily, material: edgeFamily === 'button' ? 'hybrid' : 'frosted', frost: 8})
      const size = opticalRasterSize(176, 176, 1)!
      const plan = opticalSamplePlan(scene, box, size, settings)!
      const workspace = {}
      const draw = (paint: number[]) => {
        const { rasterWidth: width, rasterHeight: height } = plan
        const data = new Uint8ClampedArray(width * height * 4)
        for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
          const u=plan.left+(x+.5)/plan.xScale, v=plan.top+(y+.5)/plan.yScale
          data.set(u>140 && u<230 && v>25 && v<(edgeFamily === 'panel' ? 85 : 60) ? paint : [20,20,20,255], (y*width+x)*4)
        }
        const out = renderOpticalPixels({data,width,height},plan,box,size,28,settings,workspace)!.slice()
        return (x:number,y:number) => [...out.slice((y*176+x)*4,(y*176+x)*4+4)]
      }
      const dark=draw([20,20,20,255]), green=draw([20,210,20,255]), red=draw([210,20,20,255])
      expect(green(88,0)[1]!).toBeGreaterThan(dark(88,0)[1]!+15)
      expect(red(88,0)[0]!).toBeGreaterThan(green(88,0)[0]!+15)
      expect(green(88,0)[1]!).toBeGreaterThan(green(88,5)[1]!)
      for (const y of [16,88,175]) expect(green(88,y)).toEqual(dark(88,y))
      expect(green(0,0)[3]).toBe(0)
    })
  }
})

describe('stock hybrid capsule optics', () => {
  it.each(['button','input'] as const)('places the %s highlight inside the silhouette and keeps a quiet face', family => {
    const box = {left: 120, top: 120, width: 128, height: 48}
    const size = opticalRasterSize(128, 48, 1)!
    const settings = resolveOpticalSettings({material:'hybrid', edgeFamily:family,
      profile: family === 'button' ? 'neutral-button-dark' : 'neutral-input-dark',
      tint: family === 'input' ? [52,57,65] : undefined,
      tintAmount: family === 'button' ? .1128 : .7426, frost:family === 'button' ? 8 : 3.5})
    const plan = opticalSamplePlan({left:0,top:0,width:400,height:320},box,size,settings)!
    const width = plan.rasterWidth, height = plan.rasterHeight
    const data = new Uint8ClampedArray(width * height * 4)
    for (let i=0; i<data.length; i+=4) data.set([18,19,21,255],i)
    const frame = renderOpticalPixels({width,height,data},plan,box,size,24,settings)!
    const at = (x:number,y:number,c=0) => frame[(y*128+x)*4+c]!
    expect(at(126,24)).toBeGreaterThan(at(127,24)+40)
    expect(at(126,24)).toBeGreaterThan(at(1,24)+30)
    expect(at(64,46)).toBeGreaterThan(at(64,1)+12)
    expect(at(64,24,2) - at(64,24)).toBeLessThanOrEqual(6)
    expect(Math.abs(at(64,5)-at(64,12))).toBeLessThanOrEqual(3)
    expect(at(0,0,3)).toBe(0)
  })
})

describe('stationary observed press canvas',()=>{
  it('preserves momentum on reversal, settles and keeps painted bounds inside the observed plane',()=>{
    const plane={left:20,top:50,width:104,height:64}
    expect(buttonPaintBox(plane,8,0)).toEqual({left:28,top:58,width:88,height:48})
    expect(buttonPaintBox(plane,8,NaN)).toBeNull()
    let p={level:0,velocity:0}
    for(let i=0;i<7;i++)p=advanceCapPressure(p.level,p.velocity,true,16)
    expect(p.level).toBeGreaterThan(.4)
    const reversed=advanceCapPressure(p.level,p.velocity,false,1)
    expect(reversed.velocity).toBeGreaterThan(0)
    expect(buttonPaintBox(plane,8,reversed.level)!.width).toBeGreaterThan(88)
    for(let i=0;i<100;i++){
      p=advanceCapPressure(p.level,p.velocity,false,16)
      const shape=buttonPaintBox(plane,8,p.level)!
      expect(shape.left).toBeGreaterThan(plane.left)
      expect(shape.left+shape.width/2).toBe(72)
    }
    expect(p).toEqual({level:0,velocity:0})
  })
  it('lights current material at the contact and preserves alpha and local chroma',()=>{
    const px=new Uint8ClampedArray([30,100,20,255,30,40,20,0,30,100,20,255])
    const copy=px.slice()
    illuminateButton(px,3,1,0,0,.5)
    expect(px).toEqual(copy)
    illuminateButton(px,3,1,1,0,.5)
    expect(px[0]).toBeGreaterThan(px[8]!)
    expect(px[1]).toBeGreaterThan(px[0]!)
    expect(px.slice(3,8)).toEqual(copy.slice(3,8))
  })
})

it('a joined glass tile drops only the corner pair facing its neighbour and retires cached geometry on opening',()=>{
  const workspace = {}
  const render = (joinedEdges?: 'top'|'bottom'|'both')=>{
    const settings=resolveOpticalSettings({material:'frosted',joinedEdges})
    const {source,plan,size}=fixture(settings)
    const pixels=renderOpticalPixels(source,plan,surface,size,18,settings,workspace)!
    return [pixels[3],pixels[(size.height-1)*size.width*4+3]]
  }
  expect(render()).toEqual([0,0])
  expect(render('bottom')).toEqual([0,255])
  expect(render('both')).toEqual([255,255])
  expect(render('top')).toEqual([255,0])
  expect(render()).toEqual([0,0])
})

describe('owned floating and joined dark surfaces', () => {
  const smoke = {material:'frosted',edgeFamily:'panel',profile:'smoke-panel-dark',frost:10.25,tint:[0,0,0],tintAmount:.6} as const
  it('admits only the explicitly requested family, mode and pigment',()=>{
    expect(resolveOpticalSettings(smoke).frost).toBe(10.25)
    expect(resolveOpticalSettings({...smoke,light:'light'}).profile).toBeUndefined()
    expect(resolveOpticalSettings({...smoke,edgeFamily:'card'}).profile).toBeUndefined()
    expect(resolveOpticalSettings({material:'hybrid',edgeFamily:'button',profile:'action-tint-dark'}).profile).toBeUndefined()
    expect(resolveOpticalSettings({...smoke,profile:'select-trigger-dark'}).profile).toBeUndefined()
  })
  it('keeps a single subpixel seam on joined surfaces and a tapered floating shoulder',()=>{
    function column(tile:boolean) {
      const {source,render}=fixture(resolveOpticalSettings(tile?{...smoke,profile:'smoke-tile-dark',joinedEdges:'both'}:smoke))
      for(let i=0;i<source.data.length;i+=4)source.data.fill(20,i,i+3)
      const pixels=render()!
      return [0,1,2,7].map(y=>pixels[4*(y*80+40)])
    }
    const tile=column(true), floating=column(false)
    expect(tile).toEqual([67,8,8,8])
    expect(floating[1]).toBeGreaterThan(floating[2]!)
    expect(floating[2]).toBeGreaterThan(floating[3]!)
    expect(floating[0]).toBeLessThan(tile[0]!)
  })
  it('reflects the actual exterior hue independently from the dark face',()=>{
    const {source,render,plan}=fixture(resolveOpticalSettings(smoke))
    function channel(c:number){
      for(let i=0;i<source.data.length;i+=4) {
        source.data.fill(20,i,i+3)
        if(plan.top+(Math.floor(i/4/source.width)+.5)/plan.yScale < -12)source.data[i+c]=220
      }
      return render()!.slice()
    }
    const red=channel(0), blue=channel(2)
    expect(red[160]).toBeGreaterThan(blue[160]!)
    expect(blue[162]).toBeGreaterThan(red[162]!)
    expect(red.slice(9760,9764)).toEqual(blue.slice(9760,9764))
  })
})

it('uses a bounded proportional swell for a tinted action and its round cap',()=>{
  const pill=buttonPaintBox({left:10,top:10,width:208,height:64},8,1,true)!
  const arrow=buttonPaintBox({left:214,top:10,width:64,height:64},8,1,true)!
  expect(pill.width/192).toBeCloseTo(1.047)
  expect(arrow.width).toEqual(arrow.height)
  expect(arrow.left+arrow.width/2).toBeCloseTo(246)
  expect(pill.left+pill.width).toBeLessThan(arrow.left)
})

it('keeps both physical lobes at rest, then removes the seam during contact without moving the native hit area',()=>{
  const canvas={left:0,top:0,width:280,height:76}
  const idle=actionPaintBox(canvas,14,0,0)!
  expect(idle).toEqual({left:14,top:14,width:252,height:48})
  const shape={cap:48,gap:12,press:0,hover:0,rtl:false,x:.5,y:.5}
  expect(actionEdge(198,24,252,48,shape).distance).toBe(6)
  expect(actionEdge(54,24,252,48,{...shape,rtl:true}).distance).toBe(6)
  const held=actionPaintBox(canvas,14,1,1)!
  expect(held.width).toBeCloseTo(272.16)
  expect(Math.floor(held.height)).toBe(58)
  for(const press of [0,.05,.5,1,1.1]){
    const box=actionPaintBox(canvas,14,1,press)!
    expect(box.left).toBeGreaterThan(0)
    expect(Math.abs(box.left+box.width/2-140)).toBeLessThan(2)
    const point=actionEdge(198,24,252,48,{...shape,press})
    expect(Number.isFinite(point.distance+point.nx+point.ny)).toBe(true)
    if(press>=1)expect(point.distance).toBe(-24)
  }
})

it('preserves the stock select trigger hit box while drawing the reflection inside its rounded ends',()=>{
  const stock=resolveOpticalSettings({material:'hybrid',edgeFamily:'input',profile:'select-trigger-dark',tint:[52,57,65],tintAmount:.7426})
  const {render,source}=fixture(stock)
  for(let i=0;i<source.data.length;i+=4)source.data.set([20,20,20,255],i)
  const ink=render(30)!
  expect(pixel(ink,0,30)[3]).toBeLessThan(pixel(ink,1,30)[3]!)
  expect(pixel(ink,78,30)[0]).toBeGreaterThan(pixel(ink,1,30)[0]!)
  expect(pixel(ink,40,57)[0]).toBeGreaterThan(pixel(ink,40,30)[0]!)
  expect(pixel(ink,40,30)[3]).toBe(255)
})

it('merged response stays centered, clears the press seam and stops when settled',()=>{
  const plane={left:50,top:10,width:280,height:76}
  const start=actionResponseBox(plane,14,138,'pending',0,1,252)!
  const run=actionResponseBox(plane,14,138,'pending',8000,1,252)!
  const peak=actionResponseBox(plane,14,134,'success',700,1,138)!
  const rest=actionResponseBox(plane,14,134,'success',8000,0,138)!
  for(const {bounds:r} of [start,run,peak,rest]){
    expect(r.left+r.width/2).toBeCloseTo(190)
    expect(r.top+r.height/2).toBeCloseTo(48)
    expect(r.width).toBeLessThanOrEqual(280)
  }
  expect(start.bounds.width).toBeGreaterThan(run.bounds.width)
  expect(peak.bounds.height).toBeGreaterThan(run.bounds.height)
  expect(peak.glow).toBeGreaterThan(0)
  expect(run.active).toBe(false)
  expect(rest.active).toBe(false)
  expect(rest.bounds.width).toBe(134)
  expect(actionResponseBox(plane,14,NaN,'pending',10,1,140)).toBeNull()
  const state={cap:42,gap:0,press:0,hover:0,rtl:false,x:.5,y:.5,merged:true}
  expect(actionEdge(92,24,134,48,state).distance).toBeLessThan(-23)
})

it('reuses only byte-identical response backgrounds, including all outer neighbourhood pixels',()=>{
  const options=resolveOpticalSettings({material:'hybrid',edgeFamily:'button',profile:'action-tint-dark',tint:[10,108,255],tintAmount:.8})
  const {source,size,plan}=fixture(options)
  const shared:import('./prismOpticalSurfaceMath').OpticalWorkspace={}
  const frame=(glow:number,cache=shared)=>renderOpticalPixels(source,plan,surface,size,24,options,cache,
    {cap:30,gap:0,rtl:false,x:.5,y:.5,press:0,hover:1,merged:true,radiance:glow})
  const initial=frame(1)?.slice()
  const record=shared.actionBase
  expect(record).toBeDefined()
  expect(frame(.4)).toEqual(frame(.4,{}))
  expect(shared.actionBase).toBe(record)
  expect(frame(.4)).not.toEqual(initial)
  source.data[0]=255-source.data[0]!
  expect(frame(.4)).toEqual(frame(.4,{}))
  expect(shared.actionBase).not.toBe(record)
  source.data.fill(104)
  expect(frame(.4)).toBeNull()
  for(let i=3;i<source.data.length;i+=4)source.data[i]=255
  expect(frame(0)).toEqual(frame(0,{}))
})

it('uses an explicitly supplied progress pigment and directional rim only on the admitted thumb',()=>{
  const thumb={material:'hybrid',edgeFamily:'slider',profile:'slide-thumb-dark',tint:[210,96,25]} as const
  expect(resolveOpticalSettings({...thumb,light:'light'}).profile).toBeUndefined()
  expect(resolveOpticalSettings({...thumb,edgeFamily:'button'}).profile).toBeUndefined()
  const base=resolveOpticalSettings({...thumb,tintAmount:0})
  const {source,size,plan}=fixture(base)
  const cache={}
  const raster=(tintAmount:number)=>renderOpticalPixels(source,plan,surface,size,30,{...base,tintAmount},cache)!
  const rest=raster(0).slice(),drag=raster(.8)
  expect(pixel(drag,0,30)[3]).toBeGreaterThan(pixel(rest,0,30)[3]!)
  expect(pixel(drag,40,30)[0]).toBeGreaterThan(pixel(drag,40,30)[2]!)
  expect(pixel(rest,78,30)[0]).toBeGreaterThan(pixel(rest,73,30)[0]!)
})

it('keeps the carousel rotation disc scene-driven across changing pigments and interaction',()=>{
  const settings={profile:'carousel-disc-dark',edgeFamily:'button',material:'hybrid',frost:5,tint:[0,0,0]} as const
  for(const variant of [{light:'light'},{material:'frosted'},{edgeFamily:'panel'}] as const){
    expect(resolveOpticalSettings({...settings,...variant}).profile).toBeUndefined()
  }
  const paint=(color:number[],tintAmount:number)=>{
    const study=fixture(resolveOpticalSettings({...settings,tintAmount}))
    for(let i=0;i<study.source.data.length;i+=4)study.source.data.set([...color,255],i)
    return study.render(30)!
  }
  const idle=paint([255,107,61],.35)
  const hover=paint([255,107,61],0)
  const cool=paint([40,120,210],0)
  expect(pixel(idle,40,30)[0]).toBeGreaterThan(155)
  expect(pixel(hover,40,30)[0]).toBeGreaterThan(pixel(idle,40,30)[0]!)
  expect(pixel(cool,40,30)[2]).toBeGreaterThan(pixel(hover,40,30)[2]!)
  expect(pixel(hover,78,30)[2]).toBeGreaterThan(pixel(hover,1,30)[2]!)
})

it('steers the two Select shoulders toward opposite incident angles without moving the trigger',()=>{
  const stock=resolveOpticalSettings({material:'hybrid',edgeFamily:'input',profile:'select-trigger-dark',tint:[52,57,65],tintAmount:.7426})
  const {render,source}=fixture(stock)
  for(let i=0;i<source.data.length;i+=4)source.data.set([20,20,20,255],i)
  const ink=render(30)!
  const peak=(start:number,y:number)=>Math.max(...Array.from({length:12},(_,i)=>pixel(ink,start+i,y)[0]!))
  expect(peak(0,15)).toBeGreaterThan(peak(68,15))
  expect(peak(68,44)).toBeGreaterThan(peak(0,44))
  expect(pixel(ink,40,30)[3]).toBe(255)
})

it('concentrates the stock Input aperture at the end while leaving a wider quiet return opposite',()=>{
  const stock=resolveOpticalSettings({material:'hybrid',edgeFamily:'input',profile:'neutral-input-dark',tint:[52,57,65],tintAmount:.7426,frost:3.5})
  const {render,source}=fixture(stock)
  for(let i=0;i<source.data.length;i+=4)source.data.set([18,19,21,255],i)
  const face=render(30)!
  const at=(x:number,y:number)=>pixel(face,x,y)[0]!
  const middle=at(40,30)
  const end=Math.max(at(77,30),at(78,30))-middle
  // Radius 30, samples at depth ~2 on the right and left 45-degree arcs.
  expect(end).toBeGreaterThan(60)
  expect(at(69,10)-middle).toBeLessThan(end*.3)
  expect(at(69,10)).toBeLessThan(at(10,10))
  expect(at(69,49)).toBeGreaterThan(at(69,10))
})

it('keeps the registered sharp fraction independent of the native Dialog diffuse layer', () => {
  const settings = resolveOpticalSettings({
    material: 'frosted', profile: 'smoke-dialog-dark', edgeFamily: 'panel',
    tint: [0,0,0], tintAmount: .6, frost: 8,
  })
  const { plan, source, render } = fixture(settings)
  // The incident ray sees the same neutral detail in both scenes. Change
  // only its surround, which the browser will supply via the diffuse plane.
  function center(surround: number) {
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const dx = plan.left + (x + .5) / plan.xScale - 40.5
      const dy = plan.top + (y + .5) / plan.yScale - 30.5
      const value = Math.hypot(dx,dy) < 3 ? 200 : surround
      source.data.set([value,value,value,255],(y * source.width + x) * 4)
    }
    return pixel(render()!,40,30)
  }
  const isolated = center(0)
  expect(isolated).toEqual(center(200))
  const alpha = isolated[3]! / 255
  expect(alpha).toBeCloseTo(1 - .4 * .89, 2)
  expect(Math.abs(isolated[0]! * alpha - 200 * .4 * .11)).toBeLessThan(.6)
})

it('requires real horizontal source support for a narrow frosted notification', () => {
  const settings = resolveOpticalSettings({
    material:'frosted', profile:'smoke-panel-dark', edgeFamily:'panel',
    tint:[0,0,0], tintAmount:.6, frost:10.25,
  })
  for (const viewport of [320,390]) for (const ratio of [1,2]) {
    const toast = {left:16,top:818,width:viewport-32,height:58}
    const size = opticalRasterSize(toast.width,toast.height,ratio)!
    const vertical = {left:0,top:0,width:viewport,height:1028}
    expect(opticalSamplePlan(vertical,toast,size,settings)).toBeNull()
    const full = {...vertical,left:-64,width:viewport+128}
    const plan = opticalSamplePlan(full,toast,size,settings)
    expect(plan?.neighbourhood).toBe(true)
    expect(plan!.margin).toBeGreaterThan(16)
    expect(coversOpticalBounds(full,plan!)).toBe(true)
  }
})

it('keeps the focused input lens directional without an overexposed crest or second lower band',()=>{
  const stock=resolveOpticalSettings({material:'hybrid',edgeFamily:'input',profile:'neutral-input-dark',tint:[52,57,65],tintAmount:.7426,frost:3.5})
  const {render,source}=fixture(stock)
  for(let i=0;i<source.data.length;i+=4)source.data.set([18,19,21,255],i)
  const face=render(30)!
  const at=(x:number,y:number)=>pixel(face,x,y)[0]!
  const center=at(40,30)
  const side=Math.max(at(78,30),at(77,30))-center
  expect(side).toBeGreaterThan(60)
  expect(side).toBeLessThan(69)
  expect(at(40,58)-center).toBeGreaterThan(10)
  expect(at(40,58)-center).toBeLessThan(16)
  expect(at(40,55)).toBeLessThan(at(40,58))
  expect(at(1,30)).toBeLessThan(at(78,30))
})
