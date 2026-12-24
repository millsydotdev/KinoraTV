// @vitest-environment happy-dom
import {act,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {MemoryRouter,Route,Routes,useNavigate,type NavigateFunction} from 'react-router-dom'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {StoreProvider,useStore} from '../state/store'
import {ProfileProvider} from '../state/profiles'
import {seedProfileRegistryFixture} from '../state/profileRegistry.fixture'
import {useUniversalPlayback,type UniversalPlaybackContextValue} from '../state/playbackContext'
import {ToastProvider} from '../components/Toast'
import {Player} from './Player'
import {calibrationOwnerKey,calibrationStorageKey,readCalibration} from '../lib/playerCalibration'

;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
const native=vi.hoisted(()=>({isTauri:vi.fn(()=>false),openStream:vi.fn(async()=>null),closeStream:vi.fn()}))
vi.mock('../lib/native',async importOriginal=>({...await importOriginal<typeof import('../lib/native')>(),...native}))
const host=document.createElement('div')
let root:ReturnType<typeof createRoot>
let playback:UniversalPlaybackContextValue
let store:ReturnType<typeof useStore>
let go:NavigateFunction
function Inspect(){
  const ctx=useUniversalPlayback(), s=useStore(), nav=useNavigate()
  useEffect(()=>{playback=ctx;store=s;go=nav})
  return <Routes><Route path="/watch/:ref" element={<Player/>}/><Route path="*" element={<p>Other route</p>}/></Routes>
}
beforeEach(()=>{
  localStorage.clear()
  seedProfileRegistryFixture()
  localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true,contextualGuidance:false,soundFeedback:false}))
  document.body.append(host);root=createRoot(host)
})
afterEach(async()=>{await act(async()=>root.unmount());host.remove();localStorage.clear()})
const settle=async()=>{for(let i=0;i<4;i++)await act(async()=>{await Promise.resolve()})}
it('keeps sample calibration separate from a retained real decoder and restores owned portable calibration in the same tab',async()=>{
  await act(async()=>root.render(<MemoryRouter initialEntries={['/home']}><ProfileProvider><StoreProvider initialPlaylists={[]} initialDemo><ToastProvider><Inspect/></ToastProvider></StoreProvider></ProfileProvider></MemoryRouter>))
  await settle()
  const ref='movie:authored-docked-owner'
  await act(async()=>playback.playStream({ref,streamUrl:'https://fixture.invalid/owned.webm',title:'Authored docked owner',isLive:false}))
  await settle()
  await act(async()=>{playback.setAudioDelayMs(275);playback.setSubDelaySecs(.5);playback.setPipMode('docked')})
  const original=playback.activeStream
  expect(playback.audioDelayMs).toBe(275);expect(playback.subDelaySecs).toBe(.5)
  await act(async()=>go('/watch/movie%3Aharbour-lights'));await settle()
  expect(playback.activeStream?.ref).toBe(ref)
  expect(playback.audioDelayMs).toBe(275);expect(playback.subDelaySecs).toBe(.5)
  await act(async()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'d',bubbles:true})))
  const diag=host.querySelector('.player-drawer')
  expect(diag?.textContent).toContain('Sample only; no decoder delay applied.')
  expect(diag?.textContent).toContain('0 ms')
  const plus=[...diag!.querySelectorAll('button')].find(b=>b.textContent?.trim()==='+50ms')!
  await act(async()=>plus.click())
  expect(playback.audioDelayMs).toBe(275);expect(playback.subDelaySecs).toBe(.5)
  const remember=diag!.querySelector<HTMLInputElement>('#remember-stream-offsets')!
  await act(async()=>remember.click())
  const sample=calibrationOwnerKey(['sample','movie:harbour-lights',null,null,null])
  expect(readCalibration(localStorage,'default')?.document.offsets[sample]).toEqual({audioDelayMs:50,subDelaySecs:0})
  const firstFeedback=diag!.querySelector('[data-testid="player-calibration-feedback"]')
  expect(firstFeedback?.getAttribute('role')).toBe('status')
  expect(firstFeedback?.textContent).toContain('Saved calibration for this item.')
  const persistedRaw=localStorage.getItem(calibrationStorageKey('default'))
  const originalSet=localStorage.setItem.bind(localStorage)
  let refuse=true
  const denial=vi.spyOn(localStorage,'setItem').mockImplementation((key,value)=>{
    if(refuse&&key===calibrationStorageKey('default'))throw Error('Authored calibration refusal')
    originalSet(key,value)
  })
  const currentPlus=()=>[...host.querySelectorAll<HTMLButtonElement>('.player-drawer button')].find(b=>b.textContent?.trim()==='+50ms')!
  const feedback=()=>host.querySelector('[data-testid="player-calibration-feedback"]')
  try{
    await act(async()=>currentPlus().click())
    expect(feedback()?.getAttribute('role')).toBe('alert')
    expect(feedback()?.textContent).toContain('Could not confirm saving calibration. Displayed calibration is unchanged.')
    expect(host.querySelectorAll('[data-testid="player-calibration-feedback"]')).toHaveLength(1)
    expect(localStorage.getItem(calibrationStorageKey('default'))).toBe(persistedRaw)
    expect(host.querySelector('.ds-toast-stack')?.textContent??'').not.toContain('Could not confirm saving calibration')
    refuse=false
    await act(async()=>currentPlus().click())
    expect(feedback()?.getAttribute('role')).toBe('status')
    expect(feedback()?.textContent).toContain('Saved calibration for this item.')
    expect(feedback()?.textContent).not.toContain('Could not confirm saving calibration')
    expect(host.querySelectorAll('[data-testid="player-calibration-feedback"]')).toHaveLength(1)
    expect(readCalibration(localStorage,'default')?.document.offsets[sample]).toEqual({audioDelayMs:100,subDelaySecs:0})
    expect(host.querySelector('.ds-toast-stack')?.textContent??'').not.toContain('Saved calibration for this item')
    const history=JSON.parse(localStorage.getItem('kinora.notifications.v1')??'[]')
    expect(history.some((n:{message:string;level:string})=>n.message.includes('Could not confirm saving calibration')&&n.level==='error')).toBe(true)
    expect(history.some((n:{message:string;level:string})=>n.message.includes('Saved calibration for this item.')&&n.level==='info')).toBe(true)
  }finally{denial.mockRestore()}
  expect(playback.activeStream?.ref).toBe(original?.ref)
  expect(playback.audioDelayMs).toBe(275);expect(playback.subDelaySecs).toBe(.5)
  await act(async()=>go('/home'));await settle()
  const key=calibrationOwnerKey(['real',ref,null,null,null])
  const doc={version:2,offsets:{[key]:{audioDelayMs:425,subDelaySecs:1}}}
  let result:unknown
  await act(async()=>{result=store.importPortableSettings({streamOffsets:doc})})
  expect(result).toBe('saved')
  expect(JSON.parse(localStorage.getItem(calibrationStorageKey('default'))!)).toEqual(doc)
  expect(playback.activeStream?.ref).toBe(ref)
  expect(playback.audioDelayMs).toBe(425);expect(playback.subDelaySecs).toBe(1)
})
