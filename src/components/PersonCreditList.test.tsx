// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import { PersonCreditList,matchesCreditTitleOwner } from './PersonCreditList'
import * as native from '../lib/native'
import * as metadata from '../data/metadataProviders'
import { clearMetadataCredentials,DEFAULT_METADATA_CONFIG,saveMetadataConfig,saveMetadataPublicPreference,type MetadataPersonCredit } from '../data/metadataProviders'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=true
const one='https://image.tmdb.org/t/p/w185/one.jpg'
const two='https://image.tmdb.org/t/p/w185/two.jpg'
const other='https://static.tvmaze.com/uploads/images/medium_portrait/2/20.jpg'
const people: MetadataPersonCredit[]=[
 {provider:'tmdb',personId:1,name:'Same Name',role:'Cast',portraitUrl:one},
 {provider:'tmdb',personId:2,name:'Same Name',role:'Cast',portraitUrl:two},
 {provider:'tmdb',personId:3,name:'Missing Portrait',role:'Director'},
 {provider:'tmdb',personId:4,name:'Wrong Portrait Host',role:'Cast',portraitUrl:other},
 {provider:'tvmaze',personId:5,name:'Foreign Person',role:'Cast',portraitUrl:other},
]
describe('Person credit owner and portrait visibility',()=>{
 let host:HTMLDivElement,root:Root
 beforeEach(async()=>{
  localStorage.clear()
  await clearMetadataCredentials()
  await saveMetadataConfig({...DEFAULT_METADATA_CONFIG,tmdbEnabled:true,tmdbApiKey:'fixture-only-key',tvmazeEnabled:true})
  host=document.createElement('div');document.body.append(host);root=createRoot(host)
 })
 afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();vi.unstubAllGlobals();await clearMetadataCredentials()})
 const render=(owner='movie:owned')=>act(async()=>root.render(<MemoryRouter><PersonCreditList owner={owner} provider="tmdb" people={people} legacy={[{name:'Same Name',role:'Cast'},{name:'Legacy Name',role:'Cast'}]}/></MemoryRouter>))
 const img=(src:string)=>host.querySelector<HTMLImageElement>(`img[src="${src}"]:not(.art-ambient-blur)`)!
 const load=async(src:string,width:number,height:number)=>act(async()=>{
  const node=img(src);expect(node).not.toBeNull()
  Object.defineProperties(node,{naturalWidth:{value:width,configurable:true},naturalHeight:{value:height,configurable:true}})
  node.dispatchEvent(new Event('load'))
 })
 it('accepts only stable same-work identity, never a remake, partial response or missing year',()=>{
  expect(matchesCreditTitleOwner({title:'Same',year:2001},{title:'Same',year:2001})).toBe(true)
  expect(matchesCreditTitleOwner({title:'Same',year:2001},{title:'Same',year:2002})).toBe(false)
  expect(matchesCreditTitleOwner({title:'Same'},{title:'Same'})).toBe(false)
  expect(matchesCreditTitleOwner({title:'Same',imdbId:'tt123'},{title:'Same',imdbId:'tt456'})).toBe(false)
  expect(matchesCreditTitleOwner({title:'Localized',imdbId:'tt123'},{title:'Canonical',imdbId:'tt123'})).toBe(true)
 })
 it('retains independent same-name identities and no-image legacy/invalid-host credits',async()=>{
  await render()
  const cards=[...host.querySelectorAll('.person-credit-item')]
  expect(cards).toHaveLength(5)
  expect(cards.filter(c=>c.textContent?.includes('Same Name'))).toHaveLength(2)
  expect(img(one)).not.toBeNull();expect(img(two)).not.toBeNull()
  expect(img(other)).toBeNull()
  expect(host.textContent).not.toContain('Foreign Person')
  expect(host.textContent).toContain('Legacy Name')
  expect(host.querySelectorAll('[data-portrait-state="portrait"]')).toHaveLength(0)
  await load(one,280,420)
  expect(host.querySelectorAll('[data-portrait-state="portrait"]')).toHaveLength(1)
  expect(host.textContent).toContain('Portrait: TMDB')
  await load(two,640,360)
  // Landscape wrong-role bytes stay hidden behind neutral art.
  expect(host.querySelectorAll('[data-portrait-state="portrait"]')).toHaveLength(1)
  await render('movie:different-owner')
  expect(host.querySelectorAll('[data-portrait-state="portrait"]')).toHaveLength(0)
 })
 it('native portrait never uses generic URL, refuses wrong title and cannot paint a retired pending receipt',async()=>{
  vi.spyOn(native,'inNativeShell').mockReturnValue(true)
  const active=vi.spyOn(metadata,'isCurrentNativePersonPortrait').mockReturnValue(true)
  const owner={artworkKey:'person-art-v1:'+'a'.repeat(32),provider:'tmdb',titleKind:'movie',titleId:7,personId:1,role:'Cast',portraitUrl:one} as const
  let release!:(result:{dataUrl:string;sha256:string})=>void
  const get=vi.spyOn(native,'loadNativePersonPortrait').mockImplementation(()=>new Promise(resolve=>{release=resolve}))
  const paint=(titleId:number)=>act(async()=>root.render(<MemoryRouter><PersonCreditList owner="movie:owned" provider="tmdb" titleKind="movie" titleId={titleId} people={[{...people[0]!,portraitOwner:owner}]}/></MemoryRouter>))
  await paint(8)
  expect(get).not.toHaveBeenCalled()
  expect(img(one)).toBeNull()
  vi.stubGlobal('IntersectionObserver',undefined)
  await paint(7)
  expect(get).not.toHaveBeenCalled()
  await act(async()=>host.querySelector<HTMLAnchorElement>('.person-credit-link')!.focus())
  await vi.waitFor(()=>expect(get).toHaveBeenCalledExactlyOnceWith(owner))
  expect(img(one)).toBeNull()
  active.mockReturnValue(false)
  await act(async()=>{window.dispatchEvent(new CustomEvent('kinora:metadata-person-portrait-changed'));release({dataUrl:'data:image/png;base64,iVBORw==',sha256:'b'.repeat(64)})})
  expect(host.querySelectorAll('img')).toHaveLength(0)
  expect(host.querySelectorAll('.person-credit-attribution')).toHaveLength(0)
  expect(host.textContent).toContain('Same Name')
 })

 it('admits only visible native portrait leases and serializes distinct role owners even with identical image URL',async()=>{
  vi.spyOn(native,'inNativeShell').mockReturnValue(true)
  vi.spyOn(metadata,'isCurrentNativePersonPortrait').mockReturnValue(true)
  const observers=new Map<Element,(entries:IntersectionObserverEntry[])=>void>()
  class Observer { constructor(private callback:(entries:IntersectionObserverEntry[])=>void){} observe(target:Element){observers.set(target,this.callback)} disconnect(){} }
  vi.stubGlobal('IntersectionObserver',Observer)
  const base={artworkKey:'person-art-v1:'+'a'.repeat(32),provider:'tmdb',titleKind:'movie',titleId:7,personId:1,role:'Cast',portraitUrl:one} as const
  const second={...base,artworkKey:'person-art-v1:'+'b'.repeat(32),role:'Director'} as const
  const pending:Array<(value:{dataUrl:string;sha256:string})=>void>=[]
  const get=vi.spyOn(native,'loadNativePersonPortrait').mockImplementation(()=>new Promise(resolve=>pending.push(resolve)))
  await act(async()=>root.render(<MemoryRouter><PersonCreditList owner="movie:owned" provider="tmdb" titleKind="movie" titleId={7} people={[{...people[0]!,portraitOwner:base},{...people[0]!,role:'Director',portraitOwner:second}]}/></MemoryRouter>))
  expect(get).not.toHaveBeenCalled()
  const rows=[...host.querySelectorAll('.person-credit-link')]
  const mark=(row:Element,visible:boolean)=>observers.get(row)!([{target:row,isIntersecting:visible,intersectionRatio:visible?1:0} as IntersectionObserverEntry])
  await act(async()=>{mark(rows[0]!,true);mark(rows[1]!,true)})
  await vi.waitFor(()=>expect(get).toHaveBeenCalledExactlyOnceWith(base))
  const old=pending[0];if(!old)throw Error('First lease did not dispatch')
  await act(async()=>{mark(rows[0]!,false);old({dataUrl:'data:image/png;base64,stale',sha256:'b'.repeat(64)})})
  await vi.waitFor(()=>expect(get).toHaveBeenCalledTimes(2))
  expect(get).toHaveBeenLastCalledWith(second);expect(rows[0]!.querySelector('img')).toBeNull()
  const now=pending[1];if(!now)throw Error('Second lease did not dispatch')
  await act(async()=>now({dataUrl:'data:image/png;base64,current',sha256:'b'.repeat(64)}))
  await vi.waitFor(()=>expect(rows[1]!.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,current'))
  await act(async()=>mark(rows[1]!,false));expect(rows[1]!.querySelector('img')).toBeNull();expect(get).toHaveBeenCalledTimes(2)
 })

 it('mounted cached rich title consumes new complete same-work publication, including role change, removal and empty credits',async()=>{
  vi.spyOn(native,'inNativeShell').mockReturnValue(true)
  vi.spyOn(native,'loadMetadataCredentialsVault').mockResolvedValue({tmdbApiKey:'fixture-only-key',tvdbApiKey:'',tvdbPin:'',opensubtitlesApiKey:'',traktProfiles:{}})
  vi.spyOn(native,'setNativeMetadataPortraitConsent').mockImplementation(async(tmdbEnabled,tvmazeEnabled)=>({tmdbEnabled,tvmazeEnabled}))
  vi.stubGlobal('IntersectionObserver',undefined)
  const cast={artworkKey:'person-art-v1:'+'1'.repeat(32),provider:'tmdb',titleKind:'movie',titleId:71,personId:1,role:'Cast',portraitUrl:one} as const
  const director={...cast,artworkKey:'person-art-v1:'+'2'.repeat(32),role:'Director'} as const
  const get=vi.spyOn(native,'loadNativePersonPortrait').mockResolvedValue(null)
  const body=(credits:unknown,annotations:unknown[])=>JSON.stringify({id:71,title:'Exact film',release_date:'2024-01-01',credits,kinoraPersonPortraits:annotations})
  const fetcher=vi.spyOn(native,'fetchMetadata').mockResolvedValueOnce(body({cast:[{id:1,name:'Exact Person',profile_path:'/one.jpg'},{id:2,name:'Retired Person'}]},[cast]))
  const old=await metadata.tmdbProvider.getMovieDetails(71)
  await act(async()=>root.render(<MemoryRouter><PersonCreditList owner="movie:fixed" provider="tmdb" titleKind="movie" titleId={71} people={old?.people} legacy={[{name:'Retired Person',role:'Cast'}]}/></MemoryRouter>))
  expect(host.textContent).toContain('Retired Person')
  const oldRow=host.querySelector<HTMLAnchorElement>('.person-credit-link')!
  await act(async()=>oldRow.focus())
  await vi.waitFor(()=>expect(get).toHaveBeenCalledExactlyOnceWith(cast))
  fetcher.mockResolvedValueOnce(body({crew:[{id:1,name:'Exact Person',job:'Director',profile_path:'/one.jpg'}]},[director]))
  await act(async()=>{await metadata.tmdbProvider.getMovieDetails(71)})
  expect(host.textContent).not.toContain('Retired Person')
  expect(host.textContent).toContain('Director')
  expect(host.textContent).not.toContain('Cast')
  const current=host.querySelector<HTMLAnchorElement>('.person-credit-link')!
  await act(async()=>current.focus())
  await vi.waitFor(()=>expect(get).toHaveBeenLastCalledWith(director))
  expect(metadata.isCurrentNativePersonPortrait(cast)).toBe(false)
  fetcher.mockResolvedValueOnce(body({},[]))
  await act(async()=>{await metadata.tmdbProvider.getMovieDetails(71)})
  expect(host.querySelectorAll('.person-credit-link')).toHaveLength(0)
  expect(host.textContent).not.toContain('Retired Person')
 })

 it('removes metadata portraits when provider disabled instead of trusting cached values',async()=>{
  await render()
  await load(one,280,420)
  expect(host.textContent).toContain('Portrait: TMDB')
  await act(async()=>{expect(saveMetadataPublicPreference('tmdbEnabled',false)).toBe(true)})
  expect(host.querySelectorAll('img')).toHaveLength(0)
  expect(host.querySelectorAll('.person-credit-attribution')).toHaveLength(0)
  expect(host.textContent).toContain('Legacy Name')
 })
})
