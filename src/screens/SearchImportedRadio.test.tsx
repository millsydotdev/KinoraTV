// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { createSource, playlistRadioEntries, playlistRadioRoute, restoreSource, toSaved, type PlaylistSource } from '../state/playlists'
import { StoreProvider, useStore } from '../state/store'
import type { PlaylistChannel } from '../lib/native'
import { RadioScreen } from './RadioScreen'
import { Search } from './Search'

const kids = vi.hoisted(() => ({ enabled: false }))
vi.mock('../state/profiles', async (load) => {
  const original = await load<typeof import('../state/profiles')>()
  return { ...original, useProfiles: () => ({ ...original.useProfiles(), isKidsMode: kids.enabled }) }
})
vi.mock('../state/localMedia', () => ({ useLocalMedia: () => ({ catalogue: { movies: [], series: [], music: [], totalMediaBytes: 0 }, catalogueStatus:'ready',catalogueHasReceipt:true }) }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function source(id:string,name:string,count:number) {
  const channels: PlaylistChannel[] = Array.from({length:count},(_,i)=>({
    key:`radio:tvg:${i}`,tvgId:String(i),name:`Owned Radio ${i+1}`,group:'Jazz',logo:null,language:null,country:null,chno:null,
    streamUrl:`https://media.example/${id}/${i}?token=RADIO_PRIVATE_SECRET`,streamDisplay:'https://media.example/…',broadcastRole:'radio',
  }))
  channels.push({...channels[0]!,key:'tvg:tv',name:'Owned TV same source',broadcastRole:'channel'})
  channels.push({...channels[0]!,key:'unknown:tvg:movie',name:'Owned unsupported movie',broadcastRole:'unknown'})
  return createSource(id,{name,origin:'file',url:null,label:name+'.m3u'},{channels,skipped:0,duplicates:0,warnings:[],host:null},1)
}
function RadioRoute() {
  const store=useStore()
  return <><RadioScreen/><output data-testid="owned-current">{store.mediaLibrary.currentAudio?.id ?? ''}</output></>
}
describe('source-owned radio Search and exact Radio destination',()=>{
  let root:Root|undefined
  const mount=async(path:string,sources:PlaylistSource[])=>{
    const host=document.createElement('div');document.body.append(host);root=createRoot(host)
    await act(async()=>root!.render(<MemoryRouter initialEntries={[path]}><ToastProvider>
      <StoreProvider initialPlaylists={sources} initialDemo={false}><Routes>
        <Route path="/search" element={<Search/>}/><Route path="/radio" element={<RadioRoute/>}/>
      </Routes></StoreProvider></ToastProvider></MemoryRouter>))
    return host
  }
  afterEach(async()=>{
    if(root)await act(async()=>root!.unmount())
    document.body.replaceChildren();localStorage.clear();kids.enabled=false
  })
  it('finds same-name peer stations, routes exact page-two owner, never autoplays or leaks the address',async()=>{
    const a=source('pl-a','Owned A',26),b=source('pl-b','Owned B',1)
    const exact=playlistRadioEntries([b])[0]!
    const host=await mount('/search?q=Owned+Radio+1&type=radio',[a,b])
    const links=Array.from(host.querySelectorAll<HTMLAnchorElement>('[aria-labelledby="group-radio"] a[data-result]'))
    expect(links.some(link=>link.textContent?.includes('Owned A'))).toBe(true)
    const target=links.find(link=>link.textContent?.includes('Owned B'))
    expect(target?.getAttribute('href')).toBe(playlistRadioRoute(exact.id))
    expect(links.every(link=>!link.href.includes('RADIO_PRIVATE_SECRET')&&!link.href.includes('media.example'))).toBe(true)
    expect(host.querySelector('[aria-labelledby="group-channels"]')).toBeNull()
    await act(async()=>target?.click())
    const selected=host.querySelector<HTMLLIElement>('.radio-playlist-list li[data-selected]')
    expect(selected?.textContent).toContain('Owned B')
    expect(host.textContent).toContain('Page 2 of 2 · 27 stations')
    expect(host.querySelector('[data-testid="owned-current"]')?.textContent).toBe('')
    await act(async()=>selected?.querySelector('button')?.click())
    expect(host.querySelector('[data-testid="owned-current"]')?.textContent).toBe(exact.id)
  })
  it('keeps cold identity discoverable without pretending it can play',async()=>{
    const cold=restoreSource(toSaved(source('pl-cold','Cold owner',1)))
    const exact=playlistRadioEntries([cold])[0]!
    const host=await mount(playlistRadioRoute(exact.id),[cold])
    const selected=host.querySelector<HTMLLIElement>('.radio-playlist-list li[data-selected]')
    expect(selected?.textContent).toContain('Refresh the original playlist in Sources to play')
    expect(selected?.querySelector('button')?.disabled).toBe(true)
    expect(host.querySelector('[data-testid="owned-current"]')?.textContent).toBe('')
  })
  it('never exposes imported source names or grants in Kids through exact or ambiguous routes',async()=>{
    kids.enabled=true
    const a=source('pl-a','Private owner',1)
    const exact=playlistRadioEntries([a])[0]!
    const host=await mount(playlistRadioRoute(exact.id),[a])
    expect(host.textContent).toContain('This imported station is unavailable')
    expect(host.textContent).not.toContain('Private owner')
    expect(host.querySelector('.radio-playlist-list button')).toBeNull()
  })
  it('refuses a deleted exact owner route without aliasing an independent same-key station and keeps status separate from actions',async()=>{
    const a=source('pl-retired','Retired owner',1)
    const b=source('pl-surviving','Surviving owner',1)
    const retired=playlistRadioEntries([a])[0]!
    const retained=playlistRadioEntries([b])[0]!
    expect(retired.id).not.toBe(retained.id)
    const host=await mount(playlistRadioRoute(retired.id),[b])
    const status=host.querySelector('.radio-playlist-selection [role="status"]')
    expect(status?.textContent).toBe('This imported station is unavailable in the current profile or source catalogue.')
    expect(status?.querySelector('button')).toBeNull()
    expect(host.querySelector('.radio-playlist-selection > button')?.textContent).toBe('Clear station selection')
    expect(host.querySelector('.radio-playlist-list li[data-selected]')).toBeNull()
    expect(host.querySelector('.radio-playlist-list')?.textContent).toContain('Surviving owner')
    expect(host.querySelector('.radio-playlist-list')?.textContent).not.toContain('Retired owner')
    expect(host.querySelector('[data-testid="owned-current"]')?.textContent).toBe('')
  })
  it('filters imported stations by station or source and preserves the real 24-row page cap',async()=>{
    const host=await mount('/radio',[source('pl-a','Owned A',26),source('pl-b','Owned B',1)])
    expect(host.querySelectorAll('.radio-playlist-list li')).toHaveLength(24)
    const filter=host.querySelector<HTMLInputElement>('.radio-playlist-filter input')!
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(filter,'Owned B')
      filter.dispatchEvent(new Event('input',{bubbles:true}));filter.dispatchEvent(new Event('change',{bubbles:true}))
    })
    expect(host.querySelectorAll('.radio-playlist-list li')).toHaveLength(1)
    expect(host.querySelector('.radio-playlist-list')?.textContent).toContain('Owned B')
    expect(host.querySelector('.radio-playlist-list')?.textContent).not.toContain('Owned A')
  })
})
