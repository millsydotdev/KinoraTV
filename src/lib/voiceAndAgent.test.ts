// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  WebSpeechVoiceProvider, LinuxSpeechVoiceProvider,
  AI_VOICE_CONFIG_STORAGE_KEY,
  loadAiVoiceConfig,
  parseNaturalLanguageIntent,
  executeAgentIntent,
  validateProviderIntent,
  externalAgentEndpointIssue,
  externalAgentTransportIssue,
  voiceAndAgentManager, VoiceAndAgentManager, aiVoiceConfigStorageKey, DEFAULT_AI_VOICE_CONFIG, readAiVoiceConfigForBackup,
} from './voiceAndAgent'
import { registerCommandHandler } from './commands'
import { kinoraCapabilities } from './capabilities'
import * as native from './native'

describe('voiceAndAgent natural language parser', () => {
  it('parses playback commands accurately', () => {
    expect(parseNaturalLanguageIntent('play')).toEqual({ type: 'playback', action: 'play' })
    expect(parseNaturalLanguageIntent('pause')).toEqual({ type: 'playback', action: 'pause' })
    expect(parseNaturalLanguageIntent('toggle play')).toEqual({ type: 'playback', action: 'toggle' })
    expect(parseNaturalLanguageIntent('mute')).toEqual({ type: 'playback', action: 'mute' })
    expect(parseNaturalLanguageIntent('unmute')).toEqual({ type: 'playback', action: 'unmute' })
    expect(parseNaturalLanguageIntent('toggle mute')).toEqual({ type: 'playback', action: 'toggle_mute' })
    expect(parseNaturalLanguageIntent('volume up')).toEqual({ type: 'playback', action: 'volume', value: 10 })
    expect(parseNaturalLanguageIntent('volume down')).toEqual({ type: 'playback', action: 'volume', value: -10 })
    expect(parseNaturalLanguageIntent('skip forward 30 seconds')).toEqual({ type: 'playback', action: 'step_forward', value: 30 })
    expect(parseNaturalLanguageIntent('rewind 10 seconds')).toEqual({ type: 'playback', action: 'step_back', value: 10 })
  })

  it('parses channel tuning commands with numbers and names', () => {
    expect(parseNaturalLanguageIntent('tune to channel 101')).toEqual({
      type: 'tune',
      channelNumber: 101,
    })
    expect(parseNaturalLanguageIntent('switch to BBC One')).toEqual({
      type: 'tune',
      channelName: 'bbc one',
    })
    expect(parseNaturalLanguageIntent('watch Sky News')).toEqual({
      type: 'tune',
      channelName: 'sky news',
    })
  })

  it('parses navigation commands to known screens', () => {
    expect(parseNaturalLanguageIntent('go home')).toEqual({ type: 'navigate', destination: 'home' })
    expect(parseNaturalLanguageIntent('open guide')).toEqual({ type: 'navigate', destination: 'livetv' })
    expect(parseNaturalLanguageIntent('browse movies')).toEqual({ type: 'navigate', destination: 'movies' })
    expect(parseNaturalLanguageIntent('browse series')).toEqual({ type: 'navigate', destination: 'series' })
    expect(parseNaturalLanguageIntent('open settings')).toEqual({ type: 'navigate', destination: 'settings' })
    expect(parseNaturalLanguageIntent('open library')).toEqual({ type: 'navigate', destination: 'library' })
  })

  it('parses media search queries', () => {
    expect(parseNaturalLanguageIntent('search for Inception')).toEqual({
      type: 'search',
      query: 'Inception',
    })
    expect(parseNaturalLanguageIntent('find Doctor Who')).toEqual({
      type: 'search',
      query: 'Doctor Who',
    })
    expect(parseNaturalLanguageIntent('search for titles with volume up')).toEqual({
      type: 'search',
      query: 'titles with volume up',
    })
    expect(parseNaturalLanguageIntent('find me stories about pause')).toEqual({
      type: 'search',
      query: 'stories about pause',
    })
  })

  it('parses playback casting and handoff commands', () => {
    expect(parseNaturalLanguageIntent('cast to Living Room TV')).toEqual({
      type: 'handoff',
      targetDeviceId: 'Living Room TV',
    })
    expect(parseNaturalLanguageIntent('play on Bedroom Shield')).toEqual({
      type: 'handoff',
      targetDeviceId: 'Bedroom Shield',
    })
  })

  it('returns null for unrecognized or empty input', () => {
    expect(parseNaturalLanguageIntent('')).toBeNull()
    expect(parseNaturalLanguageIntent('   ')).toBeNull()
    expect(parseNaturalLanguageIntent('random gibberish xyz')).toBeNull()
  })
})

describe('persisted AI voice preferences', () => {
  it('accepts only boolean microphone and spoken-response flags', () => {
    localStorage.setItem(AI_VOICE_CONFIG_STORAGE_KEY, JSON.stringify({ microphoneEnabled: 'false', spokenResponsesEnabled: 1 }))
    expect(loadAiVoiceConfig().microphoneEnabled).toBe(false)
    expect(loadAiVoiceConfig().spokenResponsesEnabled).toBe(false)
    localStorage.setItem(AI_VOICE_CONFIG_STORAGE_KEY, JSON.stringify({...DEFAULT_AI_VOICE_CONFIG,microphoneEnabled:true,spokenResponsesEnabled:false}))
    expect(loadAiVoiceConfig().microphoneEnabled).toBe(true)
    expect(loadAiVoiceConfig().spokenResponsesEnabled).toBe(false)
  })
})

describe('WebSpeechVoiceProvider push-to-talk lifecycle', () => {
  it('cancels a pending microphone permission request before recognition starts', async () => {
    let resolvePermission!: (stream: MediaStream) => void
    const getUserMedia = vi.fn(() => new Promise<MediaStream>((resolve) => { resolvePermission = resolve }))
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
    const constructor = vi.fn()
    Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: constructor })
    const provider = new WebSpeechVoiceProvider()
    const onError = vi.fn()

    const starting = provider.startListening(vi.fn(), onError,()=>true,vi.fn())
    provider.stopListening()
    resolvePermission({ getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream)
    await starting

    expect(constructor).not.toHaveBeenCalled()
    expect(provider.isListening()).toBe(false)
    expect(onError).not.toHaveBeenCalled()
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition
  })

  it('reports recognition ending without a transcript so listening state can reset', async () => {
    class RecognitionStub {
      lang = ''
      continuous = false
      interimResults = false
      onstart: (() => void) | null = null
      onend: (() => void) | null = null
      onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null = null
      onerror: ((event: { error?: string }) => void) | null = null
      start() { this.onstart?.() }
      stop() { this.onend?.() }
    }
    Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: RecognitionStub })
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => ({ getTracks: () => [{ stop: vi.fn() }] }) },
    })
    const provider = new WebSpeechVoiceProvider()
    const onError = vi.fn()
    await provider.startListening(vi.fn(), onError,()=>true,vi.fn())
    ;(provider as unknown as { recognition: RecognitionStub | null }).recognition?.onend?.()

    expect(provider.isListening()).toBe(false)
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'No voice input was captured. Try again.' }))
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition
  })
})

describe('executeAgentIntent capability enforcement', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('enforces capabilities when caller is restricted', async () => {
    const unprivilegedCaller = {
      id: 'dev-guest',
      name: 'Guest Remote',
      capabilities: ['RemoteControl'],
    }

    // Favourites requires ClientSync or AiAgent
    const res = await executeAgentIntent(
      { type: 'favourites', action: 'add', itemRef: 'movie:test' },
      unprivilegedCaller
    )
    expect(res.success).toBe(false)
    expect(res.message).toContain('lacks library modification capability')
  })

  it('allows navigation when caller has RemoteControl or AiAgent', async () => {
    const agentCaller = {
      id: 'agent-jarvis',
      name: 'Local Assistant',
      capabilities: ['AiAgent', 'RemoteControl', 'PlaybackControl'],
    }

    const commandHandler = vi.fn()
    const unregister = registerCommandHandler('navigate', commandHandler)
    const res = await executeAgentIntent({ type: 'navigate', destination: 'settings' }, agentCaller)
    expect(res.success).toBe(true)
    expect(commandHandler).toHaveBeenCalledWith(expect.objectContaining({ payload: { to: '/settings' } }))
    unregister()
  })

  it('dispatches search intent through the command handler', async () => {
    const commandHandler = vi.fn()
    const unregister = registerCommandHandler('searchMedia', commandHandler)
    const res = await executeAgentIntent({ type: 'search', query: 'Cosmos' })
    expect(res.success).toBe(true)
    expect(commandHandler).toHaveBeenCalledWith(expect.objectContaining({ payload: { query: 'Cosmos', mediaKind: undefined } }))
    unregister()
  })

  it('dispatches channel tuning custom event', async () => {
    const tuneSpy = vi.fn()
    window.addEventListener('kinora:tune_channel', tuneSpy)
    const unregisterNav = registerCommandHandler('navigate', () => {})

    const res = await executeAgentIntent({ type: 'tune', channelNumber: 102 })
    expect(res.success).toBe(true)
    expect(tuneSpy).toHaveBeenCalledWith(
      expect.objectContaining({ detail: { channelNumber: 102 } })
    )

    unregisterNav()
    window.removeEventListener('kinora:tune_channel', tuneSpy)
  })
})

describe('voiceAndAgentManager lifecycle and provider security', () => {
  it('defaults to safe StubVoiceProvider with zero microphone permissions', () => {
    expect(voiceAndAgentManager.getProviderName()).toContain('Inactive Local Voice Provider')
    expect(voiceAndAgentManager.isAvailable()).toBe(false)
    expect(voiceAndAgentManager.getIsListening()).toBe(false)
  })

  it('processes natural command and updates state', async () => {
    const unregister = registerCommandHandler('navigate', () => {})
    const res = await voiceAndAgentManager.processNaturalCommand('open guide')
    expect(res.success).toBe(true)
    expect(res.intentType).toBe('navigate')
    expect(voiceAndAgentManager.getLastTranscript()).toBe('open guide')
    expect(voiceAndAgentManager.getLastResult()?.success).toBe(true)
    unregister()
  })

  it('publishes a terminal failure when an agent capability rejects', async () => {
    const unregister = kinoraCapabilities.registerDelegates({ castHandoff: async () => { throw new Error('private failure') } })
    const result = await voiceAndAgentManager.processNaturalCommand('cast to Living Room TV')
    expect(result).toMatchObject({ success: false, intentType: 'handoff', message: 'Playback handoff is not available right now.' })
    expect(voiceAndAgentManager.getLastResult()).toEqual(result)
    unregister()
  })

  it('handles unknown commands cleanly without throwing', async () => {
    const res = await voiceAndAgentManager.processNaturalCommand('make me a cup of tea')
    expect(res.success).toBe(false)
    expect(res.message).toContain('Could not understand command')
  })

  it('refuses every unavailable transport before sending any command, including valid HTTPS and fixed metadata hosts', async () => {
    const original = localStorage.getItem(AI_VOICE_CONFIG_STORAGE_KEY)
    localStorage.setItem(AI_VOICE_CONFIG_STORAGE_KEY, JSON.stringify(DEFAULT_AI_VOICE_CONFIG))
    const manager = new VoiceAndAgentManager()
    const unregister = registerCommandHandler('navigate', () => {})
    const browserSend = vi.fn()
    const metadataSend = vi.spyOn(native, 'postMetadata').mockResolvedValue('{"type":"navigate","destination":"settings"}')
    vi.stubGlobal('fetch', browserSend)
    try {
      for (const endpoint of ['', 'http://127.0.0.1:11434', 'https://', 'https://user:secret@agent.example/v1', 'https://agent.example/v1?token=private'])
        expect(externalAgentEndpointIssue(endpoint)).toBeTruthy()
      expect(externalAgentEndpointIssue('https://ollama.example/v1')).toBeNull()
      expect(externalAgentTransportIssue('none')).toBeNull()
      for (const providerKind of ['local-ollama', 'openai-compatible', 'custom-agent'] as const) {
        expect(externalAgentTransportIssue(providerKind)).toContain('not available in this build')
        for (const providerEndpoint of ['https://agent.example/v1', 'https://api.tvmaze.com', 'http://127.0.0.1:11434']) {
          manager.updateConfig({ providerKind, providerEndpoint, providerModel: 'fixture-model' })
          const result = await manager.processNaturalCommand('make me a cup of tea')
          expect(result).toMatchObject({ success: false, message: expect.stringContaining('No command was sent.') })
          expect(manager.getLastResult()).toEqual(result)
          expect(loadAiVoiceConfig()).toMatchObject({ providerKind, providerEndpoint, providerModel: 'fixture-model' })
          expect(await manager.processNaturalCommand('open guide')).toMatchObject({ success: true, intentType: 'navigate' })
        }
      }
      expect(browserSend).not.toHaveBeenCalled()
      expect(metadataSend).not.toHaveBeenCalled()
    } finally {
      unregister()
      metadataSend.mockRestore()
      vi.unstubAllGlobals()
      if (original === null) localStorage.removeItem(AI_VOICE_CONFIG_STORAGE_KEY)
      else localStorage.setItem(AI_VOICE_CONFIG_STORAGE_KEY, original)
    }
  })

  it('strictly validates structured provider intents', () => {
    expect(validateProviderIntent({ type: 'search', query: 'noir thrillers' })).toEqual({
      type: 'search',
      query: 'noir thrillers',
    })
    expect(validateProviderIntent({ type: 'playback', action: 'pause' })).toEqual({
      type: 'playback',
      action: 'pause',
      value: undefined,
    })
    expect(validateProviderIntent({ type: 'playback', action: 'exec_shell' })).toBeNull()
    expect(validateProviderIntent({ type: 'unknown' })).toBeNull()
    expect(validateProviderIntent(null)).toBeNull()
  })
})


describe('K04 owned consent and delayed reply',()=>{
  const owner=(id:string,current=()=>true,generation=()=>0,kids=false)=>({id,current,generation,kids,
    write:<T,>(action:()=>T,_unavailable:T)=>action()})
  it.each(['none','endpoint','model','consent','profile','profile-return','lock','newer'] as const)
  ('rejects a held owned local result after %s; unavailable AI never sends',async change=>{
    localStorage.clear()
    const manager=new VoiceAndAgentManager()
    let allowed=true,epoch=0
    let releaseOwner=manager.bindOwner(owner('ai-a',()=>allowed,()=>epoch))
    let settle!:(v:Awaited<ReturnType<typeof native.dvrGetRecordings>>)=>void
    const recordings=vi.spyOn(native,'dvrGetRecordings').mockImplementation(()=>new Promise(r=>{settle=r}))
    const fetch=vi.fn()
    const nav=vi.fn(),unregister=registerCommandHandler('navigate',nav),speak=vi.fn()
    vi.stubGlobal('fetch',fetch)
    vi.stubGlobal('speechSynthesis',{speak,cancel:vi.fn()})
    vi.stubGlobal('SpeechSynthesisUtterance',class {lang='';constructor(_text:string){}})
    try{
      manager.updateConfig({providerKind:'openai-compatible',providerEndpoint:'https://example.invalid/v1',spokenResponsesEnabled:true})
      expect(await manager.processNaturalCommand('ambiguous utterance')).toMatchObject({success:false,message:expect.stringContaining('No command was sent.')})
      expect(fetch).not.toHaveBeenCalled()
      const pending=manager.processNaturalCommand('recording status')
      expect(recordings).toHaveBeenCalledOnce()
      switch(change){
        case 'none':manager.updateConfig({providerKind:'none'});break
        case 'endpoint':manager.updateConfig({providerEndpoint:'https://other.invalid/v1'});break
        case 'model':manager.updateConfig({providerModel:'new'});break
        case 'consent':manager.updateConfig({spokenResponsesEnabled:false});break
        case 'profile':releaseOwner();releaseOwner=manager.bindOwner(owner('ai-b'));expect(manager.getConfig()).toEqual(DEFAULT_AI_VOICE_CONFIG);break
        case 'profile-return':releaseOwner();releaseOwner=manager.bindOwner(owner('ai-b'));releaseOwner();releaseOwner=manager.bindOwner(owner('ai-a'));break
        case 'lock':allowed=false;epoch++;window.dispatchEvent(new Event('kinora-profile-restore-boundary'));allowed=true;epoch++;window.dispatchEvent(new Event('kinora-profile-restore-boundary'));break
        case 'newer':await manager.processNaturalCommand('open guide');break
      }
      expect(fetch).not.toHaveBeenCalled()
      settle([])
      expect(await pending).toMatchObject({success:false,message:expect.stringContaining('cancelled')})
      expect(nav).toHaveBeenCalledTimes(change==='newer'?1:0)
      expect(speak).toHaveBeenCalledTimes(change==='newer'?1:0)
      expect(manager.getLastTranscript()).toBe(change==='newer'?'open guide':'')
    }finally{releaseOwner();recordings.mockRestore();unregister();vi.unstubAllGlobals()}
  })
  it('refused write stays disabled, including silent refusal and offline built-in action',async()=>{
    localStorage.clear()
    const manager=new VoiceAndAgentManager(),release=manager.bindOwner(owner('refusal'))
    const storage=localStorage,refusedKey=aiVoiceConfigStorageKey('refusal')
    const set=vi.fn((key:string,value:string)=>{if(key!==refusedKey)storage.setItem(key,value)})
    const descriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:storage.getItem.bind(storage),setItem:set,removeItem:storage.removeItem.bind(storage)}})
    const navigate=vi.fn(),unregister=registerCommandHandler('navigate',navigate)
    try{
      manager.updateConfig({microphoneEnabled:true,spokenResponsesEnabled:true,providerKind:'openai-compatible',providerEndpoint:'https://example.invalid/v1'})
      expect(manager.getConfig()).toEqual(DEFAULT_AI_VOICE_CONFIG)
      expect(manager.getSaveStatus()).toBe('not-saved')
      expect(set).toHaveBeenCalledOnce()
      expect(set.mock.calls[0]?.[0]).toBe(refusedKey)
      expect(storage.getItem(refusedKey)).toBeNull()
      expect(loadAiVoiceConfig('refusal')).toEqual(DEFAULT_AI_VOICE_CONFIG)
      expect(await manager.processNaturalCommand('open guide')).toMatchObject({success:true})
      expect(navigate).toHaveBeenCalledOnce()
    }finally{if(descriptor)Object.defineProperty(globalThis,'localStorage',descriptor);else Reflect.deleteProperty(globalThis,'localStorage');unregister();release()}
  })
  it('keeps legacy global consent unowned and persists only the exact owner across restart',()=>{
    localStorage.clear()
    localStorage.setItem('kinora.ai_voice_config.v1',JSON.stringify({microphoneEnabled:true,spokenResponsesEnabled:true}))
    const a=new VoiceAndAgentManager(),endA=a.bindOwner(owner('ai-a'))
    expect(a.getConfig()).toEqual(DEFAULT_AI_VOICE_CONFIG)
    a.updateConfig({spokenResponsesEnabled:true})
    expect(a.getSaveStatus()).toBe('saved');endA()
    const b=new VoiceAndAgentManager(),endB=b.bindOwner(owner('ai-b'))
    expect(b.getConfig()).toEqual(DEFAULT_AI_VOICE_CONFIG);endB()
    const endAgain=b.bindOwner(owner('ai-a'))
    expect(b.getConfig().spokenResponsesEnabled).toBe(true)
    expect(localStorage.getItem('kinora.ai_voice_config.v1')).toContain('microphoneEnabled')
    endAgain()
  })
  it('revocation retires captured microphone grants before late transcript',()=>{
    localStorage.clear()
    const manager=new VoiceAndAgentManager(),release=manager.bindOwner(owner('mic'))
    manager.updateConfig({microphoneEnabled:true})
    const cancel=vi.fn(),grant=manager.beginMicCapture(cancel)
    expect(grant?.current()).toBe(true)
    manager.updateConfig({microphoneEnabled:false})
    expect(cancel).toHaveBeenCalledOnce();expect(grant?.current()).toBe(false)
    grant?.release();release()
  })
})


describe('K04 strict durable voice receipt and revocation fence',()=>{
  const owner=(id:string)=>({id,kids:false,current:()=>true,generation:()=>0,write:<T,>(fn:()=>T,_fallback:T)=>fn()})
  it('refuses stale unrelated edit without reviving external consent',()=>{
    localStorage.clear()
    const manager=new VoiceAndAgentManager(),release=manager.bindOwner(owner('stale'))
    const key=aiVoiceConfigStorageKey('stale')
    manager.updateConfig({microphoneEnabled:true,spokenResponsesEnabled:true,providerKind:'openai-compatible',providerEndpoint:'https://example.invalid/v1'})
    const revoked=JSON.stringify({...DEFAULT_AI_VOICE_CONFIG,voiceLanguage:'fr-FR'})
    localStorage.setItem(key,revoked)
    manager.updateConfig({voiceLanguage:'de-DE'})
    expect(localStorage.getItem(key)).toBe(revoked)
    expect(manager.getConfig()).toEqual(DEFAULT_AI_VOICE_CONFIG)
    expect(manager.getSaveStatus()).toBe('not-saved')
    manager.updateConfig({voiceLanguage:'de-DE'})
    expect(manager.getSaveStatus()).toBe('saved')
    expect(loadAiVoiceConfig('stale')).toEqual({...DEFAULT_AI_VOICE_CONFIG,voiceLanguage:'de-DE'})
    release()
  })
  it('retains failure fence across restore boundary and same-owner return',()=>{
    localStorage.clear()
    const manager=new VoiceAndAgentManager(),a=owner('fence')
    let release=manager.bindOwner(a)
    manager.updateConfig({microphoneEnabled:true,spokenResponsesEnabled:true,providerKind:'openai-compatible'})
    const key=aiVoiceConfigStorageKey('fence'),raw=localStorage.getItem(key)
    const storage=localStorage,descriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
    const spy=vi.fn((k:string,v:string)=>{if(k!==key)storage.setItem(k,v)})
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:storage.getItem.bind(storage),setItem:spy,removeItem:storage.removeItem.bind(storage)}})
    try{
      manager.updateConfig({microphoneEnabled:false,spokenResponsesEnabled:false,providerKind:'none'})
      expect(manager.getSaveStatus()).toBe('not-saved')
      expect(spy).toHaveBeenCalledOnce()
      expect(spy.mock.calls[0]?.[0]).toBe(key)
      window.dispatchEvent(new Event('kinora-profile-restore-boundary'))
      expect(manager.getConfig()).toEqual(DEFAULT_AI_VOICE_CONFIG)
      release();release=manager.bindOwner(owner('other'));release();release=manager.bindOwner(a)
      expect(manager.getConfig()).toEqual(DEFAULT_AI_VOICE_CONFIG)
      expect(localStorage.getItem(key)).toBe(raw)
    }finally{if(descriptor)Object.defineProperty(globalThis,'localStorage',descriptor);else Reflect.deleteProperty(globalThis,'localStorage')}
    manager.updateConfig({microphoneEnabled:false,spokenResponsesEnabled:false,providerKind:'none'})
    expect(manager.getSaveStatus()).toBe('saved')
    expect(loadAiVoiceConfig('fence')).toEqual(DEFAULT_AI_VOICE_CONFIG)
    release()
  })
  it('rejects malformed, duplicate and escaped-duplicate v2 receipts and refuses backup export',()=>{
    const key=aiVoiceConfigStorageKey('strict'),good=JSON.stringify({...DEFAULT_AI_VOICE_CONFIG,microphoneEnabled:true,spokenResponsesEnabled:true,providerKind:'openai-compatible'})
    for(const raw of ['{"microphoneEnabled":true}',good.replace('"providerKind":"openai-compatible"','"providerKind":12'),
      good.replace('"providerModel":""','"microphoneEnabled":false'),good.replace('"providerModel":""','"microphone\\u0045nabled":true')]){
      localStorage.setItem(key,raw)
      expect(loadAiVoiceConfig('strict')).toEqual(DEFAULT_AI_VOICE_CONFIG)
      expect(readAiVoiceConfigForBackup('strict')).toBeNull()
    }
    localStorage.setItem(key,good)
    expect(loadAiVoiceConfig('strict').microphoneEnabled).toBe(true)
    expect(readAiVoiceConfigForBackup('strict')).toEqual(DEFAULT_AI_VOICE_CONFIG)
    expect(localStorage.getItem(key)).toBe(good)
  })
})


describe('K04 asynchronous microphone admission with a raw peer revocation',()=>{
  const owner=(id:string)=>({id,kids:false,current:()=>true,generation:()=>0,write:<T,>(fn:()=>T,_fallback:T)=>fn()})
  const revoke=(id:string)=>localStorage.setItem(aiVoiceConfigStorageKey(id),JSON.stringify(DEFAULT_AI_VOICE_CONFIG))
  it('rechecks raw consent after held getUserMedia before construction or recognition.start',async()=>{
    localStorage.clear()
    const manager=new VoiceAndAgentManager(),release=manager.bindOwner(owner('web-held'))
    let resolve!: (stream:MediaStream)=>void
    const permission=vi.fn(()=>new Promise<MediaStream>(r=>{resolve=r})),stop=vi.fn(),construct=vi.fn()
    const priorMediaDevices=Object.getOwnPropertyDescriptor(navigator,'mediaDevices')
    const priorRecognition=Object.getOwnPropertyDescriptor(window,'SpeechRecognition')
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:permission}})
    Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:construct})
    try{
      manager.updateConfig({microphoneEnabled:true})
      manager.setProvider(new WebSpeechVoiceProvider())
      const pending=manager.startPushToTalk()
      expect(permission).toHaveBeenCalledOnce()
      revoke('web-held') // same-document raw mutation: no storage or profile event
      resolve({getTracks:()=>[{stop}]} as unknown as MediaStream)
      await pending
      expect(stop).toHaveBeenCalledOnce()
      expect(construct).not.toHaveBeenCalled()
      expect(manager.getIsListening()).toBe(false)
      expect(manager.getConfig().microphoneEnabled).toBe(false)
      expect(manager.getLastTranscript()).toBe('')
    }finally{
      release()
      if(priorMediaDevices)Object.defineProperty(navigator,'mediaDevices',priorMediaDevices)
      else Reflect.deleteProperty(navigator,'mediaDevices')
      if(priorRecognition)Object.defineProperty(window,'SpeechRecognition',priorRecognition)
      else Reflect.deleteProperty(window,'SpeechRecognition')
    }
  })
  it('rechecks a queued Linux capture before actual transcribe invocation',async()=>{
    localStorage.clear()
    let resolve!:(value:string)=>void
    const transcribe=vi.spyOn(native,'transcribeLinuxSpeech').mockImplementation(()=>new Promise(r=>{resolve=r}))
    const a=new VoiceAndAgentManager(),b=new VoiceAndAgentManager()
    const releaseA=a.bindOwner(owner('linux-current')),releaseB=b.bindOwner(owner('linux-queued'))
    try{
      a.updateConfig({microphoneEnabled:true});a.setProvider(new LinuxSpeechVoiceProvider())
      b.updateConfig({microphoneEnabled:true});b.setProvider(new LinuxSpeechVoiceProvider())
      const first=a.startPushToTalk()
      await Promise.resolve();expect(transcribe).toHaveBeenCalledOnce()
      const second=b.startPushToTalk()
      revoke('linux-queued') // no storage event; second is still queued
      resolve('');await first;await second
      expect(transcribe).toHaveBeenCalledOnce()
      expect(b.getIsListening()).toBe(false)
      expect(b.getConfig().microphoneEnabled).toBe(false)
      expect(b.getLastTranscript()).toBe('')
    }finally{releaseA();releaseB();transcribe.mockRestore()}
  })
})
