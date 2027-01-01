// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import * as native from '../lib/native'
import { LocalMediaProvider } from '../state/localMedia'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { StoreProvider } from '../state/store'
import { DiscoverScreen } from './DiscoverScreen'
import { PODCAST_EPISODES_STORAGE_KEY, PODCAST_SUBSCRIPTIONS_STORAGE_KEY, podcastStorageKey } from '../state/podcastSubscriptions'

vi.mock('../lib/native',async original=>({...await original<typeof native>(),getLocalMediaCatalogue:vi.fn()}))
const feed=(id:string,title:string)=>({id,feedUrl:`https://podcasts.example.test/${id}.xml`,title,subscribedAt:'2026-06-01T00:00:00.000Z',lastRefreshedAt:'2026-06-01T00:00:00.000Z',episodesCount:1})
const episode=(podcastId:string,id:string,title:string)=>({id,podcastId,guid:`guid-${id}`,title,description:'Fixture episode',publishedDate:'2026-06-01',duration:'20 min',audioUrl:`https://audio.example.test/${id}.mp3`,mimeType:'audio/mpeg'})
const emptyLocal:native.LocalMediaCatalogue={movies:[],series:[],totalMediaBytes:0}
let switchProfile:((id:string)=>void)|undefined
function CaptureProfile(){switchProfile=useProfiles().switchProfile;return <DiscoverScreen/>}
function app(){return <MemoryRouter initialEntries={['/discover?type=audio']}><ProfileProvider><StoreProvider initialDemo={false}><LocalMediaProvider><ToastProvider><CaptureProfile/></ToastProvider></LocalMediaProvider></StoreProvider></ProfileProvider></MemoryRouter>}
function writePodcast(profileId:string,show:ReturnType<typeof feed>,item:ReturnType<typeof episode>){
  localStorage.setItem(podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY,profileId),JSON.stringify([show]))
  localStorage.setItem(podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY,profileId),JSON.stringify({[show.id]:[item]}))
}
beforeEach(()=>{localStorage.clear();seedProfileRegistryFixture('peer');vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.mocked(native.getLocalMediaCatalogue).mockResolvedValue(emptyLocal);switchProfile=undefined})
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();localStorage.clear()})
async function mount(){const host=document.body.appendChild(document.createElement('div'));const root=createRoot(host);await act(async()=>root.render(app()));return{host,root}}

it('shows unavailable podcast storage separately from a ready empty receipt',async()=>{
  const subscriptionsKey=podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY,'default')
  localStorage.setItem(subscriptionsKey,'{broken')
  localStorage.setItem(podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY,'default'),'{}')
  const {host,root}=await mount()
  try{
    expect(host.textContent).toContain('Podcast library unavailable')
    expect(host.textContent).not.toContain('No podcast episodes available in this view')
    localStorage.setItem(subscriptionsKey,'[]')
    await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:subscriptionsKey,oldValue:'{broken',newValue:'[]'})))
    expect(host.textContent).not.toContain('Podcast library unavailable')
    expect(host.textContent).toContain('No podcast episodes available in this view')
    const feedKey=podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY,'default')
    const episodeKey=podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY,'default')
    localStorage.setItem(feedKey,JSON.stringify([feed('broken-show','Broken show')]))
    localStorage.setItem(episodeKey,JSON.stringify({'broken-show':'not-an-episode-list'}))
    await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:episodeKey,oldValue:'{}',newValue:'broken'})))
    expect(host.textContent).toContain('Podcast library unavailable')
    expect(host.textContent).not.toContain('No podcast episodes available in this view')
  }finally{await act(async()=>root.unmount());host.remove()}
})

it('switches podcast rows by owner and ignores an old profile receipt event',async()=>{
  writePodcast('default',feed('show-shared','Default show'),episode('show-shared','ep-shared','Default episode'))
  writePodcast('peer',feed('show-shared','Peer show'),episode('show-shared','ep-shared','Peer episode'))
  const {host,root}=await mount()
  try{
    expect(host.textContent).toContain('Default episode')
    expect(host.textContent).not.toContain('Peer episode')
    expect(host.querySelector<HTMLAnchorElement>('.discover-owned-card')?.getAttribute('href')).toMatch(/^\/podcasts\?play=ep-shared&profile=default&subscription=show-shared&profileEpoch=\d+&sourceEpoch=/)
    expect(switchProfile).toBeTypeOf('function')
    await act(async()=>switchProfile?.('peer'))
    expect(host.textContent).toContain('Peer episode')
    expect(host.textContent).not.toContain('Default episode')
    await act(async()=>{
      window.dispatchEvent(new StorageEvent('storage',{key:podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY,'default'),oldValue:null,newValue:'{}'}))
      window.dispatchEvent(new StorageEvent('storage',{key:podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY,'default'),oldValue:null,newValue:'[]'}))
    })
    expect(host.querySelector<HTMLAnchorElement>('.discover-owned-card')?.getAttribute('href')).toMatch(/^\/podcasts\?play=ep-shared&profile=peer&subscription=show-shared&profileEpoch=\d+&sourceEpoch=/)
    expect(host.textContent).toContain('Peer episode')
    expect(host.textContent).not.toContain('Default episode')
  }finally{await act(async()=>root.unmount());host.remove()}
})
