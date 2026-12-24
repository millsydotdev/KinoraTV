// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { sampleSeriesArtworkForRef, useSampleEpisodeArtwork } from './sampleEpisodeArtwork'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('sample episode same-series artwork provenance', () => {
  it('admits only exact authored episode membership and never provider/local or unknown refs', () => {
    expect(sampleSeriesArtworkForRef('episode:ninth-ward/s2e1')).toBe('/art/ninth-ward.jpg')
    expect(sampleSeriesArtworkForRef('episode:kingsmoor/s1e1')).toBe('/art/kingsmoor.jpg')
    expect(sampleSeriesArtworkForRef('episode:ninth-ward/not-an-episode')).toBeUndefined()
    expect(sampleSeriesArtworkForRef('episode:xt:source:1/2')).toBeUndefined()
    expect(sampleSeriesArtworkForRef('episode:ms:server:1/2')).toBeUndefined()
    expect(sampleSeriesArtworkForRef('local-episode:s1e1')).toBeUndefined()
    expect(sampleSeriesArtworkForRef('series:ninth-ward')).toBeUndefined()
  })
  it('labels actual fallback decode, preserves exact primary and clears late owner receipt', async () => {
    const host=document.createElement('div')
    document.body.append(host)
    const root=createRoot(host)
    let current!: ReturnType<typeof useSampleEpisodeArtwork>
    function Probe({ refId, primary }: {refId:string; primary?:string}) {
      current=useSampleEpisodeArtwork(refId,primary,[])
      return <div>{current.label}</div>
    }
    const primary='data:image/png;base64,iVBORw=='
    try {
      await act(async()=>root.render(<Probe refId="episode:ninth-ward/s1e1" primary={primary}/>))
      expect(current.src).toBe(primary)
      expect(current.candidates).toEqual([primary,'/art/ninth-ward.jpg'])
      expect(current.role).toBe('loading')
      const first=current.onArtworkState!
      await act(async()=>first({status:'loaded',sourceUrl:primary,width:10,height:10}))
      expect(current.label).toBeUndefined()
      await act(async()=>first({status:'loaded',sourceUrl:'/art/ninth-ward.jpg',width:100,height:60}))
      expect(current.label).toBe('Series art · Still unavailable')
      await act(async()=>root.render(<Probe refId="episode:kingsmoor/s1e1"/>))
      expect(current.src).toBe('/art/kingsmoor.jpg')
      expect(current.role).toBe('loading')
      await act(async()=>first({status:'loaded',sourceUrl:'/art/ninth-ward.jpg',width:100,height:60}))
      expect(current.role).toBe('loading')
      const second=current.onArtworkState!
      await act(async()=>second({status:'unavailable'}))
      expect(current.label).toBe('Still unavailable')
      await act(async()=>second({status:'loaded',sourceUrl:'/art/kingsmoor.jpg',width:100,height:60}))
      expect(current.label).toBe('Series art · Still unavailable')
      await act(async()=>first({status:'unavailable'}))
      expect(current.label).toBe('Series art · Still unavailable')
    } finally { await act(async()=>root.unmount());host.remove() }
  })
})
