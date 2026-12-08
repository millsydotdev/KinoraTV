// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { VoiceSearchButton } from './VoiceSearchButton'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('VoiceSearchButton component', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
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
    const onNextEpisode = vi.fn(() => true)

    await act(async () => {
      root.render(<MemoryRouter><VoiceSearchButton onNextEpisode={onNextEpisode} /></MemoryRouter>)
    })
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.voice-search-btn')?.click()
    })
    await act(async () => {
      recognition?.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'next episode' } }] })
      recognition?.onend?.()
    })

    expect(onNextEpisode).toHaveBeenCalledOnce()
    expect(host.textContent).toContain('Recognised: "next episode"')
    delete (window as any).SpeechRecognition
  })
})
