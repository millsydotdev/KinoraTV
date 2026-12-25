// @vitest-environment happy-dom
import {act,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {describe,it,expect,vi} from 'vitest'
import {MediaServerTitleBackdrop} from './MediaServerTitleBackdrop'
import {TitleArtworkStatus} from './ui'

function Hero({backdropUrl,posterUrl,owner}:{backdropUrl?:string|null;posterUrl?:string|null;owner:string}){
 const [role,setRole]=useState<string>()
 return <header className="detail-hero"><MediaServerTitleBackdrop item={{backdropUrl,posterUrl}} contentId={owner} onArtworkRole={setRole}/>
 <div><h1>Exact title</h1><TitleArtworkStatus role={role}/></div></header>
}

describe('media-server decorative title artwork',()=>{
 it.each(['movie:ms:server:film','series:ms:server:show'])('withholds fake artwork and reports terminal absence for %s',async owner=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  try{
   await act(async()=>root.render(<Hero owner={owner}/>))
   const art=host.querySelector('.detail-media-server-backdrop')!
   expect(art.getAttribute('aria-hidden')).toBe('true')
   expect(art.getAttribute('data-artwork-role')).toBe('artwork-unavailable')
   expect(art.querySelector('img')).toBeNull()
   expect(art.querySelector('.fallback-title')).toBeNull()
   expect(host.querySelector('[aria-label="Artwork status"]')?.textContent).toBe('Artwork unavailable')
   expect(host.querySelectorAll('h1')).toHaveLength(1)
  }finally{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals()}
 })
 it('keeps exact backdrop first, labels only decoded same-title poster, and retires the previous title on owner change',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  const img=()=>host.querySelector<HTMLImageElement>('.detail-media-server-backdrop img:not(.art-ambient-blur)')!
  const role=()=>host.querySelector('.detail-media-server-backdrop')?.getAttribute('data-artwork-role')
  const status=()=>host.querySelector('[aria-label="Artwork status"]')?.textContent
  const decode=async(w:number,h:number)=>{Object.defineProperties(img(),{naturalWidth:{value:w},naturalHeight:{value:h}});await act(async()=>img().dispatchEvent(new Event('load')))}
  try{
   await act(async()=>root.render(<Hero owner="movie:ms:a:raw" backdropUrl="/fixture/owned-wide.png" posterUrl="/fixture/owned-poster.png"/>))
   expect(img().getAttribute('src')).toBe('/fixture/owned-wide.png');expect(role()).toBe('artwork-loading');expect(status()).toBe('Checking artwork')
   await decode(16,9);expect(status()).toBeUndefined();expect(img().getAttribute('src')).toBe('/fixture/owned-wide.png')
   await act(async()=>img().dispatchEvent(new Event('error')))
   expect(img().getAttribute('src')).toBe('/fixture/owned-poster.png');expect(role()).toBe('artwork-loading')
   await decode(6,9);expect(role()).toBe('source-portrait-fallback');expect(status()).toBe("Using this title's poster (backdrop unavailable)")
   expect(img().alt).toBe('')
   await act(async()=>root.render(<Hero owner="series:ms:b:raw"/>))
   expect(img()).toBeNull();expect(role()).toBe('artwork-unavailable');expect(status()).toBe('Artwork unavailable')
  }finally{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals()}
 })
})
