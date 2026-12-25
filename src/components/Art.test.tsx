// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as native from '../lib/native'
import { Art, ChannelMark } from './ui'
import type { Channel } from '../data/types'
import { loadStalkerVodItems, ownedStalkerReport, publishOwnedStalkerVod, retireOwnedStalkerVod } from '../lib/stalker'
import { playlistChannelId } from '../state/playlists'
import { XtreamArt, useStalkerCardPoster } from './Tiles'

describe('Art candidate recovery', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.restoreAllMocks()
  })

  it('subscribes only typed Stalker art consumers, not ordinary channels or poster cards', async () => {
    const added=vi.spyOn(window,'addEventListener')
    const removed=vi.spyOn(window,'removeEventListener')
    const ordinary:Channel={id:'pl-case~tvg:ordinary',sourceId:'pl-case',tvgId:'ordinary',name:'Ordinary',number:1,group:'Fixture',categories:[],streamUrl:'https://fixture.invalid/live',logoUrl:null,hd:false,mark:{text:'O',tone:'#123'}}
    const ownerRef='movie:stalker:stalker-vod-unpublished.37'
    function PosterProbe({owner}:{owner?:string}) {
      useStalkerCardPoster(owner)
      return null
    }
    const render=(stalker:boolean)=>act(async()=>root.render(<>
      <ChannelMark channel={stalker?{...ordinary,id:'pl-case~stalker-live:7',streamUrl:'stalker-owned://unpublished/live/7'}:ordinary}/>
      <Art src="" contentId={stalker?ownerRef:'movie:ordinary'} />
      <PosterProbe owner={stalker?ownerRef:'movie:ordinary'}/>
    </>))
    const event='kinora:stalker-vod-updated'
    await render(false)
    expect(added.mock.calls.filter(([type])=>type===event)).toHaveLength(0)
    await render(true)
    expect(added.mock.calls.filter(([type])=>type===event)).toHaveLength(3)
    await render(false)
    expect(removed.mock.calls.filter(([type])=>type===event)).toHaveLength(3)
    expect(added.mock.calls.filter(([type])=>type===event)).toHaveLength(3)
  })

  it('refuses cross-owner, same-owner wrong-item, ordinary raw artwork, and removes retired decoded art', async () => {
    const ids=['pl-render-art-a','pl-render-art-b']
    const receipt=(id:string,publication:number):native.OwnedStalkerSourceReceipt=>({
      source:{id,name:id,origin:'url',url:'https://portal.example/c',label:'Stalker Portal',addedAt:1,lastSuccess:2,skipped:0,duplicates:0,channels:['7','8'].map(raw=>({key:'stalker-live:'+raw,tvgId:'stalker:'+id+'/'+raw,name:'Live '+raw,group:'Fixture',chno:Number(raw),broadcastRole:'channel'}))},
      catalogue:{ownerId:id,publication,name:id,genres:[{id:'g',title:'Fixture',alias:'Fixture'}],channels:['7','8'].map(raw=>({id:raw,number:Number(raw),name:'Live '+raw,genreId:'g',hasLogo:true})),vod:['7','8'].map(raw=>({id:raw,name:'Same title',hasPoster:true,year:'2024',categoryId:null}))}
    })
    const a=receipt(ids[0]!,11),b=receipt(ids[1]!,12)
    const bytes='data:image/png;base64,AAAB'
    const fetch=vi.spyOn(native,'loadOwnedStalkerArtwork').mockResolvedValue(bytes)
    const render=async(node:ReactNode)=>act(async()=>root.render(node))
    try{
      await act(async()=>{publishOwnedStalkerVod(a);publishOwnedStalkerVod(b)})
      const rows=loadStalkerVodItems()
      const owner=rows.find(row=>row.id==='stalker-vod-'+ids[0]+'.37')!
      const otherItem=rows.find(row=>row.id==='stalker-vod-'+ids[0]+'.38')!
      const otherOwner=rows.find(row=>row.id==='stalker-vod-'+ids[1]+'.37')!
      const ref='movie:stalker:'+owner.id
      await render(<Art eager contentId={ref} src="https://example.invalid/wrong.png" candidateSrcs={[otherItem.poster!,otherOwner.poster!]}/>)
      expect(host.querySelector('img')).toBeNull()
      expect(fetch).not.toHaveBeenCalled()
      await render(<Art eager contentId={ref} src={owner.poster!}/>)
      expect(host.querySelector('img')?.getAttribute('src')).toBe(bytes)
      expect(fetch).toHaveBeenCalledWith(ids[0],11,'poster','7')
      const logos=ownedStalkerReport(a).channels
      const row=logos[0]!
      const channel:Channel={id:playlistChannelId(ids[0]!,row.key),sourceId:ids[0]!,tvgId:row.tvgId,name:'Live',number:7,group:'Fixture',categories:[],streamUrl:row.streamUrl,logoUrl:row.logo!,hd:false,mark:{text:'A',tone:'#123'}}
      await render(<ChannelMark channel={{...channel,logoUrl:logos[1]!.logo!}}/>)
      expect(host.querySelector('img')).toBeNull()
      await render(<ChannelMark channel={{...channel,logoUrl:bytes}}/>)
      expect(host.querySelector('img')).toBeNull()
      await render(<Art eager contentId={ref} src={owner.poster!}/>)
      expect(host.querySelector('img')?.getAttribute('src')).toBe(bytes)
      await act(async()=>retireOwnedStalkerVod(ids[0]!))
      expect(host.querySelector('img')).toBeNull()
      await render(<ChannelMark channel={channel}/>)
      expect(host.querySelector('img')).toBeNull()
    } finally {await act(async()=>{for(const id of ids)retireOwnedStalkerVod(id)})}
  })

  it('does not mount external browser artwork while offline, preserves local fallbacks and re-admits only the current owner online', async () => {
    vi.spyOn(native,'inNativeShell').mockReturnValue(false)
    const online=vi.spyOn(navigator,'onLine','get').mockReturnValue(false)
    const state=vi.fn(),transport=vi.fn()
    const a='https://fixtures.invalid/a.png',b='https://fixtures.invalid/b.png',local='/art/owned.png'
    const image=()=>host.querySelector<HTMLImageElement>('img:not(.art-ambient-blur)')
    const render=(owner:string,src:string,candidates:string[]=[])=>act(async()=>root.render(<Art eager contentId={owner} src={src} candidateSrcs={candidates} onArtworkState={state} onError={transport}/>))
    const network=(available:boolean)=>act(async()=>{online.mockReturnValue(available);window.dispatchEvent(new Event(available?'online':'offline'))})
    await render('movie:a',a)
    expect(image()).toBeNull()
    expect(state).toHaveBeenLastCalledWith({status:'unavailable'})
    expect(transport).not.toHaveBeenCalled()
    await render('movie:a',a,[local])
    expect(image()?.getAttribute('src')).toBe(local)
    await network(true)
    expect(image()?.getAttribute('src')).toBe(a)
    await act(async()=>image()?.dispatchEvent(new Event('error')))
    expect(image()?.getAttribute('src')).toBe(local)
    await network(false)
    expect(image()?.getAttribute('src')).toBe(local)
    await network(true)
    expect(image()?.getAttribute('src')).toBe(a)
    await network(false)
    await render('movie:b',b)
    expect(image()).toBeNull()
    expect(state).toHaveBeenLastCalledWith({status:'unavailable'})
    await network(true)
    expect(image()?.getAttribute('src')).toBe(b)
    await network(false)
    await render('movie:local',local)
    expect(image()?.getAttribute('src')).toBe(local)
    await render('movie:data','data:image/png;base64,AAAB')
    expect(image()?.getAttribute('src')).toBe('data:image/png;base64,AAAB')
  })

  it('keeps guarded native cached artwork available through an offline browser report',async()=>{
    vi.spyOn(navigator,'onLine','get').mockReturnValue(false)
    vi.spyOn(native,'inNativeShell').mockReturnValue(true)
    const bytes='data:image/png;base64,AAAB',src='https://fixtures.invalid/owned.png'
    const load=vi.spyOn(native,'loadCachedArtwork').mockResolvedValue(bytes)
    await act(async()=>root.render(<Art eager contentId="movie:owned" src={src}/>))
    expect(load).toHaveBeenCalledWith('art:movie:owned:'+src,src)
    expect(host.querySelector('img')?.getAttribute('src')).toBe(bytes)
  })

  it('advances to the next valid candidate when the selected image fails to decode', async () => {
    await act(async () => {
      root.render(<Art src="https://images.example/primary.jpg" candidateSrcs={["https://images.example/backup.jpg"]} alt="A title" />)
    })

    const image = host.querySelector('img')
    expect(image?.getAttribute('src')).toBe('https://images.example/primary.jpg')

    await act(async () => image?.dispatchEvent(new Event('error')))

    expect(host.querySelector('img')?.getAttribute('src')).toBe('https://images.example/backup.jpg')
  })

  it('rejects decoded portrait/square as still role without transport failure; keeps genuine 4:3',async()=>{
    const roleRejected=vi.fn(),transport=vi.fn(),state=vi.fn()
    const portrait='/fixture/portrait.png',square='/fixture/square.png',still='/fixture/archived-4x3.png'
    await act(async()=>root.render(<Art src={portrait} candidateSrcs={[square,still]} requireLandscapeStill onStillRoleRejected={roleRejected} onError={transport} onArtworkState={state}/>))
    const decode=async(w:number,h:number)=>{
      const img=host.querySelector<HTMLImageElement>('img:not(.art-ambient-blur)')!
      Object.defineProperties(img,{naturalWidth:{value:w,configurable:true},naturalHeight:{value:h,configurable:true}})
      await act(async()=>img.dispatchEvent(new Event('load')))
    }
    await decode(6,9)
    expect(roleRejected).toHaveBeenLastCalledWith({sourceUrl:portrait,width:6,height:9})
    expect(host.querySelector('img')?.getAttribute('src')).toBe(square)
    await decode(8,8)
    expect(roleRejected).toHaveBeenLastCalledWith({sourceUrl:square,width:8,height:8})
    expect(host.querySelector('img')?.getAttribute('src')).toBe(still)
    await decode(640,480)
    expect(state).toHaveBeenLastCalledWith({status:'loaded',sourceUrl:still,width:640,height:480})
    expect(transport).not.toHaveBeenCalled()
    expect(roleRejected).toHaveBeenCalledTimes(2)
  })

  it('permits explicit owned series poster fallback without claiming it as the exact episode candidate',async()=>{
    const roleRejected=vi.fn(),transport=vi.fn(),state=vi.fn()
    const src='/fixture/wrong-episode.png',poster='/fixture/exact-series-poster.png'
    await act(async()=>root.render(<Art src={src} candidateSrcs={[poster]} requireLandscapeStill stillFallbackSources={[poster]} fitMode="backdrop" onStillRoleRejected={roleRejected} onError={transport} onArtworkState={state}/>))
    const decode=async()=>{
      const img=host.querySelector<HTMLImageElement>('img:not(.art-ambient-blur)')!
      Object.defineProperties(img,{naturalWidth:{value:6},naturalHeight:{value:9}})
      await act(async()=>img.dispatchEvent(new Event('load')))
    }
    await decode();expect(host.querySelector('img')?.getAttribute('src')).toBe(poster)
    await decode();expect(state).toHaveBeenLastCalledWith({status:'loaded',sourceUrl:poster,width:6,height:9})
    expect(host.querySelector('.art')?.classList.contains('is-portrait-art')).toBe(true)
    expect(roleRejected).toHaveBeenCalledTimes(1);expect(transport).not.toHaveBeenCalled()
  })

  it('uses admitted same-title poster only after all backdrop candidates fail and labels the decoded role', async () => {
    const src = 'data:image/png;base64,BACKDROP'
    const alternate = 'data:image/png;base64,ALTERNATE'
    const poster = 'data:image/png;base64,POSTER'
    const role = () => host.querySelector('.art')?.getAttribute('data-artwork-role')
    const image = () => host.querySelector<HTMLImageElement>('img:not(.art-ambient-blur)')!
    await act(async () => root.render(<Art src={src} candidateSrcs={[alternate]} posterFallbackSources={[poster]} alt="Exact title" contentId="local-movie:owner-a" artworkType="movie-backdrop" fitMode="backdrop" />))
    expect(image().getAttribute('src')).toBe(src)
    expect(role()).toBe('artwork-loading')
    await act(async () => image().dispatchEvent(new Event('error')))
    expect(image().getAttribute('src')).toBe(alternate)
    await act(async () => image().dispatchEvent(new Event('error')))
    expect(image().getAttribute('src')).toBe(poster)
    expect(image().alt).toBe('Exact title poster (backdrop unavailable)')
    expect(role()).toBe('artwork-loading')
    Object.defineProperties(image(), {naturalWidth:{value:200},naturalHeight:{value:300}})
    await act(async () => image().dispatchEvent(new Event('load')))
    expect(role()).toBe('source-portrait-fallback')
    expect(host.querySelector('.art.is-portrait-art')).not.toBeNull()
    expect(host.querySelector('img.art-ambient-blur')?.getAttribute('src')).toBe(poster)
    await act(async () => root.render(<Art src="" posterFallbackSources={[]} alt="Different owner" contentId="local-movie:owner-b" artworkType="movie-backdrop" fitMode="backdrop" />))
    expect(host.querySelector('img')).toBeNull()
    expect(role()).toBe('artwork-unavailable')
  })

  it('preserves an identical exact backdrop candidate over the poster role and refuses all failed art', async () => {
    const src = 'data:image/png;base64,SHARED'
    await act(async () => root.render(<Art src={src} posterFallbackSources={[src]} alt="Own landscape" contentId="local-series:owner-a" artworkType="series-backdrop" fitMode="backdrop" />))
    const image = host.querySelector<HTMLImageElement>('img')!
    Object.defineProperties(image, {naturalWidth:{value:400},naturalHeight:{value:225}})
    await act(async () => image.dispatchEvent(new Event('load')))
    expect(host.querySelector('.art')?.getAttribute('data-artwork-role')).toBe('series-backdrop')
    expect(image.alt).toBe('Own landscape')
    await act(async () => image.dispatchEvent(new Event('error')))
    expect(host.querySelector('img')).toBeNull()
    expect(host.querySelector('.art')?.getAttribute('data-artwork-role')).toBe('artwork-unavailable')
  })

  it('requires a fresh intrinsic decode when the same URL changes role or catalogue generation', async () => {
    const url = 'data:image/png;base64,SHAREDROLE'
    const role=()=>host.querySelector('.art')?.getAttribute('data-artwork-role')
    const image=()=>host.querySelector<HTMLImageElement>('img:not(.art-ambient-blur)')!
    await act(async()=>root.render(<Art src={url} posterFallbackSources={[]} artworkGeneration={1} contentId="local-movie:role" artworkType="movie-backdrop" fitMode="backdrop" alt="Exact"/>))
    const old=image()
    Object.defineProperties(old,{naturalWidth:{value:400},naturalHeight:{value:225}})
    await act(async()=>old.dispatchEvent(new Event('load')))
    expect(role()).toBe('movie-backdrop')
    await act(async()=>root.render(<Art src="" posterFallbackSources={[url]} artworkGeneration={1} contentId="local-movie:role" artworkType="movie-backdrop" fitMode="backdrop" alt="Exact"/>))
    expect(image()).not.toBe(old)
    expect(role()).toBe('artwork-loading')
    await act(async()=>old.dispatchEvent(new Event('load')))
    expect(role()).toBe('artwork-loading')
    const current=image()
    Object.defineProperties(current,{naturalWidth:{value:200},naturalHeight:{value:300}})
    await act(async()=>current.dispatchEvent(new Event('load')))
    expect(role()).toBe('source-portrait-fallback')
    await act(async()=>root.render(<Art src="" posterFallbackSources={[url]} artworkGeneration={2} contentId="local-movie:role" artworkType="movie-backdrop" fitMode="backdrop" alt="Exact"/>))
    expect(image()).not.toBe(current)
    expect(role()).toBe('artwork-loading')
  })

  it('waits for a fresh decoded Xtream poster before reporting a provider fallback role', async () => {
    let poster!: (uri:string|null)=>void
    const load=vi.spyOn(native,'loadXtreamArtwork')
      .mockResolvedValueOnce('data:image/png;base64,PRIMARY')
      .mockImplementationOnce(()=>new Promise(resolve=>{poster=resolve}))
    await act(async()=>root.render(<XtreamArt artworkKey="source:vod:one:backdrop:000000000000000000000001" fallbackArtworkKey="source:vod:one:poster:000000000000000000000002" contentId="movie:xt:source:one" artType="movie-backdrop" eager alt="Provider title" autoEnrich={false}/>))
    const role=()=>host.querySelector('.xtream-art')?.getAttribute('data-artwork-role')
    const img=()=>host.querySelector<HTMLImageElement>('img:not(.art-ambient-blur)')!
    expect(role()).toBe('artwork-loading')
    const retired=img()
    expect(retired.getAttribute('src')).toContain('PRIMARY')
    await act(async()=>retired.dispatchEvent(new Event('error')))
    expect(load.mock.calls).toHaveLength(2)
    expect(role()).toBe('artwork-loading')
    await act(async()=>poster('data:image/png;base64,POSTER'))
    expect(role()).toBe('artwork-loading')
    const fresh=img()
    expect(fresh.getAttribute('src')).toContain('POSTER')
    Object.defineProperties(fresh,{naturalWidth:{value:200},naturalHeight:{value:300}})
    await act(async()=>fresh.dispatchEvent(new Event('load')))
    expect(role()).toBe('source-portrait-fallback')
    await act(async()=>retired.dispatchEvent(new Event('load')))
    expect(role()).toBe('source-portrait-fallback')
  })

  it('reports fetched-but-undecodable provider episode bytes as unavailable and never credits the retired image', async () => {
    const load=vi.spyOn(native,'loadXtreamArtwork')
      .mockResolvedValueOnce('data:image/png;base64,CORRUPT')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('data:image/png;base64,VALID')
    const render=(id:string,title:string)=>act(async()=>root.render(<XtreamArt artworkKey={'source:episode:'+id+':still:000000000000000000000001'} contentId={'episode:xt:source:series/'+id} artType="episode-still" eager alt={title} fallbackTitle={title} autoEnrich={false}/>))
    const role=()=>host.querySelector('.xtream-art')?.getAttribute('data-artwork-role')
    const image=()=>host.querySelector<HTMLImageElement>('img:not(.art-ambient-blur)')
    await render('one','First episode')
    const failedImage=image()!
    expect(failedImage.getAttribute('src')).toContain('CORRUPT')
    expect(role()).toBe('artwork-loading')
    expect(host.textContent).toContain('Loading still')
    expect(host.textContent).not.toContain('Still unavailable')
    await act(async()=>failedImage.dispatchEvent(new Event('error')))
    expect(role()).toBe('artwork-unavailable')
    expect(image()).toBeNull()
    expect(host.querySelector('.xtream-art-fallback')?.getAttribute('aria-label')).toBe('First episode, artwork unavailable')
    expect(host.textContent).toContain('Still unavailable')
    expect(host.textContent).not.toContain('Loading still')
    await render('two','Missing episode')
    expect(role()).toBe('artwork-unavailable')
    expect(host.querySelector('.xtream-art-fallback')?.getAttribute('aria-label')).toBe('Missing episode, artwork unavailable')
    expect(host.textContent).toContain('Still unavailable')
    await render('three','Next episode')
    expect(role()).toBe('artwork-loading')
    expect(host.textContent).toContain('Loading still')
    expect(host.textContent).not.toContain('Still unavailable')
    await act(async()=>failedImage.dispatchEvent(new Event('load')))
    expect(role()).toBe('artwork-loading')
    const current=image()!
    Object.defineProperties(current,{naturalWidth:{value:640},naturalHeight:{value:360}})
    await act(async()=>current.dispatchEvent(new Event('load')))
    expect(role()).toBe('episode-still')
    expect(current.getAttribute('src')).toContain('VALID')
    expect(host.textContent).not.toContain('Still unavailable')
    expect(host.textContent).not.toContain('Loading still')
    expect(load.mock.calls).toHaveLength(3)
  })

  it('advances when the native artwork cache rejects a candidate', async () => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    const load = vi.spyOn(native, 'loadCachedArtwork')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('data:image/png;base64,VALID')

    await act(async () => {
      root.render(<Art src="https://images.example/primary.jpg" candidateSrcs={["https://images.example/backup.jpg"]} eager />)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(load.mock.calls.map(([, url]) => url)).toEqual([
      'https://images.example/primary.jpg',
      'https://images.example/backup.jpg',
    ])
  })
  it('does not display a previous owner’s pending native cache response for the same URL', async () => {
    vi.spyOn(native, 'inNativeShell').mockReturnValue(true)
    let resolveA!: (value: string) => void
    let resolveB!: (value: string) => void
    const load = vi.spyOn(native, 'loadCachedArtwork')
      .mockImplementationOnce(() => new Promise(resolve => { resolveA = resolve }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveB = resolve }))
    const url = 'https://images.example/shared.jpg'
    await act(async () => root.render(<Art contentId="movie:a" src={url} eager />))
    await act(async () => root.render(<Art contentId="movie:b" src={url} eager />))
    expect(load.mock.calls.map(([key]) => key)).toEqual([
      'art:movie:a:' + url, 'art:movie:b:' + url,
    ])
    await act(async () => resolveA('data:image/png;base64,OLD'))
    expect(host.querySelector('img')).toBeNull()
    await act(async () => resolveB('data:image/png;base64,NEW'))
    expect(host.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,NEW')
  })

})
