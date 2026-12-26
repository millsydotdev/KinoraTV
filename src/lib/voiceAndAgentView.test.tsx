// @vitest-environment happy-dom
import { act, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { voiceAndAgentManager, useVoiceAndAgentControl, aiVoiceConfigStorageKey, DEFAULT_AI_VOICE_CONFIG, WebSpeechVoiceProvider } from './voiceAndAgent'

it('retires a held permission request at the committed control-view layout boundary',async()=>{
  const speech=Object.getOwnPropertyDescriptor(window,'SpeechRecognition')
  const devices=Object.getOwnPropertyDescriptor(navigator,'mediaDevices')
  let resolve!:(stream:MediaStream)=>void
  const start=vi.fn(),stopped=vi.fn(),construct=vi.fn()
  class Recognition { start=start;constructor(){construct()} }
  const permission=vi.fn(()=>new Promise<MediaStream>(r=>{resolve=r}))
  Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:Recognition})
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:permission}})
  const key=aiVoiceConfigStorageKey('voice-view-fixture')
  localStorage.setItem(key,JSON.stringify({...DEFAULT_AI_VOICE_CONFIG,microphoneEnabled:true}))
  const release=voiceAndAgentManager.bindOwner({id:'voice-view-fixture',kids:false,current:()=>true,generation:()=>0,write:action=>action()})
  const host=document.createElement('div');document.body.append(host)
  const root=createRoot(host)
  const observed:boolean[]=[]
  function ControlView(){useVoiceAndAgentControl();return null}
  function NewRoute(){useLayoutEffect(()=>{observed.push(voiceAndAgentManager.getIsListening())},[]);return null}
  try{
    await act(async()=>root.render(<ControlView/>))
    await act(async()=>voiceAndAgentManager.setProvider(new WebSpeechVoiceProvider()))
    await act(async()=>voiceAndAgentManager.startPushToTalk())
    const consent=voiceAndAgentManager.getBrowserCaptureConsent()
    expect(consent).toBeTruthy();expect(permission).not.toHaveBeenCalled()
    let held!:Promise<void>
    await act(async()=>{held=voiceAndAgentManager.startPushToTalk(consent!)})
    expect(permission).toHaveBeenCalledOnce();expect(voiceAndAgentManager.getIsListening()).toBe(true)
    await act(async()=>root.render(<NewRoute/>))
    expect(observed).toEqual([false])
    resolve({getTracks:()=>[{stop:stopped}]} as unknown as MediaStream);await held
    expect(stopped).toHaveBeenCalledOnce();expect(construct).not.toHaveBeenCalled();expect(start).not.toHaveBeenCalled()
    expect(voiceAndAgentManager.getCapturedCommand()).toBeNull()
  }finally{
    await act(async()=>root.unmount());host.remove();release();localStorage.removeItem(key)
    if(speech)Object.defineProperty(window,'SpeechRecognition',speech);else Reflect.deleteProperty(window,'SpeechRecognition')
    if(devices)Object.defineProperty(navigator,'mediaDevices',devices);else Reflect.deleteProperty(navigator,'mediaDevices')
  }
})
