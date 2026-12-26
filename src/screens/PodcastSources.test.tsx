// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { PodcastSources } from './PodcastSources'
import { PODCAST_SUBSCRIPTIONS_STORAGE_KEY, PODCAST_EPISODES_STORAGE_KEY, podcastStorageKey } from '../lib/podcast/storage'

const { owner, fetchPodcastFeed }=vi.hoisted(()=>({owner:{id:'profile-a',epoch:7},fetchPodcastFeed:vi.fn()}))
vi.mock('../state/profiles',async importOriginal=>({
  ...await importOriginal<typeof import('../state/profiles')>(),
  useProfiles:()=>({activeProfile:{id:owner.id,createdAt:1},isProfileOwnershipCurrent:()=>true,
    getProfileOwnershipSnapshot:()=>({profileId:owner.id,epoch:owner.epoch})}),
}))
vi.mock('../lib/podcast/client',()=>({fetchPodcastFeed}))
vi.mock('../lib/native',()=>({inNativeShell:()=>false}))
vi.mock('../components/Dialog',()=>({Dialog:({children,open}:{children:React.ReactNode;open:boolean})=>open?<div>{children}</div>:null}))
vi.mock('../components/Icon',()=>({Icon:()=>null}))
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

it('retires held source refresh feedback after A→B→A even when the displayed ID is unchanged',async()=>{
  const subKey=podcastStorageKey(PODCAST_SUBSCRIPTIONS_STORAGE_KEY,owner.id)
  const epKey=podcastStorageKey(PODCAST_EPISODES_STORAGE_KEY,owner.id)
  const before=[localStorage.getItem(subKey),localStorage.getItem(epKey)]
  const source={id:'owned',feedUrl:'https://feeds.example.test/owned.xml',title:'Private show',episodesCount:1,
    subscribedAt:'2026-01-01',lastRefreshedAt:'2026-01-02'}
  const ep={id:'ep1',podcastId:source.id,guid:'guid1',title:'Owned episode',description:'',publishedDate:'',duration:'',audioUrl:'https://audio.example.test/owned.mp3',mimeType:'audio/mpeg'}
  localStorage.setItem(subKey,JSON.stringify([source]))
  localStorage.setItem(epKey,JSON.stringify({[source.id]:[ep]}))
  const host=document.createElement('div')
  document.body.appendChild(host)
  const root=createRoot(host)
  const render=(profileId='profile-a')=>act(async()=>root.render(<MemoryRouter><PodcastSources profileId={profileId}/></MemoryRouter>))
  let settle!:(result:unknown)=>void
  fetchPodcastFeed.mockReturnValueOnce(new Promise(resolve=>{settle=resolve}))
  try{
    await render()
    const refresh=[...host.querySelectorAll('button')].find(button=>button.textContent?.includes('Refresh feed'))
    expect(refresh).toBeDefined()
    await act(async()=>refresh?.click())
    expect(fetchPodcastFeed).toHaveBeenCalledTimes(1)
    owner.epoch+=2
    await render()
    await act(async()=>settle({podcast:{...source,title:'Retired response',description:'',categories:[]},episodes:[ep]}))
    expect(host.textContent).not.toContain('Feed refreshed.')
    expect(host.textContent).not.toContain('Retired response')
    expect(host.textContent).not.toContain('Previously indexed episodes are still available.')
    expect(JSON.parse(localStorage.getItem(subKey)!)).toEqual([source])
    // Even a stale explicit prop may not enumerate/export another profile.
    owner.id='profile-b'
    owner.epoch++
    await render('profile-a')
    expect(host.textContent).not.toContain('Private show')
    expect(host.textContent).not.toContain('Export OPML')
    expect(host.textContent).toContain('ownership is unavailable')
  }finally{
    await act(async()=>root.unmount())
    host.remove()
    for(const [index,key] of [subKey,epKey].entries()){
      if(before[index]===null)localStorage.removeItem(key)
      else localStorage.setItem(key,before[index]!)
    }
    owner.id='profile-a';owner.epoch=7
    fetchPodcastFeed.mockReset()
  }
})
