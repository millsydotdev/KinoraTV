// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clientSyncManager } from './clientSync'
import type { Channel } from '../data/types'
import { channelRef } from '../data/refs'
import { combineChannels } from '../state/channel-matching'
import { createSource } from '../state/playlists'
import { ProfileProvider } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { StoreProvider, useStore } from '../state/store'
import { ToastProvider } from '../components/Toast'
import { Home } from '../screens/Home'
import { buildHomeFeed } from './homeFeed'
import { selectFeaturedSlides } from './featuredSelection'
import { filterKidSafeChannels } from './kidsMode'
import { projectChannelPreferences } from './channelPreferenceProjection'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const raw = (sourceId: string, id: string, tvgId: string, name: string): Channel => ({
  id: sourceId + '~' + id, sourceId, number: 1, name, tvgId, group:'News', categories:['News'],
  streamUrl:'https://fixture.invalid/'+sourceId+'/'+id+'.m3u8', logoUrl:null, mark:{text:'N',tone:'blue'}, hd:false,
})
const a=raw('a','news','fixture.news','Owned News')
const b=raw('b','news','fixture.news','Owned News')
const filler=Array.from({length:16},(_,i)=>raw('f','item'+i,'fixture.fill'+i,'Fixture '+i))
const src=[{id:'f',name:'F'},{id:'a',name:'A'},{id:'b',name:'B'}]
const reverse=[src[0]!,src[2]!,src[1]!]
const library=(favourites:string[])=>({progress:{},history:[],favourites,watchlist:[],watched:[],reminders:[],collections:[],recentSearches:[]})
function feed(rawRows:Channel[],rows:Channel[],favourites:string[],hiddenItems:string[]=[],kids=false,local=true){
  const safe=filterKidSafeChannels(rows,kids)
  return buildHomeFeed({
    now:1000,demoTitles:false,isKidsMode:kids,library:library(favourites),channels:safe,
    channelPreferenceProjection:local?projectChannelPreferences(filterKidSafeChannels(rawRows,kids),safe):undefined,
    findChannel:id=>rows.find(row=>row.id===id || row.memberIds?.includes(id)),
    programmeAt:()=>undefined,nextProgramme:()=>undefined,allMovies:[],allSeries:[],
    xtreamCatalogue:{movies:[],series:[]}, mediaLibrary:{allResources:[],mySources:[]},
    mediaServerItems:[],stalkerVodItems:[],userPreferences:{hiddenItems},
  })
}
describe('Home exact local channel membership',()=>{
  beforeEach(()=>localStorage.clear())
  it('keeps alias favourites and featured scoring current across A -> B -> A, with no duplicate live or favourite rows',()=>{
    const favs=[channelRef(a.id),channelRef(b.id),channelRef(filler[0]!.id)]
    for(const [sources,primary] of [[src,a.id],[reverse,b.id],[src,a.id]] as const){
      const members=[...filler,a,b],rows=combineChannels(members,[...sources],new Map())
      const current=feed(members,rows,favs)
      expect(current.featuredSlides.some(row=>row.id===primary)).toBe(true)
      expect(selectFeaturedSlides({now:1000,demoTitles:false,channels:rows,channelPreferenceProjection:projectChannelPreferences(members,rows),favourites:[channelRef(a.id)]})[0]?.id).toBe(primary)
      expect(current.liveChannels.map(row=>row.channel.id)).toEqual(filler.map(row=>row.id))
      expect(current.favouriteChannels.map(row=>row.id)).toEqual([primary])
      expect(current.favouriteChannels[0]).toBe(rows.find(row=>row.id===primary))
      const hidden=feed(members,rows,favs,[channelRef(a.id)])
      expect(hidden.channelRows.some(row=>row.id===primary)).toBe(false)
      expect(hidden.featuredSlides.some(row=>row.id===primary)).toBe(false)
      expect(hidden.favouriteChannels).toEqual([])
    }
    expect(favs).toEqual([channelRef(a.id),channelRef(b.id),channelRef(filler[0]!.id)])
  })
  it('unmerge reveals only the distinct unhidden member and does not infer alias for a Kids-excluded raw child',()=>{
    const splitB={...b,tvgId:'fixture.distinct',name:'Distinct Bulletin'}
    const split=[...filler,a,splitB],splitRows=combineChannels(split,src,new Map())
    const separate=feed(split,splitRows,[channelRef(b.id)],[channelRef(a.id)])
    expect(separate.channelRows.some(row=>row.id===a.id)).toBe(false)
    expect(separate.favouriteChannels.map(row=>row.id)).toEqual([b.id])
    const mature={...b,name:'Adult Fixture',group:'News',categories:['News']}
    const members=[...filler,a,mature],merged=combineChannels(members,src,new Map())
    expect(merged.find(row=>row.id===a.id)?.memberIds).toContain(b.id)
    const kids=feed(members,merged,[channelRef(b.id)],[],true)
    expect(kids.channelRows.some(row=>row.id===a.id)).toBe(false)
    expect(kids.featuredSlides.some(row=>row.id===a.id)).toBe(false)
    expect(kids.favouriteChannels).toEqual([])
  })
  it('quarantines ambiguous raw rows in Home and standalone featured selection; legacy paired and demo behavior stays explicit',()=>{
    const members=[...filler,a,{...a},b],rows=combineChannels(members,src,new Map())
    const current=feed(members,rows,[channelRef(b.id)])
    expect(current.channelRows.map(row=>row.id)).toEqual(filler.map(row=>row.id))
    expect(current.favouriteChannels).toEqual([])
    const projection=projectChannelPreferences(members,rows)
    expect(selectFeaturedSlides({now:1000,demoTitles:false,channels:rows,channelPreferenceProjection:projection,favourites:[channelRef(b.id)]}).some(row=>row.id===a.id)).toBe(false)
    // Nonlocal scope has no projection and retains existing exact raw-ref semantics.
    const ordinary=combineChannels([...filler,a,b],reverse,new Map())
    const paired=feed([...filler,a,b],ordinary,[channelRef(b.id)],[channelRef(a.id)],false,false)
    expect(paired.favouriteChannels.map(row=>row.id)).toEqual([b.id])
    expect(selectFeaturedSlides({now:1000,demoTitles:true}).map(row=>row.id)).toEqual(['low-orbit','ninth-ward','fathom','salt-meridian'])
  })
})

describe('mounted Store and Home local channel projection',()=>{
  let host:HTMLDivElement,root:Root
  beforeEach(()=>{
    localStorage.clear();seedProfileRegistryFixture()
    host=document.createElement('div');document.body.append(host);root=createRoot(host)
  })
  afterEach(()=>{vi.restoreAllMocks();act(()=>root.unmount());host.remove();localStorage.clear()})
  it('keeps persisted hidden aliases out of actual Home hero, side hub and rails without rewriting saved refs',async()=>{
    const source=(id:string)=>createSource(id,{name:id,origin:'file',url:null,label:id+'.m3u'},{
      channels:[{key:'news',tvgId:'fixture.news',name:'Owned Hidden News',group:'News',logo:null,language:null,country:null,chno:null,
        streamUrl:'https://fixture.invalid/'+id+'/news.m3u8',streamDisplay:'Fixture stream'}],
      skipped:0,duplicates:0,warnings:[],host:null,
    },1)
    const first=source('a'),second=source('b'),rawA=first.channels[0]!.id,rawB=second.channels[0]!.id
    const hidden=JSON.stringify({version:1,hiddenItems:[channelRef(rawA)]})
    const saved=JSON.stringify(library([channelRef(rawB)]))
    localStorage.setItem('kinora.userPreferences.v1.default',hidden)
    localStorage.setItem('kinora.library.v2',saved)
    let store:ReturnType<typeof useStore>|undefined
    function Probe(){store=useStore();return <Home/>}
    await act(async()=>root.render(<MemoryRouter initialEntries={['/']}><ProfileProvider>
      <StoreProvider initialPlaylists={[second,first]}><ToastProvider><Probe/></ToastProvider></StoreProvider>
    </ProfileProvider></MemoryRouter>))
    expect(store?.channels[0]?.id).toBe(rawB)
    expect(store?.homeChannelPreferenceProjection?.resolveMember(rawA)).toEqual({status:'visible',primaryId:rawB})
    expect(host.textContent).not.toContain('Owned Hidden News')
    expect(localStorage.getItem('kinora.userPreferences.v1.default')).toBe(hidden)
    expect(localStorage.getItem('kinora.library.v2')).toBe(saved)
  })
  it('shows an alias-only favourite as active but refuses the combined primary heart, including a stale paired transition',async()=>{
    const source=(id:string)=>createSource(id,{name:id,origin:'file',url:null,label:id+'.m3u'},{
      channels:[{key:'news',tvgId:'fixture.news',name:'Owned Favourite News',group:'News',logo:null,language:null,country:null,chno:null,
        streamUrl:'https://fixture.invalid/'+id+'/news.m3u8',streamDisplay:'Fixture stream'}],
      skipped:0,duplicates:0,warnings:[],host:null,
    },1)
    const first=source('a'),second=source('b'),rawA=first.channels[0]!.id,rawB=second.channels[0]!.id
    localStorage.setItem('kinora.userPreferences.v1.default',JSON.stringify({version:1,hiddenItems:[]}))
    const saved=JSON.stringify(library([channelRef(rawA)]))
    localStorage.setItem('kinora.library.v2',saved)
    let store:ReturnType<typeof useStore>|undefined
    function Probe(){store=useStore();return <Home/>}
    const view=(lineup=[second,first])=><MemoryRouter initialEntries={['/']}><ProfileProvider>
      <StoreProvider initialPlaylists={lineup}><ToastProvider><Probe/></ToastProvider></StoreProvider>
    </ProfileProvider></MemoryRouter>
    await act(async()=>root.render(view()))
    expect(store?.channels[0]?.id).toBe(rawB)
    const heart=host.querySelector<HTMLButtonElement>('.home-hero-cinematic .home-btn-bookmark')!
    expect(heart.getAttribute('aria-pressed')).toBe('true')
    expect(heart.disabled).toBe(true)
    await act(async()=>heart.click())
    expect(localStorage.getItem('kinora.library.v2')).toBe(saved)
    expect(store?.library.favourites).toEqual([channelRef(rawA)])
    // Manager transitions before its useClientSync render snapshot catches up.
    const client=clientSyncManager.getState()
    expect(client.status).toBe('disconnected')
    vi.spyOn(clientSyncManager,'getState').mockReturnValue({...client,status:'connecting'})
    await act(async()=>root.render(view()))
    expect(store?.homeChannelPreferenceProjection?.resolveMember(rawA)).toEqual({status:'missing'})
    expect(host.textContent).not.toContain('Owned Favourite News')
    expect(localStorage.getItem('kinora.library.v2')).toBe(saved)
    vi.restoreAllMocks()
    await act(async()=>root.unmount());root=createRoot(host)
    await act(async()=>root.render(view([first])))
    expect(store?.homeChannelPreferenceProjection?.resolveMember(rawB)).toEqual({status:'missing'})
    expect(store?.library.favourites).toEqual([channelRef(rawA)])
    expect(host.querySelector('.home-hero-cinematic .home-btn-bookmark')?.getAttribute('aria-pressed')).toBe('true')
  })
})
