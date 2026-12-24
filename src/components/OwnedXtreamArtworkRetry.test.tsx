// @vitest-environment happy-dom
// Unit port simulations only: actual trusted decoder/network behavior is
// separately exercised by the native bridge + compiled Chromium operator.
import { act, type ComponentProps, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Art } from './ui'
import * as native from '../lib/native'
import * as custom from '../state/customArtwork'
import { XtreamArt } from './Tiles'
import { clientSyncManager } from '../lib/clientSync'

const seen = vi.hoisted(() => ({
  art: new Map<string, ComponentProps<typeof Art>>(),
  click: null as ((event: unknown) => void) | null,
}))
vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>()
  return {...actual,createPortal:(children:ReactNode,target:Element|DocumentFragment,key?:string|null)=>{
    // Deterministic simulated user-event port only. Actual operator uses trusted
    // keyboard/pointer input, and synthetic DOM click must not dispatch.
    function visit(node:unknown) {
      if(Array.isArray(node)){node.forEach(visit);return}
      const element=node as {type?:unknown;props?:{children?:unknown;onClick?:(event:unknown)=>void}}|null
      if(element?.type==='button'&&element.props?.onClick)seen.click=element.props.onClick
      if(element?.props?.children)visit(element.props.children)
    }
    visit(children)
    return actual.createPortal(children,target,key)
  }}
})
vi.mock('./ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ui')>()),
  Art: (props: ComponentProps<typeof Art>) => {
    seen.art.set(props.src,props)
    return <div className={'art '+(props.className??'')} aria-hidden={props.ariaHidden}><img src={props.src} alt={props.alt} /></div>
  },
}))
const primary = 'xt-owner:movie:one:backdrop:'+'1'.repeat(24)
const poster = 'xt-owner:movie:one:poster:'+'2'.repeat(24)
const other = 'xt-owner:movie:two:backdrop:'+'3'.repeat(24)
const episode = 'xt-owner:episode:42:poster:'+'4'.repeat(24)
const receipt = (artworkKey:string, bytes:string, digest:string): native.OwnedXtreamArtworkReceipt => ({
  artworkKey, dataUrl:'data:image/png;base64,'+bytes, sha256:digest.repeat(64),
})
const original=receipt(primary,'ORIGINAL','a'),fallback=receipt(poster,'FALLBACK','b')
const replacement=receipt(primary,'REPLACEMENT','c'),newOther=receipt(other,'OTHER','d')
const episodeReceipt=receipt(episode,'EPISODE','e')
const replaceEpisode=receipt(episode,'EPISODENEW','f')

describe('explicit owned native artwork retry affordance', () => {
  let host:HTMLDivElement,slot:HTMLDivElement,root:ReturnType<typeof createRoot>
  beforeEach(()=>{
    host=document.body.appendChild(document.createElement('div'));slot=document.body.appendChild(document.createElement('div'))
    root=createRoot(host);seen.art.clear();seen.click=null
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('IntersectionObserver',undefined)
    vi.spyOn(custom,'getCustomArtwork').mockReturnValue(undefined)
    vi.spyOn(native,'loadXtreamArtwork').mockResolvedValue(null)
    vi.spyOn(native,'loadXtreamArtworkReceipt').mockImplementation(async k=>[original,fallback,newOther,episodeReceipt].find(r=>r.artworkKey===k)??null)
    vi.spyOn(native,'retryXtreamArtwork').mockResolvedValue({status:'refused'})
  })
  afterEach(async()=>{
    await act(async()=>root.unmount());host.remove();slot.remove();vi.restoreAllMocks();vi.unstubAllGlobals()
  })
  const role=()=>host.querySelector('.xtream-art')?.getAttribute('data-artwork-role')
  const image=()=>host.querySelector<HTMLImageElement>('.art:not(.provider-artwork-retry-layer) img') ?? host.querySelector<HTMLImageElement>('.provider-artwork-retry-layer.is-revealed img')!
  const candidate=()=>host.querySelector<HTMLImageElement>('.provider-artwork-retry-layer img')!
  const button=()=>slot.querySelector<HTMLButtonElement>('button')!
  const status=()=>slot.querySelector('[role=status]')?.textContent
  const fail=async(trusted=true, replacement=false)=>{
    const img=replacement?candidate():image(),props=seen.art.get(img.getAttribute('src')!)!
    // Explicit simulated Art boundary receipt; DOM-native event trust cannot be
    // fabricated by dispatchEvent in Chromium. The production callback requires it.
    await act(async()=>{props.onError?.({currentTarget:img,nativeEvent:{isTrusted:trusted}} as unknown as Parameters<NonNullable<typeof props.onError>>[0]);if(trusted)props.onArtworkState?.({status:'unavailable'})})
  }
  const load=async(w=32,h=18,replacement=false)=>{
    const img=replacement?candidate():image(),props=seen.art.get(img.getAttribute('src')!)!
    await act(async()=>props.onArtworkState?.({status:'loaded',sourceUrl:props.src,width:w,height:h}))
  }
  const trustClick=()=>seen.click?.({currentTarget:button(),nativeEvent:{isTrusted:true}})
  const movie=(key=primary,withFallback=true,target=slot)=>act(async()=>root.render(<XtreamArt artworkKey={key} fallbackArtworkKey={withFallback?poster:undefined}
    contentId={key===other?'movie:xt:xt-owner:two':'movie:xt:xt-owner:one'} artType="movie-backdrop" fallbackTitle="Owned title" alt="Owned title"
    eager autoEnrich={false} allowMetadataFallback={false} retryControlTarget={target}/>))

  it('never retries automatically, holds its exact same-owner poster during the request, and only reports recovery after visible decode',async()=>{
    await movie()
    expect(image().getAttribute('src')).toBe(original.dataUrl)
    await fail()
    expect(vi.mocked(native.retryXtreamArtwork)).not.toHaveBeenCalled()
    expect(image().getAttribute('src')).toBe(fallback.dataUrl)
    await load(18,32)
    expect(role()).toBe('source-portrait-fallback')
    let release!:(v:native.OwnedXtreamArtworkRetry)=>void
    vi.mocked(native.retryXtreamArtwork).mockImplementation(()=>new Promise(resolve=>{release=resolve}))
    expect(button().textContent).toBe('Retry provider artwork')
    const heldPoster=image()
    await act(async()=>button().click())
    expect(vi.mocked(native.retryXtreamArtwork)).not.toHaveBeenCalled()
    await act(async()=>{trustClick();trustClick()})
    expect(vi.mocked(native.retryXtreamArtwork)).toHaveBeenCalledExactlyOnceWith(primary,original.sha256)
    expect(status()).toBe('Retrying provider artwork')
    expect(image().getAttribute('src')).toBe(fallback.dataUrl)
    expect(role()).toBe('source-portrait-fallback')
    await act(async()=>release({status:'replaced',artwork:replacement}))
    expect(status()).toBe('Checking replacement artwork')
    expect(role()).toBe('source-portrait-fallback')
    expect(image()).toBe(heldPoster)
    expect(heldPoster.isConnected).toBe(true)
    expect(candidate().getAttribute('src')).toBe(replacement.dataUrl)
    expect(candidate().parentElement?.classList.contains('is-pending')).toBe(true)
    expect(candidate().parentElement?.getAttribute('aria-hidden')).toBe('true')
    await load(32,18,true)
    expect(role()).toBe('movie-backdrop')
    expect(heldPoster.isConnected).toBe(false)
    expect(candidate().parentElement?.classList.contains('is-revealed')).toBe(true)
    expect(candidate().parentElement?.getAttribute('aria-hidden')).toBe('false')
    expect(status()).toBe('Artwork recovered')
    expect(button().getAttribute('aria-disabled')).toBe('true')
  })

  it('retires successful recovery feedback with its displayed candidate when the portal target changes',async()=>{
    await movie();await fail();await load(18,32)
    vi.mocked(native.retryXtreamArtwork).mockResolvedValue({status:'changed',artwork:replacement})
    await act(async()=>trustClick());await load(32,18,true)
    expect(status()).toBe('Updated artwork decoded')
    expect(role()).toBe('movie-backdrop')
    const recovered=candidate()
    const nextSlot=document.body.appendChild(document.createElement('div'))
    try {
      await movie(primary,true,nextSlot)
      expect(recovered.isConnected).toBe(false)
      expect(host.querySelector('.provider-artwork-retry-layer')).toBeNull()
      expect(slot.querySelector('[role=status]')).toBeNull()
      expect(nextSlot.querySelector('[role=status]')).toBeNull()
      expect(nextSlot.querySelector('button')).toBeNull()
      expect(image().getAttribute('src')).toBe(fallback.dataUrl)
      expect(role()).toBe('artwork-loading')
      await load(18,32)
      expect(role()).toBe('source-portrait-fallback')
      await movie(primary,true,slot)
      expect(status()).toBeUndefined()
      expect(button()).toBeNull()
      expect(host.querySelector('.provider-artwork-retry-layer')).toBeNull()
      expect(vi.mocked(native.retryXtreamArtwork)).toHaveBeenCalledTimes(1)
    } finally { nextSlot.remove() }
  })

  it('rejects untrusted decoder feedback without a new native request and reports exact native refusal',async()=>{
    await movie()
    await fail(false)
    expect(image().getAttribute('src')).toBe(original.dataUrl)
    expect(slot.querySelector('button')).toBeNull()
    expect(vi.mocked(native.loadXtreamArtworkReceipt)).toHaveBeenCalledTimes(1)
    await fail(true)
    expect(image().getAttribute('src')).toBe(fallback.dataUrl)
    await load(18,32)
    expect(button()).not.toBeNull()
    vi.mocked(native.retryXtreamArtwork).mockResolvedValue({status:'same-bytes'})
    await act(async()=>trustClick())
    expect(status()).toContain('same undecodable artwork')
    expect(vi.mocked(native.retryXtreamArtwork)).toHaveBeenCalledExactlyOnceWith(primary,original.sha256)
    expect(host.querySelector('.provider-artwork-retry-layer')).toBeNull()
  })

  it('keeps working poster on a failed replacement decode and makes the next retry use the replacement’s exact failed digest',async()=>{
    await movie();await fail();await load(18,32)
    vi.mocked(native.retryXtreamArtwork).mockResolvedValueOnce({status:'changed',artwork:replacement})
      .mockResolvedValueOnce({status:'same-bytes'})
    const heldPoster=image()
    await act(async()=>trustClick())
    expect(status()).toBe('Checking replacement artwork')
    expect(image()).toBe(heldPoster)
    await fail(true,true)
    expect(status()).toBe('The replacement artwork could not be displayed.')
    expect(image()).toBe(heldPoster)
    expect(role()).toBe('source-portrait-fallback')
    expect(image().getAttribute('src')).toBe(fallback.dataUrl)
    await act(async()=>trustClick())
    expect(vi.mocked(native.retryXtreamArtwork).mock.calls).toEqual([[primary,original.sha256],[primary,replacement.sha256]])
  })

  it('retires an in-flight retry on A→B→A and does not replace the new owner or issue another request',async()=>{
    await movie(primary,false);await fail()
    let release!:(v:native.OwnedXtreamArtworkRetry)=>void
    vi.mocked(native.retryXtreamArtwork).mockImplementation(()=>new Promise(resolve=>{release=resolve}))
    await act(async()=>trustClick())
    await movie(other,false);expect(image().getAttribute('src')).toBe(newOther.dataUrl);expect(slot.querySelector('button')).toBeNull()
    await movie(primary,false);expect(image().getAttribute('src')).toBe(original.dataUrl)
    await act(async()=>release({status:'changed',artwork:replacement}))
    expect(image().getAttribute('src')).toBe(original.dataUrl)
    expect(slot.querySelector('button')).toBeNull()
    expect(host.querySelector('.provider-artwork-retry-layer')).toBeNull()
    expect(vi.mocked(native.retryXtreamArtwork)).toHaveBeenCalledTimes(1)
  })

  it('rejects a typed key with the wrong role or owner without invoking compatibility or receipt',async()=>{
    await act(async()=>root.render(<XtreamArt artworkKey={poster} contentId="movie:xt:xt-owner:one" artType="movie-backdrop" eager allowMetadataFallback={false} retryControlTarget={slot}/>))
    expect(vi.mocked(native.loadXtreamArtworkReceipt)).not.toHaveBeenCalled()
    expect(vi.mocked(native.loadXtreamArtwork)).not.toHaveBeenCalled()
    expect(slot.querySelector('button')).toBeNull()
    await act(async()=>root.render(<XtreamArt artworkKey={other} contentId="movie:xt:xt-owner:one" artType="movie-backdrop" eager allowMetadataFallback={false} retryControlTarget={slot}/>))
    expect(vi.mocked(native.loadXtreamArtworkReceipt)).not.toHaveBeenCalled()
    expect(vi.mocked(native.loadXtreamArtwork)).not.toHaveBeenCalled()
    await act(async()=>root.render(<XtreamArt artworkKey={poster} primaryIsPosterFallback contentId="movie:xt:xt-owner:one" artType="movie-backdrop" eager allowMetadataFallback={false} retryControlTarget={slot}/>))
    expect(vi.mocked(native.loadXtreamArtworkReceipt)).toHaveBeenCalledExactlyOnceWith(poster)
  })

  it('offers an exact owned episode still retry, but never paired cache-only or a card without an explicit control target',async()=>{
    await act(async()=>root.render(<XtreamArt artworkKey={episode} contentId="episode:xt:xt-owner:series/42" artType="episode-still" eager autoEnrich={false} allowMetadataFallback={false} retryControlTarget={slot}/>))
    await fail();expect(button()).not.toBeNull()
    vi.mocked(native.retryXtreamArtwork).mockResolvedValue({status:'changed',artwork:replaceEpisode})
    await act(async()=>trustClick());expect(status()).toBe('Checking replacement artwork')
    await load(32,18,true);expect(role()).toBe('episode-still');expect(status()).toBe('Updated artwork decoded')
    expect(vi.mocked(native.retryXtreamArtwork)).toHaveBeenCalledExactlyOnceWith(episode,episodeReceipt.sha256)

    vi.spyOn(clientSyncManager,'fetchPairedMediaArtwork').mockResolvedValue(original.dataUrl)
    vi.mocked(native.loadXtreamArtworkReceipt).mockClear();vi.mocked(native.retryXtreamArtwork).mockClear()
    await act(async()=>root.render(<XtreamArt artworkKey={primary} contentId="movie:xt:kinora-server:xt-owner:one" artType="movie-backdrop" eager retryControlTarget={slot}/>))
    await fail()
    expect(slot.querySelector('button')).toBeNull()
    expect(vi.mocked(native.loadXtreamArtworkReceipt)).not.toHaveBeenCalled()
    expect(vi.mocked(native.retryXtreamArtwork)).not.toHaveBeenCalled()
    vi.mocked(native.loadXtreamArtwork).mockResolvedValue(original.dataUrl)
    await act(async()=>root.render(<XtreamArt artworkKey={primary} contentId="movie:xt:xt-owner:one" artType="movie-backdrop" eager/>))
    await fail()
    expect(slot.querySelector('button')).toBeNull()
    expect(vi.mocked(native.loadXtreamArtworkReceipt)).not.toHaveBeenCalled()
  })
  it('does not turn a decoded wrong-shaped episode image into a native transport retry',async()=>{
    await act(async()=>root.render(<XtreamArt artworkKey={episode} contentId="episode:xt:xt-owner:series/42" artType="episode-still" eager autoEnrich={false} allowMetadataFallback={false} retryControlTarget={slot}/>))
    const props=seen.art.get(episodeReceipt.dataUrl)!
    expect(props.requireLandscapeStill).toBe(true)
    await act(async()=>{props.onStillRoleRejected?.({sourceUrl:episodeReceipt.dataUrl,width:6,height:9});props.onArtworkState?.({status:'unavailable'})})
    expect(role()).toBe('artwork-unavailable');expect(button()).toBeNull()
    expect(vi.mocked(native.retryXtreamArtwork)).not.toHaveBeenCalled()
  })

  it('retires a genuine native retry when replacement decodes as wrong episode role, without creating a false failed SHA',async()=>{
    await act(async()=>root.render(<XtreamArt artworkKey={episode} contentId="episode:xt:xt-owner:series/42" artType="episode-still" eager autoEnrich={false} allowMetadataFallback={false} retryControlTarget={slot}/>))
    await fail();expect(button()).not.toBeNull()
    vi.mocked(native.retryXtreamArtwork).mockResolvedValue({status:'changed',artwork:replaceEpisode})
    await act(async()=>trustClick())
    const replacementProps=seen.art.get(replaceEpisode.dataUrl)!
    expect(replacementProps.requireLandscapeStill).toBe(true)
    await act(async()=>replacementProps.onStillRoleRejected?.({sourceUrl:replaceEpisode.dataUrl,width:6,height:9}))
    expect(role()).toBe('artwork-unavailable')
    expect(status()).toContain('not a landscape episode still')
    expect(button().getAttribute('aria-disabled')).toBe('true')
    expect(vi.mocked(native.retryXtreamArtwork)).toHaveBeenCalledExactlyOnceWith(episode,episodeReceipt.sha256)
  })

})
