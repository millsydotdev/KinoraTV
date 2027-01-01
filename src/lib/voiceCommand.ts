/**
 * Voice Command and Speech Recognition Subsystem for Kinora.
 * Provides Web Speech API integration, intent recognition (channel zapping,
 * media search, navigation, and playback controls), and UI state tracking.
 * Strictly adheres to project typography standards: zero em-dashes.
 */

import { dispatchKinoraCommand } from './commands'

export type VoiceState = 'idle' | 'starting' | 'listening' | 'processing' | 'unsupported' | 'error'
export const BROWSER_VOICE_START_TIMEOUT_MS=10_000
export const BROWSER_VOICE_TERMINAL_TIMEOUT_MS=20_000
export const BROWSER_VOICE_STOP_TIMEOUT_MS=5_000

export type VoiceAction =
  | { type: 'tune_channel'; query: string; channelNumber?: number }
  | { type: 'search'; query: string }
  | { type: 'navigate'; path: string; label: string }
  | {
      type: 'playback'
      command:
        | 'play'
        | 'pause'
        | 'mute'
        | 'unmute'
        | 'toggle_mute'
        | 'toggle_pip'
        | 'volume_up'
        | 'volume_down'
        | 'fullscreen'
        | 'next_episode'
    }
  | { type: 'unknown'; query: string }

/** Checks whether the current runtime environment supports speech recognition. */
export function isVoiceSupported(): boolean {
  if (typeof window === 'undefined') return false
  const w = window as unknown as {
    SpeechRecognition?: unknown
    webkitSpeechRecognition?: unknown
  }
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition)
}

/** Parses spoken transcript into a structured voice action intent. */
export function parseVoiceIntent(rawTranscript: string): VoiceAction {
  const clean = rawTranscript
    .trim()
    .toLowerCase()
    .replace(/[.,/#!$%^&*;:{}=\-_`~()]/g, '')
    .replace(/\s+/g, ' ')

  if (!clean) {
    return { type: 'unknown', query: '' }
  }

  // 1. Playback controls
  if (clean === 'pause' || clean === 'pause video' || clean === 'pause playback' || clean === 'stop playback') {
    return { type: 'playback', command: 'pause' }
  }
  if (clean === 'play' || clean === 'resume' || clean === 'resume playback' || clean === 'continue watching') {
    return { type: 'playback', command: 'play' }
  }
  if (clean === 'mute' || clean === 'silence') {
    return { type: 'playback', command: 'mute' }
  }
  if (clean === 'unmute') {
    return { type: 'playback', command: 'unmute' }
  }
  if (clean === 'toggle mute') {
    return { type: 'playback', command: 'toggle_mute' }
  }
  if (clean === 'picture in picture' || clean === 'toggle picture in picture' || clean === 'pip') {
    return { type: 'playback', command: 'toggle_pip' }
  }
  if (clean === 'volume up' || clean === 'turn it up' || clean === 'louder') {
    return { type: 'playback', command: 'volume_up' }
  }
  if (clean === 'volume down' || clean === 'turn it down' || clean === 'quieter') {
    return { type: 'playback', command: 'volume_down' }
  }
  if (clean === 'fullscreen' || clean === 'full screen' || clean === 'enter fullscreen') {
    return { type: 'playback', command: 'fullscreen' }
  }
  if (clean === 'next episode' || clean === 'play next episode' || clean === 'watch next episode') {
    return { type: 'playback', command: 'next_episode' }
  }

  // 2. Navigation commands
  if (clean === 'go to home' || clean === 'open home' || clean === 'home screen') {
    return { type: 'navigate', path: '/', label: 'Home' }
  }
  if (
    clean === 'go to live tv' ||
    clean === 'open live tv' ||
    clean === 'open live' ||
    clean === 'open guide' ||
    clean === 'open epg' ||
    clean === 'tv guide'
  ) {
    return { type: 'navigate', path: '/live', label: 'Live TV' }
  }
  if (clean === 'go to movies' || clean === 'open movies' || clean === 'browse movies') {
    return { type: 'navigate', path: '/movies', label: 'Movies' }
  }
  if (clean === 'go to series' || clean === 'open series' || clean === 'open tv shows' || clean === 'browse series') {
    return { type: 'navigate', path: '/series', label: 'Series' }
  }
  if (clean === 'go to library' || clean === 'open library' || clean === 'my library') {
    return { type: 'navigate', path: '/library', label: 'Library' }
  }
  if (clean === 'go to sources' || clean === 'open sources') {
    return { type: 'navigate', path: '/sources', label: 'Sources' }
  }
  if (clean === 'go to settings' || clean === 'open settings') {
    return { type: 'navigate', path: '/settings', label: 'Settings' }
  }
  if (clean === 'go to downloads' || clean === 'open downloads') {
    return { type: 'navigate', path: '/downloads', label: 'Downloads' }
  }

  // 3. Channel zapping & tuning: "tune to channel 101", "channel 5", "tune to bbc one"
  const zapMatch = clean.match(/^(?:tune to|switch to|change to|zap to|go to channel|channel)\s+(.+)$/)
  if (zapMatch && zapMatch[1]) {
    const target = zapMatch[1].trim()
    const num = parseInt(target, 10)
    if (!isNaN(num) && num > 0) {
      return { type: 'tune_channel', query: target, channelNumber: num }
    }
    return { type: 'tune_channel', query: target }
  }

  // 4. Explicit search queries: "search for inception", "find breaking bad"
  const searchMatch = clean.match(/^(?:search for|search|find|look up)\s+(.+)$/)
  if (searchMatch && searchMatch[1]) {
    return { type: 'search', query: searchMatch[1].trim() }
  }

  // 5. Default fallback: treat spoken input as a global search query
  return { type: 'search', query: clean }
}

/** Dispatches a recognised voice action to appropriate Kinora subsystems. */
export function executeVoiceAction(
  action: VoiceAction,
  navigate: (path: string) => void,
  callbacks?: {
    onTuneChannel?: (query: string, num?: number) => void
    onSearch?: (query: string) => void
    onNextEpisode?: () => boolean
  }
): boolean {
  switch (action.type) {
    case 'navigate':
      navigate(action.path)
      return true

    case 'playback':
      if (action.command === 'pause') {
        return dispatchKinoraCommand({ type: 'pausePlayback', payload: {}, source: 'voice' }, { requireHandler: true })
      }
      if (action.command === 'play') {
        return dispatchKinoraCommand({ type: 'resumePlayback', payload: {}, source: 'voice' }, { requireHandler: true })
      }
      if (action.command === 'mute' || action.command === 'unmute') {
        return dispatchKinoraCommand({ type: 'setMuted', payload: { muted: action.command === 'mute' }, source: 'voice' }, { requireHandler: true })
      }
      if (action.command === 'toggle_mute') {
        return dispatchKinoraCommand({ type: 'toggleMute', payload: {}, source: 'voice' }, { requireHandler: true })
      }
      if (action.command === 'toggle_pip') {
        return dispatchKinoraCommand({ type: 'togglePiP', payload: {}, source: 'voice' }, { requireHandler: true })
      }
      if (action.command === 'fullscreen') {
        return false
      }
      if (action.command === 'volume_up') {
        return dispatchKinoraCommand({ type: 'adjustVolume', payload: { delta: 0.1 }, source: 'voice' }, { requireHandler: true })
      }
      if (action.command === 'volume_down') {
        return dispatchKinoraCommand({ type: 'adjustVolume', payload: { delta: -0.1 }, source: 'voice' }, { requireHandler: true })
      }
      if (action.command === 'next_episode') return callbacks?.onNextEpisode?.() ?? false
      return false

    case 'tune_channel':
      if (callbacks?.onTuneChannel) {
        callbacks.onTuneChannel(action.query, action.channelNumber)
        return true
      }
      navigate(`/live?tune=${encodeURIComponent(action.query)}`)
      return true

    case 'search':
      if (callbacks?.onSearch) {
        callbacks.onSearch(action.query)
        return true
      }
      navigate(`/search?q=${encodeURIComponent(action.query)}`)
      return true

    case 'unknown':
    default:
      return false
  }
}

/** Controller owning one actual browser recognition, pending/terminal budget and final transcript. */
export class VoiceRecognitionController {
  private recognition: any = null
  private state: VoiceState = 'idle'
  private listeners = new Set<(state: VoiceState, transcript: string) => void>()
  private failureNotice: string | null = null
  private lastTranscript = ''
  private finalTranscript = ''
  private timer:ReturnType<typeof setTimeout>|null=null

  constructor(lang='en-US'){
    if(typeof window==='undefined'){this.state='unsupported';return}
    const w=window as any
    const SpeechRec=w.SpeechRecognition||w.webkitSpeechRecognition
    if(!SpeechRec){this.state='unsupported';return}
    try{
      const rec=new SpeechRec()
      this.recognition=rec
      rec.lang=lang;rec.continuous=false;rec.interimResults=true
      rec.onstart=()=>{
        if(this.recognition!==rec||this.state!=='starting')return
        this.state='listening'
        this.arm(rec,BROWSER_VOICE_TERMINAL_TIMEOUT_MS)
        this.notify()
      }
      rec.onresult=(event:any)=>{
        if(this.recognition!==rec||(this.state!=='listening'&&this.state!=='processing'))return
        let interim='',final=''
        for(let i=event.resultIndex;i<event.results.length;i++){
          const item=event.results[i]
          if(item.isFinal)final+=item[0].transcript
          else interim+=item[0].transcript
        }
        if(final)this.finalTranscript+=final
        this.lastTranscript=this.finalTranscript+interim
        this.notify()
      }
      rec.onerror=(event: { error?: string } | undefined)=>{if(this.recognition===rec)this.fail(rec,event?.error)}
      rec.onend=()=>{
        if(this.recognition!==rec)return
        // The browser may end before it ever started. Neither that case nor
        // an interim fragment is a terminal recognised command.
        if(this.state==='starting'){this.fail(rec);return}
        if(this.state!=='listening'&&this.state!=='processing')return
        this.detach(rec,false)
        this.state='idle';this.lastTranscript=this.finalTranscript
        this.notify()
      }
    }catch{this.recognition=null;this.state='unsupported'}
  }
  public getState():VoiceState{return this.state}
  public getTranscript():string{return this.lastTranscript}
  public subscribe(cb:(state:VoiceState,transcript:string)=>void):()=>void{
    this.listeners.add(cb);return ()=>this.listeners.delete(cb)
  }
  private notify(){for(const listener of this.listeners)listener(this.state,this.lastTranscript)}
  private clearTimer(){if(this.timer!==null)clearTimeout(this.timer);this.timer=null}
  private arm(rec:any,ms:number){this.clearTimer();this.timer=setTimeout(()=>{if(this.recognition===rec)this.fail(rec)},ms)}
  private detach(rec:any,abort:boolean){
    if(this.recognition!==rec)return
    this.clearTimer();this.recognition=null
    rec.onstart=null;rec.onresult=null;rec.onerror=null;rec.onend=null
    if(abort){try{if(typeof rec.abort==='function')rec.abort();else rec.stop()}catch{/* Already stopped */}}
  }
  public getFailureNotice(): string | null { return this.failureNotice }
  private fail(rec:any, code?:string){
    // Only display documented event categories. Browser diagnostics may
    // contain private device or provider details.
    switch (code) {
      case 'not-allowed': this.failureNotice = 'Voice access was denied. Check browser microphone permission.'; break
      case 'service-not-allowed': this.failureNotice = 'The browser denied the speech service.'; break
      case 'audio-capture': this.failureNotice = 'No microphone input was available.'; break
      case 'network': this.failureNotice = 'The speech service could not be reached.'; break
      case 'no-speech': this.failureNotice = 'No speech was detected.'; break
      default: this.failureNotice = 'Voice recognition did not complete.'
    }
    this.detach(rec,true)
    this.state='error';this.lastTranscript='';this.finalTranscript=''
    this.notify()
  }
  public start():boolean{
    const rec=this.recognition
    if(!rec||this.state!=='idle')return false
    this.lastTranscript='';this.finalTranscript='';this.state='starting'
    this.arm(rec,BROWSER_VOICE_START_TIMEOUT_MS)
    this.notify()
    // A subscriber can retire a pending owner synchronously before start.
    if(this.recognition!==rec||this.state!=='starting')return false
    try{rec.start();return true}catch(error){
      if(this.recognition===rec)this.fail(rec, error instanceof Error && error.name==='NotAllowedError' ? 'not-allowed' : undefined)
      return false
    }
  }
  /** Revocation detaches the actual callbacks before requesting stop. */
  public cancel():void{
    const rec=this.recognition
    if(rec)this.detach(rec,true)
    else this.clearTimer()
    this.failureNotice=null
    this.state='idle';this.lastTranscript='';this.finalTranscript=''
  }
  public stop():void{
    const rec=this.recognition
    if(!rec||this.state!=='listening'){this.cancel();this.notify();return}
    // Stop is a request to finish, not a final transcript. Keep one bounded
    // terminal window; abort if it never arrives.
    this.state='processing';this.arm(rec,BROWSER_VOICE_STOP_TIMEOUT_MS);this.notify()
    if(this.recognition!==rec||this.state!=='processing')return
    try{rec.stop()}catch{if(this.recognition===rec)this.fail(rec)}
  }
}
