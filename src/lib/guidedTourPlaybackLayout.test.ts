import { describe, expect, it } from 'vitest'
import { clipTourRect, sameRect, placeDetachedTourDock, placePackedTourDock, placeTourCallout, playbackSafeTourBottom, tourPositionConstraints, type TargetRect } from './guidedTourLayout'

const box = (left: number, top: number, right: number, bottom: number): TargetRect =>
  ({ left, top, right, bottom, width: right - left, height: bottom - top, radius: 0 })

describe('tour geometry with an actual playback exclusion', () => {
  it('uses a lateral lane beside both desktop presets and stops before the audio bar', () => {
    const viewport = { viewLeft: 12, viewTop: 12, viewRight: 948, viewBottom: 428 }
    const audio = box(92, 281, 944, 430)
    const anchor = box(368, 83, 634, 357)
    const group = box(368, 83, 915, 357)
    const viewBottom = playbackSafeTourBottom(viewport, audio)
    expect(viewBottom).toBe(269)
    const bounds = { ...viewport, viewBottom, sideWidth: 320, width: 380, minimumDockHeight: 84 }
    expect(placePackedTourDock(bounds, group)).toBeUndefined()
    const placed = placeTourCallout({ ...bounds, safeWidth: 936, safeHeight: viewBottom - 12,
      height: 444, targetRect: anchor, protectedRect: group, tv: false })
    expect(placed.placement).toBe('left')
    expect(placed.left + placed.sideWidth!).toBeLessThanOrEqual(group.left - 16)
    expect(placed.top + placed.maxHeight!).toBeLessThanOrEqual(audio.top - 12)
  })

  it('binds the exact 1440px failed protected preset side placement to the rendered border box', () => {
    // Actual edd8583 native browser receipt. Solver chose left x284.65625
    // for a 320px width, but the CSS-rendered panel used 380px and overlapped
    // the full preset group by 11840.125 square pixels.
    const frame = { viewLeft: 29, viewTop: 36, viewRight: 1409, viewBottom: 856 }
    const audio = box(260.796875, 801.3125, 1424, 890)
    const viewBottom = playbackSafeTourBottom(frame, audio)
    const target = box(620.65625, 315.09375, 987.484375, 584.1875)
    const group = box(620.65625, 315.09375, 1368.328125, 584.1875)
    const result = placeTourCallout({ ...frame, viewBottom, safeWidth: 1380, safeHeight: viewBottom - 36,
      width: 380, sideWidth: 320, height: 367.109375, targetRect: target, protectedRect: group, tv: false, minimumDockHeight: 84 })
    expect(result.placement).toBe('left')
    expect(result.left).toBe(284.65625)
    const css = tourPositionConstraints(result)
    expect(css).toMatchObject({ width: 320, maxWidth: 320, minWidth: 0, boxSizing: 'border-box' })
    expect(result.left + css.width!).toBeLessThanOrEqual(group.left - 16)
    expect(result.top + css.maxHeight!).toBeLessThanOrEqual(audio.top - 12)
  })

  it('protects both actual 390px large-text stacked presets before any playback and after visual viewport restoration', () => {
    // Exact 10a9dd8 compact actual receipt: unprotected below callout
    // x12..378 y519.390625..832 covers 50226.5625 px² of the group and the
    // real Classic card is blocked. An actual clear lane exists above it.
    const frame = { viewLeft: 12, viewTop: 12, viewRight: 378, viewBottom: 832,
      safeWidth: 366, safeHeight: 820, width: 366, sideWidth: 320, height: 430.9375,
      tv: false, minimumDockHeight: 84 }
    const target = box(45, 337.96875, 345, 505.390625)
    const group = box(45, 337.96875, 345, 686.8125)
    const old = placeTourCallout({ ...frame, targetRect: target })
    expect(old.placement).toBe('below')
    expect(old.top).toBe(519.390625)
    expect(placePackedTourDock(frame, group)).toBeUndefined()
    const actual = placeTourCallout({ ...frame, targetRect: target, protectedRect: group })
    expect(actual.placement).toBe('above')
    expect(actual.top).toBe(12)
    expect(actual.top + tourPositionConstraints(actual).maxHeight!).toBeLessThanOrEqual(group.top - 14)
    expect(actual.maxHeight).toBeGreaterThanOrEqual(frame.minimumDockHeight)
    // Same physical browser receipt while pinched to 195×422 CSS pixels:
    // a compact measured clear lane remains available above the whole group.
    const pinched = { ...frame, viewLeft: 57, viewTop: 223, viewRight: 228, viewBottom: 621,
      safeWidth: 171, safeHeight: 398, width: 171, sideWidth: 171 }
    const dock = placePackedTourDock(pinched, group)!
    expect(dock.placement).toBe('dock')
    expect(dock.top + dock.maxHeight!).toBeLessThanOrEqual(group.top - 8)
    expect(dock.maxHeight).toBeGreaterThanOrEqual(frame.minimumDockHeight)
  })

  it('caps ordinary anchored side callouts to the actual lower viewport boundary after narrower text reflow', () => {
    const frame = { viewLeft: 12, viewTop: 12, viewRight: 948, viewBottom: 428,
      safeWidth: 936, safeHeight: 416, width: 380, sideWidth: 320, height: 140, tv: false }
    for (const target of [box(40, 290, 200, 370), box(740, 290, 900, 370)]) {
      const position = placeTourCallout({ ...frame, targetRect: target })
      expect(['left', 'right']).toContain(position.placement)
      expect(position.top).toBeGreaterThan(frame.viewTop)
      expect(position.top + tourPositionConstraints(position).maxHeight!).toBe(frame.viewBottom)
    }
  })

  it('selects alternate genuinely clear protected placements and bounds their full rendered height', () => {
    const frame = { viewLeft: 20, viewTop: 30, viewRight: 1020, viewBottom: 780,
      safeWidth: 1000, safeHeight: 750, width: 380, sideWidth: 320, height: 360, tv: false, minimumDockHeight: 100 }
    const leftAnchor = box(420, 190, 520, 620)
    const rightBlocked = box(400, 190, 1000, 620)
    const left = placeTourCallout({ ...frame, targetRect: leftAnchor, protectedRect: rightBlocked })
    expect(left.placement).toBe('left')
    expect(left.left + tourPositionConstraints(left).width!).toBeLessThanOrEqual(rightBlocked.left - 16)
    const rightAnchor = box(510, 190, 580, 620)
    const leftBlocked = box(25, 190, 620, 620)
    const right = placeTourCallout({ ...frame, targetRect: rightAnchor, protectedRect: leftBlocked })
    expect(right.placement).toBe('right')
    expect(right.left).toBeGreaterThanOrEqual(leftBlocked.right + 16)
    const wideLow = box(50, 500, 990, 700)
    const top = placeTourCallout({ ...frame, targetRect: box(440, 500, 580, 700), protectedRect: wideLow })
    expect(top.placement).toBe('above')
    expect(top.top + tourPositionConstraints(top).maxHeight!).toBeLessThanOrEqual(wideLow.top - 14)
    const wideHigh = box(50, 100, 990, 300)
    const bottom = placeTourCallout({ ...frame, targetRect: box(440, 100, 580, 300), protectedRect: wideHigh })
    expect(bottom.placement).toBe('below')
    expect(bottom.top).toBeGreaterThanOrEqual(wideHigh.bottom + 14)
    expect(bottom.top + tourPositionConstraints(bottom).maxHeight!).toBeLessThanOrEqual(frame.viewBottom)
    const compact = box(50, 160, 990, 670)
    const constrained = placeTourCallout({ ...frame, targetRect: box(440, 160, 580, 670), protectedRect: compact })
    expect(constrained.placement).toBe('above')
    expect(constrained.top + tourPositionConstraints(constrained).maxHeight!).toBeLessThanOrEqual(compact.top - 14)
    expect(tourPositionConstraints(constrained).maxHeight).toBe(116)
    const enlarged = placeTourCallout({ ...frame, targetRect: box(440, 160, 580, 670), protectedRect: compact, minimumDockHeight: 132 })
    expect(enlarged.placement).toBe('dock')
    expect(enlarged.arrowOffset).toBe(0)
  })

  it('uses a scrollable top dock for stacked short-screen controls rather than covering audio', () => {
    const frame = { viewLeft: 12, viewTop: 12, viewRight: 556, viewBottom: 308, width: 544, sideWidth: 320, minimumDockHeight: 84 }
    const audio = box(0, 255, 568, 320)
    const bounds = { ...frame, viewBottom: playbackSafeTourBottom(frame, audio) }
    const card = box(45, -294, 523, 307)
    const placed = placePackedTourDock(bounds, card)
    expect(placed).toMatchObject({ placement: 'dock', top: 12, maxHeight: 112, arrowOffset: 0 })
    expect(placed!.top + placed!.maxHeight!).toBeLessThan(160)
    expect(bounds.viewBottom).toBe(243)
  })

  it('uses the measured clear strip for short landscape controls instead of the fixed overlapping 112px dock', () => {
    // Actual 94ab geometry: same safe-area and actual 293px playback
    // top. The original tall cards left no free lane and the fixed
    // 112px dock intersected both protected buttons. These compact
    // dimensions are a solver regression, not a new browser receipt.
    const frame = { viewLeft: 29, viewTop: 36, viewRight: 709, viewBottom: 346, width: 380, sideWidth: 320, minimumDockHeight: 84 }
    const audio = box(0, 293, 740, 390)
    const bounds = { ...frame, viewBottom: playbackSafeTourBottom(frame, audio) }
    const original = box(62, 67.171875, 676, 323.171875)
    expect(placePackedTourDock(bounds, original)).toMatchObject({ placement: 'dock', top: 36, maxHeight: 112 })
    const compact = box(62, 134, 676, 256)
    const placed = placePackedTourDock(bounds, compact)!
    expect(placed).toMatchObject({ placement: 'dock', top: 36, maxHeight: 90, arrowOffset: 0 })
    expect(placed.top + placed.maxHeight!).toBeLessThanOrEqual(compact.top - 8)
    expect(placed.top + placed.maxHeight!).toBeLessThanOrEqual(audio.top - 12)
    const compactHigh = box(62, 45, 676, 165)
    const below = placePackedTourDock(bounds, compactHigh)!
    expect(below).toMatchObject({ placement: 'dock', top: 173, maxHeight: 108, arrowOffset: 0 })
    expect(below.top).toBeGreaterThanOrEqual(compactHigh.bottom + 8)
    expect(below.top + below.maxHeight!).toBeLessThanOrEqual(audio.top - 12)
    // Same 90px free strip cannot admit a TV action measured at 52px
    // plus 22px padding on each side and the shared 4px reserve.
    const tv = { ...bounds, minimumDockHeight: 100 }
    expect(placePackedTourDock(tv, compact)).toMatchObject({ placement: 'dock', top: 36, maxHeight: 112 })
    expect(placePackedTourDock(tv, compactHigh)).toMatchObject({ placement: 'dock', top: 173, maxHeight: 108 })
    // Enlarged wrapped labels can require more than the old 112px cap.
    const enlarged = { ...bounds, minimumDockHeight: 132 }
    const largerRoom = { ...enlarged, viewBottom: 307 }
    expect(placePackedTourDock(largerRoom, compactHigh)).toMatchObject({ placement: 'dock', top: 175, maxHeight: 132 })
    expect(placePackedTourDock({ ...bounds, minimumDockHeight: null }, compact)).toMatchObject({ placement: 'dock', top: 36, maxHeight: 112 })
  })

  it('intersects visual viewport and nested scroll clips without a fake offscreen target', () => {
    const target=box(40,180,300,420)
    const viewport={left:0,top:100,right:390,bottom:310}
    const drawer={left:32,top:160,right:252,bottom:290}
    expect(clipTourRect(target,[viewport,drawer])).toEqual({...box(40,180,252,290),clipped:true})
    expect(clipTourRect(target,[{...viewport,bottom:170}])).toBeNull()
    expect(clipTourRect(box(60,180,120,220),[viewport,drawer])).toEqual(box(60,180,120,220))
  })

  it('keeps a centered target clear when playback leaves only a lateral lane', () => {
    const viewport = { viewLeft: 12, viewTop: 12, viewRight: 780, viewBottom: 420 }
    const viewBottom = playbackSafeTourBottom(viewport, box(30, 300, 768, 420))
    const frame = { ...viewport, viewBottom, safeWidth: 768, safeHeight: viewBottom - 12, width: 380, sideWidth: 320, height: 310, tv: false }
    for (const x of [340, 362]) {
      const targetRect = box(x, 42, x + 88, 250)
      const placed = placeTourCallout({ ...frame, targetRect })
      const css = tourPositionConstraints(placed)
      expect(placed.placement).toBe(x === 340 ? 'right' : 'left')
      expect(placed.left).toBeGreaterThanOrEqual(frame.viewLeft)
      expect(placed.left + css.width!).toBeLessThanOrEqual(frame.viewRight)
      expect(placed.left + css.width! <= targetRect.left - 16 || placed.left >= targetRect.right + 16).toBe(true)
      expect(placed.top + css.maxHeight!).toBeLessThanOrEqual(viewBottom)
    }
  })

  it('uses a non-pointing scrollable dock when neither side nor vertical lane can fit',()=>{
    const target=box(15,15,315,205)
    const result=placeTourCallout({viewLeft:12,viewTop:12,viewRight:318,viewBottom:208,safeWidth:306,safeHeight:196,width:306,sideWidth:306,height:300,targetRect:target,tv:false})
    expect(result.placement).toBe('dock')
    expect(result.arrowOffset).toBe(0)
    expect(result.top).toBeGreaterThanOrEqual(12)
    expect(result.top+result.maxHeight!).toBeLessThanOrEqual(208)
  })

  it('remeasures spotlight padding when clipping changes with identical visible coordinates',()=>{
    const rectangle=box(40,180,252,290)
    expect(sameRect(rectangle,{...rectangle,clipped:true})).toBe(false)
    expect(sameRect(rectangle,{...rectangle,clipped:false})).toBe(true)
  })

  it('does not reserve space for absent or offscreen playback controls', () => {
    const bounds = { viewLeft: 12, viewTop: 12, viewRight: 556, viewBottom: 308 }
    expect(playbackSafeTourBottom(bounds, null)).toBe(308)
    expect(playbackSafeTourBottom(bounds, box(580, 200, 760, 320))).toBe(308)
    expect(playbackSafeTourBottom(bounds, box(0, 320, 568, 384))).toBe(308)
  })
})

describe('detached guide after scrolling back to dirty preview controls', () => {
  it.each([
    [768, 134, 204.859375, 'above'],
    [844, 134, 213.671875, 'right'],
    [920, 379.59375, 132.109375, 'left'],
    [740, 58, 152.828125, 'packed'],
  ] as const)('clears the complete action row at %i × 390 without pointing to a new target', (width, left, top, lane) => {
    const actions = box(left, top, left + 406.015625, top + 44)
    const bounds = { viewLeft: 29, viewRight: width - 31, viewTop: 36, viewBottom: 281,
      width: 380, sideWidth: 320, safeWidth: width - 60, safeHeight: 245, minimumDockHeight: 84, height: 370, tv: false }
    const packed = placePackedTourDock(bounds, actions)
    const result = placeDetachedTourDock(bounds, actions)
    expect(result).toMatchObject({ placement: 'dock', arrowOffset: 0 })
    const size = tourPositionConstraints(result)
    expect(result.top).toBeGreaterThanOrEqual(bounds.viewTop)
    expect(result.top + size.maxHeight!).toBeLessThanOrEqual(bounds.viewBottom)
    expect(result.left).toBeGreaterThanOrEqual(bounds.viewLeft)
    expect(result.left + size.width!).toBeLessThanOrEqual(bounds.viewRight)
    if (lane === 'packed') expect(result).toEqual(packed)
    else expect(packed).toBeUndefined()
    if (lane === 'right') expect(result.left).toBeGreaterThanOrEqual(actions.right + 16)
    else if (lane === 'left') expect(result.left + size.width!).toBeLessThanOrEqual(actions.left - 16)
    else expect(result.top + size.maxHeight!).toBeLessThanOrEqual(actions.top - 8)
  })
})
