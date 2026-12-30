// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { Breadcrumbs } from './Breadcrumbs'
import { OfflineBanner } from './OfflineBanner'
import { ArtworkLightboxModal } from './ArtworkLightboxModal'
import { BookReaderModal } from './BookReaderModal'
import { AudioNowPlayingModal } from './AudioNowPlayingModal'
import { ToastProvider } from './Toast'
import type { AudioTrackState } from '../state/mediaLibrary'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Kinora Frontend Expansion Features Suite', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
  })

  const mount = async (node: React.ReactNode) => {
    await act(async () => {
      root.render(node)
    })
  }

  it('Breadcrumbs: renders hierarchical path with links and current page', async () => {
    await mount(
      <MemoryRouter>
        <Breadcrumbs
          crumbs={[
            { label: 'Home', to: '/' },
            { label: 'Movies', to: '/movies' },
            { label: 'Solaris' },
          ]}
        />
      </MemoryRouter>
    )

    expect(container.textContent).toContain('Home')
    expect(container.textContent).toContain('Movies')
    expect(container.textContent).toContain('Solaris')

    const current = container.querySelector('.breadcrumb-current')
    expect(current).not.toBeNull()
    expect(current?.getAttribute('aria-current')).toBe('page')
  })

  it('OfflineBanner: responds to online and offline lifecycle events', async () => {
    await mount(<OfflineBanner />)

    // Trigger offline event
    await act(async () => {
      window.dispatchEvent(new Event('offline'))
    })
    expect(container.querySelector('.offline-banner')).not.toBeNull()
    expect(container.textContent).toContain('You are currently offline')

    // Trigger online restoration event
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    expect(container.querySelector('.offline-banner.is-online-restored')).not.toBeNull()
    expect(container.textContent).toContain('Back online')
  })

  const image = () => container.querySelector<HTMLImageElement>('.lightbox-art img:not(.art-ambient-blur)')!
  const button = (text: string) => Array.from(container.querySelectorAll('button')).find((el) => el.textContent === text)!
  const loadImage = (width: number, height: number) => act(async () => {
    Object.defineProperties(image(), { naturalWidth: { value: width }, naturalHeight: { value: height } })
    image().dispatchEvent(new Event('load'))
  })

  it('reports the real dimensions and source of the selected artwork, with contained and restored keyboard focus', async () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const handleClose = vi.fn()
    try {
      await mount(<ArtworkLightboxModal
        onClose={handleClose}
        items={[
          { role: 'Backdrop', url: '/art/neon-district.jpg', source: 'Bundled artwork' },
          { role: 'Poster', url: 'data:image/png;base64,test', source: 'Your upload' },
        ]}
        title="Neon District"
      />)
      const close = container.querySelector<HTMLButtonElement>('[aria-label="Close artwork viewer"]')!
      expect(document.activeElement).toBe(close)
      expect(container.textContent).toContain('Loading backdrop')
      expect(image().getAttribute('src')).toBe('/art/neon-district.jpg')
      await loadImage(768, 432)
      expect(container.textContent).toContain('Bundled artwork · 768 × 432 px')
      await act(async () => {
        close.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true }))
      })
      expect(container.querySelector('.lightbox-image-wrap.is-zoomed')).not.toBeNull()
      await act(async () => { button('Poster').focus(); button('Poster').click() })
      expect(button('Poster').getAttribute('aria-pressed')).toBe('true')
      expect(document.activeElement).toBe(button('Poster'))
      expect(container.textContent).not.toContain('768 × 432')
      expect(container.querySelector('.lightbox-image-wrap.is-zoomed')).toBeNull()
      expect(image().getAttribute('src')).toBe('data:image/png;base64,test')
      await loadImage(300, 450)
      expect(container.textContent).toContain('Your upload · 300 × 450 px')
      await act(async () => {
        button('Poster').dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
      })
      const zoom = container.querySelector('[aria-label="Zoom in"]')
      expect(document.activeElement).toBe(zoom)
      await act(async () => {
        zoom?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      })
      expect(handleClose).toHaveBeenCalledOnce()
      await mount(<div />)
      expect(document.activeElement).toBe(opener)
    } finally {
      opener.remove()
    }
  })

  it('does not attribute a fallback to the failed candidate and never invents image dimensions', async () => {
    await mount(<ArtworkLightboxModal
      onClose={vi.fn()}
      items={[{ role: 'Poster', url: '/missing.png', candidateUrls: ['/art/fallback.png'],
        candidateSources: { '/art/fallback.png': 'Bundled artwork' }, source: 'Your upload' }]}
      title="Neon District"
    />)
    await act(async () => { image().dispatchEvent(new Event('error')) })
    expect(image().getAttribute('src')).toBe('/art/fallback.png')
    await loadImage(640, 960)
    expect(container.textContent).toContain('Bundled artwork · 640 × 960 px')
    expect(container.textContent).not.toContain('Your upload')
    await act(async () => { image().dispatchEvent(new Event('error')) })
    expect(container.textContent).toContain('Poster unavailable')
    expect(container.textContent).not.toContain('640 × 960')
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')?.disabled).toBe(true)
  })

  it('does not infer bundled provenance from an alternate /art path without an exact source receipt', async () => {
    await mount(<ArtworkLightboxModal
      onClose={vi.fn()}
      items={[{ role: 'Poster', url: '/missing.png', candidateUrls: ['/art/fallback.png'], source: 'Your upload' }]}
      title="Neon District"
    />)
    await act(async () => { image().dispatchEvent(new Event('error')) })
    expect(image().getAttribute('src')).toBe('/art/fallback.png')
    expect(container.textContent).not.toContain('640 × 960')
    await loadImage(640, 960)
    expect(container.textContent).toContain('Alternate artwork · 640 × 960 px')
    expect(container.textContent).not.toContain('Bundled artwork')
    expect(container.textContent).not.toContain('Your upload')
    await act(async () => { image().dispatchEvent(new Event('error')) })
    expect(container.textContent).toContain('Poster unavailable')
    expect(container.textContent).not.toContain('640 × 960')
    expect(container.textContent).not.toContain('Alternate artwork')
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')?.disabled).toBe(true)
  })

  it('BookReaderModal: renders digital reader, navigates pages, and switches themes', async () => {
    const handleClose = vi.fn()
    await mount(
      <ToastProvider>
        <BookReaderModal
          isOpen={true}
          onClose={handleClose}
          title="The Odyssey"
          author="Homer"
          sourceName="Project Gutenberg"
          chapters={[
            { title: 'Book I', content: ['Tell me, Muse, of the man of many turns.'] },
            { title: 'Book II', content: ['As soon as early Dawn appeared, Telemachus rose.'] },
            { title: 'Book III', content: ['The sun rose from the fair sea into the brazen sky.'] },
          ]}
        />
      </ToastProvider>
    )

    expect(container.textContent).toContain('The Odyssey')
    expect(container.textContent).toContain('Section 1 of 3')

    // Navigate to next section
    const nextBtn = container.querySelector('button[aria-label="Next section"]') as HTMLButtonElement
    expect(nextBtn).not.toBeNull()
    await act(async () => {
      nextBtn.click()
    })
    expect(container.textContent).toContain('Section 2 of 3')

    // Open typography settings and change theme
    const appearanceBtn = container.querySelector('button[title="Typography and appearance settings"]') as HTMLButtonElement
    expect(appearanceBtn).not.toBeNull()
    await act(async () => {
      appearanceBtn.click()
    })

    const sepiaBtn = container.querySelector('.swatch-sepia') as HTMLButtonElement
    expect(sepiaBtn).not.toBeNull()
    await act(async () => {
      sepiaBtn.click()
    })
    const overlay = container.querySelector('.book-reader-overlay.theme-sepia')
    expect(overlay).not.toBeNull()
  })

  it('AudioNowPlayingModal: displays visualizer bars, equalizer presets, and controls playback', async () => {
    const handleToggle = vi.fn()
    const handleVolume = vi.fn()
    const handleClose = vi.fn()

    const sampleTrack: AudioTrackState = {
      id: 'track-1',
      name: 'BBC Radio 4 Live',
      provider: 'BBC Sounds',
      streamUrl: 'https://stream.live.bbcsounds.uk/radio4.aac',
      accentHue: 215,
      mediaType: 'radio',
    }

    await mount(
      <AudioNowPlayingModal
        isOpen={true}
        onClose={handleClose}
        track={sampleTrack}
        isPlaying={true}
        volume={0.8}
        onTogglePlay={handleToggle}
        onVolumeChange={handleVolume}
      />
    )

    expect(container.textContent).toContain('BBC Radio 4 Live')
    expect(container.textContent).toContain('BBC Sounds')

    // Without an AnalyserNode, the modal reports analysis unavailable instead of animating simulated bars
    expect(container.textContent).toContain('Audio analysis unavailable')
    expect(container.querySelectorAll('.anp-bar.is-animated').length).toBe(0)

    // Switch Equalizer Preset
    const bassBtn = Array.from(container.querySelectorAll('.anp-eq-btn')).find(
      (btn) => btn.textContent?.trim() === 'Bass Boost'
    ) as HTMLButtonElement
    expect(bassBtn).not.toBeNull()
    await act(async () => {
      bassBtn.click()
    })
    expect(bassBtn.getAttribute('aria-pressed')).toBe('true')

    // Click Play/Pause toggle
    const playBtn = container.querySelector('.anp-btn-play') as HTMLButtonElement
    expect(playBtn).not.toBeNull()
    await act(async () => {
      playBtn.click()
    })
    expect(handleToggle).toHaveBeenCalled()
  })
})
