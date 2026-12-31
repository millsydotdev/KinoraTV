/**
 * Interactive voice search. The shared owner and platform policy gates both
 * local offline native capture and explicitly consented browser recognition.
 */
import { useState, useLayoutEffect, useMemo, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Icon } from './Icon'
import { voiceAndAgentManager, type SearchSpeechMode } from '../lib/voiceAndAgent'
import { VoiceRecognitionController, parseVoiceIntent, executeVoiceAction, type VoiceState, type VoiceAction } from '../lib/voiceCommand'
import './VoiceSearchButton.css'

export interface VoiceSearchButtonProps {
  onSearchQuery?: (query: string) => void
  onTuneChannel?: (query: string, channelNumber?: number) => void
  onNextEpisode?: () => boolean
  onTypedFallback?: () => void
  className?: string
}
type HeldVoice={token:object;cancel:()=>void;kind:'offline'}|{token:object;cancel:()=>void;kind:'browser';controller:VoiceRecognitionController;stopping:boolean}

export function VoiceSearchButton({onSearchQuery,onTuneChannel,onNextEpisode,onTypedFallback,className=''}:VoiceSearchButtonProps) {
  const navigate=useNavigate(),location=useLocation()
  const view=useMemo(()=>({}),[location.key,location.pathname,location.search])
  const activeView=useRef<object|null>(null)
  // Search's callbacks are fresh on ordinary parent renders. Their latest
  // committed implementation is usable by the same exact route owner.
  const callbacks=useRef({navigate,onSearchQuery,onTuneChannel,onNextEpisode,onTypedFallback})
  useLayoutEffect(()=>{callbacks.current={navigate,onSearchQuery,onTuneChannel,onNextEpisode,onTypedFallback}},[navigate,onSearchQuery,onTuneChannel,onNextEpisode,onTypedFallback])
  const micButton=useRef<HTMLButtonElement>(null)
  const hud=useRef<HTMLDivElement>(null)
  const [mode,setMode]=useState<SearchSpeechMode>(()=>voiceAndAgentManager.getSearchSpeechMode())
  const [state,setState]=useState<VoiceState>('idle')
  const [transcript,setTranscript]=useState('')
  const [notice,setNotice]=useState<string|null>(null)
  const [confirmBrowser,setConfirmBrowser]=useState(false)
  const [reviewText,setReviewText]=useState<string|null>(null)
  const review=useRef<{text:string;action:VoiceAction;current:()=>boolean}|null>(null)
  const consent=useRef<{policy:number;view:object}|null>(null)
  const held=useRef<HeldVoice|null>(null)
  const timer=useRef<ReturnType<typeof setTimeout>|null>(null)
  const showNotice=(message:string)=>{
    if(timer.current!==null)clearTimeout(timer.current)
    setNotice(message);timer.current=setTimeout(()=>setNotice(null),3000)
  }
  const dismissReview=()=>{review.current=null;setReviewText(null)}
  const dismissConsent=()=>{consent.current=null;setConfirmBrowser(false)}
  const focusMic=()=>micButton.current?.focus({preventScroll:true})
  const giveTypedFocus=()=>{if(activeView.current!==view)return;dismissConsent();dismissReview();if(callbacks.current.onTypedFallback)callbacks.current.onTypedFallback();else focusMic()}
  useLayoutEffect(()=>{
    activeView.current=view
    dismissConsent();dismissReview();setState('idle');setTranscript('');setNotice(null)
    const refresh=()=>setMode(voiceAndAgentManager.getSearchSpeechMode())
    refresh()
    // Preserve language initialization of browser recognition. This never
    // starts it, and a Linux runtime never constructs a browser recognizer.
    if(voiceAndAgentManager.getSearchSpeechMode()==='browser')new VoiceRecognitionController(voiceAndAgentManager.getConfig().voiceLanguage)
    let policy=voiceAndAgentManager.getPolicyGeneration()
    const unsubscribe=voiceAndAgentManager.subscribe(()=>{
      refresh()
      const next=voiceAndAgentManager.getPolicyGeneration()
      if(next!==policy){
        policy=next
        const returnFocus=!!hud.current?.contains(document.activeElement)
        dismissConsent();dismissReview()
        if(!held.current){setState('idle');setTranscript('');setNotice(null);if(returnFocus)focusMic()}
      }
    })
    voiceAndAgentManager.refreshSpeechSupport()
    return()=>{
      unsubscribe();consent.current=null;review.current=null
      if(activeView.current===view){activeView.current=null;held.current?.cancel()}
      if(timer.current!==null)clearTimeout(timer.current)
    }
  },[view])
  const executeTranscript=(text:string,action:VoiceAction)=>{
    const latest=callbacks.current
    const handled=executeVoiceAction(action,latest.navigate,{onSearch:latest.onSearchQuery,onTuneChannel:latest.onTuneChannel,onNextEpisode:latest.onNextEpisode})
    showNotice(handled?`Recognised: "${text}"`:action.type==='playback'&&action.command==='fullscreen'
      ?'Voice cannot change fullscreen. Use the player fullscreen control.':'That voice command is not available.')
  }
  const handleTranscript=(text:string,current:()=>boolean)=>{
    const action=parseVoiceIntent(text)
    if(!current())return
    // A search only fills the existing catalogue query. Commands that
    // navigate, tune or control playback need a separate action approval.
    // Fullscreen is explicitly unsupported, so no misleading approval UI.
    if(action.type==='search'||action.type==='unknown'||(action.type==='playback'&&action.command==='fullscreen')){
      executeTranscript(text,action);return
    }
    review.current={text,action,current};setReviewText(text)
  }
  const confirmCommand=()=>{
    const request=review.current
    if(!request||activeView.current!==view||!request.current()||review.current!==request){dismissReview();focusMic();return}
    dismissReview();focusMic()
    if(request.current())executeTranscript(request.text,request.action)
  }
  const startCapture=(kind:'offline'|'browser',expectedPolicy:number)=>{
    // The mode and explicit profile preference are checked at the action, not
    // from a render or a capability probe that may have been retired.
    if(activeView.current!==view||held.current||voiceAndAgentManager.getPolicyGeneration()!==expectedPolicy||voiceAndAgentManager.getSearchSpeechMode()!==kind)return
    if(!voiceAndAgentManager.getConfig().microphoneEnabled){
      showNotice('Enable microphone access in Settings before using voice search.');return
    }
    const token={}
    const controller=kind==='browser'?new VoiceRecognitionController(voiceAndAgentManager.getConfig().voiceLanguage):null
    const provider=kind==='offline'?voiceAndAgentManager.createOfflineSearchProvider():null
    if(kind==='offline'&&!provider){showNotice('Offline voice search is unavailable. Type your search instead.');return}
    let unsubscribe=()=>{},release=()=>{},finished=false
    const cancel=()=>{
      if(finished)return
      finished=true
      const wasCurrent=held.current?.token===token
      if(wasCurrent)held.current=null
      unsubscribe();release();controller?.cancel();provider?.stopListening()
      if(wasCurrent&&activeView.current===view){
        const returnFocus=!!hud.current?.contains(document.activeElement)
        setState('idle');setTranscript('');setNotice(null);if(returnFocus)focusMic()
      }
    }
    if(activeView.current!==view||voiceAndAgentManager.getPolicyGeneration()!==expectedPolicy){controller?.cancel();provider?.stopListening();return}
    const grant=voiceAndAgentManager.beginMicCapture(cancel,expectedPolicy)
    if(!grant){controller?.cancel();provider?.stopListening();showNotice('Enable microphone access in Settings before using voice search.');return}
    release=grant.release
    if(activeView.current!==view||held.current||!grant.current()||activeView.current!==view||held.current){cancel();return}
    held.current=controller?{token,cancel,kind:'browser',controller,stopping:false}:{token,cancel,kind:'offline'}
    const current=()=>activeView.current===view&&!finished&&held.current?.token===token&&grant.current()&&voiceAndAgentManager.getSearchSpeechMode()===kind&&activeView.current===view&&!finished&&held.current?.token===token
    const complete=(text:string|null,error?:string)=>{
      if(!current()){cancel();return}
      const returnFocus=!!hud.current?.contains(document.activeElement)
      finished=true;held.current=null;unsubscribe();release()
      if(activeView.current!==view||!grant.current()||activeView.current!==view){if(activeView.current===view){setState('idle');setTranscript('');setNotice(null);if(returnFocus)focusMic()}return}
      setState(error?'error':'idle');setTranscript(text??'')
      if(returnFocus)focusMic()
      if(error){controller?.cancel();provider?.stopListening();showNotice(error);return}
      if(text?.trim())handleTranscript(text,()=>activeView.current===view&&grant.current()&&activeView.current===view)
      else if(!text?.trim())showNotice('No voice input was captured. Type your search or try again.')
    }
    setNotice(null);setTranscript('')
    if(controller){
      unsubscribe=controller.subscribe((next,text)=>{
        if(!current()){cancel();return}
        setState(next);setTranscript(text)
        if(next==='idle')complete(text)
        else if(next==='error')complete(null,`${controller.getFailureNotice() ?? 'Voice recognition did not complete.'} Type your search or try again.`)
      })
      if(!current()){cancel();return}
      if(!controller.start()&&!finished){cancel();showNotice('Voice recognition could not start. Type your search or try again.')}
    }else if(provider){
      // This is a request only. Native capture and recognition complete as a
      // single bounded receipt; no claim that a microphone already started.
      setState('processing')
      if(!current()){cancel();return}
      void provider.startListening(text=>complete(text),()=>complete(null,'Offline voice recognition could not complete. Check microphone permission or type your search.'),current,cancel)
        .catch(()=>complete(null,'Offline voice recognition could not complete. Type your search or try again.'))
    }
  }
  const toggleListening=()=>{
    if(activeView.current!==view)return
    if(review.current){dismissReview();focusMic();return}
    if(held.current){
      const capture=held.current
      if(capture.kind==='offline'){
        capture.cancel();focusMic();showNotice('Voice input stopped waiting. No command was submitted.');return
      }
      if(capture.stopping||capture.controller.getState()!=='listening'){capture.cancel();focusMic();showNotice('Voice input stopped waiting. No command was submitted.')}
      else{capture.stopping=true;capture.controller.stop()}
      return
    }
    const expectedPolicy=voiceAndAgentManager.getPolicyGeneration()
    const actual=voiceAndAgentManager.getSearchSpeechMode()
    if(actual==='checking'){
      voiceAndAgentManager.refreshSpeechSupport()
      showNotice('Voice search support is not verified yet. Type your search or try again.');return
    }
    if(actual==='unavailable'){
      const supportNotice=voiceAndAgentManager.getSpeechSupportNotice()
      // A known native Android refusal is not an unknown support probe.
      // Reading after refresh would synchronously clear its checked reason.
      if(!supportNotice)voiceAndAgentManager.refreshSpeechSupport()
      showNotice(supportNotice??'Voice search is not supported by your browser or platform. Type your search instead.');return
    }
    if(!voiceAndAgentManager.getConfig().microphoneEnabled){showNotice('Enable microphone access in Settings before using voice search.');return}
    if(actual==='offline'){startCapture('offline',expectedPolicy);return}
    // Browser recognition may use an external platform service. A saved
    // general microphone opt-in does not authorize a silent network capture.
    if(consent.current!==null){dismissConsent();return}
    if(voiceAndAgentManager.getPolicyGeneration()!==expectedPolicy||activeView.current!==view)return
    consent.current={policy:expectedPolicy,view}
    setConfirmBrowser(true);setNotice(null)
  }
  const confirmCapture=()=>{
    const request=consent.current;dismissConsent()
    if(request===null||request.view!==view||activeView.current!==view||request.policy!==voiceAndAgentManager.getPolicyGeneration()||voiceAndAgentManager.getSearchSpeechMode()!=='browser'){
      if(activeView.current===view){focusMic();showNotice('Voice consent expired. Start a new request or type your search.')}return
    }
    focusMic();startCapture('browser',request.policy)
  }
  const busy=state==='starting'||state==='listening'||state==='processing'
  const dismissLabel = confirmBrowser ? 'Dismiss browser voice consent' : reviewText !== null ? 'Dismiss voice command review' : null
  const reviewedAction=review.current?.action
  const reviewDescription=reviewedAction?.type==='navigate'?`Open ${reviewedAction.label}`
    :reviewedAction?.type==='tune_channel'?`Tune channel ${reviewedAction.query}`
    :reviewedAction?.type==='playback'?`Playback: ${reviewedAction.command.replaceAll('_',' ')}`:''
  return <div className={`voice-btn-wrap ${className}`} onKeyDown={e=>{
    if(e.key!=='Escape'||(!review.current&&!consent.current&&!held.current))return
    e.preventDefault();e.stopPropagation();held.current?.cancel();dismissConsent();dismissReview();focusMic()
  }}>
    <span className="sr-only" role="status" aria-live="polite">{reviewText!==null?`Recognised voice command: ${reviewText}. Proposed action: ${reviewDescription}. Review before running it.`:''}</span>
    <button ref={micButton} type="button" className={`voice-search-btn ${busy?'listening':''}`}
      onClick={toggleListening} aria-label={busy ? state === 'listening' ? 'Stop voice input' : 'Cancel voice input' : dismissLabel ?? 'Search by voice'}
      aria-busy={busy} aria-expanded={confirmBrowser||reviewText!==null}
      aria-controls={reviewText!==null?'voice-command-review':confirmBrowser?'voice-browser-consent':undefined}
      title={dismissLabel ?? (mode==='unavailable'?'Voice search unavailable':busy?state==='listening'?'Voice input is listening. Click to stop.':state==='processing'?'Voice input is finishing. Click to cancel.':'Voice input is starting. Click to cancel.':mode==='offline'?'Search with offline voice':'Search with voice')}>
      <Icon name="mic" size={16}/>
    </button>
    {confirmBrowser&&<div id="voice-browser-consent" ref={hud} className="voice-hud material-surface" data-material-surface="microphone" data-voice-interaction="active" role="group" aria-label="Browser voice recognition consent">
      <p>Browser speech recognition may send microphone audio to your platform recognition service. For this capture only, choose whether to continue or type your search instead.</p>
      <button type="button" className="btn btn-secondary btn-small" onClick={confirmCapture}>Use browser recognition</button>
      <button type="button" className="btn btn-secondary btn-small" onClick={giveTypedFocus}>Use typed search instead</button>
    </div>}
    {reviewText!==null&&<div id="voice-command-review" ref={hud} className="voice-hud material-surface" data-material-surface="microphone" data-voice-interaction="active" role="group" aria-label="Review voice command">
      <p>Recognised voice command. Review before running it:</p>
      <div className="voice-transcript">{reviewText}</div>
      <p>{reviewDescription}</p>
      <button type="button" className="btn btn-secondary btn-small" onClick={confirmCommand}>Run voice command</button>
      <button type="button" className="btn btn-secondary btn-small" onClick={()=>{dismissReview();focusMic()}}>Cancel voice command</button>
      <button type="button" className="btn btn-secondary btn-small" onClick={giveTypedFocus}>Use typed search instead</button>
    </div>}
    {busy&&<div ref={hud} className="voice-hud material-surface" data-material-surface="microphone" data-voice-interaction="active" role="status" aria-live="polite">
      <div className="voice-hud-title"><span className="voice-indicator-dot"/><span>{state==='starting'?'Browser voice capture requested…':state==='processing'?(held.current?.kind==='offline'?'Offline voice capture requested…':'Waiting for final voice recognition…'):'Listening...'}</span></div>
      <div className="voice-transcript">{transcript?`"${transcript}"`:'Say channel, title, or navigation...'}</div>
      <button type="button" className="btn btn-secondary btn-small" onClick={()=>{held.current?.cancel();focusMic();showNotice('Voice input stopped waiting. No command was submitted.')}}>Cancel voice input</button>
    </div>}
    {notice&&!busy&&<div className="voice-hud material-surface" data-material-surface="microphone" role="alert"><div className="voice-transcript">{notice}</div></div>}
  </div>
}
