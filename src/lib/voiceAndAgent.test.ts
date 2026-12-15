// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  WebSpeechVoiceProvider,
  AI_VOICE_CONFIG_STORAGE_KEY,
  loadAiVoiceConfig,
  parseNaturalLanguageIntent,
  executeAgentIntent,
  validateProviderIntent,
  externalAgentEndpointIssue,
  voiceAndAgentManager,
} from './voiceAndAgent'
import { registerCommandHandler } from './commands'
import { kinoraCapabilities } from './capabilities'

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
    localStorage.setItem(AI_VOICE_CONFIG_STORAGE_KEY, JSON.stringify({ microphoneEnabled: true, spokenResponsesEnabled: false }))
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

    const starting = provider.startListening(vi.fn(), onError)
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
    await provider.startListening(vi.fn(), onError)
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

  it('shares endpoint rejection with settings without blocking the built-in commands', async () => {
    const original = voiceAndAgentManager.getConfig()
    const unregister = registerCommandHandler('navigate', () => {})
    const send = vi.fn()
    vi.stubGlobal('fetch', send)
    try {
      for (const endpoint of ['', 'http://127.0.0.1:11434', 'https://', 'https://user:secret@agent.example/v1', 'https://agent.example/v1?token=private']) {
        expect(externalAgentEndpointIssue(endpoint)).toBeTruthy()
        voiceAndAgentManager.updateConfig({ providerKind: 'local-ollama', providerEndpoint: endpoint })
        const result = await voiceAndAgentManager.processNaturalCommand('make me a cup of tea')
        expect(result).toMatchObject({ success: false, message: expect.stringContaining('External provider not used') })
      }
      expect(externalAgentEndpointIssue('https://ollama.example/v1')).toBeNull()
      expect(await voiceAndAgentManager.processNaturalCommand('open guide')).toMatchObject({ success: true, intentType: 'navigate' })
      expect(send).not.toHaveBeenCalled()
    } finally {
      unregister()
      vi.unstubAllGlobals()
      voiceAndAgentManager.updateConfig(original)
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
