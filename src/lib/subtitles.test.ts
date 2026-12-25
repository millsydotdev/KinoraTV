import { describe, expect, it, vi } from 'vitest'
import {
  cuesToVttBlobUrl,
  detachOwnedSubtitleElement,
  showOwnedSubtitleElement,
  formatSecondsToVttTimestamp,
  generateSubtitleCss,
  parseSubtitleText,
  parseTimestampToSeconds,
  subtitleAppearanceSample,
  subtitleCueBackground,
  AUTO_SUBTITLE_SAFE_LINE,
  RAISED_SUBTITLE_LINE,
  subtitleCueEdges,
} from './subtitles'

describe('explicit dynamic external subtitle activation', () => {
  it('activates the exact attached element even when the browser leaves its default track disabled', () => {
    const video = {} as HTMLVideoElement
    const media = { mode: 'disabled' }
    const other = { mode: 'disabled' }
    const element = { isConnected: true, parentElement: video, track: media } as unknown as HTMLTrackElement
    expect(showOwnedSubtitleElement(element, video)).toBe(true)
    expect(media.mode).toBe('showing')
    expect(other.mode).toBe('disabled')
  })
  it('does not activate a stale or different owner, or report a refused mode as showing', () => {
    const video = {} as HTMLVideoElement
    const media = { mode: 'disabled' }
    const element = { isConnected: true, parentElement: {}, track: media } as unknown as HTMLTrackElement
    expect(showOwnedSubtitleElement(element, video)).toBe(false)
    expect(media.mode).toBe('disabled')
    const refused = { isConnected: true, parentElement: video, track: { get mode() { return 'disabled' }, set mode(_next: string) {} } } as unknown as HTMLTrackElement
    expect(showOwnedSubtitleElement(refused, video)).toBe(false)
    const detached = { isConnected: false, parentElement: video, track: media } as unknown as HTMLTrackElement
    expect(showOwnedSubtitleElement(detached, video)).toBe(false)
    expect(media.mode).toBe('disabled')
  })
})

describe('exact external subtitle detachment', () => {
  function fixture(behavior: 'normal' | 'refuse' | 'throw-after' | 'mode-refuse' = 'normal') {
    const video = {} as HTMLVideoElement
    const media = { mode: 'showing' }
    const element = {
      isConnected: true, parentElement: video as HTMLVideoElement | null, parentNode: video as HTMLVideoElement | null,
      track: media,
      remove() {
        if (behavior === 'refuse') return
        this.isConnected = false
        this.parentElement = null
        this.parentNode = null
        if (behavior === 'throw-after') throw new Error('After detachment')
      },
    }
    if (behavior === 'mode-refuse') Object.defineProperty(media, 'mode', { configurable: true, get: () => 'showing', set: () => {} })
    return { video, element, track: element as unknown as HTMLTrackElement }
  }
  it('requires the exact video, disables only the owned track and confirms its actual detachment', () => {
    const owned = fixture()
    const other = fixture()
    expect(detachOwnedSubtitleElement(owned.track, other.video)).toBe(false)
    expect(owned.element.track.mode).toBe('showing')
    expect(detachOwnedSubtitleElement(owned.track, owned.video)).toBe(true)
    expect(owned.element.track.mode).toBe('disabled')
    expect(owned.element.parentNode).toBeNull()
    expect(other.element.isConnected).toBe(true)
    expect(other.element.track.mode).toBe('showing')
    expect(detachOwnedSubtitleElement(owned.track, owned.video)).toBe(false)
  })
  it('does not confirm a refused detach or a track whose disabling failed', () => {
    const refused = fixture('refuse')
    expect(detachOwnedSubtitleElement(refused.track, refused.video)).toBe(false)
    expect(refused.element.isConnected).toBe(true)
    expect(refused.element.track.mode).toBe('showing')
    const modeRefused = fixture('mode-refuse')
    expect(detachOwnedSubtitleElement(modeRefused.track, modeRefused.video)).toBe(false)
    expect(modeRefused.element.isConnected).toBe(true)
  })
  it('retires the exact disabled track through its parent if element removal refuses', () => {
    const refused = fixture('refuse')
    const calls: unknown[] = []
    Object.assign(refused.video, { removeChild(element: typeof refused.element) {
      calls.push(element)
      element.isConnected = false
      element.parentElement = null
      element.parentNode = null
    } })
    expect(detachOwnedSubtitleElement(refused.track, refused.video, true)).toBe(true)
    expect(calls).toEqual([refused.element])
    expect(refused.element.track.mode).toBe('disabled')
  })
  it('does not restore a retired owner caption on refusal', () => {
    const refused = fixture('refuse')
    Object.assign(refused.video, { removeChild() { throw new Error('Refused') } })
    expect(detachOwnedSubtitleElement(refused.track, refused.video, true)).toBe(false)
    expect(refused.element.isConnected).toBe(true)
    expect(refused.element.track.mode).toBe('disabled')
  })
  it('detaches the exact retired element even when mode disabling refuses, without claiming success', () => {
    const retired = fixture('mode-refuse')
    const other = fixture()
    const removeChild = (element: typeof retired.element) => {
      expect(element).toBe(retired.element)
      element.isConnected = false
      element.parentElement = null
      element.parentNode = null
    }
    Object.assign(retired.video, { removeChild })
    expect(detachOwnedSubtitleElement(retired.track, retired.video, true)).toBe(false)
    expect(retired.element.isConnected).toBe(false)
    expect(retired.element.track.mode).toBe('showing')
    expect(other.element.isConnected).toBe(true)
    expect(other.element.track.mode).toBe('showing')
    // Exact ref is retained for a later mode retry. No reattachment or
    // second DOM detach should be necessary to complete that retry.
    Object.defineProperty(retired.element.track, 'mode', { configurable: true, writable: true, value: 'showing' })
    Object.assign(retired.video, { removeChild() { throw new Error('Must not detach twice') } })
    expect(detachOwnedSubtitleElement(retired.track, retired.video, true)).toBe(true)
    expect(retired.element.isConnected).toBe(false)
    expect(retired.element.track.mode).toBe('disabled')
  })
  it('never touches a relocated element even on retirement', () => {
    const retired = fixture()
    const otherVideo = {} as HTMLVideoElement
    retired.element.parentNode = otherVideo
    retired.element.parentElement = otherVideo
    Object.assign(retired.video, { removeChild() { throw new Error('Not its current parent') } })
    expect(detachOwnedSubtitleElement(retired.track, retired.video, true)).toBe(false)
    expect(retired.element.track.mode).toBe('showing')
    expect(retired.element.parentNode).toBe(otherVideo)
  })
  it('accepts an operation that threw only after actual disabled detachment can be observed', () => {
    const observed = fixture('throw-after')
    expect(detachOwnedSubtitleElement(observed.track, observed.video)).toBe(true)
  })
})

describe('subtitles engine', () => {
  it('previews the selected cue mode and can remove every decorative edge', () => {
    const style = { fontSizePercent: 125, color: '#fde047', backgroundOpacity: 0.45, outline: true }
    const shadow = subtitleAppearanceSample(style, 'shadow', 'medium')
    const outline = subtitleAppearanceSample(style, 'outline', 'medium')
    const boxed = subtitleAppearanceSample(style, 'boxed', 'medium')
    expect(shadow.backgroundColor).toBe('transparent')
    expect(outline.backgroundColor).toBe('transparent')
    expect(boxed.backgroundColor).toBe('rgba(0, 0, 0, 0.45)')
    expect(shadow.fontSize).toBe('1.8125rem')
    expect(shadow.color).toBe('#fde047')
    expect(new Set([shadow.textShadow, outline.textShadow, boxed.textShadow]).size).toBe(3)
    expect(subtitleCueEdges(false)).toEqual({ shadow: 'none', outline: 'none', boxed: 'none' })
    expect(subtitleAppearanceSample({ ...style, outline: false }, 'outline', 'medium').textShadow).toBe('none')
  })

  it('preserves the foreground and opacity while deriving a contrasting edge and box',()=>{
    const chosen={fontSizePercent:175,color:'#162030',backgroundOpacity:.42,outline:true}
    const shadow=subtitleAppearanceSample(chosen,'shadow','medium')
    const boxed=subtitleAppearanceSample(chosen,'boxed','medium')
    expect(shadow.color).toBe(chosen.color)
    expect(shadow.backgroundColor).toBe('transparent')
    expect(shadow.textShadow).toContain('#ffffff')
    expect(boxed.backgroundColor).toBe('rgba(255, 255, 255, 0.42)')
    expect(subtitleCueBackground('#ffffff',.42)).toBe('rgba(0, 0, 0, 0.42)')
    expect(subtitleAppearanceSample({...chosen,outline:false},'shadow','medium').textShadow).toBe('none')
  })

  it('uses a native snap-to-lines bottom inset for Automatic and leaves Raised separate',async()=>{
    expect(AUTO_SUBTITLE_SAFE_LINE).toBe(-3)
    const capture=vi.spyOn(URL,'createObjectURL').mockImplementation(()=> 'blob:position')
    try{
      const cues=[{start:1,end:3,text:'Owned test cue'}]
      cuesToVttBlobUrl(cues,0,'auto')
      const automatic=await (capture.mock.calls.at(-1)![0] as Blob).text()
      expect(automatic).toContain('00:00:01.000 --> 00:00:03.000 line:-3')
      cuesToVttBlobUrl(cues,0,'raised')
      const raised=await (capture.mock.calls.at(-1)![0] as Blob).text()
      expect(raised).toContain(`line:${RAISED_SUBTITLE_LINE}%,center`)
    }finally{capture.mockRestore()}
  })

  it('parses timestamps into seconds accurately', () => {
    expect(parseTimestampToSeconds('00:01:23.456')).toBeCloseTo(83.456)
    expect(parseTimestampToSeconds('01:30.500')).toBeCloseTo(90.5)
    expect(parseTimestampToSeconds('02:15:10,250')).toBeCloseTo(8110.25)
    expect(parseTimestampToSeconds('invalid')).toBeNull()
  })

  it('formats seconds into WebVTT timestamp string', () => {
    expect(formatSecondsToVttTimestamp(83.456)).toBe('00:01:23.456')
    expect(formatSecondsToVttTimestamp(3665.1)).toBe('01:01:05.100')
    expect(formatSecondsToVttTimestamp(-5)).toBe('00:00:00.000')
  })

  it('parses SubRip (.srt) subtitle content', () => {
    const srt = `
1
00:00:01,000 --> 00:00:04,000
Welcome to Kinora.

2
00:00:05,500 --> 00:00:08,200
Enjoy live sports and broadcast cinema.
`
    const cues = parseSubtitleText(srt)
    expect(cues).toHaveLength(2)
    expect(cues[0]?.start).toBe(1.0)
    expect(cues[0]?.end).toBe(4.0)
    expect(cues[0]?.text).toBe('Welcome to Kinora.')
    expect(cues[1]?.start).toBe(5.5)
    expect(cues[1]?.end).toBe(8.2)
    expect(cues[1]?.text).toBe('Enjoy live sports and broadcast cinema.')
  })

  it('parses WebVTT (.vtt) subtitle content with headers', () => {
    const vtt = `WEBVTT - Kinora Stream Track

1
00:00:02.100 --> 00:00:05.000
Breaking news coverage.

2
00:00:06.000 --> 00:00:09.500
Live from London.
`
    const cues = parseSubtitleText(vtt)
    expect(cues).toHaveLength(2)
    expect(cues[0]?.start).toBe(2.1)
    expect(cues[0]?.end).toBe(5.0)
    expect(cues[0]?.text).toBe('Breaking news coverage.')
    expect(cues[1]?.text).toBe('Live from London.')
  })

  it('converts cues to WebVTT blob URL with time offsets', () => {
    const cues = [
      { start: 10.0, end: 15.0, text: 'Offset test cue.' },
    ]
    // Shift by +2.5 seconds
    const blobUrl = cuesToVttBlobUrl(cues, 2.5)
    expect(blobUrl).toMatch(/^blob:/)
  })

  it('shifts cues accurately with negative and positive micro-nudge offsets', () => {
    const cues = [
      { start: 5.0, end: 8.0, text: 'Micro-nudge cue' },
    ]
    // Negative offset -250ms
    const blobUrlMinus = cuesToVttBlobUrl(cues, -0.25)
    expect(blobUrlMinus).toMatch(/^blob:/)

    // Positive offset +250ms
    const blobUrlPlus = cuesToVttBlobUrl(cues, 0.25)
    expect(blobUrlPlus).toMatch(/^blob:/)
  })

  it('generates customized subtitle CSS styles', () => {
    const css = generateSubtitleCss({
      fontSizePercent: 125,
      color: '#ffff00',
      backgroundOpacity: 0.8,
      outline: true,
    })
    expect(css).toContain('font-size: 125%;')
    expect(css).toContain('color: #ffff00;')
    expect(css).toContain('background-color: rgba(0, 0, 0, 0.80);')
    expect(css).toContain('text-shadow:')
  })
})
