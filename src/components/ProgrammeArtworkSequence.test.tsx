// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChannelMark, ProgrammeArt, ProgrammeArtworkThumbnail, hasProgrammeArtwork } from './ui'
import * as native from '../lib/native'
import * as custom from '../state/customArtwork'
import * as enrichment from '../lib/programmeArtworkIdentity'
import type { Channel, Programme } from '../data/types'
import { artworkEngine,type ArtworkRecord } from '../data/artworkEngine'
import { DEFAULT_METADATA_CONFIG,saveMetadataConfig } from '../data/metadataProviders'

const channel: Channel = { id:'channel-a', number:1, name:'Authored station', group:'Local', categories:['Local'],
  mark:{tone:'#28292a',text:'AS'}, streamUrl:null, logoUrl:'https://source.example/logo.png', hd:false, sourceId:'pl-owner', tvgId:'channel-a' }
const programme: Programme = {id:'channel-a@1000',channelId:channel.id,start:1000,stop:2000,title:'Authored show',desc:'',category:'Local',episode:null,icon:'https://source.example/owned-still.png'}
const oldData='data:image/png;base64,OLD'
const newData='data:image/png;base64,NEW'
const customData='data:image/png;base64,CUSTOM'
const metadataUrl='https://metadata.example/owned-match.png'
const customRecord = (id:string) => ({id:'art-'+id, contentId:id, title:'Owned custom', artworkType:'epg-programme-artwork' as const,
  aspectRatio:'16:9' as const,dataUrl:customData,fileName:'custom.png',fileSize:6,width:32,height:18,mimeType:'image/png',assignedAt:1,updatedAt:1})

describe('Programme artwork exact candidate ownership',()=>{
 let host:HTMLDivElement
 let root:ReturnType<typeof createRoot>
 beforeEach(()=>{
  host=document.body.appendChild(document.createElement('div'));root=createRoot(host)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('IntersectionObserver',undefined)
  vi.spyOn(native,'inNativeShell').mockReturnValue(true)
  vi.spyOn(custom,'getCustomArtwork').mockReturnValue(undefined)
  vi.spyOn(enrichment,'exactProgrammeEnrichment').mockReturnValue(null)
 })
 afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();vi.unstubAllGlobals()})
 const image=()=>host.querySelector<HTMLImageElement>('.programme-art .art img:not(.art-ambient-blur)')!
 const role=()=>host.querySelector('.programme-art')?.getAttribute('data-artwork-role')
 async function decode(img:HTMLImageElement,w:number,h:number){
  Object.defineProperties(img,{naturalWidth:{value:w},naturalHeight:{value:h}})
  await act(async()=>img.dispatchEvent(new Event('load')))
 }

 it('memoizes channel marks across equivalent card rerenders without losing exact owner, mark or custom revision',async()=>{
  const absent={...channel,logoUrl:null}
  const lookups=vi.mocked(custom.getCustomArtwork)
  await act(async()=>root.render(<ChannelMark channel={absent}/>))
  const count=lookups.mock.calls.length
  expect(count).toBeGreaterThan(0)
  await act(async()=>root.render(<ChannelMark channel={{...absent,mark:{...absent.mark}}}/>))
  expect(lookups).toHaveBeenCalledTimes(count)
  await act(async()=>root.render(<ChannelMark channel={{...absent,mark:{...absent.mark,text:'ZZ'}}}/>))
  expect(host.querySelector('.channel-mark')?.textContent).toBe('ZZ')
  const beforeOwner=lookups.mock.calls.length
  await act(async()=>root.render(<ChannelMark channel={{...absent,id:'different-owner'}}/>))
  expect(lookups.mock.calls.length).toBeGreaterThan(beforeOwner)
  expect(lookups.mock.calls.some(([id])=>id==='different-owner')).toBe(true)
  const beforeRevision=lookups.mock.calls.length
  await act(async()=>window.dispatchEvent(new CustomEvent('kinora:custom-artwork-changed')))
  expect(lookups.mock.calls.length).toBeGreaterThan(beforeRevision)
 })

 it('keeps absent and retired channel logos neutral without native work, while current declared and custom logos still render',async()=>{
  let release!:(data:string|null)=>void
  const load=vi.spyOn(native,'loadChannelLogo').mockImplementationOnce(()=>new Promise(resolve=>{release=resolve})).mockResolvedValue(newData)
  const empty={...channel,logoUrl:null}
  await act(async()=>root.render(<ChannelMark channel={empty}/>))
  expect(load).not.toHaveBeenCalled()
  expect(host.querySelector('.channel-mark')?.textContent).toBe(channel.mark.text)
  await act(async()=>root.render(<ChannelMark channel={channel}/>))
  expect(load).toHaveBeenCalledExactlyOnceWith(channel.logoUrl,channel.id,channel.tvgId)
  await act(async()=>root.render(<ChannelMark channel={empty}/>))
  await act(async()=>release(oldData))
  expect(load).toHaveBeenCalledTimes(1)
  expect(host.querySelector('.channel-mark img')).toBeNull()
  expect(host.querySelector('.channel-mark')?.textContent).toBe(channel.mark.text)
  const current={...channel,logoUrl:'https://source.example/current-logo.png'}
  await act(async()=>root.render(<ChannelMark channel={current}/>))
  expect(load).toHaveBeenLastCalledWith(current.logoUrl,current.id,current.tvgId)
  expect(host.querySelector('.channel-mark img')?.getAttribute('src')).toBe(newData)
  await act(async()=>root.render(<ChannelMark channel={empty}/>))
  expect(host.querySelector('.channel-mark img')).toBeNull()
  vi.mocked(custom.getCustomArtwork).mockImplementation((id,type)=>id===channel.id&&type==='channel-logo'
    ? {...customRecord(id),artworkType:'channel-logo' as const,aspectRatio:'1:1' as const}:undefined)
  await act(async()=>window.dispatchEvent(new CustomEvent('kinora:custom-artwork-changed')))
  expect(host.querySelector('.channel-mark img')?.getAttribute('src')).toBe(customData)
  expect(load).toHaveBeenCalledTimes(2)
 })

 it('tries exact custom first, then its own declared source after a real candidate error, not another custom re-read',async()=>{
  vi.mocked(custom.getCustomArtwork).mockImplementation((id,type)=>id===programme.id&&type==='epg-programme-artwork'?customRecord(id):undefined)
  const load=vi.spyOn(native,'loadProgrammeArtwork').mockResolvedValue(newData)
  await act(async()=>root.render(<ProgrammeArt programme={programme} channel={channel} eager/>))
  expect(image().getAttribute('src')).toBe(customData)
  expect(role()).toBe('artwork-loading');expect(load).not.toHaveBeenCalled()
  const retired=image()
  await act(async()=>retired.dispatchEvent(new Event('error')))
  expect(load).toHaveBeenCalledExactlyOnceWith(programme.icon)
  expect(image().getAttribute('src')).toBe(newData)
  expect(role()).toBe('artwork-loading')
  await decode(image(),32,18)
  expect(role()).toBe('source-programme-artwork')
  expect(host.textContent).toContain('Programme source artwork')
  await act(async()=>retired.dispatchEvent(new Event('load')))
  expect(role()).toBe('source-programme-artwork')
 })

 it('advances source decode refusal to exact enrichment and only then honest ambient',async()=>{
  vi.mocked(enrichment.exactProgrammeEnrichment).mockReturnValue(metadataUrl)
  const load=vi.spyOn(native,'loadProgrammeArtwork').mockResolvedValueOnce(oldData).mockResolvedValueOnce(newData)
  await act(async()=>root.render(<ProgrammeArt programme={programme} channel={channel} eager/>))
  expect(image().getAttribute('src')).toBe(oldData)
  await act(async()=>image().dispatchEvent(new Event('error')))
  expect(load.mock.calls.map(x=>x[0])).toEqual([programme.icon,metadataUrl])
  expect(image().getAttribute('src')).toBe(newData)
  expect(role()).toBe('artwork-loading')
  await decode(image(),18,32)
  expect(role()).toBe('metadata-programme-artwork')
  expect(host.querySelector('.programme-art.is-portrait')).not.toBeNull()
  await act(async()=>image().dispatchEvent(new Event('error')))
  expect(role()).toBe('artwork-unavailable')
  expect(host.querySelector('.programme-ambient-card')).not.toBeNull()
  expect(host.textContent).toContain('Programme artwork unavailable')
  expect(host.querySelector('.programme-art.is-portrait')).toBeNull()
 })

 it('retires held previous airing requests and keeps new identity/aspect independent even when URL repeats',async()=>{
  let resolveOld!:(src:string)=>void,resolveNew!:(src:string)=>void
  const load=vi.spyOn(native,'loadProgrammeArtwork').mockImplementationOnce(()=>new Promise(resolve=>{resolveOld=resolve})).mockImplementationOnce(()=>new Promise(resolve=>{resolveNew=resolve}))
  await act(async()=>root.render(<ProgrammeArt programme={programme} channel={channel} eager/>))
  const next={...programme,id:'channel-a@2000',start:2000,stop:3000,title:'Next authored show'}
  await act(async()=>root.render(<ProgrammeArt programme={next} channel={channel} eager/>))
  expect(load).toHaveBeenCalledTimes(2)
  await act(async()=>resolveOld(oldData))
  expect(image()).toBeNull();expect(role()).toBe('artwork-loading')
  await act(async()=>resolveNew(newData))
  expect(image().alt).toBe(next.title)
  await decode(image(),32,18)
  expect(role()).toBe('source-programme-artwork')
  expect(host.querySelector('.programme-art.is-landscape')).not.toBeNull()
 })

 it('keeps current typed source and refuses retired origin in every preference when legacy external art has no independent airing admission',async()=>{
  vi.mocked(enrichment.exactProgrammeEnrichment).mockRestore()
  const stale:ArtworkRecord={id:'epg:'+programme.id,contentId:'epg:'+programme.id,sourceIdentifier:channel.id,title:programme.title,artworkType:'epg-programme-artwork',sourceProvider:'tvmaze',sourceUrl:metadataUrl,aspectRatio:'16:9',orientation:'landscape',retrievalTime:1,verificationStatus:'verified',confidence:1,cacheKey:'fixture'}
  const registry=vi.spyOn(artworkEngine,'getArtwork').mockReturnValue(stale)
  const generic=vi.spyOn(native,'loadProgrammeArtwork').mockResolvedValue(newData)
  const typed=vi.spyOn(native,'loadProgrammeArtworkReceipt')
  try{
    for(const [index,preference] of ['metadata-first','local-first','provider-first'].entries()){
      await act(async()=>{await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tvmazeEnabled:true,artworkSourcePreference:preference as 'metadata-first'|'local-first'|'provider-first'})})
      const origin={guide:'gd-test',channel:'actual.uk',start:programme.start,stop:programme.stop,publication:String(index+1).repeat(32),role:'programme-icon' as const,urlDigest:'b'.repeat(64)}
      typed.mockResolvedValueOnce({origin,dataUrl:oldData,sha256:'c'.repeat(64)})
      await act(async()=>root.render(<ProgrammeArt programme={{...programme,artworkOrigin:origin}} channel={channel} eager/>))
      expect(image().getAttribute('src')).toBe(oldData)
      await decode(image(),32,18)
      expect(role()).toBe('source-programme-artwork')
      const retired={...origin,publication:String(index+4).repeat(32)}
      typed.mockResolvedValueOnce(null)
      await act(async()=>root.render(<ProgrammeArt programme={{...programme,artworkOrigin:retired}} channel={channel} eager/>))
      expect(role()).toBe('artwork-unavailable')
      expect(image()).toBeNull()
      expect(typed).toHaveBeenLastCalledWith(retired)
    }
    expect(registry).toHaveBeenCalled()
    expect(typed).toHaveBeenCalledTimes(6)
    expect(generic).not.toHaveBeenCalled()
  }finally{await act(async()=>{await saveMetadataConfig(DEFAULT_METADATA_CONFIG)})}
 })

 it('uses typed exact native origin for refreshed same URL and never aliases to the generic cache',async()=>{
  const origin={guide:'gd-test',channel:'actual.uk',start:programme.start,stop:programme.stop,publication:'a'.repeat(32),role:'programme-icon' as const,urlDigest:'b'.repeat(64)}
  const next={...origin,publication:'c'.repeat(32)}
  let resolveOld!:(value:native.OwnedProgrammeArtworkReceipt)=>void
  let resolveNew!:(value:native.OwnedProgrammeArtworkReceipt)=>void
  const typed=vi.spyOn(native,'loadProgrammeArtworkReceipt').mockImplementationOnce(()=>new Promise(resolve=>{resolveOld=resolve}))
    .mockImplementationOnce(()=>new Promise(resolve=>{resolveNew=resolve}))
  const generic=vi.spyOn(native,'loadProgrammeArtwork').mockResolvedValue(oldData)
  await act(async()=>root.render(<ProgrammeArt programme={{...programme,artworkOrigin:origin}} channel={channel} eager/>))
  await act(async()=>root.render(<ProgrammeArt programme={{...programme,artworkOrigin:next}} channel={channel} eager/>))
  expect(typed.mock.calls).toEqual([[origin],[next]])
  await act(async()=>resolveOld({origin,dataUrl:oldData,sha256:'d'.repeat(64)}))
  expect(image()).toBeNull()
  await act(async()=>resolveNew({origin:next,dataUrl:newData,sha256:'e'.repeat(64)}))
  expect(image().getAttribute('src')).toBe(newData)
  await decode(image(),32,18);expect(role()).toBe('source-programme-artwork')
  expect(generic).not.toHaveBeenCalled()
  await act(async()=>root.render(<ProgrammeArt programme={{...programme,artworkOrigin:next}} channel={{...channel,sourceId:'kinora-server'}} eager/>))
  expect(role()).toBe('artwork-unavailable')
  expect(typed).toHaveBeenCalledTimes(2);expect(generic).not.toHaveBeenCalled()
 })
 it('keeps a decoded exact fallback mounted through typed retry until actual candidate disclosure',async()=>{
  const origin={guide:'gd-test',channel:'actual.uk',start:programme.start,stop:programme.stop,publication:'a'.repeat(32),role:'programme-icon' as const,urlDigest:'b'.repeat(64)}
  const failed={origin,dataUrl:oldData,sha256:'c'.repeat(64)}, recovered={origin,dataUrl:'data:image/png;base64,RECOVERED',sha256:'d'.repeat(64)}
  vi.spyOn(native,'loadProgrammeArtworkReceipt').mockResolvedValue(failed)
  vi.mocked(enrichment.exactProgrammeEnrichment).mockReturnValue(metadataUrl)
  vi.spyOn(native,'loadProgrammeArtwork').mockResolvedValue(newData)
  let release!:(value:native.OwnedProgrammeArtworkRetry)=>void
  const retry=vi.spyOn(native,'retryProgrammeArtwork').mockImplementation(()=>new Promise(resolve=>{release=resolve}))
  const slot=document.body.appendChild(document.createElement('div'))
  const trusty=(event:Event)=>{Object.defineProperty(event,'isTrusted',{value:true});return event}
  try{
    await act(async()=>root.render(<ProgrammeArt programme={{...programme,artworkOrigin:origin}} channel={channel} eager retryControlTarget={slot}/>))
    // Unit-only trusted boundary simulation in Happy DOM, never a browser proof.
    await act(async()=>image().dispatchEvent(trusty(new Event('error'))))
    expect(image().getAttribute('src')).toBe(newData)
    await decode(image(),18,32)
    expect(role()).toBe('metadata-programme-artwork')
    const held=image(),button=slot.querySelector<HTMLButtonElement>('button')!
    expect(button.textContent).toBe('Retry programme artwork')
    await act(async()=>button.click())
    expect(retry).not.toHaveBeenCalled()
    await act(async()=>{button.dispatchEvent(trusty(new MouseEvent('click',{bubbles:true})));button.dispatchEvent(trusty(new MouseEvent('click',{bubbles:true})))})
    expect(retry).toHaveBeenCalledExactlyOnceWith(origin,failed.sha256)
    expect(slot.textContent).toContain('Retrying programme artwork')
    expect(held.isConnected).toBe(true)
    await act(async()=>release({status:'replaced',artwork:recovered}))
    expect(slot.textContent).toContain('Checking replacement programme artwork')
    const pending=host.querySelector<HTMLImageElement>('.programme-art-retry-layer.is-pending img')!
    expect(pending.getAttribute('src')).toBe(recovered.dataUrl)
    expect(held.isConnected).toBe(true);expect(role()).toBe('metadata-programme-artwork')
    expect(pending.closest('.programme-art-retry-layer')?.getAttribute('aria-hidden')).toBe('true')
    await decode(pending,32,18)
    expect(role()).toBe('source-programme-artwork')
    expect(held.isConnected).toBe(false)
    expect(slot.textContent).toContain('Programme artwork recovered')
    expect(host.querySelector('.programme-art-retry-layer.is-revealed')?.getAttribute('aria-hidden')).toBe('false')
    const revealed=host.querySelector<HTMLImageElement>('.programme-art-retry-layer.is-revealed img')!
    const secondSlot=document.body.appendChild(document.createElement('div'))
    try{
      await act(async()=>root.render(<ProgrammeArt programme={{...programme,artworkOrigin:origin}} channel={channel} eager retryControlTarget={secondSlot}/>))
      expect(host.querySelector('.programme-art-retry-layer.is-revealed img')).toBe(revealed)
      expect(revealed.isConnected).toBe(true);expect(role()).toBe('source-programme-artwork')
      expect(slot.querySelector('[role=status]')).toBeNull()
      expect(secondSlot.textContent).toContain('Programme artwork recovered')
      expect(secondSlot.querySelector('button')?.getAttribute('aria-disabled')).toBe('true')
      expect(retry).toHaveBeenCalledTimes(1)
    }finally{secondSlot.remove()}
  } finally {slot.remove()}
 })
 it('cannot route equivalent normalized owned URLs through metadata or explicit generic aliases',async()=>{
  const icon='https://SOURCE.example:443/owned-still.png#original'
  const origin={guide:'gd-test',channel:'actual.uk',start:programme.start,stop:programme.stop,publication:'a'.repeat(32),role:'programme-icon' as const,urlDigest:'b'.repeat(64)}
  const row={...programme,icon,artworkOrigin:origin}
  const typed=vi.spyOn(native,'loadProgrammeArtworkReceipt').mockResolvedValue(null)
  const generic=vi.spyOn(native,'loadProgrammeArtwork').mockResolvedValue(newData)
  vi.mocked(enrichment.exactProgrammeEnrichment).mockReturnValue(' https://source.example/owned-still.png#metadata ')
  await act(async()=>root.render(<ProgrammeArt programme={row} channel={channel} art="https://source.example:443/owned-still.png#explicit" eager/>))
  expect(typed).toHaveBeenCalledExactlyOnceWith(origin)
  expect(generic).not.toHaveBeenCalled()
  expect(role()).toBe('artwork-unavailable')
 })
 it('maps Sky cover only on the exact parsed host and path, not a lookalike URL',async()=>{
  const load=vi.spyOn(native,'loadProgrammeArtwork').mockResolvedValue(newData)
  const exact='https://images.metadata.sky.com/pd-image/owned/cover'
  const lookalike='https://source.example/images.metadata.sky.com/pd-image/owned/cover'
  await act(async()=>root.render(<ProgrammeArt programme={{...programme,icon:exact}} channel={channel} eager/>))
  expect(load).toHaveBeenLastCalledWith('https://images.metadata.sky.com/pd-image/owned/16-9')
  await act(async()=>root.render(<ProgrammeArt programme={{...programme,icon:lookalike}} channel={channel} eager/>))
  expect(load).toHaveBeenLastCalledWith(lookalike)
 })
 it('uses one candidate subscription/lookup for a thumbnail and recomputes only on current owner or registry changes',async()=>{
  const lookup=vi.mocked(enrichment.exactProgrammeEnrichment)
  const missing={...programme,icon:null}
  const render=()=>act(async()=>root.render(<ProgrammeArtworkThumbnail programme={{...missing}} channel={{...channel}} allowed/>))
  await render()
  expect(lookup).toHaveBeenCalledTimes(1)
  expect(host.querySelector('.channel-mark')).not.toBeNull()
  await render();await render()
  expect(lookup).toHaveBeenCalledTimes(1)
  await act(async()=>window.dispatchEvent(new CustomEvent('kinora:metadata-config-changed')))
  expect(lookup).toHaveBeenCalledTimes(1)
  vi.mocked(custom.getCustomArtwork).mockImplementation((id,type)=>id===missing.id&&type==='epg-programme-artwork'?customRecord(id):undefined)
  await act(async()=>window.dispatchEvent(new CustomEvent('kinora:custom-artwork-changed')))
  expect(lookup).toHaveBeenCalledTimes(2)
  expect(image().getAttribute('src')).toBe(customData)
  await decode(image(),32,18)
  expect(role()).toBe('custom-programme-artwork')
  await act(async()=>root.render(<ProgrammeArtworkThumbnail programme={{...missing,id:'another@1000'}} channel={channel} allowed/>))
  expect(lookup).toHaveBeenCalledTimes(3)
  expect(host.querySelector('.channel-mark')).not.toBeNull()
 })
 it('rechecks an exact local programme miss through its artwork registry subscription, not metadata settings',async()=>{
  const lookup=vi.mocked(enrichment.exactProgrammeEnrichment)
  const missing={...programme,id:'subscription-owner@1000',icon:null}
  const localRecord:ArtworkRecord={id:'epg:'+missing.id,contentId:'epg:'+missing.id,sourceIdentifier:channel.id,title:missing.title,
    artworkType:'epg-programme-artwork',sourceProvider:'local',sourceUrl:metadataUrl,aspectRatio:'16:9',orientation:'landscape',
    retrievalTime:1,verificationStatus:'verified',confidence:1,cacheKey:'subscription-fixture'}
  const load=vi.spyOn(native,'loadProgrammeArtwork').mockResolvedValue(newData)
  await act(async()=>root.render(<ProgrammeArtworkThumbnail programme={missing} channel={channel} allowed/>))
  expect(lookup).toHaveBeenCalledTimes(1)
  expect(host.querySelector('.channel-mark')).not.toBeNull()
  lookup.mockReturnValue(localRecord.sourceUrl)
  await act(async()=>window.dispatchEvent(new CustomEvent('kinora:metadata-config-changed')))
  expect(lookup).toHaveBeenCalledTimes(1)
  expect(load).not.toHaveBeenCalled()
  await act(async()=>artworkEngine.registerArtwork(localRecord))
  expect(lookup).toHaveBeenCalledTimes(2)
  expect(load).toHaveBeenCalledExactlyOnceWith(localRecord.sourceUrl)
  await decode(image(),32,18)
  expect(role()).toBe('metadata-programme-artwork')
  await act(async()=>window.dispatchEvent(new CustomEvent('kinora:metadata-config-changed')))
  expect(lookup).toHaveBeenCalledTimes(2)
 })
 it('keeps channel-logo URL out of programme candidates and only permits exact custom-only thumbnail', async()=>{
  const load=vi.spyOn(native,'loadProgrammeArtwork').mockResolvedValue(newData)
  const noArt={...programme,icon:channel.logoUrl}
  expect(hasProgrammeArtwork(noArt,channel,true)).toBe(false)
  vi.mocked(custom.getCustomArtwork).mockImplementation((id,type)=>id===programme.id&&type==='epg-programme-artwork'?customRecord(id):undefined)
  expect(hasProgrammeArtwork(noArt,channel,true)).toBe(true)
  expect(hasProgrammeArtwork(noArt,{...channel,id:'wrong-owner'},true)).toBe(false)
  await act(async()=>root.render(<ProgrammeArtworkThumbnail programme={noArt} channel={channel} allowed={true}/>))
  expect(image().getAttribute('src')).toBe(customData)
  await decode(image(),32,18)
  expect(role()).toBe('custom-programme-artwork')
  await act(async()=>root.render(<ProgrammeArtworkThumbnail programme={noArt} channel={channel} allowed={false}/>))
  expect(host.querySelector('.programme-art')).toBeNull()
  expect(host.querySelector('.channel-mark')).not.toBeNull()
  expect(load).not.toHaveBeenCalled()
 })
})
