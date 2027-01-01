// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom'
import { BROWSER_VOICE_START_TIMEOUT_MS, BROWSER_VOICE_TERMINAL_TIMEOUT_MS, BROWSER_VOICE_STOP_TIMEOUT_MS } from '../lib/voiceCommand'
import { VoiceSearchButton } from './VoiceSearchButton'
import { voiceAndAgentManager } from '../lib/voiceAndAgent'
import { registerCommandHandler } from '../lib/commands'
import * as native from '../lib/native'
import { handleRemoteBack } from '../lib/remoteNav'
import { getTopOverlay } from '../lib/overlayFocus'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('VoiceSearchButton component', () => {
  let root: Root
  let host: HTMLDivElement
  const acceptBrowser=async()=>{
    const confirm=[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Use browser recognition')!
    expect(confirm).toBeDefined()
    await act(async()=>confirm.click())
  }
  const startBrowser=async()=>{
    await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click())
    await acceptBrowser()
  }

  beforeEach(() => {
    voiceAndAgentManager.updateConfig({ microphoneEnabled: false, voiceLanguage: 'en-GB' })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    voiceAndAgentManager.updateConfig({ microphoneEnabled: false, voiceLanguage: 'en-GB' })
  })

  it('renders gracefully in default state', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <VoiceSearchButton />
        </MemoryRouter>
      )
    })

    const btn = host.querySelector('.voice-search-btn')
    expect(btn).toBeTruthy()
    expect(btn?.getAttribute('aria-label')).toBe('Search by voice')
  })

  it('announces the available voice-input action as capture changes state', async () => {
    let recognition: { onstart: (() => void) | null; start: () => void; stop: () => void; abort: () => void } | null = null
    class FakeSpeechRecognition {
      onstart: (() => void) | null = null
      start = () => {}
      stop = () => {}
      abort = () => {}
      constructor() { recognition = this }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: FakeSpeechRecognition, configurable: true })
    voiceAndAgentManager.updateConfig({ microphoneEnabled: true })
    try {
      await act(async () => root.render(<MemoryRouter><VoiceSearchButton /></MemoryRouter>))
      await startBrowser()
      const button = host.querySelector<HTMLButtonElement>('.voice-search-btn')!
      expect(button.getAttribute('aria-label')).toBe('Cancel voice input')
      expect(button.title).toBe('Voice input is starting. Click to cancel.')

      await act(async () => recognition?.onstart?.())
      expect(button.getAttribute('aria-label')).toBe('Stop voice input')
      expect(button.title).toBe('Voice input is listening. Click to stop.')

      await act(async () => button.click())
      expect(button.getAttribute('aria-label')).toBe('Cancel voice input')
      expect(button.title).toBe('Voice input is finishing. Click to cancel.')
      await act(async () => button.click())
      expect(button.getAttribute('aria-label')).toBe('Search by voice')
    } finally { delete (window as any).SpeechRecognition }
  })

  it.each([
    ['not-allowed', 'Check browser microphone permission'],
    ['service-not-allowed', 'The browser denied the speech service'],
    ['audio-capture', 'No microphone input was available'],
    ['network', 'The speech service could not be reached'],
    ['no-speech', 'No speech was detected'],
  ])('announces the consent toggle and a safe recovery for %s', async (error, reason) => {
    const start = vi.fn()
    let recognition!: Fake
    class Fake {
      start = start
      abort = vi.fn()
      onerror: ((event: {error: string; message: string}) => void) | null = null
      constructor() { recognition = this }
    }
    Object.defineProperty(window, 'SpeechRecognition', {value: Fake, configurable: true})
    voiceAndAgentManager.updateConfig({microphoneEnabled: true})
    const onSearch = vi.fn()
    try {
      await act(async () => root.render(<MemoryRouter><VoiceSearchButton onSearchQuery={onSearch}/></MemoryRouter>))
      const mic = host.querySelector<HTMLButtonElement>('.voice-search-btn')!
      await act(async () => mic.click())
      expect(mic.getAttribute('aria-label')).toBe('Dismiss browser voice consent')
      expect(document.getElementById(mic.getAttribute('aria-controls')!)).toBe(host.querySelector('[role="group"]'))
      await act(async () => mic.click())
      expect(host.querySelector('[role="group"]')).toBeNull()
      expect(start).not.toHaveBeenCalled()
      await startBrowser()
      await act(async () => recognition.onerror?.({error, message: 'private platform diagnostic'}))
      const alert = host.querySelector('[role="alert"]')!
      expect(alert.textContent).toContain(reason)
      expect(alert.textContent).toContain('Type your search')
      expect(host.textContent).not.toContain('private platform diagnostic')
      expect(mic.getAttribute('aria-label')).toBe('Search by voice')
      expect(mic.hasAttribute('aria-controls')).toBe(false)
      expect(start).toHaveBeenCalledOnce()
      expect(onSearch).not.toHaveBeenCalled()
    } finally { delete (window as any).SpeechRecognition }
  })

  it('requires Run approval before dispatching a reviewed picture-in-picture command', async () => {
    let recognition: {
      onstart: (() => void) | null
      onresult: ((event: { resultIndex: number; results: Array<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
      onend: (() => void) | null
      start: () => void
      stop: () => void
      abort: () => void
    } | null = null
    class FakeSpeechRecognition {
      onstart: (() => void) | null = null
      onresult: ((event: { resultIndex: number; results: Array<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null = null
      onend: (() => void) | null = null
      start = () => {}
      stop = () => {}
      abort = () => {}
      constructor() { recognition = this }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: FakeSpeechRecognition, configurable: true })
    voiceAndAgentManager.updateConfig({ microphoneEnabled: true })
    const handlePiP = vi.fn()
    const unregister = registerCommandHandler('togglePiP', handlePiP)
    try {
      await act(async () => root.render(<MemoryRouter><VoiceSearchButton /></MemoryRouter>))
      await startBrowser()
      await act(async () => recognition?.onstart?.())
      await act(async () => {
        recognition?.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'picture in picture' } }] })
        recognition?.onend?.()
      })

      const review = host.querySelector('[aria-label="Review voice command"]')!
      expect(review.textContent).toContain('picture in picture')
      expect(review.textContent).toContain('Playback: toggle pip')
      expect(review.textContent).toContain('Run voice command')
      expect(host.querySelector('.voice-search-btn')?.getAttribute('aria-label')).toBe('Dismiss voice command review')
      expect(handlePiP).not.toHaveBeenCalled()

      const run = [...review.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Run voice command')!
      await act(async () => run.click())
      expect(handlePiP).toHaveBeenCalledOnce()
      const dispatchedCall = handlePiP.mock.calls[0]
      expect(dispatchedCall).toBeDefined()
      expect(dispatchedCall?.[0]).toMatchObject({ type: 'togglePiP', source: 'voice' })
      expect(host.querySelector('[aria-label="Review voice command"]')).toBeNull()
    } finally {
      unregister()
      delete (window as any).SpeechRecognition
    }
  })

  it('displays tooltip message when clicked outside speech recognition support', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <VoiceSearchButton />
        </MemoryRouter>
      )
    })

    const btn = host.querySelector('.voice-search-btn') as HTMLButtonElement
    expect(btn).toBeTruthy()

    await act(async () => {
      btn.click()
    })

    const notice = host.querySelector('.voice-hud')
    expect(notice).toBeTruthy()
    expect(notice?.textContent).toContain('Voice search is not supported')
  })

  it('does not start speech capture until microphone access is enabled', async () => {
    const start = vi.fn()
    class FakeSpeechRecognition {
      onstart: (() => void) | null = null
      onresult: ((event: unknown) => void) | null = null
      onend: (() => void) | null = null
      start = start
      stop = vi.fn()
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: FakeSpeechRecognition, configurable: true })

    await act(async () => {
      root.render(<MemoryRouter><VoiceSearchButton /></MemoryRouter>)
    })
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click()
    })

    expect(start).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Enable microphone access in Settings')
    delete (window as any).SpeechRecognition
  })

  it('does not turn a voice fullscreen request into picture-in-picture mode', async () => {
    let recognition: {
      onstart: (() => void) | null
      onresult: ((event: { resultIndex: number; results: Array<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
      onend: (() => void) | null
      start: () => void
      stop: () => void
    } | null = null
    class FakeSpeechRecognition {
      onstart: (() => void) | null = null
      onresult: ((event: { resultIndex: number; results: Array<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null = null
      onend: (() => void) | null = null
      start = () => this.onstart?.()
      stop = () => {}

      constructor() {
        recognition = this
      }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: FakeSpeechRecognition, configurable: true })
    const command = vi.fn()
    window.addEventListener('kinora:command', command)
    voiceAndAgentManager.updateConfig({ microphoneEnabled: true })

    await act(async () => {
      root.render(<MemoryRouter><VoiceSearchButton /></MemoryRouter>)
    })
    await startBrowser()
    await act(async () => {
      recognition?.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'fullscreen' } }] })
      recognition?.onend?.()
    })

    expect(command).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Voice cannot change fullscreen')
    window.removeEventListener('kinora:command', command)
  })

  it('runs the next episode action using the supplied active-player callback', async () => {
    const recognition: {
      current: {
        lang: string
        onresult: ((event: { resultIndex: number; results: Array<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
        onend: (() => void) | null
      } | null
    } = { current: null }
    class FakeSpeechRecognition {
      lang = ''
      onstart: (() => void) | null = null
      onresult: ((event: { resultIndex: number; results: Array<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null = null
      onend: (() => void) | null = null
      start = () => this.onstart?.()
      stop = () => {}

      constructor() {
        recognition.current = this
      }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: FakeSpeechRecognition, configurable: true })
    const onNextEpisode = vi.fn(() => true)
    voiceAndAgentManager.updateConfig({ microphoneEnabled: true, voiceLanguage: 'fr-FR' })

    await act(async () => {
      root.render(<MemoryRouter><VoiceSearchButton onNextEpisode={onNextEpisode} /></MemoryRouter>)
    })
    expect(recognition.current?.lang).toBe('fr-FR')
    await startBrowser()
    await act(async () => {
      recognition.current?.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'next episode' } }] })
      host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click()
    })
    await act(async () => {
      recognition.current?.onend?.()
    })

    expect(onNextEpisode).not.toHaveBeenCalled()
    const review=host.querySelector('[aria-label="Review voice command"]')!
    expect(review.textContent).toContain('next episode')
    expect(host.querySelector('.voice-btn-wrap > [role="status"][aria-live="polite"]')?.textContent).toContain('Proposed action: Playback: next episode')
    expect(host.querySelector('.voice-search-btn')?.getAttribute('aria-controls')).toBe('voice-command-review')
    const run=[...review.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Run voice command')!
    expect(run).toBeTruthy()
    await act(async()=>run.click())
    expect(onNextEpisode).toHaveBeenCalledOnce()
    expect(host.textContent).toContain('Recognised: "next episode"')
    delete (window as any).SpeechRecognition
  })

  it('does not execute a captured transcript when the button unmounts', async () => {
    let recognition: {
      onstart: (() => void) | null
      onresult: ((event: { resultIndex: number; results: Array<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
      onend: (() => void) | null
      start: () => void
      stop: () => void
    } | null = null
    class FakeSpeechRecognition {
      onstart: (() => void) | null = null
      onresult: ((event: { resultIndex: number; results: Array<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null = null
      onend: (() => void) | null = null
      start = () => this.onstart?.()
      stop = () => {}

      constructor() {
        recognition = this
      }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: FakeSpeechRecognition, configurable: true })
    const onSearchQuery = vi.fn()
    voiceAndAgentManager.updateConfig({ microphoneEnabled: true })

    await act(async () => {
      root.render(<MemoryRouter><VoiceSearchButton onSearchQuery={onSearchQuery} /></MemoryRouter>)
    })
    await startBrowser()
    await act(async () => {
      recognition?.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'search for matrix' } }] })
    })
    await act(async () => {
      root.render(null)
    })

    expect(onSearchQuery).not.toHaveBeenCalled()
    delete (window as any).SpeechRecognition
  })
  it('cancels a held recognition and suppresses late transcripts after consent revocation',async()=>{
    const captures:Array<{onstart:(()=>void)|null;onresult:((e:unknown)=>void)|null;onend:(()=>void)|null}>=[]
    const abort=vi.fn(),onSearchQuery=vi.fn()
    class Fake{
      onstart:(()=>void)|null=null;onresult:((e:unknown)=>void)|null=null;onend:(()=>void)|null=null
      start=()=>this.onstart?.();stop=()=>{};abort=abort
      constructor(){captures.push(this)}
    }
    Object.defineProperty(window,'SpeechRecognition',{value:Fake,configurable:true})
    voiceAndAgentManager.updateConfig({microphoneEnabled:true})
    try{
      await act(async()=>root.render(<MemoryRouter><VoiceSearchButton onSearchQuery={onSearchQuery}/></MemoryRouter>))
      await startBrowser()
      const rec=captures.at(-1)!,late=rec.onresult,end=rec.onend
      await act(async()=>voiceAndAgentManager.updateConfig({microphoneEnabled:false}))
      expect(abort).toHaveBeenCalledOnce()
      await act(async()=>{late?.({resultIndex:0,results:[{isFinal:true,0:{transcript:'search for private'}}]});end?.()})
      expect(onSearchQuery).not.toHaveBeenCalled()
      expect(host.textContent).not.toContain('search for private')
    }finally{delete (window as any).SpeechRecognition}
  })

  it('aborts a pending recognition on second click before onstart',async()=>{
    const captures:Array<{onstart:(()=>void)|null;onresult:((e:unknown)=>void)|null;onend:(()=>void)|null}>=[]
    const abort=vi.fn(),onSearchQuery=vi.fn()
    class Fake{
      onstart:(()=>void)|null=null;onresult:((e:unknown)=>void)|null=null;onend:(()=>void)|null=null
      start=()=>{};stop=()=>{};abort=abort
      constructor(){captures.push(this)}
    }
    Object.defineProperty(window,'SpeechRecognition',{value:Fake,configurable:true})
    voiceAndAgentManager.updateConfig({microphoneEnabled:true})
    try{
      await act(async()=>root.render(<MemoryRouter><VoiceSearchButton onSearchQuery={onSearchQuery}/></MemoryRouter>))
      await startBrowser()
      const rec=captures.at(-1)!,start=rec.onstart,late=rec.onresult,end=rec.onend
      await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click())
      expect(abort).toHaveBeenCalledOnce()
      await act(async()=>{start?.();late?.({resultIndex:0,results:[{isFinal:true,0:{transcript:'search for private'}}]});end?.()})
      expect(onSearchQuery).not.toHaveBeenCalled()
      expect(host.textContent).not.toContain('search for private')
    }finally{delete (window as any).SpeechRecognition}
  })

  it('requires explicit per-capture browser network disclosure and supports typed refusal',async()=>{
    const start=vi.fn(),onSearchQuery=vi.fn()
    const typed=()=>host.querySelector<HTMLInputElement>('[data-testid="typed"]')?.focus()
    class Fake{onstart:(()=>void)|null=null;start=start;stop=()=>{};abort=()=>{}}
    Object.defineProperty(window,'SpeechRecognition',{value:Fake,configurable:true})
    voiceAndAgentManager.updateConfig({microphoneEnabled:true})
    try{
      await act(async()=>root.render(<MemoryRouter><input data-testid="typed"/><VoiceSearchButton onSearchQuery={onSearchQuery} onTypedFallback={typed}/></MemoryRouter>))
      await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click())
      expect(host.textContent).toContain('may send microphone audio')
      expect(start).not.toHaveBeenCalled()
      await act(async()=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Use typed search instead')!.click())
      expect(start).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(host.querySelector('[data-testid="typed"]'))
      await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click())
      await acceptBrowser()
      expect(start).toHaveBeenCalledOnce()
      expect(onSearchQuery).not.toHaveBeenCalled()
    }finally{delete (window as any).SpeechRecognition}
  })

  it('uses the actual native offline provider, cancels exact held session and refuses late transcript without constructing browser speech',async()=>{
    const mode=vi.spyOn(voiceAndAgentManager,'getSearchSpeechMode').mockReturnValue('offline')
    const browser=vi.fn()
    class BrowserSpeech{constructor(){browser()}}
    Object.defineProperty(window,'SpeechRecognition',{value:BrowserSpeech,configurable:true})
    let resolve!:(value:string)=>void
    const transcribe=vi.spyOn(native,'transcribeLinuxSpeech').mockImplementation(()=>new Promise(r=>{resolve=r}))
    const cancel=vi.spyOn(native,'cancelLinuxSpeech').mockResolvedValue(undefined)
    const onSearchQuery=vi.fn()
    voiceAndAgentManager.updateConfig({microphoneEnabled:true})
    try{
      await act(async()=>root.render(<MemoryRouter><VoiceSearchButton onSearchQuery={onSearchQuery}/></MemoryRouter>))
      expect(browser).not.toHaveBeenCalled();expect(transcribe).not.toHaveBeenCalled()
      await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click())
      await vi.waitFor(()=>expect(transcribe).toHaveBeenCalledTimes(1))
      const first=transcribe.mock.calls[0]![0]
      expect(host.textContent).toContain('Offline voice capture requested')
      expect(host.textContent).not.toContain('Use browser recognition')
      await act(async()=>{const stop=[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Cancel voice input')!;stop.focus();stop.click()})
      expect(document.activeElement).toBe(host.querySelector('.voice-search-btn'))
      expect(cancel).toHaveBeenCalledExactlyOnceWith(first)
      await act(async()=>resolve('search for retired'))
      expect(onSearchQuery).not.toHaveBeenCalled()
      expect(host.textContent).not.toContain('search for retired')
      await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click())
      await vi.waitFor(()=>expect(transcribe).toHaveBeenCalledTimes(2))
      expect(transcribe.mock.calls[1]![0]).not.toBe(first)
      await act(async()=>resolve('search for matrix'))
      expect(onSearchQuery).toHaveBeenCalledExactlyOnceWith('matrix')
      expect(browser).not.toHaveBeenCalled()
      await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click())
      await vi.waitFor(()=>expect(transcribe).toHaveBeenCalledTimes(3))
      const third=transcribe.mock.calls[2]![0]
      await act(async()=>voiceAndAgentManager.updateConfig({microphoneEnabled:false}))
      expect(cancel).toHaveBeenLastCalledWith(third)
      await act(async()=>resolve('search for revoked'))
      expect(onSearchQuery).toHaveBeenCalledTimes(1)
      expect(host.textContent).not.toContain('search for revoked')
    }finally{resolve?.('');mode.mockRestore();transcribe.mockRestore();cancel.mockRestore();delete (window as any).SpeechRecognition}
  })

  it('keeps an actual held offline request through ordinary parent callback rerender, using only latest committed callback',async()=>{
    const mode=vi.spyOn(voiceAndAgentManager,'getSearchSpeechMode').mockReturnValue('offline')
    let resolve!:(value:string)=>void
    const transcribe=vi.spyOn(native,'transcribeLinuxSpeech').mockImplementation(()=>new Promise(r=>{resolve=r}))
    const cancel=vi.spyOn(native,'cancelLinuxSpeech').mockResolvedValue(undefined)
    const old=vi.fn(),fresh=vi.fn()
    const render=(handler:typeof old)=>root.render(<MemoryRouter><VoiceSearchButton onSearchQuery={query=>handler(query)}/></MemoryRouter>)
    voiceAndAgentManager.updateConfig({microphoneEnabled:true})
    try{
      await act(async()=>render(old))
      await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click())
      await vi.waitFor(()=>expect(transcribe).toHaveBeenCalledTimes(1))
      await act(async()=>render(fresh))
      expect(cancel).not.toHaveBeenCalled()
      expect(host.textContent).toContain('Offline voice capture requested')
      await act(async()=>resolve('search for fresh'))
      expect(old).not.toHaveBeenCalled()
      expect(fresh).toHaveBeenCalledExactlyOnceWith('fresh')
    }finally{resolve?.('');mode.mockRestore();transcribe.mockRestore();cancel.mockRestore()}
  })

  it('preserves open network consent across ordinary parent rerender, retires it on actual route change',async()=>{
    const start=vi.fn()
    class Fake{start=start;abort=()=>{};stop=()=>{}}
    Object.defineProperty(window,'SpeechRecognition',{value:Fake,configurable:true})
    voiceAndAgentManager.updateConfig({microphoneEnabled:true})
    let go!:NavigateFunction
    function Probe(){go=useNavigate();return null}
    const render=(handler:()=>void)=>root.render(<MemoryRouter><Probe/><VoiceSearchButton onSearchQuery={()=>handler()}/></MemoryRouter>)
    try{
      await act(async()=>render(vi.fn()))
      await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click())
      const confirm=[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Use browser recognition')!
      expect(confirm).toBeDefined()
      await act(async()=>render(vi.fn()))
      expect(host.textContent).toContain('may send microphone audio')
      expect(start).not.toHaveBeenCalled()
      await act(async()=>go('/different'))
      expect(host.textContent).not.toContain('may send microphone audio')
      await act(async()=>confirm.click())
      expect(start).not.toHaveBeenCalled()
    }finally{delete (window as any).SpeechRecognition}
  })

  it.each(['early-end','no-start','no-terminal','stop-without-terminal','error','interim-only'] as const)('bounds browser %s without dispatching an unconfirmed transcript',async(scenario)=>{
    let rec!:Fake
    const start=vi.fn(),abort=vi.fn(),stop=vi.fn(),onSearch=vi.fn()
    class Fake{
      onstart:(()=>void)|null=null;onresult:((event:unknown)=>void)|null=null;onend:(()=>void)|null=null;onerror:(()=>void)|null=null
      start=start;stop=stop;abort=abort
      constructor(){rec=this}
    }
    Object.defineProperty(window,'SpeechRecognition',{value:Fake,configurable:true})
    voiceAndAgentManager.updateConfig({microphoneEnabled:true})
    vi.useFakeTimers()
    try{
      await act(async()=>root.render(<MemoryRouter><VoiceSearchButton onSearchQuery={onSearch}/></MemoryRouter>))
      await startBrowser()
      expect(host.textContent).toContain('Browser voice capture requested')
      expect(host.querySelector('.voice-search-btn')?.getAttribute('aria-busy')).toBe('true')
      const lateStart=rec.onstart,lateResult=rec.onresult,lateEnd=rec.onend
      if(scenario==='early-end'){
        await act(async()=>{lateResult?.({resultIndex:0,results:[{isFinal:true,0:{transcript:'search for false'}}]});lateEnd?.()})
      }else if(scenario==='no-start'){
        await act(async()=>vi.advanceTimersByTimeAsync(BROWSER_VOICE_START_TIMEOUT_MS))
      }else{
        await act(async()=>lateStart?.())
        if(scenario==='error')await act(async()=>rec.onerror?.())
        else if(scenario==='interim-only'){
          await act(async()=>{lateResult?.({resultIndex:0,results:[{isFinal:false,0:{transcript:'search for false'}}]});lateEnd?.()})
        }else if(scenario==='stop-without-terminal'){
          await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click())
          expect(stop).toHaveBeenCalledOnce()
          expect(host.textContent).toContain('Waiting for final voice recognition')
          await act(async()=>vi.advanceTimersByTimeAsync(BROWSER_VOICE_STOP_TIMEOUT_MS))
        }else await act(async()=>vi.advanceTimersByTimeAsync(BROWSER_VOICE_TERMINAL_TIMEOUT_MS))
      }
      expect(host.querySelector('.voice-search-btn')?.getAttribute('aria-busy')).toBe('false')
      expect(host.textContent).toMatch(/did not complete|No voice input was captured/)
      expect(host.textContent).not.toContain('microphone was blocked')
      expect(onSearch).not.toHaveBeenCalled()
      if(scenario!=='interim-only')expect(abort).toHaveBeenCalledOnce()
      await act(async()=>{lateStart?.();lateResult?.({resultIndex:0,results:[{isFinal:true,0:{transcript:'search for late'}}]});lateEnd?.()})
      expect(onSearch).not.toHaveBeenCalled()
      expect(host.textContent).not.toContain('search for late')
      // A fresh deliberate action is not held hostage by the retired grant.
      await startBrowser()
      const next=rec
      await act(async()=>{next.onstart?.();next.onresult?.({resultIndex:0,results:[{isFinal:true,0:{transcript:'search for fresh'}}]});next.onend?.()})
      expect(onSearch).toHaveBeenCalledExactlyOnceWith('fresh')
    }finally{vi.useRealTimers();delete (window as any).SpeechRecognition}
  })

  it('retires a captured non-search command on microphone revocation before confirmation',async()=>{
    let rec!:Fake
    class Fake{
      onstart:(()=>void)|null=null
      onresult:((e:unknown)=>void)|null=null
      onend:(()=>void)|null=null
      start=()=>this.onstart?.()
      stop=()=>{}
      abort=()=>{}
      constructor(){rec=this}
    }
    Object.defineProperty(window,'SpeechRecognition',{value:Fake,configurable:true})
    voiceAndAgentManager.updateConfig({microphoneEnabled:true})
    const next=vi.fn(()=>true)
    try{
      await act(async()=>root.render(<MemoryRouter><VoiceSearchButton onNextEpisode={next}/></MemoryRouter>))
      await startBrowser()
      await act(async()=>{rec.onresult?.({resultIndex:0,results:[{isFinal:true,0:{transcript:'next episode'}}]});rec.onend?.()})
      const run=[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Run voice command')!
      expect(run).toBeTruthy();expect(next).not.toHaveBeenCalled()
      await act(async()=>voiceAndAgentManager.updateConfig({microphoneEnabled:false}))
      expect(host.querySelector('[aria-label="Review voice command"]')).toBeNull()
      await act(async()=>run.click())
      expect(next).not.toHaveBeenCalled()
    }finally{Reflect.deleteProperty(window,'SpeechRecognition')}
  })

  it('keeps the checked Android refusal visible without resetting capability to checking on click',async()=>{
    const mode=vi.spyOn(voiceAndAgentManager,'getSearchSpeechMode').mockReturnValue('unavailable')
    const notice=vi.spyOn(voiceAndAgentManager,'getSpeechSupportNotice').mockReturnValue('Kinora microphone recognition is unavailable in this Android build.')
    const refresh=vi.spyOn(voiceAndAgentManager,'refreshSpeechSupport').mockImplementation(()=>{
      mode.mockReturnValue('checking');notice.mockReturnValue(null)
    })
    try{
      await act(async()=>root.render(<MemoryRouter><VoiceSearchButton/></MemoryRouter>))
      // Mount may perform its ordinary capability probe; re-establish the
      // independently checked Android state before the actual user's click.
      mode.mockReturnValue('unavailable');notice.mockReturnValue('Kinora microphone recognition is unavailable in this Android build.')
      refresh.mockClear()
      await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')!.click())
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('unavailable in this Android build')
      expect(refresh).not.toHaveBeenCalled()
      expect(getTopOverlay()).toBeNull()
    }finally{mode.mockRestore();notice.mockRestore();refresh.mockRestore()}
  })

  it('actual shared Remote Back closes active voice consent/capture without consuming a passive notice',async()=>{
    let current!:Recognition
    const abort=vi.fn(),start=vi.fn()
    class Recognition {
      onstart:(()=>void)|null=null
      onend:(()=>void)|null=null
      onresult:((e:unknown)=>void)|null=null
      start=()=>{start();this.onstart?.()}
      stop=()=>{}
      abort=abort
      constructor(){current=this}
    }
    Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:Recognition})
    voiceAndAgentManager.updateConfig({microphoneEnabled:true})
    try{
      await act(async()=>root.render(<MemoryRouter><VoiceSearchButton/></MemoryRouter>))
      const mic=host.querySelector<HTMLButtonElement>('.voice-search-btn')!
      await act(async()=>{mic.focus();mic.click()})
      expect(getTopOverlay()?.getAttribute('aria-label')).toBe('Browser voice recognition consent')
      await act(async()=>expect(handleRemoteBack()).toBe(true))
      expect(getTopOverlay()).toBeNull();expect(document.activeElement).toBe(mic);expect(start).not.toHaveBeenCalled()
      await startBrowser()
      expect(start).toHaveBeenCalledOnce()
      expect(getTopOverlay()?.getAttribute('data-voice-interaction')).toBe('active')
      const lateEnd=current.onend
      await act(async()=>expect(handleRemoteBack()).toBe(true))
      expect(abort).toHaveBeenCalledOnce();expect(getTopOverlay()).toBeNull();expect(document.activeElement).toBe(mic)
      await act(async()=>lateEnd?.())
      expect(host.querySelector('[aria-label="Review voice command"]')).toBeNull()
      await startBrowser()
      await act(async()=>{
        current.onresult?.({resultIndex:0,results:[{isFinal:true,0:{transcript:'open movies'}}]})
        current.onend?.()
      })
      const review=host.querySelector('[aria-label="Review voice command"]')!
      expect(getTopOverlay()).toBe(review)
      const run=[...review.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent==='Run voice command')!
      act(()=>run.focus())
      await act(async()=>expect(handleRemoteBack()).toBe(true))
      expect(host.querySelector('[aria-label="Review voice command"]')).toBeNull()
      expect(getTopOverlay()).toBeNull();expect(document.activeElement).toBe(mic)
      await act(async()=>voiceAndAgentManager.updateConfig({microphoneEnabled:false}))
      await act(async()=>mic.click())
      expect(host.querySelector('[role="alert"]')).toBeTruthy()
      expect(getTopOverlay()).toBeNull()
    }finally{Reflect.deleteProperty(window,'SpeechRecognition')}
  })

})
