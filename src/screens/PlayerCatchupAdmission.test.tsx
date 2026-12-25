// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot,type Root} from 'react-dom/client'
import {MemoryRouter,Routes,Route} from 'react-router-dom'
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest'
import {stableCatchupRef} from '../lib/xtreamCatchupIdentity'
import {Player} from './Player'

const mock=vi.hoisted(()=>({
  resolve:vi.fn(),migrate:vi.fn(),stop:vi.fn(),
  profile:{profileId:'default',epoch:1},enabled:true,
}))
vi.mock('../lib/native',async original=>({...await original<typeof import('../lib/native')>(),resolveXtreamCatchupOwner:mock.resolve}))
vi.mock('../state/store',async original=>({...await original<typeof import('../state/store')>(),useStore:()=>({
  xtreamSources:[{id:'xt-owner',enabled:mock.enabled}],isKidsMode:false,migrateCurrentCatchup:mock.migrate,
})}))
vi.mock('../state/profiles',async original=>({...await original<typeof import('../state/profiles')>(),useProfiles:()=>({
  getProfileOwnershipSnapshot:()=>mock.profile,isProfileOwnershipCurrent:()=>true,
})}))
vi.mock('../state/playbackContext',async original=>({...await original<typeof import('../state/playbackContext')>(),useUniversalPlayback:()=>({
  activeStream:null,stopPlayback:mock.stop,
})}))

const publication='a'.repeat(32)
const receipt={sourceId:'xt-owner',streamId:'7',startTimestamp:1700000000,durationMins:60,publication,
  owner:{accountSha256:'b'.repeat(64),channelSha256:'c'.repeat(64)}}
const legacy='catchup:xt:xt-owner:7:1700000000:60:'+publication
let root:Root,el:HTMLDivElement
async function mount(ref:string){
  el=document.createElement('div');document.body.append(el);root=createRoot(el)
  await act(async()=>root.render(<MemoryRouter initialEntries={['/watch/'+encodeURIComponent(ref)]}>
    <Routes><Route path="/watch/:ref" element={<Player/>}/></Routes>
  </MemoryRouter>))
}
const watch=()=>Array.from(el.querySelectorAll('button')).find(b=>b.textContent==='Watch / Resume')!
beforeEach(()=>{mock.resolve.mockReset();mock.migrate.mockReset();mock.stop.mockReset();mock.enabled=true;mock.profile={profileId:'default',epoch:1}})
afterEach(async()=>{if(root)await act(async()=>root.unmount());el?.remove()})
describe('catch-up explicit archive admission',()=>{
  it('does not resolve a cold historic stable deep link or stale publication until explicit Watch',async()=>{
    await mount(stableCatchupRef(receipt))
    expect(mock.resolve).not.toHaveBeenCalled()
    expect(mock.migrate).not.toHaveBeenCalled()
    mock.resolve.mockRejectedValueOnce(new Error('Owner retired'))
    await act(async()=>watch().click())
    expect(mock.resolve).toHaveBeenCalledTimes(1)
    expect(mock.resolve.mock.calls[0]?.[0]).toMatchObject({kind:'owned',owner:receipt.owner})
    expect(el.textContent).toContain('source changed')
    expect(mock.migrate).not.toHaveBeenCalled()
  })
  it('refuses archive playback without a current source or legacy publication',async()=>{
    mock.enabled=false
    await mount(legacy)
    expect(watch()).toBeUndefined()
    expect(mock.resolve).not.toHaveBeenCalled()
  })
  it('explicit current legacy selection obtains proof and retains both records on collision',async()=>{
    await mount(legacy)
    expect(mock.resolve).not.toHaveBeenCalled()
    mock.resolve.mockResolvedValueOnce(receipt)
    mock.migrate.mockReturnValueOnce('collision')
    await act(async()=>watch().click())
    expect(mock.resolve.mock.calls[0]?.[0]).toMatchObject({kind:'legacy',publication})
    expect(mock.migrate).toHaveBeenCalledWith(legacy,receipt)
    expect(el.textContent).toContain('older history and progress are unchanged')
    expect(el.querySelector('a[href*="xt2"]')).not.toBeNull()
  })
})
