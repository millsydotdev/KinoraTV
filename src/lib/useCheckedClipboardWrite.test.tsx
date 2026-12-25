// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useCheckedClipboardWrite } from './useCheckedClipboardWrite'
import { ProfileProvider } from '../state/profiles'

it('keeps a held copy through an unrelated provider rerender', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const saved = new Map<string, string>()
  for (let i=0;i<localStorage.length;i++) {
    const key=localStorage.key(i)!
    if (key.startsWith('kinora.')) saved.set(key,localStorage.getItem(key)!)
  }
  for(const key of saved.keys())localStorage.removeItem(key)
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([
    {id:'owner',name:'Owner',avatarColor:'#123456',avatarIcon:'user',isKids:false,createdAt:1},
    {id:'guest',name:'Guest',avatarColor:'#234567',avatarIcon:'user',isKids:false,createdAt:2},
  ]))
  localStorage.setItem('kinora.active_profile.v1','owner')
  const descriptor=Object.getOwnPropertyDescriptor(navigator,'clipboard')
  let settle!:()=>void
  const writeText=vi.fn(()=>new Promise<void>(resolve=>{settle=resolve}))
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText}})
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  function Fixture({noise,hint}:{noise:number;hint:string}) {
    const receipt=useCheckedClipboardWrite({text:'exact fixture',scope:'same',enabled:true,ownerHint:hint})
    return <button id="copy" type="button" disabled={!receipt.available || receipt.status==='pending'} onClick={()=>void receipt.copy()}>{receipt.status} {noise}</button>
  }
  function App() {
    const [noise,setNoise]=useState(0)
    const [hint,setHint]=useState('owner')
    return <><button id="noise" onClick={()=>setNoise(n=>n+1)}>Unrelated</button><button id="mismatch" onClick={()=>setHint('guest')}>Wrong owner</button><ProfileProvider><Fixture noise={noise} hint={hint}/></ProfileProvider></>
  }
  try {
    await act(async()=>root.render(<App/>))
    await act(async()=>host.querySelector<HTMLButtonElement>('#copy')!.click())
    expect(host.querySelector('#copy')?.textContent).toContain('pending')
    await act(async()=>host.querySelector<HTMLButtonElement>('#noise')!.click())
    expect(host.querySelector('#copy')?.textContent).toContain('pending')
    await act(async()=>settle())
    expect(host.querySelector('#copy')?.textContent).toContain('copied')
    expect(writeText).toHaveBeenCalledExactlyOnceWith('exact fixture')
    await act(async()=>host.querySelector<HTMLButtonElement>('#copy')!.click())
    expect(host.querySelector('#copy')?.textContent).toContain('pending')
    await act(async()=>host.querySelector<HTMLButtonElement>('#mismatch')!.click())
    expect(host.querySelector<HTMLButtonElement>('#copy')?.disabled).toBe(true)
    await act(async()=>settle())
    expect(host.querySelector('#copy')?.textContent).not.toContain('copied')
    await act(async()=>host.querySelector<HTMLButtonElement>('#copy')!.click())
    expect(writeText).toHaveBeenCalledTimes(2)
  } finally {
    await act(async()=>root.unmount());host.remove()
    if(descriptor)Object.defineProperty(navigator,'clipboard',descriptor);else Reflect.deleteProperty(navigator,'clipboard')
    for(const key of Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!))if(key.startsWith('kinora.'))localStorage.removeItem(key)
    for(const [key,value] of saved)localStorage.setItem(key,value)
    vi.unstubAllGlobals()
  }
})
