// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { NotificationProvider } from '../components/Notifications'
import { StoreProvider } from '../state/store'
import { ProfileProvider } from '../state/profiles'
import { clearProfileRegistryFixture, seedProfileRegistryFixture } from '../state/profileRegistry.fixture'
import { LocalMediaProvider } from '../state/localMedia'
import { publishOwnedStalkerVod, retireOwnedStalkerVod } from '../lib/stalker'
import * as native from '../lib/native'
import type { PlaylistSource } from '../state/playlists'
import { Home } from './Home'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

it('presents a Stalker title poster as an explicit same-title hero fallback even if its decoded image is landscape', async () => {
  localStorage.clear()
  seedProfileRegistryFixture()
  const owner='pl-home-stalker-role', publication=31
  const receipt:native.OwnedStalkerSourceReceipt={
    source:{id:owner,name:'Authored fixture',origin:'url',url:'https://fixture.invalid/c',label:'Stalker Portal',addedAt:1,lastSuccess:2,skipped:0,duplicates:0,channels:[]},
    catalogue:{ownerId:owner,publication,name:'Authored fixture',genres:[],channels:[],vod:[{id:'7',name:'Owned poster only',hasPoster:true,year:'2024',categoryId:null}]},
  }
  const playlist:PlaylistSource={id:owner,name:receipt.source.name,origin:'url',url:null,label:'Stalker Portal',addedAt:1,status:'parsed',stalkerPublication:publication,op:0,lastAttempt:2,lastSuccess:2,channels:[],entries:[],skipped:0,duplicates:0,warnings:[],error:null}
  const bytes='data:image/png;base64,AAAB'
  const fetch=vi.spyOn(native,'loadOwnedStalkerArtwork').mockResolvedValue(bytes)
  const host=document.body.appendChild(document.createElement('div'))
  const root=createRoot(host)
  try {
    await act(async()=>{expect(publishOwnedStalkerVod(receipt)).toBe(true)})
    await act(async()=>root.render(<MemoryRouter><ProfileProvider><StoreProvider initialDemo={false} initialPlaylists={[playlist]}><LocalMediaProvider><NotificationProvider><ToastProvider><Home/></ToastProvider></NotificationProvider></LocalMediaProvider></StoreProvider></ProfileProvider></MemoryRouter>))
    const hero=()=>host.querySelector('.home-hero-cinematic')!
    expect(hero().querySelector('h1')?.textContent).toBe('Owned poster only')
    const image=hero().querySelector<HTMLImageElement>('.home-hero-art-layer img:not(.art-ambient-blur)')!
    expect(image?.getAttribute('src')).toBe(bytes)
    expect(fetch).toHaveBeenCalledWith(owner,publication,'poster','7')
    Object.defineProperties(image,{naturalWidth:{configurable:true,value:1600},naturalHeight:{configurable:true,value:900}})
    await act(async()=>image.dispatchEvent(new Event('load')))
    expect(hero().querySelector('.home-hero-art')?.getAttribute('data-artwork-role')).toBe('source-poster-fallback')
    await act(async()=>retireOwnedStalkerVod(owner))
    expect(hero().querySelector('.home-hero-art-layer img[src="'+bytes+'"]')).toBeNull()
  } finally {
    await act(async()=>root.unmount())
    retireOwnedStalkerVod(owner)
    host.remove(); vi.restoreAllMocks(); clearProfileRegistryFixture(); localStorage.clear()
  }
})
