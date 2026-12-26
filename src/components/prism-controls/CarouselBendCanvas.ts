// A deliberately small adaptation of the pinned Liquid Glass Carousel bend renderer.
// Upstream: bilalgursen/liquid-glass, commit 38ed8b9b2792e80cc6878230f395318a9c1d4d61.
// MIT attribution and license are retained in vendor/liquid-glass-source/LICENSE.upstream.
// This Lab adapter uses the upstream two-edge-canvas and atlas/shader approach, but captures
// only the three authored artwork faces and keeps Kinora's native DOM controls as the fallback.

import { drawDom } from '../../vendor/liquid-glass-source/dom-snapshot'
import { carouselBendMayDraw, carouselBendNeedsSnapshot, carouselBendBacking, carouselBendHasInk, type CarouselBendChange } from './carouselBendPolicy'

const VERTEX = `#version 300 es
in vec2 p;
void main(){gl_Position=vec4(p,0.,1.);}`

// The edge map follows the pinned upstream exponential push/swell law. Kinora keeps the same
// sampling shape and uses its authored art atlas; no upstream artwork or fonts are included.
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uWindow,uAtlas,uCell,uBackingSize,uEdgeSize;
uniform float uDepth,uPush,uReach,uSwell,uSwellReach,uBow,uSplit,uOriginX,uOriginY,uCols;
uniform vec4 uBox[3];
uniform vec3 uOpacity;
uniform sampler2D uPictures;
out vec4 o;
float fall(float d,float l){float e=exp(-uDepth/l);return max(0.,(exp(-d/l)-e)/(1.-e));}
vec4 sampleSlide(vec2 s,vec2 gx,vec2 gy){
  for(int i=0;i<3;i++){
    vec4 b=uBox[i]; vec2 l=(s-b.xy)/b.zw;
    if(abs(l.x)<1.&&abs(l.y)<1.){
      vec2 cell=vec2(mod(float(i),uCols),floor(float(i)/uCols))*(uCell+vec2(16.))+vec2(8.);
      vec2 k=uCell/(2.*b.zw)/uAtlas;
      return textureGrad(uPictures,(cell+(l*.5+.5)*uCell)/uAtlas,gx*k,gy*k)*uOpacity[i];
    }
  }
  return vec4(0.);
}
void main(){
  vec2 at=vec2(uOriginX+gl_FragCoord.x*uEdgeSize.x/uBackingSize.x,uOriginY+(uBackingSize.y-gl_FragCoord.y)*uEdgeSize.y/uBackingSize.y);
  float left=at.x,right=uWindow.x-at.x,mid=uWindow.y*.5;
  float yn=clamp((at.y-mid)/(mid*1.3),-1.,1.);
  float push=uPush*(1.+uBow*(1.-yn*yn))*(fall(left,uReach)-fall(right,uReach));
  float swell=1.+uSwell*(fall(left,uSwellReach)+fall(right,uSwellReach));
  vec2 s=vec2(at.x+push,mid+(at.y-mid)/swell);
  vec2 gx=dFdx(s),gy=dFdy(s); vec4 c=sampleSlide(s,gx,gy);
  if(uSplit>0.){
    vec2 far=vec2(push*uSplit,0.); vec4 r=sampleSlide(s+far,gx,gy),b=sampleSlide(s-far,gx,gy);
    if(c.a>0.)c=vec4(r.a>0.?r.r/r.a*c.a:c.r,c.g,b.a>0.?b.b/b.a*c.a:c.b,c.a);
  }
  o=c;
}`

type Side = { canvas: HTMLCanvasElement; gl: WebGL2RenderingContext; program: WebGLProgram; buffer: WebGLBuffer; texture: WebGLTexture; version: number }
type BendFrame = { viewport: HTMLElement; faces: () => HTMLElement[]; canvases: readonly [HTMLCanvasElement, HTMLCanvasElement]; reducedMotion: () => boolean }

function shader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const value = gl.createShader(type)
  if (!value) return null
  gl.shaderSource(value, source)
  gl.compileShader(value)
  if (!gl.getShaderParameter(value, gl.COMPILE_STATUS)) { gl.deleteShader(value); return null }
  return value
}

function makeSide(canvas: HTMLCanvasElement): Side | null {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false })
  if (!gl) return null
  const vs = shader(gl, gl.VERTEX_SHADER, VERTEX), fs = shader(gl, gl.FRAGMENT_SHADER, FRAGMENT)
  if (!vs || !fs) { if (vs) gl.deleteShader(vs); if (fs) gl.deleteShader(fs); return null }
  const program = gl.createProgram()
  if (!program) { gl.deleteShader(vs); gl.deleteShader(fs); return null }
  gl.attachShader(program, vs); gl.attachShader(program, fs); gl.bindAttribLocation(program, 0, 'p'); gl.linkProgram(program)
  gl.deleteShader(vs); gl.deleteShader(fs)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { gl.deleteProgram(program); return null }
  const buffer = gl.createBuffer(), texture = gl.createTexture()
  if (!buffer || !texture) { if (buffer) gl.deleteBuffer(buffer); if (texture) gl.deleteTexture(texture); gl.deleteProgram(program); return null }
  gl.useProgram(program); gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.bindTexture(gl.TEXTURE_2D, texture); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return { canvas, gl, program, buffer, texture, version: -1 }
}

/** Two WebGL2 edge planes. Snapshots are taken only after content/layout invalidation; motion redraws
 * the existing atlas. If WebGL2 or a frame is unavailable, the native carousel remains visible. */
export function createCarouselBend(frame: BendFrame) {
  const readySides: Side[] = []
  let dead = false, stale = true, scheduled = 0, version = 0
  let atlas: { sheet: HTMLCanvasElement; cellWidth: number; cellHeight: number; ratio: number } | null = null
  const fallback = () => { for (const canvas of frame.canvases) { delete canvas.dataset.glassReady; canvas.hidden = true } }
  const disposeSide = (side: Side) => {
    try { side.gl.deleteProgram(side.program); side.gl.deleteBuffer(side.buffer); side.gl.deleteTexture(side.texture) }
    catch { /* A lost WebGL context already retired these resources. */ }
  }
  const disposeSides = () => readySides.forEach(disposeSide)
  fallback()
  try {
    for (const canvas of frame.canvases) {
      const side = makeSide(canvas)
      if (!side) throw new Error('Carousel edge context unavailable')
      readySides.push(side)
    }
  } catch {
    disposeSides()
    return { invalidate: () => {}, draw: () => {}, remove: () => {} }
  }
  const retake = (change: CarouselBendChange = 'content') => {
    if (dead) return
    if (carouselBendNeedsSnapshot(change)) { stale = true; fallback() }
    request(change)
  }
  const capture = (faces: HTMLElement[], ratio: number) => {
    if (faces.length !== 3) return false
    const boxes = faces.map(face => face.getBoundingClientRect())
    const w = Math.ceil(Math.max(...boxes.map(box => box.width)) * ratio), h = Math.ceil(Math.max(...boxes.map(box => box.height)) * ratio)
    if (!(w > 0 && h > 0) || (w + 16) * 3 > 4096 || h + 16 > 4096) return false
    const sheet = atlas?.sheet ?? document.createElement('canvas')
    sheet.width = (w + 16) * 3; sheet.height = h + 16
    const ctx = sheet.getContext('2d')
    if (!ctx) return false
    faces.forEach((face, index) => {
      const box = face.getBoundingClientRect(), x = index * (w + 16) + 8, y = 8
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(x - 8, 0, w + 16, h + 16)
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip()
      const scaleX = (w / ratio) / Math.max(1, box.width), scaleY = (h / ratio) / Math.max(1, box.height)
      ctx.setTransform(ratio * scaleX, 0, 0, ratio * scaleY, x, y)
      drawDom(ctx, face, { origin: box, onStale: retake, cacheKey: `${document.documentElement.className}:${document.documentElement.dataset.theme ?? ''}` })
      ctx.restore()
    })
    atlas = { sheet, cellWidth: w, cellHeight: h, ratio }; version++; stale = false
    return true
  }
  const paintCurrent = () => {
    if (dead || !frame.viewport.isConnected || document.visibilityState === 'hidden' || frame.reducedMotion()) { fallback(); return }
    const faces = frame.faces(), box = frame.viewport.getBoundingClientRect()
    if (faces.length !== 3 || box.width < 80 || box.height < 80) { fallback(); return }
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    if ((stale || atlas?.ratio !== ratio) && !capture(faces, ratio)) { fallback(); return }
    const artRects = faces.map(face => face.getBoundingClientRect())
    const active = artRects[1]!
    const room = Math.max(0, Math.min(active.left - box.left, box.right - active.right))
    const edge = Math.min(room, Math.max(8, Math.min(box.width * .2, active.width * .4)))
    if (edge < 8 || !atlas) { fallback(); return }
    const currentAtlas = atlas
    // Keep both planes invisible until the exact laid-out CSS boxes and
    // current backing rasters have been qualified together.
    for (const canvas of frame.canvases) delete canvas.dataset.glassReady
    const full = Math.max(1, 2 * 3.15 * active.width)
    const glass = Math.min(full, Math.max(0, (box.width - active.width) / 2))
    const depth = Math.max(1, glass * .6), by = depth / full
    const push = 2 * active.width * by, reach = Math.max(1, 2 * active.width * by), swell = .095, swellReach = active.width * .89 * by
    const safeBoxes = artRects.map((rect) => ({ x: rect.left - box.left, y: rect.top - box.top, w: Math.max(1, rect.width), h: Math.max(1, rect.height) }))
    for (let i = 0; i < 2; i++) {
      const side = readySides[i]!, canvas = frame.canvases[i]!, gl = side.gl
      if (gl.isContextLost()) { fallback(); return }
      const intendedOriginX = i === 0 ? 0 : box.width - edge
      canvas.style.left = `${intendedOriginX}px`; canvas.style.top = '0px'; canvas.style.width = `${edge}px`; canvas.style.height = `${box.height}px`
      canvas.hidden = false
      // Visibility stays hidden without the current-ready marker. Measure
      // the actual layout instead of assuming fractional declarations won.
      const actual = canvas.getBoundingClientRect()
      const originX = actual.left - box.left, originY = actual.top - box.top
      if (getComputedStyle(canvas).visibility !== 'hidden' || Math.abs(originX - intendedOriginX) > .5 || Math.abs(originY) > .5 ||
          Math.abs(actual.width - edge) > .5 || Math.abs(actual.height - box.height) > .5) { fallback(); return }
      const backing = carouselBendBacking(actual.width, actual.height, ratio)
      if (!backing) { fallback(); return }
      const { width, height } = backing
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; side.version = -1 }
      if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) { fallback(); return }
      gl.viewport(0, 0, width, height); gl.useProgram(side.program); gl.bindBuffer(gl.ARRAY_BUFFER, side.buffer)
      gl.bindTexture(gl.TEXTURE_2D, side.texture)
      if (side.version !== version) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, currentAtlas.sheet)
        gl.generateMipmap(gl.TEXTURE_2D)
        side.version = version
      }
      const uniform = (name: string) => {
        const location = gl.getUniformLocation(side.program, name)
        if (location === null) throw new Error('Carousel edge uniform unavailable')
        return location
      }
      gl.uniform2f(uniform('uWindow'), box.width, box.height); gl.uniform2f(uniform('uAtlas'), currentAtlas.sheet.width, currentAtlas.sheet.height)
      gl.uniform2f(uniform('uCell'), currentAtlas.cellWidth, currentAtlas.cellHeight)
      gl.uniform2f(uniform('uBackingSize'), width, height); gl.uniform2f(uniform('uEdgeSize'), actual.width, actual.height)
      gl.uniform1f(uniform('uOriginX'), originX); gl.uniform1f(uniform('uOriginY'), originY)
      gl.uniform1f(uniform('uDepth'), depth); gl.uniform1f(uniform('uPush'), push); gl.uniform1f(uniform('uReach'), reach)
      gl.uniform1f(uniform('uSwell'), swell); gl.uniform1f(uniform('uSwellReach'), swellReach); gl.uniform1f(uniform('uBow'), .31); gl.uniform1f(uniform('uSplit'), 1.255)
      const packed = safeBoxes.flatMap(r => [r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2])
      gl.uniform4fv(uniform('uBox[0]'), new Float32Array(packed)); gl.uniform1f(uniform('uCols'), 3)
      gl.uniform3fv(uniform('uOpacity'), new Float32Array([.48, 1, .48]))
      gl.uniform1i(uniform('uPictures'), 0)
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      // A successful call is not a visible optical frame. Read the bounded
      // actual backing canvas; transparent, failed or partial pairs stay native.
      const pixels = new Uint8Array(width * height * 4)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      if (gl.getError() !== gl.NO_ERROR || !carouselBendHasInk(pixels, width, height)) { fallback(); return }
    }
    // Only publish a complete current pair; neither side can claim an
    // individually successful frame while the other side failed.
    for (const canvas of frame.canvases) {
      canvas.dataset.glassReady = String(version)
      canvas.hidden = false
    }
    if (frame.canvases.some(canvas => getComputedStyle(canvas).visibility !== 'visible')) fallback()
  }
  const paint = () => {
    scheduled = 0
    try { paintCurrent() } catch { fallback(); stale = true }
  }
  function request(change: CarouselBendChange = 'content') {
    if (dead) return
    try {
      if (!carouselBendMayDraw(change, frame.reducedMotion()) || frame.reducedMotion() || document.visibilityState === 'hidden') { fallback(); return }
      if (!scheduled) scheduled = requestAnimationFrame(paint)
    } catch { fallback() }
  }
  const restorers = frame.canvases.map((canvas, index) => {
    const lost = (event: Event) => { event.preventDefault(); fallback() }
    const restored = () => {
      fallback()
      try {
        const rebuilt = makeSide(canvas)
        if (!rebuilt) return
        // The old handles belong to the lost context; deleting them against
        // the newly restored context could itself invalidate the new frame.
        readySides[index] = rebuilt
        retake()
      } catch { fallback() }
    }
    canvas.hidden = true
    canvas.addEventListener('webglcontextlost', lost)
    canvas.addEventListener('webglcontextrestored', restored)
    return () => { canvas.removeEventListener('webglcontextlost', lost); canvas.removeEventListener('webglcontextrestored', restored) }
  })
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => retake('layout'))
  resize?.observe(frame.viewport); for (const face of frame.faces()) resize?.observe(face)
  const resizeFallback = () => retake('layout')
  window.addEventListener('resize', resizeFallback, { passive: true })
  const visibility = () => { if (document.visibilityState === 'visible') retake(); else fallback() }
  document.addEventListener('visibilitychange', visibility)
  // Actual Appearance publication can change the same mounted face without
  // selecting a new slide or resizing. Retire old atlas pixels immediately;
  // observe only appearance owners, not our per-frame track translation.
  const appearance = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => retake('appearance'))
  const appearanceAttributes = { attributes: true, attributeFilter: ['style', 'class', 'dir', 'data-theme', 'data-geometry-preset', 'data-material-tier', 'data-material-style', 'data-transparency', 'data-motion', 'data-prism-appearance-choice'] }
  for (let owner: HTMLElement | null = frame.viewport; owner; owner = owner.parentElement) appearance?.observe(owner, appearanceAttributes)
  for (const face of frame.faces()) appearance?.observe(face, appearanceAttributes)
  retake()
  return {
    invalidate: () => retake('content'),
    draw: (change: CarouselBendChange = 'pointer') => request(change),
    remove() { dead = true; if (scheduled) cancelAnimationFrame(scheduled); resize?.disconnect(); appearance?.disconnect(); window.removeEventListener('resize', resizeFallback); document.removeEventListener('visibilitychange', visibility); restorers.forEach(remove => remove()); fallback(); disposeSides() },
  }
}
