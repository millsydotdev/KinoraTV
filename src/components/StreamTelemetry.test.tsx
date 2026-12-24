// @vitest-environment happy-dom
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StreamTelemetry, describeTelemetryPipeline } from './StreamTelemetry'

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  container.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('StreamTelemetry component', () => {
  it('renders telemetry diagnostics information and responds to close button', () => {
    const onClose = vi.fn()

    act(() => {
      root.render(
        <StreamTelemetry
          videoElement={null}
          hasRealStream={true}
          attemptOwner={{}}
          pipeline="direct"
          playbackStatus="playing"
          playbackSpeed={1}
          audioDelayMs={150}
          subDelaySecs={0.5}
          watchdogState="healthy"
          onClose={onClose}
        />,
      )
    })

    expect(container.textContent).toContain('STREAM TELEMETRY')
    expect(container.textContent).toContain('PLAYING (1x)')
    expect(container.textContent).toContain('Active (Healthy)')
    expect(container.textContent).toContain('Direct media playback')
    expect(container.textContent).toContain('Audio: 150ms / Sub: 0.5s')

    const closeBtn = container.querySelector<HTMLButtonElement>('.close-btn')
    expect(closeBtn).toBeTruthy()
    act(() => {
      closeBtn?.click()
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('displays buffering watchdog state when stream is stalling', () => {
    act(() => {
      root.render(
        <StreamTelemetry
          videoElement={null}
          hasRealStream={true}
          attemptOwner={{}}
          pipeline="dash"
          playbackStatus="buffering"
          playbackSpeed={1}
          audioDelayMs={0}
          subDelaySecs={0}
          watchdogState="buffering"
          onClose={() => {}}
        />,
      )
    })

    expect(container.textContent).toContain('Buffering Watchdog')
    expect(container.textContent).toContain('BUFFERING')
  })
  it('labels only the observed playback pipeline, not an assumed protocol',()=>{
    expect(describeTelemetryPipeline(true)).toBe('Not confirmed')
    expect(describeTelemetryPipeline(false,'hls')).toBe('Sample; no observed stream')
    expect(describeTelemetryPipeline(true,'dash')).toBe('MPEG-DASH playback')
  })

  it('clears old decoded values on same-video source/attempt changes and preserves unknown vs measured zero',()=>{
    vi.useFakeTimers()
    let clock=0, bytes:number|undefined=0,width=1920,height=1080,source='blob:old',state=2, end=10
    vi.spyOn(performance,'now').mockImplementation(()=>clock)
    const el=document.createElement('video')
    Object.defineProperties(el,{
      currentSrc:{get:()=>source}, readyState:{get:()=>state}, videoWidth:{get:()=>width},videoHeight:{get:()=>height},
      currentTime:{get:()=>0},buffered:{get:()=>({length:end>0?1:0,start:()=>0,end:()=>end})},
      webkitVideoDecodedByteCount:{get:()=>bytes},
      getVideoPlaybackQuality:{value:()=>({droppedVideoFrames:0,totalVideoFrames:0})},
    })
    const a={},b={}
    const render=(owner:object,ready:boolean)=>act(()=>root.render(<StreamTelemetry videoElement={el} attemptOwner={owner}
      sampleReady={ready} pipeline="direct" hasRealStream playbackStatus="playing" playbackSpeed={1}
      audioDelayMs={0} subDelaySecs={0} onClose={()=>{}}/>))
    const tick=()=>act(()=>{clock+=1000;vi.advanceTimersByTime(1000)})
    const metric=(label:string)=>[...container.querySelectorAll('.telemetry-item')].find(e=>e.querySelector('.telemetry-label')?.textContent===label)?.querySelector('.telemetry-value')?.textContent
    render(a,true)
    expect(metric('Decoded resolution')).toContain('1920 × 1080')
    expect(metric('Buffer Ahead')).toBe('10s')
    expect(metric('Frame Health')).toContain('rate not reported')
    expect(metric('Decoded-byte rate (Estimate)')).toBe('Not reported')
    bytes=250000;tick();expect(metric('Decoded-byte rate (Estimate)')).toBe('2.00 Mbps')
    render(b,false)
    expect(metric('Decoded resolution')).toBe('Not reported')
    expect(metric('Buffer Ahead')).toBe('Not reported')
    expect(metric('Decoded-byte rate (Estimate)')).toBe('Not reported')
    source='blob:new'; width=1280;height=720;end=0;bytes=0
    render(b,true)
    expect(metric('Decoded resolution')).toContain('1280 × 720')
    expect(metric('Buffer Ahead')).toBe('0s')
    tick();expect(metric('Decoded-byte rate (Estimate)')).toBe('0 kbps')
    bytes=100000;tick();expect(metric('Decoded-byte rate (Estimate)')).toBe('800 kbps')
    bytes=50;tick();expect(metric('Decoded-byte rate (Estimate)')).toBe('Not reported')
    bytes=undefined;tick();expect(metric('Decoded-byte rate (Estimate)')).toBe('Not reported')
    state=0;tick();expect(metric('Buffer Ahead')).toBe('Not reported')
    expect(container.textContent).not.toContain('Live edge')
  })

})
