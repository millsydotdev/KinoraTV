// @vitest-environment happy-dom
import {act} from 'react'
import {createRoot,type Root} from 'react-dom/client'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {useAudioTrackArtwork,useVisibleCover} from './audioTrackArtwork'
import type {AudioTrackState} from '../state/mediaLibrary'
import type {LocalMusicTrack,LocalLibrary} from './native'

;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
const state=vi.hoisted(()=>({local:{} as Record<string,unknown>,load:vi.fn()}))
vi.mock('../state/localMedia',()=>({useLocalMedia:()=>state.local}))
vi.mock('./native',async original=>({...await original<typeof import('./native')>(),loadLocalEmbeddedCover:state.load}))
const source=(id:string,digest:string):LocalMusicTrack=>({id,libraryId:'owner',title:'Same track',artist:'Same artist',album:'Same album',trackNumber:1,durationSecs:20,format:'flac',streamUrl:`kstream://localhost/local/${id}/stream`,embeddedCoverSha256:digest})
const a=source('la_123','a'.repeat(64)),b=source('la_456','b'.repeat(64))
const track=(row:LocalMusicTrack):AudioTrackState=>({id:row.id,name:row.title,provider:'Local Music',mediaType:'music',streamUrl:row.streamUrl})
const owner:LocalLibrary={id:'owner',name:'Owned music',mediaType:'music',folders:['/owned/music'],lastScannedAt:null,autoScan:false,scanIntervalHours:24}
describe('local embedded visible-only owner lifecycle',()=>{
 let mount:HTMLDivElement,root:Root
 beforeEach(()=>{
   mount=document.createElement('div');document.body.append(mount);root=createRoot(mount)
   state.load.mockReset()
   state.local={catalogue:{music:[a,b],movies:[],series:[],totalMediaBytes:0},libraries:[owner],catalogueStatus:'ready',catalogueHasReceipt:true,librariesStatus:'ready',catalogueRevision:1}
 })
 afterEach(async()=>{await act(async()=>root.unmount());mount.remove();vi.unstubAllGlobals()})
 function Cover({track:current,visible=true}:{track:AudioTrackState;visible?:boolean}){
   const art=useAudioTrackArtwork(current,visible,'browse')
   return <output>{art.src}</output>
 }
 function Row(){
   const {ref,visible,focused}=useVisibleCover()
   const art=useAudioTrackArtwork(track(a),visible,focused?'focus':'browse')
   return <li><div className="local-music-track-identity"><span ref={ref}/><output>{art.src}</output><button>Focus track</button></div></li>
 }
 it('does not dispatch unavailable viewport rows; actual focus without observer admits and blur retires',async()=>{
   vi.stubGlobal('IntersectionObserver',undefined)
   state.load.mockResolvedValue('data:image/png;base64,owned')
   await act(async()=>root.render(<Row/>))
   expect(state.load).not.toHaveBeenCalled()
   await act(async()=>mount.querySelector('button')!.focus())
   await vi.waitFor(()=>expect(state.load).toHaveBeenCalledWith(a.id,a.embeddedCoverSha256))
   await vi.waitFor(()=>expect(mount.querySelector('output')?.textContent).toContain('owned'))
   await act(async()=>mount.querySelector('button')!.blur())
   expect(mount.querySelector('output')?.textContent).toBe('')
 })
 it('A→B→A after checked generation changes cannot publish retired result, and hidden admission makes no IPC',async()=>{
   const pending:Array<(src:string)=>void>=[]
   state.load.mockImplementation(()=>new Promise<string>(resolve=>pending.push(resolve)))
   await act(async()=>root.render(<Cover track={track(a)} visible={false}/>))
   expect(state.load).not.toHaveBeenCalled()
   await act(async()=>root.render(<Cover track={track(a)}/>))
   await vi.waitFor(()=>expect(pending.length).toBe(1))
   await act(async()=>root.render(<Cover track={track(b)}/>))
   state.local={...state.local,catalogueRevision:2}
   await act(async()=>root.render(<Cover track={track(a)}/>))
   // Only one browse IPC active, old A settles then exact A generation 2 starts;
   // B queued generation 1 was retired before dispatch.
   const resolveStale=pending[0];if(!resolveStale)throw new Error('Old cover request was not observed')
   await act(async()=>resolveStale('data:image/png;base64,stale'))
   await vi.waitFor(()=>expect(pending.length).toBe(2))
   expect(mount.querySelector('output')?.textContent).toBe('')
   const resolveCurrent=pending[1];if(!resolveCurrent)throw new Error('Current cover request was not observed')
   await act(async()=>resolveCurrent('data:image/png;base64,current'))
   await vi.waitFor(()=>expect(mount.querySelector('output')?.textContent).toContain('current'))
   expect(state.load.mock.calls.map(([id])=>id)).toEqual([a.id,a.id])
 })
})
