// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LocalLibrary, LocalMediaCatalogue } from '../lib/native'
import { ProfileProvider } from '../state/profiles'
import { clearProfileRegistryFixture, seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import type { LocalMediaState } from '../state/localMedia'
import { StoreProvider } from '../state/store'
import { ToastProvider } from '../components/Toast'
import { HomeLocalMusicWidget } from './Home'

const library:LocalLibrary={id:'music-folder',name:'Fixture music folder',mediaType:'music',folders:['/authorized/music'],lastScannedAt:1,autoScan:false,scanIntervalHours:24}
const track={id:'track-local-1',libraryId:'music-folder',title:'Fixture local song',artist:'Fixture artist',album:'Fixture album',trackNumber:1,durationSecs:60,format:'wav' as const,streamUrl:'http://127.0.0.1:38123/local-track'}
const catalogue:LocalMediaCatalogue={movies:[],series:[],music:[track],totalMediaBytes:123}
function localMedia(overrides:Partial<Pick<LocalMediaState,'catalogue'|'libraries'|'catalogueStatus'|'librariesStatus'|'catalogueHasReceipt'|'catalogueLimitExceeded'|'catalogueRevision'|'librariesRevision'|'isIndexReceiptCurrent'|'scanning'|'refreshCatalogue'|'refreshLibraries'>>={}):Pick<LocalMediaState,'catalogue'|'libraries'|'catalogueStatus'|'librariesStatus'|'catalogueHasReceipt'|'catalogueLimitExceeded'|'catalogueRevision'|'librariesRevision'|'isIndexReceiptCurrent'|'scanning'|'refreshCatalogue'|'refreshLibraries'>{
  return {catalogue,libraries:[library],catalogueStatus:'ready',librariesStatus:'ready',catalogueHasReceipt:true,catalogueLimitExceeded:false,
    catalogueRevision:1,librariesRevision:1,isIndexReceiptCurrent:()=>true,scanning:{},refreshCatalogue:async()=>{},refreshLibraries:async()=>{},...overrides}
}
const widget=(value=localMedia(),isKidsMode=false,profileId='default')=><MemoryRouter><ProfileProvider><StoreProvider initialPlaylists={[]}><ToastProvider><HomeLocalMusicWidget profileId={profileId} isKidsMode={isKidsMode} demoTitles={false} localMedia={value}/></ToastProvider></StoreProvider></ProfileProvider></MemoryRouter>
beforeEach(()=>{localStorage.clear();seedProfileRegistryFixture('peer');vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)})
afterEach(()=>{vi.unstubAllGlobals();localStorage.clear();clearProfileRegistryFixture()})
async function mount(element:ReturnType<typeof widget>){const host=document.body.appendChild(document.createElement('div'));const root=createRoot(host);await act(async()=>root.render(element));return{host,root}}

it('shows only indexed music backed by current library and catalogue receipts with exact folder playback intent',async()=>{
  const {host,root}=await mount(widget())
  try{
    expect(host.textContent).toContain('Fixture local song')
    expect(host.textContent).toContain('Showing 1 indexed local track')
    expect(host.querySelector<HTMLAnchorElement>('[data-rail-id="home-local-music"] a[href^="/music?folder="]')?.getAttribute('href')).toMatch(/^\/music\?folder=music-folder&play=track-local-1&musicProfile=default&musicEpoch=\d+$/)
    expect(host.textContent).not.toMatch(/resume/i)
  }finally{await act(async()=>root.unmount());host.remove()}
})

it('rejects a local index bound to a different current profile snapshot',async()=>{
  const {host,root}=await mount(widget(localMedia(),false,'peer'))
  try{expect(host.textContent).toContain('Local music index unavailable');expect(host.textContent).not.toContain('Fixture local song')}
  finally{await act(async()=>root.unmount());host.remove()}
})

it('shows ready-empty, Kids Mode filtered, and unavailable index states separately',async()=>{
  const empty=await mount(widget(localMedia({catalogue:{movies:[],series:[],music:[],totalMediaBytes:0}})))
  try{expect(empty.host.textContent).toContain('No indexed local music yet');expect(empty.host.textContent).not.toContain('index unavailable')}
  finally{await act(async()=>empty.root.unmount());empty.host.remove()}

  const kids=await mount(widget(localMedia(),true))
  try{expect(kids.host.textContent).toContain('Local music hidden in Kids Mode');expect(kids.host.textContent).not.toContain('Fixture local song')}
  finally{await act(async()=>kids.root.unmount());kids.host.remove()}

  const unavailable=await mount(widget(localMedia({catalogueStatus:'unavailable'})))
  try{expect(unavailable.host.textContent).toContain('Local music index unavailable');expect(unavailable.host.textContent).not.toContain('No indexed local music yet')}
  finally{await act(async()=>unavailable.root.unmount());unavailable.host.remove()}
})

it('retires stale indexed rows and retries both exact local media receipts',async()=>{
  const refreshCatalogue=vi.fn(async()=>{})
  const refreshLibraries=vi.fn(async()=>{})
  const {host,root}=await mount(widget(localMedia({isIndexReceiptCurrent:()=>false,refreshCatalogue,refreshLibraries})))
  try{
    expect(host.textContent).toContain('Local music index unavailable')
    expect(host.textContent).not.toContain('Fixture local song')
    await act(async()=>host.querySelector<HTMLButtonElement>('.home-local-music-unavailable button')!.click())
    expect(refreshCatalogue).toHaveBeenCalledOnce()
    expect(refreshLibraries).toHaveBeenCalledOnce()
  }finally{await act(async()=>root.unmount());host.remove()}
})
