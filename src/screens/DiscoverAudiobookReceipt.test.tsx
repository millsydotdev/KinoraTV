// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {MemoryRouter} from 'react-router-dom'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {ToastProvider} from '../components/Toast'
import * as native from '../lib/native'
import {feedAudiobookKey,type FeedAudiobook} from '../lib/audiobookFeed'
import {LocalMediaProvider} from '../state/localMedia'
import {ProfileProvider} from '../state/profiles'
import {seedProfileRegistryFixture} from '../state/profileRegistry.fixture'
import {StoreProvider} from '../state/store'
import {DiscoverScreen} from './DiscoverScreen'

vi.mock('../lib/native',async original=>({...await original<typeof native>(),getLocalMediaCatalogue:vi.fn()}))
const emptyLocal:native.LocalMediaCatalogue={movies:[],series:[],totalMediaBytes:0}
const chapter={id:'ab-'+'c'.repeat(64),title:'Chapter one',url:'https://audio.example.test/chapter.mp3'}
const book:FeedAudiobook={id:'ab-'+'b'.repeat(64),feedUrl:'https://feeds.example.test/book.xml',title:'Discover audiobook',chapters:[chapter]}
beforeEach(()=>{localStorage.clear();seedProfileRegistryFixture('peer');vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.mocked(native.getLocalMediaCatalogue).mockResolvedValue(emptyLocal)})
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();localStorage.clear()})
async function mount(){const host=document.body.appendChild(document.createElement('div'));const root=createRoot(host);await act(async()=>root.render(<MemoryRouter initialEntries={['/discover?type=audio']}><ProfileProvider><StoreProvider initialDemo={false}><LocalMediaProvider><ToastProvider><DiscoverScreen/></ToastProvider></LocalMediaProvider></StoreProvider></ProfileProvider></MemoryRouter>));return{host,root}}

it('distinguishes unavailable and ready empty audiobook receipts, then links the owned saved book',async()=>{
  const key=feedAudiobookKey('default')
  localStorage.setItem(key,'{broken')
  const {host,root}=await mount()
  try{
    expect(host.textContent).toContain('Audiobook library unavailable')
    expect(host.textContent).not.toContain('No saved audiobooks')
    localStorage.setItem(key,'[]')
    await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key,oldValue:'{broken',newValue:'[]'})))
    expect(host.textContent).not.toContain('Audiobook library unavailable')
    expect(host.textContent).toContain('No saved audiobooks')
    localStorage.setItem(key,JSON.stringify([book]))
    await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key,oldValue:'[]',newValue:JSON.stringify([book])})))
    expect(host.textContent).toContain('Discover audiobook')
    expect(host.querySelector<HTMLAnchorElement>('.discover-owned-card')?.getAttribute('href')).toMatch(/^\/audiobooks\?book=ab-[^&]+&bookProfile=default&bookEpoch=\d+$/)
  }finally{await act(async()=>root.unmount());host.remove()}
})

it('does not expose an unsafe saved feed audiobook in Kids Mode',async()=>{
  const registry=JSON.parse(localStorage.getItem('kinora.profiles.v1')??'[]') as Array<Record<string,unknown>>
  registry[0]!.isKids=true
  localStorage.setItem('kinora.profiles.v1',JSON.stringify(registry))
  const unsafe:FeedAudiobook={...book,title:'Adult horror title'}
  localStorage.setItem(feedAudiobookKey('default'),JSON.stringify([unsafe]))
  const {host,root}=await mount()
  try{
    expect(host.textContent).not.toContain('Adult horror title')
    expect(host.querySelector<HTMLAnchorElement>('.discover-owned-card[href*="book="]')).toBeNull()
  }finally{await act(async()=>root.unmount());host.remove()}
})
