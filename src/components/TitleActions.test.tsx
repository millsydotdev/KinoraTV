// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import type { Movie } from '../data/types'
import type { DownloadItem } from '../lib/native'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { BackgroundTaskProvider, useBackgroundTasks } from './BackgroundTaskCenter'
import { TitleActions } from './TitleActions'

const { startDownload, toast }=vi.hoisted(()=>({startDownload:vi.fn(),toast:vi.fn()}))
vi.mock('../lib/native',async original=>({...await original<typeof import('../lib/native')>(),startDownload}))
vi.mock('../state/store',()=>({useStore:()=>({
  library:{progress:{},watchlist:[],favourites:[]},prefs:{showMediaRatings:false},
})}))
vi.mock('./Toast',()=>({useToast:()=>toast}))
vi.mock('./CollectionDialog',()=>({CollectionDialog:()=>null}))
vi.mock('./ShareModal',()=>({ShareModal:()=>null}))
vi.mock('./RatingControls',()=>({RatingControls:()=>null}))
vi.mock('./Icon',()=>({Icon:()=>null}))
vi.mock('./useSavedMembershipAction',()=>({useSavedMembershipAction:()=>({isPending:()=>false,change:vi.fn()})}))

const movie=(id:string,title:string):Movie=>({kind:'movie',id,title,year:2025,runtime:90,genres:[],tagline:'',synopsis:'',art:'',
  focus:50,added:'2026-01-01',audio:[],subtitles:[],streamUrl:'https://fixture.example/'+id+'.mp4',downloadPermission:'allowed'})
const a=movie('first','Owner A title'),b=movie('second','Owner B title')
const receipt=(url:string,id:string,status:DownloadItem['status']):DownloadItem=>({id,url,title:'Authored result',kind:'movie',extension:'mp4',artworkUrl:null,status,
  downloadedBytes:status==='completed'?10:0,totalBytes:10,speedBps:0,etaSeconds:null,errorMessage:null,filePath:null,createdAt:1,completedAt:status==='completed'?2:null})

it('keeps actual title download acknowledgements, busy state and toast actions with the exact profile and route view',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const saved=new Map<string,string>()
  for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i)!;if(key.startsWith('kinora.'))saved.set(key,localStorage.getItem(key)!)}
  for(const key of saved.keys())localStorage.removeItem(key)
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([
    {id:'default',name:'Owner A',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
    {id:'guest',name:'Owner B',avatarColor:'#2580cb',avatarIcon:'user',isKids:false,createdAt:2},
  ]))
  localStorage.setItem('kinora.active_profile.v1','default')
  toast.mockReset();startDownload.mockReset()
  type Held={url:string;resolve:(item:DownloadItem|null)=>void;reject:(error:Error)=>void}
  const held:Held[]=[]
  startDownload.mockImplementation((url:string)=>new Promise<DownloadItem|null>((resolve,reject)=>held.push({url,resolve,reject})))
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  let api!:ReturnType<typeof useBackgroundTasks>
  let select!:(title:Movie)=>void,switchProfile!:(id:string)=>void,navigate!:(path:string)=>void
  const opened=vi.fn()
  window.addEventListener('kinora:open-downloads',opened)
  function Fixture(){
    const [title,setTitle]=useState(a);select=setTitle
    switchProfile=useProfiles().switchProfile;navigate=useNavigate();api=useBackgroundTasks()
    return <TitleActions title={title}/>
  }
  const download=()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(node=>node.getAttribute('aria-label')?.startsWith('Download '))!
  const click=()=>act(async()=>download().click())
  try{
    await act(async()=>root.render(<MemoryRouter initialEntries={['/movies/first']}><ProfileProvider><BackgroundTaskProvider><Fixture/></BackgroundTaskProvider></ProfileProvider></MemoryRouter>))
    await click()
    expect(download().getAttribute('aria-busy')).toBe('true')
    expect(host.textContent).toContain('Requesting download')
    expect(held).toHaveLength(1)
    await act(async()=>{switchProfile('guest');select(b);navigate('/movies/second')})
    expect(download().disabled).toBe(false)
    await click();expect(held).toHaveLength(2)
    await act(async()=>{switchProfile('default');select(a);navigate('/movies/first')})
    expect(download().disabled).toBe(false)
    await click();expect(held).toHaveLength(2)
    expect(toast).toHaveBeenCalledExactlyOnceWith('An equivalent download request is still being submitted. Wait for it to finish and check Downloads before retrying.')
    expect(download().disabled).toBe(false)
    expect(api.activeTasks).toHaveLength(0)
    await act(async()=>held[0]!.resolve(receipt(held[0]!.url,'old-A','queued')))
    await act(async()=>held[1]!.reject(Error('private B error')))
    expect(toast).toHaveBeenCalledTimes(1)
    toast.mockClear()
    await click();expect(held).toHaveLength(3)
    expect(download().disabled).toBe(true)
    expect(download().getAttribute('aria-busy')).toBe('true')
    expect(api.activeTasks).toHaveLength(1)
    await act(async()=>held[2]!.resolve(receipt(held[2]!.url,'current-A','queued')))
    expect(download().disabled).toBe(false)
    expect(toast).toHaveBeenCalledExactlyOnceWith('Download queued: Owner A title',expect.objectContaining({label:'View Downloads',run:expect.any(Function)}))
    expect(api.activeTasks).toHaveLength(0)
    const action=toast.mock.calls[0]?.[1]?.run
    await act(async()=>action())
    expect(opened).toHaveBeenCalledOnce()
    await act(async()=>navigate('/movies/first?other=route'))
    await act(async()=>action())
    expect(opened).toHaveBeenCalledOnce()
    await click()
    await act(async()=>held[3]!.resolve(receipt(held[3]!.url,'completed-A','completed')))
    expect(toast).toHaveBeenLastCalledWith('Download complete: Owner A title',expect.objectContaining({label:'View Downloads'}))
    expect(startDownload.mock.calls.map(call=>call[0])).toEqual([a.streamUrl,b.streamUrl,a.streamUrl,a.streamUrl])
  }finally{
    window.removeEventListener('kinora:open-downloads',opened)
    await act(async()=>{for(const row of held)row.resolve(null);root.unmount()});host.remove()
    for(const key of Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!))if(key.startsWith('kinora.'))localStorage.removeItem(key)
    for(const [k,v] of saved)localStorage.setItem(k,v)
    vi.unstubAllGlobals()
  }
})
