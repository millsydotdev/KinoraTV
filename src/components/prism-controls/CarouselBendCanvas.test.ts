// @vitest-environment happy-dom
import {it,expect,vi} from 'vitest'
import {supportedDisplacement,classifyCarouselFace,carouselBendHasCoverage,carouselBendIsClear,createCarouselBend,projectColumn} from './CarouselBendCanvas'
import {paintStudyFace} from './carouselStudyPaint'

it('registers both curved edges without reversing columns or stretching the middle',()=>{
  for(const width of [320,576,735.25]){
    let previous=-1
    for(let i=0;i<=256;i++){
      const x=i*width/256
      const a=projectColumn(x,width,277)
      const b=projectColumn(width-x,width,277)
      expect(a.sample).toBeGreaterThan(previous)
      expect(a.sample+b.sample).toBeCloseTo(width,8)
      expect(a.scale).toBeCloseTo(b.scale,8)
      expect(a.scale).toBeGreaterThanOrEqual(1)
      previous=a.sample
    }
    expect(projectColumn(width/2,width,277)).toEqual({sample:width/2,scale:1})
    expect(projectColumn(0,width,277).scale).toBeGreaterThan(1)
  }
})
it('uses a bounded inward edge bend with a symmetric return and reference-sized swell',()=>{
  const width=576,card=308
  const left=projectColumn(0,width,card)
  const right=projectColumn(width,width,card)
  const halfDepth=projectColumn(40,width,card)
  expect(left.sample).toBeGreaterThan(20)
  expect(left.sample).toBeLessThan(card*.12)
  expect(halfDepth.sample).toBeGreaterThan(43)
  expect(halfDepth.sample).toBeLessThan(45)
  expect(right.sample).toBeCloseTo(width-left.sample,8)
  expect(left.scale).toBeCloseTo(1.095,2)
  expect(right.scale).toBeCloseTo(left.scale,8)
  expect(projectColumn(width/2,width,card)).toEqual({sample:width/2,scale:1})
})
it('rejects no-op and partial plane writes before they can replace native side art',()=>{
  const width=12,height=12
  const full=new Uint8Array(width*height*4)
  for(let i=3;i<full.length;i+=4)full[i]=255
  expect(carouselBendHasCoverage(full,width,height)).toBe(true)
  expect(carouselBendHasCoverage(new Uint8Array(full.length),width,height)).toBe(false)
  expect(carouselBendIsClear(new Uint8Array(full.length),width,height)).toBe(true)
  const staleTransparent=new Uint8Array(full.length); staleTransparent[0]=1
  expect(carouselBendIsClear(staleTransparent,width,height)).toBe(false)
  const half=new Uint8Array(full.length)
  for(let y=0;y<height;y++)for(let x=0;x<width/2;x++)half[(y*width+x)*4+3]=255
  expect(carouselBendHasCoverage(half,width,height)).toBe(false)
  const missingInterior=new Uint8Array(full)
  for(let x=0;x<width;x++)missingInterior[(Math.round((height-1)*.5)*width+x)*4+3]=0
  expect(carouselBendHasCoverage(missingInterior,width,height)).toBe(false)
})
it('never reads arbitrary document contents or incomplete art',()=>{
  const root=document.createElement('div')
  const ctx={} as CanvasRenderingContext2D
  expect(paintStudyFace(ctx,root)).toBe(false)
  root.className='kp-carousel-art'
  root.append(document.createElement('img'),document.createElement('input'),document.createElement('iframe'))
  expect(paintStudyFace(ctx,root)).toBe(false)
})
it('denied frames, context loss and late draws cannot revive retired planes',()=>{
  const viewport=document.body.appendChild(document.createElement('div'))
  const canvases=[document.createElement('canvas'),document.createElement('canvas')] as const
  viewport.append(...canvases)
  const queued:FrameRequestCallback[]=[]
  vi.spyOn(window,'requestAnimationFrame').mockImplementation(cb=>queued.push(cb))
  for(const c of canvases)c.dataset.glassReady='old'
  const paintArt=vi.fn(()=>true)
  const bend=createCarouselBend({viewport,canvases,faces:()=>[],reducedMotion:()=>true,paintArt})
  try{
    bend.invalidate()
    canvases[1].dispatchEvent(new Event('contextlost'))
    bend.draw('spring')
    bend.remove()
    for(const cb of queued)cb(25)
    canvases[1].dispatchEvent(new Event('contextrestored'))
    expect(paintArt).not.toHaveBeenCalled()
    expect(viewport.hasAttribute('data-bent-neighbors')).toBe(false)
    for(const c of canvases){
      expect(c.hidden).toBe(true)
      expect(c.hasAttribute('data-glass-ready')).toBe(false)
    }
  }finally{bend.remove();viewport.remove();vi.restoreAllMocks()}
})

it('probes the narrower expanded card at its own projected rows inside a taller viewport',()=>{
  const pixels = new Uint8Array(104*353*4)
  for (let y=119;y<233;y++) for(let x=0;x<104;x++)pixels[(104*y+x)*4+3]=128
  expect(carouselBendHasCoverage(pixels,104,353,176,114)).toBe(true)
  for(const y of [148,176,204]){
    const incomplete=pixels.slice()
    incomplete[(y*104+95)*4+3]=0
    expect(carouselBendHasCoverage(incomplete,104,353,176,114)).toBe(false)
  }
  expect(carouselBendHasCoverage(pixels,104,353,353,114)).toBe(false)
})

it.each([-128,128])('withdraws only a truly exited side at signed offset %i',offset=>{
  const view=new DOMRect(432,240,576,353)
  const left=classifyCarouselFace(new DOMRect(257+offset,250,277,277),view)
  const right=classifyCarouselFace(new DOMRect(906+offset,250,277,277),view)
  expect([left,right]).toEqual(offset<0 ? ['outside','intersecting'] : ['intersecting','outside'])
})
it('keeps a sliver subject to paint checks and rejects invalid geometry',()=>{
  const view=new DOMRect(432,240,576,353)
  expect(classifyCarouselFace(new DOMRect(155.2,250,277,277),view)).toBe('intersecting')
  expect(classifyCarouselFace(new DOMRect(155,250,0,277),view)).toBe('invalid')
  expect(classifyCarouselFace(new DOMRect(155,800,277,277),view)).toBe('invalid')
})

it.each([1.25,8.125,34.13336181640625,102.046875])('keeps both rays inside a %spx moving preview',extent=>{
  const width=576
  const n=Math.max(2,Math.ceil(extent))
  let previous=-Infinity
  for(let i=0;i<n;i++){
    const x=width-extent+(i+.5)*extent/n
    const room=x-(width-extent)
    const inward=projectColumn(x,width,308).sample-x
    const delta=supportedDisplacement(inward,room,extent)
    expect(supportedDisplacement(-inward,room,extent)).toBeCloseTo(-delta,9)
    expect(x+delta).toBeGreaterThan(width-extent)
    expect(x+delta).toBeLessThan(width)
    expect(x+delta).toBeGreaterThan(previous)
    previous=x+delta
  }
})
