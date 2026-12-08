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
  const controllerRef = useRef<VoiceRecognitionController | null>(null)

  useEffect(() => {
    const isSupp = isVoiceSupported()
    setSupported(isSupp)
    if (isSupp) {
      const ctrl = new VoiceRecognitionController(voiceAndAgentManager.getConfig().voiceLanguage)
      controllerRef.current = ctrl
      const unsub = ctrl.subscribe((newState, newTranscript) => {
        setState(newState)
        setTranscript(newTranscript)

        if (newState === 'idle' && newTranscript.trim()) {
          const action = parseVoiceIntent(newTranscript)
          const handled = executeVoiceAction(action, navigate, {
            onSearch: onSearchQuery,
            onTuneChannel,
            onNextEpisode,
          })
          setNotice(handled
            ? `Recognised: "${newTranscript}"`
            : action.type === 'playback' && action.command === 'fullscreen'
              ? 'Voice cannot change fullscreen. Use the player fullscreen control.'
              : 'That voice command is not available.')
          setTimeout(() => setNotice(null), 3000)
        } else if (newState === 'error') {
          setNotice('Voice recognition failed or microphone was blocked.')
          setTimeout(() => setNotice(null), 3000)
        }
      })
      return () => {
        unsub()
        ctrl.stop()
      }
    }
  }, [navigate, onSearchQuery, onTuneChannel, onNextEpisode])

  const toggleListening = useCallback(() => {
    if (!supported) {
      setNotice('Voice search is not supported by your browser or platform.')
      setTimeout(() => setNotice(null), 3000)
      return
    }
    if (!voiceAndAgentManager.getConfig().microphoneEnabled) {
      setNotice('Enable microphone access in Settings before using voice search.')
      return
    }

    const ctrl = controllerRef.current
    if (!ctrl) return

    if (state === 'listening') {
      ctrl.stop()
    } else {
      setNotice(null)
      ctrl.start()
    }
  }, [supported, state])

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
