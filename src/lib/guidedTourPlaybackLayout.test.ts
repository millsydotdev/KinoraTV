import { describe, expect, it } from 'vitest'
import { placePackedTourDock, placeTourCallout, playbackSafeTourBottom, type TargetRect } from './guidedTourLayout'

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
    const bounds = { ...viewport, viewBottom, sideWidth: 320, width: 380 }
    expect(placePackedTourDock(bounds, group)).toBeUndefined()
    const placed = placeTourCallout({ ...bounds, safeWidth: 936, safeHeight: viewBottom - 12,
      height: 444, targetRect: anchor, protectedRect: group, tv: false })
    expect(placed.placement).toBe('left')
    expect(placed.left + placed.sideWidth!).toBeLessThanOrEqual(group.left - 16)
    expect(placed.top + placed.maxHeight!).toBeLessThanOrEqual(audio.top - 12)
  })

  it('uses a scrollable top dock for stacked short-screen controls rather than covering audio', () => {
    const frame = { viewLeft: 12, viewTop: 12, viewRight: 556, viewBottom: 308, width: 544, sideWidth: 320 }
    const audio = box(0, 255, 568, 320)
    const bounds = { ...frame, viewBottom: playbackSafeTourBottom(frame, audio) }
    const card = box(45, -294, 523, 307)
    const placed = placePackedTourDock(bounds, card)
    expect(placed).toMatchObject({ placement: 'dock', top: 12, maxHeight: 112, arrowOffset: 0 })
    expect(placed!.top + placed!.maxHeight!).toBeLessThan(160)
    expect(bounds.viewBottom).toBe(243)
  })

  it('does not reserve space for absent or offscreen playback controls', () => {
    const bounds = { viewLeft: 12, viewTop: 12, viewRight: 556, viewBottom: 308 }
    expect(playbackSafeTourBottom(bounds, null)).toBe(308)
    expect(playbackSafeTourBottom(bounds, box(580, 200, 760, 320))).toBe(308)
    expect(playbackSafeTourBottom(bounds, box(0, 320, 568, 384))).toBe(308)
  })
})
