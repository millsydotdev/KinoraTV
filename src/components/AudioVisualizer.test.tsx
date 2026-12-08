// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioVisualizer } from './AudioVisualizer'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('AudioVisualizer component', () => {
  let root: Root
  let host: HTMLDivElement
  let addColorStop: ReturnType<typeof vi.fn>

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)

    addColorStop = vi.fn((_position: number, color: string) => {
      if (color.includes('var(') || color === 'invalid-color') {
        throw new DOMException('Canvas requires a concrete colour', 'SyntaxError')
      }
    })
    let fill: unknown
    // Mock HTMLCanvasElement.getContext, including Canvas' rejection of invalid fillStyle strings.
    HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
      scale: vi.fn(),
      clearRect: vi.fn(),
      createLinearGradient: vi.fn().mockReturnValue({
        addColorStop,
      }),
      createRadialGradient: vi.fn().mockReturnValue({
        addColorStop,
      }),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arc: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      fillRect: vi.fn(),
      rect: vi.fn(),
      roundRect: vi.fn(),
      get fillStyle() { return fill },
      set fillStyle(value: unknown) {
        if (typeof value !== 'string' || (!value.includes('var(') && value !== 'invalid-color')) fill = value
      },
      set strokeStyle(_val: unknown) {},
      set lineWidth(_val: unknown) {},
      set shadowBlur(_val: unknown) {},
      set shadowColor(_val: unknown) {},
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    document.documentElement.style.removeProperty('--accent')
    vi.restoreAllMocks()
  })

  it('renders canvas and visualizer mode controls by default', async () => {
    await act(async () => {
      root.render(<AudioVisualizer isPlaying={true} />)
    })

    const canvas = host.querySelector('canvas.audio-vis-canvas')
    expect(canvas).toBeTruthy()

    const controls = host.querySelector('.audio-vis-modes')
    expect(controls).toBeTruthy()

    const modeButtons = host.querySelectorAll('.audio-vis-mode-btn')
    expect(modeButtons.length).toBe(4) // Bars, Wave, Halo, Glow
  })

  it('hides controls when showControls is false', async () => {
    await act(async () => {
      root.render(<AudioVisualizer isPlaying={true} showControls={false} />)
    })

    const controls = host.querySelector('.audio-vis-modes')
    expect(controls).toBeNull()
  })

  it('switches visualizer mode when a mode button is clicked', async () => {
    await act(async () => {
      root.render(<AudioVisualizer isPlaying={true} defaultMode="bars" />)
    })

    const waveBtn = Array.from(host.querySelectorAll('.audio-vis-mode-btn')).find(
      (btn) => btn.textContent === 'Wave'
    ) as HTMLButtonElement
    const barsBtn = Array.from(host.querySelectorAll('.audio-vis-mode-btn')).find(
      (btn) => btn.textContent === 'Bars'
    ) as HTMLButtonElement
    expect(waveBtn).toBeTruthy()
    expect(barsBtn.getAttribute('aria-pressed')).toBe('true')
    expect(waveBtn.getAttribute('aria-pressed')).toBe('false')

    await act(async () => {
      waveBtn.click()
    })

    expect(waveBtn.classList.contains('is-active')).toBe(true)
    expect(barsBtn.getAttribute('aria-pressed')).toBe('false')
    expect(waveBtn.getAttribute('aria-pressed')).toBe('true')
  })

  it('draws with the resolved theme colour and updates after an accent change', async () => {
    const analyserNode = {
      frequencyBinCount: 64,
      getByteFrequencyData: vi.fn(),
      getByteTimeDomainData: vi.fn(),
    } as unknown as AnalyserNode
    const readStyle = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) =>
      element instanceof HTMLCanvasElement
        ? { color: document.documentElement.style.getPropertyValue('--accent') } as CSSStyleDeclaration
        : readStyle(element, pseudo),
    )
    document.documentElement.style.setProperty('--accent', 'rgb(17, 84, 196)')
    await act(async () => {
      root.render(<AudioVisualizer isPlaying analyserNode={analyserNode} />)
    })
    expect(addColorStop).toHaveBeenCalledWith(0.5, 'rgb(17, 84, 196)')

    document.documentElement.style.setProperty('--accent', 'rgb(198, 104, 20)')
    await vi.waitFor(() => expect(addColorStop).toHaveBeenCalledWith(0.5, 'rgb(198, 104, 20)'))
  })

  it('uses a concrete default when computed accent cannot be drawn', async () => {
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ color: 'invalid-color' } as CSSStyleDeclaration)
    await act(async () => {
      root.render(<AudioVisualizer isPlaying defaultMode="glow" />)
    })
    expect(addColorStop).toHaveBeenCalledWith(0, 'rgb(220, 38, 38)')
  })

  it('does not simulate audio activity or animate without analyser data', async () => {
    const requestFrame = vi.spyOn(window, 'requestAnimationFrame')
    await act(async () => {
      root.render(<AudioVisualizer isPlaying={true} analyserNode={null} defaultMode="glow" />)
    })

    const canvas = host.querySelector('canvas')
    expect(canvas).toBeTruthy()
    expect(requestFrame).not.toHaveBeenCalled()
  })
})
