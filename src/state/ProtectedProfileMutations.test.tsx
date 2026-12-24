// @vitest-environment happy-dom
import {act,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {expect,it,vi} from 'vitest'
import {ProfileProvider,useProfiles} from './profiles'
import {sha256} from '../lib/crypto'

vi.mock('../lib/trakt',()=>({clearTraktTokens:vi.fn(async()=>true)}))
vi.mock('./podcastSubscriptions',()=>({clearPodcastProfile:vi.fn(async()=>true)}))
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
async function run(check:(current:()=>ReturnType<typeof useProfiles>)=>Promise<void>){
  const salt='ab'.repeat(16)
  localStorage.setItem('kinora.parental_pin_secure.v1',JSON.stringify({version:1,salt,hash:sha256(`kinora:${salt}:2468`)}))
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([
    {id:'adult',name:'Adult',avatarColor:'#3b82f6',avatarIcon:'user',isKids:false,createdAt:1},
    {id:'kids',name:'Kids',avatarColor:'#10b981',avatarIcon:'heart',isKids:true,createdAt:2},
  ]))
  localStorage.setItem('kinora.active_profile.v1','kids')
  localStorage.setItem('kinora.library.v2.kids','authored profile data')
  let ctx!:ReturnType<typeof useProfiles>
  function Probe(){const p=useProfiles();useEffect(()=>{ctx=p});return null}
  const host=document.body.appendChild(document.createElement('div')),root=createRoot(host)
  try{
    await act(async()=>root.render(<ProfileProvider><Probe/></ProfileProvider>))
    await check(()=>ctx)
  }finally{await act(async()=>root.unmount());host.remove();localStorage.clear()}
}
it('protected Kids cannot edit current role into an unprotected adult and switch without PIN',async()=>run(async current=>{
  let denied=false
  await act(async()=>{try{current().updateProfile('kids',{isKids:false})}catch{denied=true}})
  await act(async()=>current().switchProfile('adult'))
  expect({denied,active:current().activeProfile.id,requiresPin:current().requiresPinToSwitch('adult'),kids:current().activeProfile.isKids})
    .toEqual({denied:true,active:'kids',requiresPin:true,kids:true})
}))
it('protected active Kids cannot delete itself to fall back into adult without PIN',async()=>run(async current=>{
  let deleted=false
  await act(async()=>{try{deleted=await current().deleteProfile('kids')}catch{deleted=false}})
  expect({deleted,active:current().activeProfile.id,data:localStorage.getItem('kinora.library.v2.kids')})
    .toEqual({deleted:false,active:'kids',data:'authored profile data'})
}))
