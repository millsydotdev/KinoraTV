// @vitest-environment happy-dom
import { act, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ProfileProvider, useProfiles } from '../state/profiles'
import { BackgroundTaskProvider, useBackgroundTasks } from './BackgroundTaskCenter'
import { useTrackedDownloadAdmission } from './useTrackedDownloadAdmission'
import * as native from '../lib/native'

vi.mock('../lib/native',async(importOriginal)=>({...await importOriginal<typeof native>(),startDownload:vi.fn()}))

it('refuses dispatch when the task receipt read synchronously retires the original profile, then admits only the fresh owner',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  const saved=new Map<string,string>()
  for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i)!;if(k.startsWith('kinora.'))saved.set(k,localStorage.getItem(k)!)}
  for(const k of saved.keys())localStorage.removeItem(k)
  localStorage.setItem('kinora.profiles.v1',JSON.stringify([
    {id:'owned',name:'Owner',avatarColor:'#e50914',avatarIcon:'user',isKids:false,createdAt:1},
    {id:'guest',name:'Guest',avatarColor:'#2580cb',avatarIcon:'user',isKids:false,createdAt:2},
  ]))
  localStorage.setItem('kinora.active_profile.v1','owned')
  const url='https://fixture.example/authored.mp4'
  const result:native.DownloadItem={id:'exact-native-transfer',url,title:'Authored fixture',kind:'movie',extension:'mp4',artworkUrl:null,status:'queued',downloadedBytes:0,totalBytes:0,speedBps:0,etaSeconds:null,errorMessage:null,filePath:null,createdAt:1,completedAt:null}
  vi.mocked(native.startDownload).mockResolvedValue(result)
  let request!:ReturnType<typeof useTrackedDownloadAdmission>,switchProfile!:(id:string)=>void,tasks!:ReturnType<typeof useBackgroundTasks>
  let captureView!:()=>()=>boolean
  function Fixture(){
    request=useTrackedDownloadAdmission();switchProfile=useProfiles().switchProfile;tasks=useBackgroundTasks()
    const [view,setView]=useState('A'),current=useRef(view),epoch=useRef(0)
    captureView=()=>{const admitted=epoch.current,owner=current.current;return()=>epoch.current===admitted&&current.current===owner}
    return <select aria-label="Actual caller view" value={view} onChange={event=>{if(current.current!==event.target.value){current.current=event.target.value;epoch.current++}setView(event.target.value)}}><option>A</option><option>B</option></select>
  }
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
  let settleHeld:((value:native.DownloadItem)=>void)|undefined
  try{
    await act(async()=>root.render(<ProfileProvider><BackgroundTaskProvider><Fixture/></BackgroundTaskProvider></ProfileProvider>))
    const old=request,original=localStorage.getItem.bind(localStorage)
    let hit=false
    const spy=vi.spyOn(localStorage,'getItem').mockImplementation(key=>{
      const value=original(key)
      if(!hit&&key.startsWith('kinora.task_receipt.v1.')){hit=true;switchProfile('guest');switchProfile('owned')}
      return value
    })
    try{
      await act(async()=>{await expect(old('provider-file',url,'Authored fixture','movie','mp4')).rejects.toThrow('The originating profile or view changed before this download could be requested.')})
      expect(hit).toBe(true)
    }finally{spy.mockRestore()}
    expect(native.startDownload).not.toHaveBeenCalled()
    expect(tasks.tasks.some(t=>t.status==='completed')).toBe(false)
    await act(async()=>{await expect(old('provider-file',url,'Authored fixture','movie','mp4')).rejects.toThrow('The originating profile or view changed before this download could be requested.')})
    expect(native.startDownload).not.toHaveBeenCalled()
    await act(async()=>{await expect(request('provider-file',url,'Authored fixture','movie','mp4')).resolves.toEqual(result)})
    expect(native.startDownload).toHaveBeenCalledExactlyOnceWith(url,'Authored fixture','movie','mp4')
    expect(tasks.tasks).toEqual(expect.arrayContaining([expect.objectContaining({status:'completed',result:'Download queued. Follow the transfer in Downloads.'})]))
    vi.mocked(native.startDownload).mockImplementationOnce(()=>new Promise(resolve=>{settleHeld=resolve}))
    let held!:Promise<native.DownloadItem|null>
    await act(async()=>{held=request('provider-file',url,'Authored second label','movie','mp4')})
    expect(native.startDownload).toHaveBeenCalledTimes(2)
    await act(async()=>switchProfile('guest'))
    await act(async()=>{await expect(request('provider-file',url,'Other visible owner label',' movie ','.MP4')).rejects.toMatchObject({name:'DownloadAdmissionBusyError'})})
    expect(native.startDownload).toHaveBeenCalledTimes(2)
    await act(async()=>{await expect(request('provider-file',url,'Invalid alias','movie','. mp4')).rejects.toThrow('Invalid download file extension.')})
    expect(native.startDownload).toHaveBeenCalledTimes(2)
    expect(tasks.activeTasks).toHaveLength(0)
    await act(async()=>{settleHeld!(result);await expect(held).resolves.toEqual(result)})
    await act(async()=>{await expect(request('provider-file',url,'Fresh deliberate request',' movie ','.MP4')).resolves.toEqual(result)})
    expect(native.startDownload).toHaveBeenCalledTimes(3)
    expect(native.startDownload).toHaveBeenLastCalledWith(url,'Fresh deliberate request','movie','mp4')
    expect(tasks.tasks).toEqual(expect.arrayContaining([expect.objectContaining({status:'completed',result:'Download queued. Follow the transfer in Downloads.'})]))
    // A same-profile caller can retire and readmit its displayed item while
    // startTask synchronously reads history, before React commits. Its exact
    // view ticket must deny the native dispatch just as a profile epoch does.
    const oldView=captureView()
    let viewHit=false
    const liveGet=localStorage.getItem.bind(localStorage)
    const viewSpy=vi.spyOn(localStorage,'getItem').mockImplementation(key=>{
      const value=liveGet(key)
      if(!viewHit&&key.startsWith('kinora.task_receipt.v1.')){
        viewHit=true
        const select=host.querySelector('select')!
        for(const value of ['B','A']){select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}))}
      }
      return value
    })
    const beforeView=native.startDownload
    try{
      await act(async()=>{await expect(request('provider-file',url,'Retired view','movie','mp4',undefined,oldView)).rejects.toThrow('The originating profile or view changed before this download could be requested.')})
      expect(viewHit).toBe(true)
      expect(host.querySelector('select')?.value).toBe('A');expect(oldView()).toBe(false)
    }finally{viewSpy.mockRestore()}
    expect(beforeView).toHaveBeenCalledTimes(3)
    expect(tasks.activeTasks).toHaveLength(0)
    expect(tasks.tasks).toEqual(expect.arrayContaining([expect.objectContaining({status:'unconfirmed',result:'The download request was not submitted because its originating view changed.'})]))
    const guestReceipts=Object.keys(localStorage).filter(key=>key.startsWith('kinora.task_receipt.v1.')&&key.endsWith('.guest')).map(key=>JSON.parse(localStorage.getItem(key)!))
    expect(guestReceipts.some(row=>row.status==='running')).toBe(false)
    expect(guestReceipts.some(row=>row.status==='unconfirmed')).toBe(true)
    // More specifically retire the same-profile view inside a profile
    // registry read AFTER the caller predicate just admitted the view and
    // the task receipt really registered. Final reciprocal check refuses it.
    const lastView=captureView(),realSet=localStorage.setItem.bind(localStorage),realGet=localStorage.getItem.bind(localStorage)
    let registered=false,armed=false,lastHit=false
    const setSpy=vi.spyOn(localStorage,'setItem').mockImplementation((key,value)=>{
      realSet(key,value)
      if(key.startsWith('kinora.task_receipt.v1.')&&JSON.parse(value).status==='running')registered=true
    })
    const getSpy=vi.spyOn(localStorage,'getItem').mockImplementation(key=>{
      const value=realGet(key)
      if(armed&&!lastHit&&(key==='kinora.profiles.v1'||key==='kinora.active_profile.v1')){
        lastHit=true
        const select=host.querySelector('select')!
        for(const next of ['B','A']){select.value=next;select.dispatchEvent(new Event('change',{bubbles:true}))}
      }
      return value
    })
    try{
      await act(async()=>{await expect(request('provider-file',url,'Retired in final profile read','movie','mp4',undefined,()=>{if(registered)armed=true;return lastView()})).rejects.toThrow('The originating profile or view changed before this download could be requested.')})
      expect(registered).toBe(true);expect(lastHit).toBe(true);expect(lastView()).toBe(false)
    }finally{setSpy.mockRestore();getSpy.mockRestore()}
    expect(native.startDownload).toHaveBeenCalledTimes(3)
    expect(tasks.activeTasks).toHaveLength(0)
    // A same-url acknowledgement with a wrong or missing native media
    // identity cannot become Done, including a synthetically typed fixture.
    for(const invalid of [{...result,kind:'audio'},{...result,extension:'m4a'},{...result,kind:undefined}]){
      vi.mocked(native.startDownload).mockResolvedValueOnce(invalid as native.DownloadItem)
      await act(async()=>{await expect(request('provider-file',url,'Contradictory receipt','movie','mp4')).rejects.toThrow('Could not confirm that this download started.')})
    }
    expect(tasks.tasks.filter(t=>t.status==='unconfirmed')).toHaveLength(5)
  }finally{
    await act(async()=>{settleHeld?.(result);root.unmount()});host.remove()
    for(const k of Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)!))if(k.startsWith('kinora.'))localStorage.removeItem(k)
    for(const [k,v] of saved)localStorage.setItem(k,v)
    vi.resetAllMocks();vi.unstubAllGlobals()
  }
})
