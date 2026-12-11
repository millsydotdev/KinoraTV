// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
    expect(host.querySelector('.anp-media-badge')?.textContent).toBe('Podcast')
  })

  it('keeps the radio identity honest, compact and without on-demand controls', async () => {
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

    expect(host.querySelector('.anp-live-badge')?.textContent).toBe('Radio station')
    expect(host.querySelector('.anp-media-badge')).toBeNull()
    expect(host.querySelector('.anp-identity-mark')).not.toBeNull()
    expect(host.querySelector('.anp-artwork')).toBeNull()
    expect(host.querySelector('input[aria-label="Seek audio position"]')).toBeNull()
    expect(host.querySelector('.anp-transport button[aria-label="Pause"]')).not.toBeNull()
  })

  it('keeps identity, seek controls and transport when switching listening views', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    const onSeek = vi.fn()
    const onPlayNext = vi.fn()
    const onCycleSpeed = vi.fn()
    await act(async () => root.render(
      <AudioNowPlayingModal
        isOpen
        onClose={() => {}}
        track={{ id: 'music-fixture', name: 'A Room at Dusk', provider: 'Kinora Studio', streamUrl: 'https://audio.example.test/track.mp3', mediaType: 'music' }}
        isPlaying={false}
        volume={0.8}
        currentTime={25}
        duration={120}
        onSeek={onSeek}
        onPlayNext={onPlayNext}
        hasQueue
        onCycleSpeed={onCycleSpeed}
        onTogglePlay={() => {}}
        onVolumeChange={() => {}}
      />,
    ))
    const title = host.querySelector('.anp-title')
    const transport = host.querySelector('.anp-transport')
    const selected = host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')!
    await act(async () => {
      selected.focus()
      selected.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Lyrics')
    expect(document.activeElement?.textContent).toBe('Lyrics')
    expect(host.querySelector('.anp-title')).toBe(title)
    expect(host.querySelector('.anp-transport')).toBe(transport)
    expect(transport?.querySelector('input[aria-label="Seek audio position"]')).not.toBeNull()
    await act(async () => transport?.querySelector<HTMLButtonElement>('button[aria-label="Skip to next track"]')?.click())
    await act(async () => transport?.querySelector<HTMLButtonElement>('button[aria-label="Playback speed 1x"]')?.click())
    expect(onPlayNext).toHaveBeenCalledOnce()
    expect(onCycleSpeed).toHaveBeenCalledOnce()
  })
})
