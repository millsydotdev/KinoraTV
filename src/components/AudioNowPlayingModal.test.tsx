// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { AudioNowPlayingModal } from './AudioNowPlayingModal'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('AudioNowPlayingModal visualizer status', () => {
  let host: HTMLDivElement
  let root: Root

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('does not simulate audio analysis when there is no analyser data', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => root.render(
      <AudioNowPlayingModal
        isOpen
        onClose={() => {}}
        track={{ id: 'podcast-fixture', name: 'Episode', provider: 'Example Feed', streamUrl: 'https://audio.example.test/episode.mp3', mediaType: 'podcast' }}
        isPlaying
        volume={0.8}
        onTogglePlay={() => {}}
        onVolumeChange={() => {}}
      />,
    ))

    expect(host.textContent).toContain('Audio analysis unavailable')
    expect(host.textContent).not.toContain('Simulated')
    expect(host.querySelector('.anp-bar')).toBeNull()
    expect(host.querySelector('.anp-live-badge')).toBeNull()
    expect(host.querySelector('.anp-media-badge')?.textContent).toBe('PODCAST')
  })

  it('reserves the live badge for radio tracks', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => root.render(
      <AudioNowPlayingModal
        isOpen
        onClose={() => {}}
        track={{ id: 'radio-fixture', name: 'Station', provider: 'Example Radio', streamUrl: 'https://audio.example.test/live.mp3', mediaType: 'radio' }}
        isPlaying
        volume={0.8}
        onTogglePlay={() => {}}
        onVolumeChange={() => {}}
      />,
    ))

    expect(host.querySelector('.anp-live-badge')?.textContent).toBe('LIVE RADIO')
    expect(host.querySelector('.anp-media-badge')).toBeNull()
  })
})
