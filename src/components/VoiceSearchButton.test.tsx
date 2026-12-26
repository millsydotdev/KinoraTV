// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { VoiceSearchButton } from './VoiceSearchButton'
import { voiceAndAgentManager } from '../lib/voiceAndAgent'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('VoiceSearchButton component', () => {
  let root: Root
  let host: HTMLDivElement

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
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click()
    })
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
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click()
    })
    await act(async () => {
      recognition.current?.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'next episode' } }] })
      host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click()
    })
    await act(async () => {
      recognition.current?.onend?.()
    })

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
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click()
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
      await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click())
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
      await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click())
      const rec=captures.at(-1)!,start=rec.onstart,late=rec.onresult,end=rec.onend
      await act(async()=>host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click())
      expect(abort).toHaveBeenCalledOnce()
      await act(async()=>{start?.();late?.({resultIndex:0,results:[{isFinal:true,0:{transcript:'search for private'}}]});end?.()})
      expect(onSearchQuery).not.toHaveBeenCalled()
      expect(host.textContent).not.toContain('search for private')
    }finally{delete (window as any).SpeechRecognition}
  })

})
