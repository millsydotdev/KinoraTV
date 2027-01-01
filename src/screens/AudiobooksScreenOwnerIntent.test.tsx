// @vitest-environment happy-dom
import {act,useEffect,useRef,type ReactNode} from 'react'
import {createRoot} from 'react-dom/client'
import {MemoryRouter,useLocation,useSearchParams} from 'react-router-dom'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {ProfileProvider,useProfiles} from '../state/profiles'
import {clearProfileRegistryFixture,seedProfileRegistryFixture} from '../state/profileRegistry.fixture'
import {AudiobooksScreen} from './AudiobooksScreen'

vi.mock('../components/MediaCategoryPage',()=>({MediaCategoryPage:({customBannerHero}:{customBannerHero:ReactNode})=><>{customBannerHero}</>}))
vi.mock('./AudiobookFeedShelf',()=>({AudiobookFeedShelf:({requestedBookId}:{requestedBookId:string|null})=><span data-testid="requested-book">{requestedBookId??'none'}</span>}))
vi.mock('../state/store',()=>({useStore:()=>({setupStatus:'done',setupStep:0,mediaLibrary:{audioQueue:[],mySources:[],playAudio:vi.fn()},isKidsMode:false})}))

let switchProfile:((id:string)=>void)|undefined
function InstallIntent(){
  const profiles=useProfiles();const [,setParams]=useSearchParams();const snapshot=profiles.getProfileOwnershipSnapshot();const installed=useRef(false)
  useEffect(()=>{if(snapshot&&!installed.current){installed.current=true;setParams({book:'ab-'+'b'.repeat(64),bookProfile:snapshot.profileId,bookEpoch:String(snapshot.epoch)},{replace:true})}},[setParams,snapshot?.epoch,snapshot?.profileId])
  switchProfile=profiles.switchProfile
  return <AudiobooksScreen />
}
function LocationProbe(){const location=useLocation();return <output data-testid="route-search">{location.search}</output>}
beforeEach(()=>{localStorage.clear();seedProfileRegistryFixture('peer');vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);switchProfile=undefined})
afterEach(()=>{vi.unstubAllGlobals();localStorage.clear();clearProfileRegistryFixture()})

it('consumes an owner-bound book intent after profile switch without opening the peer copy',async()=>{
  const host=document.body.appendChild(document.createElement('div'));const root=createRoot(host)
  try{
    await act(async()=>root.render(<MemoryRouter initialEntries={['/audiobooks']}><ProfileProvider><LocationProbe/><InstallIntent/></ProfileProvider></MemoryRouter>))
    expect(host.querySelector('[data-testid="requested-book"]')?.textContent).toBe('ab-'+'b'.repeat(64))
    expect(switchProfile).toBeTypeOf('function')
    await act(async()=>switchProfile?.('peer'))
    expect(host.querySelector('[data-testid="requested-book"]')?.textContent).toBe('none')
    expect(host.querySelector('[data-testid="route-search"]')?.textContent).toBe('')
  }finally{await act(async()=>root.unmount());host.remove()}
})
