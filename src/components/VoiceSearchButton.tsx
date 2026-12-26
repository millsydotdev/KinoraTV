/**
 * Interactive microphone voice search button for Kinora search interfaces.
 * Provides voice feedback, speech transcription HUD, and intent dispatch.
 * Strictly adheres to project typography standards: zero em-dashes.
 */

import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon } from './Icon'
import { voiceAndAgentManager } from '../lib/voiceAndAgent'
import {
  isVoiceSupported,
  VoiceRecognitionController,
  parseVoiceIntent,
  executeVoiceAction,
  type VoiceState,
} from '../lib/voiceCommand'
import './VoiceSearchButton.css'

export interface VoiceSearchButtonProps {
  onSearchQuery?: (query: string) => void
  onTuneChannel?: (query: string, channelNumber?: number) => void
  onNextEpisode?: () => boolean
  className?: string
}

export function VoiceSearchButton({
  onSearchQuery,
  onTuneChannel,
  onNextEpisode,
  className = '',
}: VoiceSearchButtonProps) {
  const navigate = useNavigate()
  const [supported, setSupported] = useState(false)
  const [state, setState] = useState<VoiceState>('idle')
  const [transcript, setTranscript] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const held=useRef<{controller:VoiceRecognitionController;cancel:()=>void;stopping:boolean}|null>(null)
  const timer=useRef<ReturnType<typeof setTimeout>|null>(null)
  const showNotice=(message:string)=>{
    if(timer.current!==null)clearTimeout(timer.current)
    setNotice(message);timer.current=setTimeout(()=>setNotice(null),3000)
  }
  useEffect(()=>{
    const support=isVoiceSupported();setSupported(support)
    if(support)new VoiceRecognitionController(voiceAndAgentManager.getConfig().voiceLanguage)
    let policy=voiceAndAgentManager.getPolicyGeneration()
    const unsubscribe=voiceAndAgentManager.subscribe(()=>{
      const next=voiceAndAgentManager.getPolicyGeneration()
      if(next!==policy){policy=next;if(!held.current){setTranscript('');setNotice(null)}}
    })
    return()=>{unsubscribe();held.current?.cancel();if(timer.current!==null)clearTimeout(timer.current)}
  },[navigate,onSearchQuery,onTuneChannel,onNextEpisode])
  const toggleListening=useCallback(()=>{
    if(!supported){showNotice('Voice search is not supported by your browser or platform.');return}
    if(held.current){
      const capture=held.current
      if(capture.stopping||capture.controller.getState()!=='listening')capture.cancel()
      else{capture.stopping=true;capture.controller.stop()}
      return
    }
    const ctrl=new VoiceRecognitionController(voiceAndAgentManager.getConfig().voiceLanguage)
    let unsubscribe=()=>{},release=()=>{}
    const cancel=()=>{
      if(held.current?.controller===ctrl)held.current=null
      unsubscribe();release();ctrl.cancel();setState('idle');setTranscript('');setNotice(null)
    }
    const grant=voiceAndAgentManager.beginMicCapture(cancel)
    if(!grant){showNotice('Enable microphone access in Settings before using voice search.');return}
    release=grant.release;held.current={controller:ctrl,cancel,stopping:false}
    unsubscribe=ctrl.subscribe((next,text)=>{
      if(held.current?.controller!==ctrl||!grant.current()){cancel();return}
      setState(next);setTranscript(text)
      if(next==='idle'||next==='error'){
        held.current=null;unsubscribe();release()
        if(next==='idle'&&text.trim()&&grant.current()){
          const action=parseVoiceIntent(text)
          const handled=executeVoiceAction(action,navigate,{onSearch:onSearchQuery,onTuneChannel,onNextEpisode})
          showNotice(handled?`Recognised: "${text}"`:action.type==='playback'&&action.command==='fullscreen'
            ?'Voice cannot change fullscreen. Use the player fullscreen control.':'That voice command is not available.')
        }else if(next==='error')showNotice('Voice recognition failed or microphone was blocked.')
      }
    })
    setNotice(null)
    if(!grant.current()||!ctrl.start())cancel()
  },[supported,navigate,onSearchQuery,onTuneChannel,onNextEpisode])

  return (
    <div className={`voice-btn-wrap ${className}`}>
      <button
        type="button"
        className={`voice-search-btn ${state === 'listening' ? 'listening' : ''}`}
        onClick={toggleListening}
        title={
          !supported
            ? 'Voice search unavailable'
            : state === 'listening'
            ? 'Listening... Click to stop'
            : 'Search with voice (Click to speak)'
        }
        aria-label="Search by voice"
      >
        <Icon name="mic" size={16} />
      </button>

      {state === 'listening' && (
        <div className="voice-hud material-surface" data-material-surface="microphone" role="status" aria-live="polite">
          <div className="voice-hud-title">
            <span className="voice-indicator-dot" />
            <span>Listening...</span>
          </div>
          <div className="voice-transcript">
            {transcript ? `"${transcript}"` : 'Say channel, title, or navigation...'}
          </div>
        </div>
      )}

      {notice && state !== 'listening' && (
        <div className="voice-hud material-surface" data-material-surface="microphone" role="alert">
          <div className="voice-transcript">{notice}</div>
        </div>
      )}
    </div>
  )
}
