import { describe, expect, it } from 'vitest'
import { clipTourRect, sameRect, placePackedTourDock, placeTourCallout, playbackSafeTourBottom, type TargetRect } from './guidedTourLayout'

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
