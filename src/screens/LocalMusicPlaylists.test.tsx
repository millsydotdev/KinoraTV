// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import {expect,it,vi} from 'vitest'
import {ProfileProvider,useProfiles} from '../state/profiles'
import {LocalMusicPlaylists} from './LocalMusicPlaylists'
import {kstreamOrigin,type LocalMusicTrack} from '../lib/native'
import {localMusicPlaylistStorageKey} from '../lib/localMusicPlaylists'

it('refuses stale manual playlist edits and playback, reloads exact foreign order and blocks unknown catalogue and retired owner',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const saved=new Map<string,string>()
  for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i)!;if(key.startsWith('kinora.'))saved.set(key,localStorage.getItem(key)!)}
  for(const key of saved.keys())localStorage.removeItem(key)
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([
    {id:'owner',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
    {id:'guest',name:'Guest',avatarColor:'#2580cb',avatarIcon:'user',isKids:false,createdAt:2}
  ]))
  localStorage.setItem('kinora.active_profile.v1','owner')
  const key=localMusicPlaylistStorageKey('owner'),peerKey=localMusicPlaylistStorageKey('guest')
  const first={id:'la_first',title:'First',artist:'Authored',album:'Record',libraryId:'lib-music',format:'wav',durationSecs:5,trackNumber:1,streamUrl:kstreamOrigin()+'/local/la_first/stream'} satisfies LocalMusicTrack
  const second={...first,id:'la_second',title:'Second',trackNumber:2,streamUrl:kstreamOrigin()+'/local/la_second/stream'} satisfies LocalMusicTrack
  const third={...first,id:'la_third',title:'Third',trackNumber:3,streamUrl:kstreamOrigin()+'/local/la_third/stream'} satisfies LocalMusicTrack
  const tracks=[first,second,third]
  const original=JSON.stringify([{id:'lp_owned',name:'Owned list',trackIds:[first.id,second.id]}])
  const peer=JSON.stringify([{id:'lp_owned',name:'Peer list',trackIds:[second.id,first.id,'la_missing']}])
  localStorage.setItem(key,original)
  localStorage.setItem(peerKey,'[]')
  const playback=vi.fn()
  let switchProfile!:(id:string)=>void
  let profileApi!:ReturnType<typeof useProfiles>
  let ready=true
  function Fixture(){
    const profiles=useProfiles();profileApi=profiles;switchProfile=profiles.switchProfile
    return <LocalMusicPlaylists key={profiles.activeProfile.id} profileId={profiles.activeProfile.id} tracks={tracks} ready={ready} onPlay={playback}/>
  }
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const render=()=>root.render(<ProfileProvider><Fixture/></ProfileProvider>)
  const button=(name:string)=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()===name)!
  const click=async(name:string)=>act(async()=>button(name).click())
  const choose=async()=>act(async()=>{
    const select=[...host.querySelectorAll<HTMLSelectElement>('select')].find(e=>e.previousElementSibling?.textContent==='Your local playlists')!
    select.value='lp_owned';select.dispatchEvent(new Event('change',{bubbles:true}))
  })
  const name=()=>host.querySelector<HTMLInputElement>('input[maxlength="80"]')!
  const rename=async(value:string)=>act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(name(),value)
    name().dispatchEvent(new Event('input',{bubbles:true}))
  })
  try{
    await act(async()=>render());await choose()
    await rename('Draft before profile return')
    await act(async()=>{switchProfile('guest');switchProfile('owner')})
    expect(localStorage.getItem(key)).toBe(original)
    expect(button('Save name').disabled).toBe(true)
    expect(button('Play playlist').disabled).toBe(true)
    expect(host.textContent).toContain('The playlist owner changed.')
    await act(async()=>name().closest('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
    expect(localStorage.getItem(key)).toBe(original)
    expect(playback).not.toHaveBeenCalled()
    await click('Reload saved playlists')
    expect(name().value).toBe('Owned list')
    await rename('Draft before restore')
    await act(async()=>{
      const lease=profileApi.acquireProfileRestoreLease(profileApi.getProfileOwnershipSnapshot())!
      expect(lease).not.toBeNull()
      // The actual restore boundary is observed even when the final bytes
      // return to the exact same preimage and no profile switch occurs.
      localStorage.setItem(key,peer);localStorage.setItem(key,original)
      lease.release()
    })
    expect(button('Save name').disabled).toBe(true)
    expect(button('Play playlist').disabled).toBe(true)
    await act(async()=>name().closest('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
    expect(localStorage.getItem(key)).toBe(original)
    expect(playback).not.toHaveBeenCalled()
    await click('Reload saved playlists')
    expect(name().value).toBe('Owned list')
    // Even same-byte reload must retire the old action closure immediately,
    // before React commits the fresh display.
    await rename('Draft displaced by exact reload')
    const exactRead=localStorage.getItem.bind(localStorage)
    let reloaded=false
    const reloadSpy=vi.spyOn(localStorage,'getItem').mockImplementation(k=>{
      const raw=exactRead(k)
      if(k===key&&!reloaded){reloaded=true;button('Reload saved playlists').click()}
      return raw
    })
    try{await click('Save name');expect(reloaded).toBe(true)}finally{reloadSpy.mockRestore()}
    expect(localStorage.getItem(key)).toBe(original)
    expect(name().value).toBe('Owned list')
    localStorage.setItem(key,peer)
    await click('Play playlist')
    expect(playback).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Saved playlists changed. Reload them before editing or playing.')
    expect(localStorage.getItem(key)).toBe(peer)
    expect(button('Play playlist').disabled).toBe(true)
    await click('Reload saved playlists')
    expect(name().value).toBe('Peer list')
    expect(host.textContent).toContain('Unavailable track')
    await click('Play playlist')
    expect(playback).toHaveBeenCalledExactlyOnceWith([second,first])
    await rename('A stale edit')
    localStorage.setItem(key,original)
    await click('Save name')
    expect(localStorage.getItem(key)).toBe(original)
    expect(host.textContent).toContain('Saved playlists changed')
    await click('Reload saved playlists')
    ready=false;await act(async()=>render())
    expect(button('Play playlist').disabled).toBe(true)
    expect(host.textContent).toContain('Local music availability could not be verified.')
    ready=true;await act(async()=>render())
    const real=localStorage.getItem.bind(localStorage)
    let reentered=false
    const spy=vi.spyOn(localStorage,'getItem').mockImplementation(k=>{
      const raw=real(k)
      if(k===key&&!reentered){reentered=true;switchProfile('guest');switchProfile('owner')}
      return raw
    })
    try{await click('Play playlist');expect(reentered).toBe(true)}finally{spy.mockRestore()}
    expect(playback).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(key)).toBe(original)
    expect(localStorage.getItem(peerKey)).toBe('[]')
    await click('Reload saved playlists');await choose()
    await click('Play playlist')
    expect(playback).toHaveBeenLastCalledWith([first,second])
    // Availability may retire inside a storage-bearing ownership check, after
    // the original Add track click. The prewrite gate must still refuse it.
    await act(async()=>{
      const candidate=[...host.querySelectorAll<HTMLSelectElement>('select')].find(e=>e.previousElementSibling?.textContent==='Track to add')!
      candidate.value=third.id;candidate.dispatchEvent(new Event('change',{bubbles:true}))
    })
    expect(button('Add track').disabled).toBe(false)
    let retiredCatalogue=false
    const catalogueSpy=vi.spyOn(localStorage,'getItem').mockImplementation(k=>{
      const raw=real(k)
      if(k===key&&!retiredCatalogue){retiredCatalogue=true;ready=false;flushSync(()=>render())}
      return raw
    })
    try{await click('Add track');expect(retiredCatalogue).toBe(true)}finally{catalogueSpy.mockRestore()}
    expect(localStorage.getItem(key)).toBe(original)
    expect(button('Add track').disabled).toBe(true)
    expect(host.textContent).not.toContain('Track added.')
  }finally{
    await act(async()=>root.unmount());host.remove()
    for(const key of Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!))if(key.startsWith('kinora.'))localStorage.removeItem(key)
    for(const [key,value] of saved)localStorage.setItem(key,value)
    vi.unstubAllGlobals()
  }
})
