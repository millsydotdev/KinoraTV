// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ProfileProvider, useProfiles } from './profiles'
import { seedProfileRegistryFixture } from './profileRegistry.fixture'
import { useSubtitleAppearance } from './useSubtitleAppearance'
import { subtitleAppearanceKey } from '../lib/subtitleAppearance'

;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true

it('shares exact same-document receipts and retires old render mutations across durable A to B to A',async()=>{
  localStorage.clear()
  seedProfileRegistryFixture('profile-peer')
  const ownKey=subtitleAppearanceKey('default'),peerKey=subtitleAppearanceKey('profile-peer')
  const peerRaw=JSON.stringify({version:2,color:'#86efac',backgroundOpacity:0.4})
  localStorage.setItem(peerKey,peerRaw)
  let profiles!:ReturnType<typeof useProfiles>
  let first!:ReturnType<typeof useSubtitleAppearance>
  let second!:ReturnType<typeof useSubtitleAppearance>
  function Probe(){
    profiles=useProfiles()
    first=useSubtitleAppearance(profiles.activeProfile.id)
    second=useSubtitleAppearance(profiles.activeProfile.id)
    return null
  }
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host)
  try {
    await act(async()=>root.render(<ProfileProvider><Probe/></ProfileProvider>))
    expect(first.available).toBe(true)
    await act(async()=>expect(first.commit({color:'#fde047'})).toBe(true))
    expect(first.appearance).toEqual({color:'#fde047',backgroundOpacity:0.75})
    expect(second.appearance).toEqual(first.appearance)
    const initialRaw=localStorage.getItem(ownKey)
    const stale=first.commit
    const previous=profiles.getProfileOwnershipSnapshot()!
    await act(async()=>{
      profiles.switchProfile('profile-peer')
      expect(profiles.getProfileOwnershipSnapshot()).toEqual({profileId:'profile-peer',epoch:previous.epoch+1})
      expect(stale({backgroundOpacity:0.1})).toBe(false)
      profiles.switchProfile('default')
      expect(profiles.getProfileOwnershipSnapshot()).toEqual({profileId:'default',epoch:previous.epoch+2})
      expect(stale({backgroundOpacity:0.2})).toBe(false)
    })
    expect(localStorage.getItem(ownKey)).toBe(initialRaw)
    expect(localStorage.getItem(peerKey)).toBe(peerRaw)
    await act(async()=>expect(second.commit({backgroundOpacity:0.6})).toBe(true))
    expect(first.appearance).toEqual({color:'#fde047',backgroundOpacity:0.6})
    const saved=localStorage.getItem(ownKey)
    await act(async()=>profiles.switchProfile('profile-peer'))
    expect(first.appearance).toEqual({color:'#86efac',backgroundOpacity:0.4})
    const write=localStorage.setItem.bind(localStorage)
    const denied=vi.spyOn(localStorage,'setItem').mockImplementation((key,value)=>{
      if(key===peerKey)throw Error('Authored storage refusal')
      write(key,value)
    })
    try{
      await act(async()=>expect(first.commit({color:'#67e8f9'})).toBe(false))
      expect(first.available).toBe(false)
      expect(first.appearance).toEqual({color:'#86efac',backgroundOpacity:0.4})
      expect(first.error).toContain('Could not save subtitle appearance')
      expect(localStorage.getItem(peerKey)).toBe(peerRaw)
    }finally{denied.mockRestore()}
    await act(async()=>first.retry())
    expect(first.available).toBe(true)
    await act(async()=>expect(first.commit({color:'#67e8f9'})).toBe(true))
    expect(second.appearance).toEqual({color:'#67e8f9',backgroundOpacity:0.4})
    expect(localStorage.getItem(ownKey)).toBe(saved)
  } finally {
    await act(async()=>root.unmount())
    host.remove();localStorage.clear()
  }
})
